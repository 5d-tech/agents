// The flurry's last flash, "dreams.": an agent that keeps your dream as a
// place. Night, still water, a far shore. What you brought is what you said
// on waking, a few fragments on slips of paper ("a boat", "grandmother's
// kitchen", "rain falling upward"). Each slip folds into a paper lantern
// that lights and rises, and in its light the fragment becomes part of the
// place: a small boat on the water, a lit kitchen window on the far shore,
// rain drifting up. Other lanterns are already rising far off. The blob
// warms like a lantern and rises with them, which carries into the wash and
// "anything, really.".
//
// Two layers: the night is 3D (the lanterns are lit paper with a flame in
// each, their light on the water, broken by its ripples); the slips are the
// agent's layer, soft paper with the words set in Fraunces italic.
//
// World units are metres. Everything is a function of the flash's time.
import * as THREE from "three";
import { ADD } from "../blob.js";
import {
  canvas2d,
  clamp,
  ease,
  esc,
  idle,
  k,
  lerp,
  rng,
  span,
  tall,
  toScreen,
} from "../kit.js";

const CAM = new THREE.Vector3(0, 1.0, 4.6);
const LOOK = new THREE.Vector3(0, 1.5, -6);
const FLAME = new THREE.Color(1.0, 0.62, 0.28);
// the three hero lanterns: where each is lit (and how far to the side on a
// phone, which sees less there), and when its slip arrives
const HEROES = [
  { at: new THREE.Vector3(-1.5, 0.45, -2.2), tallX: -0.85, t: 0.5 },
  { at: new THREE.Vector3(0.1, 0.4, -3.2), tallX: 0.05, t: 0.74 },
  { at: new THREE.Vector3(1.4, 0.5, -2.0), tallX: 0.85, t: 0.98 },
];
const FLY = 0.3;
// the choreography's length (s): it's stretched to the flash's
const LEN = 2;
const RISE = 0.7; // m/s

/** Ripples for the water's normal: soft, long across, short in depth. */
function rippleTexture() {
  const N = 256;
  const [cv, g] = canvas2d(N, N);
  const img = g.createImageData(N, N);
  const r = rng(3);
  const waves = Array.from({ length: 14 }, () => ({
    kx: Math.round((r() - 0.5) * 6),
    ky: Math.round(4 + r() * 18),
    ph: r() * 6.28,
    a: 0.4 + r() * 0.6,
  }));
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      let dx = 0,
        dy = 0;
      for (const w of waves) {
        const p = ((x * w.kx + y * w.ky) / N) * 6.2832 + w.ph;
        const c = Math.cos(p) * w.a;
        dx += c * w.kx * 0.02;
        dy += c * w.ky * 0.02;
      }
      const i = (y * N + x) * 4;
      img.data[i] = 128 + clamp(dx, -1, 1) * 127;
      img.data[i + 1] = 128 + clamp(dy, -1, 1) * 127;
      img.data[i + 2] = 255;
      img.data[i + 3] = 255;
    }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

// A lantern's paper: lit from the flame at its foot, ribs and seams in it.
const PAPER_VERT = /* glsl */ `
varying vec2 vUv;
varying float vFace;
void main() {
  vUv = uv;
  vec3 n = normalize(normalMatrix * normal);
  vFace = abs(n.z);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const PAPER_FRAG = /* glsl */ `
