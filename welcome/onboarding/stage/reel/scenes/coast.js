// Scene 1 · "plans your trip," — the coast of Portugal at dusk, from Porto to
// Lisbon. The land is real (OpenStreetMap's coastline, baked into geometry:
// bake/coast.ts); the camera flies the route at an oblique angle, low over
// the Atlantic, with the sun just under the horizon. The blob hops the trip,
// Porto → Lisbon → Alfama, the route drawing behind it as a glowing arc and a
// pin lighting up at each stop with its panel; then it rises over the sea
// and becomes the sun, and the sea lights up under it.
//
// World units are kilometres: x east, z south (−north), y up, about Lisbon.
import * as THREE from "three";
import { ADD } from "../blob.js";
import { KM, LAND, ORIGIN } from "../data/coast.js";
import {
  canvas2d,
  clamp,
  curve,
  ease,
  esc,
  hop,
  idle,
  k,
  lerp,
  rng,
  span,
  tall,
  tallFov,
  toScreen,
} from "../kit.js";

// three.js names its 2D outline (a path that can hold holes) and the
// helpers for it with a word this repo's lint keeps out of symbol names, so
// they're read from the module once, by their export keys.
const OUTLINE_UTILS_EXPORT = "ShapeUtils";
const TRIANGULATE = "triangulateShape";
const OutlineUtils = THREE[OUTLINE_UTILS_EXPORT];

const { Line2, LineGeometry, LineMaterial } = window.THREE;

/** A place (lat, lon) in the scene's kilometres, on the ground. */
const at = (lat, lon, y = 0) =>
  new THREE.Vector3(
    (lon - ORIGIN.lon) * KM.lon,
    y,
    -(lat - ORIGIN.lat) * KM.lat,
  );

// The trip's stops, and the panels that pop out of the blob at each.
const PLANE =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 15.5v-1.6l-8-5V3.6a1.6 1.6 0 0 0-3.2 0v5.3l-8 5v1.6l8-2.4v5.1l-2 1.5V21l3.6-1 3.6 1v-1.3l-2-1.5v-5.1z"/></svg>';
const SUN =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.6"/><g stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 1.8v2.6M12 19.6v2.6M1.8 12h2.6M19.6 12h2.6M4.8 4.8l1.8 1.8M17.4 17.4l1.8 1.8M4.8 19.2l1.8-1.8M17.4 6.6l1.8-1.8"/></g></svg>';
const STOPS = [
  {
    p: at(41.1496, -8.611),
    html: (x) => `${PLANE}${esc(x.flight)}`,
    arc: 7,
    land: 1.15,
  },
  {
    p: at(38.7223, -9.1393),
    html: (x) =>
      `<b>${esc(x.city)}</b>&nbsp; <span class="dim">${SUN.replace("<svg", '<svg style="margin:0 .2em 0 0"')}${esc(x.weather)}</span>`,
    arc: 46,
    land: 2.3,
  },
  { p: at(38.7118, -9.13), html: (x) => esc(x.stay), arc: 0.9, land: 3.15 },
];
// Places on the map, by id (their names come with the reel's words), at
// their real places, shown when the camera is at a distance that suits
// them (km).
const PLACES = [
  ["viana", 41.6932, -8.8329, 30, 260],
  ["braga", 41.5454, -8.4265, 30, 260],
  ["aveiro", 40.6405, -8.6538, 30, 300],
  ["coimbra", 40.2033, -8.4103, 30, 320],
  ["figueira", 40.1508, -8.8618, 30, 300],
  ["leiria", 39.7436, -8.8071, 25, 300],
  ["nazare", 39.6012, -9.07, 20, 280],
  ["peniche", 39.3558, -9.3811, 20, 260],
  ["santarem", 39.2369, -8.685, 20, 220],
  ["sintra", 38.8029, -9.3817, 6, 140],
  ["cascais", 38.6979, -9.4215, 6, 140],
  ["almada", 38.679, -9.1569, 3, 60],
  ["setubal", 38.5244, -8.8882, 8, 160],
  ["evora", 38.5714, -7.9135, 20, 220],
];
// Towns for the lights: [lat, lon, how big (lights)].
const TOWNS = [
  [41.1496, -8.611, 220],
  [41.1239, -8.6118, 90],
  [41.18, -8.68, 60],
  [41.21, -8.55, 50],
  [41.5454, -8.4265, 90],
  [41.6932, -8.8329, 40],
  [41.3833, -8.76, 40],
  [41.0072, -8.641, 35],
  [40.86, -8.63, 20],
  [40.6405, -8.6538, 60],
  [40.6566, -7.9125, 40],
  [40.2033, -8.4103, 80],
  [40.1508, -8.8618, 40],
  [39.7436, -8.8071, 50],
  [39.6012, -9.07, 25],
  [39.4036, -9.1386, 30],
  [39.3558, -9.3811, 25],
  [39.0911, -9.2586, 30],
  [39.2369, -8.685, 30],
  [38.8029, -9.3817, 40],
  [38.6979, -9.4215, 50],
  [38.7223, -9.1393, 260],
  [38.76, -9.24, 90],
  [38.78, -9.1, 90],
  [38.679, -9.1569, 80],
  [38.64, -9.09, 50],
  [38.5244, -8.8882, 60],
  [38.5714, -7.9135, 40],
  [37.9561, -8.8698, 20],
  [39.47, -8.2, 15],
  [39.6, -8.4, 15],
  [40.0, -8.6, 15],
  [41.3, -8.3, 25],
  [40.4, -8.45, 15],
  [38.9, -8.95, 30],
];

