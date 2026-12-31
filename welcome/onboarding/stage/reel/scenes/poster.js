// Scene 6 · "designs with you," — a Swiss poster, risograph-printed in red
// and black on off-white paper. The word lies about the sheet in thin,
// crooked letters; the blob knocks each one into the grid, where it lands
// heavy, squashing on impact and settling with an overshoot; then, asked
// "Bolder?", the whole word grows bolder on the beat: "✓ Bolder".
//
// The letters are Roboto Flex, a variable face with weight and width axes.
// Each letter is drawn once from the face at a grid of weights and widths
// (4 × 3) into signed distance fields, and drawn by blending the four
// nearest, so its weight and width move continuously, as sharp at any size.
// Each frame the letters (moving, motion-blurred along their velocity) are
// drawn into a mask; the poster is one shader over it: paper, the red ink
// with the letters knocked out of it, the black ink over it (a circle, the
// rules) — each ink grainy and a little out of register with the other, as
// a risograph prints. The small type is real text, set over it.
//
// World units are CSS px: the camera sees the room at z = 0, y up.
import * as THREE from "three";
import {
  clamp,
  ease,
  esc,
  idle,
  k,
  lerp,
  rng,
  Spring,
  span,
  tall,
} from "../kit.js";

const CW = 640,
  CH = 512; // a field's cell
const FS = 340; // the face's size in it
const BASE = 0.8; // the baseline, down the cell
const SPREAD = 26; // px of distance either side of the edge
const WEIGHTS = [100, 400, 700, 1000];
const WIDTHS = [
  ["condensed", 75],
  ["normal", 100],
  ["expanded", 125],
];

// ─── Signed distance fields (Felzenszwalb & Huttenlocher) ───
function edt1d(f, n, d, v, z) {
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
    edt1d(f, h, d, v, z);
    for (let y = 0; y < h; y++) grid[y * w + x] = d[y];
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) f[x] = grid[y * w + x];
    edt1d(f, w, d, v, z);
    for (let x = 0; x < w; x++) grid[y * w + x] = d[x];
  }
}
/** One letter at one weight and width: its field (bytes) and advance. */
function field(ch, wt, [kw]) {
  const cv = document.createElement("canvas");
  cv.width = CW;
  cv.height = CH;
  const g = cv.getContext("2d", { willReadFrequently: true });
  g.fillStyle = "#fff";
  g.textAlign = "center";
  g.textBaseline = "alphabetic";
  g.font = `${kw} ${wt} ${FS}px "Roboto Flex"`;
  try {
    g.fontStretch = kw === "normal" ? "normal" : kw;
  } catch {}
  const adv = g.measureText(ch).width;
  g.fillText(ch, CW / 2, CH * BASE);
  const a = g.getImageData(0, 0, CW, CH).data;
  const N = CW * CH;
  const out = new Float64Array(N),
    inn = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const on = a[i * 4 + 3] > 127;
    out[i] = on ? 0 : 1e20;
    inn[i] = on ? 1e20 : 0;
  }
  edt(out, CW, CH);
  edt(inn, CW, CH);
  const bytes = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    const sd = Math.sqrt(inn[i]) - Math.sqrt(out[i]); // + inside
    bytes[i] = Math.round(clamp(0.5 + sd / (2 * SPREAD)) * 255);
  }
  return { bytes, adv };
}

