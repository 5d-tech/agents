// The flurry's third flash, "paints.": an agent that paints with you, and
// carries your own start further. The canvas fills the frame. On it is
// what you brought: a beginner's underpainting, three flat blocks of colour
// (an orange sky, a dark headland, a band of blue sea) and a note in paint,
// "make it glow". The agent's brush passes across and, stroke by stroke,
// the blocks become an oil painting of the same layout: gold and coral
// glazes in the sky, a low sun where your orange was, light breaking on the
// water, the headland's edge caught by it. Thick paint lit from the side,
// the canvas weave in its thin places. Where the brush didn't reach (the
// edges), your blocks still show, so it's plainly your picture, painted.
//
// The agent's layer is its palette: a wooden strip at the foot with your
// three colours, then the ones it mixed from them, dabbed on as it paints.
// No panel and no type beyond the picture's name.
//
// All one shader over the frame (two layers of strokes on a jittered grid,
// each stroke coloured from where it lies), plus a texture of the note.

import * as THREE from "three";
import { canvas2d, clamp, ease, esc, idle, k, span, tall } from "../kit.js";
import { flatStage, HEAD } from "./flat.js";

// when the brush starts and ends its pass; when the sun comes up in it
// the choreography's length (s): it's stretched to the flash's
const LEN = 1.6;
const SWEEP = [0.26, 1.18];
const GLOW = [0.95, 1.45];
// your colours, and what it mixed from them (CSS)
const YOURS = ["#e8873a", "#3a2a22", "#2d5d9a"];
const MIXED = ["#ffd98a", "#f07a5c", "#4b3d6e", "#1f5f7a"];

// The picture: the blocks you brought, and the painting it makes of them
// (baked once into two textures, without and with the sun up; a stroke
// takes its colour from them).
const PICTURE = /* glsl */ `
const float HZ = 0.4;
const vec2 SUN = vec2(0.5, 0.45);

float cliff(float x) { return 0.7 - 1.12 * x + 0.035 * (vnoise(vec2(x * 11.0, 1.0)) - 0.5); }

// yours: three flat blocks, their edges loose
vec3 blocks(vec2 uv, float wob) {
  vec3 col = uv.y > HZ + wob * 0.025 ? vec3(0.91, 0.53, 0.23) : vec3(0.18, 0.36, 0.6);
  if (uv.y < cliff(uv.x) + wob * 0.04) col = vec3(0.23, 0.16, 0.13);
  return col;
}

// the painting it makes of them
vec3 painting(vec2 uv) {
  float ds = length((uv - SUN) * vec2(1.7, 1.0));
  float up = uv.y - HZ;
  vec3 sky = mix(vec3(1.0, 0.8, 0.44), vec3(0.95, 0.47, 0.37), smoothstep(0.04, 0.3, up));
  sky = mix(sky, vec3(0.3, 0.26, 0.47), smoothstep(0.28, 0.6, up));
  // clouds: long bands, lit gold from underneath near the sun
  float band = vnoise(vec2(uv.x * 2.4, uv.y * 15.0)) * vnoise(vec2(uv.x * 5.0 + 3.0, uv.y * 7.0));
  float cl = smoothstep(0.2, 0.42, band) * smoothstep(0.05, 0.16, up);
  sky = mix(sky, mix(vec3(0.5, 0.28, 0.4), vec3(1.0, 0.7, 0.42), smoothstep(0.42, 0.08, ds)), cl * 0.75);
  sky += vec3(1.0, 0.7, 0.36) * exp(-ds * 6.0) * (0.35 + 0.5 * uGlow);
  sky = mix(sky, vec3(1.0, 0.97, 0.86), smoothstep(0.05, 0.04, ds));
  vec3 sea = mix(vec3(0.06, 0.18, 0.31), vec3(0.22, 0.4, 0.52), smoothstep(0.0, HZ, uv.y));
  // the sun's road on the water, broken into glints
  float road = smoothstep(0.1 + (HZ - uv.y) * 0.3, 0.0, abs(uv.x - SUN.x));
  float glint = smoothstep(0.5, 0.8, vnoise(vec2(uv.x * 46.0, uv.y * 170.0) + vec2(0.0, uTime * 0.6)));
  sea = mix(sea, vec3(1.0, 0.83, 0.52), road * (0.3 + 0.7 * glint) * (0.6 + 0.4 * uGlow));
  vec3 c = up > 0.0 ? sky : sea;
  // the headland: dark, cool in its shadow, its edge caught by the sun
  float e = cliff(uv.x) - uv.y;
  if (e > 0.0) {
    vec3 rock = mix(vec3(0.2, 0.12, 0.14), vec3(0.09, 0.07, 0.1), smoothstep(0.0, 0.3, e));
    rock = mix(rock, vec3(0.16, 0.2, 0.14), smoothstep(0.55, 0.75, vnoise(uv * vec2(9.0, 4.0))) * smoothstep(0.08, 0.0, e));
    rock += vec3(1.0, 0.55, 0.28) * smoothstep(0.022, 0.0, e) * smoothstep(0.05, 0.32, uv.x) * (0.5 + 0.4 * uGlow);
    c = rock;
  }
  return c;
}

`;

