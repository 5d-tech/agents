// Deterministic timing checks for a trace of one pose versus the entire timeline.
import { expect, test } from "bun:test";
import { duration, estimateSeconds, RenderClock } from "../src/timing.ts";

test("a minute per 1024-sample frame projects to 72 minutes for 72 frames", () => {
  const timing = { seconds: 60, frames: 1, samples: 1024 };
  expect(estimateSeconds(undefined, 1024, 1)).toBeUndefined();
  expect(estimateSeconds(timing, 1024, 1)).toBe(60);
  expect(estimateSeconds(timing, 1024, 72)).toBe(4320);
  expect(estimateSeconds(timing, 256, 72)).toBe(1080);
  expect(estimateSeconds(timing, 0, 72)).toBeUndefined();
  expect(
    estimateSeconds({ seconds: 90, frames: 3, samples: 256 }, 256, 72),
  ).toBe(2160);
  expect(duration(4320)).toBe("1h 12m");
});

test("the active job uses actual sample deltas, excludes hidden time and adapts to slow frames", () => {
  const timer = new RenderClock(0);
  expect(timer.remaining(0, 1, 2000)).toBeUndefined();
  expect(timer.remaining(0.25, 1, 20000)).toBeUndefined();
  expect(timer.remaining(0.5, 1, 35000)).toBe(30);
  timer.visibility(true, 35000);
  timer.visibility(false, 135000);
  expect(timer.remaining(0.75, 1, 150000)).toBe(15);
  expect(timer.remaining(1, 1, 165000)).toBe(0);
  expect(timer.elapsed(165000)).toBe(65);
  const animation = new RenderClock(0);
  expect(animation.remaining(1, 4, 1000)).toBe(3);
  expect(animation.remaining(2, 4, 6000)).toBe(6);
  expect(animation.remaining(3.5, 4, 7000)).toBe(1);
});

test("a short preview pays shader initialization once when projecting a longer render", () => {
  const clock = new RenderClock(0);
  clock.remaining(1 / 16, 1, 550);
  const preview = { ...clock.measurement(1, 1300), frames: 1, samples: 16 };
  expect(preview.startup).toBeCloseTo(0.5);
  expect(estimateSeconds(preview, 16, 1)).toBeCloseTo(1.3);
  expect(estimateSeconds(preview, 1024, 1)).toBeCloseTo(51.7);
  expect(estimateSeconds(preview, 16, 72)).toBeCloseTo(58.1);
  const film = new RenderClock(0);
  film.remaining(1 / 16, 72, 550);
  expect(film.remaining(1, 72, 1300)).toBeCloseTo(56.8);
});

test("increasing samples does not multiply measured denoising and encoding time", () => {
  const clock = new RenderClock(0);
  clock.remaining(0.25, 1, 300);
  clock.sampled(600);
  const result = { ...clock.measurement(1, 800), samples: 4, frames: 1 };
  expect(result.startup).toBeCloseTo(0.2);
  expect(result.finishingSeconds).toBeCloseTo(0.2);
  expect(estimateSeconds(result, 8, 3)).toBeCloseTo(3.2);
});

test("live ETA includes the entire denoising pass for the current partial frame", () => {
  const clock = new RenderClock(0);
  clock.remaining(0.25, 3, 300);
  clock.sampled(600);
  clock.finishFrame(800);
  expect(clock.remaining(1.5, 3, 1000)).toBeCloseTo(1);
});
