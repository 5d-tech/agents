// Bakes the coast of scene 1 ("plans your trip,") from open data into
// reel/data/coast.js: the land of western Iberia, from Viana to the Algarve,
// as polygon rings in kilometres about Lisbon, ready to triangulate.
//
// Source: OpenStreetMap's land polygons, as simplified by geo-maps
// (earth-lands, 10 m), © OpenStreetMap contributors, ODbL 1.0. Get it once
// and pass the path of its map.geo.json:
//   curl -sSLO https://registry.npmjs.org/@geo-maps/earth-lands-10m/-/earth-lands-10m-0.6.0.tgz
//   tar -xzf earth-lands-10m-0.6.0.tgz
//   bun onboarding/stage/reel/bake/coast.ts package/map.geo.json
//
// The projection is equirectangular about Lisbon (kilometres east and north
// of Praça do Comércio). Rings are clipped to a box and simplified
// (Douglas–Peucker) finely near Lisbon and Porto, where the camera comes
// down, and more coarsely away from them.

import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isRecord, readNumber } from "@5d-tech/agent-core";
import { type JsonValue, parseJsonText } from "@portal-protocol/core/v1";

const src = process.argv[2];
if (!src) throw new Error("usage: bun coast.ts <earth-lands map.geo.json>");

const O = { lon: -9.1365, lat: 38.7075 };
const KM_LAT = 111.32;
const KM_LON = 111.32 * Math.cos((O.lat * Math.PI) / 180);
const BOX = { w: -10.6, e: -6.2, s: 36.8, n: 42.4 };

type Pt = [number, number];
const proj = ([lon, lat]: Pt): Pt => [
  (lon - O.lon) * KM_LON,
  (lat - O.lat) * KM_LAT,
];

/** A ring clipped to the box (Sutherland–Hodgman, one edge at a time). */
function clip(ring: Pt[]): Pt[] {
  const cut = (a: Pt, b: Pt, axis: 0 | 1, v: number): Pt => {
    const t = (v - a[axis]) / (b[axis] - a[axis]);
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  };
  const edges: [(p: Pt) => boolean, (a: Pt, b: Pt) => Pt][] = [
    [(p) => p[0] >= BOX.w, (a, b) => cut(a, b, 0, BOX.w)],
    [(p) => p[0] <= BOX.e, (a, b) => cut(a, b, 0, BOX.e)],
    [(p) => p[1] >= BOX.s, (a, b) => cut(a, b, 1, BOX.s)],
    [(p) => p[1] <= BOX.n, (a, b) => cut(a, b, 1, BOX.n)],
  ];
  let out = ring;
  for (const [inside, at] of edges) {
    const inp = out;
    out = [];
    for (let i = 0; i < inp.length; i++) {
      const a = inp[(i + inp.length - 1) % inp.length];
      const b = inp[i];
      if (inside(b)) {
        if (!inside(a)) out.push(at(a, b));
        out.push(b);
      } else if (inside(a)) out.push(at(a, b));
    }
    if (!out.length) break;
  }
  return out;
}

