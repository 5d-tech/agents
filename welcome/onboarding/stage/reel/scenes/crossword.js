// Scene 3 · "plays with you," — a crossword about space rising out of a
// night sea. The ring from scene 2 tips back and opens out into the moon's
// orbit, its hot head swelling into the moon (one torus, morphed); bevelled
// tiles rise out of the waves on springs, lit by the moon; the blob hops
// ORBIT, stamping each letter with an impact (the tile kicks, a ring of
// sparks, the camera nudged); the clue, then "✓ Orbit", and the word lights.
import * as THREE from "three";
import { ADD } from "../blob.js";
import {
  canvas2d,
  clamp,
  ease,
  esc,
  fromScreen,
  hop,
  k,
  lerp,
  rng,
  Spring,
  span,
  tall,
  tallFov,
  unitsPerPx,
} from "../kit.js";

const { RoundedBoxGeometry } = window.THREE;

// The grid comes with the reel's words: [word, column, row, across] each
// (MOON down, ORBIT across, STAR down, RING across), and the
// answer the blob stamps, an across word of it.
const G = { key: "", cells: [], word: [], cx: 3.5, cy: 1.5 };
function gridOf(text = {}) {
  const ans = String(text.answer ?? "").toUpperCase();
  // on a phone, only the answer goes across, as wide as fits, with the words
  // down from it
  const grid = (text.grid ?? []).filter(
    ([word, , , across]) =>
      !tall() || !across || String(word).toUpperCase() === ans,
  );
  const key = JSON.stringify([grid, ans]);
  if (key === G.key) return false;
  G.key = key;
  G.cells = [];
  for (const [word, c, r, across] of grid)
    [...String(word).toUpperCase()].forEach((ch, i) => {
      const cell = { ch, c: across ? c + i : c, r: across ? r : r + i };
      if (!G.cells.some((x) => x.c === cell.c && x.r === cell.r))
        G.cells.push(cell);
    });
  const w = grid.find(
    ([word, , , across]) => across && String(word).toUpperCase() === ans,
  ) ??
    grid.find((g) => g[3]) ?? ["", 0, 0, true];
  G.word = [...String(w[0])].map((_, i) => ({ c: w[1] + i, r: w[2] }));
  const cs = G.cells.map((x) => x.c),
    rs = G.cells.map((x) => x.r);
  G.cx = cs.length ? (Math.min(...cs) + Math.max(...cs)) / 2 : 0;
  G.cy = rs.length ? (Math.min(...rs) + Math.max(...rs)) / 2 : 0;
  return true;
}

const STEP = 1.06; // tile pitch
const TILE = 0.92;
const DEPTH = 0.26;
const BOARD = { p: new THREE.Vector3(0.35, 1.62, 0), tilt: -0.5 };
const ORB = {
  c: new THREE.Vector3(0.3, 1.2, -8),
  r: 7.6,
  tube: 0.022,
  tilt: -1.16,
};
// the hops: the first from where the ring left the blob, then on the
// half-beats; each lands a letter
const stampAt = (i) => 1.2 + i * 0.4;
const solvedAt = () => stampAt(G.word.length - 1) + 0.08;

const boardQ = new THREE.Quaternion().setFromEuler(
  new THREE.Euler(BOARD.tilt, 0, 0),
);
const boardN = new THREE.Vector3(0, 0, 1).applyQuaternion(boardQ);
const boardUp = new THREE.Vector3(0, 1, 0).applyQuaternion(boardQ);
const boardRight = new THREE.Vector3(1, 0, 0);
/** A cell's face centre on the board, at rest. */
const cellAt = (c, r, out = new THREE.Vector3()) =>
  out
    .set((c - G.cx) * STEP, (G.cy - r) * STEP, 0)
    .applyQuaternion(boardQ)
    .add(BOARD.p);

