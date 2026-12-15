// The engine: SVG elements in, chalk ink and a picture out.
import { expect, test } from "bun:test";
import { inflateSync } from "node:zlib";
import { Drawing } from "../src/drawing.ts";
import { hatch, inkFor, proseToText, resolveColor } from "../src/ink.ts";
import { num } from "../src/num.ts";
import { COLORS, type Op } from "../src/ops.ts";
import { cellAt, inkMs, renderBoard } from "../src/raster.ts";
import { DEFAULT_PEN, FIX_SPEEDUP, hurried, planOp } from "../src/strokes.ts";
import {
  type Element,
  ElementStream,
  parseElement,
  type Statement,
} from "../src/svg.ts";
import { flattenPath } from "../src/svgpath.ts";

const el = (raw: string): Element => {
  const s = parseElement(raw);
  if (s.t !== "draw") throw new Error(`not a draw: ${raw}`);
  return s.el;
};
const ink = (raw: string) => inkFor(el(raw));
const paths = (ops: Op[]) =>
  ops.filter((o) => o.op === "path").map((o) => o.a ?? []);

test("the stream yields whole elements as they complete, however the text is cut", () => {
  const s = new ElementStream();
  const text =
    '```svg\n<svg viewBox="0 0 1600 900">\n<circle id="a" cx="1" cy="2" r="3"/><rect id="b"\n x="1" y="1" width="2" height="2"/>\n<!-- plan: a, b -->\n<text id="t" x="1" y="2">Hi &amp; bye</text>\nsome prose\n</svg>\n```';
  const out: string[] = [];
  for (let i = 0; i < text.length; i += 5)
    out.push(...s.push(text.slice(i, i + 5)));
  out.push(...s.end());
  expect(out).toEqual([
    '<circle id="a" cx="1" cy="2" r="3"/>',
    '<rect id="b"\n x="1" y="1" width="2" height="2"/>',
    "<!-- plan: a, b -->",
    '<text id="t" x="1" y="2">Hi &amp; bye</text>',
  ]);
  // A reply cut off mid-element still yields what it can.
  const cut = new ElementStream();
  expect(cut.push('<circle id="c" r="5"')).toEqual([]);
  expect(cut.end()).toEqual(['<circle id="c" r="5"/>']);
  // A quoted ">" doesn't end a tag.
  expect(
    new ElementStream().push('<text id="g" x="1" data-x="a>b">x</text>'),
  ).toHaveLength(1);
});

test("elements parse into statements", () => {
  const p = (raw: string): Statement => parseElement(raw, (tag) => `${tag}9`);
  expect(p('<text id="t" x="1" y="2">Hi &amp; bye</text>')).toMatchObject({
    t: "draw",
    el: { tag: "text", id: "t", text: "Hi & bye" },
  });
  // No id: one is given, and written into the element, so the model can refer to it.
  expect(p('<circle cx="1" cy="1" r="2"/>')).toMatchObject({
    t: "draw",
    el: { id: "circle9", source: '<circle id="circle9" cx="1" cy="1" r="2"/>' },
  });
  expect(p('<erase id="sun cloud"/>')).toEqual({
    t: "erase",
    ids: ["sun", "cloud"],
  });
  expect(p("<clear/>")).toEqual({ t: "clear" });
  expect(p("<done/>")).toEqual({ t: "done" });
  expect(p("<say>Here you go!</say>")).toEqual({
    t: "say",
    text: "Here you go!",
  });
  expect(p("<!-- plan: walls, roof -->")).toEqual({
    t: "plan",
    text: "walls, roof",
  });
  expect(p("<stop/>")).toEqual({ t: "control", control: { action: "stop" } });
  expect(p('<speed value="faster" for="text"/>')).toMatchObject({
    t: "control",
    control: { action: "speed", scope: "text" },
  });
  expect(p('<blink id="x"/>')).toMatchObject({ t: "skip" });
});

