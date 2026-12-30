// The wormhole's look, shared by the dive at the start (rift.js) and the way
// out and back in at the end (finale/finale.js), so the two are the same
// place.
//
// One full-screen shader draws the void, the wormhole as a sphere where
// space bends (lensing), and through it the other side, drawn from the
// stage's own numbers: the waves (world.js's formula, its phases and the
// mood) and the stars (Sky, arrive.js). The far wormholes are small quads of
// their own. Everything is analytic, at the device's pixel ratio.
//
// The finale adds to what the break uses (each off by default):
//   uCards, uCardsOn   a picture over the far side (the wall of cards, drawn
//                      to a texture the size of the screen), uSwirl turning it
//   uWaves             how much of the far side's waves show under it
//   uAura              a thin bright rim
//   uInDim             the far side, darker (under the logo)
//
//   uniforms(W, H)           the shader's uniforms
//   build(U, scene)          the quad, the stars and the far wormholes,
//                            added to scene; returns { quad, stars, farQuads }
//   readStage(U, ms)         the far side's numbers, from the stage now
//   placeFar(farQuads, view) where the far wormholes are, for a camera
//                            { cx, cy } (the wormhole, world px), { x, y, z }
//                            (the camera), D (its resting distance), W, H
import * as THREE from "three";

export function uniforms(W, H) {
  return {
    uRes: { value: new THREE.Vector2(W, H) },
    uCenter: { value: new THREE.Vector2(W / 2, H / 2) },
    uRadius: { value: 0 },
    uOpen: { value: 0 },
    uSky: { value: 0 },
    uM: { value: 0.5 },
    uZoom: { value: 1 },
    uTime: { value: 0 },
    uPress: { value: 0 },
    uDpr: { value: devicePixelRatio || 1 },
    // The far side's waves (world.js): phases, energy, excitement, hue, and
    // how much each of the 40 waves shows.
    uPh: { value: new THREE.Vector3() },
    uE: { value: 0.22 },
    uX: { value: 0 },
    uHue: { value: 20 },
    uFade: { value: new Array(40).fill(0) },
    // The finale's additions.
    uCards: { value: null },
    uCardsOn: { value: 0 },
    uSwirl: { value: 0 },
    uWaves: { value: 1 },
    uAura: { value: 0 },
    uInDim: { value: 1 },
  };
}