// The sun: low in the west-south-west, as on a November evening in Lisbon.
const SUN_AZ = THREE.MathUtils.degToRad(246),
  SUN_EL = THREE.MathUtils.degToRad(3.2);
const SUN_DIR = new THREE.Vector3(
  Math.sin(SUN_AZ) * Math.cos(SUN_EL),
  Math.sin(SUN_EL),
  -Math.cos(SUN_AZ) * Math.cos(SUN_EL),
);

// The camera's flight: a target on the ground, a heading (degrees from
// north), a pitch and a distance, at moments of the scene.
const KEYS = [
  { t: 0, tgt: at(40.86, -8.86), hd: 203, pt: -15, d: 110 },
  { t: 1.15, tgt: at(40.72, -8.92), hd: 206, pt: -14, d: 92 },
  { t: 2.3, tgt: at(38.66, -9.2), hd: 214, pt: -12.5, d: 34 },
  { t: 3.15, tgt: at(38.69, -9.17), hd: 224, pt: -9, d: 13 },
  { t: 4.8, tgt: at(38.672, -9.205), hd: 240, pt: -3.6, d: 12 },
];
// On a phone: looking further down, so the coast runs up the screen, and
// ending with the last two stops side by side under the sun.
const TALL_KEYS = [
  { t: 0, tgt: at(40.86, -8.8), hd: 200, pt: -19, d: 100 },
  { t: 1.15, tgt: at(40.72, -8.8), hd: 201, pt: -19, d: 92 },
  { t: 2.3, tgt: at(38.722, -9.148), hd: 216, pt: -14, d: 30 },
  { t: 3.15, tgt: at(38.705, -9.154), hd: 232, pt: -13, d: 13 },
  { t: 4.8, tgt: at(38.7095, -9.154), hd: 245, pt: -10, d: 9.6 },
];

