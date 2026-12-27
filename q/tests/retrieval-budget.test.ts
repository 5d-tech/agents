// Saved-result retrieval budget: the pilot-4 failure shape (many ~36 KB saved pages, a few fields needed from each),
// the host-side select that fixes it, and the error texts that guide a model out of the failure.
import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import type { JsonValue } from "@portal-protocol/core/v1";
import { z } from "zod";
import { limits } from "../src/config.ts";
import { budgetMessage, execute } from "../src/execute.ts";
import { selectResult } from "../src/result-query.ts";
import { SavedResults } from "../src/saved-results.ts";
import { readJsonRecord, readWire } from "./wire-fixture.ts";

const workerPath = fileURLToPath(new URL("../src/child.ts", import.meta.url));
const NONE = "No additional exception recorded.";
const OWNERS = ["Mira", "Jon", "Priya"];

/** Twelve provider pages shaped like the pilot's audit_page results: runtime envelope whose text is a ~36 KB JSON page. */
function auditPages(count = 12) {
  const saved = new SavedResults([]);
  const ids: string[] = [];
  for (let p = 1; p <= count; p++) {
    const clauses = Array.from({ length: 45 }, (_, i) => ({
      id: `C${p}-${i + 1}`,
      owner: OWNERS[i % 3],
      noticeDays: 7 + ((i * 7 + p) % 50),
      condition:
        `Site ${i} equipment class ${p} requires written inventory reconciliation before transfer. `.repeat(
          8,
        ),
      exception:
        i === 37 ? `Preserve seal ${p}-AX-737; inspection bay ${p + 1}.` : NONE,
    }));
    const text = JSON.stringify({
      page: p,
      coverage: "complete",
      next: p + 1,
      clauses,
    });
    const id = `page-${p}`;
    saved.add(id, "audit_page", JSON.stringify({ text, isError: false }));
    ids.push(id);
  }
  return { saved, ids };
}
const OLD_LIMITS = { retrievalBytes: 256 * 1024, maxRetrievals: 128 };
const run = (
  code: string,
  saved: SavedResults,
  observed: number[] = [],
  override: Partial<typeof limits> = {},
) =>
  execute(code, {
    workerPath,
    signal: new AbortController().signal,
    invoke: async () => null,
    retrieve: async (op, args) => saved.call(op, args),
    retrieved: (_op, bytes) => observed.push(bytes),
    limits: { ...limits, executionMs: 20_000, ...override },
  });

test("fixture reproduces the pilot: the pages exceed the old 256 KiB budget but fit the current one", () => {
  const { saved, ids } = auditPages();
  const total = ids.reduce((n, id) => n + saved.text(id).length, 0);
  expect(total).toBeGreaterThan(OLD_LIMITS.retrievalBytes);
  expect(total).toBeLessThan(limits.retrievalBytes / 4);
});

// Pilots 3-6 failed tasks on this shape. The budget counts bytes moved into the sandbox, not model context,
// so the default now admits the pilot's full reads; the model context limit is separate and unchanged.
test("reading the pilot's twelve pages in full completes within the default budget", async () => {
  const { saved, ids } = auditPages();
  const r = await run(
    `let n=0; for (const id of ${JSON.stringify(ids)}) n += JSON.stringify(await results.data({id})).length; return n;`,
    saved,
  );
  expect(r.error).toBeUndefined();
  expect(r.status).toBe("completed");
});

const EXTRACT = `
const clauses = {data: true, path: ["clauses"]};
const out = [];
const replies = await Promise.all(IDS.flatMap(id => [
  results.select({id, ...clauses, limit: 1, countBy: ["owner"], pick: ["id"]}),
  results.select({id, ...clauses, where: {exception: {not: "${NONE}"}}, pick: ["id", "owner", "noticeDays"]}),
]));
return IDS.map((id, i) => ({id, n: replies[2*i].matched, owners: replies[2*i].counts.owner, exceptions: replies[2*i+1].value}));`;

test("a few fields from every saved page complete inside the budget when filtered on the host", async () => {
  const { saved, ids } = auditPages();
  const observed: number[] = [];
  const r = await run(
    `const IDS=${JSON.stringify(ids)};${EXTRACT}`,
    saved,
    observed,
  );
  expect(r.error).toBeUndefined();
  expect(r.status).toBe("completed");
  const rows = readWire(
    r.value,
    z.array(
      z.looseObject({
        id: z.string(),
        n: z.number(),
        owners: z.record(z.string(), z.number()),
        exceptions: z.array(z.json()),
      }),
    ),
  );
  expect(rows).toHaveLength(12);
  for (const [i, row] of rows.entries()) {
    expect(row.n).toBe(45);
    expect(row.owners).toEqual({ Mira: 15, Jon: 15, Priya: 15 });
    expect(row.exceptions).toEqual([
      {
        id: `C${i + 1}-38`,
        owner: OWNERS[37 % 3],
        noticeDays: 7 + ((37 * 7 + i + 1) % 50),
      },
    ]);
  }
  // Only the returned projections counted: far below the budget, though the code scanned > 400 KB on the host.
  expect(observed.reduce((a, b) => a + b, 0)).toBeLessThan(
    limits.retrievalBytes / 10,
  );
});

