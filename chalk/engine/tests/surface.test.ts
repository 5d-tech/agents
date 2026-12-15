// Surfaces (what the chalk is drawn on) and marks pinned to page elements.
import { expect, test } from "bun:test";
import { anchorOf, placeOn } from "../src/anchor.ts";
import { Drawing } from "../src/drawing.ts";
import { inkFor, resolveColor, tone } from "../src/ink.ts";
import { CHALK, MARKER, SURFACES, surfaceNamed } from "../src/surface.ts";
import { type Element, parseElement } from "../src/svg.ts";

const el = (raw: string): Element => {
  const s = parseElement(raw);
  if (s.t !== "draw") throw new Error(`not a draw: ${raw}`);
  return s.el;
};
const { black, green, white, clear } = SURFACES;

test("each surface has inks it can show", () => {
  // Dark boards: chalk, and a dark color becomes white chalk.
  expect(resolveColor("red", black)).toBe(CHALK.red);
  expect(resolveColor("red", green)).toBe(CHALK.red);
  expect(resolveColor("black", black)).toBe(CHALK.white);
  expect(resolveColor(undefined, green)).toBe(CHALK.white);
  // A white board: marker, and white or a light color becomes black.
  expect(resolveColor("red", white)).toBe(MARKER.red);
  expect(resolveColor(undefined, white)).toBe(MARKER.black);
  expect(resolveColor("white", white)).toBe(MARKER.black);
  expect(resolveColor("#ffff66", white)).toBe(MARKER.black);
  expect(resolveColor("navy", white)).toBe(MARKER.blue);
  // Clear: the page could be any color, so any color goes; the default is red.
  expect(resolveColor(undefined, clear)).toBe(MARKER.red);
  expect(resolveColor("white", clear)).toBe(MARKER.white);
  expect(resolveColor("black", clear)).toBe(MARKER.black);
  expect(resolveColor("#123456", clear)).toBe("#123456");
  // Names are never looked up on the object's prototype.
  expect(resolveColor("constructor", clear)).toBe(MARKER.red);
  expect(surfaceNamed("clear")).toBe(clear);
  expect(surfaceNamed("toString")).toBeUndefined();
});

test("light chalk fades toward the board, and is see-through on a clear surface", () => {
  expect(tone("#ffffff", 0.5, black)).toBe("#858586");
  expect(tone("#000000", 0.5, white)).toBe("#7e7e7c");
  expect(tone("#e03131", 0.5, clear)).toBe("#e0313180");
  expect(tone("#e03131", 1, clear)).toBe("#e03131");
});

test("ink and shading follow the drawing's surface", () => {
  const raw =
    '<circle id="c" cx="50" cy="50" r="20" stroke="black" fill="black"/>';
  // On a dark board a black fill is no fill.
  expect(
    inkFor(el(raw), undefined, black).ops.some((o) => o.op === "hatch"),
  ).toBe(false);
  const onWhite = inkFor(el(raw), undefined, white);
  expect(onWhite.ops[0]).toEqual({ op: "color", t: MARKER.black });
  expect(onWhite.ops.some((o) => o.op === "hatch")).toBe(true);
  const d = new Drawing();
  d.surface = clear;
  const { change } = d.apply(
    parseElement('<line id="l" x1="0" y1="0" x2="9" y2="9"/>'),
  );
  expect(change?.t === "draw" && change.item.ops[0]).toEqual({
    op: "color",
    t: MARKER.red,
  });
});

test("a target pins an element; a shape with no geometry is drawn around it", () => {
  const box = { x: 100, y: 200, w: 300, h: 40 };
  expect(anchorOf(el('<rect id="r" x="0" y="0" width="5" height="5"/>'))).toBe(
    undefined,
  );
  const r = el('<rect id="r" target="#email" stroke="red"/>');
  const a = anchorOf(r);
  expect(a).toEqual({ selector: "#email", origin: [0, 0], around: true });
  if (!a) return;
  const placed = placeOn(r, a, box);
  expect([placed.dx, placed.dy]).toEqual([100, 200]);
  expect(placed.el.attrs).toMatchObject({
    x: "-6",
    y: "-6",
    width: "312",
    height: "52",
    stroke: "red",
  });
  // The source is the line as written, for the listing and for restating.
  expect(placed.el.source).toBe(r.source);

  // A loop passes outside the box's corners.
  const e = el('<ellipse id="e" target="#email" pad="0"/>');
  const ea = anchorOf(e);
  if (!ea) throw new Error("no anchor");
  const at = placeOn(e, ea, box).el.attrs;
  const n = (k: string) => Number(at[k] ?? Number.NaN);
  expect((n("cx") / n("rx")) ** 2 + (n("cy") / n("ry")) ** 2).toBeGreaterThan(
    0.99,
  );

  const u = el('<line id="u" target="#email"/>');
  const ua = anchorOf(u);
  if (!ua) throw new Error("no anchor");
  expect(placeOn(u, ua, box).el.attrs).toMatchObject({
    x1: "0",
    x2: "300",
    y1: "43",
  });
});

test("with geometry, a pinned element is placed from its origin", () => {
  const box = { x: 100, y: 200, w: 300, h: 40 };
  const t = el(
    '<text id="t" target="#email" origin="right" x="12" y="6">this one</text>',
  );
  const a = anchorOf(t);
  expect(a).toEqual({ selector: "#email", origin: [1, 0.5], around: false });
  if (!a) return;
  const placed = placeOn(t, a, box);
  expect([placed.dx, placed.dy]).toEqual([400, 220]);
  expect(placed.el).toBe(t);
  // An unknown origin is the top-left corner.
  expect(
    anchorOf(
      el(
        '<line id="l" target="#x" origin="nowhere" x1="0" y1="0" x2="1" y2="1"/>',
      ),
    )?.origin,
  ).toEqual([0, 0]);
});