const BAKE = /* glsl */ `${HEAD}
uniform vec2 uSize;
uniform float uGlow;
${PICTURE}
void main() { gl_FragColor = vec4(painting(gl_FragCoord.xy / uSize), 1.0); }`;

// The strokes, laid out once at the frame's size (they don't move): for
// each pixel, which stroke of each layer is on top (where its colour comes
// from), how much of it, its tint, its height, and when the brush reaches it.
// Three textures: uMode 1 and 2, one a layer (centre, coverage, tint); 3,
// both layers' reach and height.
const LAYOUT = /* glsl */ `${HEAD}
uniform float uMode;
${PICTURE.replace(/vec3 painting[\s\S]*$/, "")}
// the way a stroke goes: along the sky's bands, flat on the sea, down the
// cliff's slope
float flow(vec2 uv) {
  if (uv.y < cliff(uv.x)) return -0.85;
  return uv.y > HZ ? 0.06 + 0.6 * (vnoise(uv * 2.0 + 3.0) - 0.5) : 0.0;
}

// One layer of strokes on a jittered grid (cell px): the one on top here,
// as (its local coords, its shape, its rank); its centre in uv.
vec4 strokes(vec2 q, float cell, float len, float wid, float seed, float a0, out vec2 centre) {
  vec2 gi = floor(q / cell);
  float best = -1.0;
  vec4 res = vec4(0.0);
  centre = q / uRes;
  for (int y = -1; y <= 1; y++)
    for (int x = -1; x <= 1; x++) {
      vec2 c = gi + vec2(float(x), float(y));
      vec2 h = vec2(hash12(c + seed), hash12(c + seed + 17.0));
      vec2 pc = (c + h) * cell;
      float a = a0 + (h.x - 0.5) * 0.3;
      vec2 d = q - pc;
      vec2 l = vec2(cos(a) * d.x + sin(a) * d.y, -sin(a) * d.x + cos(a) * d.y);
      float L = len * (0.7 + 0.6 * h.y);
      float along = l.x / L;
      float w = wid * (1.0 - along * along * 0.6);
      float shape = smoothstep(1.0, 0.8, abs(along)) * smoothstep(w, w * 0.55, abs(l.y));
      float z = hash12(c + seed + 5.0);
      if (shape > 0.02 && z > best) {
        best = z;
        res = vec4(l, shape, z);
        centre = pc / uRes;
      }
    }
  return res;
}

// when the brush reaches a point (0..1 of its pass); never, at the edges
float reach(vec2 c) {
  float m = min(min(c.x, 1.0 - c.x), min(c.y, 1.0 - c.y)) + (vnoise(c * 13.0) - 0.5) * 0.04;
  if (m < 0.03) return 9.0;
  return c.x * 0.86 + (1.0 - c.y) * 0.08 + (vnoise(c * 7.0) - 0.5) * 0.12;
}

void main() {
  vec2 q = gl_FragCoord.xy / uDpr;
  vec2 uv = q / uRes;
  float a0 = flow(uv);
  vec2 c1, c2;
  vec4 s1 = strokes(q, 30.0, 58.0, 12.0, 1.0, a0, c1);
  vec4 s2 = strokes(q, 19.0, 36.0, 7.0, 7.0, a0, c2);
  float b1 = vnoise(vec2(s1.x * 0.035, s1.y * 0.7) + s1.w * 40.0);
  float b2 = vnoise(vec2(s2.x * 0.05, s2.y * 0.9) + s2.w * 23.0);
  float keep = hash12(floor(c2 * 97.0)) > 0.3 ? 0.92 : 0.0;
  if (uMode < 1.5)
    gl_FragColor = vec4(c1, s1.z, (0.92 + 0.14 * s1.w) * (0.92 + 0.12 * b1) / 1.2);
  else if (uMode < 2.5)
    gl_FragColor = vec4(c2, s2.z * keep, (0.94 + 0.12 * s2.w) * (0.9 + 0.14 * b2) / 1.2);
  else
    gl_FragColor = vec4(min(reach(c1), 1.19) / 1.2, min(reach(c2) + 0.03, 1.19) / 1.2, 0.6 + 0.4 * b1, (0.7 + 0.5 * b2) / 1.2);
}`;

