// The title drop (finale.js): the last op of the scene.
//
//   finale {lines: [3], categories: [11], mark, welcome: [lines]}   plays;
//          resolves with the blob back in the room, its last lines said
//          (a **word** in one is lit). Replayed,
//          it's simply there.
//
// In order:
//   1. The wall: the camera pulls back from one scene to a wall of every
//      scene, far more than the reel showed. The reel's frames (Reel.shots(),
//      when the reel exposes it) sit in the middle; the rest are agents'
//      cards drawn here (cards/: each its own glimpse of an agent's scene),
//      sharp at the size they're seen. Nearest the camera: Welcome's own
//      agents (air hockey, the globe, the beatmaker) and the reel's frames.
//   2. The blob comes back, small, in front of the wall, for its last lines
//      (E.caption puts them beside it, words.js).
//   3. The way out starts with the subjects: the camera pulls back as the
//      first one flashes and doesn't stop until we're outside. Each subject
//      lights the borders of its own cards; the last, "Anything", lights
//      every card, from the middle out. The wormhole's throat is lined with
//      cards too: they come in past the camera, from behind it, all the way,
//      so it's a long way out of something very big.
//   4. Then the wall's a mosaic in the stage's orange waves; the view
//      shakes, and we come out of the wormhole we dived into at the start
//      (the dive, backwards: the same wormhole, ../break/wormhole.js).
//   5. The wormhole from outside: Agency inside it (the waves, the cards
//      turning), an orange halo round it, other wormholes far off. No one knows
//      where they lead.
//   6. The wordmark over it: each letter's outline drawn in light, then
//      filled. It holds, it fades, and we dive back in.
//   7. The room, as the onboarding left it: the blob gathers and says its
//      last line.
//
// One WebGL canvas (three.js): the wall is drawn into a texture the size of
// the screen, and the wormhole's one full-screen pass shows it as its far
// side. The category names and the wordmark are real text and SVG over it.
// Everything is drawn at devicePixelRatio. Once back in the room, the canvas
// goes and nothing of the finale is left. Silent.
import * as THREE from "three";
import * as Wormhole from "../break/wormhole.js";
import { drawArt, HEROES, WALL_CARDS } from "./cards/index.js";
import { LETTERS, LOGO_BOX } from "./logo.js";

const E = window.E;
const host = document.getElementById("reel");
const room = document.getElementById("room");

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const lerp = (a, b, x) => a + (b - a) * x;
// Progress of t from a to b, smoothed: 0 before a, 1 after b.
const k = (t, a, b) => {
  const x = clamp((t - a) / (b - a));
  return x * x * (3 - 2 * x);
};
const lin = (t, a, b) => clamp((t - a) / (b - a));
const outCubic = (x) => 1 - (1 - x) ** 3;
const io = (x) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ─── Timing, in seconds from the op's start ───
const LINES_AT = 1.6; // the blob's first line
const CATS_AT = 10.2; // the categories start (and not before the lines end)
// The way out starts as the first name does. After the last, in seconds:
const OUT = 1.1; // the last of the way to the mouth
const WAVES = 2.8; // how long before the mouth the waves start to show
const EXIT = 2.6; // out through the wormhole's mouth (the dive, backwards)
const VISTA = 3.0; // the wormhole from outside, before the wordmark
const STAGGER = 0.26; // between one letter and the next
const TRACE = 1.15; // a letter's outline, drawn
const FILL = 0.8; // a letter, filled (starting as its outline ends)
const HOLD = 2.2; // the wordmark, still
const FADE = 1.0; // the wordmark goes
const BACK = 2.8; // the dive back in
const SETTLE = 1.0; // the room takes over under the canvas
// The beats of the way out: it starts with the names (ts), which end at te.
const beats = (ts, te) => {
  const exitAt = te + OUT,
    vistaAt = exitAt + EXIT,
    logoAt = vistaAt + VISTA,
    logoEnd = logoAt + STAGGER * (LETTERS.length - 1) + TRACE * 0.7 + FILL,
    holdEnd = logoEnd + HOLD,
    backAt = holdEnd + FADE * 0.6,
    landAt = backAt + BACK;
  return {
    goAt: ts,
    outAt: te,
    exitAt,
    vistaAt,
    logoAt,
    logoEnd,
    holdEnd,
    backAt,
    landAt,
  };
};
// The wormhole's camera, in its resting distances (as in the dive): inside,
// past the rim; at rest; the radius at rest, as a share of the height.
const Z_IN = 0.012,
  RW = 0.3;
// How much of the far side the wormhole shows from outside (the dive's 0.5
// looks closely; this takes in all of Agency, the cards and the waves round
// them), against 1 from inside.
const M_OUT = 1.0;
// How long each name is up: long enough to read, a little less each time.
// The last one holds.
const NAME_FIRST = 0.64,
  NAME_LAST = 0.4,
  ALL_HOLD = 1.5;
const flashes = (n) => {
  const at = [];
  let acc = 0;
  for (let i = 0; i < n; i++) {
    at.push(acc);
    acc +=
      i === n - 1
        ? ALL_HOLD
        : lerp(NAME_FIRST, NAME_LAST, i / Math.max(1, n - 2));
  }
  return { at, end: acc };
};
// The way out, 0 to 1: off at once, gently, then faster and faster, and
// easing as we come to rest outside. (The speed, summed.)
const AWAY = (() => {
  const N = 240,
    sum = [0];
  for (let i = 0; i < N; i++) {
    const x = (i + 0.5) / N;
    sum.push(
      sum[i] + k(x, -0.02, 0.1) * (0.95 + 0.6 * x) * (1 - 0.92 * k(x, 0.8, 1)),
    );
  }
  return sum.map((v) => v / sum[N]);
})();
const away = (x) => {
  const i = clamp(x) * (AWAY.length - 1),
    j = Math.min(AWAY.length - 2, Math.floor(i));
  return lerp(AWAY[j], AWAY[j + 1], i - j);
};

// The layer over the room: the canvas, the names, the wordmark (and its glow).
function layer(mark) {
  const el = document.createElement("div");
  el.className = "finale";
  const svg = (cls) =>
    `<svg class="finale-logo ${cls}" viewBox="${LOGO_BOX}" aria-hidden="true">` +
    LETTERS.map((d) => `<path pathLength="1" d="${d}"/>`).join("") +
    "</svg>";
  el.innerHTML =
    `<canvas class="finale-gl" aria-hidden="true"></canvas>` +
    `<div class="finale-cats" aria-hidden="true"><span class="fc"></span></div>` +
    svg("fl-glow") +
    svg("fl-core") +
    `<span role="img" aria-label="${E.esc(mark)}"></span>`;
  host.append(el);
  const $ = (s) => el.querySelector(s);
  return {
    el,
    canvas: $(".finale-gl"),
    said: $(".finale-cats"),
    name: $(".fc"),
    logo: $(".fl-core"),
    glow: $(".fl-glow"),
    letters: [...el.querySelectorAll(".fl-core path")],
    glows: [...el.querySelectorAll(".fl-glow path")],
  };
}

