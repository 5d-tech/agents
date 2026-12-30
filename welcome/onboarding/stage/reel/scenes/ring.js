// Scene 2 · "trains with you," — the heartbeat and the ring. The sun from
// scene 1 drops into a ring (the sun's ring of light grows into it: one
// torus), turns back into the blob, and bounces: each landing is a rep and
// a heartbeat. The trace is a real recorded ECG (bake/ecg.ts), drawn as a
// monitor's phosphor: bright at the pen, fading as it scrolls away. The ring
// fills with the reps and sheds sparks at its head; the numbers beside it,
// in a variable face, pulse on each beat; then "20 min, done".
import * as THREE from "three";
import { ADD } from "../blob.js";
import { BEAT as ECG, PEAK, RATE } from "../data/ecg.js";
import {
  clamp,
  ease,
  esc,
  k,
  lerp,
  rng,
  span,
  tall,
  tallFov,
  toScreen,
} from "../kit.js";

const { Line2, LineGeometry, LineMaterial } = window.THREE;

const REPS = 8;
const BOUNCE = 0.4; // half a beat
const T0 = 0.8; // the drop lands on the first beat
const RING = { c: new THREE.Vector3(0, 0.42, 0), r: 1.34, tube: 0.072 };
const BASE = -0.96; // the trace's baseline
const TOP = 0.9; // the top of a bounce
const TALL_TOP = 0.42; // on a phone, under the words, which are in the ring
const SPEED = 3.1; // how fast the trace runs (units a second)
const AMP = 0.82; // units per millivolt
const PEN = 0; // the pen's x
const N = 420; // points along the trace
const LEFT = -9.5;

/** The signal at time τ: a heartbeat at each landing, R peak on it. */
function ecgAt(tau, beats) {
  let y = 0;
  for (const b of beats) {
    const i = (tau - b) * RATE + PEAK;
    if (i < 0 || i >= ECG.length - 1) continue;
    const f = Math.floor(i);
    y += lerp(ECG[f], ECG[f + 1], i - f);
  }
  return y;
}

const PAPER_FRAG = /* glsl */ `
uniform float uOff;
varying vec2 vP;
float gl(float v, float w) {
  float f = abs(fract(v) - 0.5);
  float fw = fwidth(v);
  return 1.0 - smoothstep(0.0, fw * w, 0.5 - f);
}
void main() {
  vec2 p = vP + vec2(uOff, 0.0);
  float minor = max(gl(p.x / 0.2, 1.0), gl(p.y / 0.2, 1.0));
  float major = max(gl(p.x, 1.3), gl(p.y, 1.3));
  // the dark of the room, a warm glow rising from below
  float glow = exp(-pow((vP.y + 3.6) / 3.2, 2.0));
  float spot = exp(-dot(vP - vec2(0.0, 0.4), vP - vec2(0.0, 0.4)) / 9.0);
  vec3 c = vec3(0.006, 0.002, 0.004) + vec3(0.035, 0.005, 0.011) * glow + vec3(0.035, 0.006, 0.014) * spot;
  float fade = exp(-length(vP * vec2(0.09, 0.16)));
  c += vec3(0.5, 0.12, 0.17) * (minor * 0.035 + major * 0.07) * fade;
  gl_FragColor = vec4(c, 1.0);
}`;

