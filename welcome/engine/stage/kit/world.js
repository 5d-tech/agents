// The world behind a creation: orange waves on one canvas, and ripples
// spreading from the presence, seen while the room is dimmed for the stage
// (a creation can turn them down with kit.backdrop).
//
// It follows the mood bus (mood.js): energy sets how many waves there are,
// how high and how fast they run, and, worked up, how hard they thrash; the
// ripples come quicker, stronger and farther, and bend the waves they cross.
// The colour is the mood's hue, shared with the CSS (--hue).
//
// It draws through the camera (camera.js), with depth: the waves at the top
// are far (they move least), those at the bottom nearer. The ripples and the
// presence's trail are where the presence is drawn on screen, at its size
// there, so they shrink with it when it's far and grow when it's near.
//
// Drawn with WebGL at the device's pixel ratio, and cheap: the GPU works out
// every point of every wave (a vertex shader, from the same formula as
// before), and each line, ring and the trail is a thin strip whose pixels
// work out their own antialiasing. Only the pixels under a line are touched,
// besides the background's one pass, and the main thread sets uniforms.
//
//   W.state   { energy, hue, light }: energy and hue read the mood; light is
//             the background's brightness
//   W.phase() the waves' phases now [ph, ph2, ph3], for a copy of the waves
//             drawn elsewhere (the wormhole's far side, break/rift.js)
//   W.lines() the waves as they're drawn now, for a picture of them drawn
//             elsewhere that has to end on them (beat/world.js): { ph, ph2,
//             ph4 (the slow swell's), ampB, bg: [rgb, rgb], waves: [{ i,
//             base, amp, a, rgb }] from the top down, back: how far
//             they're stepped back (W.back), stage: the dark they step back
//             to }, at rest (no thrash, no ripples, the camera level)
//   W.ripple(x, y, r0, { s, v, life })   a ripple from (x, y) in the room's
//             px, as if something broke the surface there
//   W.back(k, s)   the waves step back to k (1 is fully there; the
//             onboarding's look steps them back for the globe), over s
//             seconds: the picture is mixed toward the room's dark behind
//             it, as CSS opacity would, but in the shader, before the
//             dither (a CSS fade wiped the dither out, and the colour
//             jumped a level at a time again)
//   W.draw()  draw the waves now, for a snapshot that reads the canvas
//             (creations.js): a WebGL canvas keeps its picture only until
//             the frame is shown
(() => {
  const cv = document.getElementById("world");
  const W = {
    state: {
      get energy() {
        return Mood.energy;
      },
      get hue() {
        return Mood.hue;
      },
      light: 0.12,
    },
  };
  window.W = W;
  W.phase = () => [ph, ph2, ph3];
  let cssHue = Mood.hue;
  document.documentElement.style.setProperty("--hue", cssHue.toFixed(1));

  // Up to MAX waves, each at a fixed height. As energy rises more of them
  // fade in, in an order spread across the screen (not top to bottom).
  const MAX = 40;
  const ORDER = Array.from({ length: MAX }, (_, i) => i).sort(
    (a, b) => ((a * 0.618) % 1) - ((b * 0.618) % 1),
  );
  const RANK = [];
  for (let k = 0; k < ORDER.length; k++) RANK[ORDER[k]] = k;
  // Ripples alive at once (the oldest goes first).
  const RIPPLES = 16;
  // A ring is drawn as this many pieces: within a tenth of a pixel of a true
  // circle even as wide as the screen.
  const RING = 256;
  const TAU = Math.PI * 2;

  // ── WebGL ──
  const SHARED = /* glsl */ `#version 300 es
precision highp float;
uniform vec2 uRes;   // the room, CSS px
uniform float uDpr;
vec4 clip(vec2 p) { return vec4(p.x / uRes.x * 2.0 - 1.0, 1.0 - p.y / uRes.y * 2.0, 0.0, 1.0); }
`;
  // The background: one even colour, between uC0 (the light) and uC1 (the
  // dark). No glow (one fixed in the middle stayed put wherever the blob
  // went) and no shade: so dark a shade is only a dozen steps of the
  // screen's colours tall, drawn as bands whose edges crept as the mood
  // changed the colours. beat/world.js draws the same (roomBg).
  const BG_V = `${SHARED}
void main() {
  vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  gl_Position = vec4(p, 0.0, 1.0);
}`;
  const BG_F = `${SHARED}
uniform vec3 uC0, uC1;
out vec4 o;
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
void main() {
  o = vec4(mix(uC0, uC1, 0.42) + dither(floor(gl_FragCoord.xy)), 1.0);
}`;
  // Stepping back: over what's drawn, the room's dark (uS) by 1 - uK, the
  // picture by uK (the blend: src + dst · uK), then dithered again.
  const STEP_F = `${SHARED}
uniform vec3 uS;
uniform float uK;
out vec4 o;
vec3 dither(vec2 p) {
  vec3 a = vec3(dot(p, vec2(0.06711056, 0.00583715)), dot(p + 17.0, vec2(0.06711056, 0.00583715)), dot(p + 41.0, vec2(0.06711056, 0.00583715)));
  vec3 b = vec3(dot(p + 83.0, vec2(0.06711056, 0.00583715)), dot(p + 113.0, vec2(0.06711056, 0.00583715)), dot(p + 151.0, vec2(0.06711056, 0.00583715)));
  return (fract(52.9829189 * fract(a)) + fract(52.9829189 * fract(b)) - 1.0) / 255.0;
}
void main() {
  o = vec4(uS * (1.0 - uK) + dither(floor(gl_FragCoord.xy) + 7.0), 1.0 - uK);
}`;
  // A wave: vertex 2k and 2k+1 are the k-th point of the line, either side
  // of it. The point is world.js's formula, through the camera, bent by the
  // ripples; the strip is the line's width plus a pixel to fade over.
  const WAVE_V = `${SHARED}
uniform vec4 uPh;    // [ph, ph2, t·0.2, ph3·2.3], each mod 2π
uniform vec4 uWave;  // i, f, base, thrash (amp·0.16·thrash·sin(ph3·0.7 + i), or 0)
uniform vec4 uAmp;   // amp·(0.4 + f), amp·0.25·E, x0, step
uniform vec4 uCam;   // cx, cy, lx, ly
uniform vec3 uCam2;  // zoom, cos(roll), sin(roll)
uniform int uCount;  // points on the line
uniform int uNF;
uniform vec4 uFront[${RIPPLES}];   // x, y, front, k
uniform vec2 uReach[${RIPPLES}];   // lo², hi²
uniform float uHalf; // half the line's width, CSS px
out float vD;
vec2 at(int k) {
  float x = uAmp.z + float(k) * uAmp.w, u = x / uRes.x, i = uWave.x;
  float y = uWave.z + sin(u * 6.0 + uPh.x + i * 0.35) * uAmp.x
    + sin(u * 13.0 - uPh.y + i) * uAmp.y
    + sin(u * 2.1 + uPh.z) * 20.0;
  if (uWave.w != 0.0) y += sin(u * 27.0 + uPh.w + i * 1.7) * uWave.w;
  vec2 d = (vec2(x, y) - uCam.zw) * uCam2.x;
  vec2 s = uCam.xy + vec2(d.x * uCam2.y - d.y * uCam2.z, d.x * uCam2.z + d.y * uCam2.y);
  float b = 0.0;
  for (int j = 0; j < ${RIPPLES}; j++) {
    if (j >= uNF) break;
    vec2 q = s - uFront[j].xy;
    float d2 = dot(q, q);
    if (d2 < uReach[j].x || d2 > uReach[j].y) continue;
    float off = sqrt(d2) - uFront[j].z;
    b += uFront[j].w * exp(-(off * off) / 1800.0);
  }
  s.y -= b;
  return s;
}
void main() {
  int k = gl_VertexID / 2;
  float side = (gl_VertexID & 1) == 1 ? 1.0 : -1.0;
  vec2 p = at(k);
  vec2 a = k > 0 ? p - at(k - 1) : vec2(0.0);
  vec2 b = k < uCount - 1 ? at(k + 1) - p : vec2(0.0);
  if (dot(a, a) < 1e-8) a = b;
  if (dot(b, b) < 1e-8) b = a;
  vec2 n0 = normalize(vec2(-a.y, a.x)), n1 = normalize(vec2(-b.y, b.x));
  vec2 m = normalize(n0 + n1 + 1e-6);
  float e = uHalf + 1.0 / uDpr;
  float miter = 1.0 / max(dot(m, n0), 0.25);
  gl_Position = clip(p + m * side * e * miter);
  vD = side * e * uDpr;
}`;
  // A line's pixels: covered as much as the line covers them.
  const LINE_F = `${SHARED}
uniform float uHalf;
uniform vec4 uColor; // rgb, alpha
in float vD;
out vec4 o;
void main() {
  float a = uColor.a * clamp(uHalf * uDpr + 0.5 - abs(vD), 0.0, 1.0);
  o = vec4(uColor.rgb * a, a);
}`;
  // A ripple's ring.
  const RING_V = `${SHARED}
uniform vec4 uRing; // x, y, radius, half width
out vec2 vP;
void main() {
  float ang = float(gl_VertexID / 2) / ${RING}.0 * ${TAU};
  float side = (gl_VertexID & 1) == 1 ? 1.0 : -1.0;
  float r = max(0.0, uRing.z + side * (uRing.w + 1.5 / uDpr));
  vP = uRing.xy + vec2(cos(ang), sin(ang)) * r;
  gl_Position = clip(vP);
}`;
  const RING_F = `${SHARED}
uniform vec4 uRing;
uniform vec4 uColor;
in vec2 vP;
out vec4 o;
void main() {
  float d = (length(vP - uRing.xy) - uRing.z) * uDpr;
  float a = uColor.a * clamp(uRing.w * uDpr + 0.5 - abs(d), 0.0, 1.0);
  o = vec4(uColor.rgb * a, a);
}`;
  // The trail: a ribbon from points worked out on the main thread (a few
  // dozen); each carries how far across it is, its half width there, and
  // how far along from tail to head (the gradient).
  const TRAIL_V = `${SHARED}
in vec2 aPos;
in vec3 aEdge; // across (device px), half width (device px), along (0..1)
out vec3 vEdge;
void main() { vEdge = aEdge; gl_Position = clip(aPos); }`;
  const TRAIL_F = `${SHARED}
uniform vec3 uC0, uC1;
uniform float uA;
in vec3 vEdge;
out vec4 o;
void main() {
  float g = clamp(vEdge.z, 0.0, 1.0);
  float a = uA * g * clamp(vEdge.y + 0.5 - abs(vEdge.x), 0.0, 1.0);
  o = vec4(mix(uC0, uC1, g) * a, a);
}`;

  let gl = null,
    PG = null,
    trailBuf = null,
    trailVao = null,
    empty = null;
  function program(vs, fs) {
    const make = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost())
        throw new Error(`world.js shader: ${gl.getShaderInfoLog(s)}`);
      return s;
    };
    const p = gl.createProgram();
    gl.attachShader(p, make(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, make(gl.FRAGMENT_SHADER, fs));
    gl.bindAttribLocation(p, 0, "aPos");
    gl.bindAttribLocation(p, 1, "aEdge");
    gl.linkProgram(p);
    const u = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) || 0;
    for (let i = 0; i < n; i++) {
      const name = gl.getActiveUniform(p, i).name.replace(/\[0\]$/, "");
      u[name] = gl.getUniformLocation(p, name);
    }
    return { p, u };
  }
  function setup() {
    gl = cv.getContext("webgl2", {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: "high-performance",
    });
    if (!gl) return;
    PG = {
      bg: program(BG_V, BG_F),
      wave: program(WAVE_V, LINE_F),
      ring: program(RING_V, RING_F),
      trail: program(TRAIL_V, TRAIL_F),
      step: program(BG_V, STEP_F),
    };
    empty = gl.createVertexArray();
    trailVao = gl.createVertexArray();
    gl.bindVertexArray(trailVao);
    trailBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, trailBuf);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 20, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 20, 8);
    gl.bindVertexArray(null);
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
  }
  cv.addEventListener("webglcontextlost", (e) => {
    e.preventDefault();
    gl = null;
  });
  cv.addEventListener("webglcontextrestored", setup);
  try {
    setup();
  } catch (e) {
    console.error(e);
    gl = null;
  }

  // The canvas at the device's pixel ratio, always.
  let w = 0,
    h = 0,
    dpr = 1;
  const fit = () => {
    dpr = devicePixelRatio || 1;
    w = cv.clientWidth;
    h = cv.clientHeight;
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
  };
  addEventListener("resize", fit);
  fit();

  // CSS's hsl(), as 0..1 rgb.
  const hsl = (H, S, L) => {
    const hh = (((H % 360) + 360) % 360) / 30,
      s = S / 100,
      l = L / 100,
      a = s * Math.min(l, 1 - l);
    const f = (n) => {
      const k = (n + hh) % 12;
      return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    };
    return [f(0), f(8), f(4)];
  };
  const mod = (x) => ((x % TAU) + TAU) % TAU;

  // The waves' phases, advanced by their speed each frame, so a change of
  // speed changes how fast they run, never where they are.
  let ph = 0,
    ph2 = 0,
    ph3 = 0,
    last = performance.now();

  // Ripples spreading from the presence; `due` counts toward the next one.
  const ripples = [];
  let due = 0;
  function spawn(t, excite, making) {
    const P = window.Pr;
    if (!P?.shown) return;
    // Its apparent scale: how big it looks against its usual size.
    const k = P.px > 0 ? P.sr / (P.px * 0.31) : 1;
    ripples.push({
      t0: t,
      x: P.sx,
      y: P.sy,
      r0: P.sr,
      s: 0.3 + excite * 0.7 + making * 0.2,
      v: (70 + excite * 260) * k,
      life: 2.6 + excite * 1.4,
    });
    if (ripples.length > RIPPLES) ripples.shift();
  }
  // A ripple from anywhere (px of the room): something breaking the surface.
  W.ripple = (x, y, r0 = 30, { s = 0.7, v = 150, life = 3 } = {}) => {
    ripples.push({ t0: performance.now() / 1000, x, y, r0, s, v, life });
    if (ripples.length > RIPPLES) ripples.shift();
  };
  // How far a ripple bends a wave at (x, y): a soft bump on its front, out
  // to REACH either side of it (the vertex shader's sum). Worked out here
  // once a frame, for the uniforms.
  const REACH = 90;
  const fronts = new Float32Array(RIPPLES * 4),
    reach = new Float32Array(RIPPLES * 2);
  let nf = 0;
  function readyFronts(t) {
    nf = 0;
    for (const r of ripples) {
      const age = t - r.t0,
        front = r.r0 + age * r.v,
        k = r.s * 22 * (1 - age / r.life) ** 2;
      if (k < 0.05) continue;
      const lo = Math.max(0, front - REACH),
        hi = front + REACH;
      fronts.set([r.x, r.y, front, k], nf * 4);
      reach.set([lo * lo, hi * hi], nf * 2);
      nf++;
    }
  }

  // Where the presence has just been, for its trail: the last third of a
  // second, in the room's pixels.
  const trail = [];
  function track(t) {
    const P = window.Pr;
    if (!P?.shown) {
      trail.length = 0;
      return;
    }
    trail.push({ x: P.sx, y: P.sy, r: P.sr, t });
    while (trail.length && t - trail[0].t > 0.34) trail.shift();
  }
  // A fading, tapering streak behind it, as bright as it's fast: one ribbon,
  // widest at the presence and narrowing to nothing at the tail, added to
  // what's under it.
  let trailData = new Float32Array(0);
  function drawTrail(H) {
    const P = window.Pr;
    const n = trail.length;
    if (n < 3 || !P) return;
    const speed = Math.hypot(P.vel.x, P.vel.y);
    const a = Math.min(1, Math.max(0, (speed - 250) / 1400));
    if (a < 0.02) return;
    const tail = trail[0],
      head = trail[n - 1];
    const gx = head.x - tail.x,
      gy = head.y - tail.y,
      gl2 = gx * gx + gy * gy || 1;
    if (trailData.length < n * 10) trailData = new Float32Array(n * 10);
    const e = 1 / dpr;
    for (let i = 0; i < n; i++) {
      const p = trail[i],
        q = trail[Math.min(n - 1, i + 1)],
        o = trail[Math.max(0, i - 1)];
      let dx = q.x - o.x,
        dy = q.y - o.y;
      const len = Math.hypot(dx, dy) || 1;
      dx /= len;
      dy /= len;
      const k = i / (n - 1),
        half = p.r * 0.95 * k ** 1.2;
      for (const side of [-1, 1]) {
        const x = p.x - dy * (half + e) * side,
          y = p.y + dx * (half + e) * side;
        trailData.set(
          [
            x,
            y,
            side * (half + e) * dpr,
            half * dpr,
            ((x - tail.x) * gx + (y - tail.y) * gy) / gl2,
          ],
          (i * 2 + (side > 0 ? 1 : 0)) * 5,
        );
      }
    }
    const { u } = use(PG.trail);
    gl.uniform3fv(u.uC0, hsl(H + 15, 85, 60));
    gl.uniform3fv(u.uC1, hsl(H + 15, 85, 72));
    gl.uniform1f(u.uA, a * 0.9);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.bindVertexArray(trailVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, trailBuf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      trailData.subarray(0, n * 10),
      gl.STREAM_DRAW,
    );
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, n * 2);
    gl.bindVertexArray(empty);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }
  // Uses a program, with the uniforms every program has.
  function use(prog) {
    gl.useProgram(prog.p);
    gl.uniform2f(prog.u.uRes, w, h);
    gl.uniform1f(prog.u.uDpr, dpr);
    return prog;
  }

  // Stepping back (W.back), eased like CSS's `ease`.
  const ease = (x) => {
    // cubic-bezier(0.25, 0.1, 0.25, 1): solve for the curve's t at x
    let t = x;
    for (let i = 0; i < 6; i++) {
      const bx =
        3 * (1 - t) ** 2 * t * 0.25 + 3 * (1 - t) * t * t * 0.25 + t ** 3;
      const dx = 3 * (1 - t) ** 2 * 0.25 + 3 * t * t * 0.75;
      if (Math.abs(bx - x) < 1e-4 || dx < 1e-6) break;
      t = Math.min(1, Math.max(0, t - (bx - x) / dx));
    }
    return 3 * (1 - t) ** 2 * t * 0.1 + 3 * (1 - t) * t * t + t ** 3;
  };
  let back = { from: 1, to: 1, t0: 0, s: 0 };
  const backNow = (t) => {
    const x = back.s > 0 ? Math.min(1, (t - back.t0) / back.s) : 1;
    return back.from + (back.to - back.from) * ease(x);
  };
  W.back = (k, s = 2.6) => {
    const t = performance.now() / 1000;
    back = { from: backNow(t), to: k, t0: t, s };
  };
  // The room's dark behind the canvas (--stage-bg), for stepping back.
  let stageBg = null;
  const readStageBg = () => {
    const m = getComputedStyle(document.documentElement)
      .getPropertyValue("--stage-bg")
      .trim()
      .match(/^#([0-9a-f]{6})$/i);
    const n = m ? parseInt(m[1], 16) : 0x121110;
    return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  };

  // One picture of the waves as they are now (t in seconds).
  let tNow = last / 1000;
  function paint() {
    if (!gl || !w || !h) return;
    const t = tNow;
    const E = Mood.energy,
      X = Mood.excite,
      H = Mood.hue;
    gl.viewport(0, 0, cv.width, cv.height);
    gl.bindVertexArray(empty);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    // The background, over everything that was there.
    const { light } = W.state;
    const r1 = (v) => Math.round(v * 10) / 10;
    let pr = use(PG.bg);
    gl.uniform3fv(pr.u.uC0, hsl(H + 6, 40, r1(light * 100 + 5 + X * 5)));
    gl.uniform3fv(pr.u.uC1, hsl(H - 6, 30, r1(light * 40)));
    gl.disable(gl.BLEND);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.enable(gl.BLEND);

    // The waves.
    const count = 6 + E * 34,
      amp = 14 + E * 70,
      thrash = X * X;
    pr = use(PG.wave);
    const u = pr.u;
    gl.uniform4f(u.uPh, mod(ph), mod(ph2), mod(t * 0.2), mod(ph3 * 2.3));
    gl.uniform1f(u.uHalf, 0.6);
    gl.uniform1i(u.uNF, nf);
    if (nf) {
      gl.uniform4fv(u.uFront, fronts);
      gl.uniform2fv(u.uReach, reach);
    }
    for (let i = 0; i < MAX; i++) {
      const fade = Math.max(0, Math.min(1, count - RANK[i]));
      if (fade <= 0) continue;
      const f = i / MAX,
        base = h * (0.32 + f * 0.6);
      // Through the camera, at this wave's depth, over just what's on
      // screen, a point every 8 px on screen.
      const depth = 0.3 + f * 0.7;
      const c = Cam.view(depth),
        zoom = c.zoom;
      const b = Cam.bounds(depth),
        step = 8 / zoom,
        x0 = Math.floor((b.x0 - 24) / step) * step,
        n = Math.floor((b.x1 + 24 - x0) / step + 1e-6) + 1;
      gl.uniform4f(
        u.uWave,
        i,
        f,
        base,
        thrash > 0.01 ? amp * 0.16 * thrash * Math.sin(ph3 * 0.7 + i) : 0,
      );
      gl.uniform4f(u.uAmp, amp * (0.4 + f), amp * 0.25 * E, x0, step);
      gl.uniform4f(u.uCam, c.cx, c.cy, c.lx, c.ly);
      gl.uniform3f(u.uCam2, zoom, Math.cos(c.roll), Math.sin(c.roll));
      gl.uniform1i(u.uCount, n);
      const [cr, cg, cb] = hsl(H + f * 36 - 12, 80, 60 + f * 15);
      gl.uniform4f(
        u.uColor,
        cr,
        cg,
        cb,
        fade * (0.16 + 0.5 * (1 - Math.abs(f - 0.5) * 2)),
      );
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, n * 2);
    }

    // Its trail, and the ripples, thin rings fading as they spread: on
    // screen, where it's drawn.
    drawTrail(H);
    if (ripples.length) {
      pr = use(PG.ring);
      const [rr, rg, rb] = hsl(H + 15, 80, 75);
      for (const r of ripples) {
        const age = t - r.t0,
          k = 1 - age / r.life,
          a = Math.max(0, r.s * 0.45 * k * k);
        if (a <= 0) continue;
        gl.uniform4f(
          pr.u.uRing,
          r.x,
          r.y,
          r.r0 + age * r.v,
          (1 + r.s * 1.2 * k) / 2,
        );
        gl.uniform4f(pr.u.uColor, rr, rg, rb, a);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, (RING + 1) * 2);
      }
    }

    // Stepped back: toward the room's dark, dithered last.
    const k = backNow(performance.now() / 1000);
    if (k < 0.999) {
      stageBg ??= readStageBg();
      pr = use(PG.step);
      gl.uniform3fv(pr.u.uS, stageBg);
      gl.uniform1f(pr.u.uK, k);
      gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    }
  }
  W.draw = paint;

  // What paint() works out for each wave, as numbers.
  W.lines = () => {
    stageBg ??= readStageBg();
    const E = Mood.energy,
      H = Mood.hue,
      amp = 14 + E * 70,
      { light } = W.state;
    const waves = [];
    for (let i = 0; i < MAX; i++) {
      const fade = Math.max(0, Math.min(1, 6 + E * 34 - RANK[i]));
      if (fade <= 0) continue;
      const f = i / MAX;
      waves.push({
        i,
        base: h * (0.32 + f * 0.6),
        amp: amp * (0.4 + f),
        a: fade * (0.16 + 0.5 * (1 - Math.abs(f - 0.5) * 2)),
        rgb: hsl(H + f * 36 - 12, 80, 60 + f * 15),
      });
    }
    return {
      ph: mod(ph),
      ph2: mod(ph2),
      ph4: mod((performance.now() / 1000) * 0.2),
      ampB: amp * 0.25 * E,
      bg: [hsl(H + 6, 40, light * 100 + 5), hsl(H - 6, 30, light * 40)],
      waves,
      back: backNow(performance.now() / 1000),
      stage: stageBg,
    };
  };

  // One frame of the waves; nothing is drawn while the room isn't dimmed.
  function wavesFrame(now) {
    requestAnimationFrame(wavesFrame);
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const t = now / 1000;
    tNow = t;
    const E = Mood.energy,
      X = Mood.excite,
      mk = Mood.making,
      H = Mood.hue;
    if (Math.abs(H - cssHue) > 0.5) {
      cssHue = H;
      document.documentElement.style.setProperty("--hue", H.toFixed(1));
    }
    const speed = 0.15 + E * 1.1;
    ph += speed * dt;
    ph2 += speed * 1.7 * dt;
    ph3 += (1.5 + X * 5) * dt;
    const roomEl = document.getElementById("room");
    if (!roomEl.classList.contains("dim")) {
      ripples.length = 0;
      trail.length = 0;
      nf = 0;
      return;
    }
    // Nothing to see: hidden (kit.backdrop(0)), or covered by a creation
    // with a background of its own (creations.js). Don't draw.
    if (roomEl.classList.contains("covered") || cv.style.opacity === "0")
      return;
    track(t);

    // Ripples: at rest one every few seconds; worked up, several a second.
    due += dt * (0.3 + X * 2.6 + mk * 0.5);
    if (due >= 1) {
      due = 0;
      spawn(t, X, mk);
    }
    while (ripples.length && t - ripples[0].t0 > ripples[0].life)
      ripples.shift();
    readyFronts(t);
    paint();
  }
  requestAnimationFrame(wavesFrame);
})();
