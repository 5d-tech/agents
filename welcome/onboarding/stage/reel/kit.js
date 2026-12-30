// Small helpers the reel's engine and scenes share: timing on the beat grid,
// easing, springs, seeded randomness, curves, and going between a scene's
// world and the screen.
import * as THREE from "three";

/** The reel's beat: cuts and landings fall on this grid (seconds). */
export const BEAT = 0.8;

/** Whether the reel is laid out for a phone: each scene has its own places
 * for a tall screen beside its wide ones. The same from the reel's start to
 * its end (reel.js keeps the layout). */
export const tall = () => window.E.layout.phone;
/** A field of view (degrees, up the screen) for a tall scene, laid out on a
 * 393 × 745 screen: wider on a narrower one, so its sides stay in. */
export const tallFov = (deg, aspect) => {
  const half = Math.tan((deg * Math.PI) / 360);
  return (Math.atan(half * Math.max(1, 393 / 745 / aspect)) * 360) / Math.PI;
};

export const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
export const lerp = (a, b, x) => a + (b - a) * x;
/** Progress of t from a to b, 0 before a and 1 after b, linear. */
export const span = (t, a, b) => clamp((t - a) / (b - a));
/** The same, smoothed (smoothstep). */
export const k = (t, a, b) => {
  const x = span(t, a, b);
  return x * x * (3 - 2 * x);
};
export const ease = {
  out: (x) => 1 - (1 - clamp(x)) ** 3,
  in: (x) => clamp(x) ** 3,
  inOut: (x) => {
    x = clamp(x);
    return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
  },
  /** Out, with a little overshoot. */
  pop: (x) => {
    x = clamp(x);
    const c = 1.7;
    return 1 + (c + 1) * (x - 1) ** 3 + c * (x - 1) ** 2;
  },
  /** Out, quint: quick, then a long settle. */
  out5: (x) => 1 - (1 - clamp(x)) ** 5,
};

/** A damped spring on one number. */
export class Spring {
  constructor(x = 0, stiff = 180, damp = 14) {
    this.x = x;
    this.v = 0;
    this.stiff = stiff;
    this.damp = damp;
  }
  step(dt, to) {
    // Sub-stepped, so a long frame can't make it blow up.
    const n = Math.max(1, Math.ceil(dt / (1 / 120)));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      this.v += ((to - this.x) * this.stiff - this.v * this.damp) * h;
      this.x += this.v * h;
    }
    return this.x;
  }
  kick(v) {
    this.v += v;
  }
}

/** A seeded random source, so a scene looks the same each time. */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A point on a quadratic arc from a to b that rises h above the higher of
 * the two (THREE.Vector3s), at u (0..1). */
export function hop(a, b, h, u, out = new THREE.Vector3()) {
  out.lerpVectors(a, b, u);
  out.y += 4 * h * u * (1 - u);
  return out;
}

/** Linear sRGB from a CSS-style hsl (degrees, 0..100, 0..100). */
export function hsl(h, s, l, out = new THREE.Color()) {
  return out.setHSL(
    (((h % 360) + 360) % 360) / 360,
    s / 100,
    l / 100,
    THREE.SRGBColorSpace,
  );
}

const v = new THREE.Vector3();
/** Where a world point is on screen, in CSS px of the room (and its depth
 * in front of the camera; negative behind it). */
export function toScreen(p, camera, W, H, out = { x: 0, y: 0, z: 0 }) {
  v.copy(p).applyMatrix4(camera.matrixWorldInverse);
  out.z = -v.z;
  v.applyMatrix4(camera.projectionMatrix);
  out.x = (v.x * 0.5 + 0.5) * W;
  out.y = (-v.y * 0.5 + 0.5) * H;
  return out;
}

/** World units per CSS px at a distance in front of a perspective camera. */
export const unitsPerPx = (camera, dist, H) =>
  (2 * dist * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) / H;

/** The world point at screen (x, y) (CSS px), `dist` in front of the camera. */
export function fromScreen(
  x,
  y,
  camera,
  W,
  H,
  dist,
  out = new THREE.Vector3(),
) {
  out.set((x / W) * 2 - 1, -(y / H) * 2 + 1, 0.5).unproject(camera);
  const o = camera.getWorldPosition(new THREE.Vector3());
  out.sub(o).normalize();
  // along the ray, so that the depth in front of the camera is dist
  const fwd = camera.getWorldDirection(new THREE.Vector3());
  return out.multiplyScalar(dist / Math.max(1e-6, out.dot(fwd))).add(o);
}

/** The world point at screen (x, y) on the plane y = h (null if the ray
 * misses it). */