// The ring: a torus, its track dim, the part the reps have filled lit.
const RING_VERT = /* glsl */ `
varying vec3 vObj;
varying vec3 vN;
varying vec3 vV;
void main() {
  vObj = position;
  vN = normalize(normalMatrix * normal);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vV = -mv.xyz;
  gl_Position = projectionMatrix * mv;
}`;
const RING_FRAG = /* glsl */ `
uniform float uFill, uIn, uHot;
uniform vec3 uLit, uTrack, uSun;
varying vec3 vObj;
varying vec3 vN;
varying vec3 vV;
void main() {
  // the angle from the top, clockwise, 0..1
  float a = fract(atan(vObj.x, vObj.y) / 6.2831853 + 1.0);
  vec3 n = normalize(vN);
  vec3 V = normalize(vV);
  float lam = pow(max(dot(n, normalize(vec3(-0.4, 0.7, 0.6))), 0.0), 1.5);
  float rim = pow(1.0 - max(dot(n, V), 0.0), 2.0);
  vec3 track = uTrack * (0.35 + 0.8 * lam) + uTrack * rim * 1.2;
  float lit = step(a, uFill);
  // brightest at the head, a little dimmer back along it
  float head = exp(-(uFill - a) * 5.0) * lit;
  vec3 c = mix(track, uLit * (0.45 + 1.1 * lam + 0.5 * rim) * (0.8 + 1.2 * head + uHot), lit);
  c = mix(uSun * (0.7 + 0.6 * rim), c, uIn);
  gl_FragColor = vec4(c, 1.0);
}`;

const SPARK_VERT = /* glsl */ `
attribute float aLife;
attribute float aSize;
uniform float uDpr;
varying float vLife;
void main() {
  vLife = aLife;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = aSize * uDpr * (0.4 + 0.6 * aLife);
  gl_Position = projectionMatrix * mv;
}`;
const SPARK_FRAG = /* glsl */ `
uniform vec3 uColor;
varying float vLife;
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0;
  float a = smoothstep(1.0, 0.1, r) * vLife;
  gl_FragColor = vec4(uColor * a, 1.0);
}`;

/** Sparks: a small pool of points, simulated on the CPU. */
function sparks(n, color, dpr) {
  const pos = new Float32Array(n * 3),
    life = new Float32Array(n),
    size = new Float32Array(n);
  const vel = new Float32Array(n * 3);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("aLife", new THREE.BufferAttribute(life, 1));
  geo.setAttribute("aSize", new THREE.BufferAttribute(size, 1));
  const pts = new THREE.Points(
    geo,
    new THREE.ShaderMaterial({
      uniforms: { uDpr: { value: dpr }, uColor: { value: color } },
      vertexShader: SPARK_VERT,
      fragmentShader: SPARK_FRAG,
      transparent: true,
      depthWrite: false,
      ...ADD,
    }),
  );
  pts.frustumCulled = false;
  let next = 0;
  const r = rng(5);
  return {
    pts,
    emit(p, v, spread, sz = 4, count = 1) {
      for (let c = 0; c < count; c++) {
        const i = next;
        next = (next + 1) % n;
        pos.set([p.x, p.y, p.z], i * 3);
        vel.set(
          [
            v.x + (r() - 0.5) * spread,
            v.y + (r() - 0.5) * spread,
            v.z + (r() - 0.5) * spread * 0.5,
          ],
          i * 3,
        );
        life[i] = 1;
        size[i] = sz * (0.5 + r());
      }
    },
    step(dt, gravity = -2.2, drag = 1.6, decay = 1.4) {
      for (let i = 0; i < n; i++) {
        if (life[i] <= 0) continue;
        life[i] = Math.max(0, life[i] - dt * decay);
        const d = Math.exp(-drag * dt);
        vel[i * 3] *= d;
        vel[i * 3 + 1] = vel[i * 3 + 1] * d + gravity * dt;
        vel[i * 3 + 2] *= d;
        pos[i * 3] += vel[i * 3] * dt;
        pos[i * 3 + 1] += vel[i * 3 + 1] * dt;
        pos[i * 3 + 2] += vel[i * 3 + 2] * dt;
      }
      geo.attributes.position.needsUpdate = true;
      geo.attributes.aLife.needsUpdate = true;
      geo.attributes.aSize.needsUpdate = true;
    },
    clear() {
      life.fill(0);
    },
  };
}

const HEART =
  '<svg class="heart" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21.2 3.6 13A5.3 5.3 0 0 1 11 5.4l1 1 1-1A5.3 5.3 0 0 1 20.4 13z"/></svg>';

