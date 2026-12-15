// Runs the pen by hand, without an agent, and saves what it makes as SVG:
//
//   bun scripts/sample.ts write "The quick brown fox" [hand] > hand.svg
//   bun scripts/sample.ts draw "a cat" [seed] > cat.svg
//   bun scripts/sample.ts hands
//
// Timing goes to stderr.

import { inkOf, type Made, svgOf } from "../src/page.ts";
import { PenEngine, type Stroke } from "../src/pen/engine.ts";

const [mode, text = "", extra] = process.argv.slice(2);
const started = performance.now();
const pen = new PenEngine(
  process.env.PENGPT_WEIGHTS ??
    Bun.fileURLToPath(new URL("../weights/pengpt.npz", import.meta.url)),
  { simd: process.env.PENGPT_SIMD !== "0" },
);
const ms = () => `${Math.round(performance.now() - started)} ms`;
console.error(
  `loaded in ${ms()} (${pen.fast ? "WebAssembly SIMD" : "JavaScript"})`,
);

let made: Made;
if (mode === "hands") {
  console.log(pen.hands.join("\n"));
  process.exit(0);
} else if (mode === "write") {
  const hand = extra ?? pen.hands[0] ?? "";
  const words = [];
  for await (const word of pen.write(text, { hand })) words.push(word);
  made = { kind: "write", ink: inkOf(hand), words };
  console.error(
    `${words.length} words, ${words.filter((w) => !w.strokes.length).length} unwritten, at ${ms()}`,
  );
} else if (mode === "draw") {
  const strokes: Stroke[] = [];
  for await (const stroke of pen.draw(text, { seed: Number(extra ?? 0) })) {
    if (!strokes.length) console.error(`first stroke at ${ms()}`);
    strokes.push(stroke);
  }
  made = { kind: "draw", strokes };
  console.error(`${strokes.length} strokes at ${ms()}`);
} else {
  throw new Error("usage: sample.ts write|draw|hands [text] [hand|seed]");
}
console.log(svgOf(made, Number.POSITIVE_INFINITY));
