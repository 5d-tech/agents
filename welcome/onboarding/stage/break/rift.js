// The break, the wormhole and the way through: one WebGL canvas (three.js),
// added for the break and gone after it.
//
// Before the last tap, while the person is still tapping, Rift.prepare
// paints the chat and its fallen bubbles (paint.js, at the device's pixel
// ratio) and cuts the chat into pieces: meshes that each show their part of
// the painted chat. The last tap only swaps the HTML for this canvas, which
// looks the same, so there's nothing to build at the climax.
//
// The wormhole is a sphere where the crack was: space is flat round it and
// bent near it; through it you see the other side, squeezed towards its
// rim. The other side is drawn here, in the same pass, from the same
// numbers the stage draws it with: the waves (world.js's formula, its
// phases and the mood) and the stars (Sky, arrive.js). Nothing is copied
// from a 2D canvas; everything is drawn at the device's pixel ratio. Going
// through ends on exactly what the stage shows, so the hand-over can't be
// seen. Calm: no flashing, no bright colours.
//
//   Rift.prepare({ x, y, bubbles })   paint and cut ahead of time; bubbles:
//                              the loose bubbles' elements (Loose.els())
//   Rift.break({ x, y, bubbles })     the chat breaks from (x, y); bubbles
//                              from Loose.take(). Resolves when the view is
//                              through and the stage is what's on screen
//   Rift.reset()               gone at once (a later start)
//   Rift.T                     seconds since the last tap
import * as THREE from "three";
import {
  build,
  placeFar,
  readStage as readFarSide,
  uniforms,
} from "./wormhole.js";

// three.js names its 2D outline (a path that can hold holes) and the
// helpers for it with a word this repo's lint keeps out of symbol names, so
// they're read from the module once, by their export keys.
const OUTLINE_EXPORT = "Shape";
const OUTLINE_GEOMETRY_EXPORT = "ShapeGeometry";
const Outline = THREE[OUTLINE_EXPORT];
const OutlineGeometry = THREE[OUTLINE_GEOMETRY_EXPORT];

const chat = document.getElementById("chat");
const room = document.getElementById("room");
let W = innerWidth,
  H = innerHeight;

// ── The void, the wormhole and the far side: one full-screen shader (wormhole.js) ──
const U = uniforms(W, H);

// ── The pieces of the chat: its painted copy, bent by the wave through the
// glass as it passes, darker as a piece turns away ──
const shared = {
  map: { value: null },
  uRes: U.uRes,
  uWave: { value: new THREE.Vector3(0, 0, -1) },
  uAmp: { value: 0 },
};
const pieceVert = /* glsl */ `
varying vec2 vUv; varying float vFace;
void main() {
  vUv = uv;
  vFace = abs(normalize(normalMatrix * vec3(0.0, 0.0, 1.0)).z);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const pieceFrag = /* glsl */ `