const FRAG = /* glsl */ `${HEAD}
uniform float uSweep, uGlow, uPush;
uniform sampler2D tNote, tP0, tP1, tL1, tL2, tL3;
${PICTURE.replace(/vec3 painting[\s\S]*$/, "")}
vec3 painting(vec2 c) { return mix(texture2D(tP0, c).rgb, texture2D(tP1, c).rgb, uGlow); }

void main() {
  vec2 q = gl_FragCoord.xy / uDpr;
  // a slow push in
  q = (q - uRes * 0.5) * (1.0 - uPush * 0.04) + uRes * 0.5;
  vec2 uv = q / uRes;
  float wob = vnoise(uv * vec2(4.0, 9.0)) - 0.5;
  // yours: flat blocks laid with a broad, dry brush; the canvas shows in its
  // streaks
  float streak = vnoise(vec2(q.x * 0.006, q.y * 0.14));
  vec3 col = blocks(uv, wob) * (0.9 + 0.16 * streak);
  float h = 0.2 * streak;
  vec3 canvas = vec3(0.86, 0.81, 0.7) * (0.92 + 0.08 * sin(q.x * 1.5) * sin(q.y * 1.5));
  float dry = smoothstep(0.24, 0.12, vnoise(vec2(q.x * 0.005, q.y * 0.24))) * 0.8;
  col = mix(col, canvas, dry * 0.85);
  h *= 1.0 - dry;
  // your note, in paint
  vec4 note = texture2D(tNote, gl_FragCoord.xy / (uRes * uDpr));
  float bristle = 0.75 + 0.25 * vnoise(vec2(q.x * 0.05, q.y * 0.9));
  col = mix(col, vec3(0.98, 0.95, 0.86) * bristle, note.a);
  h = max(h, note.a * 0.6 * bristle);
  // the agent's strokes: broad, then finer on top, each coloured from where
  // it lies, laid as the brush passes
  vec4 l1 = texture2D(tL1, uv), l2 = texture2D(tL2, uv), l3 = texture2D(tL3, uv);
  float wet = 0.0;
  float r1 = uSweep - l3.r * 1.2;
  if (l1.b > 0.0 && r1 > 0.0) {
    col = mix(col, painting(l1.rg) * l1.a * 1.2, l1.b);
    h = mix(h, l3.b, l1.b);
    wet = max(wet, l1.b * smoothstep(0.12, 0.0, r1));
  }
  float r2 = uSweep - l3.g * 1.2;
  if (l2.b > 0.0 && r2 > 0.0) {
    col = mix(col, painting(l2.rg) * l2.a * 1.2, l2.b);
    h = max(h, l2.b * l3.a * 1.2);
    wet = max(wet, l2.b * smoothstep(0.12, 0.0, r2));
  }
  // impasto, lit from the upper left; fresh paint shines
  vec2 grad = vec2(dFdx(h), dFdy(h));
  float lit = clamp(1.0 + dot(grad, vec2(-1.0, 1.0)) * 1.8, 0.8, 1.25);
  col *= lit;
  col += vec3(1.0, 0.95, 0.85) * wet * 0.25 * clamp(dot(grad, vec2(-1.0, 1.0)) * 6.0, 0.0, 1.0);
  // the canvas weave in the thin places
  col *= 0.97 + 0.03 * sin(q.x * 1.4) * sin(q.y * 1.4) * (1.0 - h);
  col *= 0.76 + 0.3 * exp(-dot((uv - 0.5) * vec2(1.3, 1.0), (uv - 0.5) * vec2(1.3, 1.0)) * 2.4);
  gl_FragColor = vec4(col, 1.0);
}`;

