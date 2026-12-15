// The page's ChalkBoard, with a stand-in DOM: what it holds as the drawing
// (its listing and ids) must match what the canvas shows after each command.
import { expect, test } from "bun:test";

/** A DOM element with just the parts ChalkBoard and its canvas touch. */
class FakeElement {
  style = {
    cssText: "",
    width: "",
    height: "",
    transform: "",
    setProperty() {},
  };
  classList = { add() {}, remove() {}, toggle: () => false };
  className = "";
  innerHTML = "";
  id = "";
  width = 0;
  height = 0;
  clientWidth = 800;
  clientHeight = 600;
  /** The shadow root is the element itself. */
  attachShadow(): FakeElement {
    return this;
  }
  append(): void {}
  appendChild(): void {}
  setAttribute(): void {}
  remove(): void {}
  /** A 2D context where every method does nothing. */
  getContext() {
    return new Proxy({}, { get: () => () => {} });
  }
}

// The frame loop never runs: instant draws and commands need no animation.
Object.assign(globalThis, {
  document: { createElement: () => new FakeElement() },
  window: { devicePixelRatio: 1, innerWidth: 800, innerHeight: 600 },
  ResizeObserver: class {
    observe(): void {}
  },
  requestAnimationFrame: () => 0,
});
const { ChalkBoard } = await import("../src/embed/board.ts");

const CIRCLE = '<circle id="sun" cx="300" cy="300" r="80"/>';

test("a clear command empties the drawing, not only the canvas", () => {
  const board = new ChalkBoard();
  expect(board.draw(CIRCLE, { instant: true }).changed).toBe(true);
  expect(board.ids()).toEqual(["sun"]);

  board.control("clear");
  expect(board.ids()).toEqual([]);
  expect(board.listing()).toBe("");
  // The same element again is new, so it is drawn again.
  expect(board.draw(CIRCLE, { instant: true }).changed).toBe(true);

  board.controls([{ action: "clear" }]);
  expect(board.ids()).toEqual([]);
  expect(board.draw(CIRCLE, { instant: true }).changed).toBe(true);
  board.destroy();
});

test("replayed commands keep only their lasting effect: a clear, not a stop", () => {
  const board = new ChalkBoard();
  board.draw(CIRCLE, { instant: true });
  board.controls([{ action: "stop" }, { action: "clear" }], undefined, true);
  expect(board.paused).toBe(false);
  expect(board.ids()).toEqual([]);
  board.destroy();
});