// ─── Shaders ───
const LETTER_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = vec2(uv.x, 1.0 - uv.y);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const LETTER_FRAG = /* glsl */ `
precision highp sampler2DArray;
uniform sampler2DArray tField;
uniform float uLayer0, uWt, uWd;
uniform vec2 uBlur; // motion, in uv, over the frame
varying vec2 vUv;
float sdf(vec2 uv) {
  // weight: 4 samples; width: 3; blend the four nearest
  float w = clamp(uWt, 0.0, 2.999), d = clamp(uWd, 0.0, 1.999);
  float w0 = floor(w), d0 = floor(d);
  float fw = w - w0, fd = d - d0;
  float L = uLayer0 + w0 * 3.0 + d0;
  float a = texture(tField, vec3(uv, L)).r;
  float b = texture(tField, vec3(uv, L + 3.0)).r;
  float c = texture(tField, vec3(uv, L + 1.0)).r;
  float e = texture(tField, vec3(uv, L + 4.0)).r;
  return mix(mix(a, b, fw), mix(c, e, fw), fd);
}
void main() {
  float cov = 0.0;
  // (one sample when it isn't moving, five along its motion when it is)
  int n = length(uBlur) > 0.0015 ? 5 : 1;
  for (int i = 0; i < 5; i++) {
    if (i >= n) break;
    vec2 uv = vUv + (n > 1 ? uBlur * (float(i) / 4.0 - 0.5) : vec2(0.0));
    float v = sdf(uv);
    float aa = max(fwidth(v) * 0.75, 1e-4);
    cov += smoothstep(0.5 - aa, 0.5 + aa, v);
  }
  gl_FragColor = vec4(cov / float(n), 0.0, 0.0, 1.0);
}`;
const POSTER_VERT = /* glsl */ `
void main() { gl_Position = vec4(position.xy, 0.9999, 1.0); }`;
const POSTER_FRAG = /* glsl */ `
uniform sampler2D tMask;
uniform vec2 uRes; // device px
uniform float uDpr, uTime;
uniform vec3 uCircle; // x, y, r (device px, y up)
uniform vec4 uRules; // y of two rules, and their length (device px), and a grid alpha
float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), u.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), u.x), u.y);
}
// an ink's density where it's laid: uneven (the drum), grainy (the stencil),
// with a few voids
float ink(float cov, vec2 p, float seed) {
  float drum = 0.93 + 0.07 * vnoise(p / (140.0 * uDpr) + seed) - 0.04 * vnoise(p / (9.0 * uDpr) + seed);
  float grain = 0.9 + 0.1 * hash12(floor(p / max(1.0, uDpr * 0.75)) + seed * 17.0);
  float voids = step(0.9992, hash12(floor(p / (2.0 * uDpr)) + seed * 3.0));
  return clamp(cov * drum * grain * (1.0 - voids * 0.8), 0.0, 1.0);
}
void main() {
  vec2 p = gl_FragCoord.xy;
  vec2 uv = p / uRes;
  // the paper
  float fib = vnoise(p / (3.0 * uDpr)) * 0.5 + vnoise(p / (40.0 * uDpr)) * 0.5;
  vec3 col = vec3(0.92, 0.89, 0.83) * (0.97 + 0.04 * fib);
  // red: everywhere but the letters (knocked out), printed a little off
  vec2 offR = vec2(1.6, -1.1) * uDpr;
  float lettersR = texture2D(tMask, (p + offR) / uRes).r;
  float red = ink(1.0 - lettersR, p, 1.0);
  col *= mix(vec3(1.0), vec3(0.74, 0.03, 0.022), red);
  // black: the circle, the rules; over the red, it prints near black, over
  // the paper (where it crosses a letter) blacker
  vec2 pb = p - vec2(-0.8, 0.9) * uDpr;
  float dc = length(pb - uCircle.xy) - uCircle.z;
  float circle = 1.0 - smoothstep(-0.8 * uDpr, 0.8 * uDpr, dc);
  float rules = 0.0;
  for (int i = 0; i < 2; i++) {
    float y = i == 0 ? uRules.x : uRules.y;
    rules = max(rules, (1.0 - smoothstep(0.0, 1.2 * uDpr, abs(pb.y - y) - 1.0 * uDpr)) * step(uRes.x * 0.06, pb.x) * step(pb.x, uRes.x * 0.06 + uRules.z));
  }
  float black = ink(max(circle, rules), p, 7.0);
  col *= mix(vec3(1.0), vec3(0.035, 0.032, 0.04), black);
  gl_FragColor = vec4(col, 1.0);
}`;