/** Your note, painted on the sky, as a texture over the frame. */
function noteTexture(R, text) {
  const W = Math.round(R.W * R.dpr),
    H = Math.round(R.H * R.dpr);
  const [cv, g] = canvas2d(W, H);
  g.scale(R.dpr, R.dpr);
  if (tall()) tallNote(R, g, text);
  else wideNote(R, g, text);
  const t = new THREE.CanvasTexture(cv);
  t.minFilter = THREE.LinearFilter;
  t.generateMipmaps = false;
  return t;
}
function wideNote(R, g, text) {
  g.translate(R.W * 0.08, R.H * 0.2);
  g.rotate(-0.07);
  g.font = `italic 800 ${Math.round(R.H * 0.075)}px "Fraunces", Georgia, serif`;
  g.fillStyle = "#fff";
  g.fillText(text, 0, 0);
  // and an arrow, painted, toward the orange
  g.lineCap = "round";
  g.lineWidth = R.H * 0.009;
  g.strokeStyle = "#fff";
  const w = g.measureText(text).width;
  g.beginPath();
  g.moveTo(w + 18, -R.H * 0.02);
  g.quadraticCurveTo(w + 90, -R.H * 0.03, w + 120, R.H * 0.08);
  g.moveTo(w + 120, R.H * 0.08);
  g.lineTo(w + 100, R.H * 0.065);
  g.moveTo(w + 120, R.H * 0.08);
  g.lineTo(w + 124, R.H * 0.055);
  g.stroke();
}
/** On a phone, on two lines, under the blob's words. */
function tallNote(R, g, text) {
  const u = R.W / 393;
  const words = text.split(" ");
  const size = 64 * u;
  g.translate(35 * u, Math.max(R.H * 0.25, 134 + 46 * u));
  g.rotate(-0.07);
  g.font = `italic 800 ${Math.round(size)}px "Fraunces", Georgia, serif`;
  g.fillStyle = "#fff";
  const last = words.slice(2).join(" ");
  g.fillText(words.slice(0, 2).join(" "), 0, 0);
  g.fillText(last, 14 * u, size);
  // and the arrow, from the second line
  g.lineCap = "round";
  g.lineWidth = 6 * u;
  g.strokeStyle = "#fff";
  const x = g.measureText(last).width + 34 * u,
    y = size * 0.75;
  g.beginPath();
  g.moveTo(x, y);
  g.quadraticCurveTo(x + 62 * u, y - 6 * u, x + 74 * u, y + 62 * u);
  g.moveTo(x + 74 * u, y + 62 * u);
  g.lineTo(x + 56 * u, y + 48 * u);
  g.moveTo(x + 74 * u, y + 62 * u);
  g.lineTo(x + 84 * u, y + 42 * u);
  g.stroke();
}