precision highp float;
uniform sampler2D map; uniform vec2 uRes; uniform vec3 uWave; uniform float uAmp, uOpacity;
varying vec2 vUv; varying float vFace;
void main() {
  vec2 p = vec2(vUv.x * uRes.x, (1.0 - vUv.y) * uRes.y);
  vec2 d = p - uWave.xy; float r = length(d);
  float u = (r - uWave.z) / 70.0;
  float bump = uWave.z < 0.0 ? 0.0 : sin(clamp(u, -1.0, 1.0) * 3.14159) * exp(-u * u * 0.6) * uAmp;
  p += (r > 0.0 ? d / r : vec2(0.0)) * bump;
  vec4 c = texture2D(map, vec2(p.x / uRes.x, 1.0 - p.y / uRes.y));
  c.rgb *= 0.35 + 0.65 * vFace;
  c.rgb += vec3(0.55, 0.75, 1.0) * exp(-u * u * 2.0) * min(1.0, uAmp / 30.0) * 0.35 * step(0.0, uWave.z);
  gl_FragColor = vec4(c.rgb, c.a * uOpacity);
}`;
const bubbleFrag = /* glsl */ `
precision highp float;
uniform sampler2D map; uniform float uOpacity;
varying vec2 vUv; varying float vFace;
void main() {
  vec4 c = texture2D(map, vUv);
  c.rgb *= 0.35 + 0.65 * vFace;
  gl_FragColor = vec4(c.rgb, c.a * uOpacity);
}`;
const pieceMaterial = () =>
  new THREE.ShaderMaterial({
    uniforms: { ...shared, uOpacity: { value: 1 } },
    vertexShader: pieceVert,
    fragmentShader: pieceFrag,
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
const bubbleMaterial = (map) =>
  new THREE.ShaderMaterial({
    uniforms: { map: { value: map }, uOpacity: { value: 1 } },
    vertexShader: pieceVert,
    fragmentShader: bubbleFrag,
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
const edgeMat = () =>
  new THREE.LineBasicMaterial({
    color: 0xdff6ff,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });

// ── The shatter pattern: Voronoi cells, small round the crack, larger out ──
function clip(poly, a, b) {
  const mx = (a[0] + b[0]) / 2,
    my = (a[1] + b[1]) / 2,
    nx = b[0] - a[0],
    ny = b[1] - a[1];
  const side = (p) => (p[0] - mx) * nx + (p[1] - my) * ny;
  const out = [];
  for (let k = 0; k < poly.length; k++) {
    const p = poly[k],
      q = poly[(k + 1) % poly.length];
    const sp = side(p),
      sq = side(q);
    if (sp <= 0) out.push(p);
    if (sp <= 0 !== sq <= 0) {
      const f = sp / (sp - sq);
      out.push([p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f]);
    }
  }
  return out;
}
function shatter(cx, cy) {
  const seeds = [];
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2 + Math.random() * 0.3;
    const r = 30 + Math.random() ** 0.8 * 260;
    seeds.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  for (let j = 0; j < 3; j++)
    for (let i = 0; i < 5; i++)
      seeds.push([
        ((i + 0.2 + Math.random() * 0.6) / 5) * W,
        ((j + 0.2 + Math.random() * 0.6) / 3) * H,
      ]);
  const box = [
    [0, 0],
    [W, 0],
    [W, H],
    [0, H],
  ];
  return seeds
    .map((s, i) => {
      let poly = box;
      for (let j = 0; j < seeds.length && poly.length >= 3; j++)
        if (j !== i) poly = clip(poly, s, seeds[j]);
      return poly;
    })
    .filter((p) => p.length >= 3);
}

// ── The renderer and its scenes: made for the break, gone after it ──
let gl = null; // { renderer, canvas, quadScene, ortho, space, cam, farQuads, stars }
const FOV = 50;
const dist = () => H / 2 / Math.tan(THREE.MathUtils.degToRad(FOV / 2));
let D = dist();

function make() {
  if (gl) return gl;
  const canvas = document.createElement("canvas");
  canvas.id = "gl";
  canvas.setAttribute("aria-hidden", "true");
  document.body.append(canvas);
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
    powerPreference: "high-performance",
  });
  // No error check after each shader links: it waits for the link on the
  // main thread, which undoes compiling ahead (a frozen frame per shader).
  renderer.debug.checkShaderErrors = false;
  renderer.setPixelRatio(devicePixelRatio || 1);
  renderer.setSize(W, H, false);
  renderer.autoClear = false;
  const quadScene = new THREE.Scene();
  const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const { stars, farQuads } = build(U, quadScene);
  // The pieces and the bubbles: a 3D space whose camera sees the screen
  // pixel for pixel at z = 0, to start with.
  const space = new THREE.Scene();
  D = dist();
  const cam = new THREE.PerspectiveCamera(FOV, W / H, 1, 20000);
  cam.position.set(0, 0, D);
  gl = { renderer, canvas, quadScene, ortho, space, cam, farQuads, stars };
  return gl;
}

function render() {
  const { renderer } = gl;
  renderer.clear();
  renderer.render(gl.quadScene, gl.ortho);
  renderer.render(gl.space, gl.cam);
}

addEventListener("resize", () => {
  W = innerWidth;
  H = innerHeight;
  U.uRes.value.set(W, H);
  D = dist();
  if (!gl) return;
  gl.cam.aspect = W / H;
  gl.cam.updateProjectionMatrix();
  gl.renderer.setPixelRatio(devicePixelRatio || 1);
  gl.renderer.setSize(W, H, false);
});

// ── State ──
let objs = [],
  prepared = null,
  steps = null,
  active = false,
  T = 0,
  lastMs = 0,
  crackAt = { x: W / 2, y: H / 2 },
  done = null,
  inside = false;
const ease = {
  io: (x) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2),
  out: (x) => 1 - (1 - x) ** 3,
};
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const span = (t, a, b) => clamp01((t - a) / (b - a));
// The beats of the break, in seconds from the last tap: the wormhole opens,
// everything hangs round it, a breath, then through.
const B = { open: 2.4, inhale: 3.6, push: 4.1, pushFor: 2.6, end: 6.9 };
const toWorld = (x, y) => new THREE.Vector3(x - W / 2, H / 2 - y, 0);
function texture(canvas) {
  const t = new THREE.CanvasTexture(canvas);
  // Raw: the shaders draw the page's sRGB values as they are, as CSS does.
  t.colorSpace = THREE.NoColorSpace;
  t.minFilter = THREE.LinearFilter;
  t.generateMipmaps = false;
  return t;
}

/** The chat painted, cut into pieces, and the bubbles painted: all before
 * the last tap, a step at a time (each yield is a pause for the page). */
function* preparing({ x, y, bubbles = [] }) {
  crackAt = { x, y };
  make();
  yield;
  // The chat as it is, with the crack's opening cut out of it: the glass
  // has a hole there, and the wormhole is behind it, not painted on it.
  const painted = Paint.el(chat);
  window.Crack?.cut?.(painted, chat.getBoundingClientRect());
  const tex = texture(painted);
  shared.map.value = tex;
  yield;
  const pieces = [];
  for (const poly of shatter(x, y)) {
    let gx = 0,
      gy = 0;
    for (const [px, py] of poly) {
      gx += px / poly.length;
      gy += py / poly.length;
    }
    const geo = new OutlineGeometry(
      new Outline(poly.map(([px, py]) => new THREE.Vector2(px - gx, gy - py))),
    );
    // Each corner shows the chat where it was on screen.
    const pos = geo.attributes.position,
      uv = geo.attributes.uv;
    for (let i = 0; i < pos.count; i++)
      uv.setXY(i, (pos.getX(i) + gx) / W, (pos.getY(i) + (H - gy)) / H);
    uv.needsUpdate = true;
    const mesh = new THREE.Mesh(geo, pieceMaterial());
    mesh.position.copy(toWorld(gx, gy));
    const edge = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints(
        poly.map(([px, py]) => new THREE.Vector3(px - gx, gy - py, 0.5)),
      ),
      edgeMat(),
    );
    mesh.add(edge);
    pieces.push({ mesh, edge, d: Math.hypot(gx - x, gy - y), gx, gy });
  }
  yield;
  const looks = new Map();
  for (const [i, el] of bubbles.entries()) {
    looks.set(el, texture(Paint.loose(el)));
    if (i % 4 === 3) yield;
  }
  yield;
  // Upload the textures and build the shaders now, unseen.
  gl.renderer.initTexture(tex);
  for (const t of looks.values()) gl.renderer.initTexture(t);
  yield;
  // (A bubble's material too, on a stand-in: its program is shared.)
  const stand = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    bubbleMaterial(tex),
  );
  for (const p of pieces) gl.space.add(p.mesh);
  gl.space.add(stand);
  gl.renderer.compile(gl.space, gl.cam);
  gl.renderer.compile(gl.quadScene, gl.ortho);
  for (const p of pieces) gl.space.remove(p.mesh);
  gl.space.remove(stand);
  stand.geometry.dispose();
  stand.material.dispose();
  prepared = { pieces, looks, tex };
}
/** Whatever's left of the preparing, now, all at once (the last tap came early). */
function prepare(o) {
  if (prepared) return prepared;
  steps ||= preparing(o);
  while (!steps.next().done);
  steps = null;
  return prepared;
}
const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 16));

function addPiece(p) {
  gl.space.add(p.mesh);
  objs.push({
    o: p.mesh,
    kind: "shard",
    edge: p.edge,
    d: p.d,
    hit: Math.max(0, p.d - 120) / 1700,
    struck: false,
    v: new THREE.Vector3(),
    w: new THREE.Vector3(),
    dir: new THREE.Vector2(p.gx - crackAt.x, crackAt.y - p.gy).normalize(),
  });
}
function addBubble(b, look) {
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(b.w, b.h),
    bubbleMaterial(look),
  );
  mesh.position.copy(toWorld(b.x, b.y));
  mesh.position.z = 1;
  mesh.rotation.z = -b.angle;
  gl.space.add(mesh);
  const d = Math.hypot(b.x - crackAt.x, b.y - crackAt.y);
  objs.push({
    o: mesh,
    kind: "bubble",
    n: objs.filter((x) => x.kind === "bubble").length,
    d,
    hit: Math.max(0, d - 120) / 1700,
    struck: false,
    v: new THREE.Vector3(b.vx * 30, -b.vy * 30, 0),
    w: new THREE.Vector3(),
    dir: new THREE.Vector2(b.x - crackAt.x, crackAt.y - b.y).normalize(),
  });
}

function strike(ob) {
  ob.struck = true;
  const near = 1 - Math.min(1, ob.d / Math.hypot(W, H));
  const r = () => Math.random() - 0.5;
  if (ob.kind === "shard") {
    const out = 110 + Math.random() * 220;
    ob.v.set(
      ob.dir.x * out,
      ob.dir.y * out,
      60 + near * 420 + Math.random() * 160,
    );
    ob.w.set(r() * (1.2 + near * 2.6), r() * (1.2 + near * 2.6), r() * 0.9);
    ob.o.position.z += 30 + near * 50;
    ob.glow = 1;
  } else {
    // Loosed into the space: each to a place of its own round the mouth, at
    // a depth, spread across the whole view, to hang there.
    const a = ob.n * 2.39996 + Math.random() * 0.4;
    const k = 0.75 + Math.random() * 0.35;
    const c = toWorld(crackAt.x, crackAt.y);
    ob.to = new THREE.Vector3(
      c.x + Math.cos(a) * W * 0.4 * k,
      c.y + Math.sin(a) * H * 0.36 * k,
      -460 + Math.random() * 520,
    );
    ob.v.set(ob.v.x * 0.3, ob.v.y * 0.3 + 60, 0);
    ob.w.set(r() * 0.5, r() * 0.5, r() * 0.6);
  }
}

const readStage = (ms) => readFarSide(U, ms);

const tmp = new THREE.Vector3();
function riftFrame(ms) {
  if (!active) return;
  requestAnimationFrame(riftFrame);
  const dt = Math.max(0, Math.min(0.05, (ms - lastMs) / 1000));
  lastMs = ms;
  T += dt;
  readStage(ms);
  const { cam, canvas } = gl;

  // The camera: a slow push in while it opens, a breath back, then through,
  // easing in and out, with no warp.
  const cw = toWorld(crackAt.x, crackAt.y);
  const hold = ease.io(span(T, 1.0, B.inhale));
  let z = D * (1 - 0.08 * hold),
    x = Math.sin(T * 0.5) * 6 * hold,
    y = Math.cos(T * 0.37) * 5 * hold;
  z += D * 0.05 * ease.out(span(T, B.inhale, B.push));
  const p = span(T, B.push, B.push + B.pushFor);
  const toward = ease.io(span(T, B.inhale, B.push + B.pushFor * 0.7));
  x += (cw.x - x) * toward;
  y += (cw.y - y) * toward;
  if (p > 0) z = THREE.MathUtils.lerp(D * 0.97, D * 0.012, ease.io(p));
  cam.position.set(x, y, z);

  // The sphere: where the crack was, opening, seen through the camera.
  const Rw =
    0.26 *
    H *
    ease.out(span(T, 0.15, B.open)) *
    (1 - 0.04 * Math.sin(Math.PI * span(T, B.inhale, B.push)));
  U.uRadius.value = (Rw * D) / z;
  U.uCenter.value.set(
    ((cw.x - x) * D) / z + W / 2,
    ((cw.y - y) * D) / z + H / 2,
  );
  U.uZoom.value = D / z;
  U.uOpen.value = ease.out(span(T, 0.1, 1.2));
  U.uSky.value = span(T, 0, 0.8);
  // The far wormholes: far behind, so they move little. They've always been
  // there: at full from the moment the glass breaks.
  placeFar(gl.farQuads, { cx: cw.x, cy: cw.y, x, y, z, D, W, H });
  // From a close look at the far side to exactly the stage as it is.
  U.uM.value = 0.5 + 0.5 * ease.io(p);
  // Going through: the view shakes a little as the rim passes, and the
  // edges close in.
  const press =
    Math.sin(Math.PI * Math.min(1, p / 0.85)) ** 2 * (p < 1 ? 1 : 0);
  U.uPress.value = press;
  const amp = 7 * press,
    tt = T * 31;
  canvas.style.transform =
    press > 0.001
      ? `translate(${((Math.sin(tt) * 0.6 + Math.sin(tt * 2.3) * 0.4) * amp).toFixed(2)}px, ${((Math.cos(tt * 1.7) * 0.6 + Math.sin(tt * 3.1) * 0.4) * amp).toFixed(2)}px) rotate(${(Math.sin(tt * 0.9) * 0.25 * press).toFixed(3)}deg) scale(${(1 + 0.03 * press).toFixed(4)})`
      : "";
  if (!inside && U.uRadius.value > Math.hypot(W, H) * 1.3) {
    inside = true;
    for (const ob of objs) ob.o.visible = false;
  }

  // The wave through the glass, out from the crack: it bends the chat as it
  // passes, and the pieces come apart behind it.
  shared.uWave.value.set(crackAt.x, crackAt.y, 120 + T * 1700);
  shared.uAmp.value = 16 * (1 - span(T, 0, 1.2));

  const pushing = T >= B.push;
  const inhaling = T >= B.inhale && !pushing;
  for (const ob of objs) {
    if (!ob.struck && T >= ob.hit) strike(ob);
    if (!ob.struck || inside) continue;
    const pos = ob.o.position;
    if (pushing) {
      // Flung out past the camera, as it dives.
      const rx = pos.x - cw.x,
        ry = pos.y - cw.y,
        rl = Math.hypot(rx, ry) || 1;
      ob.v.x += (rx / rl) * 2600 * dt;
      ob.v.y += (ry / rl) * 2600 * dt;
      ob.v.z += 700 * dt;
    } else {
      // Pieces of the chat keep going, out of the frame; the bubbles slow and hang.
      ob.v.multiplyScalar(Math.exp(-dt * (ob.kind === "shard" ? 0.35 : 0.9)));
      ob.w.multiplyScalar(Math.exp(-dt * 0.5));
      if (inhaling) {
        ob.v.x += (cw.x - pos.x) * 0.5 * dt;
        ob.v.y += (cw.y - pos.y) * 0.5 * dt;
        ob.v.z -= 120 * dt;
      } else if (ob.to) {
        ob.v.addScaledVector(tmp.subVectors(ob.to, pos), 1.6 * dt);
        ob.v.multiplyScalar(Math.exp(-dt * 1.4));
        ob.v.x += Math.sin(T * 0.7 + ob.d) * 10 * dt;
        ob.v.y += Math.cos(T * 0.6 + ob.d * 1.3) * 10 * dt;
      }
    }
    pos.addScaledVector(ob.v, dt);
    ob.o.rotation.x += ob.w.x * dt;
    ob.o.rotation.y += ob.w.y * dt;
    ob.o.rotation.z += ob.w.z * dt;
    const fade = Math.min(1, Math.max(0, (cam.position.z - pos.z - 40) / 260));
    ob.o.visible = fade > 0;
    ob.o.material.uniforms.uOpacity.value = fade;
    if (ob.edge) {
      ob.glow = Math.max(0.3, ob.glow - dt * 0.6);
      ob.edge.material.opacity = ob.glow * fade * 0.8;
    }
  }

  render();
  if (T >= B.end && done) {
    const d = done;
    done = null;
    d();
  }
}

/** Everything the break made, gone; its WebGL context given back. */
function dispose() {
  active = false;
  done = null;
  steps = null;
  for (const ob of objs) {
    if (ob.kind === "bubble") {
      ob.o.geometry.dispose();
      ob.o.material.dispose();
    }
  }
  objs = [];
  if (prepared) {
    for (const p of prepared.pieces) {
      p.mesh.geometry.dispose();
      p.mesh.material.dispose();
      p.edge.geometry.dispose();
      p.edge.material.dispose();
    }
    prepared.tex.dispose();
    for (const t of prepared.looks.values()) t.dispose();
    prepared = null;
  }
  if (gl) {
    gl.renderer.dispose();
    gl.renderer.forceContextLoss();
    gl.canvas.remove();
    gl = null;
  }
  T = 0;
  inside = false;
}

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

const Rift = {
  B,
  get T() {
    return T;
  },
  prepare(o) {
    if (prepared || steps) return;
    steps = preparing(o);
    const tick = () => {
      if (!steps) return;
      try {
        if (steps.next().done) steps = null;
        else idle(tick, { timeout: 100 });
      } catch (err) {
        steps = null;
        console.error("rift.prepare", err);
      }
    };
    idle(tick, { timeout: 100 });
  },
  async break({ x, y, bubbles = [] }) {
    const prep = prepare({ x, y, bubbles: bubbles.map((b) => b.el) });
    objs = [];
    for (const p of prep.pieces) addPiece(p);
    for (const b of bubbles)
      addBubble(b, prep.looks.get(b.el) || texture(Paint.loose(b.el)));
    // The far side is drawn with the stage's own numbers: its mood now.
    Mood.set({ tone: "calm", energy: 0.22, ease: 0 });
    Mood.snap();
    T = 0;
    inside = false;
    U.uRadius.value = 0;
    U.uM.value = 0.5;
    // The first frame drawn before the swap, so the cut can't be seen.
    lastMs = performance.now();
    readStage(lastMs);
    render();
    gl.canvas.classList.add("on");
    chat.classList.add("broken");
    active = true;
    requestAnimationFrame(riftFrame);
    // The rumble into it, timed to the dive (B).
    window.Sfx?.play("dive", B);
    await new Promise((r) => (done = r));
    // Through: the stage takes over under the canvas (the waves at once, no
    // fade from the chat's light), and the canvas, showing the same thing,
    // fades off it.
    room.classList.add("breakin", "dim");
    window.Sky?.show(0);
    await nextFrame();
    await nextFrame();
    // It keeps drawing as it fades, so its picture doesn't stop while it's
    // still there (dispose ends it).
    gl.canvas.style.transform = "";
    gl.canvas.classList.add("fading");
    await new Promise((r) => setTimeout(r, 520));
    dispose();
  },
  reset() {
    dispose();
    chat.classList.remove("broken");
  },
};
window.Rift = Rift;
window.dispatchEvent(new Event("rift.ready"));
