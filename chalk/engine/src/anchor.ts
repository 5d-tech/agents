// Marks pinned to the page's elements, on a clear surface. An element with
// `target="<CSS selector>"` is drawn relative to the box of the first element
// the selector matches, in CSS pixels, and moves with it:
//
//   <rect id="hl" target="#email"/>        a box around it (no geometry given)
//   <ellipse id="hl" target="#email"/>     a loop around it
//   <circle id="hl" target="#email"/>      a circle around it
//   <line id="hl" target="#email"/>        a line under it
//   <text id="n" target="#email" origin="right" x="16" y="6">this one</text>
//
// With geometry, (0, 0) is the box's top-left corner, or the point `origin`
// names (top, right, bottom-left, center…). `pad` sets the space a box, loop
// or circle leaves around the element (default 6). Pure: the caller measures
// the box in the page.

import type { Element } from "./svg.ts";

/** An element's box, in the surface's CSS pixels. */
export interface AnchorBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

const ORIGINS = {
  "top-left": [0, 0],
  top: [0.5, 0],
  "top-right": [1, 0],
  left: [0, 0.5],
  center: [0.5, 0.5],
  right: [1, 0.5],
  "bottom-left": [0, 1],
  bottom: [0.5, 1],
  "bottom-right": [1, 1],
} as const satisfies Record<string, Origin>;

/** The attributes that place each shape; a shape with none of them is drawn around its target. */
const GEOMETRY = {
  rect: ["x", "y", "width", "height"],
  ellipse: ["cx", "cy", "rx", "ry"],
  circle: ["cx", "cy", "r"],
  line: ["x1", "y1", "x2", "y2"],
} as const satisfies Record<string, readonly string[]>;

/** One of the table's entries by name; never a key of Object.prototype. */
function entry<V>(table: Record<string, V>, key: string): V | undefined {
  return Object.entries(table).find(([k]) => k === key)?.[1];
}

/** A point of the box, as fractions of its width and height. */
type Origin = readonly [number, number];

export interface Anchor {
  /** The CSS selector of the element it is pinned to. */
  selector: string;
  /** Where (0, 0) is, as fractions of the box. */
  origin: Origin;
  /** Its geometry comes from the box (a box, loop, circle or underline). */
  around: boolean;
}

/** The element's anchor, if it has a `target`. */
export function anchorOf(el: Element): Anchor | undefined {
  const selector = el.attrs.target?.trim();
  if (!selector) return undefined;
  const geometry: readonly string[] | undefined = entry(GEOMETRY, el.tag);
  const around =
    !!geometry && !geometry.some((k) => Object.hasOwn(el.attrs, k));
  const origin = around
    ? undefined
    : entry<Origin>(ORIGINS, el.attrs.origin ?? "");
  return { selector, origin: origin ?? ORIGINS["top-left"], around };
}

const r1 = (v: number) => String(Math.round(v * 10) / 10);

/** A pinned element ready to ink, and where its (0, 0) is on the surface. */
export interface Placed {
  el: Element;
  dx: number;
  dy: number;
}

/** The element as drawn at (0, 0) for this box (geometry filled in for a
 * shape drawn around it), and where (0, 0) is on the surface. */
export function placeOn(el: Element, anchor: Anchor, box: AnchorBox): Placed {
  const [fx, fy] = anchor.origin;
  const at = { dx: box.x + fx * box.w, dy: box.y + fy * box.h };
  if (!anchor.around) return { el, ...at };
  const padGiven = Number.parseFloat(el.attrs.pad ?? "");
  const pad = Number.isFinite(padGiven) ? Math.max(0, padGiven) : 6;
  const { w, h } = box;
  const attrs = { ...el.attrs };
  if (el.tag === "rect") {
    Object.assign(attrs, {
      x: r1(-pad),
      y: r1(-pad),
      width: r1(w + 2 * pad),
      height: r1(h + 2 * pad),
    });
    attrs.rx ??= "6";
  } else if (el.tag === "ellipse") {
    // Wide enough to pass the corners, a little loose, as a hand would draw it.
    const rx = (w / 2) * 1.12 + pad;
    const t = Math.min(0.95, w / 2 / rx);
    const ry = h / 2 / Math.sqrt(1 - t * t) + pad / 2;
    Object.assign(attrs, {
      cx: r1(w / 2),
      cy: r1(h / 2),
      rx: r1(rx),
      ry: r1(ry),
    });
  } else if (el.tag === "circle") {
    Object.assign(attrs, {
      cx: r1(w / 2),
      cy: r1(h / 2),
      r: r1(Math.hypot(w, h) / 2 + pad),
    });
  } else if (el.tag === "line") {
    const y = h + Math.max(3, pad / 2);
    Object.assign(attrs, { x1: "0", y1: r1(y), x2: r1(w), y2: r1(y) });
  }
  return { el: { ...el, attrs }, ...at };
}
