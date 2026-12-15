// The page-to-spread rule behind OpenBook's `goTo`: an `open` cue for a book
// that is already open turns it to the cued page instead of leaving page 1.
import { describe, expect, test } from "bun:test";
import {
  goToAction,
  queuedSpread,
  spreadFor,
} from "../src/components/book/spread";

describe("spreadFor", () => {
  test("pages 1 and 2 share spread 0, pages 3 and 4 share spread 1", () => {
    expect([1, 2, 3, 4, 5].map((p) => spreadFor(p, 6))).toEqual([
      0, 0, 1, 1, 2,
    ]);
  });

  test("a page past the end lands on the last spread", () => {
    expect(spreadFor(99, 5)).toBe(2);
  });

  test("a page below 1, or an empty book, lands on spread 0", () => {
    expect(spreadFor(0, 4)).toBe(0);
    expect(spreadFor(-3, 4)).toBe(0);
    expect(spreadFor(5, 0)).toBe(0);
  });
});

describe("goToAction", () => {
  test("an opening book starts on the page", () => {
    expect(goToAction("opening", false)).toBe("start");
  });

  test("an open book flips, or queues the target during a turn", () => {
    expect(goToAction("open", false)).toBe("flip");
    expect(goToAction("open", true)).toBe("queue");
  });

  test("a closing book tells the caller to reopen it, turning or not", () => {
    expect(goToAction("closing", false)).toBe("reopen");
    expect(goToAction("closing", true)).toBe("reopen");
  });
});

describe("queuedSpread", () => {
  test("nothing queued means nothing to flip to", () => {
    expect(queuedSpread(undefined, 1)).toBeUndefined();
  });

  test("a queued spread other than the shown one is the target", () => {
    expect(queuedSpread(3, 1)).toBe(3);
    expect(queuedSpread(0, 2)).toBe(0);
  });

  test("a queued spread already shown needs no flip", () => {
    expect(queuedSpread(2, 2)).toBeUndefined();
  });
});