// ─── Shaders ───
const NOISE = /* glsl */ `
float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), u.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), u.x), u.y);
}`;
const SKY = /* glsl */ `
uniform vec3 uMoonDir;
vec3 nightSky(vec3 d) {
  float e = max(d.y, 0.0);
  vec3 c = mix(vec3(0.024, 0.012, 0.05), vec3(0.003, 0.002, 0.01), smoothstep(0.0, 0.45, e));
  float m = max(dot(d, uMoonDir), 0.0);
  c += vec3(0.12, 0.1, 0.24) * pow(m, 90.0) + vec3(0.012, 0.008, 0.026) * pow(m, 8.0);
  return c;
}`;
const SKY_FRAG = /* glsl */ `
${NOISE}
${SKY}
varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  vec3 c = nightSky(d);
  // a faint band of the galaxy across the sky
  float az = atan(d.x, -d.z);
  float band = exp(-pow((d.y - 0.32 - 0.18 * sin(az * 1.3 + 0.6)) / 0.13, 2.0));
  float n = vnoise(vec2(az * 6.0, d.y * 14.0)) * 0.6 + vnoise(vec2(az * 17.0, d.y * 40.0)) * 0.4;
  c += vec3(0.07, 0.045, 0.13) * band * smoothstep(0.3, 0.9, n);
  gl_FragColor = vec4(c, 1.0);
}`;
const WATER_FRAG = /* glsl */ `
${NOISE}
${SKY}
uniform vec3 uCam;
uniform float uTime;
uniform vec4 uRip[14]; // x, z, start, strength
uniform int uRipN;
uniform vec3 uGlow; // the solved word's light on the water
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
  vec2 g = vec2(0.0);
  float px = length(fwidth(p));
  g += vec2(cos(p.x * 1.7 + p.y * 0.6 + uTime * 0.8), cos(p.y * 2.1 - p.x * 0.4 - uTime * 0.7)) * 0.04 * aaw(px * 2.2);
  g += wn(p * 1.3 + uTime * vec2(0.25, 0.1)) * 0.06 * aaw(px * 1.3 * 6.28);
  g += wn(mat2(0.8, -0.6, 0.6, 0.8) * p * 3.4 - uTime * vec2(0.4, 0.2)) * 0.04 * aaw(px * 3.4 * 6.28);
  g += wn(mat2(0.6, 0.8, -0.8, 0.6) * p * 8.5 + uTime * vec2(0.6, -0.4)) * 0.025 * aaw(px * 8.5 * 6.28);
  // rings where the tiles broke the surface
  for (int i = 0; i < 14; i++) {
    if (i >= uRipN || dist > 30.0) break;
    vec4 r = uRip[i];
    float age = uTime - r.z;
    if (r.w <= 0.0 || age < 0.0 || age > 3.0) continue;
    vec2 q = p - r.xy;
    float d = length(q);
    float front = age * 1.6;
    float w = exp(-pow((d - front) / 0.22, 2.0)) * sin((d - front) * 22.0) * exp(-age * 1.2) * r.w;
    g += normalize(q + 1e-4) * w * 0.5;
  }
  vec3 n = normalize(vec3(g.x, 1.0, g.y));
  vec3 R = reflect(V, n);
  R.y = abs(R.y);
  float fres = 0.02 + 0.98 * pow(1.0 - max(dot(-V, n), 0.0), 5.0);
  vec3 col = mix(vec3(0.004, 0.003, 0.012), nightSky(R), fres);
  // the moon's road
  float c = max(dot(R, uMoonDir), 0.0);
  float lobe = exp((c - 1.0) / 0.012);
  float glint = smoothstep(0.62, 0.95, vnoise(p * 16.0 + vec2(uTime * 1.4, -uTime * 1.1))) * aaw(px * 16.0 * 6.28);
  col += vec3(0.8, 0.75, 1.3) * lobe * (0.14 + 1.1 * glint);
  // the board's light, under it
  col += uGlow * exp(-pow(length((p - vec2(0.35, 0.6)) * vec2(0.24, 0.9)), 2.0)) * fres * 2.0;
  float fog = 1.0 - exp(-dist / 70.0);
  col = mix(col, nightSky(normalize(vec3(V.x, 0.01, V.z))), fog);
  gl_FragColor = vec4(col, 1.0);
}`;

// The orbit: a torus built in the shader, so its radius and its tube can
// both change through the match cut.
const ORBIT_VERT = /* glsl */ `
uniform float uR, uTube;
attribute vec2 aUV;
varying vec3 vN;
varying vec3 vV;
varying float vU;
void main() {
  float u = aUV.x, v = aUV.y;
  vec3 p = vec3((uR + uTube * cos(v)) * cos(u), (uR + uTube * cos(v)) * sin(u), uTube * sin(v));
  vec3 nrm = vec3(cos(v) * cos(u), cos(v) * sin(u), sin(v));
  vU = u;
  vN = normalize(normalMatrix * nrm);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  vV = -mv.xyz;
  gl_Position = projectionMatrix * mv;
}`;
const ORBIT_FRAG = /* glsl */ `
uniform vec3 uFrom, uTo;
uniform float uM, uMoonU;
varying vec3 vN;
varying vec3 vV;
varying float vU;
void main() {
  vec3 n = normalize(vN);
  float rim = pow(1.0 - abs(dot(n, normalize(vV))), 1.5);
  // a brighter arc trailing the moon
  float behind = mod(uMoonU - vU + 6.2831853, 6.2831853);
  float trail = exp(-behind * 1.4);
  vec3 to = uTo * (0.45 + 0.55 * rim) * (0.55 + 2.2 * trail);
  vec3 c = mix(uFrom * (0.8 + 0.6 * rim), to, uM);
  gl_FragColor = vec4(c, 1.0);
}`;