const COMMON = /* glsl */ `
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
// Dither: under one level of the screen's 256 per channel, fixed to the
// pixel, each channel on its own (interleaved gradient noise, triangular).
// A colour between two levels shows as a share of pixels on the higher one,
// so a dark colour that shifts moves pixel by pixel instead of jumping, all
// at once, through the few levels it has.
vec3 dither(vec2 p) {
  vec3 a = vec3(dot(p, vec2(0.06711056, 0.00583715)), dot(p + 17.0, vec2(0.06711056, 0.00583715)), dot(p + 41.0, vec2(0.06711056, 0.00583715)));
  vec3 b = vec3(dot(p + 83.0, vec2(0.06711056, 0.00583715)), dot(p + 113.0, vec2(0.06711056, 0.00583715)), dot(p + 151.0, vec2(0.06711056, 0.00583715)));
  return (fract(52.9829189 * fract(a)) + fract(52.9829189 * fract(b)) - 1.0) / 255.0;
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
// Through the sphere: a point q (0..1 of its radius) sees the far side g(q)
// radii out, a little wider towards the rim.
float lens(float q) { return q / sqrt(1.0 - 0.72 * q * q); }
`;
const frag = /* glsl */ `
precision highp float;
uniform vec2 uRes, uCenter;
uniform float uRadius, uOpen, uSky, uM, uZoom, uTime, uPress, uDpr;
uniform vec3 uPh;
uniform float uE, uX, uHue;
uniform float uFade[40];
uniform sampler2D uCards;
uniform float uCardsOn, uSwirl, uWaves, uAura, uInDim;
varying vec2 vUv;
${COMMON}
// CSS's hsl(), in sRGB.
vec3 hsl(float h, float s, float l) {
  vec3 k = clamp(abs(mod(h / 60.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
  return l + s * (k - 0.5) * (1.0 - abs(2.0 * l - 1.0));
}

// The far side at f (CSS px, y down), as world.js draws it: the background,
// one even colour, then the waves, one after another. k: far-side px per
// device pixel here, so a line keeps a pixel's worth of antialiasing.
vec3 farSide(vec2 f, float k) {
  // The room's background, one even colour (world.js, BG_F).
  vec3 col = mix(hsl(uHue + 6.0, 0.40, 0.12 + 0.05 + uX * 0.05), hsl(uHue - 6.0, 0.30, 0.12 * 0.4), 0.42);
  float amp = 14.0 + uE * 70.0, thrash = uX * uX;
  float u = f.x / uRes.x;
  float half_ = 0.6 / k;
  for (int i = 0; i < 40; i++) {
    float fade = uFade[i];
    if (fade <= 0.0) continue;
    float fi = float(i) / 40.0, ii = float(i);
    float base = uRes.y * (0.32 + fi * 0.6);
    // Out of this wave's reach: nothing to work out.
    if (abs(f.y - base) > amp * (0.4 + fi + 0.25 * uE + 0.16 * thrash) + 20.0 + 2.0 * k) continue;
    float a1 = u * 6.0 + uPh.x + ii * 0.35, a2 = u * 13.0 - uPh.y + ii, a3 = u * 2.1 + uTime * 0.2;
    float y = base + sin(a1) * amp * (0.4 + fi) + sin(a2) * amp * 0.25 * uE + sin(a3) * 20.0;
    float dy = cos(a1) * 6.0 * amp * (0.4 + fi) + cos(a2) * 13.0 * amp * 0.25 * uE + cos(a3) * 2.1 * 20.0;
    if (thrash > 0.01) {
      float a4 = u * 27.0 + uPh.z * 2.3 + ii * 1.7, m = amp * 0.16 * thrash * sin(uPh.z * 0.7 + ii);
      y += sin(a4) * m;
      dy += cos(a4) * 27.0 * m;
    }
    dy /= uRes.x;
    float dist = abs(f.y - y) / sqrt(1.0 + dy * dy) / k;
    float cover = clamp(half_ + 0.5 - dist, 0.0, 1.0);
    if (cover <= 0.0) continue;
    float al = fade * (0.16 + 0.5 * (1.0 - abs(fi - 0.5) * 2.0)) * cover;
    col = mix(col, hsl(uHue + fi * 36.0 - 12.0, 0.8, 0.60 + fi * 0.15), al);
  }
  return col;
}

// Our side: deep and dark, even, with faint dust and
// soft stars at three depths.
vec3 space(vec2 p) {
  // One even dark, with no glow round the wormhole.
  vec3 c = vec3(0.019, 0.030, 0.037);
  vec2 dp = p * mix(1.0, uZoom, 0.2) / 520.0;
  float dust = noise(dp + 3.0) * 0.6 + noise(dp * 2.3 - 1.7) * 0.4;
  c += vec3(0.05, 0.075, 0.08) * smoothstep(0.45, 1.0, dust) * 0.5;
  for (int l = 0; l < 3; l++) {
    float fl = float(l);
    float cell = 46.0 + fl * 34.0;
    vec2 q = p * mix(1.0, uZoom, 0.25 + 0.35 * fl) / cell;
    vec2 id = floor(q), f = fract(q) - 0.5;
    float h = hash(id + fl * 19.0);
    if (h > 0.72) {
      vec2 o = vec2(hash(id + 3.1), hash(id + 7.7)) - 0.5;
      float d = length((f - o * 0.8) * cell);
      float size = 0.55 + 1.1 * hash(id + 11.0) * (0.6 + 0.4 * fl);
      float b = exp(-d * d / (size * size)) * (0.25 + 0.75 * hash(id + 5.0));
      b *= 0.8 + 0.2 * sin(uTime * (0.4 + h) + h * 40.0);
      c += mix(vec3(0.70, 0.80, 0.95), vec3(0.95, 0.90, 0.85), hash(id + 2.0)) * b * (0.45 + 0.3 * fl);
    }
  }
  return c * uSky;
}

void main() {
  vec2 frag = vUv * uRes; // CSS px, y up
  vec2 p = frag - uCenter;
  float r = length(p), R = max(uRadius, 0.001);
  float q = min(r / R, 1.0);
  vec2 dir = r > 0.0 ? p / r : vec2(0.0);
  vec2 f = uRes * 0.5 + dir * lens(q) * R * uM; // the far side, y up
  vec2 fd = vec2(f.x, uRes.y - f.y);
  float k = 0.5 * (length(dFdx(f)) + length(dFdy(f)));
  vec3 col;
  float edge = 0.5 / uDpr;
  if (r < R + edge) {
    vec3 inner = farSide(fd, max(k, 1e-4)) * uWaves;
    if (uCardsOn > 0.0) {
      // The wall of cards, over the waves, turning a little about the middle.
      vec2 c = f - uRes * 0.5;
      float a = uSwirl * exp(-length(c) / (uRes.y * 0.35));
      c = mat2(cos(a), sin(a), -sin(a), cos(a)) * c;
      vec4 w = texture2D(uCards, (c + uRes * 0.5) / uRes);
      inner = inner * (1.0 - w.a * uCardsOn) + w.rgb * uCardsOn;
    }
    inner *= uInDim;
    inner *= mix(1.0, 0.72, smoothstep(0.8, 1.0, q));
    inner += vec3(0.75, 0.9, 0.85) * exp(-(R - min(r, R)) / 2.5) * 0.12 * uOpen;
    col = inner;
  }
  if (r > R - edge) {
    // Our side, bent a little round it, with the far side's light on it.
    vec2 pl = r > R ? p * (1.0 - 0.45 * (R * R) / (r * r)) : p;
    vec3 outer = space(pl);
    outer *= mix(1.0, smoothstep(0.0, 10.0, r - R) * 0.6 + 0.4, uOpen);
    // The corona: fine faint wisps out of the rim, turning slowly round it,
    // in the rim's pale colour, as it opens.
    float xo = max(r - R, 0.0) / R;
    vec2 dc = mat2(cos(uTime * 0.025), sin(uTime * 0.025), -sin(uTime * 0.025), cos(uTime * 0.025)) * dir;
    float n1 = noise(dc * 11.0 + vec2(xo * 2.2, -xo * 1.4) + uTime * 0.04);
    float n2 = noise(dc * 23.0 - vec2(xo * 3.0) - uTime * 0.03);
    float wisp = pow(n1, 3.0) * 0.8 + pow(n2, 4.0) * 0.6;
    outer += vec3(0.75, 0.9, 0.85) * (wisp * exp(-xo / 0.22) * 0.20 + exp(-xo / 0.025) * 0.05) * 0.83 * uOpen;
    // The finale's thin bright rim (no glow spreading out round it).
    outer += vec3(0.80, 1.0, 0.92) * exp(-max(r - R, 0.0) / 2.2) * 0.45 * uAura;
    col = r < R + edge ? mix(col, outer, smoothstep(R - edge, R + edge, r)) : outer;
  }
  // Going through: the edges of the view close in, the rim lights a little.
  col += vec3(0.75, 0.9, 0.85) * exp(-abs(r - R) / 3.0) * 0.22 * uPress;
  col *= 1.0 - uPress * 0.5 * smoothstep(0.25, 0.95, length((frag - uRes * 0.5) / uRes.y));
  gl_FragColor = vec4(col + dither(floor(gl_FragCoord.xy)), 1.0);
}`;
const vertQuad =
  "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }";