export function posterScene() {
  const S = {
    id: "poster",
    cat: "Design",
    hue: 4,
    beats: 4,
    blob: "mesh",
    still: 2.95,
    scene: null,
    camera: null,
  };
  let tex = null,
    letters = [],
    word = "",
    made = "",
    maskRT = null,
    lScene = null,
    posterU = null,
    labels = [],
    ask = null,
    adv = null;
  let from = null;

  /** What else it holds than its own scene (engine.js, release). */
  S.also = () => {
    maskRT?.dispose();
    maskRT = null;
    made = "";
    const held = lScene ? [lScene] : [];
    // the letters' fields too: about 15 MB of them, beside the GPU's copy
    if (tex) tex.source.data = null;
    tex = lScene = null;
    letters = [];
    return held;
  };

  /** The fields for the word's letters (in the idle time, a field a slice). */
  async function build(R, text) {
    word = String(text.word ?? "")
      .toUpperCase()
      .slice(0, 8);
    const chars = [...new Set(word)];
    const layers = chars.length * WEIGHTS.length * WIDTHS.length;
    const data = new Uint8Array(CW * CH * Math.max(1, layers));
    adv = {};
    await document.fonts.load('1000 340px "Roboto Flex"').catch(() => null);
    for (const [ci, ch] of chars.entries()) {
      adv[ch] = [];
      for (const [wi, wt] of WEIGHTS.entries())
        for (const [di, wd] of WIDTHS.entries()) {
          await idle();
          const f = field(ch, wt, wd);
          data.set(
            f.bytes,
            ((ci * WEIGHTS.length + wi) * WIDTHS.length + di) * CW * CH,
          );
          adv[ch][wi * 3 + di] = f.adv;
        }
    }
    tex?.dispose();
    tex = new THREE.DataArrayTexture(data, CW, CH, Math.max(1, layers));
    tex.format = THREE.RedFormat;
    tex.type = THREE.UnsignedByteType;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    tex.flipY = false;
    tex.needsUpdate = true;
    // the letters' quads
    lScene.clear();
    letters = [...word].map((ch, i) => {
      const u = {
        tField: { value: tex },
        uLayer0: { value: chars.indexOf(ch) * WEIGHTS.length * WIDTHS.length },
        uWt: { value: 0 },
        uWd: { value: 1 },
        uBlur: { value: new THREE.Vector2() },
      };
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(1, 1),
        new THREE.ShaderMaterial({
          uniforms: u,
          vertexShader: LETTER_VERT,
          fragmentShader: LETTER_FRAG,
          transparent: true,
          depthTest: false,
          depthWrite: false,
          blending: THREE.CustomBlending,
          blendEquation: THREE.MaxEquation,
          blendSrc: THREE.OneFactor,
          blendDst: THREE.OneFactor,
        }),
      );
      m.frustumCulled = false;
      lScene.add(m);
      return {
        ch,
        i,
        m,
        u,
        x: new Spring(0, 130, 10),
        y: new Spring(0, 130, 10),
        a: new Spring(0, 150, 9),
        wt: new Spring(0, 160, 9),
        wd: new Spring(1, 260, 9),
        sc: new Spring(1, 300, 12),
        hit: -1,
        px: 0,
        py: 0,
      };
    });
    R.renderer.initTexture(tex);
    R.renderer.compile(lScene, S.camera);
  }

  /** A letter's advance (px at the shown size) at a weight and width (as
   * field coordinates: 0..3, 0..2). */
  // Until the letter's fields are all built (they're built a slice at a
  // time, and the poster can come on first when the page was busy), an
  // estimate: a missing advance would make the layout, and the blob's path
  // over it, NaN.
  const advAt = (ch, w, d, size) => {
    const a = adv?.[ch];
    if (!a) return size * 0.6;
    const w0 = Math.min(2, Math.floor(w)),
      d0 = Math.min(1, Math.floor(d));
    const fw = clamp(w - w0),
      fd = clamp(d - d0);
    const corners = [
      a[w0 * 3 + d0],
      a[(w0 + 1) * 3 + d0],
      a[w0 * 3 + d0 + 1],
      a[(w0 + 1) * 3 + d0 + 1],
    ];
    if (!corners.every(Number.isFinite)) return size * 0.6;
    const [a00, a10, a01, a11] = corners;
    const v = lerp(lerp(a00, a10, fw), lerp(a01, a11, fw), fd);
    return (v / FS) * size;
  };

  S.load = async (R) => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(30, R.W / R.H, 1, 20000);
    S.scene = scene;
    S.camera = camera;
    lScene = new THREE.Scene();
    posterU = {
      tMask: { value: null },
      uRes: { value: new THREE.Vector2(1, 1) },
      uDpr: { value: R.dpr },
      uTime: { value: 0 },
      uCircle: { value: new THREE.Vector3() },
      uRules: { value: new THREE.Vector4() },
    };
    const sheet = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({
        uniforms: posterU,
        vertexShader: POSTER_VERT,
        fragmentShader: POSTER_FRAG,
        depthWrite: false,
        depthTest: false,
      }),
    );
    sheet.frustumCulled = false;
    sheet.renderOrder = -10;
    scene.add(sheet);
    S.resize(R.W, R.H, R);
    await idle();
  };

  S.prime = async (R, text) => {
    const key = JSON.stringify(text?.word ?? "");
    if (key === made || !lScene) return;
    made = key;
    await build(R, text ?? {});
  };

  S.resize = (w, h, R) => {
    if (!S.camera) return;
    const c = S.camera;
    c.aspect = w / h;
    c.position.set(
      w / 2,
      -h / 2,
      h / 2 / Math.tan(THREE.MathUtils.degToRad(c.fov / 2)),
    );
    c.lookAt(w / 2, -h / 2, 0);
    c.updateProjectionMatrix();
    c.updateMatrixWorld();
    const W = Math.round(w * R.dpr),
      H = Math.round(h * R.dpr);
    if (!maskRT)
      maskRT = new THREE.WebGLRenderTarget(W, H, { depthBuffer: false });
    else maskRT.setSize(W, H);
    posterU.tMask.value = maskRT.texture;
    posterU.uRes.value.set(W, H);
    posterU.uDpr.value = R.dpr;
  };

  // The layout (CSS px, y down): where each letter lands, bold, and where
  // it lies before.
  let lay = null;
  function layout(R) {
    const W = R.W,
      H = R.H;
    const m = Math.round(W * 0.06);
    // the size that sets the word, at its boldest, across the measure
    const target = W - m * 2;
    let total = 0;
    for (const ch of word) total += advAt(ch, 3, 1.45, 1);
    const track = 0.004;
    const size = Math.min(
      H * 0.62,
      target / Math.max(0.1, total + track * (word.length - 1)),
    );
    const base = H * 0.93;
    const r = rng(8);
    let x = m;
    const slots = [...word].map((ch) => {
      const w = advAt(ch, 3, 1.45, size);
      const s = { cx: x + w / 2, by: base };
      x += w + track * size;
      return s;
    });
    const spill = (target - (x - track * size - m)) / 2;
    for (const s of slots) s.cx += spill;
    const lie = slots.map((s, i) => ({
      x: s.cx + (r() - 0.5) * W * 0.1 + (i - 1.5) * -W * 0.03,
      y: s.by - H * (0.18 + r() * 0.24),
      a: (r() - 0.5) * 0.7 + (i % 2 ? 0.25 : -0.2),
    }));
    lay = {
      size,
      slots,
      lie,
      m,
      W,
      H,
      head: H * 0.075, // the small type's top
      rules: [H * 0.02, 14, 50], // over it, between its rows, and under it
      circle: { x: W * 0.735, y: H * 0.36, r: H * 0.29 },
      blob: { x: W * 0.735, y: H * 0.36 }, // where it asks
      ask: { x: W * 0.735 - H * 0.29 - 30, y: H * 0.17 },
    };
    if (tall()) tallLayout();
  }
  /** On a phone: a tall poster, its word on two rows across the measure. */
  function tallLayout() {
    const { W, H, m } = lay;
    const half = Math.ceil(word.length / 2);
    const rows = [word.slice(0, half), word.slice(half)].filter(Boolean);
    const wide = (s, z) =>
      [...s].reduce((a, ch) => a + advAt(ch, 3, 1.45, z), 0);
    const size = Math.min(
      H * 0.32,
      ...rows.map((s) => (W - m * 2) / Math.max(0.1, wide(s, 1))),
    );
    const slots = rows.flatMap((s, i) => {
      let x = (W - wide(s, size)) / 2;
      const by = H * 0.945 - (rows.length - 1 - i) * size * 0.76;
      return [...s].map((ch) => {
        const w = advAt(ch, 3, 1.45, size);
        x += w;
        return { cx: x - w / 2, by };
      });
    });
    const r = rng(8);
    const lie = slots.map((s, i) => ({
      x: s.cx + (r() - 0.5) * W * 0.12,
      y: s.by - H * (0.02 + r() * 0.1),
      a: (r() - 0.5) * 0.7 + (i % 2 ? 0.25 : -0.2),
    }));
    // under the blob's words
    Object.assign(lay, { size, slots, lie, head: 146, rules: [14, 10, 36] });
  }
  /** On a phone, what's under the small type goes by how tall that came out. */
  function underType(foot) {
    const { W, H } = lay;
    const r = W * 0.29;
    lay.circle = { x: W * 0.68, y: Math.max(H * 0.47, foot + r * 0.85), r };
    lay.blob = { x: lay.circle.x, y: lay.circle.y - r * 0.35 };
    lay.ask = { x: W * 0.25, y: foot + 40 };
  }

  const HITS = [0.8, 1.2, 1.6, 2.0];
  const BOLD = 2.4;

  S.enter = (R, seg) => {
    if (!tex || made !== JSON.stringify(seg.text?.word ?? "")) {
      // not ready: build it now (it's slower, but only if priming failed)
      made = "";
    }
    layout(R);
    S.scene.add(R.blob.group);
    const B = R.blob;
    from = R.blobAtScreen(S.camera, S.camera.position.z).clone();
    B.sun = 0;
    B.ink = 0;
    B.drop = 0;
    B.ringOn = 0;
    B.glow = 0;
    B.form = "blob";
    B.key(new THREE.Vector3(-0.4, 0.6, 0.7), new THREE.Color(0.4, 0.3, 0.2));
    for (const [i, L] of letters.entries()) {
      const p = lay.lie[i];
      L.x.x = p.x;
      L.y.x = p.y;
      L.x.v = L.y.v = 0;
      L.a.x = p.a;
      L.a.v = 0;
      L.wt.x = 0;
      L.wt.v = 0;
      L.wd.x = 1;
      L.wd.v = 0;
      L.sc.x = 1;
      L.sc.v = 0;
      L.hit = -1;
      L.px = p.x;
      L.py = p.y;
    }
    const x = seg.text ?? {};
    const W = R.W,
      H = R.H,
      m = lay.m;
    // the small type, set on the grid
    labels = [
      R.label(
        `<b>${esc(x.title)}</b><br>${esc(x.info)}`,
        { x: 0, y: 0 },
        null,
        { cls: "poster-type", show: () => 1 },
      ),
      R.label(esc(x.issue), { x: 0, y: 0 }, null, {
        cls: "poster-type issue",
        show: () => 1,
      }),
      R.label(esc(x.foot), { x: 0, y: 0 }, null, {
        cls: "poster-type foot",
        show: () => 1,
      }),
    ];
    // (labels sit by their centres; place them by their corners)
    const place = (l, x0, y0, right = false) => {
      l.it.at = {
        x: right ? x0 - l.it.w / 2 : x0 + l.it.w / 2,
        y: y0 + l.it.h / 2,
      };
    };
    const [over, between, under] = lay.rules;
    const top = lay.head;
    const foot = top + labels[0].it.h + under; // the lower rule
    place(labels[0], m, top);
    place(labels[1], W - m, top, true);
    place(labels[2], m, top + labels[0].it.h + between);
    if (tall()) underType(foot);
    posterU.uCircle.value.set(0, 0, 0);
    posterU.uRules.value.set(
      (H - (top - over)) * R.dpr,
      (H - foot) * R.dpr,
      0,
      0,
    );
    ask = null;
    window.Mood?.set({ energy: 0.75, hue: 4, ease: 0.6 });
    const { circle } = lay;
    R.say(seg.words, {
      lead: seg.lead,
      side: "right",
      y: H * 0.3,
      // (on a phone, in the circle, and gone before the blob comes there)
      hold: tall() ? 2050 : 3000,
      phone: {
        x: circle.x,
        y: circle.y - circle.r * 0.84,
        w: circle.r * 1.75,
      },
    });
  };

  const bp = new THREE.Vector3();
  S.update = (t, dt, R, seg) => {
    if (!lay) return;
    const B = R.blob;
    const { W, H, size, slots, lie, circle } = lay;
    const dpr = R.dpr;
    // the black circle comes up behind, the rules draw across
    const cr = circle.r * ease.pop(span(t, 0.15, 0.7));
    posterU.uCircle.value.set(circle.x * dpr, (H - circle.y) * dpr, cr * dpr);
    posterU.uRules.value.z =
      (W - lay.m * 2) * ease.out(span(t, 0.2, 0.9)) * dpr;
    posterU.uTime.value = t;

    // the blob: over to the first letter, then hop to hop, knocking each
    const hitAt = (i) => {
      const L = letters[i];
      return { x: L ? L.px : lie[i].x, y: (L ? L.py : lie[i].y) - size * 0.62 };
    };
    let bx, by;
    const r = R.radiusFor(
      lerp(R.blobScreen.r || 30, 34, k(t, 0, 0.6)),
      S.camera,
      new THREE.Vector3(0, 0, 0),
    );
    if (t < HITS[0]) {
      const u = ease.inOut(span(t, 0.1, HITS[0]));
      const h = hitAt(0);
      bx = lerp(from.x, h.x - size * 0.32, u);
      by = lerp(-from.y, h.y, u) - Math.sin(Math.PI * u) * H * 0.12;
    } else if (t < HITS[HITS.length - 1] || word.length <= HITS.length) {
      let i = HITS.findIndex(
        (x, j) => t >= x && (j === HITS.length - 1 || t < HITS[j + 1]),
      );
      i = Math.min(i, word.length - 1);
      const a = hitAt(i);
      if (i + 1 < word.length && i + 1 < HITS.length && t < BOLD) {
        const b = hitAt(i + 1);
        const u = ease.inOut(span(t, HITS[i] + 0.05, HITS[i + 1]));
        bx = lerp(a.x, b.x - size * 0.32, u);
        by = lerp(a.y, b.y, u) - Math.sin(Math.PI * u) * H * 0.14;
      } else {
        // up from the last, in front of the circle, where it asks
        const u = ease.inOut(
          span(t, HITS[Math.min(word.length, HITS.length) - 1] + 0.05, BOLD),
        );
        bx = lerp(a.x, lay.blob.x, u);
        by = lerp(a.y, lay.blob.y, u) - Math.sin(Math.PI * u) * H * 0.1;
      }
    }
    // only while it's on: through the next cut, the blob is the next scene's
    if (R.cur === seg) {
      B.group.position.set(bx, -by, r * 1.2);
      B.radius = r;
      B.hue = Math.round(lerp(36, 46, k(t, 0, 0.5)));
      B.sun = 0;
      B.glow = t >= BOLD ? 0.7 * Math.exp(-(t - BOLD) * 5) : 0;
      B.form = t >= BOLD && t < BOLD + 0.4 ? "star" : "blob";
    }

    // "Bolder?"
    if (!ask && t >= 0.45)
      ask = R.tag(esc(seg.text?.ask), {
        at: { ...lay.ask },
        hue: 4,
        cls: "poster-ask",
      });

    // the letters: knocked into place, landing heavy, then bolder on the beat
    for (const [i, L] of letters.entries()) {
      const hitT = HITS[i] ?? HITS.at(-1);
      if (L.hit < 0 && t >= hitT) {
        L.hit = t;
        // the knock: a shove toward its slot, a spin, squashed wide
        L.x.kick((slots[i].cx - L.px) * 4.5);
        L.y.kick((slots[i].by - L.py) * 2.0 - 260);
        L.a.kick(-L.a.x * 9 - 4);
        L.wd.kick(-6);
        B.squash(0.45, new THREE.Vector3(1, -0.4, 0));
        R.aberrate(0.0012);
      }
      const hit = L.hit >= 0;
      const tx = hit ? slots[i].cx : lie[i].x + Math.sin(t * 1.3 + i) * 6;
      const ty = hit ? slots[i].by : lie[i].y + Math.cos(t * 1.1 + i * 2) * 5;
      const ta = hit ? 0 : lie[i].a + Math.sin(t * 0.9 + i) * 0.03;
      const bold = t >= BOLD;
      L.x.step(dt, tx);
      L.y.step(dt, ty);
      L.a.step(dt, ta);
      L.wt.step(dt, bold ? 3 : hit ? 1.85 : 0);
      L.wd.step(dt, bold ? 1.45 : 1);
      if (bold && !L.bolded) {
        L.bolded = true;
        L.sc.kick(2.2);
        L.wt.kick(4);
      }
      L.sc.step(dt, 1);
      const vx = (L.x.x - L.px) / Math.max(dt, 1e-3),
        vy = (L.y.x - L.py) / Math.max(dt, 1e-3);
      L.px = L.x.x;
      L.py = L.y.x;
      // the quad: the cell, at the shown size, about its baseline centre
      const s = (size / FS) * L.sc.x;
      const qw = CW * s,
        qh = CH * s;
      L.m.scale.set(qw, qh, 1);
      L.m.rotation.z = -L.a.x;
      // its baseline centre is at (cx, by): the quad's centre is above it
      const off = (BASE - 0.5) * qh;
      L.m.position.set(
        L.x.x + Math.sin(L.a.x) * off,
        -(L.y.x - Math.cos(L.a.x) * off),
        0,
      );
      L.u.uWt.value = clamp(L.wt.x, 0, 3);
      L.u.uWd.value = clamp(L.wd.x, 0, 2);
      L.u.uBlur.value
        .set((vx * (1 / 60)) / qw, (vy * (1 / 60)) / qh)
        .rotateAround(new THREE.Vector2(), -L.a.x);
    }
    if (ask && t >= BOLD && !ask.done) {
      ask.done = true;
      ask.set(`✓&nbsp; ${esc(seg.text?.done)}`);
    }
    // the letters into the mask, then the poster prints over it
    const rd = R.renderer;
    const prev = rd.getRenderTarget();
    rd.setRenderTarget(maskRT);
    rd.setClearColor(0x000000, 0);
    rd.clear();
    rd.render(lScene, S.camera);
    rd.setRenderTarget(prev);
    void bp;
    void seg;
  };

  S.exit = () => {
    for (const l of labels) l.off();
    labels = [];
    ask?.off();
    ask = null;
  };
  return S;
}