const SPARK_VERT = /* glsl */ `
attribute float aLife;
attribute float aSize;
uniform float uDpr;
varying float vLife;
void main() {
  vLife = aLife;
  gl_PointSize = aSize * uDpr * (0.35 + 0.65 * aLife);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const SPARK_FRAG = /* glsl */ `
uniform vec3 uColor;
varying float vLife;
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0;
  gl_FragColor = vec4(uColor * smoothstep(1.0, 0.1, r) * vLife, 1.0);
}`;

/** The moon's surface: maria and craters, painted once. */
function moonTexture() {
  const [cv, g] = canvas2d(1024, 512);
  const r = rng(44);
  g.fillStyle = "#c9c4cf";
  g.fillRect(0, 0, 1024, 512);
  // maria: large dark soft patches
  for (let i = 0; i < 26; i++) {
    const x = r() * 1024,
      y = 120 + r() * 280,
      rad = 30 + r() * 110;
    const gr = g.createRadialGradient(x, y, 0, x, y, rad);
    gr.addColorStop(0, "rgba(70, 66, 84, 0.34)");
    gr.addColorStop(1, "rgba(70, 66, 84, 0)");
    g.fillStyle = gr;
    g.beginPath();
    g.arc(x, y, rad, 0, Math.PI * 2);
    g.fill();
  }
  // craters: a dark floor and a bright rim on one side
  for (let i = 0; i < 520; i++) {
    const x = r() * 1024,
      y = r() * 512,
      rad = 1.5 + r() ** 3 * 26;
    g.fillStyle = `rgba(60, 56, 72, ${0.12 + r() * 0.14})`;
    g.beginPath();
    g.arc(x, y, rad, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = `rgba(255, 252, 255, ${0.08 + r() * 0.12})`;
    g.lineWidth = Math.max(0.8, rad * 0.18);
    g.beginPath();
    g.arc(x, y, rad, Math.PI * 0.9, Math.PI * 1.9);
    g.stroke();
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/** A letter, drawn from the real face (Inter, bold) at a size well above
 * the one it's shown at, so it's sharp at the device's pixel ratio. */
function glyph(ch) {
  const [cv, g] = canvas2d(256, 256);
  g.fillStyle = "#fff";
  g.font = '700 190px "Inter Variable", Inter, sans-serif';
  g.textAlign = "center";
  g.textBaseline = "alphabetic";
  const m = g.measureText(ch);
  const h = m.actualBoundingBoxAscent - m.actualBoundingBoxDescent;
  g.fillText(ch, 128, 128 + h / 2);
  const tex = new THREE.CanvasTexture(cv);
  tex.anisotropy = 8;
  tex.colorSpace = THREE.NoColorSpace;
  return tex;
}

export function crosswordScene() {
  const S = {
    id: "crossword",
    cat: "Gaming",
    hue: 262,
    beats: 5,
    blob: "mesh",
    still: 3.4,
    scene: null,
    camera: null,
  };
  let sky,
    water,
    waterU,
    orbit,
    orbitU,
    moon,
    moonLight,
    tiles,
    sparks,
    stars,
    board,
    build;
  const shake = { x: new Spring(0, 260, 16), y: new Spring(0, 260, 16) };
  let from = null,
    fromR = 0.2,
    orbFrom = null,
    stamped = 0,
    clue = null,
    rips = 0;

  S.load = async (R) => {
    await document.fonts.load('700 190px "Inter Variable"').catch(() => null);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(36, R.W / R.H, 0.1, 400);
    S.scene = scene;
    S.camera = camera;
    const moonDir = { value: new THREE.Vector3(0, 0.3, -1).normalize() };

    sky = new THREE.Mesh(
      new THREE.SphereGeometry(300, 48, 24),
      new THREE.ShaderMaterial({
        uniforms: { uMoonDir: moonDir },
        vertexShader:
          "varying vec3 vDir; void main(){ vDir = position; vec4 p = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position = p.xyww; }",
        fragmentShader: SKY_FRAG,
        side: THREE.BackSide,
        depthWrite: false,
        depthTest: false,
      }),
    );
    sky.renderOrder = -10;
    sky.frustumCulled = false;

    // stars at two depths, so they part as the camera moves
    {
      const r = rng(12),
        n = 2600;
      const pos = new Float32Array(n * 3),
        size = new Float32Array(n),
        seed = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const az = r() * Math.PI * 2,
          el = Math.asin(0.02 + r() * 0.98) * 0.98;
        const d = i % 3 ? 120 : 45;
        pos.set(
          [
            Math.cos(az) * Math.cos(el) * d,
            Math.sin(el) * d,
            Math.sin(az) * Math.cos(el) * d - 10,
          ],
          i * 3,
        );
        size[i] = 0.7 + r() ** 4 * 2.6;
        seed[i] = r();
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      geo.setAttribute("aSize", new THREE.BufferAttribute(size, 1));
      geo.setAttribute("aSeed", new THREE.BufferAttribute(seed, 1));
      stars = new THREE.Points(
        geo,
        new THREE.ShaderMaterial({
          uniforms: { uDpr: { value: R.dpr }, uTime: { value: 0 } },
          vertexShader: `attribute float aSize; attribute float aSeed; uniform float uDpr, uTime; varying float vA; varying float vS;
            void main(){ vec4 mv = modelViewMatrix * vec4(position,1.0); gl_PointSize = aSize * uDpr;
            vA = 0.55 + 0.45 * sin(uTime * (0.8 + aSeed * 2.6) + aSeed * 50.0); vS = aSeed;
            gl_Position = projectionMatrix * mv; }`,
          fragmentShader: `varying float vA; varying float vS; void main(){ float r = length(gl_PointCoord - 0.5) * 2.0; float a = smoothstep(1.0, 0.0, r);
            vec3 c = mix(vec3(0.75, 0.8, 1.25), vec3(1.25, 1.0, 0.85), step(0.78, vS)) * (0.7 + 0.9 * step(0.94, vS));
            gl_FragColor = vec4(c * a * a * vA, 1.0); }`,
          transparent: true,
          depthWrite: false,
          ...ADD,
        }),
      );
      stars.renderOrder = -9;
      stars.frustumCulled = false;
    }

    // the sea at night
    waterU = {
      uMoonDir: moonDir,
      uCam: { value: new THREE.Vector3() },
      uTime: { value: 0 },
      uRip: { value: Array.from({ length: 14 }, () => new THREE.Vector4()) },
      uRipN: { value: 0 },
      uGlow: { value: new THREE.Color(0, 0, 0) },
    };
    water = new THREE.Mesh(
      new THREE.PlaneGeometry(600, 600).rotateX(-Math.PI / 2),
      new THREE.ShaderMaterial({
        uniforms: waterU,
        vertexShader:
          "varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }",
        fragmentShader: WATER_FRAG,
        depthWrite: true,
      }),
    );
    water.renderOrder = -8;

    // the orbit, and the moon on it
    {
      const nu = 400,
        nv = 12;
      const uv = [],
        idx = [];
      for (let i = 0; i <= nu; i++)
        for (let j = 0; j <= nv; j++)
          uv.push((i / nu) * Math.PI * 2, (j / nv) * Math.PI * 2);
      for (let i = 0; i < nu; i++)
        for (let j = 0; j < nv; j++) {
          const a = i * (nv + 1) + j,
            b = (i + 1) * (nv + 1) + j;
          idx.push(a, b, a + 1, b, b + 1, a + 1);
        }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("aUV", new THREE.Float32BufferAttribute(uv, 2));
      geo.setAttribute(
        "position",
        new THREE.Float32BufferAttribute(
          new Float32Array((uv.length / 2) * 3),
          3,
        ),
      );
      geo.setIndex(idx);
      orbitU = {
        uR: { value: ORB.r },
        uTube: { value: ORB.tube },
        uFrom: { value: new THREE.Color(3.4, 0.62, 1.0) },
        uTo: { value: new THREE.Color(0.55, 0.42, 1.25) },
        uM: { value: 0 },
        uMoonU: { value: Math.PI / 2 },
      };
      orbit = new THREE.Mesh(
        geo,
        new THREE.ShaderMaterial({
          uniforms: orbitU,
          vertexShader: ORBIT_VERT,
          fragmentShader: ORBIT_FRAG,
        }),
      );
      orbit.frustumCulled = false;
    }
    // the moon: lit from the side by the sun (a gibbous moon), with a little
    // earthshine on its dark side
    moon = new THREE.Mesh(
      new THREE.SphereGeometry(1, 64, 32),
      new THREE.ShaderMaterial({
        uniforms: {
          uMap: { value: moonTexture() },
          uSun: { value: new THREE.Vector3(-1, 0.25, 0.55).normalize() },
        },
        vertexShader:
          "varying vec3 vN; varying vec2 vUv; void main(){ vUv = uv; vN = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
        fragmentShader: `uniform sampler2D uMap; uniform vec3 uSun; varying vec3 vN; varying vec2 vUv;
          void main(){ vec3 a = texture2D(uMap, vUv).rgb; float l = smoothstep(-0.05, 0.35, dot(normalize(vN), uSun));
          gl_FragColor = vec4(a * (vec3(2.3, 2.2, 2.45) * l + vec3(0.03, 0.03, 0.06)), 1.0); }`,
      }),
    );

    // light for the board: the moon from behind and above, a cool fill from
    // the camera's side, and the sky
    moonLight = new THREE.DirectionalLight(
      new THREE.Color(0.78, 0.74, 1.0),
      2.4,
    );
    const fill = new THREE.DirectionalLight(
      new THREE.Color(0.62, 0.52, 1.0),
      0.9,
    );
    fill.position.set(-4, 3, 9);
    const hemi = new THREE.HemisphereLight(
      new THREE.Color(0.32, 0.24, 0.6),
      new THREE.Color(0.02, 0.01, 0.04),
      0.9,
    );
    // reflections for the tiles' clear coat: the night sky, with the moon
    const envScene = new THREE.Scene();
    const envSky = new THREE.Mesh(
      new THREE.SphereGeometry(10, 32, 16),
      new THREE.ShaderMaterial({
        uniforms: { uMoonDir: moonDir },
        vertexShader:
          "varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
        fragmentShader: `${SKY} varying vec3 vDir; void main(){ vec3 d = normalize(vDir); vec3 c = nightSky(d) * 3.0 + vec3(1.6,1.4,2.6) * pow(max(dot(d, uMoonDir),0.0), 300.0); gl_FragColor = vec4(c, 1.0); }`,
        side: THREE.BackSide,
      }),
    );
    envScene.add(envSky);
    const pm = new THREE.PMREMGenerator(R.renderer);
    const env = pm.fromScene(envScene, 0.02).texture;
    pm.dispose();

    // the tiles, and their letters
    const tileGeo = new RoundedBoxGeometry(TILE, TILE, DEPTH, 5, 0.11);
    const letterGeo = new THREE.PlaneGeometry(TILE * 0.66, TILE * 0.66);
    const glyphs = {};
    const makeTile = (cell) => {
      const mat = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(0.06, 0.04, 0.15),
        roughness: 0.42,
        metalness: 0,
        clearcoat: 0.85,
        clearcoatRoughness: 0.2,
        envMap: env,
        envMapIntensity: 0.9,
        emissive: new THREE.Color(0, 0, 0),
      });
      const mesh = new THREE.Mesh(tileGeo, mat);
      glyphs[cell.ch] ||= glyph(cell.ch);
      const lu = {
        uMap: { value: glyphs[cell.ch] },
        uColor: { value: new THREE.Color(0.9, 0.86, 1.1) },
        uA: { value: 0 },
      };
      const letter = new THREE.Mesh(
        letterGeo,
        new THREE.ShaderMaterial({
          uniforms: lu,
          vertexShader:
            "varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
          fragmentShader:
            "uniform sampler2D uMap; uniform vec3 uColor; uniform float uA; varying vec2 vUv; void main(){ float a = texture2D(uMap, vUv).a * uA; gl_FragColor = vec4(uColor, a); }",
          transparent: true,
          depthWrite: false,
        }),
      );
      letter.position.z = DEPTH / 2 + 0.003;
      mesh.add(letter);
      const inWord = G.word.some((x) => x.c === cell.c && x.r === cell.r);
      return {
        cell,
        mesh,
        mat,
        lu,
        inWord,
        rise: new Spring(3, 110, 9.5),
        wob: new Spring(0, 140, 7),
        push: new Spring(0, 520, 18),
        delay: 0.12 + cell.c * 0.06 + cell.r * 0.05,
        broke: false,
        stampT: -1,
      };
    };
    // the board's tiles, from the grid (built again when the words change;
    // one stand-in tile until then, so its shaders compile with the scene)
    board = new THREE.Group();
    build = () => {
      for (const tl of tiles ?? []) tl.mat.dispose();
      board.clear();
      tiles = G.cells.map(makeTile);
      board.add(...tiles.map((t) => t.mesh));
    };
    const stand = makeTile({ ch: "A", c: 0, r: 0 });
    stand.mesh.position.set(0, -40, 0);
    tiles = [];
    board.add(stand.mesh);
    sparks = (() => {
      const n = 360;
      const pos = new Float32Array(n * 3),
        life = new Float32Array(n),
        size = new Float32Array(n),
        vel = new Float32Array(n * 3);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      geo.setAttribute("aLife", new THREE.BufferAttribute(life, 1));
      geo.setAttribute("aSize", new THREE.BufferAttribute(size, 1));
      const pts = new THREE.Points(
        geo,
        new THREE.ShaderMaterial({
          uniforms: {
            uDpr: { value: R.dpr },
            uColor: { value: new THREE.Color(2.2, 1.7, 4.2) },
          },
          vertexShader: SPARK_VERT,
          fragmentShader: SPARK_FRAG,
          transparent: true,
          depthWrite: false,
          ...ADD,
        }),
      );
      pts.frustumCulled = false;
      let next = 0;
      const rr = rng(9);
      return {
        pts,
        burst(p) {
          for (let c = 0; c < 40; c++) {
            const i = next;
            next = (next + 1) % n;
            const a = (c / 40) * Math.PI * 2 + rr() * 0.2;
            const sp = 2.4 + rr() * 1.6;
            const d = new THREE.Vector3()
              .addScaledVector(boardRight, Math.cos(a) * sp)
              .addScaledVector(boardUp, Math.sin(a) * sp)
              .addScaledVector(boardN, rr() * 0.8);
            pos.set([p.x, p.y, p.z], i * 3);
            vel.set([d.x, d.y, d.z], i * 3);
            life[i] = 1;
            size[i] = 3 + rr() * 4;
          }
        },
        step(dt) {
          for (let i = 0; i < n; i++) {
            if (life[i] <= 0) continue;
            life[i] = Math.max(0, life[i] - dt * 1.8);
            const dd = Math.exp(-4 * dt);
            for (let a = 0; a < 3; a++) {
              vel[i * 3 + a] *= dd;
              pos[i * 3 + a] += vel[i * 3 + a] * dt;
            }
          }
          geo.attributes.position.needsUpdate = true;
          geo.attributes.aLife.needsUpdate = true;
          geo.attributes.aSize.needsUpdate = true;
        },
        clear: () => life.fill(0),
      };
    })();

    scene.add(
      sky,
      stars,
      water,
      orbit,
      moon,
      moonLight,
      moonLight.target,
      fill,
      hemi,
      sparks.pts,
      board,
    );
    S.moonDir = moonDir;
  };

  S.resize = (w, h) => {
    if (!S.camera) return;
    S.camera.aspect = w / h;
    S.camera.fov = tall() ? tallFov(50, w / h) : 36;
    S.camera.updateProjectionMatrix();
  };

  function cameraAt(t) {
    const c = S.camera;
    const u = ease.inOut(span(t, 0, 4.4));
    c.position.set(
      lerp(-0.9, 0.5, u) + shake.x.x,
      lerp(2.9, 2.55, u) + shake.y.x,
      tall() ? lerp(13.6, 12.8, u) : lerp(11.6, 10.4, u),
    );
    if (tall()) c.lookAt(lerp(0.25, 0.35, u), lerp(2.1, 1.85, u), 0);
    else c.lookAt(lerp(0.1, 0.3, u), lerp(1.95, 1.75, u), 0);
    c.updateMatrixWorld();
  }

  const orbQ = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(ORB.tilt, 0, 0.12),
  );
  /** The words: the grid and its tiles (cheap: a few small textures). */
  S.prime = (_R, text) => {
    const changed = gridOf(text);
    if (build && (changed || !tiles.length)) build();
  };

  S.enter = (R, seg) => {
    S.prime(R, seg.text);
    cameraAt(0);
    const cam = S.camera;
    S.scene.add(R.blob.group);
    const B = R.blob;
    // the blob, where the ring left it
    from = R.blobAtScreen(cam, 10).clone();
    fromR = B.radius;
    B.form = "blob";
    B.sun = 0;
    B.key(new THREE.Vector3(0, 0.4, -1), new THREE.Color(0.6, 0.55, 1.0));
    // the orbit starts as the ring: there, that size, facing us
    const ring = R.handoff?.ring ?? { x: R.W / 2, y: R.H * 0.45, r: R.H * 0.2 };
    const p = fromScreen(ring.x, ring.y, cam, R.W, R.H, 10.5);
    const rr = ring.r * unitsPerPx(cam, 10.5, R.H);
    orbFrom = {
      p,
      r: rr,
      tube: rr * (0.072 / 1.34),
      q: cam.quaternion.clone(),
    };
    orbitU.uM.value = 0;
    stamped = 0;
    rips = 0;
    for (const v of waterU.uRip.value) v.set(0, 0, 0, 0);
    waterU.uRipN.value = 0;
    waterU.uGlow.value.setRGB(0, 0, 0);
    for (const tl of tiles) {
      tl.rise.x = 3;
      tl.rise.v = 0;
      tl.wob.x = (Math.random() - 0.5) * 0.5;
      tl.wob.v = 0;
      tl.push.x = 0;
      tl.push.v = 0;
      tl.broke = false;
      tl.stampT = -1;
      tl.mat.emissive.setRGB(0, 0, 0);
      tl.lu.uA.value = 0;
    }
    sparks.clear();
    window.Mood?.set({ energy: 0.7, hue: 262, ease: 0.8 });
    const topRow = Math.min(...G.cells.map((x) => x.r)),
      rightCol = Math.max(...G.cells.map((x) => x.c));
    const top = cellAt(rightCol - 3, topRow).addScaledVector(
      boardUp,
      STEP * 0.5,
    );
    const ts = new THREE.Vector3().copy(top).project(cam);
    R.say(seg.words, {
      lead: seg.lead,
      side: "right",
      y: (-ts.y * 0.5 + 0.5) * R.H - 120,
      phone: { y: (-ts.y * 0.5 + 0.5) * R.H - 84 }, // over the grid
      hold: 3700,
    });
    clue = null;
  };

  const bp = new THREE.Vector3(),
    q = new THREE.Quaternion(),
    v = new THREE.Vector3(),
    w = new THREE.Vector3();
  S.update = (t, dt, R, seg) => {
    shake.x.step(dt, 0);
    shake.y.step(dt, 0);
    cameraAt(t);
    const cam = S.camera;
    const B = R.blob;
    waterU.uCam.value.copy(cam.position);
    waterU.uTime.value = t;
    stars.material.uniforms.uTime.value = t;
    sky.position.copy(cam.position);

    // the ring opens out into the orbit; its head becomes the moon
    const m = ease.inOut(span(t, 0, 1.25));
    orbit.position.lerpVectors(orbFrom.p, ORB.c, m);
    orbit.quaternion.copy(orbFrom.q).slerp(orbQ, m);
    orbitU.uR.value = Math.exp(lerp(Math.log(orbFrom.r), Math.log(ORB.r), m));
    orbitU.uTube.value = lerp(orbFrom.tube, ORB.tube * (1 + m * 0), m);
    orbitU.uM.value = k(t, 0.1, 0.9);
    const mu = Math.PI / 2 + t * 0.11;
    orbitU.uMoonU.value = mu;
    orbit.updateMatrixWorld();
    moon.position
      .set(Math.cos(mu) * orbitU.uR.value, Math.sin(mu) * orbitU.uR.value, 0)
      .applyMatrix4(orbit.matrixWorld);
    moon.scale.setScalar(lerp(0.05, 1.0, ease.inOut(span(t, 0.25, 1.4))));
    moon.rotation.y = t * 0.05;
    S.moonDir.value.copy(moon.position).sub(cam.position).normalize();
    moonLight.position.copy(moon.position);
    moonLight.target.position.copy(BOARD.p);
    moonLight.target.updateMatrixWorld();

    // the tiles rise out of the water on springs
    for (const tl of tiles) {
      const goal = t > tl.delay ? 0 : 3;
      tl.rise.step(dt, goal);
      tl.wob.step(dt, 0);
      tl.push.step(dt, 0);
      cellAt(tl.cell.c, tl.cell.r, v);
      v.y -= tl.rise.x;
      v.addScaledVector(boardN, -tl.push.x);
      tl.mesh.position.copy(v);
      q.setFromEuler(new THREE.Euler(tl.wob.x * 0.6, 0, tl.wob.x * 0.35));
      tl.mesh.quaternion.copy(boardQ).multiply(q);
      // the surface breaks as it comes up
      if (!tl.broke && v.y > -0.3 && goal === 0) {
        tl.broke = true;
        if (rips < 14) waterU.uRip.value[rips++].set(v.x, v.z, t, 0.8);
        waterU.uRipN.value = rips;
      }
      // the letters: faint hints, and ORBIT stamped as the blob lands
      const shown = k(t, tl.delay + 0.35, tl.delay + 0.8);
      if (tl.inWord) {
        const s = tl.stampT;
        if (s >= 0) {
          const age = t - s;
          const flash = Math.exp(-age * 5);
          tl.lu.uA.value = clamp(age / 0.06);
          tl.lu.uColor.value.setRGB(
            1.6 + 4 * flash,
            1.45 + 3 * flash,
            2.3 + 5 * flash,
          );
        }
      } else tl.lu.uA.value = 0.05 * shown;
    }
    // the blob hops ORBIT, a letter at each landing
    const r = lerp(fromR, 0.26, ease.inOut(span(t, 0, 1.0)));
    const SOLVED = solvedAt();
    const legs = G.word.map((_, i) => [
      i ? stampAt(i - 1) + 0.02 : 0.42,
      stampAt(i),
    ]);
    let pos = null;
    for (const [i, [a, b]] of legs.entries()) {
      if (t < a) break;
      const to = cellAt(G.word[i].c, G.word[i].r, w).addScaledVector(
        boardN,
        DEPTH / 2 + r * 0.95,
      );
      const f = i
        ? cellAt(
            G.word[i - 1].c,
            G.word[i - 1].r,
            new THREE.Vector3(),
          ).addScaledVector(boardN, DEPTH / 2 + r * 0.95)
        : from;
      const u = ease.inOut(span(t, a, b));
      pos = hop(f, to, i ? 0.55 : 1.1, u, bp);
      if (t >= b && stamped <= i) {
        stamped = i + 1;
        const tl = tiles.find(
          (x) => x.cell.r === G.word[i].r && x.cell.c === G.word[i].c,
        );
        tl.stampT = t;
        tl.push.kick(-3.2);
        tl.wob.kick((Math.random() - 0.5) * 3);
        B.squash(0.36, boardN);
        sparks.burst(
          cellAt(G.word[i].c, G.word[i].r, new THREE.Vector3()).addScaledVector(
            boardN,
            DEPTH / 2 + 0.02,
          ),
        );
        shake.x.kick((Math.random() - 0.5) * 0.5);
        shake.y.kick(-0.55);
        R.aberrate(0.0009);
        if (i === 0) {
          const anchor = cellAt(
            G.word[0].c + (G.word.length - 1) / 2,
            G.word[0].r + (tall() ? 3.6 : 1.7),
          );
          clue = R.tag(
            `<span class="k">${esc(seg.text?.clue)}</span>${esc(seg.text?.hint)}`,
            { at: anchor, cam: () => S.camera, hue: 262 },
          );
        }
      }
    }
    if (!pos) bp.copy(from);
    B.group.position.copy(bp);
    B.radius = r;
    B.hue = Math.round(lerp(352, 268, k(t, 0.1, 0.8)));
    B.ringOn = 0;
    B.sun = 0;
    // solved: the word lights up, the blob flashes into a star
    const solved = k(t, SOLVED, SOLVED + 0.35);
    if (solved > 0) {
      for (const tl of tiles)
        if (tl.inWord)
          tl.mat.emissive.setRGB(0.1 * solved, 0.045 * solved, 0.36 * solved);
      waterU.uGlow.value.setRGB(0.25 * solved, 0.14 * solved, 0.6 * solved);
      if (clue && !clue.solved) {
        clue.solved = true;
        clue.set(
          `<span class="k">${esc(seg.text?.clue)}</span>✓&nbsp; ${esc(seg.text?.answer)}`,
        );
      }
      B.form = t < SOLVED + 0.6 ? "star" : "blob";
      B.glow = 0.9 * Math.exp(-(t - SOLVED) * 4);
    } else B.glow = 0;
    sparks.step(dt);
  };

  S.exit = (R) => {
    clue?.off();
    clue = null;
    R.blob.glow = 0;
    R.blob.form = "blob";
  };
  return S;
}