test("SVG paths flatten (curves, relative, arcs, close)", () => {
  const [sq] = flattenPath("M 0 0 h 10 v 10 H 0 Z");
  expect(sq).toEqual([0, 0, 10, 0, 10, 10, 0, 10, 0, 0]);
  const curves = flattenPath(
    "M 0 0 C 0 10 10 10 10 0 S 20 -10 20 0 M 30 0 A 5 5 0 0 1 40 0",
  );
  expect(curves).toHaveLength(2);
  const arc = curves[1] ?? [];
  expect(arc.at(-2)).toBeCloseTo(40, 5);
  // The half circle bulges to y = -5 (sweep 1 in a y-down space goes through the top).
  expect(Math.min(...arc.filter((_, i) => i % 2 === 1))).toBeCloseTo(-5, 1);
  expect(flattenPath("M 0 0 L 5 nope")).toEqual([]);
});

test("path numbers in exponent form are numbers, not commands", () => {
  expect(flattenPath("M 1e2 100 L 2E2 2e+2")).toEqual([[100, 100, 200, 200]]);
  expect(flattenPath("M 0 0 l 1.5e1 0")).toEqual([[0, 0, 15, 0]]);
});

test("a shape thinner than the hatch gap still gets a hatch line", () => {
  expect(hatch([0, 0, 100, 0, 100, 1, 0, 1], 3, 0)).toHaveLength(1);
  const thin = ink(
    '<rect id="t" x="0" y="0" width="100" height="1" fill="yellow" stroke="none" hatch-angle="0"/>',
  );
  expect(thin.ops.length).toBeGreaterThan(0);
});

test("a shape far larger than the board draws with bounded points", () => {
  const points = (raw: string) =>
    ink(raw)
      .ops.flatMap((op) => planOp(op, { ...DEFAULT_PEN }))
      .reduce(
        (sum, s) => sum + (s.kind === "stroke" ? s.stroke.pts.length / 2 : 0),
        0,
      );
  for (const raw of [
    '<circle id="c" cx="800" cy="450" r="1000000000"/>',
    '<ellipse id="e" cx="800" cy="450" rx="1e12" ry="5"/>',
    '<circle id="f" cx="800" cy="450" r="1e9" fill="yellow"/>',
    '<rect id="r" x="0" y="0" width="1e9" height="1e9" fill="yellow"/>',
  ])
    expect(points(raw)).toBeLessThan(20000);
});

test("shapes become chalk ops in board pixels", () => {
  const c = ink('<circle id="c" cx="800" cy="450" r="100" stroke="yellow"/>');
  expect(c.ops).toEqual([
    { op: "color", t: COLORS.yellow },
    { op: "width", a: [4] },
    { op: "circle", a: [800, 450, 100] },
  ]);
  expect(c.bbox).toEqual([700, 350, 900, 550]);
  const r = ink('<rect id="r" x="100" y="100" width="200" height="100"/>');
  expect(paths(r.ops)).toEqual([
    [100, 100, 300, 100, 300, 200, 100, 200, 100, 100],
  ]);
  // A transform moves every point; a turned circle is drawn as points.
  expect(
    paths(
      ink(
        '<rect id="r" x="0" y="0" width="10" height="10" transform="translate(50 60)"/>',
      ).ops,
    )[0]?.slice(0, 2),
  ).toEqual([50, 60]);
  const turned = ink(
    '<rect id="r" x="-10" y="-10" width="20" height="20" transform="rotate(45)"/>',
  );
  expect(paths(turned.ops)[0]?.[0]).toBeCloseTo(0, 0);
  expect(paths(turned.ops)[0]?.[1]).toBeCloseTo(-14, 0);
  // Dashes are many short paths; an arrow ends in a head.
  expect(
    paths(
      ink('<line id="l" x1="0" y1="0" x2="300" y2="0" stroke-dasharray="8 6"/>')
        .ops,
    ).length,
  ).toBeGreaterThan(5);
  expect(
    ink(
      '<line id="l" x1="0" y1="0" x2="300" y2="0" marker-end="url(#a)"/>',
    ).ops.at(-1),
  ).toEqual({ op: "arrow", a: [276, 0, 300, 0] });
  expect(
    ink('<path id="p" d="M 0 0 Q 50 -50 100 0" marker-end="arrow"/>').ops.at(-1)
      ?.op,
  ).toBe("arrow");
  // Text: x y is the baseline start; middle centers it; a capital is 0.7 of the font size.
  const t = ink(
    '<text id="t" x="800" y="450" font-size="100" text-anchor="middle" fill="pink">Hi</text>',
  );
  const op = t.ops.find((o) => o.op === "text");
  expect(op?.a?.[0]).toBeLessThan(800);
  expect(op?.a?.slice(1)).toEqual([450, 70]);
  expect(t.ops[0]).toEqual({ op: "color", t: COLORS.pink });
  // Bad input says why instead of drawing nonsense.
  expect(ink('<circle id="c" cx="1" cy="1"/>').note).toContain("r");
});