// ── The far side's stars, through the sphere: each star where the lens puts
// it, so the sky seen through it is the sky the stage draws (Sky.at) ──
const starVert = /* glsl */ `
uniform vec2 uRes, uCenter;
uniform float uRadius, uM, uTime, uDpr;
attribute vec4 star; // x, y (fractions of the room), z (depth), twinkle phase
attribute float size;
varying float vA, vR, vZ, vQ;
${COMMON}
void main() {
  float x = mod(star.x + uTime * 0.004 * star.z, 1.0);
  vec2 f = vec2(x * uRes.x, uRes.y - star.y * uRes.y); // y up
  vec2 o = f - uRes * 0.5;
  float G = length(o) / max(uRadius * uM, 0.001);
  // The lens backwards: where on screen the sphere shows this point.
  float q = G / sqrt(1.0 + 0.72 * G * G);
  vec2 dir = length(o) > 0.0 ? o / length(o) : vec2(0.0);
  vec2 s = uCenter + dir * q * uRadius;
  float mag = G > 1e-4 ? q / G / uM : 1.0 / uM;
  vA = star.z * (0.35 + 0.65 * (0.5 + 0.5 * sin(uTime * (0.6 + star.z) + star.w))) * max(0.0, 1.0 - max(0.0, star.y - 0.35) * 2.2);
  vR = size * star.z * mag * uDpr; // the disc's radius, in device px
  vZ = star.z;
  vQ = q;
  bool off = q >= 1.0 || vA < 0.01;
  gl_PointSize = off ? 0.0 : max(vR * (star.z > 0.92 ? 8.0 : 2.0), 2.0) + 2.0;
  gl_Position = vec4(s / uRes * 2.0 - 1.0, 0.0, 1.0);
}`;
const starFrag = /* glsl */ `
precision highp float;
uniform vec2 uCenter;
uniform float uRadius, uDpr, uInDim, uWaves;
varying float vA, vR, vZ, vQ;
void main() {
  if (length(gl_FragCoord.xy / uDpr - uCenter) > uRadius) discard;
  vec2 d = (gl_PointCoord - 0.5) * vec2(1.0, -1.0) * (max(vR * (vZ > 0.92 ? 8.0 : 2.0), 2.0) + 2.0);
  float disc = clamp(vR - length(d) + 0.5, 0.0, 1.0);
  float a = disc;
  if (vZ > 0.92) {
    float w = 0.3 * uDpr;
    float cross_ = max(step(abs(d.y), w) * step(abs(d.x), vR * 4.0), step(abs(d.x), w) * step(abs(d.y), vR * 4.0));
    a = max(a, cross_ * 0.25);
  }
  a *= vA * mix(1.0, 0.72, smoothstep(0.8, 1.0, vQ)) * uInDim * uWaves; // (with the waves: never over the cards alone)
  if (a < 0.003) discard;
  vec3 c = vZ > 0.8 ? vec3(0.914, 0.953, 1.0) : vec3(0.725, 0.804, 0.910);
  gl_FragColor = vec4(c, a);
}`;