/** Douglas–Peucker, with a tolerance (km) that depends on where a point is. */
function simplify(pts: Pt[], tol: (p: Pt) => number): Pt[] {
  if (pts.length < 4) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  for (let top = stack.pop(); top; top = stack.pop()) {
    const [i, j] = top;
    const a = pts[i];
    const b = pts[j];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const L = Math.hypot(dx, dy) || 1e-9;
    let best = -1;
    let bd = 0;
    for (let k = i + 1; k < j; k++) {
      const p = pts[k];
      const d = Math.abs((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / L;
      const rel = d / tol(p);
      if (rel > bd) {
        bd = rel;
        best = k;
      }
    }
    if (best > 0 && bd > 1) {
      keep[best] = 1;
      stack.push([i, best], [best, j]);
    }
  }
  return pts.filter((_, k) => keep[k]);
}
// 40 m about Lisbon and Porto, up to 900 m far from both.
const PORTO: Pt = proj([-8.611, 41.1496]);
const tol = ([x, y]: Pt) => {
  const d = Math.min(Math.hypot(x, y), Math.hypot(x - PORTO[0], y - PORTO[1]));
  return Math.min(0.6, 0.02 + d * 0.004);
};
const area = (r: Pt[]) => {
  let s = 0;
  for (let i = 0; i < r.length; i++) {
    const a = r[i];
    const b = r[(i + 1) % r.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
};

/** One round of Chaikin's corner cutting on a closed ring: the source's
 * points are a kilometre or so apart, and this reads as a coast, not a
 * polygon, when the camera comes down to Lisbon. */
const chaikin = (r: Pt[]): Pt[] =>
  r.flatMap((a, i): Pt[] => {
    const b = r[(i + 1) % r.length];
    return [
      [a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25],
      [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75],
    ];
  });

/** A GeoJSON position as [lon, lat], or undefined if it isn't one. */
const readPt = (v: JsonValue): Pt | undefined => {
  if (!Array.isArray(v)) return undefined;
  const lon = readNumber(v[0]);
  const lat = readNumber(v[1]);
  return lon === undefined || lat === undefined ? undefined : [lon, lat];
};
/** A GeoJSON polygon's rings. */
const readPolygon = (v: JsonValue): Pt[][] =>
  Array.isArray(v)
    ? v.map((ring) =>
        Array.isArray(ring)
          ? ring.flatMap((p): Pt[] => {
              const pt = readPt(p);
              return pt ? [pt] : [];
            })
          : [],
      )
    : [];
const geo = parseJsonText(await Bun.file(src).text());
const geometries =
  isRecord(geo) && Array.isArray(geo.geometries)
    ? geo.geometries.filter(isRecord)
    : [];
// geo-maps keeps every piece of land as a ring of one polygon (not as
// outer rings with holes), so each ring is a polygon of its own here.
const polys: Pt[][][] = [];
for (const g of geometries) {
  const coordinates = g.coordinates ?? null;
  const list =
    g.type === "Polygon"
      ? [readPolygon(coordinates)]
      : Array.isArray(coordinates)
        ? coordinates.map(readPolygon)
        : [];
  for (const poly of list)
    for (const ring of poly) {
      if (
        !ring.some(
          ([lon, lat]) =>
            lon >= BOX.w && lon <= BOX.e && lat >= BOX.s && lat <= BOX.n,
        )
      )
        continue;
      const c = clip(ring.slice(0, -1));
      if (c.length < 3) continue;
      // A closed ring: split at the point farthest from its first, so
      // neither half starts and ends at the same point.
      const r = c.map(proj);
      const r0 = r[0];
      let far = 1;
      for (let k = 1; k < r.length; k++)
        if (
          Math.hypot(r[k][0] - r0[0], r[k][1] - r0[1]) >
          Math.hypot(r[far][0] - r0[0], r[far][1] - r0[1])
        )
          far = k;
      const p = [
        ...simplify(r.slice(0, far + 1), tol).slice(0, -1),
        ...simplify([...r.slice(far), r0], tol).slice(0, -1),
      ];
      if (p.length < 3 || Math.abs(area(p)) < 0.25) continue;
      polys.push([chaikin(chaikin(p))]);
    }
}

// Lakes and reservoirs come as rings inside the mainland: leave them out
// (the land covers them), keeping the islands, which are outside it.
const inside = (pt: Pt, r: Pt[]) => {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i];
    const b = r[j];
    if (
      a[1] > pt[1] !== b[1] > pt[1] &&
      pt[0] < ((b[0] - a[0]) * (pt[1] - a[1])) / (b[1] - a[1]) + a[0]
    )
      c = !c;
  }
  return c;
};
const main = polys.reduce((m, p) =>
  Math.abs(area(p[0])) > Math.abs(area(m[0])) ? p : m,
)[0];
for (let i = polys.length - 1; i >= 0; i--) {
  const r = polys[i][0];
  if (r !== main && inside(r[0], main)) polys.splice(i, 1);
}

// Each polygon as one flat list: [ringCount, …ringLengths, then each point
// in metres, delta-encoded from the one before].
let points = 0;
const out = polys.map((rings) => {
  const flat: number[] = [rings.length, ...rings.map((r) => r.length)];
  for (const r of rings) {
    let px = 0;
    let py = 0;
    for (const [x, y] of r) {
      const X = Math.round(x * 1000);
      const Y = Math.round(y * 1000);
      flat.push(X - px, Y - py);
      px = X;
      py = Y;
      points++;
    }
  }
  return flat;
});
const file = join(import.meta.dir, "..", "data", "coast.js");
await writeFile(
  file,
  `// Generated by reel/bake/coast.ts: do not edit. The land of western Iberia
// in kilometres about Lisbon (x east, y north), from OpenStreetMap's land
// polygons (geo-maps earth-lands 10 m). © OpenStreetMap contributors, ODbL 1.0.
// Each polygon: [ringCount, …ringLengths, then metres, delta-encoded].
export const ORIGIN = ${JSON.stringify(O)};
export const KM = { lon: ${KM_LON.toFixed(4)}, lat: ${KM_LAT} };
export const LAND = ${JSON.stringify(out)};
`,
);
console.log(`coast: ${polys.length} polygons, ${points} points → ${file}`);