export function onPlane(x, y, camera, W, H, h = 0, out = new THREE.Vector3()) {
  const ray = new THREE.Ray();
  ray.origin.setFromMatrixPosition(camera.matrixWorld);
  ray.direction
    .set((x / W) * 2 - 1, -(y / H) * 2 + 1, 0.5)
    .unproject(camera)
    .sub(ray.origin)
    .normalize();
  return ray.intersectPlane(
    new THREE.Plane(new THREE.Vector3(0, 1, 0), -h),
    out,
  );
}

/** Catmull-Rom through points (Vector3s) at u (0..1). */
export function curve(pts, u, out = new THREE.Vector3()) {
  const n = pts.length - 1;
  const f = clamp(u) * n;
  const i = Math.min(n - 1, Math.floor(f));
  const t = f - i;
  const p = (j) => pts[Math.max(0, Math.min(n, j))];
  const a = p(i - 1),
    b = p(i),
    c = p(i + 1),
    d = p(i + 2);
  const q = (A, B, C, D) =>
    0.5 *
    (2 * B +
      (-A + C) * t +
      (2 * A - 5 * B + 4 * C - D) * t * t +
      (-A + 3 * B - 3 * C + D) * t * t * t);
  return out.set(
    q(a.x, b.x, c.x, d.x),
    q(a.y, b.y, c.y, d.y),
    q(a.z, b.z, c.z, d.z),
  );
}

// ─── The flurry's blob ───
/** Where the blob is in every flash of the flurry: one spot on screen
 * (fractions): the 3D flashes' views are framed on it, and the blob
 * moves about it (FLURRY_PATHS). */
export const FLURRY_SPOT = { x: 0.61, y: 0.52 };
/** The blob's choreography in each flash of the flurry: where it goes and
 * when, as [u (0..1 of the flash), x, y (fractions of the screen), how]. It
 * holds still at each place, then darts to the next (a quick start, a soft
 * landing with a little overshoot) so it arrives at u; "glide" eases over
 * the whole gap instead. Each flash starts where the one before ended, so it
 * keeps going through the cuts; all of it stays in the middle band where
 * its words read. */
export const FLURRY_MOVES = [
  // cooks.: a look into the fridge, a drop to the pan as the sauce goes in,
  // up with the steam
  [
    [0, 0.66, 0.42],
    [0.2, 0.6, 0.4],
    [0.62, 0.62, 0.54],
    [0.8, 0.6, 0.43],
    [0.96, 0.57, 0.47],
  ],
  // teaches.: to the wrong step, along the fix, down to the graph
  [
    [0, 0.57, 0.47],
    [0.12, 0.47, 0.38],
    [0.42, 0.53, 0.42],
    [0.62, 0.45, 0.56],
    [0.84, 0.51, 0.52],
    [0.97, 0.54, 0.5],
  ],
  // paints.: back for the stroke, one long sweep with the brush, a flourish
  [
    [0, 0.54, 0.5],
    [0.14, 0.46, 0.47],
    [0.66, 0.71, 0.42, "glide"],
    [0.8, 0.66, 0.49],
    [0.97, 0.68, 0.47],
  ],
  // composes.: hopping note to note with the playhead
  [
    [0, 0.68, 0.47],
    [0.1, 0.47, 0.56],
    [0.2, 0.51, 0.5],
    [0.3, 0.55, 0.56],
    [0.4, 0.59, 0.5],
    [0.5, 0.63, 0.56],
    [0.6, 0.66, 0.5],
    [0.82, 0.62, 0.56],
    [0.97, 0.64, 0.55],
  ],
  // argues.: a lunge with each objection, and back
  [
    [0, 0.64, 0.55],
    [0.18, 0.58, 0.49],
    [0.26, 0.63, 0.53],
    [0.33, 0.57, 0.48],
    [0.41, 0.63, 0.53],
    [0.48, 0.56, 0.47],
    [0.58, 0.62, 0.52],
    [0.97, 0.58, 0.48, "glide"],
  ],
  // dreams.: the calm one, a slow rise with the lanterns
  [
    [0, 0.58, 0.48],
    [0.45, 0.62, 0.43, "glide"],
    [0.97, 0.6, 0.34, "glide"],
  ],
];
/** Where the blob is beside its word, on a phone, in a flash whose picture is
 * full of writing: how far across the screen. */
const FLURRY_HEAD = 0.28;
/** Such a flash's say(): the word beside the blob at the top, gone as the
 * blob leaves it for the picture. */
export const headline = (R) =>
  tall() ? { hold: 1300, phone: { x: R.W * FLURRY_HEAD + 122, y: 46 } } : null;
/** The same on a phone, laid out for each flash's tall picture: off its
 * writing, with room over it for its words. */
