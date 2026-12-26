// Real formatter and turn receipt. Covers zero, sub-second, threshold, missing and negative timestamps.
import { expect, test } from "bun:test";
import { formatDuration } from "../scene/duration.js";
import { elapsedLabel } from "../scene/terminal.js";

test("durations below a second display milliseconds without changing longer execution precision", () => {
  for (const [ms, label] of [
    [0, "0ms"],
    [29, "29ms"],
    [999, "999ms"],
    [1000, "1.0s"],
    [1250, "1.3s"],
    [-1, "0ms"],
  ])
    expect(formatDuration(ms)).toBe(label);
  expect(formatDuration(NaN)).toBeNull();
  expect(elapsedLabel({ status: "complete", started: 1000, ended: 1029 })).toBe(
    "29ms",
  );
  expect(elapsedLabel({ status: "running", started: 1000 }, 1999)).toBe(
    "999ms",
  );
  expect(elapsedLabel({ status: "complete", started: 1000, ended: 2000 })).toBe(
    "1s",
  );
});
test("an hours-old or clock-skewed running turn reads as hours or days, never as an enormous second count", () => {
  expect(elapsedLabel({ status: "running", started: 0 }, 3599000)).toBe(
    "3599s",
  );
  expect(elapsedLabel({ status: "running", started: 0 }, 3600000)).toBe(
    "1h 00m",
  );
  expect(
    elapsedLabel({ status: "running", started: 0 }, 3600000 * 5 + 60000 * 7),
  ).toBe("5h 07m");
  expect(
    elapsedLabel(
      { status: "running", started: 1730000000000 },
      1730000000000 + 66177210 * 1000,
    ),
  ).toBe("765d 22h");
  // Execution durations (one decimal) are unchanged.
  expect(formatDuration(7200000)).toBe("7200.0s");
});
