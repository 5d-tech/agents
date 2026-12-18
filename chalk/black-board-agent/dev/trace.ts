// Traces a picture into chalk strokes and renders them on an empty board, to
// see what the tracer makes of it.
//   bun dev/trace.ts <in.png> <out.png> [x y w h]   (box in board px; default centred, 600 tall)

import { num } from "@agency/chalk/num";
import { renderBoard } from "@agency/chalk/raster";
import { decodePng, traceImage } from "../src/board/trace.ts";
import type { Box } from "../src/board/wire.ts";

const [input, output, ...rest] = process.argv.slice(2);
if (!input || !output)
  throw new Error("usage: bun dev/trace.ts <in.png> <out.png> [x y w h]");
const given = rest.map(Number);
const box: Box =
  given.length === 4
    ? [num(given, 0), num(given, 1), num(given, 2), num(given, 3)]
    : [400, 150, 800, 600];
const t0 = performance.now();
const img = decodePng(new Uint8Array(await Bun.file(input).arrayBuffer()));
const t1 = performance.now();
const traced = traceImage(img, box);
const t2 = performance.now();
await Bun.write(
  output,
  renderBoard(
    [
      {
        id: "ref",
        line: "",
        ops: traced.ops,
        bbox: traced.bbox,
        dx: 0,
        dy: 0,
        k: 1,
      },
    ],
    { scale: 0.6 },
  ),
);
console.log(
  `${img.w}x${img.h} · decode ${Math.round(t1 - t0)} ms · trace ${Math.round(t2 - t1)} ms · ${traced.strokes} strokes · bbox ${traced.bbox.join(",")}`,
);