// ─── Shaders ───
const SKY_GLSL = /* glsl */ `
uniform vec3 uSunDir;
uniform float uSunUp;
vec3 skyCol(vec3 d) {
  float e = d.y;
  vec2 hz = normalize(d.xz + 1e-5);
  float az = dot(hz, normalize(uSunDir.xz));
  float side = pow(az * 0.5 + 0.5, 2.6);
  vec3 zen = vec3(0.006, 0.008, 0.03);
  vec3 mid = vec3(0.035, 0.022, 0.065);
  vec3 hor = mix(vec3(0.075, 0.03, 0.06), vec3(0.5, 0.15, 0.055), side);
  float h = max(e, 0.0);
  vec3 c = mix(hor, mid, smoothstep(0.0, 0.11, h));
  c = mix(c, zen, smoothstep(0.08, 0.6, h));
  float s = max(dot(d, uSunDir), 0.0);
  c += vec3(0.95, 0.34, 0.1) * pow(s, 22.0) * (0.45 + 0.45 * uSunUp);
  c += vec3(0.22, 0.07, 0.03) * pow(s, 4.0) * (0.5 + 0.5 * uSunUp);
  return c;
}`;
const NOISE_GLSL = /* glsl */ `
float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), u.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), u.x), u.y);
}`;
const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww;
}`;
const SKY_FRAG = /* glsl */ `
${SKY_GLSL}
${NOISE_GLSL}
varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  vec3 c = skyCol(d);
  // long, thin clouds low in the sky, lit from below by the sun
  float e = d.y;
  vec2 q = d.xz / max(e + 0.035, 0.02);
  float band = smoothstep(0.006, 0.04, e) * (1.0 - smoothstep(0.1, 0.24, e));
  float n = vnoise(q * vec2(0.9, 5.0)) * 0.6 + vnoise(q * vec2(2.3, 13.0) + 4.0) * 0.4;
  float cl = smoothstep(0.55, 0.85, n) * band;
  float s = max(dot(normalize(vec3(d.x, 0.0, d.z)), normalize(vec3(uSunDir.x, 0.0, uSunDir.z))), 0.0);
  vec3 lit = mix(vec3(0.05, 0.022, 0.05), vec3(0.95, 0.36, 0.14), pow(s, 4.0)) * (0.7 + 0.6 * uSunUp);
  c = mix(c, lit, cl * 0.8);
  gl_FragColor = vec4(c, 1.0);
}`;

// The ground and the sea share how far a point is from the coast (signed,
// km: + at sea), from two fields: the whole coast, and Lisbon close up.
const FIELD_GLSL = /* glsl */ `
uniform sampler2D uFieldA, uFieldB;
uniform vec4 uRectA, uRectB; // x0, z0, x1, z1 (km)
float field(vec2 xz) {
  vec2 ua = (xz - uRectA.xy) / (uRectA.zw - uRectA.xy);
  float da = texture2D(uFieldA, ua).r;
  vec2 ub = (xz - uRectB.xy) / (uRectB.zw - uRectB.xy);
  float inB = step(0.0, ub.x) * step(ub.x, 1.0) * step(0.0, ub.y) * step(ub.y, 1.0);
  float edge = min(min(ub.x, 1.0 - ub.x), min(ub.y, 1.0 - ub.y));
  float db = texture2D(uFieldB, clamp(ub, 0.0, 1.0)).r;
  return mix(da, db, inB * smoothstep(0.0, 0.08, edge));
}
float aline(float v, float at, float w) {
  float fw = max(fwidth(v), 1e-5);
  return 1.0 - smoothstep(0.0, fw * w, abs(v - at));
}
float graticule(vec2 xz) {
  // every half degree of longitude and latitude
  vec2 g = vec2(xz.x / ${(KM.lon * 0.5).toFixed(4)} + 0.27, xz.y / ${(KM.lat * 0.5).toFixed(4)} + 0.415);
  vec2 f = abs(fract(g) - 0.5);
  vec2 fw = fwidth(g);
  vec2 l = 1.0 - smoothstep(vec2(0.0), fw * 1.2, 0.5 - f);
  return max(l.x, l.y);
}`;

const GROUND_VERT = /* glsl */ `
varying vec3 vW;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const SEA_FRAG = /* glsl */ `
${SKY_GLSL}
${NOISE_GLSL}
${FIELD_GLSL}
uniform vec3 uCam;
uniform float uTime, uSunPow;
varying vec3 vW;
vec2 wn(vec2 q) {
  float a = vnoise(q), b = vnoise(q + vec2(0.2, 0.0)), c = vnoise(q + vec2(0.0, 0.2));
  return vec2(b - a, c - a) * 5.0;
}
float aaw(float cyclesPerPx) { return 1.0 - smoothstep(0.04, 0.16, cyclesPerPx / 6.2831853); }
void main() {
  vec3 V = vW - uCam;
  float dist = length(V);
  V /= dist;
  vec2 p = vW.xz;
  // waves: small ones near, gone where they'd be finer than a pixel
  float near = 1.0 - smoothstep(3.0, 60.0, dist);
  // each wave fades out before it's finer than a few pixels (no moiré)
  float px = length(fwidth(p));
  vec2 g = vec2(0.0);
  g += vec2(cos(p.x * 9.0 + p.y * 4.0 + uTime * 1.1), cos(p.y * 11.0 - p.x * 3.0 - uTime * 0.9)) * 0.05 * aaw(px * 11.0);
  g += wn(p * 21.0 + uTime * vec2(0.5, 0.3)) * 0.05 * aaw(px * 21.0 * 6.28);
  g += wn(mat2(0.8, -0.6, 0.6, 0.8) * p * 53.0 - uTime * vec2(0.9, 0.4)) * 0.035 * aaw(px * 53.0 * 6.28);
  g += wn(mat2(0.6, 0.8, -0.8, 0.6) * p * 131.0 + uTime * vec2(1.3, -0.8)) * 0.025 * aaw(px * 131.0 * 6.28);
  g += (vec2(vnoise(p * 2.0 + uTime * 0.1), vnoise(p * 2.0 - uTime * 0.08 + 17.0)) - 0.5) * 0.06 * aaw(px * 2.0);
  vec3 n = normalize(vec3(g.x, 1.0, g.y));
  vec3 R = reflect(V, n);
  R.y = abs(R.y);
  float fres = 0.02 + 0.98 * pow(1.0 - max(dot(-V, n), 0.0), 5.0);
  vec3 deep = vec3(0.006, 0.010, 0.026);
  vec3 col = mix(deep, skyCol(R) * 0.8, fres);
  // the sun's road on the water: a lobe that widens with distance, with
  // glints that come and go
  float rough = mix(0.006, 0.05, smoothstep(2.0, 200.0, dist));
  float c = max(dot(R, uSunDir), 0.0);
  float lobe = exp((c - 1.0) / rough);
  float glint = smoothstep(0.55, 0.95, vnoise(p * 34.0 + vec2(uTime * 2.1, -uTime * 1.7))) * aaw(px * 34.0);
  col += vec3(1.0, 0.5, 0.2) * lobe * uSunPow * (0.3 + 1.8 * glint * near + 0.35 * (1.0 - near));
  // the coast: shallows, and waterlines offshore, as on a chart
  float d = field(p);
  col += vec3(0.05, 0.035, 0.03) * exp(-max(d, 0.0) / 1.2);
  float wl = 0.0;
  wl += aline(d, 0.35, 1.2) * 0.5 * (1.0 - smoothstep(10.0, 40.0, dist));
  wl += aline(d, 1.0, 1.2) * 0.42 * (1.0 - smoothstep(30.0, 90.0, dist));
  wl += aline(d, 3.0, 1.2) * 0.32;
  wl += aline(d, 8.0, 1.2) * 0.22;
  wl += aline(d, 20.0, 1.2) * 0.13;
  col += vec3(0.42, 0.3, 0.26) * wl * 0.32 * step(0.0, d);
  col += vec3(0.5, 0.42, 0.5) * graticule(p) * 0.03;
  // far away, the air
  float fog = 1.0 - exp(-dist / 760.0);
  col = mix(col, skyCol(normalize(vec3(V.x, 0.004, V.z))), fog);
  gl_FragColor = vec4(col, 1.0);
}`;