const hatches = (ops: Op[]) =>
  ops.filter((o) => o.op === "hatch").map((o) => o.a ?? []);

test("fill is chalk hatching inside the shape; dark or default fills are no fill", () => {
  const filled = ink(
    '<rect id="r" x="0" y="0" width="200" height="100" fill="yellow"/>',
  );
  const hatching = hatches(filled.ops);
  expect(hatching.length).toBeGreaterThan(4);
  for (const h of hatching)
    for (let i = 0; i < h.length; i += 2) {
      expect(num(h, i)).toBeGreaterThanOrEqual(-1);
      expect(num(h, i)).toBeLessThanOrEqual(201);
      expect(num(h, i + 1)).toBeGreaterThanOrEqual(-1);
      expect(num(h, i + 1)).toBeLessThanOrEqual(101);
    }
  expect(
    paths(
      ink('<rect id="r" x="0" y="0" width="200" height="100" fill="black"/>')
        .ops,
    ),
  ).toHaveLength(1);
  expect(
    paths(
      ink('<rect id="r" x="0" y="0" width="200" height="100" fill="none"/>')
        .ops,
    ),
  ).toHaveLength(1);
  // A filled shape with no stroke is drawn in its fill color.
  expect(
    ink('<circle id="c" cx="50" cy="50" r="20" fill="orange"/>').ops[0],
  ).toEqual({ op: "color", t: COLORS.orange });
  expect(resolveColor("#000")).toBe(COLORS.white);
  expect(resolveColor("brown")).toBe("#c08a5b");
});

