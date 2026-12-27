// Real Bun worker and saved-result store; synthetic payloads and a dispatch counter.
// Pins helper envelopes, full-page recovery, error rejection and model-facing discovery isolation.
import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { execute } from "../src/execute.ts";
import { resultData } from "../src/result-data.ts";
import { SavedResults } from "../src/saved-results.ts";
import { readJsonRecord } from "./wire-fixture.ts";

const workerPath = fileURLToPath(new URL("../src/child.ts", import.meta.url));

test.each([
  [
    "discovery",
    { tools: [{ name: "read_work" }], omitted: 0 },
    { tools: [{ name: "read_work" }], omitted: 0 },
  ],
  [
    "structured",
    {
      text: "not JSON",
      structured: { items: [1] },
      isError: false,
      awaitingApproval: false,
    },
    { items: [1] },
  ],
  [
    "JSON text",
    { text: '{"items":[]}', isError: false, awaitingApproval: false },
    { items: [] },
  ],
  [
    "execution",
    { status: "completed", stdout: "", calls: [], value: { owner: "Mira" } },
    { owner: "Mira" },
  ],
  [
    "ordinary object",
    { text: "business text", value: 42 },
    { text: "business text", value: 42 },
  ],
  [
    "metadata only",
    { text: '{"account":"personal@example.test"}', isError: false },
    { account: "personal@example.test" },
  ],
])("decoding %s preserves its actual data without inventing empty collections", (_name, input, expected) => {
  expect(resultData(input)).toEqual(expected);
});

test.each([
  [{ text: '{"items":[]}', isError: true }, "Tool returned an error"],
  [{ text: "{}", isError: false, awaitingApproval: true }, "awaiting approval"],
  [{ text: '{"items":[', isError: false }, "not complete JSON"],
  [{ status: "timeout", stdout: "", calls: [], value: {} }, "did not complete"],
])("unsuccessful or incomplete evidence is not decoded as success", (input, error) => {
  expect(() => resultData(input)).toThrow(String(error));
});

test("saved payload decoding recovers a tail detail without replaying a provider", async () => {
  const saved = new SavedResults([]);
  saved.add(
    "source",
    "read_work",
    JSON.stringify({
      text: JSON.stringify({ padding: "x".repeat(12000), owner: "Mira" }),
      isError: false,
      awaitingApproval: false,
    }),
  );
  let providers = 0;
  const out = await execute(
    'const r=await results.data({id:"source"}); return {owner:r.owner};',
    {
      workerPath,
      signal: new AbortController().signal,
      invoke: async () => {
        providers++;
        return null;
      },
      retrieve: async (op, args) => saved.call(op, args),
    },
  );
  expect(out.status).toBe("completed");
  expect(out.value).toEqual({ owner: "Mira" });
  expect(providers).toBe(0);
});

test("live decoding works in code without dropping the original outcome", async () => {
  const out = await execute(
    'const r=await tools.call("read_work",{});return {data:tools.data(r),isError:r.isError};',
    {
      workerPath,
      signal: new AbortController().signal,
      invoke: async () => ({
        text: '{"owner":"Mira"}',
        isError: false,
        awaitingApproval: false,
      }),
    },
  );
  expect(out.status).toBe("completed");
  expect(out.value).toEqual({ data: { owner: "Mira" }, isError: false });
});

test.each([
  "search_tools",
  "execute_code",
])("nested %s is rejected before queuing or dispatch", async (name) => {
  let providers = 0,
    queued = 0;
  const out = await execute(
    `return await tools.call(${JSON.stringify(name)},{query:"calendar"});`,
    {
      workerPath,
      signal: new AbortController().signal,
      queued: () => {
        queued++;
      },
      invoke: async () => {
        providers++;
        return {};
      },
    },
  );
  expect(out.status).not.toBe("completed");
  expect(out.error).toContain("model-facing");
  expect(providers).toBe(0);
  expect(queued).toBe(0);
  expect(out.calls).toEqual([]);
});

// Regression: ordinary provider text used to fail JSON decoding and consume a recovery round.
test("mixed saved text and JSON use one accessor without losing pagination or raw receipts", async () => {
  const saved = new SavedResults([]);
  saved.add("plain", "notes", "Owner Mira; confirm consent before sending.");
  saved.add(
    "wrapped",
    "notes",
    JSON.stringify({
      text: "Owner Mira; confirm consent before sending.",
      isError: false,
    }),
  );
  saved.add(
    "json",
    "search",
    JSON.stringify({
      text: JSON.stringify({
        items: [{ id: 1 }],
        nextPageToken: "more",
        complete: false,
      }),
      isError: false,
    }),
  );
  let providers = 0;
  const out = await execute(
    'return await Promise.all(["plain","wrapped","json"].map(id=>results.data({id})));',
    {
      workerPath,
      signal: new AbortController().signal,
      invoke: async () => {
        providers++;
        return {};
      },
      retrieve: async (op, args) => saved.call(op, args),
    },
  );
  expect(out.status).toBe("completed");
  expect(out.value).toEqual([
    "Owner Mira; confirm consent before sending.",
    "Owner Mira; confirm consent before sending.",
    { items: [{ id: 1 }], nextPageToken: "more", complete: false },
  ]);
  expect(saved.ref("wrapped")).toMatchObject({
    format: "json",
    dataFormat: "text",
    access: "results.data",
  });
  expect(saved.ref("plain")).toMatchObject({
    format: "text",
    access: "results.read/search",
  });
  expect(JSON.parse(saved.text("wrapped")).isError).toBe(false);
  expect(providers).toBe(0);
});

