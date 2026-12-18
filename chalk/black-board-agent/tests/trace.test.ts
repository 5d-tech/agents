import { expect, test } from "bun:test";
import { num } from "@agency/chalk/num";
import type { Op } from "@agency/chalk/ops";
import { renderBoard } from "@agency/chalk/raster";
import { decodePng, traceImage } from "../src/board/trace.ts";

const picture = (ops: Op[]) =>
  decodePng(
    renderBoard(
      [
        {
          id: "x",
          line: "",
          ops: [{ op: "color", t: "#ffffff" }, { op: "width", a: [6] }, ...ops],
          bbox: [0, 0, 0, 0],
          dx: 0,
          dy: 0,
          k: 1,
        },
      ],
      { scale: 0.5 },
    ),
  );

test("a traced circle and line come back as a few strokes, fitted into the box", () => {
  const img = picture([
    { op: "circle", a: [800, 450, 200] },
    { op: "line", a: [200, 800, 600, 800] },
  ]);
  expect(img.w).toBe(800);
  const t0 = performance.now();
  const traced = traceImage(img, [0, 0, 1600, 900]);
  expect(performance.now() - t0).toBeLessThan(500);
  expect(traced.strokes).toBeGreaterThanOrEqual(2);
  expect(traced.strokes).toBeLessThanOrEqual(4);
  // The ink keeps its shape: a box twice the picture's ink is filled edge to edge in one direction.
  const [x, y, x1, y1] = traced.bbox;
  const w = x1 - x;
  const h = y1 - y;
  expect(x).toBeGreaterThanOrEqual(0);
  expect(y).toBeGreaterThanOrEqual(0);
  expect(Math.max(w / 1600, h / 900)).toBeCloseTo(1, 1);
  // The longest stroke (drawn first) is the circle: its points sit on one radius.
  const first = traced.ops.find((o) => o.op === "path")?.a ?? [];
  const xs = first.filter((_, i) => i % 2 === 0);
  const ys = first.filter((_, i) => i % 2 === 1);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const radii = xs.map((v, i) => Math.hypot(v - cx, num(ys, i) - cy));
  const mean = radii.reduce((s, r) => s + r, 0) / radii.length;
  expect(Math.max(...radii.map((r) => Math.abs(r - mean))) / mean).toBeLessThan(
    0.08,
  );
});

test("dark lines on a light ground trace the same way", () => {
  const img = picture([{ op: "line", a: [300, 300, 1300, 600] }]);
  const inverted = { ...img, px: img.px.map((v) => 255 - v) };
  expect(traceImage(inverted, [0, 0, 1600, 900]).strokes).toBe(1);
});
