// The globe's land: which of its dots are on land, sampled from
// Natural Earth's 1:110m land (public domain, via the world-atlas package)
// and written to onboarding/stage/expanse/globe-land.js, so the scene
// fetches nothing; and which country each of them is in, from Natural Earth's
// countries, written to onboarding/place/countries.json, so the agent knows
// where a picked dot is without asking anyone (onboarding/place/country.ts).
// Run it again only to change the dots:
//   bun scripts/globe-land.ts [dots]
// The dots lie on an even (Fibonacci) spiral, so the scene recomputes their
// places from the count; only a bit per dot is stored (and, for the agent,
// a byte for its country).

import { join } from "node:path";
import { feature } from "topojson-client";

const N = Number(process.argv[2]) || 30000;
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

// Countries: the finer map first, then the coarser one, whose coasts are the
// land's own. Land in neither is the Caspian Sea, which Natural Earth's land
// leaves filled in: it's drawn as sea.
type Shape = { name: string; rings: number[][][]; box: number[] };
async function countries(scale: string): Promise<Shape[]> {
  const topo = await Bun.file(
    join(
      import.meta.dir,
      "..",
      "node_modules",
      "world-atlas",
      `countries-${scale}.json`,
    ),
  ).json();
  const all = feature(topo, topo.objects.countries) as unknown as {
    features: {
      properties: { name: string };
      geometry: { type: string; coordinates: number[][][][] | number[][][] };
    }[];
  };
  return all.features.flatMap(({ properties, geometry: g }) =>
    (g.type === "Polygon"
      ? [g.coordinates as number[][][]]
      : (g.coordinates as number[][][][])
    ).map((p) => {
      const rings = p.map(unwrap);
      const xs = (rings[0] ?? []).map((c) => c[0] as number),
        ys = (rings[0] ?? []).map((c) => c[1] as number);
      return {
        name: properties.name,
        rings,
        box: [
          Math.min(...xs),
          Math.max(...xs),
          Math.min(...ys),
          Math.max(...ys),
        ],
      };
    }),
  );
}
const maps = [await countries("50m"), await countries("110m")];
function countryOf(lon: number, lat: number): string | undefined {
  if (lat < -70) return "Antarctica";
  for (const map of maps)
    for (const { name, rings, box } of map) {
      const [x0 = 0, x1 = 0, y0 = 0, y1 = 0] = box;
      if (lat < y0 || lat > y1) continue;
      for (const x of [lon, lon + 360, lon - 360])
        if (x >= x0 && x <= x1 && inShape(x, lat, rings)) return name;
    }
  return undefined;
}

/** Names Natural Earth shortens, and ones that have changed. */
const FULL: Record<string, string> = {
  "Bosnia and Herz.": "Bosnia and Herzegovina",
  "Central African Rep.": "Central African Republic",
  Congo: "Republic of the Congo",
  "Côte d'Ivoire": "Ivory Coast",
  "Dem. Rep. Congo": "Democratic Republic of the Congo",
  "Dominican Rep.": "Dominican Republic",
  "Eq. Guinea": "Equatorial Guinea",
  "Falkland Is.": "Falkland Islands",
  "Fr. S. Antarctic Lands": "French Southern and Antarctic Lands",
  Macedonia: "North Macedonia",
  "S. Sudan": "South Sudan",
  "United States of America": "United States",
  "W. Sahara": "Western Sahara",
  eSwatini: "Eswatini",
};
/** The Kashmir region, roughly: claimed by more than one country. */
const KASHMIR = [
  [73.9, 33.0],
  [74.0, 34.9],
  [72.6, 36.2],
  [74.6, 37.1],
  [76.0, 36.9],
  [78.0, 35.6],
  [80.3, 35.5],
  [80.2, 34.6],
  [78.7, 33.6],
  [79.3, 32.6],
  [78.4, 32.4],
  [76.7, 33.0],
  [75.6, 32.4],
  [74.6, 32.7],
];
/** What a dot's place is called: its country, or a part of one that's known
 * by its own name, far from the rest of it or disputed. */
function placeOf(lon: number, lat: number): string | undefined {
  const c = countryOf(lon, lat);
  if (c === undefined) return undefined;
  if (lon > 32.4 && lon < 36.7 && lat > 44.3 && lat < 46.1) return "Crimea";
  if (inRing(lon, lat, KASHMIR)) return "Kashmir";
  // (the map gives Morocco most of it; it's disputed south of this line)
  if (c === "Morocco" && lat < 27.67) return "Western Sahara";
  if (c === "France" && lat < 10) return "French Guiana";
  if (c === "Norway" && lat > 74) return "Svalbard";
  if (c === "United States of America" && lat > 50) return "Alaska";
  return FULL[c] ?? c;
}

// The same spiral the scene draws (globe.js, `dot`).
const GOLD = Math.PI * (3 - Math.sqrt(5));
const bits = new Uint8Array(Math.ceil(N / 8));
let count = 0;
// each dot's place, as its number in `names` (0 is the sea)
const names: string[] = [""];
const places = new Uint8Array(N);
for (let i = 0; i < N; i++) {
  const y = 1 - ((i + 0.5) / N) * 2;
  const lat = (Math.asin(y) * 180) / Math.PI;
  let lon = ((((i * GOLD * 180) / Math.PI) % 360) + 360) % 360;
  if (lon > 180) lon -= 360;
  const place = onLand(lon, lat) ? placeOf(lon, lat) : undefined;
  if (place) {
    if (!names.includes(place)) names.push(place);
    places[i] = names.indexOf(place);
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
await Bun.write(
  join(import.meta.dir, "..", "onboarding", "place", "countries.json"),
  `${JSON.stringify({ dots: N, names, places: Buffer.from(places).toString("base64") }, null, 2)}\n`,
);
console.log(
  `globe land: ${count} of ${N} dots on land (${((count / N) * 100).toFixed(1)}%), ${out}`,
);
console.log(
  `countries: ${names.length - 1}: ${names.slice(1).sort().join(", ")}`,
);