test.each([
  '{"items":[',
  JSON.stringify({ text: '{"items":[', isError: false }),
  JSON.stringify({ text: '{"items":[]}', isError: false, truncated: true }),
])("partial saved evidence never decodes as a complete result: %s", async (text) => {
  const saved = new SavedResults([]);
  saved.add("partial", "source", text);
  let providers = 0;
  const out = await execute('return await results.data({id:"partial"});', {
    workerPath,
    signal: new AbortController().signal,
    invoke: async () => {
      providers++;
      return {};
    },
    retrieve: async (op, args) => saved.call(op, args),
  });
  expect(out.status).not.toBe("completed");
  expect(out.error).toMatch(/Incomplete|not complete JSON/);
  expect(saved.text("partial")).toBe(text);
  expect(providers).toBe(0);
  expect(saved.ref("partial")!.access).toBe("results.read/search");
});

// Real Bun worker. Decoded data is never decorated or copied; the opaque re-parse failure is explained where it surfaces.
test("decoded data is left exactly as it was, so defensive code and console output behave as before", async () => {
  const saved = new SavedResults([]);
  saved.add(
    "obj",
    "read_work",
    JSON.stringify({
      text: JSON.stringify({ owner: "Mira", n: [1] }),
      isError: false,
      awaitingApproval: false,
    }),
  );
  saved.add(
    "has",
    "read_work",
    JSON.stringify({
      text: JSON.stringify({ text: "real field" }),
      isError: false,
      awaitingApproval: false,
    }),
  );
  const run = (code: string) =>
    execute(code, {
      workerPath,
      signal: new AbortController().signal,
      invoke: async () => ({
        text: "x",
        structured: { owner: "live" },
        isError: false,
        awaitingApproval: false,
      }),
      retrieve: async (op, args) => saved.call(op, args),
    });
  const out =
    await run(`const o=await results.data({id:"obj"}),h=await results.data({id:"has"});
  const mine={owner:"mine"};const same=tools.data(mine)===mine;
  const raw=await tools.call("read_work",{});const live=tools.data(raw);
  const {text,...rest}=o;
  console.log(o);
  return {orElse:(o.text??o).owner,typeofText:typeof o.text,has:"text" in o,desc:Object.getOwnPropertyDescriptor(o,"text")??null,rest,same,mineKeys:Object.getOwnPropertyNames(mine),liveDesc:Object.getOwnPropertyDescriptor(live,"text")??null,rawDesc:Object.getOwnPropertyDescriptor(raw.structured,"text")??null,hText:h.text,keys:Object.keys(o),json:JSON.stringify(o)};`);
  expect(out.status).toBe("completed");
  const v = readJsonRecord(out.value);
  expect(v.orElse).toBe("Mira");
  expect(v.typeofText).toBe("undefined");
  expect(v.has).toBe(false);
  expect(v.desc).toBeNull();
  expect(v.rest).toEqual({ owner: "Mira", n: [1] });
  expect(v.same).toBe(true);
  expect(v.mineKeys).toEqual(["owner"]);
  expect(v.liveDesc).toBeNull();
  expect(v.rawDesc).toBeNull();
  expect(v.hText).toBe("real field");
  expect(v.keys).toEqual(["owner", "n"]);
  expect(v.json).toBe('{"owner":"Mira","n":[1]}');
  expect(out.stdout).not.toContain("Getter");
  expect(out.stdout).not.toContain("text");
});

