// Converts the vendored single-stroke SVG font into src/font.json: for
// each character, its advance and its pen strokes as flat [x,y,x,y,...]
// polylines in font units, y pointing DOWN (canvas space), baseline at y=0.
// The scene scales these by size/1000. Run: bun scripts/build-font.ts
//
// Only M, L and C path commands occur in the font; a C is flattened into
// short line segments, because the scene animates polylines.

const SOURCE = new URL("../vendor/fonts/EMSReadability.svg", import.meta.url);
const TARGET = new URL("../src/font.json", import.meta.url);

/** ASCII plus a few symbols that are handy on a teaching board. */
const EXTRA = ["°", "±", "×", "÷", "·", "²", "³", "½"];
const wanted = (ch: string) =>
  (ch.length === 1 && ch.charCodeAt(0) >= 32 && ch.charCodeAt(0) <= 126) ||
  EXTRA.includes(ch);

function decode(entity: string): string {
  return entity
    .replace(/&#x([0-9a-f]+);/gi, (_, h) =>
      String.fromCodePoint(Number.parseInt(h, 16)),
    )
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function strokesOf(d: string): number[][] {
  const tokens = d.match(/[MLC]|-?\d*\.?\d+(?:e-?\d+)?/gi) ?? [];
  const strokes: number[][] = [];
  let current: number[] | undefined;
  let x = 0;
  let y = 0;
  let i = 0;
  const num = () => Number(tokens[i++]);
  const push = (px: number, py: number) =>
    current?.push(Math.round(px), Math.round(-py));
  while (i < tokens.length) {
    const cmd = tokens[i++];
    if (cmd === "M") {
      x = num();
      y = num();
      current = [];
      strokes.push(current);
      push(x, y);
    } else if (cmd === "L") {
      x = num();
      y = num();
      push(x, y);
    } else if (cmd === "C") {
      const [x1, y1, x2, y2, x3, y3] = [
        num(),
        num(),
        num(),
        num(),
        num(),
        num(),
      ];
      for (let s = 1; s <= 8; s++) {
        const t = s / 8;
        const u = 1 - t;
        push(
          u * u * u * x +
            3 * u * u * t * x1 +
            3 * u * t * t * x2 +
            t * t * t * x3,
          u * u * u * y +
            3 * u * u * t * y1 +
            3 * u * t * t * y2 +
            t * t * t * y3,
        );
      }
      x = x3;
      y = y3;
    } else {
      throw new Error(`unexpected path command ${cmd}`);
    }
  }
  // Drop consecutive duplicate points, then lift the pen over retraces, then
  // drop single-point strokes.
  return strokes
    .map((s) => {
      const out: number[] = [];
      for (let k = 0; k < s.length; k += 2)
        if (
          out.length < 2 ||
          out[out.length - 2] !== s[k] ||
          out[out.length - 1] !== s[k + 1]
        )
          out.push(s[k] as number, s[k + 1] as number);
      return out;
    })
    .flatMap(liftRetraces)
    .filter((s) => s.length >= 4);
}

/**
 * The font draws some letters in one stroke that runs back over itself (an H
 * goes up the left stem, back down to the bar, across...). A person lifts the
 * pen instead. A segment T→X that reverses the previous one P→T is a retrace:
 * - it stays inside P→T: keep P→T, lift, and continue from X;
 * - it runs past P: drop P→T (T→X covers it), lift, and draw T→X.
 */
function liftRetraces(s: number[]): number[][] {
  const out: number[][] = [];
  let current = [s[0] as number, s[1] as number];
  for (let k = 2; k < s.length; k += 2) {
    const tx = s[k - 2] as number;
    const ty = s[k - 1] as number;
    const x = s[k] as number;
    const y = s[k + 1] as number;
    const back = current.length >= 4;
    const px = back ? (current[current.length - 4] as number) : tx;
    const py = back ? (current[current.length - 3] as number) : ty;
    const prevLen = Math.hypot(tx - px, ty - py);
    const len = Math.hypot(x - tx, y - ty);
    const cos =
      ((tx - px) * (x - tx) + (ty - py) * (y - ty)) / (prevLen * len || 1);
    if (!back || cos > -0.97) {
      current.push(x, y);
      continue;
    }
    if (len <= prevLen * 1.1) {
      out.push(current);
      current = [x, y];
    } else {
      current.splice(-2, 2);
      out.push(current);
      current = [tx, ty, x, y];
    }
  }
  out.push(current);
  return out;
}

const svg = await Bun.file(SOURCE).text();
const glyphs: Record<string, [number, number[][]]> = {};
for (const match of svg.matchAll(/<glyph\s([^>]*)\/>/g)) {
  const attrs = match[1] ?? "";
  const unicode = /unicode="([^"]*)"/.exec(attrs)?.[1];
  if (unicode === undefined) continue;
  const ch = decode(unicode);
  if (!wanted(ch)) continue;
  const adv = Number(/horiz-adv-x="([^"]*)"/.exec(attrs)?.[1] ?? 378);
  const d = /\sd="([^"]*)"/.exec(` ${attrs}`)?.[1] ?? "";
  glyphs[ch] = [Math.round(adv), d ? strokesOf(d) : []];
}

await Bun.write(TARGET, JSON.stringify({ unitsPerEm: 1000, glyphs }));
console.log(`font.json: ${Object.keys(glyphs).length} glyphs`);