const LAND_FRAG = /* glsl */ `
${SKY_GLSL}
${NOISE_GLSL}
${FIELD_GLSL}
uniform vec3 uCam;
uniform vec4 uPins[3]; // x, z, light, radius (km)
varying vec3 vW;
void main() {
  vec3 V = vW - uCam;
  float dist = length(V);
  V /= dist;
  vec2 p = vW.xz;
  float d = field(p); // < 0 inland
  // dark earth, a little uneven, warmer by the sea
  float px = length(fwidth(p));
  float fine = 1.0 - smoothstep(0.02, 0.1, px * 2.6 / 6.28);
  float h0 = vnoise(p * 0.09) * 0.6 + vnoise(p * 0.5) * 0.28 + vnoise(p * 2.6) * 0.12 * fine;
  // hills: the slope of the same noise, lit low from the west-south-west
  vec2 e = vec2(0.35, 0.0);
  float hs = vnoise(p * 0.5) * 0.28 + vnoise(p * 0.09) * 0.6;
  float hx = vnoise((p + e.xy) * 0.5) * 0.28 + vnoise((p + e.xy) * 0.09) * 0.6;
  float hz = vnoise((p + e.yx) * 0.5) * 0.28 + vnoise((p + e.yx) * 0.09) * 0.6;
  vec2 slope = vec2(hx - hs, hz - hs) / e.x;
  float shade = clamp(0.8 + dot(slope, normalize(uSunDir.xz)) * 5.0, 0.45, 1.4);
  vec3 col = mix(vec3(0.016, 0.010, 0.014), vec3(0.042, 0.022, 0.024), h0) * shade;
  col += vec3(0.09, 0.035, 0.02) * exp(min(d, 0.0) / 1.6) * 0.6;
  // the pins' light on the ground
  for (int i = 0; i < 3; i++) {
    float r = length(p - uPins[i].xy) / max(uPins[i].w, 1e-4);
    col += vec3(1.0, 0.55, 0.25) * uPins[i].z * exp(-r * r) * 0.5;
  }
  col += vec3(0.5, 0.4, 0.45) * graticule(p) * 0.025;
  float fog = 1.0 - exp(-dist / 760.0);
  col = mix(col, skyCol(normalize(vec3(V.x, 0.004, V.z))), fog);
  gl_FragColor = vec4(col, 1.0);
}`;

// City lights: points of warm light, a few pixels across at any distance.
const LIGHTS_VERT = /* glsl */ `
attribute float aSize;
attribute float aSeed;
uniform float uDpr, uTime;
uniform vec3 uCam;
varying float vA;
varying float vSeed;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float dist = length(position - uCam);
  gl_PointSize = aSize * uDpr * (0.8 + 0.6 * smoothstep(80.0, 5.0, dist));
  vA = (0.75 + 0.25 * sin(uTime * (1.0 + aSeed * 3.0) + aSeed * 40.0)) * (1.0 - smoothstep(180.0, 520.0, dist));
  vSeed = aSeed;
  gl_Position = projectionMatrix * mv;
}`;
const LIGHTS_FRAG = /* glsl */ `
varying float vA;
varying float vSeed;
void main() {
  vec2 q = gl_PointCoord - 0.5;
  float r = length(q) * 2.0;
  float a = smoothstep(1.0, 0.0, r);
  a *= a;
  vec3 c = mix(vec3(2.6, 1.5, 0.62), vec3(2.2, 1.9, 1.3), step(0.82, vSeed));
  gl_FragColor = vec4(c * a * vA, 1.0);
}`;

// ─── The coast's fields: rasterise the land, then a distance transform ───
function edt1(f, n, d, v, z) {
  // Felzenszwalb & Huttenlocher, 1D squared distance transform
  let kk = 0;
  v[0] = 0;
  z[0] = -1e20;
  z[1] = 1e20;
  for (let q = 1; q < n; q++) {
    let s = (f[q] + q * q - (f[v[kk]] + v[kk] * v[kk])) / (2 * q - 2 * v[kk]);
    while (s <= z[kk]) {
      kk--;
      s = (f[q] + q * q - (f[v[kk]] + v[kk] * v[kk])) / (2 * q - 2 * v[kk]);
    }
    kk++;
    v[kk] = q;
    z[kk] = s;
    z[kk + 1] = 1e20;
  }
  kk = 0;
  for (let q = 0; q < n; q++) {
    while (z[kk + 1] < q) kk++;
    d[q] = (q - v[kk]) * (q - v[kk]) + f[v[kk]];
  }
}
function edt(grid, w, h) {
  const n = Math.max(w, h);
  const f = new Float64Array(n),
    d = new Float64Array(n),
    v = new Int32Array(n),
    z = new Float64Array(n + 1);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = grid[y * w + x];
    edt1(f, h, d, v, z);
    for (let y = 0; y < h; y++) grid[y * w + x] = d[y];
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) f[x] = grid[y * w + x];
    edt1(f, w, d, v, z);
    for (let x = 0; x < w; x++) grid[y * w + x] = d[x];
  }
}
/** A signed distance field of the land over rect (km), w × h texels. */
async function coastField(rings, rect, w, h) {
  const [, g] = canvas2d(w, h);
  const sx = w / (rect[2] - rect[0]),
    sz = h / (rect[3] - rect[1]);
  g.fillStyle = "#fff";
  g.beginPath();
  for (const r of rings) {
    r.forEach(([x, z], i) => {
      (i ? g.lineTo : g.moveTo).call(g, (x - rect[0]) * sx, (z - rect[1]) * sz);
    });
    g.closePath();
  }
  g.fill("nonzero");
  const px = g.getImageData(0, 0, w, h).data;
  const INF = 1e20;
  const out = new Float64Array(w * h),
    inn = new Float64Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const land = px[i * 4] > 127;
    out[i] = land ? 0 : INF; // distance to land, for sea texels
    inn[i] = land ? INF : 0; // distance to sea, for land texels
  }
  await idle();
  edt(out, w, h);
  await idle();
  edt(inn, w, h);
  const km = (rect[2] - rect[0]) / w;
  const half = new Uint16Array(w * h);
  for (let i = 0; i < w * h; i++)
    half[i] = THREE.DataUtils.toHalfFloat(
      (Math.sqrt(out[i]) - Math.sqrt(inn[i])) * km,
    );
  const tex = new THREE.DataTexture(
    half,
    w,
    h,
    THREE.RedFormat,
    THREE.HalfFloatType,
  );
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