test("over a smaller budget, full reads fail and the error says how much was read, what is left, and what to do", async () => {
  const { saved, ids } = auditPages();
  const r = await run(
    `for (const id of ${JSON.stringify(ids)}) await results.data({id}); return 1;`,
    saved,
    [],
    OLD_LIMITS,
  );
  expect(r.status).toBe("error");
  expect(r.error).toContain("byte budget exceeded");
  expect(r.error).toMatch(
    /already read \d+ of 262144 bytes in \d+ replies \(\d+ left\)/,
  );
  expect(r.error).toContain("read of page-");
  expect(r.error).toContain("results.select(");
  expect(r.error).toContain("results.save");
});

test("budget message names the operation, id, sizes and next step", () => {
  const m = budgetMessage("read", { id: "abc" }, 4100, 260000, 63, 262144);
  for (const part of [
    "260000 of 262144",
    "63 replies",
    "2144 left",
    "read of abc",
    "4100 bytes",
    "results.select(",
    "countBy",
    "results.save",
  ])
    expect(m).toContain(part);
  expect(m.length).toBeLessThan(1200);
});

const rows = {
  clauses: [
    { id: "a", owner: "Mira", n: 1, note: "x1" },
    { id: "b", owner: "Jon", n: 2, note: "none" },
    { id: "c", owner: "Mira", n: 3, note: "x9" },
  ],
};
const entry = (value: JsonValue) => ({
  id: "e",
  source: "s",
  text: JSON.stringify(value),
});

test("select data:true decodes the runtime envelope like results.data; without it the stored envelope is selected", () => {
  const wrapped = entry({ text: JSON.stringify(rows), isError: false });
  expect(
    selectResult(wrapped, { data: true, path: ["clauses", 0, "id"] }).value,
  ).toBe("a");
  expect(selectResult(wrapped, { path: ["clauses"] }).found).toBe(false);
  expect(() =>
    selectResult(entry({ text: "x", isError: true }), { data: true }),
  ).toThrow("error");
});

test("select where, pick and countBy filter, project and count rows before the reply", () => {
  const e = entry(rows);
  expect(
    selectResult(e, {
      path: ["clauses"],
      where: { owner: "Mira" },
      pick: ["id"],
    }),
  ).toMatchObject({ value: [{ id: "a" }, { id: "c" }], matched: 2, total: 3 });
  expect(
    selectResult(e, {
      path: ["clauses"],
      where: { note: { not: "none" } },
      pick: ["id"],
    }).value,
  ).toEqual([{ id: "a" }, { id: "c" }]);
  expect(
    selectResult(e, {
      path: ["clauses"],
      where: { note: { contains: "x" }, owner: "Jon" },
    }).value,
  ).toEqual([]);
  expect(
    selectResult(e, {
      path: ["clauses"],
      where: { note: { contains: "on" } },
      pick: ["id"],
    }).value,
  ).toEqual([{ id: "b" }]); // a substring of a string field
  expect(
    selectResult(e, { path: ["clauses"], where: { note: { contains: "ON" } } })
      .value,
  ).toEqual([]); // case-sensitive
  expect(
    selectResult(e, { path: ["clauses"], where: { n: { contains: "1" } } })
      .value,
  ).toEqual([]); // string fields only
  expect(
    selectResult(e, { path: ["clauses"], countBy: ["owner"], limit: 1 }),
  ).toMatchObject({
    counts: { owner: { Mira: 2, Jon: 1 } },
    matched: 3,
    nextOffset: 1,
  });
  expect(
    selectResult(e, { path: ["clauses", 1], pick: ["id", "missing"] }).value,
  ).toEqual({ id: "b" });
  // A regex-shaped spec is rejected with the message that names the supported forms; nothing is compiled from model input.
  expect(() =>
    selectResult(e, {
      path: ["clauses"],
      where: { note: { regex: "^x\\d$" } },
    }),
  ).toThrow('where test must be a value, {not: value} or {contains: "text"}');
  for (const bad of [
    { pick: [] },
    { pick: ["__proto__"] },
    { where: { a: { contains: "" } } },
    { where: { a: { contains: "x".repeat(201) } } },
    { where: { a: { contains: 5 } } },
    { where: { a: { gt: 1 } } },
    { countBy: ["a", "b", "c", "d"] },
    { data: "yes" },
  ])
    expect(() =>
      selectResult(e, readJsonRecord({ path: ["clauses"], ...bad })),
    ).toThrow();
  expect(() => selectResult(entry({ v: "x".repeat(17000) }), {})).toThrow(
    /16000-byte reply cap.*narrower/,
  );
});