// ─── Shaders ───
// How lit a card is: its subject's light, or, as everything lights, whether
// the light has reached it (it spreads from the middle, and out along the
// throat).
const LIT = /* glsl */ `
  uniform float uLit[40];
  uniform float uAll;
  float lit(float cat, vec3 at) {
    float own = cat < -0.5 ? 0.0 : uLit[int(cat + 0.5)];
    float far = length(at.xy) + at.z * 0.7;
    return max(own, 1.0 - smoothstep(uAll - 5.0, uAll, far));
  }
  // Towards the edges of the view everything fades as we go through the
  // mouth (the picture ends there, and the lens would smear its edge).
  uniform float uEdge;
  float within(vec4 p) {
    vec2 n = abs(p.xy / max(p.w, 0.001));
    return 1.0 - uEdge * smoothstep(0.62, 0.92, max(n.x, n.y));
  }`;
const TILE_VS = /* glsl */ `
  attribute float aBorn;
  attribute float aCat;
  attribute float aThroat;
  attribute float aHue;
  attribute vec4 aWin;
  uniform float uTime;
  uniform float uReady;
  uniform vec2 uHalf;
  varying vec2 vUv;
  varying float vA;
  varying float vEdge;
  varying float vLit;
  varying float vNear;
  varying float vIn;
  varying float vHue;
  varying vec2 vTex;
  ${LIT}
  void main() {
    // in from the dark: it grows into place and comes forward
    float a = clamp((uTime - max(aBorn, uReady)) / 0.9, 0.0, 1.0);
    a = a * a * (3.0 - 2.0 * a);
    vec3 p = position;
    p.xy *= mix(0.9, 1.0, a);
    vec4 w = instanceMatrix * vec4(p, 1.0);
    w.z -= (1.0 - a) * 0.8;
    gl_Position = projectionMatrix * modelViewMatrix * w;
    vIn = within(projectionMatrix * modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0));
    vNear = aThroat;
    vUv = uv;
    // which part of its scene this tile shows (a crop, maybe mirrored)
    vTex = aWin.zw + uv * aWin.xy;
    // (it comes in from dim, not from black, so the wall never goes dark)
    vA = uReady > 1e8 ? 0.0 : mix(0.35, 1.0, a);
    vLit = lit(aCat, instanceMatrix[3].xyz);
    vHue = aHue;
    // how far out on the wall, as an oval, a little ragged (for the mask)
    vec2 at = instanceMatrix[3].xy;
    vEdge = length(at / uHalf) + (fract(sin(dot(at, vec2(12.99, 78.23))) * 43758.55) - 0.5) * 0.45;
    // (the throat's cards are no part of the wall)
    vEdge *= 1.0 - aThroat;
  }`;
const TILE_FS = /* glsl */ `
  uniform sampler2D map;
  uniform vec2 uSize;
  uniform float uDim;
  uniform float uMask;
  varying vec2 vUv;
  varying float vA;
  varying float vEdge;
  varying float vLit;
  varying float vNear;
  varying float vIn;
  varying float vHue;
  varying vec2 vTex;
  vec3 hue(vec3 c, float a) {
    const vec3 k = vec3(0.57735);
    float ca = cos(a);
    return c * ca + cross(k, c) * sin(a) + k * dot(k, c) * (1.0 - ca);
  }
  void main() {
    vec3 c = texture2D(map, vec2(vTex.x, 1.0 - vTex.y)).rgb;
    if (vHue != 0.0) c = clamp(hue(c, vHue), 0.0, 1.0);
    // rounded corners, antialiased at any size
    float r = uSize.y * 0.035;
    vec2 q = abs((vUv - 0.5) * uSize) - (uSize * 0.5 - r);
    float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
    float fw = fwidth(d);
    float inside = 1.0 - smoothstep(-fw, fw, d);
    // the subject being named: its cards lit, the rest dimmer
    // (the throat's are nearer, so brighter)
    c *= mix(min(1.0, uDim * mix(1.0, 1.7, vNear)), 1.12, vLit);
    // pulled far back, the wall frays to an oval of cards in the waves
    float keep = (1.0 - smoothstep(uMask - 0.35, uMask, vEdge)) * vIn;
    // (premultiplied, so the wall can be drawn over the waves)
    if (inside * keep < 0.01) discard;
    gl_FragColor = vec4(c * inside * vA * keep, inside * keep);
  }`;
// The light round a card: a bright line on its border and a halo outside it,
// as thick on the screen however small the card is. One draw for them all.
const GLOW_VS = /* glsl */ `
  attribute float aCat;
  attribute float aThroat;
  uniform vec2 uSize;
  uniform vec2 uHalf;
  uniform float uMask;
  uniform float uPx;
  varying vec2 vAt;
  varying float vGlow;
  varying float vPx;
  ${LIT}
  void main() {
    vec3 at = instanceMatrix[3].xyz;
    float on = lit(aCat, at);
    float edge = length(at.xy / uHalf) * (1.0 - aThroat);
    vec4 mid = modelViewMatrix * vec4(at, 1.0);
    // the size of a pixel where the card is
    vPx = uPx * max(0.1, -mid.z);
    // (small and close together, all lit at once, they'd run into one white
    // sheet: less of it then)
    float small = 1.0 - smoothstep(14.0, 60.0, uSize.y / vPx);
    float many = 1.0 - smoothstep(uAll - 5.0, uAll, length(at.xy) + at.z * 0.7);
    vGlow = on * (1.0 - smoothstep(uMask - 0.35, uMask, edge)) * mix(1.0, mix(0.75, 0.34, small), many)
      * within(projectionMatrix * mid);
    vec2 size = uSize + 2.0 * max(0.16, 12.0 * vPx);
    vAt = position.xy * size;
    // (unlit: nothing to draw)
    vec4 w = instanceMatrix * vec4(vGlow < 0.01 ? vec3(0.0) : vec3(vAt, 0.0), 1.0);
    vec4 v = modelViewMatrix * w;
    gl_Position = projectionMatrix * v;
    // just in front of its own card and the ones beside it, behind any nearer
    vec4 front = projectionMatrix * (v + vec4(0.0, 0.0, 0.35, 0.0));
    gl_Position.z = front.z / front.w * gl_Position.w;
  }`;
const GLOW_FS = /* glsl */ `
  uniform vec2 uSize;
  varying vec2 vAt;
  varying float vGlow;
  varying float vPx;
  void main() {
    float r = uSize.y * 0.035;
    vec2 q = abs(vAt) - (uSize * 0.5 - r);
    float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
    float line = 1.0 - smoothstep(0.6, 1.6, abs(d + 0.4 * vPx) / max(vPx * 1.1, uSize.y * 0.008));
    float wide = clamp(vPx * 5.0, uSize.y * 0.05, uSize.y * 0.14);
    float halo = d > 0.0 ? exp(-d / wide) : 0.45 * exp(d / (wide * 0.8));
    vec3 c = vec3(1.0, 0.80, 0.50) * line + vec3(1.0, 0.50, 0.18) * halo * 0.7;
    gl_FragColor = vec4(c * vGlow, 0.0);
  }`;
