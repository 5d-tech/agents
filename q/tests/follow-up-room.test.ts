// The follow-up rebuild measures the wire overshoot (tools, notice, cache-marker wrappers) and re-projects once into that much less room.
import { expect, test } from "bun:test";
import { rebuildWithRoom } from "../src/follow-up-room.ts";
import type { ChatMessage } from "../vendor/axe-kit/model.ts";

const extra: ChatMessage[] = [{ role: "user", content: "Revise." }];
const history = (chars: number): ChatMessage[] => [
  { role: "user", content: "h".repeat(chars) },
];
const size = (m: ChatMessage[]) => JSON.stringify(m).length;
// A fake wire: the messages plus a fixed overhead (tools, wrappers) against a limit.
const wire = (limit: number, overhead: number) => (m: ChatMessage[]) =>
  size(m) + overhead - limit;

test("a first attempt that fits is used as it is, with one projection", () => {
  let calls = 0;
  const out = rebuildWithRoom({
    extra,
    budget: 1000,
    project: (c) => {
      calls++;
      return history(c);
    },
    overshoot: wire(5000, 500),
  });
  expect(calls).toBe(1);
  expect(size(out!)).toBeLessThan(5000);
});
test("a first attempt that overshoots the wire by the real overhead is re-projected once into that much less room", () => {
  const budgets: number[] = [];
  const out = rebuildWithRoom({
    extra,
    budget: 3000,
    project: (c) => {
      budgets.push(c);
      return history(c);
    },
    overshoot: wire(3000, 1500),
  });
  expect(budgets).toHaveLength(2);
  expect(budgets[1]!).toBeLessThan(budgets[0]! - 1000); // reduced by the measured overshoot plus a small margin
  expect(out).toBeDefined();
  expect(size(out!) + 1500).toBeLessThanOrEqual(3000);
});
test("when the second attempt still does not fit, or the projector throws, nothing is returned (the caller keeps the draft)", () => {
  expect(
    rebuildWithRoom({
      extra,
      budget: 3000,
      project: () => history(4000),
      overshoot: wire(3000, 0),
    }),
  ).toBeUndefined(); // a floor the projector cannot go below
  expect(
    rebuildWithRoom({
      extra,
      budget: 3000,
      project: () => {
        throw Error("floor");
      },
      overshoot: wire(3000, 0),
    }),
  ).toBeUndefined();
});

test("an overshoot that exists only in bytes (the characters fit, the text is non-ASCII) is measured and re-projected", () => {
  const bytes = (m: ChatMessage[]) => Buffer.byteLength(JSON.stringify(m));
  const over = (limit: number) => (m: ChatMessage[]) =>
    Math.max(JSON.stringify(m).length - limit, bytes(m) - limit); // the harness takes the larger of the two
  const wide = (chars: number): ChatMessage[] => [
    { role: "user", content: "é".repeat((Math.max(0, chars - 40) / 1) | 0) },
  ]; // 1 char, 2 bytes each
  const budgets: number[] = [];
  const out = rebuildWithRoom({
    extra,
    budget: 3000,
    project: (c) => {
      budgets.push(c);
      return wide(c);
    },
    overshoot: over(3500),
  });
  expect(JSON.stringify(wide(3000)).length).toBeLessThanOrEqual(3500); // the characters fit on the first attempt
  expect(bytes([...wide(3000), ...extra])).toBeGreaterThan(3500); // the bytes do not
  expect(budgets.length).toBe(2);
  expect(out).toBeDefined();
  expect(bytes(out!)).toBeLessThanOrEqual(3500);
  // chars-only measurement would have accepted the first attempt
  expect(
    rebuildWithRoom({
      extra,
      budget: 3000,
      project: wide,
      overshoot: (m) => JSON.stringify(m).length - 3500,
    })!.length,
  ).toBe(2);
});
