import { expect, test } from "bun:test";
import type { Pen, Surface } from "../src/canvas/board.ts";
import type { Step, Stroke } from "../src/strokes.ts";

// The animator runs in the browser; a stub frame loop and a fake board are enough here.
globalThis.requestAnimationFrame = () => 0;
const { Animator } = await import("../src/canvas/board.ts");

function fakeBoard() {
  const drawn: string[] = [];
  const board: Surface = {
    add: (s: Stroke) => {
      drawn.push(s.group ?? "?");
      return {
        group: s.group ?? "",
        color: s.color,
        width: s.width,
        pts: s.pts,
        cum: [0],
        total: 0,
        drawn: 0,
      };
    },
    drawTo: () => {},
    tip: () => ({ x: 0, y: 0 }),
    placed: (_group: string, x: number, y: number) => ({ x, y }),
    erase: (ids: string[]) => {
      drawn.push(`-${ids.join(" ")}`);
    },
    clear: () => {},
    update: () => {},
    setView: () => {},
    toScreen: () => [0, 0],
  };
  return { board, drawn };
}

const pen: Pen = {
  classList: { add() {}, remove() {}, toggle: () => false },
  style: { transform: "", setProperty() {} },
};

const ink = (group: string): Step => ({
  kind: "stroke",
  stroke: {
    color: "#fff",
    width: 3,
    pts: [0, 0, 10, 0],
    speed: 300,
    pace: 1,
    cls: "shape",
    group,
  },
});
const draw = (id: string): Step[] => [
  { kind: "erase", ids: [id] },
  ink(id),
  ink(id),
];

test("a fix to something the pen hasn't reached replaces it; once started, it's redrawn", () => {
  const { board, drawn } = fakeBoard();
  const a = new Animator(board, pen);
  a.enqueue(draw("roof"), "roof");
  a.enqueue(draw("chimney"), "chimney");
  // The look fixes the chimney while the pen is still queued on the roof.
  expect(a.dropQueued(["chimney"])).toBe(1);
  a.enqueue(draw("chimney"), "chimney");
  a.finishAll();
  expect(drawn).toEqual([
    "-roof",
    "roof",
    "roof",
    "-chimney",
    "chimney",
    "chimney",
  ]);
  // Already drawn: nothing to drop; the fix erases and redraws.
  expect(a.dropQueued(["roof"])).toBe(0);
});

test("the pen travels to where a pinned object's stroke starts, not to its local (0, 0)", () => {
  // A board where object "hl" is pinned 500 px right and 300 px down.
  const at = (group: string, x: number, y: number) =>
    group === "hl" ? { x: x + 500, y: y + 300 } : { x, y };
  const { board } = fakeBoard();
  const pinned: Surface = {
    ...board,
    placed: at,
    tip: (rec) => at(rec.group, 10, 0),
    toScreen: (x, y) => [x, y],
  };
  const frames: FrameRequestCallback[] = [];
  globalThis.requestAnimationFrame = (cb) => frames.push(cb);
  const shown: string[] = [];
  const cursor: Pen = {
    classList: pen.classList,
    style: {
      set transform(v: string) {
        shown.push(v);
      },
      get transform() {
        return shown.at(-1) ?? "";
      },
      setProperty() {},
    },
  };
  const a = new Animator(pinned, cursor);
  a.enqueue([ink("hl"), ink("hl"), ink("hl")], "hl");
  for (let now = 0; now < 2000 && (a.busy || now === 0); now += 16)
    frames.shift()?.(now);
  a.stop();
  globalThis.requestAnimationFrame = () => 0;
  const xs = shown.map((v) => Number(/translate3d\(([-\d.]+)px/.exec(v)?.[1]));
  // Once the pen has reached the object it stays there: no trip back toward
  // the corner between strokes.
  const first = xs.findIndex((x) => x >= 500);
  expect(first).toBeGreaterThan(-1);
  expect(Math.min(...xs.slice(first))).toBeGreaterThanOrEqual(500);
});