const TALL_MOVES = [
  // cooks.: beside the open fridge, then over the pan
  [
    [0, 0.7, 0.3],
    [0.2, 0.64, 0.32],
    [0.62, 0.72, 0.52],
    [0.8, 0.76, 0.47],
    [0.96, 0.74, 0.45],
  ],
  // teaches.: at the top, beside its word; then down the board's right side,
  // past the mistake and the fix
  [
    [0, 0.6, 0.3],
    [0.14, FLURRY_HEAD, 0.115],
    [0.6, 0.79, 0.565],
    [0.97, 0.76, 0.56],
  ],
  // paints.: back for the stroke, the long sweep, a flourish
  [
    [0, 0.6, 0.5],
    [0.14, 0.3, 0.57],
    [0.66, 0.74, 0.5, "glide"],
    [0.8, 0.7, 0.55],
    [0.97, 0.72, 0.53],
  ],
  // composes.: at the top, beside its word; then down to the hum
  [
    [0, 0.6, 0.3],
    [0.14, FLURRY_HEAD, 0.115],
    [0.6, 0.8, 0.89],
    [0.97, 0.79, 0.88],
  ],
  // argues.: the same lunges, down the middle
  [
    [0, 0.56, 0.6],
    [0.18, 0.5, 0.55],
    [0.26, 0.56, 0.59],
    [0.33, 0.49, 0.54],
    [0.41, 0.56, 0.59],
    [0.48, 0.48, 0.53],
    [0.58, 0.55, 0.58],
    [0.97, 0.5, 0.54, "glide"],
  ],
  // dreams.: the slow rise
  [
    [0, 0.56, 0.44],
    [0.45, 0.6, 0.38, "glide"],
    [0.97, 0.58, 0.3, "glide"],
  ],
];
/** A flash's choreography in the layout it's playing in. */
export const flurryMoves = (flash) =>
  (tall() ? TALL_MOVES : FLURRY_MOVES)[flash];
const DART = 0.4; // s

const outBack = (x) => {
  const c = 1.4;
  return 1 + (c + 1) * (x - 1) ** 3 + c * (x - 1) ** 2;
};

/** Where the blob is in flash `flash`, `t` s into it (of `dur`): a point
 * on screen (fractions), which move it's on (`move`, rising by one as each
 * dart begins) and that move's direction (`dx`, `dy`), for its squash. */
export function flurryAt(flash, t, dur, out = { x: 0, y: 0 }) {
  const ks = flurryMoves(flash) ?? flurryMoves(0);
  let i = 0;
  while (i < ks.length - 1 && ks[i + 1][0] * dur <= t) i++;
  const a = ks[i],
    b = ks[i + 1];
  out.move = i;
  out.dx = 0;
  out.dy = 0;
  out.x = a[1];
  out.y = a[2];
  if (!b) return out;
  const tb = b[0] * dur;
  const glide = b[3] === "glide";
  const t0 = glide ? a[0] * dur : Math.max(a[0] * dur, tb - DART);
  if (t < t0) return out;
  const x = clamp((t - t0) / (tb - t0));
  const k = glide ? x * x * (3 - 2 * x) : outBack(x);
  out.x = a[1] + (b[1] - a[1]) * k;
  out.y = a[2] + (b[2] - a[2]) * k;
  out.move = i + 1;
  out.dx = b[1] - a[1];
  out.dy = b[2] - a[2];
  return out;
}

const _p = new THREE.Vector3(),
  _ax = new THREE.Vector3();
/** A world point moved across the screen by (dx, dy) CSS px, at its own
 * depth from the camera. */
export function nudge(p, dx, dy, camera, H, out = new THREE.Vector3()) {
  _p.copy(p).applyMatrix4(camera.matrixWorldInverse);
  const u = unitsPerPx(camera, Math.max(1e-6, -_p.z), H);
  const e = camera.matrixWorld.elements;
  out.copy(p);
  out.addScaledVector(_ax.set(e[0], e[1], e[2]), dx * u);
  out.addScaledVector(_ax.set(e[4], e[5], e[6]), -dy * u);
  return out;
}

/** Waits for the browser to be idle (or a frame), for work done in slices
 * while something else plays; not during the chat's ripple (chat.js), which
 * it would make stutter. */
export const idle = async () => {
  await window.Chat?.calm;
  await new Promise((r) =>
    window.requestIdleCallback
      ? requestIdleCallback(() => r(), { timeout: 120 })
      : setTimeout(r, 16),
  );
};

/** A canvas for drawing textures at a pixel size. */
export function canvas2d(w, h) {
  const cv = document.createElement("canvas");
  cv.width = w;
  cv.height = h;
  return [cv, cv.getContext("2d")];
}

/** Text made safe for innerHTML. */
export const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c],
  );
