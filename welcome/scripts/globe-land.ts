// The globe's land: which of its dots are on land, sampled from
// Natural Earth's 1:110m land (public domain, via the world-atlas package)
// and written to onboarding/stage/expanse/globe-land.js, so the scene
// fetches nothing. Run it again only to change the dots:
//   bun scripts/globe-land.ts [dots]
// The dots lie on an even (Fibonacci) spiral, so the scene recomputes their
// places from the count; only a bit per dot is stored.

import { join } from "node:path";
import { feature } from "topojson-client";

const N = Number(process.argv[2]) || 12000;
const topo = await Bun.file(
  join(import.meta.dir, "..", "node_modules", "world-atlas", "land-110m.json"),
).json();
const land = feature(topo, topo.objects.land) as unknown as {
  features: {
    geometry: { type: string; coordinates: number[][][][] | number[][][] };
  }[];
};
const polys: number[][][][] = [];
for (const f of land.features) {
  const g = f.geometry;
  if (g.type === "Polygon") polys.push(g.coordinates as number[][][]);
  else for (const p of g.coordinates as number[][][][]) polys.push(p);
}

// Even-odd over each polygon's rings, in longitude and latitude.
function inRing(lon: number, lat: number, ring: number[][]) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i] as [number, number];
    const [xj, yj] = ring[j] as [number, number];
    if (
      yi > lat !== yj > lat &&
      lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi
    )
      inside = !inside;
  }
  return inside;
}
// A ring that crosses the 180° meridian (a piece of Fiji has a corner at
// -180° and the rest near +179°) is unwrapped so it stays one shape, rather
// than a line across the whole map that rang the globe with false land at its
// latitude. Points are then tested at their longitude and one turn either side.
function unwrap(ring: number[][]) {
  const out: number[][] = [];
  let shift = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x, y] = ring[i] as [number, number];
    if (i > 0) {
      const prev = (ring[i - 1] as number[])[0] as number;
      if (x - prev > 180) shift -= 360;
      else if (prev - x > 180) shift += 360;
    }
    out.push([x + shift, y]);
  }
  return out;
}
const shapes = polys
  .filter((p) => {
    // Antarctica's ring runs along the bottom of the map: handled below.
    const ys = (p[0] as number[][]).map((c) => c[1] as number);
    return Math.min(...ys) > -85;
  })
  .map((p) => p.map(unwrap));
const inShape = (lon: number, lat: number, p: number[][][]) =>
  inRing(lon, lat, p[0] as number[][]) &&
  !p.slice(1).some((h) => inRing(lon, lat, h));
const antarctica = polys.filter(
  (p) => Math.min(...(p[0] as number[][]).map((c) => c[1] as number)) <= -85,
);
const onLand = (lon: number, lat: number) => {
  // Antarctica: below 70° S it's all land; above, its coast as drawn.
  if (lat < -70) return true;
  if (antarctica.some((p) => inShape(lon, lat, p))) return true;
  return shapes.some((p) =>
    [lon, lon + 360, lon - 360].some((x) => inShape(x, lat, p)),
  );
};

// The same spiral the scene draws (globe.js, `dot`).
const GOLD = Math.PI * (3 - Math.sqrt(5));
const bits = new Uint8Array(Math.ceil(N / 8));
let count = 0;
for (let i = 0; i < N; i++) {
  const y = 1 - ((i + 0.5) / N) * 2;
  const lat = (Math.asin(y) * 180) / Math.PI;
  let lon = ((((i * GOLD * 180) / Math.PI) % 360) + 360) % 360;
  if (lon > 180) lon -= 360;
  if (onLand(lon, lat)) {
    bits[i >> 3] = (bits[i >> 3] ?? 0) | (1 << (i & 7));
    count++;
  }
}
const out = join(
  import.meta.dir,
  "..",
  "onboarding",
  "stage",
  "expanse",
  "globe-land.js",
);
await Bun.write(
  out,
  `// Made by scripts/globe-land.ts from Natural Earth's 1:110m land (public
// domain): which of the globe's ${N} dots are on land, a bit each, in base64.
// Don't edit by hand.
window.GLOBE_LAND = { dots: ${N}, land: "${Buffer.from(bits).toString("base64")}" };
`,
);
console.log(
  `globe land: ${count} of ${N} dots on land (${((count / N) * 100).toFixed(1)}%), ${out}`,
);
