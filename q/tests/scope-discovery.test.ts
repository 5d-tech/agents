// Real discovery and runtime boundary with typed synthetic account/scheduler dependencies.
// Account-selection ranking and schedule dispatch/denial/unknown mechanics; model choices use the opt-in probe.
import { expect, test } from "bun:test";
import { callRuntime, searchTools } from "../src/runtime.ts";
import { scopeFixture } from "./scope-fixture.ts";

const signal = () => new AbortController().signal;
test("discovery finds an account by connector identity even when the tool name is generic", async () => {
  const f = scopeFixture();
  const found = JSON.parse(
    await searchTools(f.runtime, "sam@work.example.test", signal()),
  );
  expect(found.tools.map((t: { name: string }) => t.name)).toEqual([
    "calendar_b_events",
  ]);
  expect(found.tools[0].connector).toBe("Work · sam@work.example.test");
  expect(f.calls).toEqual([]);
});
test("work account identity ranks above otherwise identical personal operations", async () => {
  const f = scopeFixture();
  const found = JSON.parse(
    await searchTools(f.runtime, "work calendar", signal()),
  );
  expect(found.tools[0].name).toBe("calendar_b_events");
  expect(found.tools.map((t: { name: string }) => t.name)).toContain(
    "calendar_a_events",
  );
});
test.each([
  "approved",
  "denied",
  "unknown",
] as const)("scheduling %s is dispatched once without automatic replay", async (mode) => {
  const f = scopeFixture(mode);
  const args = {
    at: "2030-02-01T08:00:00-05:00",
    prompt: "Fresh work brief in this chat; America/New_York.",
  };
  if (mode === "unknown")
    await expect(
      callRuntime(f.runtime, "schedule_resume", args, signal()),
    ).rejects.toThrow("No automatic retry");
  else {
    const out = await callRuntime(f.runtime, "schedule_resume", args, signal());
    expect(out.isError).toBe(mode === "denied");
  }
  expect(f.calls).toEqual([{ name: "schedule_resume", args }]);
  expect(f.reminders).toHaveLength(mode === "denied" ? 0 : 1);
});