// ── The far wormholes: other places, small and muted, far off to the sides,
// each its own small quad so only its own pixels are shaded. No one knows
// where they lead. ──
const farFrag = /* glsl */ `
precision highp float;
uniform vec2 uRes, uCenter;
uniform float uRadius, uTime;
uniform vec4 uFar; // x, y, radius (CSS px, y up), how much it shows
uniform int uKind;
varying vec2 vUv;
${COMMON}
vec3 elsewhere(int kind, vec2 l, float t) {
  if (kind == 0) { // dusk: a low sun in amber haze
    vec3 c = mix(vec3(0.55, 0.30, 0.25), vec3(0.85, 0.62, 0.38), smoothstep(0.6, -0.6, l.y));
    c += vec3(0.95, 0.80, 0.55) * smoothstep(0.32, 0.1, length(l - vec2(0.15, -0.2)));
    return c * (0.85 + 0.15 * sin(l.y * 18.0 + t * 0.6));
  }
  if (kind == 1) { // rings going out, violet
    return mix(vec3(0.16, 0.12, 0.32), vec3(0.62, 0.48, 0.86), 0.5 + 0.5 * sin(length(l) * 22.0 - t * 1.4));
  }
  if (kind == 2) { // a deep sea, light moving through it
    float n = noise(l * 4.0 + vec2(t * 0.2, -t * 0.15)) + 0.5 * noise(l * 9.0 - t * 0.3);
    return mix(vec3(0.05, 0.16, 0.32), vec3(0.35, 0.62, 0.78), smoothstep(0.7, 1.3, n));
  }
  if (kind == 3) { // pale cloud
    float n = noise(l * 3.0 + t * 0.1) * 0.7 + noise(l * 7.0 - t * 0.12) * 0.3;
    return mix(vec3(0.62, 0.55, 0.62), vec3(0.95, 0.90, 0.92), n);
  }
  if (kind == 4) { // an aurora: green-gold curtains over the dark
    float c = sin(l.x * 7.0 + noise(l * 2.5 + t * 0.15) * 4.0 + t * 0.4);
    vec3 col = mix(vec3(0.03, 0.06, 0.08), vec3(0.35, 0.85, 0.55), smoothstep(0.3, 1.0, c) * smoothstep(0.8, -0.2, l.y));
    return col + vec3(0.6, 0.55, 0.2) * smoothstep(0.7, 1.0, c) * 0.4;
  }
  if (kind == 5) { // a slow red giant, its surface churning
    float n = noise(l * 5.0 + vec2(t * 0.08, 0.0)) * 0.6 + noise(l * 11.0 - t * 0.1) * 0.4;
    float body = smoothstep(0.75, 0.55, length(l));
    return mix(vec3(0.18, 0.04, 0.05), mix(vec3(0.75, 0.22, 0.12), vec3(1.0, 0.62, 0.35), n), body);
  }
  // a field of white points, far away
  vec2 g = l * 9.0;
  float h = hash(floor(g));
  float star = step(0.82, h) * smoothstep(0.32, 0.0, length(fract(g) - 0.5)) * (0.6 + 0.4 * sin(t * (1.0 + h * 3.0) + h * 40.0));
  return vec3(0.04, 0.05, 0.09) + vec3(0.95, 0.97, 1.0) * star;
}
void main() {
  vec2 frag = uFar.xy + (vUv * 2.0 - 1.0) * uFar.z * 3.0;
  if (length(frag - uCenter) < uRadius + 1.0) discard;
  vec2 d = frag - uFar.xy;
  float r = length(d), R = max(uFar.z, 0.5);
  float q = min(r / R, 1.0);
  vec2 l = (r > 0.0 ? d / r : vec2(0.0)) * lens(q);
  // Far off, so a little muted, but noticeable rather than barely seen: most
  // of their colour, a bright rim, and no glow round them.
  vec3 inner = elsewhere(uKind, l, uTime + float(uKind) * 7.0);
  inner = mix(inner, vec3(dot(inner, vec3(0.333))), 0.15) * 0.95;
  inner += vec3(0.8, 0.9, 0.92) * exp(-(R - min(r, R)) / 1.4) * 0.45;
  float inside = 1.0 - smoothstep(R - 0.75, R + 0.75, r);
  gl_FragColor = vec4(inner, uFar.w * inside);
}`;
const farVert =
  "uniform vec4 uFar; uniform vec2 uRes; varying vec2 vUv; void main() { vUv = uv; vec2 c = uFar.xy / uRes * 2.0 - 1.0; vec2 s = uFar.z * 3.0 / uRes * 2.0; gl_Position = vec4(c + position.xy * s, 0.0, 1.0); }";