export function ringScene() {
  const S = {
    id: "ring",
    cat: "Fitness",
    hue: 352,
    beats: 6,
    blob: "mesh",
    still: 4.35,
    scene: null,
    camera: null,
  };
  let paper,
    torus,
    ringU,
    trace,
    traceGlow,
    traceMat,
    glowMat,
    future,
    pen,
    spark,
    head;
  let traceArr = null;
  const lines = [];
  const beats = [];
  let reps = 0,
    from = null,
    fromR = 40,
    torusFrom = null,
    tags = {},
    pulse = [0, 0],
    doneTag = null;

  S.load = async (R) => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(32, R.W / R.H, 0.1, 100);
    S.scene = scene;
    S.camera = camera;
    paper = new THREE.Mesh(
      new THREE.PlaneGeometry(60, 34),
      new THREE.ShaderMaterial({
        uniforms: { uOff: { value: 0 } },
        vertexShader:
          "varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
        fragmentShader: PAPER_FRAG,
        depthWrite: false,
      }),
    );
    paper.position.z = -3.2;
    paper.renderOrder = -10;

    ringU = {
      uFill: { value: 0 },
      uIn: { value: 1 },
      uHot: { value: 0 },
      uLit: { value: new THREE.Color(1.5, 0.16, 0.32) },
      uTrack: { value: new THREE.Color(0.1, 0.018, 0.035) },
      uSun: { value: new THREE.Color(6.0, 3.6, 1.6) },
    };
    torus = new THREE.Mesh(
      new THREE.TorusGeometry(RING.r, RING.tube, 40, 320),
      new THREE.ShaderMaterial({
        uniforms: ringU,
        vertexShader: RING_VERT,
        fragmentShader: RING_FRAG,
      }),
    );
    // the head of the fill: a hot point of light
    head = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.ShaderMaterial({
        uniforms: { uA: { value: 0 } },
        vertexShader:
          "varying vec2 vP; void main(){ vP = position.xy; vec4 mv = modelViewMatrix * vec4(0.0,0.0,0.0,1.0); mv.xy += position.xy * 0.9; gl_Position = projectionMatrix * mv; }",
        fragmentShader:
          "uniform float uA; varying vec2 vP; void main(){ float r = length(vP) * 2.0; float a = exp(-r * r * 9.0) * 2.4 + exp(-r * 4.0) * 0.25; gl_FragColor = vec4(vec3(1.0, 0.75, 0.82) * a * uA, 1.0); }",
        transparent: true,
        depthWrite: false,
        ...ADD,
      }),
    );
    head.frustumCulled = false;

    // the trace: one line, re-drawn each frame from the signal; a wide faint
    // copy under it for the phosphor's bloom
    const g = new LineGeometry();
    const flat = [];
    const cols = [];
    for (let i = 0; i < N; i++) {
      const x = LEFT + ((PEN - LEFT) * i) / (N - 1);
      flat.push(x, BASE, 0);
      // older is dimmer: a phosphor's persistence
      const a = (i / (N - 1)) ** 1.6;
      cols.push(lerp(0.1, 2.8, a), lerp(0.012, 0.55, a), lerp(0.03, 0.8, a));
    }
    g.setPositions(flat);
    g.setColors(cols);
    traceArr = g.attributes.instanceStart.data;
    traceMat = new LineMaterial({
      vertexColors: true,
      linewidth: 2.6 * R.dpr,
      transparent: true,
      depthWrite: false,
    });
    glowMat = new LineMaterial({
      vertexColors: true,
      linewidth: 11 * R.dpr,
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
      ...ADD,
    });
    lines.push(traceMat, glowMat);
    trace = new Line2(g, traceMat);
    traceGlow = new Line2(g, glowMat);
    trace.frustumCulled = traceGlow.frustumCulled = false;
    trace.renderOrder = 3;
    traceGlow.renderOrder = 2;
    // where it'll run: a faint line ahead of the pen
    const fg = new LineGeometry();
    fg.setPositions([PEN, BASE, 0, 9.5, BASE, 0]);
    const fm = new LineMaterial({
      color: new THREE.Color(0.32, 0.08, 0.12),
      linewidth: 1.4 * R.dpr,
      transparent: true,
      depthWrite: false,
    });
    lines.push(fm);
    future = new Line2(fg, fm);
    future.frustumCulled = false;
    pen = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.ShaderMaterial({
        vertexShader:
          "varying vec2 vP; void main(){ vP = position.xy; vec4 mv = modelViewMatrix * vec4(0.0,0.0,0.0,1.0); mv.xy += position.xy * 0.5; gl_Position = projectionMatrix * mv; }",
        fragmentShader:
          "varying vec2 vP; void main(){ float r = length(vP) * 2.0; float a = exp(-r * r * 14.0) * 3.0 + exp(-r * 5.0) * 0.3; gl_FragColor = vec4(vec3(1.0, 0.7, 0.78) * a, 1.0); }",
        transparent: true,
        depthWrite: false,
        ...ADD,
      }),
    );
    pen.frustumCulled = false;
    pen.renderOrder = 4;
    spark = sparks(420, new THREE.Color(3.0, 1.2, 1.5), R.dpr);
    scene.add(paper, torus, head, trace, future, pen, spark.pts);
  };

  S.resize = (w, h) => {
    if (!S.camera) return;
    S.camera.aspect = w / h;
    S.camera.fov = tall() ? tallFov(32, w / h) : 32;
    S.camera.updateProjectionMatrix();
    const dpr = devicePixelRatio || 1;
    for (const m of lines) m.resolution.set(w * dpr, h * dpr);
  };

  function cameraAt(t) {
    const c = S.camera;
    const u = ease.inOut(span(t, 0, 4.8));
    const yaw = THREE.MathUtils.degToRad(lerp(-9, 7, u));
    const d = lerp(12.2, 11.2, u);
    c.position.set(Math.sin(yaw) * d, lerp(0.75, 0.35, u), Math.cos(yaw) * d);
    // (on a phone, lower: the numbers go under the ring)
    c.lookAt(0, tall() ? -0.3 : -0.05, 0);
    c.updateMatrixWorld();
  }

  // the ring's pose at the end of the morph: tilted a little, so it reads
  // as a solid ring and not a circle
  const restQ = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(-0.2, 0.32, 0),
  );

  S.enter = (R, seg) => {
    cameraAt(0);
    S.scene.add(R.blob.group);
    const B = R.blob;
    // the sun, where it was on screen, on the ring's plane
    const cam = S.camera;
    const dist =
      new THREE.Vector3().copy(RING.c).applyMatrix4(cam.matrixWorldInverse).z *
      -1;
    from = R.blobAtScreen(cam, dist).clone();
    fromR = B.radius;
    B.sun = 1;
    B.ringOn = 0; // the torus takes the sun's ring from here
    B.key(new THREE.Vector3(-0.3, 0.8, 0.5), new THREE.Color(1.0, 0.3, 0.4));
    // the torus starts as the sun's ring of light: there, that size, facing us
    torusFrom = {
      p: from.clone(),
      s: (fromR * 1.62) / RING.r,
      q: cam.quaternion.clone(),
    };
    torus.position.copy(torusFrom.p);
    torus.scale.setScalar(torusFrom.s);
    torus.quaternion.copy(torusFrom.q);
    ringU.uIn.value = 0;
    ringU.uFill.value = 0;
    beats.length = 0;
    // the landings, known ahead: the heart beats on each
    for (let j = 0; j <= REPS; j++) beats.push(T0 + j * BOUNCE);
    reps = 0;
    pulse = [0, 0];
    spark.clear();
    window.Mood?.set({ energy: 0.62, hue: 352, ease: 0.8 });
    // the words above the ring, at a fixed height (it bounces)
    const top = toScreen(
      new THREE.Vector3(RING.c.x, RING.c.y + RING.r, 0),
      cam,
      R.W,
      R.H,
    );
    R.say(seg.words, {
      lead: seg.lead,
      side: "right",
      y: top.y - 96,
      phone: { x: R.W / 2, y: top.y + R.W * 0.11 },
      cls: "f-ring",
      hold: 4300,
    });
    tags = {};
    doneTag = null;
  };

  const bp = new THREE.Vector3(),
    up = new THREE.Vector3(0, 1, 0),
    q = new THREE.Quaternion(),
    v = new THREE.Vector3();
  S.update = (t, dt, R, seg) => {
    cameraAt(t);
    const cam = S.camera;
    const B = R.blob;
    const radius = 0.2;
    // the torus: from the sun's ring to its place, gold to coral
    const m = ease.inOut(span(t, 0.05, 0.85));
    torus.position.lerpVectors(torusFrom.p, RING.c, m);
    torus.scale.setScalar(lerp(torusFrom.s, 1, m));
    q.copy(torusFrom.q).slerp(restQ, m);
    torus.quaternion.copy(q);
    ringU.uIn.value = k(t, 0.15, 0.7);
    // the blob: the sun drops into the ring and lands on the first beat,
    // then bounces, a rep and a heartbeat at each landing
    const bot = BASE + radius * 0.98;
    if (t < T0) {
      const u = span(t, 0, T0);
      const e = ease.in(u);
      bp.set(
        lerp(from.x, 0, ease.inOut(u)),
        lerp(from.y, bot, e),
        lerp(from.z, 0, ease.inOut(u)),
      );
      bp.y += Math.sin(Math.PI * Math.min(1, u * 1.6)) * 0.35 * (1 - u);
    } else {
      const u = (t - T0) / BOUNCE,
        n = Math.floor(u);
      const ph = n >= REPS ? 0 : u - n;
      const peak = tall() ? TALL_TOP : TOP;
      bp.set(0, bot + (peak - bot) * 4 * ph * (1 - ph), 0);
    }
    B.group.position.copy(bp);
    B.radius = lerp(fromR, radius, ease.inOut(span(t, 0, 0.7)));
    B.sun = 1 - k(t, 0.05, 0.6);
    B.ringOn = 0;
    B.form = "blob";
    B.hue = Math.round(lerp(30, 352, k(t, 0.1, 0.6)) + 360) % 360;
    // landings
    const landed =
      t >= T0 ? Math.min(REPS, Math.floor((t - T0) / BOUNCE + 1e-6)) : -1;
    while (reps <= landed) {
      B.squash(0.36, up);
      // sparks off the line where it lands
      for (let i = 0; i < 26; i++) {
        const a = Math.PI * (0.08 + Math.random() * 0.84);
        spark.emit(
          v.set(0, BASE, 0),
          new THREE.Vector3(Math.cos(a) * 2.6, Math.sin(a) * 2.8, 0),
          1.4,
          5,
        );
      }
      if (reps >= 1) {
        const x = seg.text ?? {};
        const html = (n) => [
          `<span class="k">${esc(x.reps)}</span><span class="num">${n}</span><span class="of"> / ${REPS}</span>`,
          `<span class="k">${esc(x.heart)}</span>${HEART}<span class="num">${96 + n * 5}</span>`,
        ];
        if (reps === 1) {
          tags.rep = R.tag(html(1)[0], {
            at: tall()
              ? new THREE.Vector3(-0.78, BASE - 1.5, 0)
              : new THREE.Vector3(-RING.r - 1.45, RING.c.y + 0.45, 0),
            cam: () => S.camera,
            hue: 352,
            cls: "fit",
          });
          tags.bpm = R.tag(html(1)[1], {
            at: tall()
              ? new THREE.Vector3(0.78, BASE - 1.5, 0)
              : new THREE.Vector3(RING.r + 1.45, RING.c.y - 0.35, 0),
            cam: () => S.camera,
            hue: 352,
            cls: "fit",
          });
        } else {
          tags.rep.set(html(reps)[0]);
          tags.bpm.set(html(reps)[1]);
        }
        pulse = [1, 1];
      }
      reps++;
    }
    // the numbers pulse: heavier and wider on the beat, settling back
    for (const [i, tg] of [tags.rep, tags.bpm].entries()) {
      if (!tg) continue;
      pulse[i] = Math.max(0, pulse[i] - dt / 0.34);
      const p = ease.out(pulse[i]);
      const num = tg.el.querySelector(".num");
      if (num)
        num.style.fontVariationSettings = `"wght" ${Math.round(560 + 360 * p)}, "wdth" ${Math.round(100 + 20 * p)}`;
    }
    // the ring fills with the reps, eased
    const fillTo = clamp((reps - 1) / REPS);
    ringU.uFill.value += (fillTo - ringU.uFill.value) * (1 - 0.0004 ** dt);
    ringU.uHot.value = k(t, 4.0, 4.4) * 0.6;
    // its head: a hot point, shedding sparks
    const fa = ringU.uFill.value * Math.PI * 2;
    torus.updateMatrixWorld();
    head.position
      .set(Math.sin(fa) * RING.r, Math.cos(fa) * RING.r, 0)
      .applyMatrix4(torus.matrixWorld);
    head.material.uniforms.uA.value = ringU.uFill.value > 0.01 ? 1 : 0;
    if (ringU.uFill.value > 0.01 && ringU.uFill.value < 0.995) {
      const tang = new THREE.Vector3(
        Math.cos(fa),
        -Math.sin(fa),
        0,
      ).transformDirection(torus.matrixWorld);
      spark.emit(head.position, tang.multiplyScalar(-0.6), 0.9, 4, 2);
    }
    spark.step(dt);
    // the trace: the signal, scrolling left from the pen
    const arr = traceArr.array;
    let prevY = 0;
    for (let i = 0; i < N; i++) {
      const x = LEFT + ((PEN - LEFT) * i) / (N - 1);
      const y = BASE + ecgAt(t - (PEN - x) / SPEED, beats) * AMP;
      if (i > 0) {
        // segment i-1: from the point before to this one
        const o = (i - 1) * 6;
        arr[o] = LEFT + ((PEN - LEFT) * (i - 1)) / (N - 1);
        arr[o + 1] = prevY;
        arr[o + 2] = 0;
        arr[o + 3] = x;
        arr[o + 4] = y;
        arr[o + 5] = 0;
      }
      prevY = y;
    }
    traceArr.needsUpdate = true;
    pen.position.set(PEN, prevY, 0.01);
    paper.material.uniforms.uOff.value = t * SPEED * 0.25;
    // "20 min, done"
    if (!doneTag && t >= T0 + REPS * BOUNCE + 0.12) {
      doneTag = R.tag(`✓&nbsp; ${esc(seg.text?.done)}`, {
        at: new THREE.Vector3(0, BASE - 0.62, 0),
        cam: () => S.camera,
        hue: 352,
        cls: "done",
      });
    }
    // the next scene's match cut starts from the ring as it is on screen
    const c = toScreen(torus.position, cam, R.W, R.H);
    const e = toScreen(
      v
        .copy(torus.position)
        .add(new THREE.Vector3(RING.r, 0, 0).applyQuaternion(cam.quaternion)),
      cam,
      R.W,
      R.H,
    );
    R.handoff = {
      ring: {
        x: c.x,
        y: c.y,
        r: Math.hypot(e.x - c.x, e.y - c.y),
        fill: ringU.uFill.value,
      },
    };
  };

  S.exit = () => {
    for (const tg of [tags.rep, tags.bpm, doneTag]) tg?.off();
    tags = {};
    doneTag = null;
  };
  return S;
}