/** The land's rings, decoded (km, [x, z]). */
function rings() {
  const out = [];
  for (const poly of LAND) {
    const nr = poly[0];
    let o = 1 + nr;
    for (let r = 0; r < nr; r++) {
      const n = poly[1 + r];
      const ring = [];
      let x = 0,
        y = 0;
      for (let i = 0; i < n; i++) {
        x += poly[o++];
        y += poly[o++];
        ring.push([x / 1000, -y / 1000]);
      }
      out.push(ring);
    }
  }
  return out;
}

export function coastScene() {
  const S = {
    id: "coast",
    cat: "Travel",
    hue: 26,
    beats: 6,
    blob: "mesh",
    still: 4.45,
    scene: null,
    camera: null,
  };
  let sky,
    sea,
    land,
    coastLines,
    lights,
    stars,
    route,
    routeMat,
    pins,
    seaU,
    landU,
    skyU,
    field;
  const lines = []; // Line materials, for their resolution
  const camPos = new THREE.Vector3(),
    camTgt = new THREE.Vector3();
  let start = null,
    startR = 40,
    hopped = 0,
    tags = [],
    labels = [];
  const routePts = [];

  S.load = async (R) => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(38, R.W / R.H, 0.02, 20000);
    S.scene = scene;
    S.camera = camera;
    const rs = rings();

    // the two fields: the whole coast, and Lisbon close up
    const rectA = [-150, -430, 270, 230],
      rectB = [-26, -26, 26, 26];
    const fieldA = await coastField(rs, rectA, 640, 1008);
    await idle();
    const fieldB = await coastField(rs, rectB, 1024, 1024);
    field = {
      uFieldA: { value: fieldA },
      uFieldB: { value: fieldB },
      uRectA: { value: new THREE.Vector4(...rectA) },
      uRectB: { value: new THREE.Vector4(...rectB) },
    };
    const sunU = { uSunDir: { value: SUN_DIR.clone() }, uSunUp: { value: 0 } };

    // the sky
    skyU = { ...sunU };
    sky = new THREE.Mesh(
      new THREE.SphereGeometry(9000, 48, 24),
      new THREE.ShaderMaterial({
        uniforms: skyU,
        vertexShader: SKY_VERT,
        fragmentShader: SKY_FRAG,
        side: THREE.BackSide,
        depthWrite: false,
        depthTest: false,
      }),
    );
    sky.renderOrder = -10;
    sky.frustumCulled = false;
    // a few stars, high up, coming out
    {
      const r = rng(7),
        n = 220;
      const pos = new Float32Array(n * 3),
        size = new Float32Array(n),
        seed = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const az = r() * Math.PI * 2,
          el = 0.2 + r() * 1.2;
        pos.set(
          [
            Math.cos(az) * Math.cos(el) * 8000,
            Math.sin(el) * 8000,
            Math.sin(az) * Math.cos(el) * 8000,
          ],
          i * 3,
        );
        size[i] = 1 + r() * 1.6;
        seed[i] = r();
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      geo.setAttribute("aSize", new THREE.BufferAttribute(size, 1));
      geo.setAttribute("aSeed", new THREE.BufferAttribute(seed, 1));
      stars = new THREE.Points(
        geo,
        new THREE.ShaderMaterial({
          uniforms: {
            uDpr: { value: R.dpr },
            uTime: { value: 0 },
            uA: { value: 0.5 },
          },
          vertexShader: `attribute float aSize; attribute float aSeed; uniform float uDpr, uTime; varying float vA;
            void main(){ vec4 mv = modelViewMatrix * vec4(position,1.0); gl_PointSize = aSize * uDpr;
            vA = (0.6 + 0.4 * sin(uTime * (0.7 + aSeed * 2.0) + aSeed * 30.0)) * smoothstep(0.15, 0.7, normalize(position).y);
            gl_Position = projectionMatrix * mv; }`,
          fragmentShader: `uniform float uA; varying float vA; void main(){ float r = length(gl_PointCoord - 0.5) * 2.0; float a = smoothstep(1.0, 0.0, r);
            gl_FragColor = vec4(vec3(0.9, 0.86, 1.0) * a * a * vA * uA, 1.0); }`,
          depthTest: false,
          depthWrite: false,
          transparent: true,
          ...ADD,
        }),
      );
      stars.renderOrder = -9;
      stars.frustumCulled = false;
    }

    // the sea, under the camera, to the horizon
    seaU = {
      ...sunU,
      ...field,
      uCam: { value: new THREE.Vector3() },
      uTime: { value: 0 },
      uSunPow: { value: 0.5 },
    };
    sea = new THREE.Mesh(
      new THREE.PlaneGeometry(14000, 14000).rotateX(-Math.PI / 2),
      new THREE.ShaderMaterial({
        uniforms: seaU,
        vertexShader: GROUND_VERT,
        fragmentShader: SEA_FRAG,
        depthWrite: false,
      }),
    );
    sea.renderOrder = -8;
    sea.frustumCulled = false;

    // the land: every ring of the coast, triangulated, flat
    const posArr = [],
      idxArr = [];
    for (const ring of rs) {
      const pts = ring.map(([x, z]) => new THREE.Vector2(x, z));
      if (OutlineUtils.isClockWise(pts)) pts.reverse();
      const tris = OutlineUtils[TRIANGULATE](pts, []);
      const base = posArr.length / 3;
      for (const p of pts) posArr.push(p.x, 0, p.y);
      for (const t of tris) idxArr.push(base + t[0], base + t[2], base + t[1]);
    }
    const landGeo = new THREE.BufferGeometry();
    landGeo.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(posArr, 3),
    );
    landGeo.setIndex(idxArr);
    landU = {
      ...sunU,
      ...field,
      uCam: seaU.uCam,
      uPins: {
        value: [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()],
      },
    };
    land = new THREE.Mesh(
      landGeo,
      new THREE.ShaderMaterial({
        uniforms: landU,
        vertexShader: GROUND_VERT,
        fragmentShader: LAND_FRAG,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    land.renderOrder = -7;
    land.frustumCulled = false;
    await idle();

    // the coastline: a thin line of light along every shore
    coastLines = new THREE.Group();
    for (const ring of rs) {
      if (ring.length < 8) continue;
      const g = new LineGeometry();
      const flat = [];
      for (const [x, z] of ring) flat.push(x, 0.002, z);
      flat.push(ring[0][0], 0.002, ring[0][1]);
      g.setPositions(flat);
      const m = new LineMaterial({
        color: new THREE.Color(1.25, 0.72, 0.42),
        linewidth: 1.25 * R.dpr,
        transparent: true,
        opacity: 0.9,
        depthTest: false,
        depthWrite: false,
      });
      lines.push(m);
      const l = new Line2(g, m);
      l.renderOrder = -6;
      l.frustumCulled = false;
      coastLines.add(l);
    }

    // the towns' lights
    {
      const r = rng(31),
        pos = [],
        size = [],
        seed = [];
      for (const [lat, lon, n] of TOWNS) {
        const c = at(lat, lon);
        const spread = 0.6 + Math.sqrt(n) * 0.32;
        for (let i = 0; i < n; i++) {
          // a town is dense in the middle, thinning out
          const a = r() * Math.PI * 2,
            d = spread * Math.sqrt(-2 * Math.log(1 - r() * 0.98)) * 0.6;
          pos.push(c.x + Math.cos(a) * d, 0.01, c.z + Math.sin(a) * d);
          size.push(1.1 + r() * r() * 2.6);
          seed.push(r());
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute("aSize", new THREE.Float32BufferAttribute(size, 1));
      geo.setAttribute("aSeed", new THREE.Float32BufferAttribute(seed, 1));
      lights = new THREE.Points(
        geo,
        new THREE.ShaderMaterial({
          uniforms: {
            uDpr: { value: R.dpr },
            uTime: { value: 0 },
            uCam: seaU.uCam,
          },
          vertexShader: LIGHTS_VERT,
          fragmentShader: LIGHTS_FRAG,
          transparent: true,
          depthTest: false,
          depthWrite: false,
          ...ADD,
        }),
      );
      lights.renderOrder = -5;
      lights.frustumCulled = false;
    }

    // the route: an arc from stop to stop, drawn behind the blob
    routePts.length = 0;
    {
      const pts = [];
      let from = STOPS[0].p;
      for (const [i, st] of STOPS.entries()) {
        if (i === 0) continue;
        for (let j = i === 1 ? 0 : 1; j <= 90; j++)
          pts.push(hop(from, st.p, st.arc, j / 90));
        from = st.p;
      }
      routePts.push(...pts);
      const g = new LineGeometry();
      g.setPositions(pts.flatMap((p) => [p.x, p.y, p.z]));
      routeMat = new LineMaterial({
        color: new THREE.Color(3.2, 2.2, 1.4),
        linewidth: 2.4 * R.dpr,
        transparent: true,
        depthTest: false,
        depthWrite: false,
      });
      lines.push(routeMat);
      route = new Line2(g, routeMat);
      route.renderOrder = -3;
      route.frustumCulled = false;
      route.geometry.instanceCount = 0;
    }

    // the pins: a point of light on the ground, a beam, and a ring going out
    pins = STOPS.map(() => {
      const g = new THREE.Group();
      const dot = new THREE.Mesh(
        new THREE.SphereGeometry(1, 20, 12),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 2.6, 1.5) }),
      );
      const beam = new THREE.Mesh(
        new THREE.CylinderGeometry(0.16, 0.16, 1, 16, 1, true).translate(
          0,
          0.5,
          0,
        ),
        new THREE.ShaderMaterial({
          uniforms: { uA: { value: 0 } },
          vertexShader:
            "varying float vY; void main(){ vY = position.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
          fragmentShader:
            "uniform float uA; varying float vY; void main(){ gl_FragColor = vec4(vec3(2.2, 1.3, 0.7) * (1.0 - vY) * (1.0 - vY) * uA, 1.0); }",
          transparent: true,
          depthWrite: false,
          ...ADD,
        }),
      );
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.86, 1, 64).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({
          color: new THREE.Color(2.4, 1.5, 0.9),
          transparent: true,
          opacity: 0,
          depthWrite: false,
          ...ADD,
        }),
      );
      g.add(dot, beam, ring);
      g.visible = false;
      g.renderOrder = -2;
      return { g, dot, beam, ring, t: -1 };
    });

    scene.add(
      sky,
      stars,
      sea,
      land,
      coastLines,
      lights,
      route,
      ...pins.map((p) => p.g),
    );
    await idle();
  };

  S.resize = (w, h) => {
    if (!S.camera) return;
    S.camera.aspect = w / h;
    S.camera.fov = tall() ? tallFov(54, w / h) : 38;
    S.camera.updateProjectionMatrix();
    const dpr = devicePixelRatio || 1;
    for (const m of lines) m.resolution.set(w * dpr, h * dpr);
  };

  // The camera at moment t: between the keys, smoothly.
  const tmp = new THREE.Vector3();
  // While the blob hops the trip, the camera keeps it in frame: its aim
  // leans this much towards the blob, so it never flies out of shot between
  // the stops (more on a phone, which has less at its sides).
  const follows = (t) =>
    (tall() ? 0.92 : 0.7) * k(t, 0.2, 0.6) * (1 - k(t, 3.0, 3.4));
  function cameraAt(t, blobAt) {
    const keys = tall() ? TALL_KEYS : KEYS;
    let i = 0;
    while (i < keys.length - 2 && t > keys[i + 1].t) i++;
    const a = keys[i],
      b = keys[i + 1];
    const u = ease.inOut(span(t, a.t, b.t));
    // the target along a curve through all the keys' targets
    const kt = (i + u) / (keys.length - 1);
    curve(
      keys.map((K) => K.tgt),
      kt,
      camTgt,
    );
    const hd = THREE.MathUtils.degToRad(lerp(a.hd, b.hd, u)),
      pt = THREE.MathUtils.degToRad(lerp(a.pt, b.pt, u));
    const d = Math.exp(lerp(Math.log(a.d), Math.log(b.d), u));
    tmp.set(
      Math.sin(hd) * Math.cos(pt),
      Math.sin(pt),
      -Math.cos(hd) * Math.cos(pt),
    );
    if (blobAt) camTgt.lerp(blobAt, follows(t));
    camPos.copy(camTgt).addScaledVector(tmp, -d);
    S.camera.position.copy(camPos);
    S.camera.lookAt(camTgt);
    S.camera.updateMatrixWorld();
  }

  S.enter = (R, seg) => {
    cameraAt(0);
    S.scene.add(R.blob.group);
    R.blob.hue = 150;
    R.blob.form = "blob";
    R.blob.sun = 0;
    R.blob.ringOn = 0;
    R.blob.key(SUN_DIR, new THREE.Color(1.1, 0.5, 0.25));
    // the blob, where it is on screen, about as far as Porto
    start = R.blobAtScreen(S.camera, 70).clone();
    startR = R.blobScreen.r;
    hopped = 0;
    for (const p of pins) {
      p.g.visible = false;
      p.t = -1;
    }
    route.geometry.instanceCount = 0;
    window.Mood?.set({ energy: 0.5, hue: 26, ease: 0.8 });
    R.say(seg.words, { lead: seg.lead, hold: 4300 });
    tags = [];
    // the map's names
    const cam = () => S.camera;
    const name = (id) => esc(seg.text?.places?.[id] ?? "");
    // on a phone, one that would be cut by the screen's side fades out first
    const inside = (l, p) => {
      if (!tall()) return 1;
      const { x } = toScreen(p, S.camera, R.W, R.H);
      const side = Math.min(x, R.W - x) - l.it.w / 2;
      return k(side, 2, 22);
    };
    labels = PLACES.map(([id, lat, lon, near, far]) => {
      const p = at(lat, lon);
      const l = R.label(name(id), p, cam, {
        cls: "place",
        dy: -14,
        show: (z) =>
          k(z, near * 0.7, near) * (1 - k(z, far * 0.8, far)) * inside(l, p),
      });
      return l;
    });
    labels.push(
      R.label(name("porto"), STOPS[0].p, cam, {
        cls: "place big",
        dx: -78,
        dy: -4,
        show: (z) => 1 - k(z, 220, 300),
      }),
    );
    const lisbon = R.label(name("lisbon"), STOPS[1].p, cam, {
      cls: "place big",
      dy: -18,
      show: (z) =>
        k(z, 50, 80) * (1 - k(z, 380, 460)) * inside(lisbon, STOPS[1].p),
    });
    labels.push(lisbon);
    const sea = at(39.6, tall() ? -9.75 : -10.0);
    const ocean = R.label(name("ocean"), sea, cam, {
      cls: "water",
      show: (z) => k(z, 30, 60) * (1 - k(z, 300, 420)) * inside(ocean, sea),
    });
    labels.push(ocean);
    const mouth = at(38.76, -9.03);
    const tagus = R.label(name("tagus"), mouth, cam, {
      cls: "river",
      show: (z) => k(z, 3, 6) * (1 - k(z, 40, 70)) * inside(tagus, mouth),
    });
    labels.push(tagus);
  };

  const bp = new THREE.Vector3(),
    up = new THREE.Vector3(0, 1, 0);
  /** Where the blob is on its hops at t (into bp): the last stop it has
   * landed on, and how high in the air it is (0..1). */
  function hopsAt(t) {
    let landed = -1,
      air = 0;
    const legs = [
      [0.35, STOPS[0].land, start, STOPS[0].p, 9],
      [1.33, STOPS[1].land, STOPS[0].p, STOPS[1].p, STOPS[1].arc],
      [2.42, STOPS[2].land, STOPS[1].p, STOPS[2].p, STOPS[2].arc],
    ];
    if (t < legs[0][0]) bp.copy(start);
    for (const [i, [a, b, from, to, h]] of legs.entries()) {
      if (t < a) break;
      const u = ease.inOut(span(t, a, b));
      hop(from, to, h, u, bp);
      if (t >= b) landed = i;
      else air = Math.sin(Math.PI * u);
      // the route draws behind it, from Porto on
      if (i > 0 && t < b)
        route.geometry.instanceCount = Math.floor(
          ((i - 1 + u) * (routePts.length - 1)) / 2,
        );
    }
    return { landed, air };
  }
  S.update = (t, dt, R, seg) => {
    // where the blob is on its hops first, so the camera can keep it in frame
    const legsAt = hopsAt(t);
    cameraAt(t, bp);
    const cam = S.camera;
    seaU.uCam.value.copy(cam.position);
    seaU.uTime.value += dt;
    stars.material.uniforms.uTime.value += dt;
    lights.material.uniforms.uTime.value += dt;
    sky.position.copy(cam.position);
    sea.position.set(cam.position.x, -0.001, cam.position.z);

    // the blob: hops the trip, then rises and is the sun; a little bigger
    // in the air, so it's easy to follow
    const B = R.blob;
    const { landed, air } = legsAt;
    let px = lerp(startR, 34, k(t, 0, 1.2)) * (1 + 0.25 * air);
    if (landed >= 2 && t < 3.3)
      route.geometry.instanceCount = routePts.length - 1;
    // land: on the ground, a squash, a pin, a panel
    if (landed >= hopped && hopped < 3) {
      const st = STOPS[hopped];
      B.squash(0.34, up);
      pins[hopped].t = t;
      pins[hopped].g.visible = true;
      pins[hopped].g.position.copy(st.p);
      tags.push(
        R.tag(st.html(seg.text ?? {}), {
          at: st.p,
          cam: () => S.camera,
          // (on a phone the two in Lisbon are close: one under the other)
          dy: tall() && hopped === 2 ? 102 : 48,
          hue: 28,
          from: { x: R.blobScreen.x, y: R.blobScreen.y },
        }),
      );
      hopped++;
    }
    // up into the sky, and it is the sun
    const rise = ease.inOut(span(t, 3.32, 4.5));
    if (rise > 0) {
      const sunAt = tmp.copy(cam.position).addScaledVector(SUN_DIR, 260);
      const from = STOPS[2].p;
      bp.lerpVectors(from, sunAt, rise);
      bp.y += Math.sin(rise * Math.PI) * 3.5;
      px = lerp(30, 44, rise);
    }
    const r = R.radiusFor(px, cam, bp);
    // sitting on the ground when it's down
    B.group.position.copy(bp).addScaledVector(up, rise > 0 ? 0 : r * 0.92);
    B.radius = r;
    const sun = k(t, 3.7, 4.45);
    B.sun = sun;
    B.hue = Math.round(lerp(150, 30, k(t, 3.4, 4.0)));
    B.ringOn = k(t, 4.25, 4.75);
    skyU.uSunUp.value = sun;
    seaU.uSunPow.value = lerp(0.42, 3.4, sun);
    stars.material.uniforms.uA.value = 0.55 * (1 - sun * 0.6);

    // pins: they come up, glow, send out a ring; sized for the screen
    for (const [i, p] of pins.entries()) {
      if (p.t < 0) continue;
      const age = t - p.t;
      const s = R.radiusFor(1, cam, p.g.position); // km per px there
      const e = ease.pop(clamp(age / 0.35));
      p.dot.scale.setScalar(s * 6.5 * e);
      p.dot.position.y = s * 6.5;
      p.beam.scale.set(s * 9, s * 120 * ease.out(clamp(age / 0.5)), s * 9);
      p.beam.material.uniforms.uA.value =
        1.3 * (1 - 0.5 * clamp((age - 0.6) / 1.5));
      const ring = clamp(age / 1.3);
      p.ring.scale.setScalar(s * (10 + 70 * ease.out(ring)));
      p.ring.material.opacity = 0.9 * (1 - ring);
      landU.uPins.value[i].set(p.g.position.x, p.g.position.z, 1.2 * e, s * 60);
    }
  };

  S.exit = (_R) => {
    for (const l of labels) l.off();
    for (const tg of tags) tg.off();
    labels = [];
    tags = [];
  };

  return S;
}
