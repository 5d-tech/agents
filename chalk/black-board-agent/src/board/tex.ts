// Typesets LaTeX with MathJax (harness only: ~2.5 MB, never shipped to the
// scene). The SVG MathJax produces is flattened into glyph ink: each glyph's
// outline once (`defs`), then every placed glyph as a transform to board
// pixels plus its box, and the filled rules (fraction bars, roots). The scene
// reveals each glyph left to right as the cursor passes, like writing.

import {
  apply,
  type Matrix,
  multiply,
  parseTransform,
  type TexRenderer,
} from "@agency/chalk/ink";
import { flattenPath } from "@agency/chalk/svgpath";
import { LiteElement } from "mathjax-full/js/adaptors/lite/Element.js";
import { liteAdaptor } from "mathjax-full/js/adaptors/liteAdaptor.js";
import { RegisterHTMLHandler } from "mathjax-full/js/handlers/html.js";
import { AllPackages } from "mathjax-full/js/input/tex/AllPackages.js";
import { TeX } from "mathjax-full/js/input/tex.js";
import { mathjax } from "mathjax-full/js/mathjax.js";
import { SVG } from "mathjax-full/js/output/svg.js";
import type { GlyphInk } from "./wire.ts";

/** MathJax units per em; a capital letter is about 0.7 em tall. */
const CAP_UNITS = 700;

/** Creates the renderer. Loading MathJax takes ~40-300 ms, so do it at startup. */
export function createTexRenderer(): TexRenderer {
  const adaptor = liteAdaptor();
  RegisterHTMLHandler(adaptor);
  const doc = mathjax.document("", {
    InputJax: new TeX({ packages: AllPackages }),
    OutputJax: new SVG({ fontCache: "local" }),
  });
  // Glyph boxes in font units, cached by outline.
  const boxes = new Map<string, [number, number, number, number]>();
  const glyphBox = (d: string) => {
    let b = boxes.get(d);
    if (!b) {
      const pts = flattenPath(d, 20).flat();
      const xs = pts.filter((_, i) => i % 2 === 0);
      const ys = pts.filter((_, i) => i % 2 === 1);
      b = xs.length
        ? [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
        : [0, 0, 0, 0];
      boxes.set(d, b);
    }
    return b;
  };

  return (latex, sizePx, color) => {
    let root: LiteElement | undefined;
    try {
      const converted = doc.convert(latex, { display: true });
      if (converted instanceof LiteElement) root = converted;
    } catch {
      return undefined;
    }
    if (!root) return undefined;
    // Only elements are walked: text and comment nodes carry no ink.
    const elements = (node: LiteElement) =>
      adaptor
        .childNodes(node)
        .filter((child): child is LiteElement => child instanceof LiteElement);
    const first = adaptor.childNodes(root)[0];
    const svg = first instanceof LiteElement ? first : undefined;
    if (!svg || adaptor.kind(svg) !== "svg") return undefined;
    // A LaTeX error renders as an error node; show the source as text instead.
    if (adaptor.outerHTML(svg).includes('data-mml-node="merror"'))
      return undefined;
    const vb = (adaptor.getAttribute(svg, "viewBox") ?? "0 0 0 0")
      .split(/\s+/)
      .map(Number);
    const [minX, minY, vw, vh] = [
      vb[0] ?? 0,
      vb[1] ?? 0,
      vb[2] ?? 0,
      vb[3] ?? 0,
    ];
    const k = sizePx / CAP_UNITS;
    const base: Matrix = multiply(
      [k, 0, 0, k, 0, 0],
      [1, 0, 0, 1, -minX, -minY],
    );

    const defs: Record<string, string> = {};
    const uses: GlyphInk["uses"] = [];
    const rects: number[][] = [];
    const ids = new Map<string, string>();

    const walk = (node: LiteElement, m: Matrix) => {
      const kind = adaptor.kind(node);
      const here = multiply(
        m,
        parseTransform(adaptor.getAttribute(node, "transform") ?? undefined),
      );
      if (kind === "path" && adaptor.getAttribute(node, "id")) {
        // A glyph outline in <defs>.
        const id = String(adaptor.getAttribute(node, "id"));
        const short = `g${ids.size}`;
        ids.set(id, short);
        defs[short] = adaptor.getAttribute(node, "d") ?? "";
        return;
      }
      if (kind === "use") {
        const href = (
          adaptor.getAttribute(node, "xlink:href") ??
          adaptor.getAttribute(node, "href") ??
          ""
        ).replace(/^#/, "");
        const g = ids.get(href);
        if (!g) return;
        const [x0, y0, x1, y1] = glyphBox(defs[g] ?? "");
        const corners = [
          apply(here, x0, y0),
          apply(here, x1, y0),
          apply(here, x0, y1),
          apply(here, x1, y1),
        ];
        const xs = corners.map((c) => c[0]);
        const ys = corners.map((c) => c[1]);
        uses.push({
          g,
          m: here.map((v) => Math.round(v * 1e4) / 1e4),
          bb: [
            Math.min(...xs),
            Math.min(...ys),
            Math.max(...xs),
            Math.max(...ys),
          ].map((v) => Math.round(v * 10) / 10),
        });
        return;
      }
      if (kind === "rect") {
        const n = (a: string) => Number(adaptor.getAttribute(node, a) ?? 0);
        const [ax, ay] = apply(here, n("x"), n("y"));
        const [bx, by] = apply(here, n("x") + n("width"), n("y") + n("height"));
        rects.push(
          [
            Math.min(ax, bx),
            Math.min(ay, by),
            Math.abs(bx - ax),
            Math.abs(by - ay),
          ].map((v) => Math.round(v * 10) / 10),
        );
        return;
      }
      for (const child of elements(node)) walk(child, here);
    };
    // <defs> come first in MathJax's output, so ids resolve before their uses.
    for (const child of elements(svg)) walk(child, base);
    return { ink: { defs, uses, rects, color }, w: vw * k, h: vh * k };
  };
}