varying vec2 vUv;
varying float vFace;
uniform float uLit, uFlick;
uniform vec3 uColor;
void main() {
  float rib = smoothstep(0.035, 0.0, abs(fract(vUv.x * 6.0) - 0.5) - 0.44);
  float seam = smoothstep(0.02, 0.0, abs(fract(vUv.y * 3.0) - 0.5) - 0.47);
  float glow = mix(1.25, 0.55, vUv.y) * (0.75 + 0.25 * vFace);
  vec3 lit = uColor * glow * (2.2 + uFlick * 0.5);
  vec3 dark = vec3(0.16, 0.12, 0.1);
  vec3 c = mix(dark, lit, uLit);
  c *= 1.0 - 0.35 * max(rib, seam) * (0.4 + 0.6 * uLit);
  gl_FragColor = vec4(c, 1.0);
}`;

// Far lanterns and their reflections: soft sprites in the lantern's shape.
const FAR_VERT = /* glsl */ `
attribute vec4 aL;
uniform float uTime, uPx, uMirror;
varying float vB;
void main() {
  vec3 p = position;
  p.y += mod(uTime * aL.x + aL.y * 9.0, 9.0);
  p.x += sin(uTime * 0.6 + aL.y * 30.0) * 0.15;
  if (uMirror > 0.5) p.y = -p.y;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = uPx * aL.z / -mv.z;
  vB = (0.7 + 0.3 * sin(uTime * 9.0 + aL.y * 40.0)) * smoothstep(9.0, 6.5, p.y < 0.0 ? -p.y : p.y);
}`;
const FAR_FRAG = /* glsl */ `
uniform float uMirror, uTime, uK;
varying float vB;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  // a lantern: a rounded body, brighter at its foot, and a soft halo
  float body = smoothstep(0.02, 0.0, max(abs(c.x) * 1.5 - 0.17, abs(c.y + 0.02) - 0.2) - 0.03);
  float halo = exp(-dot(c, c) * 18.0) * 0.35;
  float a = (body * (0.8 + 0.6 * (c.y + 0.25)) + halo) * vB;
  if (uMirror > 0.5) a *= 0.35 * step(0.0, sin(gl_PointCoord.y * 28.0 + uTime * 3.0));
  gl_FragColor = vec4(vec3(1.0, 0.6, 0.27) * a * uK * 1.6, 1.0);
}`;

// Rain, falling upward: short streaks.
const RAIN_VERT = /* glsl */ `
attribute float aEnd;
attribute vec2 aR;
uniform float uTime;
varying float vEnd;
void main() {
  vec3 p = position;
  p.y = mod(p.y + uTime * (1.4 + aR.x), 7.0) - 0.5 + aEnd * 0.22;
  vEnd = aEnd;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`;
const RAIN_FRAG = /* glsl */ `
uniform float uK;
varying float vEnd;
void main() {
  gl_FragColor = vec4(vec3(0.7, 0.8, 1.0) * vEnd * uK * 0.5, 1.0);
}`;

/** A sky lantern: a paper body (wider at its top), its rims, its flame. */
function lantern(seed) {
  const r = rng(seed);
  const tall = 0.5 + r() * 0.14;
  const top = 0.15 + r() * 0.04,
    foot = 0.1 + r() * 0.025;
  const pts = [];
  for (let i = 0; i <= 10; i++) {
    const v = i / 10;
    pts.push(
      new THREE.Vector2(
        lerp(foot, top, v) + Math.sin(v * Math.PI) * 0.03,
        v * tall,
      ),
    );
  }
  const U = {
    uLit: { value: 0 },
    uFlick: { value: 0 },
    uColor: { value: FLAME.clone() },
  };
  const paper = new THREE.Mesh(
    new THREE.LatheGeometry(pts, 28),
    new THREE.ShaderMaterial({
      uniforms: U,
      vertexShader: PAPER_VERT,
      fragmentShader: PAPER_FRAG,
      side: THREE.DoubleSide,
    }),
  );
  const rim = new THREE.Mesh(
    new THREE.TorusGeometry(foot, 0.008, 6, 28).rotateX(Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x2a1c12 }),
  );
  const halo = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: haloTexture(),
      color: FLAME,
      transparent: true,
      depthWrite: false,
      ...ADD,
    }),
  );
  halo.scale.setScalar(1.0);
  halo.position.y = tall * 0.4;
  const light = new THREE.PointLight(FLAME, 0, 7, 1.8);
  light.position.y = 0.1;
  const g = new THREE.Group();
  g.add(paper, rim, halo, light);
  g.userData = { U, halo, light, tall, sway: r() * 6.28 };
  return g;
}

let halo_ = null;
function haloTexture() {
  if (halo_) return halo_;
  const [cv, g] = canvas2d(128, 128);
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, "rgba(255,255,255,0.5)");
  gr.addColorStop(0.18, "rgba(255,255,255,0.2)");
  gr.addColorStop(0.5, "rgba(255,255,255,0.05)");
  gr.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = gr;
  g.fillRect(0, 0, 128, 128);
  halo_ = new THREE.CanvasTexture(cv);
  return halo_;
}

/** A soft sky: navy, lighter at the horizon, a few stars. */
const SKY_FRAG = /* glsl */ `
varying vec3 vDir;
float h(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
void main() {
  vec3 d = normalize(vDir);
  float up = clamp(d.y, 0.0, 1.0);
  vec3 c = mix(vec3(0.07, 0.09, 0.17), vec3(0.015, 0.02, 0.05), pow(up, 0.5));
  vec3 g = floor(d * 260.0);
  float s = step(0.9965, h(g)) * smoothstep(0.02, 0.2, d.y);
  c += vec3(0.8, 0.85, 1.0) * s * 0.7;
  gl_FragColor = vec4(c, 1.0);
}`;
const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

export function lanternsScene({ id, cat, beats, hue, face, flash }) {
  const S = {
    id,
    cat,
    hue,
    beats,
    flash,
    blob: "mesh",
    // its result, in the choreography's seconds, at the flash's length
    still: (1.7 * beats * 0.8) / LEN, // (a beat is 0.8 s)
    scene: null,
    camera: null,
  };
  let heroes = [],
    far = [],
    rain = null,
    water = null,
    boat = null,
    windowLit = null,
    windowGlow = null,
    labels = [],
    slips = [];
  const look = new THREE.Vector3();
  const sp = { x: 0, y: 0, z: 0 };
  const bp = new THREE.Vector3();

  S.load = async (R) => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(44, R.W / R.H, 0.05, 200);
    S.scene = scene;
    S.camera = camera;
    scene.background = new THREE.Color(0x03050c);
    scene.fog = new THREE.FogExp2(0x060914, 0.028);
    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(120, 32, 16),
      new THREE.ShaderMaterial({
        vertexShader: SKY_VERT,
        fragmentShader: SKY_FRAG,
        side: THREE.BackSide,
        fog: false,
        depthWrite: false,
      }),
    );
    scene.add(sky);

    // the water: dark and glassy, its ripples breaking the lights in it
    const rip = rippleTexture();
    rip.repeat.set(10, 30);
    water = new THREE.Mesh(
      new THREE.PlaneGeometry(80, 80).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({
        color: 0x0a1222,
        emissive: new THREE.Color(0x070d1e),
        roughness: 0.12,
        metalness: 0.2,
        normalMap: rip,
        normalScale: new THREE.Vector2(0.5, 0.5),
      }),
    );
    water.position.z = -30;
    scene.add(water);

    // the far shore: low hills, black on the sky, and a house with a window
    // (a strip of quads from the ridge down to the water)
    const hr = rng(8);
    const ridge = [];
    for (let x = -60; x <= 60; x += 3) {
      const y =
        1.4 +
        Math.sin(x * 0.11) * 1.1 +
        hr() * 0.4 +
        Math.max(0, 6 - Math.abs(x + 12)) * 0.25;
      ridge.push(x, y, 0, x, 0, 0);
    }
    const hills = new THREE.BufferGeometry();
    hills.setAttribute("position", new THREE.Float32BufferAttribute(ridge, 3));
    const idx = [];
    for (let i = 0; i < ridge.length / 6 - 1; i++) {
      const j = i * 2;
      idx.push(j, j + 1, j + 2, j + 2, j + 1, j + 3);
    }
    hills.setIndex(idx);
    const shore = new THREE.Mesh(
      hills,
      new THREE.MeshBasicMaterial({ color: 0x05070d, side: THREE.DoubleSide }),
    );
    shore.position.z = -26;
    const house = new THREE.Group();
    const wall = new THREE.Mesh(
      new THREE.BoxGeometry(1.6, 1.1, 1.2),
      new THREE.MeshBasicMaterial({ color: 0x06080e }),
    );
    wall.position.y = 0.55;
    const roof = new THREE.Mesh(
      new THREE.ConeGeometry(1.25, 0.8, 4).rotateY(Math.PI / 4),
      new THREE.MeshBasicMaterial({ color: 0x06080e }),
    );
    roof.scale.set(1, 1, 0.8);
    roof.position.y = 1.5;
    windowLit = new THREE.Mesh(
      new THREE.PlaneGeometry(0.42, 0.36),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(0, 0, 0),
        fog: false,
      }),
    );
    windowLit.position.set(0.25, 0.6, 0.61);
    const bars = new THREE.Mesh(
      new THREE.BoxGeometry(0.03, 0.36, 0.01),
      new THREE.MeshBasicMaterial({ color: 0x06080e }),
    );
    bars.position.set(0.25, 0.6, 0.62);
    const bar2 = new THREE.Mesh(
      new THREE.BoxGeometry(0.42, 0.03, 0.01),
      bars.material,
    );
    bar2.position.set(0.25, 0.62, 0.62);
    // the window's light on the water, a long broken streak
    windowGlow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: haloTexture(),
        color: new THREE.Color(1.0, 0.7, 0.35),
        transparent: true,
        depthWrite: false,
        opacity: 0,
        fog: false,
        ...ADD,
      }),
    );
    windowGlow.scale.set(1.6, 1.6, 1);
    windowGlow.position.set(0.25, 0.6, 0.7);
    house.add(wall, roof, windowLit, bars, bar2, windowGlow);
    house.position.set(-12, 1.6, -24);
    scene.add(shore, house);

    // the boat: a small wooden rowing boat, dark until a lantern lights it
    {
      const hull = new THREE.Mesh(
        new THREE.SphereGeometry(
          1,
          28,
          12,
          0,
          Math.PI * 2,
          Math.PI / 2,
          Math.PI / 2,
        ),
        new THREE.MeshStandardMaterial({
          color: 0x8a5a36,
          roughness: 0.6,
          side: THREE.DoubleSide,
        }),
      );
      hull.scale.set(0.95, 0.32, 0.38);
      const plank = new THREE.Mesh(
        new THREE.BoxGeometry(0.08, 0.03, 0.66),
        new THREE.MeshStandardMaterial({ color: 0x7a5434, roughness: 0.8 }),
      );
      plank.position.y = -0.06;
      const rimM = new THREE.Mesh(
        new THREE.TorusGeometry(1, 0.025, 6, 40).rotateX(Math.PI / 2),
        new THREE.MeshStandardMaterial({ color: 0x3a2516, roughness: 0.6 }),
      );
      rimM.scale.set(0.95, 1, 0.38);
      const oar = new THREE.Mesh(
        new THREE.CylinderGeometry(0.015, 0.015, 1.4).rotateZ(1.2).rotateY(0.3),
        plank.material,
      );
      oar.position.set(0.1, -0.02, 0.32);
      boat = new THREE.Group();
      boat.add(hull, plank, rimM, oar);
      boat.position.set(-1.9, 0.06, -2.9);
      boat.rotation.y = 0.5;
      scene.add(boat);
    }

    // the hero lanterns, and the far ones already rising
    heroes = HEROES.map((_h, j) => {
      const g = lantern(11 + j * 7);
      g.visible = false;
      scene.add(g);
      return g;
    });
    const n = 70;
    const pos = new Float32Array(n * 3),
      at = new Float32Array(n * 4);
    const r = rng(29);
    for (let j = 0; j < n; j++) {
      pos.set([(r() - 0.5) * 34, 0.4, -6 - r() * 26], j * 3);
      at.set([0.18 + r() * 0.3, r(), 0.5 + r() * 0.6, 0], j * 4);
    }
    const fg = new THREE.BufferGeometry();
    fg.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    fg.setAttribute("aL", new THREE.BufferAttribute(at, 4));
    const fu = {
      uTime: { value: 0 },
      uPx: { value: 420 * R.dpr },
      uK: { value: 0 },
    };
    far = [0, 1].map((m) => {
      const p = new THREE.Points(
        fg,
        new THREE.ShaderMaterial({
          uniforms: { ...fu, uMirror: { value: m } },
          vertexShader: FAR_VERT,
          fragmentShader: FAR_FRAG,
          transparent: true,
          depthWrite: false,
          ...ADD,
        }),
      );
      p.frustumCulled = false;
      scene.add(p);
      return p;
    });
    far.U = fu;

    // rain, falling upward, over the water
    {
      const m = 360;
      const p = new Float32Array(m * 6),
        e = new Float32Array(m * 2),
        rr = new Float32Array(m * 4);
      const q = rng(51);
      for (let j = 0; j < m; j++) {
        const x = (q() - 0.5) * 14,
          y = q() * 7,
          z = -2 - q() * 12;
        p.set([x, y, z, x, y, z], j * 6);
        e.set([0, 1], j * 2);
        const s = q();
        rr.set([s, 0, s, 0], j * 4);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(p, 3));
      g.setAttribute("aEnd", new THREE.BufferAttribute(e, 1));
      g.setAttribute("aR", new THREE.BufferAttribute(rr, 2));
      rain = new THREE.LineSegments(
        g,
        new THREE.ShaderMaterial({
          uniforms: { uTime: { value: 0 }, uK: { value: 0 } },
          vertexShader: RAIN_VERT,
          fragmentShader: RAIN_FRAG,
          transparent: true,
          depthWrite: false,
          ...ADD,
        }),
      );
      rain.frustumCulled = false;
      scene.add(rain);
    }
    scene.add(new THREE.HemisphereLight(0x23305a, 0x020308, 0.35));
    S.resize(R.W, R.H, R);
    cameraAt(0);
    await idle();
  };

  S.resize = (w, h) => {
    const cam = S.camera;
    if (!cam) return;
    cam.aspect = w / h;
    cam.updateProjectionMatrix();
  };

  function cameraAt(u) {
    const cam = S.camera;
    // it tilts up a little with the lanterns
    cam.position.copy(CAM);
    cam.position.y += ease.inOut(u) * 0.25;
    look.copy(LOOK);
    look.y += ease.inOut(u) * 1.6;
    cam.lookAt(look);
    cam.updateMatrixWorld();
  }

  /** A hero lantern's place at time T (it rises once lit). */
  function heroAt(j, T, out) {
    const h = HEROES[j];
    const up = Math.max(0, T - h.t - FLY);
    out.copy(h.at);
    if (tall()) out.x = h.tallX;
    out.y += up * RISE + up * up * 0.12;
    out.x += Math.sin(T * 1.3 + j * 2) * 0.05 * Math.min(1, up * 2);
    return out;
  }

  S.enter = (R, seg) => {
    // the agent's layer: what you said on waking, on slips of paper
    const x = seg.text ?? {};
    const said = Array.isArray(x.said) ? x.said.map(String) : [];
    const head = R.label(
      `<span>${esc(x.kicker)}</span>`,
      { x: 0, y: 0 },
      null,
      { cls: "dream-kicker", show: () => head.on },
    );
    head.on = 0;
    slips = said.slice(0, HEROES.length).map((s, j) => {
      const l = R.label(
        `<div class="slip" style="--r:${[-3, 2, -1.5][j]}deg"><span>${esc(s)}</span></div>`,
        { x: 0, y: 0 },
        null,
        { cls: "dream-slip", show: () => l.on },
      );
      l.on = 0;
      l.paper = l.el.querySelector(".slip");
      return l;
    });
    labels = [head, ...slips];
    window.Mood?.set({ energy: 0.5, hue, ease: 1.2 });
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
    cameraAt(u);
    water.material.normalMap.offset.set(t * 0.004, t * 0.03);
    far.U.uTime.value = t + 6;
    far.U.uK.value = k(T, 0, 0.3);

    // the slips: in, one by one, low on the left; each folds and flies to
    // where its lantern lights
    const x0 = R.W * 0.1,
      y0 = R.H * 0.62;
    const head = labels[0];
    if (head) {
      head.on = k(T, 0, 0.12) * (1 - k(T, 1.3, 1.5));
      head.it.at = { x: x0 + head.it.w / 2, y: y0 - 34 };
    }
    slips.forEach((l, j) => {
      const h = HEROES[j];
      const home = { x: x0 + l.it.w / 2, y: y0 + j * 50 };
      heroAt(j, h.t + FLY, bp);
      toScreen(bp, S.camera, R.W, R.H, sp);
      const f = ease.inOut(span(T, h.t, h.t + FLY));
      l.it.at = { x: lerp(home.x, sp.x, f), y: lerp(home.y, sp.y, f) };
      l.on =
        k(T, 0.04 + j * 0.1, 0.16 + j * 0.1) *
        (1 - span(T, h.t + FLY * 0.6, h.t + FLY));
      // folding: it narrows and turns as it goes
      l.paper.style.transform = `rotate(var(--r)) rotateX(${(f * 70).toFixed(1)}deg) scale(${(1 - f * 0.75).toFixed(3)})`;
    });

    // the lanterns: each lit as its slip arrives, then rising
    heroes.forEach((g, j) => {
      const h = HEROES[j];
      const lit = ease.out(span(T, h.t + FLY * 0.7, h.t + FLY + 0.15));
      g.visible = T > h.t + FLY * 0.6;
      heroAt(j, T, g.position);
      g.scale.setScalar(
        0.4 + 0.6 * ease.pop(span(T, h.t + FLY * 0.6, h.t + FLY + 0.1)),
      );
      g.rotation.z = Math.sin(T * 1.7 + g.userData.sway) * 0.05;
      const fl = Math.sin(T * 23 + j * 3) * 0.5 + Math.sin(T * 37 + j) * 0.5;
      g.userData.U.uLit.value = lit;
      g.userData.U.uFlick.value = fl;
      g.userData.halo.material.opacity = lit * (0.8 + 0.1 * fl);
      g.userData.light.intensity = lit * (3.2 + 0.4 * fl);
    });

    // in their light, the place: the boat, the kitchen window, the rain
    const b = k(T, HEROES[0].t + FLY, HEROES[0].t + FLY + 0.3);
    boat.position.y = 0.06 + Math.sin(T * 2) * 0.012;
    boat.rotation.z = Math.sin(T * 1.6) * 0.03;
    boat.visible = b > 0.01;
    const w = k(T, HEROES[1].t + FLY, HEROES[1].t + FLY + 0.25);
    windowLit.material.color.setRGB(2.6 * w, 1.7 * w, 0.8 * w);
    windowGlow.material.opacity = w * 0.9;
    rain.material.uniforms.uK.value = k(
      T,
      HEROES[2].t + FLY,
      HEROES[2].t + FLY + 0.35,
    );
    rain.material.uniforms.uTime.value = t;

    // the blob: it warms like a lantern, and rises with them
    // the blob warms like a lantern
    if (R.cur === seg) window.Pr.hue = lerp(hue, 34, k(T, 1.2, 1.7));
  };

  S.exit = () => {
    for (const l of labels) l.off();
    labels = [];
    slips = [];
  };

  return S;
}