// The waves' order of appearance (world.js's RANK): which come in as the
// energy rises.
const RANK = [];
Array.from({ length: 40 }, (_, i) => i)
  .sort((a, b) => ((a * 0.618) % 1) - ((b * 0.618) % 1))
  .forEach((line, k) => {
    RANK[line] = k;
  });

// Other wormholes, far off round the near one, all of them well behind it
// (no one knows where they lead): where they first show (a share of the
// screen from it), their size there (px), how far behind (in camera
// distances) and how much they show. Kinds: dusk, violet rings, deep sea,
// pale cloud, aurora, red giant, white points.
export const FAR = [
  { sx: -0.38, sy: 0.3, r: 13, k: 5.0, show: 0.85 },
  { sx: 0.42, sy: 0.33, r: 9, k: 7.5, show: 0.75 },
  { sx: 0.36, sy: -0.32, r: 15, k: 4.0, show: 0.85 },
  { sx: -0.3, sy: -0.36, r: 8, k: 8.5, show: 0.7 },
  { sx: -0.45, sy: -0.03, r: 10, k: 6.0, show: 0.8 },
  { sx: 0.46, sy: 0.02, r: 12, k: 5.5, show: 0.8 },
  { sx: 0.07, sy: 0.43, r: 7, k: 9.0, show: 0.75 },
];

