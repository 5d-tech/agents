// Real HTTP + SDK integration against a stateful host fake: approved writes succeed; denial, revocation and changed grants reject.
import { afterEach, expect, test } from "bun:test";
import { limits } from "../src/config.ts";
import { callRuntime, searchTools } from "../src/runtime.ts";
import { runtimeFixture } from "./runtime-fixture.ts";

const fixtures: ReturnType<typeof runtimeFixture>[] = [];
afterEach(() => {
  for (const fixture of fixtures.splice(0)) fixture.server.stop(true);
});
function fixture() {
  const f = runtimeFixture();
  fixtures.push(f);
  return f;
}
const cfg = { ...limits, approvalPollMs: 5, approvalMs: 1000 };

test("approved writes redeem the original arguments exactly once", async () => {
  const f = fixture();
  const args = { value: "original" };
  const outcome = await callRuntime(
    f.runtime,
    "fixture_write",
    args,
    new AbortController().signal,
    {
      waiting() {
        args.value = "changed later";
        f.state.decision = "approved";
      },
      settled() {},
    },
    cfg,
  );
  expect(outcome.isError).toBe(false);
  expect(f.state.writes).toEqual([{ value: "original" }]);
  expect(f.state.requests.map((r) => r.arguments)).toEqual([
    { value: "original" },
    { value: "original" },
  ]);
  expect(f.state.requests.map((r) => r.requestState ?? null)).toEqual([
    null,
    "synthetic-approval",
  ]);
});
test("denied writes produce no side effect", async () => {
  const f = fixture();
  f.state.decision = "denied";
  const r = await callRuntime(
    f.runtime,
    "fixture_write",
    { value: "denied" },
    new AbortController().signal,
    undefined,
    cfg,
  );
  expect(r.isError).toBe(true);
  expect(f.state.writes).toEqual([]);
});
test("grant removal while awaiting approval rejects redemption", async () => {
  const f = fixture();
  await expect(
    callRuntime(
      f.runtime,
      "fixture_write",
      { value: "removed" },
      new AbortController().signal,
      {
        waiting() {
          f.state.attached = false;
          f.state.decision = "approved";
        },
        settled() {},
      },
      cfg,
    ),
  ).rejects.toThrow();
  expect(f.state.writes).toEqual([]);
  expect(f.state.requests.length).toBe(2);
  expect(
    JSON.parse(
      await searchTools(f.runtime, "fixture", new AbortController().signal),
    ).tools,
  ).toEqual([]);
});
test("revoked runtime credentials reject before a write is dispatched", async () => {
  const f = fixture();
  f.state.revoked = true;
  await expect(
    callRuntime(
      f.runtime,
      "fixture_write",
      { value: "revoked" },
      new AbortController().signal,
      undefined,
      cfg,
    ),
  ).rejects.toThrow();
  expect(f.state.requests).toEqual([]);
  expect(f.state.writes).toEqual([]);
});
test("cancellation during approval prevents later redemption", async () => {
  const f = fixture();
  const c = new AbortController();
  await expect(
    callRuntime(
      f.runtime,
      "fixture_write",
      { value: "cancelled" },
      c.signal,
      {
        waiting() {
          c.abort();
          f.state.decision = "approved";
        },
        settled() {},
      },
      cfg,
    ),
  ).rejects.toThrow();
  expect(f.state.requests.length).toBe(1);
  expect(f.state.writes).toEqual([]);
});
test("an ambiguous response after a write is never retried", async () => {
  const f = fixture();
  f.state.decision = "approved";
  f.state.ambiguous = true;
  await expect(
    callRuntime(
      f.runtime,
      "fixture_write",
      { value: "one" },
      new AbortController().signal,
      undefined,
      cfg,
    ),
  ).rejects.toThrow("No automatic retry");
  expect(f.state.writes).toEqual([{ value: "one" }]);
  expect(f.state.requests.length).toBe(2);
});
test("unknown tools are rejected against a fresh catalog", async () => {
  const f = fixture();
  await expect(
    callRuntime(
      f.runtime,
      "invented",
      {},
      new AbortController().signal,
      undefined,
      cfg,
    ),
  ).rejects.toThrow("not currently attached");
  expect(f.state.requests).toEqual([]);
});
test("tool search returns current complete schemas without stale grants", async () => {
  const f = fixture();
  const signal = new AbortController().signal;
  expect(
    JSON.parse(
      await searchTools(f.runtime, "write", signal, undefined, "schema"),
    ).tools[0].inputSchema.required,
  ).toEqual(["value"]);
  f.state.attached = false;
  expect(
    JSON.parse(await searchTools(f.runtime, "write", signal)).tools,
  ).toEqual([]);
});

// Already-granted writes can commit on the first call; its transport failure is ambiguous too.
test("a lost initial write response reports uncertainty without retry", async () => {
  const f = fixture();
  f.state.skipApproval = true;
  f.state.decision = "approved";
  f.state.ambiguous = true;
  await expect(
    callRuntime(
      f.runtime,
      "fixture_write",
      { value: "initial" },
      new AbortController().signal,
      undefined,
      cfg,
    ),
  ).rejects.toThrow("No automatic retry");
  expect(f.state.writes).toEqual([{ value: "initial" }]);
  expect(f.state.requests.length).toBe(1);
});

test("revocation during approval prevents the pending write", async () => {
  const f = fixture();
  await expect(
    callRuntime(
      f.runtime,
      "fixture_write",
      { value: "revoked later" },
      new AbortController().signal,
      {
        waiting() {
          f.state.revoked = true;
          f.state.decision = "approved";
        },
        settled() {},
      },
      cfg,
    ),
  ).rejects.toThrow("No automatic retry");
  expect(f.state.requests.length).toBe(1);
  expect(f.state.writes).toEqual([]);
});

test("an exhausted approval budget sends no redemption", async () => {
  const f = fixture();
  await expect(
    callRuntime(
      f.runtime,
      "fixture_write",
      { value: "expired" },
      new AbortController().signal,
      undefined,
      { ...cfg, approvalMs: 0 },
    ),
  ).rejects.toThrow("Approval wait expired");
  expect(f.state.requests.length).toBe(1);
  expect(f.state.writes).toEqual([]);
});

// Schema field names can expose capabilities not mentioned in the prompt or description.
test("schema-only capabilities are discoverable and exact schema lookup ignores preview limits", async () => {
  const f = fixture();
  const signal = new AbortController().signal;
  const found = JSON.parse(await searchTools(f.runtime, "value", signal));
  expect(found.tools.map((t: { name: string }) => t.name)).toEqual([
    "fixture_write",
  ]);
  const exact = JSON.parse(
    await searchTools(f.runtime, "fixture_write", signal, 1024),
  );
  expect(exact.tools[0].inputSchema.properties.value.type).toBe("string");
  f.state.schemaDetail = "x".repeat(70000);
  const large = JSON.parse(
    await searchTools(f.runtime, "fixture_write", signal),
  );
  expect(large.tools[0].inputSchema.properties.value.description).toBe(
    f.state.schemaDetail,
  );
  f.state.decision = "approved";
  const result = await callRuntime(
    f.runtime,
    exact.tools[0].name,
    { value: "schema-led" },
    signal,
    undefined,
    cfg,
  );
  expect(result.isError).toBe(false);
  expect(f.state.writes).toEqual([{ value: "schema-led" }]);
});