const QUAD_VS = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy * 2.0, 0.0, 1.0); }`;
// The grade over the wall: a vignette, and the fade to black.
const GRADE_FS = /* glsl */ `
  uniform float uVig;
  uniform float uFade;
  uniform vec2 uAspect;
  varying vec2 vUv;
  void main() {
    vec2 p = (vUv - 0.5) * uAspect;
    float v = smoothstep(0.35, 1.05, length(p)) * uVig;
    gl_FragColor = vec4(0.0, 0.0, 0.0, clamp(v + uFade - v * uFade, 0.0, 1.0));
  }`;
// ─── Cards drawn ahead ───
// From the page's first idle time (behind the opening chat): every card the
// wall can show, drawn at the sizes it shows them at, and kept as JPEG (small;
// the browser decodes it off the main thread when the wall needs it). So the
// wall only uploads, and its first frames don't stutter drawing cards. JPEG,
// not WebP: Chrome encodes WebP in one go on the main thread, which froze the
// opening chat for up to a second a card; JPEG is encoded in small slices.
// Every card is opaque, so nothing is lost.
const ahead = new Map(); // cardKey → Blob
const cardKey = (id, w, h) => `${id}:${w}x${h}`;
let preparing = null;
const idle = (fn) =>
  (
    window.requestIdleCallback ||
    ((f) =>
      setTimeout(() => f({ timeRemaining: () => 8, didTimeout: false }), 30))
  )(fn, { timeout: 1500 });
function prepare() {
  if (preparing) return preparing;
  const W = room.clientWidth,
    H = room.clientHeight,
    dpr = devicePixelRatio || 1;
  // Hidden with no size yet (the opening chat): when it has one.
  if (W < 200 || H < 200) {
    preparing = new Promise((r) => setTimeout(r, 2000)).then(() => {
      preparing = null;
      return prepare();
    });
    return preparing;
  }
  const texW = Math.min(1600, Math.round(FIRST * W * dpr)),
    texH = Math.round(texW / (W / H));
  // Every card at both sizes the wall shows them at (near the middle, and
  // out on the wall): which it'll need is only known with the reel's frames.
  const jobs = WALL_CARDS.flatMap((card) =>
    [1, 0.55].map((k) => {
      const w = Math.round(texW * k),
        h = Math.round(texH * k);
      return { art: card, key: cardKey(card.id, w, h), w, h };
    }),
  );
  preparing = new Promise((done) => {
    const step = (dl) => {
      while (jobs.length && (dl.timeRemaining() > 4 || dl.didTimeout)) {
        const j = jobs.shift();
        const c = document.createElement("canvas");
        c.width = j.w;
        c.height = j.h;
        drawArt(j.art, c);
        c.toBlob(
          (b) => {
            if (b) ahead.set(j.key, b);
            c.width = c.height = 1;
          },
          "image/jpeg",
          0.95,
        );
        if (dl.didTimeout) break;
      }
      if (jobs.length) idle(step);
      else done();
    };
    idle(step);
  });
  return preparing;
}
// Drawn ahead from the page's first idle time, while the scene is hidden
// behind the opening chat. (Not only when it isn't a replay: until the host
// says it's live, a scene counts as replaying, and it loads long before.)
idle(() => prepare());
/** The reel's frames, as the wall takes them. */
function readyShots() {
  try {
    return (window.Reel?.shots?.() || []).filter((s) => s?.image?.width);
  } catch {
    return [];
  }
}

// ─── The wall ───
/** Cards made per category for the wall, besides its own drawn scene. */
const COLS = 33,
  ROWS = 23,
  GAP = 0.055;
// The camera: the first scene fills this much of the width, and at the end
// of the pull this many scenes fit across.
const FIRST = 0.4,
  ACROSS = 11,
  FOV = 30;
// The throat: rings of cards round the way out, from the wall to where the
// camera ends up just past them, each card leaning towards it. (None are
// in view while the wall rests: they're out beyond its edges.)
const THROAT = { from: 1, to: 54, step: 1.9, radius: 7.4, round: 11 };
// On a phone it comes to the same picture: a wormhole with a band of scenes
// across it, rim to rim, and loose cards over and under. Its cards are tall,
// though, so the wall is taller than wide, and the camera ends further back.
const TALL = {
  // the wormhole's radius at rest, as a share of the width
  rw: 0.32,
  // how much of the far side it shows: that's a picture as wide as the
  // screen, and more would show past its sides
  m: 0.8,
  // the wall's width on it, in radii (what it comes to in the wide layout)
  wall: 2.82,
  // the wall frays to a band this many times as wide as it's high
  band: 2.7,
  // the throat, spread along the longer way out
  throat: { from: 2.2, to: 121, step: 5.2, radius: 7.4, round: 7 },
  // where the far wormholes are (as FAR's sx, sy), over and under it
  far: [
    [-0.34, 0.3],
    [0.3, 0.4],
    [0.36, -0.27],
    [-0.32, -0.4],
    [-0.4, -0.22],
    [0.42, 0.23],
    [0.04, 0.45],
  ],
};
// The block round the centre where no scene shows twice: every tile seen
// while the wall rests (ACROSS, and the slow creep back under the names,
// about 18% more), on any screen shape. Out past it the camera only passes,
// fast, on its way to the wall seen whole.
const UNIQUE = Math.ceil((ACROSS * 1.18) / 2 - 0.5);

// The scenes on the wall: the reel's frames (in the middle, the last one at
// the centre), then one drawn scene per category. Each is a texture shared
// by every tile that shows it; tiles are instances, one draw per scene.
function wallOf(F, shots, cats) {
  const { aspect, texW, texH } = F;
  const way = F.tall ? TALL.throat : THROAT;
  const TW = 1,
    TH = 1 / aspect;
  const R = rng(1116);
  const catIndex = (c) => {
    const i = cats.findIndex(
      (x) => String(x).toLowerCase() === String(c ?? "").toLowerCase(),
    );
    return i;
  };
  // the scenes
  const scenes = [];
  shots.forEach((s, i) => {
    scenes.push({
      key: `shot${i}`,
      shot: s,
      cat: catIndex(s.cat),
      centre: i === shots.length - 1,
    });
  });
  // the cards (cards/): every one its own drawing, by category; Welcome's
  // own interactive agents among them (the heroes)
  const drawn = WALL_CARDS.map((c) => ({
    key: c.id,
    art: c,
    cat: catIndex(c.cat),
    hero: HEROES.includes(c.id),
  }));
  scenes.push(...drawn);
  // the centre: the last scene of the reel, or the beatmaker
  const centre =
    scenes.find((s) => s.centre) ||
    drawn.find((s) => s.key === "world-beatmaker") ||
    drawn[0];
  // which scene each cell shows
  const cr = (ROWS - 1) / 2,
    cc = (COLS - 1) / 2;
  const grid = [];
  const shotList = scenes.filter((s) => s.shot && s !== centre);
  const near = [];
  for (let r = 0; r < ROWS; r++)
    for (let c = 0; c < COLS; c++) {
      const dd = Math.max(Math.abs(r - cr), Math.abs(c - cc));
      if (dd >= 1 && dd <= 3) near.push([r, c, dd]);
    }
  near.sort(() => R() - 0.5);
  const fixed = new Map();
  fixed.set(`${cr},${cc}`, centre);
  // nearest the camera at the start: Welcome's own agents in the ring
  // round the centre, then the reel's frames
  const heroes = drawn.filter((s) => s.hero && s !== centre);
  for (const s of heroes) {
    const spot = near.find(([r, c, dd]) => !fixed.has(`${r},${c}`) && dd === 1);
    if (spot) fixed.set(`${spot[0]},${spot[1]}`, s);
  }
  for (const s of shotList) {
    const spot = near.find(([r, c, dd]) => !fixed.has(`${r},${c}`) && dd <= 2);
    if (spot) fixed.set(`${spot[0]},${spot[1]}`, s);
  }
  // the rest of the block round the centre: every other card once, nearest
  // the middle first, in a shuffled order
  const pool = drawn.filter((s) => !s.hero);
  const fresh = pool.slice();
  for (let i = fresh.length - 1; i > 0; i--) {
    const j = Math.floor(R() * (i + 1));
    [fresh[i], fresh[j]] = [fresh[j], fresh[i]];
  }
  const block = [];
  for (let r = 0; r < ROWS; r++)
    for (let c = 0; c < COLS; c++) {
      const dd = Math.max(Math.abs(r - cr), Math.abs(c - cc));
      if (dd <= UNIQUE && !fixed.has(`${r},${c}`))
        block.push([r, c, Math.hypot(r - cr, c - cc) + R() * 0.5]);
    }
  block.sort((a, b) => a[2] - b[2]);
  for (const [r, c] of block) {
    if (!fresh.length) break;
    fixed.set(`${r},${c}`, fresh.pop());
  }
  // the rest: for each tile, the card whose nearest copy so far is furthest
  // away (the fewest used, of those), so the same card is seen as rarely as
  // can be close together
  const at = new Map(); // scene → its cells so far
  for (const [k, s] of fixed)
    at.set(s, [...(at.get(s) ?? []), k.split(",").map(Number)]);
  const gap = (s, r, c) =>
    Math.min(
      99,
      ...(at.get(s) ?? []).map(([r2, c2]) =>
        Math.max(Math.abs(r - r2), Math.abs(c - c2) * 0.8),
      ),
    );
  for (let r = 0; r < ROWS; r++) {
    grid.push([]);
    for (let c = 0; c < COLS; c++) {
      let s = fixed.get(`${r},${c}`);
      if (!s) {
        let score = -1;
        const start = Math.floor(R() * pool.length);
        for (let i = 0; i < pool.length; i++) {
          const p = pool[(start + i) % pool.length];
          // (with a little chance in it, so the copies don't fall into a
          // regular lattice across the wall)
          const v =
            Math.min(gap(p, r, c), 7) +
            R() * 2.5 -
            0.01 * (at.get(p)?.length ?? 0);
          if (v > score) {
            score = v;
            s = p;
          }
        }
        at.set(s, [...(at.get(s) ?? []), [r, c]]);
      }
      grid[r].push(s);
    }
  }
  // scenes shown more than once in the block (none, with cards enough)
  const inBlock = new Set();
  let repeats = 0;
  for (let r = 0; r < ROWS; r++)
    for (let c = 0; c < COLS; c++) {
      if (Math.max(Math.abs(r - cr), Math.abs(c - cc)) > UNIQUE) continue;
      if (inBlock.has(grid[r][c])) repeats++;
      inBlock.add(grid[r][c]);
    }
  // how close each scene comes to the middle (it's drawn at full size there)
  for (const s of scenes)
    s.near = Math.min(
      ...(at.get(s) ?? [[ROWS, COLS]]).map(([r, c]) =>
        Math.max(Math.abs(r - cr), Math.abs(c - cc)),
      ),
    );
  // per scene: its cells
  const geo = new THREE.PlaneGeometry(TW, TH);
  const shared = {
    uTime: { value: 0 },
    uSize: { value: new THREE.Vector2(TW, TH) },
    uDim: { value: 1 },
    uEdge: { value: 0 },
    uLit: { value: new Array(40).fill(0) },
    uAll: { value: -1 },
    uPx: { value: 0.001 },
    uMask: { value: 9 },
    uHalf: {
      value: new THREE.Vector2(
        (COLS * (TW + GAP)) / 2,
        (ROWS * (TH + GAP)) / 2,
      ),
    },
  };
  const group = new THREE.Group();
  const order = [];
  // the throat's cards, by scene: every scene a few times, shuffled
  const throat = new Map();
  const glows = []; // every card's place and subject, for the light
  {
    const pick = [];
    const eye = new THREE.Vector3(),
      at = new THREE.Vector3(),
      up = new THREE.Vector3(0, 1, 0),
      one = new THREE.Vector3(1, 1, 1);
    let ring = 0;
    for (let z = way.from; z < way.to; z += way.step, ring++) {
      for (let i = 0; i < way.round; i++) {
        if (!pick.length) pick.push(...scenes.slice().sort(() => R() - 0.5));
        const s = pick.pop();
        const a =
          ((i + (ring % 2) / 2 + (R() - 0.5) * 0.35) / way.round) * Math.PI * 2;
        const rad = way.radius * (0.94 + R() * 0.42);
        at.set(Math.cos(a) * rad, Math.sin(a) * rad * 0.94, z + R() * 1.2);
        // leaning in, to face the camera on its way out
        eye.set(at.x * 0.25, at.y * 0.25, at.z + rad * 1.1);
        const m = new THREE.Matrix4().lookAt(eye, at, up);
        const q = new THREE.Quaternion().setFromRotationMatrix(m);
        const list = throat.get(s) ?? [];
        list.push(new THREE.Matrix4().compose(at, q, one));
        throat.set(s, list);
      }
    }
  }
  for (const s of scenes) {
    const cells = [];
    for (let r = 0; r < ROWS; r++)
      for (let c = 0; c < COLS; c++)
        if (grid[r][c] === s) {
          const dist = Math.hypot(c - cc, (r - cr) * 1.25);
          // the first scene is there from the first frame (the layer fades
          // in over what was before, onto it, not through black)
          const born =
            s === centre && r === cr && c === cc
              ? -1
              : 0.1 + dist * 0.09 + R() * 0.25;
          // a card shows a little crop of itself, so the same one never
          // looks quite the same twice (never mirrored: many have words)
          const k = s.shot ? 1 : 0.86 + R() * 0.14;
          const flip = false;
          const ox = (1 - k) * R(),
            oy = (1 - k) * R();
          const win = flip ? [-k, k, ox + k, oy] : [k, k, ox, oy];
          cells.push({
            r,
            c,
            born,
            win,
            hue: 0,
          });
        }
    const ours = throat.get(s) ?? [];
    if (!cells.length && !ours.length) continue;
    const n = cells.length + ours.length;
    const born = new Float32Array(n),
      cat = new Float32Array(n).fill(s.cat),
      inThroat = new Float32Array(n),
      hue = new Float32Array(n),
      win = new Float32Array(n * 4);
    const m = new THREE.Matrix4();
    const mat = new THREE.ShaderMaterial({
      vertexShader: TILE_VS,
      fragmentShader: TILE_FS,
      uniforms: { ...shared, map: { value: null }, uReady: { value: 1e9 } },
    });
    const mesh = new THREE.InstancedMesh(geo, mat, n);
    cells.forEach((cl, i) => {
      m.makeTranslation((cl.c - cc) * (TW + GAP), -(cl.r - cr) * (TH + GAP), 0);
      mesh.setMatrixAt(i, m);
      glows.push({ m: m.clone(), cat: s.cat, throat: 0 });
      born[i] = cl.born;
      hue[i] = cl.hue;
      win.set(cl.win, i * 4);
    });
    ours.forEach((at, j) => {
      const i = cells.length + j;
      mesh.setMatrixAt(i, at);
      glows.push({ m: at, cat: s.cat, throat: 1 });
      inThroat[i] = 1;
      win.set([1, 1, 0, 0], i * 4);
    });
    mesh.geometry = geo.clone();
    mesh.geometry.setAttribute(
      "aThroat",
      new THREE.InstancedBufferAttribute(inThroat, 1),
    );
    mesh.geometry.setAttribute(
      "aBorn",
      new THREE.InstancedBufferAttribute(born, 1),
    );
    mesh.geometry.setAttribute(
      "aCat",
      new THREE.InstancedBufferAttribute(cat, 1),
    );
    mesh.geometry.setAttribute(
      "aHue",
      new THREE.InstancedBufferAttribute(hue, 1),
    );
    mesh.geometry.setAttribute(
      "aWin",
      new THREE.InstancedBufferAttribute(win, 4),
    );
    mesh.frustumCulled = false;
    mesh.visible = false;
    group.add(mesh);
    order.push({
      s,
      mesh,
      // (the throat's own come last: they're seen long after)
      first: cells.length ? Math.min(...cells.map((x) => x.born)) : 99,
      big: s === centre,
    });
  }
  order.sort((a, b) => a.first - b.first);
  // The light round the cards, over them all.
  const glow = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.ShaderMaterial({
      vertexShader: GLOW_VS,
      fragmentShader: GLOW_FS,
      uniforms: shared,
      transparent: true,
      depthWrite: false,
      // added to what's there, its alpha left alone (the wall is drawn
      // over the waves by its alpha)
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      blendSrcAlpha: THREE.ZeroFactor,
      blendDstAlpha: THREE.OneFactor,
    }),
    glows.length,
  );
  glows.forEach((g, i) => {
    glow.setMatrixAt(i, g.m);
  });
  for (const [name, of] of [
    ["aCat", (g) => g.cat],
    ["aThroat", (g) => g.throat],
  ])
    glow.geometry.setAttribute(
      name,
      new THREE.InstancedBufferAttribute(Float32Array.from(glows, of), 1),
    );
  glow.frustumCulled = false;
  glow.renderOrder = 1;
  glow.visible = false;
  group.add(glow);
  // Makes one scene's texture: a frame of the reel (kept as it is for the
  // centre, at tile size elsewhere), or a drawn scene, at tile size.
  // Makes one scene's texture, or, for a card drawn ahead (Finale.prepare),
  // starts its decode (off the main thread) and uploads it once it's ready
  // (`decoded`, taken a few a frame by the frame loop). Returns whether it
  // started a decode.
  const decoded = [];
  let decoding = 0;
  const make = (o, now = false) => {
    const { s } = o;
    let img;
    if (s.shot && o.big) img = s.shot.image;
    else {
      // full size where the camera comes close (the middle), smaller out
      // on the wall, where it's only ever seen small
      const k = s.shot || s.near <= F.close ? 1 : 0.55;
      const w = Math.round(texW * k),
        h = Math.round(texH * k);
      const blob = s.shot || now ? null : ahead.get(cardKey(s.key, w, h));
      if (blob) {
        ahead.delete(cardKey(s.key, w, h));
        decoding++;
        createImageBitmap(blob, { premultiplyAlpha: "none" })
          .then((bmp) => decoded.push([o, bmp]))
          .catch(() => {
            // undecodable: drawn here after all
            const c = document.createElement("canvas");
            c.width = w;
            c.height = h;
            drawArt(s.art, c);
            decoded.push([o, c]);
          })
          .finally(() => decoding--);
        return true;
      }
      img = document.createElement("canvas");
      img.width = w;
      img.height = h;
      if (s.shot)
        img
          .getContext("2d")
          .drawImage(s.shot.image, 0, 0, img.width, img.height);
      else drawArt(s.art, img);
    }
    upload(o, img);
    return false;
  };
  const upload = (o, img) => {
    const { s } = o;
    const tex = new THREE.Texture(img);
    tex.flipY = false;
    tex.colorSpace = THREE.NoColorSpace;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = F.renderer.capabilities.getMaxAnisotropy();
    tex.needsUpdate = true;
    o.mesh.material.uniforms.map.value = tex;
    F.renderer.initTexture(tex);
    // Our own copy isn't needed once it's on the GPU.
    if (img instanceof HTMLCanvasElement && !(s.shot && o.big)) {
      img.width = 1;
      img.height = 1;
    }
    if (img instanceof ImageBitmap) img.close();
    o.mesh.visible = true;
    o.mesh.material.uniforms.uReady.value = o.big ? -1 : F.t();
    o.tex = tex;
  };
  return {
    group,
    shared,
    glow,
    /** The next textures, within `ms`: decoded ones uploaded first, then
     * more started (no more than a few decodes at once). */
    step(ms) {
      const until = performance.now() + ms;
      while (decoded.length && performance.now() < until)
        upload(...decoded.shift());
      while (this.todo.length && decoding < 4 && performance.now() < until)
        make(this.todo.shift());
    },
    todo: order.slice(),
    all: order,
    make,
    count: ROWS * COLS,
    scenes: scenes.length,
    block: (2 * UNIQUE + 1) ** 2,
    repeats,
    TW,
    TH,
  };
}

function quad(fs, uniforms, blending) {
  const mat = new THREE.ShaderMaterial({
    vertexShader: QUAD_VS,
    fragmentShader: fs,
    uniforms,
    blending,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
  mesh.frustumCulled = false;
  return mesh;
}

// ─── The finale, live ───
let F = null; // the one playing (or landed)

const FACES = [
  '400 40px "Bebas Neue"',
  "400 40px Fraunces",
  "italic 400 40px Fraunces",
  '600 40px "Inter Variable"',
];

async function play({ lines, categories, mark, welcome }) {
  stop();
  // (the reel ends just before this: its last stills may still be decoding)
  const stills = Promise.resolve(window.Reel?.shotsReady?.()).catch(() => null);
  await Promise.all([
    Promise.race([stills, E.sleep(1500)]),
    ...FACES.map((f) => document.fonts.load(f).catch(() => null)),
  ]);
  const dpr = devicePixelRatio || 1;
  const W = room.clientWidth || innerWidth,
    H = room.clientHeight || innerHeight;
  const L = layer(mark);
  const renderer = new THREE.WebGLRenderer({
    canvas: L.canvas,
    antialias: false,
    powerPreference: "high-performance",
  });
  // No error check after each shader links: it waits for the link on the
  // main thread, which undoes compiling ahead (a frozen frame per shader).
  renderer.debug.checkShaderErrors = false;
  renderer.setPixelRatio(dpr);
  renderer.setSize(W, H, false);
  renderer.setClearColor(0x000000, 1);
  renderer.autoClear = false;
  const t0 = performance.now();
  // Its sounds, made ready while the wall comes in.
  window.Sfx?.prepare("finale");
  F = {
    L,
    renderer,
    W,
    H,
    dpr,
    aspect: W / H,
    tall: E.layout.phone,
    // how far from the middle cards are drawn full size (cells): fewer on a
    // phone, which has less memory and shows fewer of them close
    close: E.layout.phone ? 1 : 3,
    t0,
    t: () => (performance.now() - t0) / 1000,
    alive: true,
    phase: "wall",
    frames: {
      wall: [],
      categories: [],
      out: [],
      exit: [],
      vista: [],
      logo: [],
      back: [],
    },
    done: false,
  };
  const f = F;
  // the scenes are drawn at the size the first one is seen at, in device px
  f.texW = Math.min(1600, Math.round(FIRST * W * dpr));
  f.texH = Math.round(f.texW / f.aspect);
  const shots = readyShots();
  f.shots = shots.length;
  const wall = wallOf(f, shots, categories);
  f.wall = wall;
  const scene = new THREE.Scene();
  scene.add(wall.group);
  const camera = new THREE.PerspectiveCamera(FOV, f.aspect, 0.5, 300);
  const tan = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
  const dist = (across) => across / (2 * tan * f.aspect);
  const d0 = dist(1 / FIRST),
    d1 = dist(ACROSS * (1 + GAP));
  // the vignette, over everything
  const over = new THREE.Scene();
  const grade = quad(
    GRADE_FS,
    {
      uVig: { value: 0.6 },
      uFade: { value: 0 },
      uAspect: { value: new THREE.Vector2(f.aspect, 1) },
    },
    THREE.NormalBlending,
  );
  over.add(grade);
  const flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  // The wormhole (../break/wormhole.js), with the wall as its far side,
  // drawn into a texture the size of the screen once the names end.
  const U = Wormhole.uniforms(W, H);
  const hole = new THREE.Scene();
  const { farQuads } = Wormhole.build(U, hole);
  const rt = new THREE.WebGLRenderTarget(
    Math.round(W * dpr),
    Math.round(H * dpr),
    {
      minFilter: THREE.LinearMipmapLinearFilter,
      generateMipmaps: true,
    },
  );
  rt.texture.colorSpace = THREE.NoColorSpace;
  U.uCards.value = rt.texture;
  U.uCardsOn.value = 1;
  U.uWaves.value = 0;
  U.uM.value = 1;
  const D = H / 2 / Math.tan(THREE.MathUtils.degToRad(25));
  // the wall's height, and the distance it fills about a third of the
  // screen's at (a mosaic, with the waves round it)
  const wallH = ROWS * (wall.TH + GAP);
  const dFar = f.tall
    ? dist((COLS * (1 + GAP)) / (TALL.wall * TALL.rw * TALL.m))
    : wallH / (0.38 * 2 * tan);
  const mOut = f.tall ? TALL.m : M_OUT;

  // The first scene, before anything shows.
  // (at once, never waiting on a decode: it's there from the first frame)
  wall.make(wall.todo.shift(), true);
  const onResize = () => {
    const w = room.clientWidth || innerWidth,
      h = room.clientHeight || innerHeight;
    f.W = w;
    f.H = h;
    renderer.setSize(w, h, false);
    rt.setSize(Math.round(w * dpr), Math.round(h * dpr));
    U.uRes.value.set(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    grade.material.uniforms.uAspect.value.set(w / h, 1);
  };
  addEventListener("resize", onResize);
  // (one layout to its end)
  E.layout.keep("finale");
  f.cleanup = () => {
    removeEventListener("resize", onResize);
    E.layout.free("finale");
  };
  // Compiled now, while the wall is still coming in, so nothing stalls later.
  renderer.compile(hole, flat);
  // (the way out's first frame too: the light's shader, and the texture)
  wall.glow.visible = true;
  renderer.setRenderTarget(rt);
  renderer.render(scene, camera);
  renderer.setRenderTarget(null);
  renderer.render(hole, flat);
  wall.glow.visible = false;

  // ── The names ──
  const cats = categories.map(String);
  const fl = flashes(cats.length);
  // each name scaled to fit the width (long ones, "Religion and spirituality")
  const sizer = document.createElement("canvas").getContext("2d");
  const fcStyle = getComputedStyle(L.name);
  sizer.font = `${fcStyle.fontWeight} ${fcStyle.fontSize} ${fcStyle.fontFamily}`;
  const fit = cats.map((c) =>
    Math.min(
      1,
      (W * 0.84) / Math.max(1, sizer.measureText(c.toUpperCase()).width * 1.02),
    ),
  );
  let shown = -1;
  const names = (t) => {
    const ct = t - f.catsAt;
    let i = -1;
    for (let j = 0; j < fl.at.length; j++) if (fl.at[j] <= ct) i = j;
    const out = 1 - k(ct, fl.end - 0.3, fl.end);
    if (i !== shown && i >= 0) {
      shown = i;
      f.punch = 1;
      L.name.textContent = cats[i].toUpperCase();
    }
    const since = i >= 0 ? ct - fl.at[i] : 0;
    const last = i === cats.length - 1;
    // each arrives a little large and settles; the last keeps growing
    const s =
      (i >= 0 ? fit[i] : 1) *
      (1 + 0.07 * Math.exp(-since * 11)) *
      (last ? 1.12 + 0.05 * since : 1);
    L.said.style.setProperty("--said", (k(ct, 0, 0.2) * out).toFixed(3));
    L.name.style.opacity = (ct >= 0 ? out : 0).toFixed(3);
    L.name.style.transform = `translate(-50%, -50%) scale(${s.toFixed(4)})`;
    // the light: full on the subject's cards as it's named, then a little
    // stays, so the wall is brighter each time
    for (let j = 0; j < cats.length - 1; j++) {
      const t1 = ct - fl.at[j];
      const up = fl.at[j + 1] - fl.at[j];
      wall.shared.uLit.value[j] =
        t1 < 0
          ? 0
          : k(t1, 0, 0.09) * lerp(1, 0.2, k(t1, up * 0.9, up * 0.9 + 0.5));
    }
    // and for the last, every card, from the middle out
    const all = ct - fl.at[cats.length - 1];
    wall.shared.uAll.value = all < 0 ? -1 : 46 * (all / 1.15) ** 1.5;
  };

  // ── The blob, back for its last lines ──
  Pr.hue = null;
  Pr.become("blob");
  if (Pr.shown)
    Pr.path(
      [
        [0.58, 0.62, 1],
        [0.5, 0.74, 1],
      ],
      2.4,
      62,
    );
  else {
    Pr.at(1.08, 0.3, 58, 1);
    Pr.snap();
    Pr.show(true, { s: 1.2 });
    Pr.path(
      [
        [0.66, 0.5, 1],
        [0.5, 0.74, 1],
      ],
      2.6,
      62,
    );
  }
  f.look = room.dataset.look;
  room.dataset.look = "3";
  requestAnimationFrame(() => L.el.classList.add("on"));
  // once its black is all the way in, the room under it stops drawing
  setTimeout(() => room.classList.add("covered"), 1100);

  // ── The frame ──
  let last = performance.now();
  f.punch = 0;
  const frame = (now) => {
    if (!f.alive) return;
    const dt = Math.min(0.05, (now - last) / 1000);
    f.frames[f.phase]?.push(now - last);
    last = now;
    const t = (now - t0) / 1000;
    // a scene or two a frame, the ones about to come in first
    wall.step(6);
    const b = f.beats;
    if (b && !f.landed) f.phase = phaseAt(b, t);
    if (b) sounds(b, t);
    // the wall: drawn to the screen, then, towards the mouth, into
    // the wormhole's far side (until it's seen from outside, then still)
    const live = !b || t < b.vistaAt + 0.1;
    // (through the wormhole only once its waves show: till then it's the
    // same picture, drawn twice)
    const through = !!b && t >= b.exitAt - WAVES;
    if (live) {
      wall.shared.uTime.value = t;
      const u = clamp(t / 11.5);
      const p = 1 - (1 - u) ** 2.4;
      f.punch *= Math.exp(-dt * 9);
      const creep = 1 + 0.03 * Math.max(0, t - 11.5);
      let z = d0 * (d1 / d0) ** p * creep * (1 - 0.016 * f.punch);
      if (b) {
        // out: further and further, until the wall is a small mosaic
        f.zOut ??= z;
        z =
          f.zOut *
          (dFar / f.zOut) ** away(lin(t, b.goAt, b.vistaAt)) *
          (1 - 0.01 * f.punch);
      }
      // the size of a pixel, a unit away
      wall.shared.uPx.value = (2 * tan) / f.H;
      camera.position.set(0.22 * (1 - p), -0.05 * (1 - p), z);
      camera.lookAt(0.22 * (1 - p) * 0.4, 0, 0);
      wall.group.rotation.set(-0.2 * (1 - p), 0.13 * (1 - p), -0.035 * (1 - p));
      // a little down under the blob's lines, well down under the names,
      // and back up as the wall goes
      wall.shared.uDim.value = 1 - 0.3 * k(t, LINES_AT - 0.6, LINES_AT + 0.4);
      if (b)
        wall.shared.uDim.value = lerp(
          lerp(0.7, 0.42, k(t, b.goAt, b.goAt + 0.5)),
          0.95,
          k(t, b.outAt - 0.6, b.outAt + 0.8),
        );
      wall.glow.visible = !!b;
      wall.shared.uEdge.value = b ? k(t, b.exitAt - 0.5, b.exitAt + 0.5) : 0;
      if (b && f.tall)
        wall.shared.uHalf.value.y = lerp(
          wallH / 2,
          wall.shared.uHalf.value.x / TALL.band,
          k(t, b.exitAt - 2.4, b.exitAt + 0.6),
        );
      wall.shared.uMask.value = b
        ? lerp(1.5, 1.02, k(t, b.exitAt - 3.2, b.exitAt + 0.6))
        : 9;
      if (through) {
        renderer.setRenderTarget(rt);
        renderer.setClearColor(0x000000, 0);
        renderer.clear();
        renderer.render(scene, camera);
        renderer.setRenderTarget(null);
        renderer.setClearColor(0x000000, 1);
      }
    } else if (!f.wallGone) {
      // the wall is in the texture now: its own textures can go
      f.wallGone = true;
      for (const o of wall.all) o.tex?.dispose();
    }
    renderer.clear();
    if (through) hole_(b, t, now);
    else renderer.render(scene, camera);
    grade.material.uniforms.uVig.value = b
      ? 0.6 * (1 - k(t, b.exitAt, b.vistaAt))
      : 0.6;
    renderer.render(over, flat);
    if (b && t < b.vistaAt) names(t);
    if (b) logo(b, t);
    // landed, it keeps drawing as it fades off the room, so its picture
    // doesn't stop while it's still there (still() ends it)
    if (b && t >= b.landAt && !f.landed) land();
    requestAnimationFrame(frame);
  };

  // The wormhole, from inside (the wall in the waves) to out, and back in.
  const hole_ = (b, t, now) => {
    Wormhole.readStage(U, now);
    // its camera, in resting distances: inside, out, drifting back, in
    let zr = Z_IN,
      m = 1,
      press = 0;
    if (t >= b.exitAt && t < b.backAt) {
      const p = lin(t, b.exitAt, b.vistaAt);
      zr = lerp(Z_IN, 1, io(p)) + 0.3 * outCubic(lin(t, b.vistaAt, b.backAt));
      m = lerp(1, mOut, io(p));
      press = p < 1 ? Math.sin(Math.PI * Math.min(1, p / 0.85)) ** 2 : 0;
    } else if (t >= b.backAt) {
      const p = lin(t, b.backAt, b.landAt);
      f.zBack ??= zr0(b);
      zr = lerp(f.zBack, Z_IN, io(p));
      m = lerp(mOut, 1, io(p));
      press = p < 1 ? Math.sin(Math.PI * Math.min(1, p / 0.85)) ** 2 : 0;
    }
    // it builds before the way out, and lets go over the dive back in, so
    // the last frame is the room as it is (no vignette, no shake)
    press = Math.max(
      press,
      0.3 *
        k(t, b.exitAt - 1.4, b.exitAt) *
        (1 - k(t, b.backAt, b.landAt - 0.3)),
    );
    // a slow drift, so the far wormholes move against it (none inside: there
    // it would be magnified by how close the camera is)
    const drift = clamp(zr);
    const x = 14 * Math.sin(t * 0.21) * drift,
      y = 9 * Math.cos(t * 0.17) * drift;
    const z = zr * D;
    U.uRadius.value = ((f.tall ? TALL.rw * f.W : RW * f.H) * D) / z;
    U.uCenter.value.set((-x * D) / z + f.W / 2, (-y * D) / z + f.H / 2);
    U.uZoom.value = D / z;
    U.uM.value = m;
    U.uPress.value = press;
    const open = k(t, b.exitAt, b.exitAt + 1.0);
    U.uOpen.value = open;
    U.uSky.value = open;
    U.uWaves.value = k(t, b.exitAt - WAVES, b.exitAt);
    U.uSwirl.value = 0.07 * Math.max(0, t - b.exitAt);
    U.uAura.value =
      k(t, b.vistaAt - 0.8, b.vistaAt + 1.6) *
      (1 - k(t, b.backAt, b.backAt + 1.2));
    U.uInDim.value =
      1 -
      0.42 *
        k(t, b.logoAt - 0.4, b.logoAt + 1.0) *
        (1 - k(t, b.holdEnd, b.backAt + 0.6));
    // into the room's own waves as it goes back in
    U.uCardsOn.value = 1 - k(t, b.backAt + 0.2, b.backAt + BACK * 0.75);
    Wormhole.placeFar(farQuads, {
      cx: 0,
      cy: 0,
      x,
      y,
      z,
      D,
      W: f.W,
      H: f.H,
      spots: f.tall ? TALL.far : null,
    });
    renderer.render(hole, flat);
    const amp = 8 * press,
      tt = t * 31;
    L.canvas.style.transform =
      press > 0.001
        ? `translate(${((Math.sin(tt) * 0.6 + Math.sin(tt * 2.3) * 0.4) * amp).toFixed(2)}px, ${((Math.cos(tt * 1.7) * 0.6 + Math.sin(tt * 3.1) * 0.4) * amp).toFixed(2)}px) rotate(${(Math.sin(tt * 0.9) * 0.25 * press).toFixed(3)}deg) scale(${(1 + 0.03 * press).toFixed(4)})`
        : "";
  };
  f.hole = () => {
    const at = (x, y, r) => ({ x, y: f.H - y, r });
    const c = U.uCenter.value;
    return {
      ...at(c.x, c.y, U.uRadius.value),
      far: farQuads.map(({ material }) => {
        const { x, y, z } = material.uniforms.uFar.value;
        return at(x, y, z);
      }),
    };
  };
  // where the camera is as the dive back in starts
  const zr0 = (b) => 1 + 0.3 * outCubic(lin(b.backAt, b.vistaAt, b.backAt));

  // The sounds at their beats (sound/sfx.js): a ping as each letter's
  // outline starts, the chime into the flare, and the dive back in.
  const heard = new Set();
  const sounds = (b, t) => {
    const once = (key, when, fn) => {
      if (t >= when && !heard.has(key)) {
        heard.add(key);
        if (t < when + 0.5) fn();
      }
    };
    // (its whoosh comes 4.3 s in, as we go through the mouth)
    once("out", b.exitAt - 4.2, () => window.Sfx?.play("finale.out"));
    for (let i = 0; i < LETTERS.length; i++)
      once(`ping${i}`, b.logoAt + i * STAGGER, () =>
        window.Sfx?.play("ping", { i }),
      );
    // (the chime swells in for 0.9 s, so it starts before the flare)
    once("chime", b.logoEnd - 0.95, () => window.Sfx?.play("chime"));
    once("back", b.backAt, () => window.Sfx?.play("finale.back"));
  };
  // The wordmark: each letter's outline drawn in light, then filled; a hold;
  // then it goes.
  const logo = (b, t) => {
    if (t < b.logoAt - 0.1 || f.logoDone) return;
    const gone = k(t, b.holdEnd, b.holdEnd + FADE);
    const s = 1 + 0.012 * (t - b.logoAt) + 0.05 * gone;
    const tr = `translate(-50%, -50%) scale(${s.toFixed(4)})`;
    L.logo.style.opacity = (1 - gone).toFixed(3);
    L.logo.style.transform = tr;
    // the glow swells as the last letter fills, then settles
    const flare = Math.exp(-(((t - b.logoEnd) / 0.5) ** 2));
    L.glow.style.opacity = ((0.5 + 0.5 * flare) * (1 - gone)).toFixed(3);
    L.glow.style.transform = tr;
    L.letters.forEach((el, i) => {
      const lt = t - b.logoAt - i * STAGGER;
      const draw = outCubic(lin(lt, 0, TRACE));
      const fill = k(lt, TRACE * 0.7, TRACE * 0.7 + FILL);
      const lift = (1 - outCubic(lin(lt, 0, TRACE + FILL))) * 10;
      for (const p of [el, L.glows[i]]) {
        p.style.strokeDashoffset = (1 - draw).toFixed(4);
        p.style.strokeOpacity = (draw > 0 ? lerp(1, 0.3, fill) : 0).toFixed(3);
        p.style.fillOpacity = fill.toFixed(3);
        p.setAttribute("transform", `translate(0 ${lift.toFixed(2)})`);
      }
    });
    if (gone >= 1) {
      f.logoDone = true;
      L.logo.style.opacity = "0";
      L.glow.style.opacity = "0";
    }
  };

  // Back in: the room takes over under the canvas (the same waves, the
  // stars), and the canvas fades off it.
  const land = () => {
    f.landed = true;
    f.phase = "land";
    room.dataset.look = "0";
    room.classList.remove("covered");
    window.Sky?.show(0);
    L.canvas.style.transform = "";
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        L.el.classList.remove("on");
        setTimeout(still, SETTLE * 1000);
      }),
    );
  };
  // Still: the canvas goes (and its textures); nothing of the finale is left.
  const still = () => {
    f.alive = false;
    f.phase = "still";
    f.cleanup();
    for (const o of wall.all) o.tex?.dispose();
    rt.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
    L.el.remove();
    window.Sfx?.drop("finale");
    f.done = true;
    f.resolve?.();
  };
  requestAnimationFrame(frame);

  // ── The script ──
  const until = (s) =>
    new Promise((ok) => {
      const check = () =>
        !f.alive || f.t() >= s
          ? ok()
          : setTimeout(check, Math.min(50, (s - f.t()) * 1000));
      check();
    });
  const finished = new Promise((ok) => (f.resolve = ok));
  await until(LINES_AT);
  for (const line of lines) {
    if (!f.alive) return;
    await E.caption(line);
  }
  // (its last line is gone before the first name: they'd be read together)
  await until(Math.max(CATS_AT - 0.5, f.t() + 0.1));
  Words.speak("");
  document.getElementById("caption").replaceChildren();
  await until(f.t() + 0.45);
  if (!f.alive) return;
  f.catsAt = f.t();
  f.catsEnd = f.catsAt + fl.end;
  f.beats = beats(f.catsAt, f.catsEnd);
  // the far side's waves in the stage's own calm orange, as the room will be
  Mood.set({ tone: "calm", energy: 0.3, hue: null, ease: 3 });
  // the blob goes as the last name does; it comes back in the room
  await until(f.catsEnd - 0.7);
  if (!f.alive) return;
  Pr.show(false, { s: 0.6 });
  await finished;
  // the blob gathers in the room and says its last lines
  await welcomeBack(welcome);
}

// The phase at time t, from the first name.
function phaseAt(b, t) {
  if (t < b.outAt) return "categories";
  if (t < b.exitAt) return "out";
  if (t < b.vistaAt) return "exit";
  if (t < b.logoAt) return "vista";
  if (t < b.backAt) return "logo";
  return "back";
}

// The blob, back in the room: it gathers in the middle and says its lines.
async function welcomeBack(welcome) {
  Pr.hue = null;
  Pr.become("blob");
  E.ops["presence.gather"]({ x: 0.5, y: 0.47, size: 120, s: 2.2 });
  // Replayed, its lines are behind it: the talk after it takes the stage,
  // with no wait while each is read.
  if (E.replaying()) return;
  await E.sleep(1600);
  for (const line of welcome) {
    const { plain, strong } = lit(nav(line));
    Words.strong = strong;
    try {
      await E.caption(plain);
    } finally {
      Words.strong = null;
    }
  }
}

// Where Agency's buttons are, in a line: on a phone the sidebar is a menu
// and a click is a tap. The scene is narrower than the window beside a
// sidebar, so only a phone's width says "menu".
function nav(text) {
  const phone = room.clientWidth < 600;
  return text
    .replaceAll("{click}", phone ? "tap" : "click")
    .replaceAll("{sidebar}", phone ? "the menu" : "the sidebar");
}

// A line with its **word** lit (as the arrival's): the line without the
// stars, and a pattern for the word as the blob's words split it.
function lit(text) {
  const m = text.match(/\*\*(.+?)\*\*/);
  const plain = text.replace(/\*\*(.+?)\*\*/g, "$1");
  if (!m) return { plain, strong: null };
  const esc = m[1].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return { plain, strong: new RegExp(`^${esc}[.,!?]?$`) };
}

// The end, as it rests: the room, the blob, its lines. Also the replay.
function landed(welcome) {
  stop();
  room.dataset.look = "0";
  room.classList.remove("covered");
  window.Sky?.show(0);
  Mood.set({ tone: "calm", energy: 0.3, hue: null, ease: 0 });
  F = { phase: "still", done: true, alive: false, frames: {} };
  return welcomeBack(welcome);
}

function stop() {
  if (!F) return;
  F.alive = false;
  F.cleanup?.();
  try {
    F.renderer?.dispose();
  } catch {}
  F.L?.el.remove();
  F = null;
}

// Cut short by a reload, the title drop (about 45 s) plays again, until it
// would have ended: sent with the way out of the beatmaker (about 9 s) and
// the reel (about 47 s) before it, which play again with it.
E.replayAgain.finale = 110;

E.ops.finale = async ({
  lines = [],
  categories = [],
  mark = "Agency",
  welcome = [],
} = {}) => {
  const said = [welcome].flat().map(String);
  if (E.replaying()) return landed(said);
  await play({
    lines: lines.map(String),
    categories: categories.map(String),
    mark: String(mark),
    welcome: said,
  });
};

// For tests and for looking in a browser: where it is, and its frame times
// (ms between frames, by phase).
window.Finale = {
  /** Draws the wall's cards ahead, in idle time (from the page's start). */
  prepare,
  get phase() {
    return F?.phase ?? "idle";
  },
  get t() {
    return F?.t?.() ?? 0;
  },
  get done() {
    return !!F?.done;
  },
  get times() {
    if (!F?.t0) return null;
    const { catsAt, catsEnd, beats: b } = F;
    return { catsAt, catsEnd, ...(b ?? {}) };
  },
  get frames() {
    return F?.frames ?? {};
  },
  /** The wormhole from outside: its middle and radius, and the far ones'
   * (CSS px, y down). */
  get hole() {
    return F?.hole?.() ?? null;
  },
  get wall() {
    return F?.wall
      ? {
          tiles: F.wall.count,
          scenes: F.wall.scenes,
          block: F.wall.block,
          repeats: F.wall.repeats,
          shots: F.shots,
          texW: F.texW,
          texH: F.texH,
        }
      : null;
  },
};
