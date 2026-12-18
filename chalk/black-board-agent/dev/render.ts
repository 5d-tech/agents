// Renders SVG board lines to the PNG the model sees (@agency/chalk/raster).
//   bun dev/render.ts <file.svg|-> <out.png> [--no-grid]
// Each element of the input is applied like a streamed reply. Also prints what
// the looker is told was measured (overlaps, crossed writing, off the edge).

import { inkProblems, renderBoard } from "@agency/chalk/raster";
import { ElementStream, parseElement } from "@agency/chalk/svg";
import { BoardState } from "../src/board/state.ts";
import { createTexRenderer } from "../src/board/tex.ts";

const [input, out] = process.argv.slice(2);
if (!input || !out)
  throw new Error(
    "usage: bun dev/render.ts <file.svg|-> <out.png> [--no-grid]",
  );
const text =
  input === "-" ? await Bun.stdin.text() : await Bun.file(input).text();
const state = new BoardState(createTexRenderer());
const stream = new ElementStream();
for (const raw of [...stream.push(text), ...stream.end()]) {
  const applied = state.apply(parseElement(raw));
  if (applied.note) console.log(applied.note);
}
const t0 = performance.now();
const png = renderBoard(state.items(), {
  grid: !process.argv.includes("--no-grid"),
});
console.log(
  `${state.size} elements, ${png.length} bytes, ${Math.round(performance.now() - t0)} ms`,
);
for (const p of inkProblems(state.items())) console.log(`measured: ${p}`);
await Bun.write(out, png);
