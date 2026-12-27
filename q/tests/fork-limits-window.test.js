// The window's stop text names the session's own idle and answer limits (the view carries the effective values).
import { expect, test } from "bun:test";
import { durationWords, stopReasonText } from "../scene/fork-window.js";

test("the window's stop text names the session's own limits", () => {
  expect(stopReasonText("idle", { idleMinutes: 90 })).toContain("90 minutes");
  expect(stopReasonText("idle", { idleMinutes: 1 })).toContain("1 minute ");
  expect(stopReasonText("idle", { idleMinutes: 120 })).toContain("2 hours");
  expect(stopReasonText("idle")).toContain("10 minutes");
  expect(stopReasonText("turn_timeout", { answerSeconds: 300 })).toContain(
    "longer than 5 minutes",
  );
  expect(stopReasonText("turn_timeout", { answerSeconds: 45 })).toContain(
    "longer than 45 seconds",
  );
  expect(stopReasonText("turn_timeout")).toContain("longer than 2 minutes");
  expect(durationWords(0)).toBe("");
});