/** The quad, the far side's stars and the far wormholes, in scene. */
export function build(U, scene) {
  const quad = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      uniforms: U,
      vertexShader: vertQuad,
      fragmentShader: frag,
      depthTest: false,
      depthWrite: false,
    }),
  );
  quad.frustumCulled = false;
  scene.add(quad);
  const sky = window.Sky?.stars ?? [];
  const sg = new THREE.BufferGeometry();
  sg.setAttribute(
    "position",
    new THREE.BufferAttribute(new Float32Array(sky.length * 3), 3),
  );
  sg.setAttribute(
    "star",
    new THREE.BufferAttribute(
      new Float32Array(sky.flatMap((s) => [s.x, s.y, s.z, s.tw])),
      4,
    ),
  );
  sg.setAttribute(
    "size",
    new THREE.BufferAttribute(new Float32Array(sky.map((s) => s.s)), 1),
  );
  const stars = new THREE.Points(
    sg,
    new THREE.ShaderMaterial({
      uniforms: U,
      vertexShader: starVert,
      fragmentShader: starFrag,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    }),
  );
  stars.frustumCulled = false;
  stars.renderOrder = 1;
  scene.add(stars);
  const farQuads = FAR.map((_, kind) => {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({
        uniforms: {
          uRes: U.uRes,
          uCenter: U.uCenter,
          uRadius: U.uRadius,
          uTime: U.uTime,
          uFar: { value: new THREE.Vector4() },
          uKind: { value: kind },
        },
        vertexShader: farVert,
        fragmentShader: farFrag,
        transparent: true,
        depthTest: false,
        depthWrite: false,
      }),
    );
    m.frustumCulled = false;
    m.renderOrder = 2;
    scene.add(m);
    return m;
  });
  return { quad, stars, farQuads };
}

/** The far side's numbers, from the stage as it is now. */
export function readStage(U, ms) {
  U.uTime.value = ms / 1000;
  const ph = window.W?.phase?.() ?? [0, 0, 0];
  U.uPh.value.set(ph[0], ph[1], ph[2]);
  const E = Mood.energy;
  U.uE.value = E;
  U.uX.value = Mood.excite;
  U.uHue.value = Mood.hue;
  const count = 6 + E * 34;
  const fade = U.uFade.value;
  for (let i = 0; i < 40; i++)
    fade[i] = Math.max(0, Math.min(1, count - RANK[i]));
  U.uDpr.value = devicePixelRatio || 1;
}

/** The far wormholes, far behind the near one (at cx, cy in world px), seen
 * from a camera at x, y, z whose resting distance is D. vis scales how
 * much they show; spots: other places for them than FAR's, [sx, sy] each. */
export function placeFar(
  farQuads,
  { cx, cy, x, y, z, D, W, H, vis = 1, spots = null },
) {
  FAR.forEach((f, i) => {
    const [sx, sy] = spots?.[i] ?? [f.sx, f.sy];
    const k = f.k,
      wx = cx + sx * W * (1 + k),
      wy = cy + sy * H * (1 + k);
    const s = D / (z + k * D);
    farQuads[i].material.uniforms.uFar.value.set(
      (wx - x) * s + W / 2,
      (wy - y) * s + H / 2,
      f.r * (1 + k) * s,
      f.show * vis,
    );
  });
}
