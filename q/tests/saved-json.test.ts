// Real Bun child and SavedResults index; synthetic retained evidence. Complete JSON paging,
// invalid/missing data and budgets; no external dispatch or write recovery permitted.
import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { limits } from "../src/config.ts";
import { execute } from "../src/execute.ts";
import { readSavedJson } from "../src/saved-json.ts";
import { SavedResults } from "../src/saved-results.ts";

const workerPath = fileURLToPath(new URL("../src/child.ts", import.meta.url));
test.each([
  4101, 12000,
])("complete JSON of %s characters recovers its tail across bounded pages", async (size) => {
  const saved = new SavedResults([]);
  const value = {
    name: "brief",
    padding: "😀".repeat(size / 2),
    caveat: "approval required",
    owner: "Mira",
  };
  saved.add("brief", "execute_code", JSON.stringify({ value }));
  const offsets: number[] = [];
  let providers = 0;
  const out = await execute(
    'const r=await results.json({id:"brief"});return {owner:r.value.owner,caveat:r.value.caveat};',
    {
      workerPath,
      signal: new AbortController().signal,
      invoke: async () => {
        providers++;
        return null;
      },
      retrieve: async (op, args) => {
        offsets.push(Number(args.offset));
        return saved.call(op, args);
      },
    },
  );
  expect(out.status).toBe("completed");
  expect(out.value).toEqual({ owner: "Mira", caveat: "approval required" });
  expect(providers).toBe(0);
  expect(offsets).toEqual(
    Array.from(
      { length: Math.ceil(JSON.stringify({ value }).length / 4000) },
      (_, i) => i * 4000,
    ),
  );
});
test.each([
  "missing",
  "invalid",
  "budget",
])("JSON retrieval refuses %s without provider replay", async (mode) => {
  const saved = new SavedResults([]);
  if (mode !== "missing")
    saved.add(
      "brief",
      "execute_code",
      mode === "invalid"
        ? "not JSON"
        : JSON.stringify({ padding: "x".repeat(9000) }),
    );
  let providers = 0;
  const out = await execute('return await results.json({id:"brief"});', {
    workerPath,
    signal: new AbortController().signal,
    limits: { ...limits, maxRetrievals: mode === "budget" ? 1 : 128 },
    invoke: async () => {
      providers++;
      return null;
    },
    retrieve: async (op, args) => saved.call(op, args),
  });
  expect(out.status).not.toBe("completed");
  expect(out.error).toContain(
    mode === "missing"
      ? "unavailable"
      : mode === "invalid"
        ? "not valid JSON"
        : "Tool call limit exceeded",
  );
  expect(providers).toBe(0);
});
test("inconsistent pages fail instead of parsing or looping", async () => {
  await expect(
    readSavedJson({ id: "x" }, async () => ({
      id: "x",
      offset: 0,
      text: "{}",
      totalChars: 3,
      nextOffset: 0,
    })),
  ).rejects.toThrow("Incomplete saved JSON pages");
});