export function paintScene({ id, cat, beats, hue, face, flash }) {
  const S = {
    id,
    cat,
    hue,
    beats,
    flash,
    blob: "mesh",
    // its result, in the choreography's seconds, at the flash's length
    still: (1.28 * beats * 0.8) / LEN, // (a beat is 0.8 s)
    scene: null,
    camera: null,
  };
  let st = null,
    pal = null,
    labels = [];

  S.load = async (R) => {
    st = flatStage(R, FRAG, {
      uSweep: { value: 0 },
      uGlow: { value: 0 },
      uPush: { value: 0 },
      tNote: { value: null },
      tP0: { value: null },
      tP1: { value: null },
      tL1: { value: null },
      tL2: { value: null },
      tL3: { value: null },
    });
    // the painting, baked once: without the sun up, and with it
    for (const [i, glow] of [0, 1].entries()) {
      const rt = new THREE.WebGLRenderTarget(1280, 800);
      const bake = flatStage(R, BAKE, {
        uSize: { value: new THREE.Vector2(1280, 800) },
        uGlow: { value: glow },
      });
      R.renderer.setRenderTarget(rt);
      R.renderer.render(bake.scene, bake.camera);
      R.renderer.setRenderTarget(null);
      bake.scene.children[0].geometry.dispose();
      bake.scene.children[0].material.dispose();
      st.U[i ? "tP1" : "tP0"].value = rt.texture;
    }
    layout(R);
    S.scene = st.scene;
    S.camera = st.camera;
    await idle();
  };

  // the note, drawn at the frame's size and put on the GPU ahead of the cut
  S.prime = async (R, text) => {
    await document.fonts.load('italic 800 40px "Fraunces"').catch(() => null);
    st.U.tNote.value?.dispose();
    st.U.tNote.value = noteTexture(R, String(text?.note ?? ""));
    R.renderer.initTexture(st.U.tNote.value);
  };

  /** Lays the strokes out at the frame's size, into three textures. */
  let laid = "";
  const rts = {};
  function layout(R) {
    const w = Math.round(R.W * R.dpr),
      h = Math.round(R.H * R.dpr);
    if (laid === `${w}x${h}`) return;
    laid = `${w}x${h}`;
    const lay = flatStage(R, LAYOUT, { uMode: { value: 1 } });
    for (const [i, name] of ["tL1", "tL2", "tL3"].entries()) {
      rts[name]?.dispose();
      const rt = new THREE.WebGLRenderTarget(w, h, { depthBuffer: false });
      rts[name] = rt;
      lay.U.uMode.value = i + 1;
      R.renderer.setRenderTarget(rt);
      R.renderer.render(lay.scene, lay.camera);
      st.U[name].value = rt.texture;
    }
    R.renderer.setRenderTarget(null);
    lay.scene.children[0].geometry.dispose();
    lay.scene.children[0].material.dispose();
  }

  S.resize = (w, h, R) => {
    st?.resize(w, h, R);
    if (st) layout(R);
  };

  S.enter = (R, seg) => {
    const x = seg.text ?? {};
    if (!st.U.tNote.value) S.prime(R, x);
    // the agent's layer: its palette, on a strip of wood
    const dab = (c, j, cls = "") =>
      `<i class="${cls}" style="--c:${c};--r:${[-8, 6, -3, 9, -6, 4, -2][j % 7]}deg"></i>`;
    pal = R.label(
      `<div class="pal"><div class="dabs"><div class="g">${YOURS.map((c, j) => dab(c, j)).join("")}<span>${esc(x.yours)}</span></div><div class="g mx">${MIXED.map((c, j) => dab(c, j + 3)).join("")}<span>${esc(x.mixed)}</span></div></div><b>${esc(x.title)}</b></div>`,
      { x: 0, y: 0 },
      null,
      { cls: "palette", show: () => pal.on },
    );
    pal.on = 0;
    pal.mixed = [...pal.el.querySelectorAll(".mx i")];
    pal.cap = pal.el.querySelector(".mx span");
    pal.name = pal.el.querySelector("b");
    labels = [pal];
    window.Mood?.set({ energy: 0.85, hue, ease: 0.3 });
    R.say(seg.words, {
      lead: seg.lead,
      cls: face,
      hold: beats * 800,
      side: "right",
    });
  };

  S.update = (t, _dt, R, seg) => {
    const u = clamp(t / seg.dur);
    const T = (t * LEN) / seg.dur; // the choreography's own seconds
    const U = st.U;
    U.uTime.value = t;
    U.uPush.value = ease.inOut(u);
    U.uSweep.value = ease.inOut(span(T, SWEEP[0], SWEEP[1])) * 1.06;
    U.uGlow.value = ease.inOut(span(T, GLOW[0], GLOW[1]));
    if (pal) {
      pal.it.at.x = tall() ? R.W / 2 : 24 + pal.it.w / 2;
      pal.it.at.y = R.H - (tall() ? 44 : 28) - pal.it.h / 2;
      pal.on = ease.out(span(T, 0.12, 0.3));
      // each mixed colour is dabbed on as the brush gets to it
      pal.mixed.forEach((d, j) => {
        const v = ease.pop(span(T, 0.42 + j * 0.16, 0.56 + j * 0.16));
        d.style.opacity = clamp(v * 3).toFixed(3);
        d.style.transform = `rotate(var(--r)) scale(${(0.4 + 0.6 * v).toFixed(3)})`;
      });
      pal.cap.style.opacity = k(T, 0.42, 0.56).toFixed(3);
      pal.name.style.opacity = k(T, 1.08, 1.2).toFixed(3);
    }
    // the blob warms with the sun coming up in the painting
    if (R.cur === seg) window.Pr.hue = hue - 14 * U.uGlow.value;
  };

  S.exit = () => {
    for (const l of labels) l.off();
    labels = [];
    pal = null;
  };

  return S;
}
