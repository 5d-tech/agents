// Real Intl conversion: explicit offsets, date rollover and DST; rejects ambiguous inputs.
// Pins HELPERS q.time. No external services or fake clocks.
import { expect, test } from "bun:test";
import { localTime } from "../src/time.ts";

test("UTC updates move to the previous local day rather than becoming morning updates", () => {
  expect(
    localTime({
      instant: "2026-11-25T02:58:47.647Z",
      timeZone: "America/New_York",
    }),
  ).toMatchObject({ date: "2026-11-24", time: "9:58:47 PM", zone: "EST" });
  expect(
    localTime({
      instant: "2026-11-24T21:58:47-05:00",
      timeZone: "America/New_York",
    }),
  ).toMatchObject({ date: "2026-11-24", time: "9:58:47 PM" });
  expect(
    localTime({ instant: "2026-11-25T23:30:00Z", timeZone: "Asia/Tokyo" }),
  ).toMatchObject({ date: "2026-11-26", time: "8:30:00 AM" });
});
test("daylight saving transitions preserve the instant and distinguish repeated wall times", () => {
  expect(
    localTime({
      instant: "2026-11-01T05:30:00Z",
      timeZone: "America/New_York",
    }),
  ).toMatchObject({ time: "1:30:00 AM", zone: "EDT" });
  expect(
    localTime({
      instant: "2026-11-01T06:30:00Z",
      timeZone: "America/New_York",
    }),
  ).toMatchObject({ time: "1:30:00 AM", zone: "EST" });
  expect(
    localTime({
      instant: "2026-03-08T07:30:00Z",
      timeZone: "America/New_York",
    }),
  ).toMatchObject({ time: "3:30:00 AM", zone: "EDT" });
});
test("ambiguous dates and invalid zones do not silently use the host timezone", () => {
  for (const instant of [
    "2026-11-25",
    "2026-11-25T02:58:47",
    "bad",
    "2026-99-99T00:00:00Z",
  ])
    expect(() =>
      localTime({ instant, timeZone: "America/New_York" }),
    ).toThrow();
  for (const timeZone of ["", "Not/AZone"])
    expect(() =>
      localTime({ instant: "2026-11-25T02:58:47Z", timeZone }),
    ).toThrow();
});