test("re-parsing results.data output fails with an explanation, and only then", async () => {
  const saved = new SavedResults([]);
  saved.add(
    "obj",
    "read_work",
    JSON.stringify({
      text: JSON.stringify({ owner: "Mira" }),
      isError: false,
      awaitingApproval: false,
    }),
  );
  const run = (code: string) =>
    execute(code, {
      workerPath,
      signal: new AbortController().signal,
      invoke: async () => ({
        text: '{"owner":"Mira"}',
        isError: false,
        awaitingApproval: false,
      }),
      retrieve: async (op, args) => saved.call(op, args),
    });
  const bad = await run(
    'const r=await results.data({id:"obj"});return JSON.parse(r.text);',
  );
  expect(bad.status).toBe("error");
  expect(bad.error).toContain("JSON");
  expect(bad.error).toContain("already returns the decoded payload");
  const live = await run(
    'const r=tools.data(await tools.call("read_work",{}));return JSON.parse(r.text);',
  );
  expect(live.error).toContain("already returns the decoded payload");
  // An unrelated JSON failure in code that never read decoded data keeps its message untouched.
  const unrelated = await run("return JSON.parse(undefined);");
  expect(unrelated.status).toBe("error");
  expect(unrelated.error).not.toContain("already returns");
  // Unrelated, non-JSON failures after reading data are not rewritten.
  const other = await run(
    'await results.data({id:"obj"});throw Error("boom undefined");',
  );
  expect(other.error).not.toContain("already returns");
});

// One hosted chat (`const h=await q.help({topic:"fork"}); h.value.text`) and another (`results.data` of an object with a
// text field, then `t.value.text`): both failed with only "undefined is not an object (evaluating 'h.value.text')".
test("reading .value on a helper result or a payload with a text field explains the wrapper; a plain undefined read does not", async () => {
  const saved = new SavedResults([]);
  saved.add(
    "guide",
    "execute_code",
    JSON.stringify({
      status: "completed",
      stdout: "",
      value: { source: "docs/FORKING.md", text: "the guide" },
      calls: [],
    }),
  );
  const run = (code: string) =>
    execute(code, {
      workerPath,
      signal: new AbortController().signal,
      invoke: async () => ({
        text: "{}",
        isError: false,
        awaitingApproval: false,
      }),
      retrieve: async (op, args) =>
        op === "help"
          ? { source: "docs/FORKING.md", text: "the guide" }
          : saved.call(op, args),
    });
  const help = await run(
    'const h=await q.help({topic:"fork"});return h.value.text;',
  );
  expect(help.status).toBe("error");
  expect(help.error).toContain(
    "q.help already returns its result, here an object with a text field; the {status, value} wrapper is only in the step's result. Read .text on it directly",
  );
  const data = await run(
    'const t=await results.data({id:"guide"});const text=t.value.text;return text;',
  );
  expect(data.error).toContain(
    "results.data already returns the decoded payload, here an object with a text field",
  );
  expect(data.error).toContain("no .value, no JSON.parse");
  expect(
    (await run('const t=await results.data({id:"guide"});return t.text;'))
      .value,
  ).toBe("the guide");
  // Not a read through .value: untouched, after either helper.
  expect(
    (
      await run(
        'const h=await q.help({topic:"fork"});const o={};return o.missing.x;',
      )
    ).error,
  ).not.toContain("already returns");
  expect(
    (
      await run(
        'const t=await results.data({id:"guide"});const o={};return o.missing.x;',
      )
    ).error,
  ).not.toContain("already returns");
});

// Last-pass review, Dec 4, 2026: only a public helper's own result is described, and a payload with its own `value` field is never "corrected".
test("the hint never blames a later unrelated helper, and stays out when the payload really has a value field", async () => {
  const saved = new SavedResults([]);
  saved.add(
    "exec",
    "execute_code",
    JSON.stringify({
      status: "completed",
      stdout: "",
      value: { facts: [1] },
      calls: [],
    }),
  );
  saved.add(
    "graph",
    "read_mail",
    JSON.stringify({
      text: JSON.stringify({ value: [{ subject: "hi" }] }),
      isError: false,
      awaitingApproval: false,
    }),
  );
  const run = (code: string) =>
    execute(code, {
      workerPath,
      signal: new AbortController().signal,
      invoke: async () => ({
        text: "{}",
        isError: false,
        awaitingApproval: false,
      }),
      retrieve: async (op, args) =>
        op === "help"
          ? { source: "docs/FORKING.md", text: "the guide" }
          : saved.call(op, args),
    });
  // results.json of an execution snapshot really has .value: a wrong path below it gets no misleading hint.
  const json = await run(
    'const j=await results.json({id:"exec"});return j.value.missing.deep;',
  );
  expect(json.status).toBe("error");
  expect(json.error).not.toContain("already returns");
  expect(
    (await run('const j=await results.json({id:"exec"});return j.value.facts;'))
      .value,
  ).toEqual([1]);
  // A {value:[...]} list (Microsoft Graph style): `.value` is right, so no hint.
  expect(
    (
      await run(
        'const g=await results.data({id:"graph"});return g.value[5].subject;',
      )
    ).error,
  ).not.toContain("already returns");
  // A results.list after q.help does not take over the hint.
  const later = await run(
    'const h=await q.help({topic:"fork"});await results.list({});return h.value.text;',
  );
  expect(later.error).toContain("q.help already returns its result");
});