test("the picture: a PNG of the board, chalk where it was drawn", () => {
  const b = new Drawing();
  b.apply(
    parseElement(
      '<line id="l" x1="0" y1="400" x2="1600" y2="400" stroke-width="8" stroke="red"/>',
    ),
  );
  const png = renderBoard(b.items(), { scale: 0.25 });
  expect([...png.slice(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  const dv = new DataView(png.buffer, png.byteOffset);
  expect([dv.getUint32(16), dv.getUint32(20)]).toEqual([400, 225]);
  // Decode the one IDAT chunk and look at the pixels on the line and off it.
  const idat = png.slice(41, 41 + dv.getUint32(33));
  const raw = inflateSync(idat);
  const at = (x: number, y: number) => [
    ...raw.slice(y * (400 * 3 + 1) + 1 + x * 3, y * (400 * 3 + 1) + 4 + x * 3),
  ];
  expect(at(200, 100)[0]).toBeGreaterThan(200);
  expect(at(200, 50)).toEqual([11, 11, 12]);
});

test("prose inside tex is set as text; maths is left alone", () => {
  const cases: [string, string][] = [
    ["E = mc^2 where m is mass", "E = mc^2 \\text{ where m is mass}"],
    [
      "Energy = mass \\times c^2",
      "\\text{Energy } = \\text{ mass } \\times c^2",
    ],
    ["\\frac{distance}{time}", "\\frac{\\text{distance}}{\\text{time}}"],
    ["x \\in A and y \\in B", "x \\in A\\text{ and }y \\in B"],
  ];
  for (const [input, out] of cases) expect(proseToText(input)).toBe(out);
  for (const same of [
    "PV = nRT",
    "\\sin x + \\cos x",
    "\\int f(x) dx",
    "\\text{speed} = d/t",
    "\\color{red}{x}",
    "F = ma",
    "a^2 + b^2 = c^2",
    "\\mathbf{F} = m\\vec{a}",
    "\\begin{pmatrix} a & b \\end{pmatrix}",
  ])
    expect(proseToText(same)).toBe(same);
});

test("shading: fill-opacity sets how dark, cross-hatching, angle, tone, fill without outline", () => {
  const n = (raw: string) => hatches(ink(raw).ops).length;
  const box = 'x="0" y="0" width="400" height="300"';
  const light = n(`<rect id="r" ${box} fill="white" fill-opacity="0.2"/>`);
  const medium = n(`<rect id="r" ${box} fill="white"/>`);
  const dark = n(`<rect id="r" ${box} fill="white" fill-opacity="0.6"/>`);
  const cross = n(`<rect id="r" ${box} fill="white" fill-opacity="0.9"/>`);
  expect(light).toBeLessThan(medium);
  expect(medium).toBeLessThan(dark);
  // Dark shading adds a second direction.
  expect(cross).toBeGreaterThan(dark * 1.5);
  expect(
    n(`<rect id="r" ${box} fill="white" fill-opacity="0.2" hatch="cross"/>`),
  ).toBeGreaterThan(light * 1.5);
  // hatch-angle 0: horizontal strokes.
  const flat =
    hatches(ink(`<rect id="r" ${box} fill="white" hatch-angle="0"/>`).ops)[0] ??
    [];
  expect(flat[1]).toBeCloseTo(num(flat, 3), 5);
  // Lighter chalk: the color fades toward the board.
  expect(
    ink(
      '<line id="l" x1="0" y1="0" x2="10" y2="0" stroke="white" stroke-opacity="0.5"/>',
    ).ops[0],
  ).toEqual({ op: "color", t: "#7f7f7f" });
  // Fill with no stroke: shading only, no outline.
  const patch = ink(
    '<path id="s" d="M 0 0 L 100 0 L 100 100 Z" stroke="none" fill="white"/>',
  ).ops;
  expect(patch.some((o) => o.op === "path")).toBe(false);
  expect(patch.some((o) => o.op === "hatch")).toBe(true);
  // Small shapes are shaded finely enough to read as filled.
  expect(
    n(
      '<circle id="i" cx="50" cy="50" r="12" fill="white" fill-opacity="0.9"/>',
    ),
  ).toBeGreaterThan(6);
});

test("the model's picture names grid cells like a chess board", () => {
  expect(cellAt(550, 350)).toBe("F4");
  expect(cellAt(0, 0)).toBe("A1");
  expect(cellAt(1599, 899)).toBe("P9");
  expect(cellAt(5000, -10)).toBe("P1");
});

test("a correction is drawn faster: its strokes and the pen's travel", () => {
  const steps = [
    { kind: "move" as const, x: 0, y: 0, pace: 1 },
    ...planOp({ op: "line", a: [0, 0, 300, 0] }, { ...DEFAULT_PEN }),
    { kind: "erase" as const, ids: ["a"] },
  ];
  const fast = hurried(steps, FIX_SPEEDUP);
  const stroke = (s: (typeof steps)[number] | undefined) =>
    s?.kind === "stroke" ? s.stroke : undefined;
  expect(stroke(fast[1])?.speed).toBe(
    (stroke(steps[1])?.speed ?? 0) * FIX_SPEEDUP,
  );
  expect(stroke(fast[1])?.pace).toBe(FIX_SPEEDUP);
  expect(fast[0]).toMatchObject({ kind: "move", pace: FIX_SPEEDUP });
  expect(fast[2]).toEqual(steps[2]);
});

test("chalk time: strokes by length and speed, a typeset glyph as one quick sweep", () => {
  const line = {
    color: "#fff",
    width: 3,
    pts: [0, 0, 300, 0],
    speed: 300,
    pace: 1,
    cls: "shape" as const,
  };
  const glyph = {
    color: "#fff",
    width: 0,
    pts: [],
    speed: 1,
    pace: 1,
    cls: "text" as const,
    fill: { rect: [0, 0, 10, 10] },
  };
  expect(inkMs([line])).toBe(1000);
  expect(inkMs([glyph, glyph])).toBe(300);
});
