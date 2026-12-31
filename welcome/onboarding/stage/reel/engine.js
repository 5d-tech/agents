// The reel's engine: one WebGLRenderer for every scene, post-processing,
// the cut between scenes, the clock, the blob (a mesh in the scenes, the
// kit's Pr in between), the DOM that rides on the scenes (labels, panels),
// the stills for the finale's wall, and frame timings. The contract a scene
// keeps is at the top of reel.js.
import {
  BloomEffect,
  ChromaticAberrationEffect,
  EffectComposer,
  EffectPass,
  NoiseEffect,
  Pass,
  RenderPass,
  ToneMappingEffect,
  ToneMappingMode,
  VignetteEffect,
} from "postprocessing";
import * as THREE from "three";
import { BlobMesh } from "./blob.js";
import { clamp, ease, fromScreen, toScreen, unitsPerPx } from "./kit.js";

// ─── The cut: the scene going out is drawn to a target of its own, and an
// iris from a point (the blob, mostly) opens onto the one coming in, with a
// thin rim of light at its edge. With no scene on one side, that side is
// see-through: the waves under the reel.
// Other kinds of cut (uMode): 1 "over", the scene going out drawn over the
// one coming in by its own alpha (it takes itself away: the storybook's
// page turning); 2 "whip", a whip pan from one to the other along uDir,
// blurred along it by its speed; 3 "leak", a light leak that burns across
// and hides the change at its brightest; 4 "wash", the old scene washed off
// from the bottom by a soft, wavy edge (back to the waves).
const CUT_FRAG = /* glsl */ `
uniform sampler2D tCur;
uniform sampler2D tPrev;
uniform vec2 uCentre, uDir;
uniform float uR, uSoft, uAspect, uRim, uPrev, uCur, uInvert, uMode, uK, uTime;
uniform vec3 uRimColor;
varying vec2 vUv;
vec4 cur(vec2 uv) { return uCur > 0.5 ? texture2D(tCur, uv) : vec4(0.0); }
vec4 prev(vec2 uv) { return uPrev > 0.5 ? texture2D(tPrev, uv) : vec4(0.0); }
float h21(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  if (uMode > 0.5 && uMode < 1.5) {
    vec4 p = prev(vUv);
    gl_FragColor = p + cur(vUv) * (1.0 - p.a);
    return;
  }
  if (uMode > 1.5 && uMode < 2.5) {
    // the frame pans by one screen along uDir; both scenes on one strip
    float k = uK;
    float speed = sin(3.14159265 * k);
    vec2 dir = uDir;
    vec4 c = vec4(0.0);
    float j = h21(gl_FragCoord.xy) - 0.5;
    for (int i = 0; i < 12; i++) {
      float o = (float(i) + j) / 11.0 - 0.5;
      vec2 uv = vUv + dir * (k + o * 0.16 * speed);
      // past the edge of the old frame is the new one
      vec2 q = uv - dir;
      bool inPrev = all(greaterThanEqual(uv, vec2(0.0))) && all(lessThanEqual(uv, vec2(1.0)));
      c += inPrev ? prev(uv) : cur(clamp(q, 0.0, 1.0));
    }
    gl_FragColor = c / 12.0;
    return;
  }
  if (uMode > 2.5 && uMode < 3.5) {
    float k = uK;
    // a warm leak sweeping in from the side, brightest at the change
    float x = vUv.x * uAspect;
    float band = exp(-pow((x - mix(-0.6, uAspect + 0.6, k)) / (0.55 * uAspect), 2.0));
    float glow = sin(3.14159265 * k);
    vec3 leak = mix(vec3(3.2, 1.1, 0.35), vec3(3.4, 2.3, 1.0), vUv.y) * band * glow * 1.4 + vec3(1.6, 0.8, 0.4) * glow * glow * 0.9;
    float m = smoothstep(0.42, 0.58, k + (band - 0.5) * 0.1);
    vec4 c = mix(prev(vUv), cur(vUv), m);
    c.rgb += leak * max(c.a, 0.6 * glow);
    c.a = max(c.a, clamp(length(leak) * 0.3, 0.0, 1.0) * glow);
    gl_FragColor = c;
    return;
  }
  if (uMode > 3.5) {
    float edge = uK * 1.3 - 0.15 + 0.035 * sin(vUv.x * 9.0 + uTime * 2.0) + 0.02 * sin(vUv.x * 23.0 - uTime * 3.0);
    float m = smoothstep(edge - 0.08, edge, vUv.y);
    vec4 c = mix(cur(vUv), prev(vUv + vec2(0.0, (1.0 - m) * 0.03)), m);
    // a little foam of light at the edge
    c.rgb += vec3(1.2, 1.4, 1.5) * exp(-pow((vUv.y - edge + 0.04) / 0.012, 2.0)) * sin(3.14159265 * uK) * 0.12;
    gl_FragColor = c;
    return;
  }
  vec4 cu = cur(vUv);
  vec4 pr = prev(vUv);
  float d = length((vUv - uCentre) * vec2(uAspect, 1.0));
  // 1 outside the iris; with uInvert, the old scene is inside (closing)
  float m = smoothstep(uR - uSoft, uR, d);
  vec4 c = uInvert > 0.5 ? mix(pr, cu, m) : mix(cu, pr, m);
  float rim = exp(-pow((d - uR + uSoft * 0.5) / 0.006, 2.0)) * uRim + exp(-pow((d - uR + uSoft * 0.5) / 0.03, 2.0)) * uRim * 0.12;
  c.rgb += uRimColor * rim;
  gl_FragColor = c;
}`;
const FULL_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 1.0, 1.0);
}`;

const CUT_MODES = { iris: 0, over: 1, whip: 2, leak: 3, wash: 4 };

// The blob on top of a cut: drawn after the cut has mixed the two scenes, so
// a whip pan or a leak never carries it off or hides it (before the bloom
// and grain, so it still glows like the rest). Its own scene, the incoming
// scene's camera.
class BlobPass extends Pass {
  constructor() {
    super("BlobPass");
    this.needsSwap = false;
    this.scene = new THREE.Scene();
    this.camera = null;
  }
  render(renderer, inputBuffer) {
    if (!this.camera) return;
    renderer.setRenderTarget(this.renderToScreen ? null : inputBuffer);
    renderer.clearDepth();
    renderer.render(this.scene, this.camera);
  }
}

class CutPass extends Pass {
  constructor() {
    super("CutPass");
    this.needsSwap = true;
    this.u = {
      tCur: { value: null },
      tPrev: { value: null },
      uCentre: { value: new THREE.Vector2(0.5, 0.5) },
      uR: { value: 0 },
      uSoft: { value: 0.06 },
      uAspect: { value: 1 },
      uRim: { value: 0 },
      uPrev: { value: 1 },
      uCur: { value: 1 },
      uInvert: { value: 0 },
      uRimColor: { value: new THREE.Color(1, 1, 1) },
      uDir: { value: new THREE.Vector2(1, 0) },
      uMode: { value: 0 },
      uK: { value: 0 },
      uTime: { value: 0 },
    };
    this.fullscreenMaterial = new THREE.ShaderMaterial({
      uniforms: this.u,
      vertexShader: FULL_VERT,
      fragmentShader: CUT_FRAG,
      depthTest: false,
      depthWrite: false,
    });
    this.rt = null;
    this.from = null; // { scene, camera } or null (see-through)
    this.samples = 4;
    this.enabled = false;
  }
  setSize(w, h) {
    if (!this.rt) {
      this.rt = new THREE.WebGLRenderTarget(w, h, {
        type: THREE.HalfFloatType,
        samples: this.samples,
        depthBuffer: true,
      });
    } else this.rt.setSize(w, h);
    this.u.uAspect.value = w / h;
  }
  render(renderer, inputBuffer, outputBuffer) {
    const u = this.u;
    u.tCur.value = inputBuffer.texture;
    u.uPrev.value = this.from ? 1 : 0;
    if (this.from) {
      renderer.setRenderTarget(this.rt);
      renderer.setClearColor(0x000000, 0);
      renderer.clear();
      renderer.render(this.from.scene, this.from.camera);
      u.tPrev.value = this.rt.texture;
    }
    renderer.setRenderTarget(this.renderToScreen ? null : outputBuffer);
    renderer.render(this.scene, this.camera);
  }
}

/** The engine. `host` is #reel. */
// A scene's sounds (scene.sounds(seg): [[seconds, cue, opts], …]), each
// played as the scene's clock passes it; one that's long past (a dropped
// frame, a slow tab) isn't played late.
function hear(seg, t) {
  const S = window.Sfx;
  if (!S || !seg.scene.sounds) return;
  seg.heard ??= {
    i: 0,
    list: seg.scene.sounds(seg).sort((a, b) => a[0] - b[0]),
  };
  const h = seg.heard;
  while (h.i < h.list.length && h.list[h.i][0] <= t) {
    const [when, cue, opts] = h.list[h.i++];
    if (t - when < 0.3) S.play(cue, opts);
  }
}

export function createEngine(host) {
  const room = document.getElementById("room");
  const W = () => room.clientWidth || innerWidth;
  const H = () => room.clientHeight || innerHeight;

  let renderer = null,
    composer = null,
    renderPass = null,
    cutPass = null,
    blobPass = null,
    caPass = null,
    bloom = null,
    ca = null,
    noise = null;
  const empty = {
    scene: new THREE.Scene(),
    camera: new THREE.PerspectiveCamera(),
  };

  // ─── The DOM that rides on the scenes ───
  const ui = document.createElement("div");
  ui.className = "reel-ui";
  const items = new Set(); // { el, at: Vector3 | {x, y}, cam: () => camera, dx, dy, pop, born, … }

  function setup() {
    if (renderer) return;
    renderer = new THREE.WebGLRenderer({
      antialias: false, // the composer multisamples
      alpha: true,
      premultipliedAlpha: true,
      powerPreference: "high-performance",
      stencil: false,
      depth: false,
    });
    // No error check after each shader links: it waits for the link on the
    // main thread, which undoes compiling ahead (a frozen frame per shader).
    renderer.debug.checkShaderErrors = false;
    renderer.setPixelRatio(devicePixelRatio || 1);
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;
    // (on from the start, so no scene's shaders compile twice: lights that
    // cast no shadows cost nothing)
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.domElement.className = "reel-gl";
    renderer.domElement.setAttribute("aria-hidden", "true");
    host.append(renderer.domElement, ui);
    // Multisampling at a pixel ratio of 2 costs more than the rest of the
    // frame on an M1 (measured: crossword p50 25 ms with 2×, 16.7 with none),
    // and its pixels are small enough not to need it; at 1×, 4×.
    const samples = window.REEL_MSAA ?? ((devicePixelRatio || 1) > 1.5 ? 0 : 4);
    composer = new EffectComposer(renderer, {
      frameBufferType: THREE.HalfFloatType,
      multisampling: samples,
    });
    renderPass = new RenderPass(empty.scene, empty.camera);
    cutPass = new CutPass();
    cutPass.samples = samples;
    ca = new ChromaticAberrationEffect({
      offset: new THREE.Vector2(0, 0),
      radialModulation: true,
      modulationOffset: 0.15,
    });
    caPass = new EffectPass(empty.camera, ca);
    caPass.enabled = false;
    bloom = new BloomEffect({
      mipmapBlur: true,
      luminanceThreshold: 1.0,
      luminanceSmoothing: 0.3,
      intensity: 0.85,
      radius: 0.68,
    });
    noise = new NoiseEffect({ premultiply: true });
    noise.blendMode.opacity.value = 0.22;
    const tone = new ToneMappingEffect({ mode: ToneMappingMode.NEUTRAL });
    const vignette = new VignetteEffect({ offset: 0.3, darkness: 0.42 });
    composer.addPass(renderPass);
    composer.addPass(cutPass);
    blobPass = new BlobPass();
    blobPass.enabled = false;
    composer.addPass(blobPass);
    composer.addPass(caPass);
    composer.addPass(
      new EffectPass(empty.camera, bloom, tone, vignette, noise),
    );
    resize();
    addEventListener("resize", resize);
  }
  function resize() {
    if (!renderer) return;
    renderer.setPixelRatio(devicePixelRatio || 1);
    composer.setSize(W(), H());
    for (const s of R.scenes) s.resize?.(W(), H(), R);
  }

  // ─── The blob: a mesh in a scene, or the kit's Pr between them ───
  const blob = new BlobMesh();
  // its screen position and radius (CSS px), and its speed (px a second)
  const bs = { x: 0, y: 0, r: 40, vx: 0, vy: 0 };
  let blobMode = "pr";
  let meshIn = 0; // the mesh's fade, while Pr fades the other way
  /** The mesh stands in for Pr from now (the scene has placed it), or Pr
   * comes back where the mesh is. */
  function setBlob(mode) {
    if (mode === blobMode) return;
    blobMode = mode;
    const P = window.Pr;
    if (mode === "mesh") P.show(false);
    else {
      P.at(bs.x / W(), bs.y / H(), (bs.r * 200) / 62, 1);
      P.snap();
      // it carries on as it was moving, not from a standstill
      P.fling?.(bs.vx, bs.vy);
      P.show(true);
    }
  }
  function syncBlob(dt, cam) {
    const P = window.Pr;
    if (blobMode === "mesh" && cam && blob.group.parent) {
      meshIn = Math.min(1, meshIn + dt / 0.3);
      blob.group.updateWorldMatrix(true, false);
      const c = blob.group.getWorldPosition(new THREE.Vector3());
      const s = toScreen(c, cam, W(), H());
      if (dt > 0 && meshIn > 0) {
        const e = 1 - 0.002 ** dt;
        bs.vx += ((s.x - bs.x) / dt - bs.vx) * e;
        bs.vy += ((s.y - bs.y) / dt - bs.vy) * e;
      }
      bs.x = s.x;
      bs.y = s.y;
      bs.r = blob.radius / unitsPerPx(cam, Math.max(1e-6, s.z), H());
      // Pr, hidden, keeps the mesh's place, so the blob's words ride with it
      P.drive(bs.x / W(), bs.y / H(), 1);
      P.resize((bs.r * 200) / 62);
    } else {
      meshIn = Math.max(0, meshIn - dt / 0.3);
      bs.x = P.sx;
      bs.y = P.sy;
      bs.r = P.sr || 40;
    }
    blob.fade = meshIn;
  }

  // ─── Panels and labels ───
  /** A panel that pops out of the blob and settles at `at`: a world point
   * (with `cam`, the camera that sees it) or a screen point {x, y} (CSS px),
   * then rides there. `dx`, `dy` offset it on screen. */
  function tag(
    html,
    { at, cam, dx = 0, dy = 0, hue = 150, cls = "", from = null } = {},
  ) {
    const el = document.createElement("div");
    el.className = `reel-tag ${cls}`.trim();
    el.style.setProperty("--th", hue);
    el.innerHTML = html;
    ui.append(el);
    const it = {
      owner: R.cur,
      el,
      at,
      cam,
      dx,
      dy,
      born: R.now,
      kind: "tag",
      from: from ?? { x: bs.x, y: bs.y },
      w: el.offsetWidth,
      h: el.offsetHeight,
    };
    items.add(it);
    return {
      el,
      set(h) {
        el.innerHTML = h;
        it.w = el.offsetWidth;
        it.h = el.offsetHeight;
        el.classList.remove("tick");
        void el.offsetWidth;
        el.classList.add("tick");
      },
      off: () => drop(it),
      it,
    };
  }
  /** A label on the map (real text, in the scene's face), at a world point. */
  function label(
    html,
    at,
    cam,
    { cls = "", dx = 0, dy = 0, show = () => 1 } = {},
  ) {
    const el = document.createElement("div");
    el.className = `reel-label ${cls}`.trim();
    el.innerHTML = html;
    ui.append(el);
    const it = {
      owner: R.cur,
      el,
      at,
      cam,
      dx,
      dy,
      show,
      kind: "label",
      w: el.offsetWidth,
      h: el.offsetHeight,
      op: -1,
    };
    items.add(it);
    return { el, off: () => drop(it), it };
  }
  function drop(it) {
    if (!items.has(it)) return;
    items.delete(it);
    it.el.classList.add("off");
    setTimeout(() => it.el.remove(), 500);
  }
  function clearUi() {
    for (const it of items) drop(it);
  }
  const sp = { x: 0, y: 0, z: 0 };
  function placeUi() {
    const w = W(),
      h = H();
    // a whip pan carries the words of the scene coming in with it
    const pan = { x: 0, y: 0 };
    const c = R.cut;
    if (c?.mode === "whip" && R.now < c.t0 + c.dur) {
      const kk = 1 - ease.inOut(clamp((R.now - c.t0) / c.dur));
      pan.x = (c.dir?.[0] ?? 1) * kk * w;
      pan.y = -(c.dir?.[1] ?? 0) * kk * h;
    }
    for (const it of items) {
      let x, y;
      if (it.at?.isVector3) {
        const cam = it.cam?.();
        if (!cam) continue;
        toScreen(it.at, cam, w, h, sp);
        if (sp.z <= 0) {
          it.el.style.opacity = "0";
          continue;
        }
        x = sp.x;
        y = sp.y;
      } else if (it.at) {
        x = it.at.x;
        y = it.at.y;
      } else continue;
      x += it.dx + (it.owner === R.cur ? pan.x : 0);
      y += it.dy + (it.owner === R.cur ? pan.y : 0);
      if (it.kind === "tag") {
        // out of the blob, over half a second, with a little overshoot
        const kk = clamp((R.now - it.born) / 0.55);
        const e = ease.pop(kk);
        const px = it.from.x + (x - it.from.x) * e,
          py = it.from.y + (y - it.from.y) * e;
        const s = 0.35 + 0.65 * ease.out(kk);
        it.el.style.opacity = String(Math.min(1, kk * 4));
        it.el.style.transform = `translate3d(${(px - it.w / 2).toFixed(1)}px, ${(py - it.h / 2).toFixed(1)}px, 0) scale(${s.toFixed(3)})`;
      } else {
        const o = clamp(it.show(sp.z));
        if (Math.abs(o - it.op) > 0.004) {
          it.el.style.opacity = o.toFixed(3);
          it.op = o;
        }
        it.el.style.transform = `translate3d(${(x - it.w / 2).toFixed(1)}px, ${(y - it.h / 2).toFixed(1)}px, 0)`;
      }
    }
  }

  // ─── The stills for the finale's wall ───
  // On a phone, no bigger than the wall shows them: twelve at full size are
  // over 100 MB.
  const STILL_W = 600;
  const shots = []; // { cat, bitmap, texts, w, h, canvas }
  function capture(seg) {
    const cv = renderer.domElement;
    const dpr = cv.width / W();
    // the text riding on the scene, drawn into the still as text
    const texts = [];
    for (const it of items) {
      const st = getComputedStyle(it.el);
      if (Number(st.opacity) < 0.05) continue;
      const r = it.el.getBoundingClientRect();
      const hr = host.getBoundingClientRect();
      texts.push({
        kind: it.kind,
        text: it.el.innerText,
        x: r.left - hr.left,
        y: r.top - hr.top,
        w: r.width,
        h: r.height,
        font: st.font,
        color: st.color,
        bg: st.backgroundColor,
        ls: st.letterSpacing,
      });
    }
    const shot = {
      cat: seg.scene.cat,
      id: seg.scene.id,
      bitmap: null,
      texts,
      w: cv.width,
      h: cv.height,
      dpr,
      canvas: null,
    };
    shots.push(shot);
    const small = Math.min(1, STILL_W / cv.width);
    if (R.lean && small < 1) {
      // (in the frame's own task, while its picture is still there)
      const still = document.createElement("canvas");
      still.width = shot.w = Math.round(cv.width * small);
      still.height = shot.h = Math.round(cv.height * small);
      still.getContext("2d").drawImage(cv, 0, 0, still.width, still.height);
      shot.dpr = dpr * small;
      shot.bitmap = still;
    } else createImageBitmap(cv).then((b) => (shot.bitmap = b));
  }
  function shotCanvas(s) {
    if (s.canvas || !s.bitmap) return s.canvas;
    const cv = document.createElement("canvas");
    cv.width = s.w;
    cv.height = s.h;
    const g = cv.getContext("2d");
    g.drawImage(s.bitmap, 0, 0);
    if (s.bitmap instanceof HTMLCanvasElement)
      s.bitmap.width = s.bitmap.height = 1; // (its copy is all that's needed)
    g.scale(s.dpr, s.dpr);
    for (const t of s.texts) {
      if (t.kind === "tag") {
        g.fillStyle = t.bg;
        g.beginPath();
        g.roundRect(t.x, t.y, t.w, t.h, 14);
        g.fill();
      }
      g.font = t.font;
      g.fillStyle = t.color;
      g.textBaseline = "middle";
      g.textAlign = "center";
      try {
        g.letterSpacing = t.ls === "normal" ? "0px" : t.ls;
      } catch {}
      const lines = t.text.split("\n").filter(Boolean);
      lines.forEach((ln, i) => {
        g.fillText(ln, t.x + t.w / 2, t.y + (t.h * (i + 0.5)) / lines.length);
      });
    }
    s.canvas = cv;
    return cv;
  }

  // ─── Frame timings, per scene ───
  const stats = {};
  let gpuQ = null,
    gpuExt = null;
  // One scene's numbers, made the first time it's measured.
  function statsOf(id) {
    let s = stats[id];
    if (!s) {
      s = { frames: 0, sum: 0, worst: 0, over20: 0, gpu: [], dts: [] };
      stats[id] = s;
    }
    return s;
  }
  function stat(id, ms) {
    const s = statsOf(id);
    s.frames++;
    s.sum += ms;
    s.worst = Math.max(s.worst, ms);
    if (ms > 20) s.over20++;
    s.dts.push(ms);
  }
  function gpuBegin() {
    if (!R.measureGpu) return;
    const gl = renderer.getContext();
    gpuExt ||= gl.getExtension("EXT_disjoint_timer_query_webgl2");
    if (!gpuExt || gpuQ) return;
    gpuQ = { q: gl.createQuery(), id: R.cur?.scene.id };
    gl.beginQuery(gpuExt.TIME_ELAPSED_EXT, gpuQ.q);
  }
  const pending = [];
  function gpuEnd() {
    if (!gpuQ) return;
    const gl = renderer.getContext();
    gl.endQuery(gpuExt.TIME_ELAPSED_EXT);
    pending.push(gpuQ);
    gpuQ = null;
    for (let i = pending.length - 1; i >= 0; i--) {
      const p = pending[i];
      if (!gl.getQueryParameter(p.q, gl.QUERY_RESULT_AVAILABLE)) continue;
      if (!gl.getParameter(gpuExt.GPU_DISJOINT_EXT) && p.id)
        statsOf(p.id).gpu.push(
          gl.getQueryParameter(p.q, gl.QUERY_RESULT) / 1e6,
        );
      gl.deleteQuery(p.q);
      pending.splice(i, 1);
    }
  }

  // ─── The clock and the play ───
  // Reel time: seconds since play began, at R.rate (tests speed it up). A
  // frame moves it on at most MAX_STEP: after a hitch the reel runs a little
  // late rather than jump, since a jump can pass a whole flash, which then
  // never draws and leaves no still for the wall.
  const MAX_STEP = 0.2;
  let t0 = 0,
    base = 0,
    last = 0,
    playing = null,
    raf = 0;
  const clock = () => {
    const now = performance.now() / 1000;
    const T = base + (now - t0) * R.rate;
    // held (a test or a tool looking at one moment): time stands still there
    if (R.holdAt != null && T >= R.holdAt) {
      base = R.holdAt;
      t0 = now;
      R.held = true;
      return base;
    }
    R.held = false;
    if (T - last > MAX_STEP) {
      base = last + MAX_STEP;
      t0 = now;
      return base;
    }
    return T;
  };
  /** Lets time run again after a hold. */
  function resume() {
    base = R.now;
    t0 = performance.now() / 1000;
    R.holdAt = null;
  }

  /** Plays a list of segments: [{ scene, start, dur, cut }] (seconds of
   * reel time; see reel.js). Resolves when the last one ends. */
  function play(segs) {
    setup();
    stop();
    for (const k of Object.keys(stats)) delete stats[k];
    shots.length = 0;
    t0 = performance.now() / 1000;
    base = 0;
    last = 0;
    R.now = 0;
    ready.clear();
    host.classList.add("on");
    return new Promise((resolve) => {
      playing = {
        segs,
        resolve,
        cur: null,
        prev: null,
        cutEnd: 0,
        cutCfg: null,
        ended: false,
        shot: new Set(),
      };
      raf = requestAnimationFrame(frame);
    });
  }
  // The room under the reel: covered while a scene fills it (world.js and
  // arrive.js skip their frames; look.css hides their canvases).
  let covered = false;
  function cover(on) {
    if (on === covered) return;
    covered = on;
    document.getElementById("room")?.classList.toggle("covered", on);
  }
  function stop() {
    cancelAnimationFrame(raf);
    cover(false);
    if (!playing) return;
    for (const s of playing.segs)
      if (s.entered && !s.exited) s.scene.exit?.(R, s);
    playing = null;
  }

  // ─── Lean (a phone): only the scene on now and the next one are held ───
  // An iPhone reloads a page that holds too much. So each scene is loaded
  // once the one before it is on, and let go once its cut is over. If one
  // isn't ready by its cut, the reel waits for it.
  const ready = new Set(); // segments whose scene can be cut to
  function bring(seg) {
    if (!R.lean || !seg || ready.has(seg)) return;
    if (!seg.scene.load) {
      ready.add(seg);
      return;
    }
    if (seg.bringing) return;
    seg.bringing = true;
    load(seg.scene)
      .then(() => seg.scene.prime?.(R, seg.text))
      .catch((e) => console.error("reel: could not bring", seg.scene.id, e))
      .then(() => ready.add(seg));
  }
  /** Everything a scene made, given back: its geometry, its materials and
   * their textures and targets, and the canvases those were drawn on. */
  function release(scene) {
    const root = scene.scene;
    if (!root) return;
    if (blob.group.parent === root) root.remove(blob.group);
    const done = new Set();
    const texture = (t) => {
      if (!t?.isTexture || done.has(t)) return;
      done.add(t);
      t.renderTarget?.dispose();
      t.dispose();
      const from = t.source?.data;
      if (from instanceof HTMLCanvasElement) from.width = from.height = 1;
    };
    const material = (m) => {
      if (!m || done.has(m)) return;
      done.add(m);
      for (const v of Object.values(m)) texture(v);
      for (const u of Object.values(m.uniforms ?? {}))
        for (const v of [u?.value].flat()) texture(v);
      m.dispose();
    };
    for (const top of [root, ...(scene.also?.() ?? [])])
      top.traverse((o) => {
        o.geometry?.dispose();
        for (const m of [o.material, o.customDepthMaterial].flat()) material(m);
        if (o.isInstancedMesh || o.isLight) o.dispose?.();
      });
    texture(root.environment);
    texture(root.background);
    scene.scene = null;
    scene.camera = null;
    loads.delete(scene);
  }
  /** The renderer and all it holds, given back, once the reel is over. */
  function shut() {
    if (!renderer || playing) return;
    removeEventListener("resize", resize);
    for (const s of R.scenes) release(s);
    warm?.dispose();
    warm = null;
    chainWarm = false;
    cutPass.rt?.dispose();
    composer.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
    renderer.domElement.remove();
    renderer = composer = null;
    loads.clear();
    ready.clear(); // (it holds the scenes too)
  }

  // Whether a segment draws with the renderer.
  const draws = (seg) => !!seg?.scene.scene;

  function frame() {
    raf = requestAnimationFrame(frame);
    const P = playing;
    if (!P) return;
    let T = clock();
    // (a scene that isn't ready yet: time stands still just before its cut)
    if (R.lean) {
      const next = P.segs.find((s) => !s.entered);
      if (next && T >= next.start && !ready.has(next)) {
        bring(next);
        T = base = Math.max(last, next.start - 1e-3);
        t0 = performance.now() / 1000;
        R.waited += R._lastWall ? performance.now() - R._lastWall : 0;
      }
    }
    const step = Math.max(0, T - last);
    const dt = Math.min(0.05, step);
    const wall = performance.now();
    const frameMs = R._lastWall ? wall - R._lastWall : 16.7;
    R._lastWall = wall;
    last = T;
    R.now = T;
    R.dt = dt;

    // a segment that has started comes in; the one before goes out once
    // its cut is done
    for (const seg of P.segs) {
      if (seg.entered || T < seg.start) continue;
      seg.entered = true;
      const before = P.cur;
      P.prev = before;
      P.cur = seg;
      R.cur = seg;
      const cut = seg.cut || {};
      P.cutCfg = { ...cut, t0: seg.start, dur: cut.dur ?? 0.6 };
      P.cutEnd = seg.start + P.cutCfg.dur;
      // (the scene going out can follow its cut: R.cut.t0, R.cut.dur)
      R.cut = P.cutCfg;
      // what rode on the scene going out leaves as the cut begins
      for (const it of items) if (it.owner === before) drop(it);
      if (seg.scene.blob) setBlob(seg.scene.blob);
      seg.scene.enter?.(R, seg, before);
      // a whip pan between flashes: one soft swish (sound/sfx.js)
      if (cut.mode === "whip") window.Sfx?.play("reel.swish");
      // the next scene's assets load now, a scene ahead
      const next = P.segs[P.segs.indexOf(seg) + 1];
      if (next && !R.lean) load(next.scene);
      // (lean: once the scene before this one is let go, below)
      if (R.lean && !draws(before)) bring(next);
      if (draws(seg) || draws(before)) {
        // where the iris opens from: the blob, unless the cut says
        const c =
          cut.at === "blob" || !cut.at
            ? { x: bs.x, y: bs.y }
            : cut.at instanceof Function
              ? cut.at(R)
              : cut.at;
        cutPass.u.uCentre.value.set(c.x / W(), 1 - c.y / H());
        // it opens from the size of what it opens on (the blob, the ring),
        // so that never leaves the frame
        P.cutCfg.r0 =
          (cut.r0
            ? cut.r0 instanceof Function
              ? cut.r0(R)
              : cut.r0
            : bs.r * 2.2) / H();
        cutPass.u.uRimColor.value.copy(
          cut.rim ?? new THREE.Color(1.6, 1.4, 1.2),
        );
        cutPass.u.uInvert.value = cut.close ? 1 : 0;
        cutPass.u.uMode.value = CUT_MODES[cut.mode ?? "iris"] ?? 0;
        cutPass.u.uDir.value.set(...(cut.dir ?? [1, 0]));
        R.aberrate(cut.ca ?? 0.0022);
      }
    }
    const { cur, prev } = P;
    if (prev && !prev.exited && T >= P.cutEnd) {
      prev.exited = true;
      prev.scene.exit?.(R, prev);
      P.prev = null;
      if (R.lean) {
        release(prev.scene);
        bring(P.segs[P.segs.indexOf(cur) + 1]);
      }
    }
    // updates: the one going out keeps moving through its cut
    if (P.prev && !P.prev.exited)
      P.prev.scene.update?.(T - P.prev.start, dt, R, P.prev);
    if (cur) cur.scene.update?.(T - cur.start, dt, R, cur);
    if (cur) hear(cur, T - cur.start);

    const cam = draws(cur) ? cur.scene.camera : null;
    blob.update(dt, cam || empty.camera);
    blob.opacity = (blob.baseOpacity ?? 1) * blob.fade;
    syncBlob(dt, cam);

    // draw: the current scene, and the one before through the cut
    const inCut = P.prev && !P.prev.exited && (draws(cur) || draws(P.prev));
    // A scene fills the room: what's under it (the waves, the stars) stops
    // drawing and leaves the compositor until it shows again.
    cover(draws(cur) && !inCut && cur.scene.covers !== false);
    if (draws(cur) || inCut) {
      renderer.domElement.style.visibility = "visible";
      renderPass.mainScene = draws(cur) ? cur.scene.scene : empty.scene;
      renderPass.mainCamera = draws(cur) ? cur.scene.camera : empty.camera;
      cutPass.u.uCur.value = draws(cur) ? 1 : 0;
      if (inCut) {
        const c = P.cutCfg;
        const k = ease.inOut(clamp((T - c.t0) / c.dur));
        const far = Math.hypot(
          Math.max(cutPass.u.uCentre.value.x, 1 - cutPass.u.uCentre.value.x) *
            (W() / H()),
          Math.max(cutPass.u.uCentre.value.y, 1 - cutPass.u.uCentre.value.y),
        );
        const soft = c.soft ?? 0.05;
        cutPass.u.uSoft.value = soft;
        cutPass.u.uR.value = c.close
          ? (far + soft) * (1 - k)
          : (c.r0 ?? 0) + soft + k * (far - (c.r0 ?? 0));
        cutPass.u.uRim.value = Math.sin(Math.PI * k) * (c.rimAmount ?? 1);
        cutPass.u.uK.value =
          c.mode === "whip" ? ease.inOut(clamp((T - c.t0) / c.dur)) : k;
        cutPass.u.uTime.value = T;
        cutPass.from = draws(P.prev)
          ? { scene: P.prev.scene.scene, camera: P.prev.scene.camera }
          : null;
        cutPass.enabled = true;
      } else {
        cutPass.enabled = !draws(cur);
        cutPass.from = null;
        cutPass.u.uR.value = 0;
        cutPass.u.uRim.value = 0;
        cutPass.u.uMode.value = 0;
      }
      // a little chromatic aberration, at cuts only
      R.caAmt *= 0.0006 ** dt;
      caPass.enabled = R.caAmt > 0.00005;
      ca.offset.set(R.caAmt, R.caAmt * 0.6);
      // through a cut, the blob is drawn on top of it, where it is on screen
      const home = blob.group.parent;
      const lift =
        inCut && draws(cur) && home && home === cur.scene.scene ? home : null;
      if (lift) {
        blobPass.scene.add(blob.group);
        blobPass.camera = cur.scene.camera;
      }
      blobPass.enabled = !!lift;
      gpuBegin();
      composer.render(dt);
      gpuEnd();
      if (lift) lift.add(blob.group);
      R.rendering = true;
    } else if (R.rendering) {
      renderer.setRenderTarget(null);
      renderer.clear();
      renderer.domElement.style.visibility = "hidden";
      R.rendering = false;
    }
    placeUi();
    if (cur) stat(cur.scene.id, frameMs);
    // the still for the wall, once per scene, at its moment (or on its
    // last frame, if a slow frame would step past both)
    if (
      cur &&
      draws(cur) &&
      cur.scene.still != null &&
      !P.shot.has(cur) &&
      (T - cur.start >= cur.scene.still || T + step >= cur.start + cur.dur) &&
      !inCut
    ) {
      P.shot.add(cur);
      capture(cur);
    }
    // the end
    const lastSeg = P.segs.at(-1);
    if (!P.ended && lastSeg && T >= lastSeg.start + lastSeg.dur) {
      P.ended = true;
      const done = P.resolve;
      for (const s of P.segs)
        if (s.entered && !s.exited) {
          s.exited = true;
          s.scene.exit?.(R, s);
        }
      clearUi();
      playing = null;
      cancelAnimationFrame(raf);
      renderer.domElement.style.visibility = "hidden";
      R.rendering = false;
      cover(false);
      host.classList.remove("on");
      done();
    }
  }

  // The composer's own shaders (the cut, the aberration, bloom, tone mapping,
  // vignette and grain) and its render targets, made once with the first
  // scene that loads, while the canvas is still hidden. Otherwise they
  // compile on the reel's first drawn frame, the moment its canvas shows:
  // on a first visit, with the browser's shader cache cold, that frame
  // stalls and can flash black.
  let chainWarm = false;
  function warmChain(scene) {
    if (chainWarm || playing || R.rendering) return;
    chainWarm = true;
    const was = { cut: cutPass.enabled, ca: caPass.enabled };
    renderPass.mainScene = scene.scene;
    renderPass.mainCamera = scene.camera;
    cutPass.from = { scene: scene.scene, camera: scene.camera };
    cutPass.enabled = true;
    caPass.enabled = true;
    composer.render(0);
    renderPass.mainScene = empty.scene;
    renderPass.mainCamera = empty.camera;
    cutPass.from = null;
    cutPass.enabled = was.cut;
    caPass.enabled = was.ca;
    renderer.setRenderTarget(null);
    renderer.clear();
  }

  // Loading: each scene's assets and shaders, a scene ahead.
  const loads = new Map();
  let warm = null;
  function load(scene) {
    if (!scene?.load) return Promise.resolve();
    if (!loads.has(scene))
      loads.set(
        scene,
        (async () => {
          setup();
          await scene.load(R);
          if (scene.scene && scene.camera) {
            scene.resize?.(W(), H(), R);
            // compile its shaders now, not at its cut (with the blob in it,
            // unless it's in a scene that's playing)
            const parent = blob.group.parent;
            const borrow = !(playing && parent);
            if (borrow) scene.scene.add(blob.group);
            try {
              await renderer.compileAsync(scene.scene, scene.camera);
              // and draw it once, off screen, so its textures and buffers
              // are on the GPU before its first frame
              warm ||= new THREE.WebGLRenderTarget(8, 8, {
                type: THREE.HalfFloatType,
              });
              renderer.setRenderTarget(warm);
              renderer.render(scene.scene, scene.camera);
              renderer.setRenderTarget(null);
              warmChain(scene);
            } catch {}
            if (!borrow) return;
            if (parent && parent !== scene.scene) parent.add(blob.group);
            else scene.scene.remove(blob.group);
          }
        })().catch((e) => console.error("reel: could not load", scene.id, e)),
      );
    return loads.get(scene);
  }

  const R = {
    THREE,
    scenes: [],
    get renderer() {
      return renderer;
    },
    get W() {
      return W();
    },
    get H() {
      return H();
    },
    get dpr() {
      return devicePixelRatio || 1;
    },
    now: 0,
    dt: 0,
    rate: 1,
    cur: null,
    blob,
    /** The blob on screen: { x, y, r } in CSS px. */
    blobScreen: bs,
    setBlob,
    measureGpu: false,
    rendering: false,
    caAmt: 0,
    aberrate(a) {
      R.caAmt = Math.max(R.caAmt, a);
    },
    get bloom() {
      return bloom;
    },
    get grain() {
      return noise;
    },
    /** The blob's words, beside it. */
    say(text, o = {}) {
      window.Words?.speak(text, o);
    },
    tag,
    label,
    clearUi,
    ui,
    load,
    bring,
    shut,
    /** Holds only the scene that's on and the next (a phone). */
    lean: false,
    /** How long the reel has waited for scenes that weren't ready (ms). */
    waited: 0,
    play,
    stop,
    resume,
    holdAt: null,
    held: false,
    stats,
    shots: () =>
      shots
        .filter((s) => s.bitmap)
        .map((s) => ({ cat: s.cat, id: s.id, image: shotCanvas(s) })),
    shotsReady: () =>
      Promise.all(
        shots.map((s) =>
          s.bitmap
            ? 1
            : new Promise((r) => {
                const i = setInterval(() => {
                  if (!s.bitmap) return;
                  clearInterval(i);
                  r();
                }, 20);
              }),
        ),
      ),
    /** Places the blob mesh, in a scene with camera `cam`, where it is on
     * screen now (for a cut that keeps the blob in place), `dist` in front
     * of the camera; its radius matches too. */
    blobAtScreen(cam, dist, x = bs.x, y = bs.y, r = bs.r) {
      cam.updateMatrixWorld();
      const p = fromScreen(x, y, cam, W(), H(), dist);
      blob.group.position.copy(p);
      blob.radius = r * unitsPerPx(cam, dist, H());
      return p;
    },
    /** The world radius that shows as `px` CSS px at a point. */
    radiusFor(px, cam, p) {
      const d = new THREE.Vector3()
        .copy(p)
        .applyMatrix4(cam.matrixWorldInverse);
      return px * unitsPerPx(cam, Math.max(1e-6, -d.z), H());
    },
  };
  return R;
}
