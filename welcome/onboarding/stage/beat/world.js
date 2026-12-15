// The beatmaker's world: the synthwave sunset, in 3D, behind the console
// (beat.js). Synthwave is a style that ages well; the 3D is there to deepen
// the wireframe's sense of depth without making it ugly. So it's drawn in
// light, not modelled:
//   the sky     one pass: a gradient, the sun low on the horizon with its
//               stripes drifting down, stars; at infinity, so it never slides
//   the hills   three ridges at real distances (far ones in the haze), flat
//               silhouettes with a fine glowing line along each ridge: they
//               slide past each other as the camera drifts, which is the depth
//   the floor   a grid running towards you, its lines finer and hazier with
//               distance, brighter on the kick
//   over it     the onboarding's room and waves at the start (they fall into
//               the floor's lines as the dawn spreads from the sun), and soft
//               bursts of colour on the beat (the colour bombs)
// The camera drifts, leans a little with the pointer, nods on the kick and
// pushes in on each Amplify's drop; at the finale it sinks towards the sun.
// The colour: silver and white at first; each Amplify blends in more of the
// full synthwave, all of it at the splat.
//
// The console's 3D (console.js) draws on the same canvas after the world,
// when it's there (BeatWorld.console).
//
//   BeatWorld.open(root, {intro})  → { intro: Promise } (the pad comes in when
//                       it resolves) or null without WebGL2 or three.js
//   BeatWorld.close(now) → Promise   back into the room, and gone
//   .beat(hits, amped, downbeat)  .kick()  .bomb(color, strength, x, y)
//   .listen(on)  .level(level, final, live)  .drop(colors, level, final)
//   .splat(x, y)  .ended()  .layout()  .paint()
//   .stats             { frames, slow, color, morph } for tests
(() => {
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const T = () => window.THREE;
  const B = () => window.Beat;
  const INSTR = () => window.BeatArrange.INSTR;

  // Colour, by the level: about 20, 39, 56 and 70% after each press (eased in
  // the shader), all of it at the splat.
  const COLOR = [0, 0.28, 0.42, 0.54, 0.64, 1];
  const HZ = 0.3; // where the horizon sits on screen, from the bottom
  const FOV = 50;
  const GRID = 2.4; // metres between the floor's lines

  // ── Shaders ──
  // The palette, in black and white and in full colour; k is eased.
  const PALETTE = `
    float ease(float k) { return k * k * (3.0 - 2.0 * k); }
    vec3 cSkyTop(float k) { return mix(vec3(0.965, 0.970, 0.982), vec3(0.20, 0.07, 0.42), k); }
    vec3 cSkyLow(float k) { return mix(vec3(0.875, 0.885, 0.910), vec3(1.00, 0.36, 0.52), k); }
    vec3 cSunHi(float k)  { return mix(vec3(0.83, 0.85, 0.89), vec3(1.00, 0.90, 0.30), k); }
    vec3 cSunLo(float k)  { return mix(vec3(0.60, 0.63, 0.70), vec3(1.00, 0.16, 0.58), k); }
    vec3 cHills(float k)  { return mix(vec3(0.80, 0.82, 0.86), vec3(0.26, 0.09, 0.46), k); }
    vec3 cGround(float k) { return mix(vec3(0.915, 0.922, 0.940), vec3(0.10, 0.03, 0.20), k); }
    vec3 cGrid(float k)   { return mix(vec3(0.50, 0.54, 0.62), vec3(1.00, 0.20, 0.82), k); }
    vec3 cGridFar(float k) { return mix(vec3(0.62, 0.65, 0.72), vec3(0.20, 0.90, 1.00), k); }
  `;
  const QUAD_VS = `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
  const SKY_FS = `
    precision highp float;
    varying vec2 vUv;
    uniform vec2 uRes;
    uniform float uTime, uColor, uPulse, uHz, uSunX, uSunUp;
    ${PALETTE}
    float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    void main() {
      float k = ease(uColor);
      float aspect = uRes.x / uRes.y;
      vec2 uv = vUv;
      float x = (uv.x - uSunX) * aspect, y = uv.y;
      vec3 top = cSkyTop(k), low = cSkyLow(k);
      vec3 c = mix(low, top, pow(clamp((y - uHz) / (1.0 - uHz), 0.0, 1.0), 0.6));
      // Below the horizon (where the floor ends): its haze.
      if (y < uHz) c = mix(low, cGround(k), clamp((uHz - y) * 6.0, 0.0, 0.25));
      // Stars, high up, as the colour comes in.
      vec2 g = floor(gl_FragCoord.xy / 3.0);
      float st = step(0.9975, hash(g)) * smoothstep(uHz + 0.25, 0.95, y) * k;
      c += st * (0.6 + 0.4 * sin(uTime * 2.0 + hash(g + 3.0) * 30.0));
      // The sun: its glow breathes with the kick; a gradient disc, striped
      // across its lower half, the stripes drifting down.
      vec2 sc = vec2(0.0, uHz + 0.09 - (1.0 - uSunUp) * 0.38);
      // Narrower on a tall screen (a phone), so it stays a sun.
      float r = length(vec2(x, y) - sc), R = 0.25 * min(1.0, aspect * 0.75);
      c = mix(c, cSunHi(k), exp(-max(r - R, 0.0) * 7.0) * (0.22 + 0.12 * uPulse) * uSunUp);
      if (y > uHz) {
        float inside = smoothstep(R, R - 0.003, r);
        float lower = clamp((sc.y + 0.04 - y) / (R + 0.04), 0.0, 1.0);
        float band = fract(y * 30.0 + uTime * 0.18);
        float gap = lower * 0.6;
        float show = smoothstep(gap - 0.04, gap + 0.04, band);
        vec3 sun = mix(cSunLo(k), cSunHi(k), clamp((y - (sc.y - R)) / (2.0 * R), 0.0, 1.0));
        c = mix(c, sun, inside * mix(1.0, show, step(0.001, lower)) * uSunUp);
      }
      gl_FragColor = vec4(c, 1.0);
    }`;
  const FLOOR_VS = `
    varying vec3 vW;
    void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
  const FLOOR_FS = `
    precision highp float;
    varying vec3 vW;
    uniform float uColor, uPulse, uScroll, uGrid, uReveal, uCam;
    ${PALETTE}
    // A line every 1 (in p), a pixel or so wide, fading where they crowd.
    float line(float p) {
      float w = fwidth(p);
      float l = 1.0 - min(abs(fract(p - 0.5) - 0.5) / max(w, 1e-4), 1.0);
      return l * clamp(1.4 - w * 2.2, 0.0, 1.0);
    }
    void main() {
      float k = ease(uColor);
      float d = max(0.0, uCam - vW.z);
      vec3 c = mix(cGround(k), cSkyLow(k), 1.0 - exp(-d * 0.012));
      float lx = line(vW.x / uGrid);
      float lz = line((vW.z - uScroll) / uGrid) * uReveal;
      float fade = exp(-d * 0.011);
      vec3 gc = mix(cGridFar(k), cGrid(k), exp(-d * 0.02));
      float bright = (0.42 + 0.3 * uPulse) * (1.0 + 0.8 * k);
      c = mix(c, gc, min(1.0, max(lx, lz * (0.9 + 0.3 * uPulse)) * fade * bright));
      gl_FragColor = vec4(c, 1.0);
    }`;
  const HILL_VS = `
    attribute float aUp;
    varying float vUp;
    void main() { vUp = aUp; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
  const HILL_FS = `
    precision highp float;
    varying float vUp;
    uniform float uColor, uHaze;
    ${PALETTE}
    void main() {
      float k = ease(uColor);
      vec3 c = mix(cHills(k), cSkyLow(k), uHaze + (1.0 - vUp) * 0.25 * (1.0 - uHaze));
      gl_FragColor = vec4(c, 1.0);
    }`;
  // Over the world: the room and its waves (the intro, and the way out), and
  // the colour bombs. Premultiplied, so the bombs lay colour over the world.
  const OVER_FS = `
    precision highp float;
    varying vec2 vUv;
    uniform vec2 uRes;
    uniform float uTime, uMorph, uDark, uHz, uSunX;
    uniform float uLineY[22];
    uniform vec4 uBomb[24];
    uniform vec3 uBombC[24];
    void main() {
      vec2 uv = vUv;
      float aspect = uRes.x / uRes.y;
      float x = (uv.x - uSunX) * aspect, y = uv.y;
      float m = smoothstep(0.0, 1.0, uMorph);
      vec4 o = vec4(0.0);
      if (uDark > 0.0 || m < 1.0) {
        // The onboarding's room, dark, before the dawn; the dawn spreads from the sun.
        vec3 room = mix(vec3(0.035, 0.03, 0.08), vec3(0.09, 0.06, 0.17), uv.y);
        float front = (1.0 - uDark) * 2.6;
        vec2 sc = vec2(0.0, uHz + 0.09 - (1.0 - m) * 0.38);
        float rd = length(vec2(x, (y - sc.y) * 1.25));
        float dk = smoothstep(front - 0.6, front, rd) * step(0.0001, uDark);
        float edge = dk * (1.0 - dk) * 1.2 * step(0.001, uDark);
        // The waves: stacked sines like the room's, falling into the floor's lines.
        float lines = 0.0;
        for (int i = 0; i < 22; i++) {
          float fi = float(i), f = fi / 22.0;
          float base = 0.08 + (1.0 - f) * 0.60;
          float wy = base + sin(uv.x * 6.0 + uTime * 0.35 + fi * 0.35) * 0.04 * (0.4 + f) + sin(uv.x * 2.1 + uTime * 0.2) * 0.02;
          float dpx = abs(y - mix(wy, uLineY[i], m)) * uRes.y;
          float a = smoothstep(1.7, 0.3, dpx) + exp(-dpx * 0.35) * 0.22;
          lines += a * (0.28 + 0.5 * (1.0 - abs(f - 0.5) * 2.0));
        }
        lines = min(lines, 1.0) * (1.0 - m);
        vec3 wavec = mix(vec3(0.55, 0.45, 1.0), vec3(0.85, 0.55, 1.0), uv.x);
        o = vec4(room * dk, dk);
        o.rgb += vec3(1.0, 0.86, 0.94) * edge;
        o.a = max(o.a, edge);
        o = o * (1.0 - lines) + vec4(wavec, 1.0) * lines;
      }
      // Bombs: soft discs of colour, laid over.
      for (int i = 0; i < 24; i++) {
        vec4 b = uBomb[i];
        if (b.w <= 0.0) continue;
        float d = length((uv - b.xy) * vec2(aspect, 1.0)) / b.z;
        float a = b.w * (d < 0.4 ? mix(1.0, 0.6, d / 0.4) : 0.6 * max(0.0, 1.0 - (d - 0.4) / 0.6));
        a *= 0.85;
        o = o * (1.0 - a) + vec4(uBombC[i] * a, a);
      }
      gl_FragColor = o;
    }`;

  // ── State ──
  let renderer = null,
    cv = null,
    root = null,
    raf = 0;
  let camera = null,
    scene = null,
    sky = null,
    floor = null,
    over = null,
    overScene = null,
    quadCam = null;
  const hills = [];
  const st = {
    color: 0,
    target: 0,
    pulse: 0,
    scroll: 0,
    morph: 1,
    dark: 0,
    sunUp: 1,
    introT: -1,
    outT: -1,
    push: 0,
    sink: 0,
    listen: 0,
    level: 0,
    final: false,
    px: 0,
    py: 0,
    lean: 0,
    pitch: 0,
    frames: 0,
    slow: 0,
  };
  const bombs = [];
  let introDone = null,
    outDone = null;
  const INTRO_HOLD = 1.0,
    INTRO = 4.2,
    OUT = 2.2;
  let last = 0;

  // ── Building it ──
  function quad(material) {
    const m = new (T().Mesh)(new (T().PlaneGeometry)(2, 2), material);
    m.frustumCulled = false;
    return m;
  }
  // A ridge: smooth bumps, low in the middle so the sun shows between them.
  function ridge(x, seed, w) {
    const u = x / w;
    const mid = Math.min(1, Math.max(0, (Math.abs(u) - 0.04) / 0.5));
    const s = mid * mid * (3 - 2 * mid);
    return (
      (0.55 +
        0.4 * Math.sin(u * 7.1 + seed) +
        0.25 * Math.sin(u * 17.3 + seed * 2.1) +
        0.12 * Math.sin(u * 41 + seed * 3.7)) *
      (0.25 + 0.75 * s)
    );
  }
  function hill(dist, seed, haze, lift) {
    const THREE = T();
    const w = dist * Math.tan(((FOV / 2) * Math.PI) / 180) * 2.6 * 1.9;
    const hgt = dist * 0.06 * lift;
    const N = 140;
    const pos = [],
      up = [],
      idx = [],
      line = [];
    for (let i = 0; i <= N; i++) {
      const x = -w / 2 + (w * i) / N;
      const y = Math.max(0.05, ridge(x, seed, w / 2)) * hgt;
      pos.push(x, -2, -dist, x, y, -dist);
      up.push(0, 1);
      line.push(x, y, -dist);
      if (i < N) {
        const a = i * 2;
        idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("aUp", new THREE.Float32BufferAttribute(up, 1));
    g.setIndex(idx);
    const mat = new THREE.ShaderMaterial({
      vertexShader: HILL_VS,
      fragmentShader: HILL_FS,
      uniforms: { uColor: { value: 0 }, uHaze: { value: haze } },
      depthWrite: true,
    });
    const mesh = new THREE.Mesh(g, mat);
    mesh.renderOrder = 2;
    // The ridge, as a fine line of light.
    const lg = new THREE.LineGeometry();
    lg.setPositions(line);
    const lm = new THREE.LineMaterial({
      color: 0xffffff,
      linewidth: 1.4,
      transparent: true,
      opacity: 0.8,
      depthTest: true,
    });
    const l = new THREE.Line2(lg, lm);
    l.renderOrder = 3;
    l.computeLineDistances();
    hills.push({ mesh, line: l, mat, lm, haze });
    scene.add(mesh, l);
  }

  function build() {
    const THREE = T();
    cv = document.createElement("canvas");
    cv.className = "bm-world";
    cv.setAttribute("aria-hidden", "true");
    try {
      renderer = new THREE.WebGLRenderer({
        canvas: cv,
        antialias: true,
        alpha: false,
        powerPreference: "high-performance",
      });
    } catch {
      return false;
    }
    if (!renderer.capabilities.isWebGL2) {
      renderer.dispose();
      renderer = null;
      return false;
    }
    renderer.autoClear = false;
    renderer.setClearColor(0xeef2f8, 1);
    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 600);
    quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    sky = quad(
      new THREE.ShaderMaterial({
        vertexShader: QUAD_VS,
        fragmentShader: SKY_FS,
        depthWrite: false,
        depthTest: false,
        uniforms: {
          uRes: { value: new THREE.Vector2(1, 1) },
          uTime: { value: 0 },
          uColor: { value: 0 },
          uPulse: { value: 0 },
          uHz: { value: HZ },
          uSunX: { value: 0.5 },
          uSunUp: { value: 1 },
        },
      }),
    );
    sky.renderOrder = 0;
    scene.add(sky);
    floor = new THREE.Mesh(
      new THREE.PlaneGeometry(900, 400),
      new THREE.ShaderMaterial({
        vertexShader: FLOOR_VS,
        fragmentShader: FLOOR_FS,
        uniforms: {
          uColor: { value: 0 },
          uPulse: { value: 0 },
          uScroll: { value: 0 },
          uGrid: { value: GRID },
          uReveal: { value: 1 },
          uCam: { value: 0 },
        },
      }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, 0, -190);
    floor.renderOrder = 1;
    scene.add(floor);
    hill(260, 1.3, 0.62, 1.0);
    hill(150, 4.1, 0.38, 0.85);
    hill(80, 7.7, 0.12, 0.62);
    overScene = new THREE.Scene();
    over = quad(
      new THREE.ShaderMaterial({
        vertexShader: QUAD_VS,
        fragmentShader: OVER_FS,
        depthWrite: false,
        depthTest: false,
        transparent: true,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
        uniforms: {
          uRes: { value: new THREE.Vector2(1, 1) },
          uTime: { value: 0 },
          uMorph: { value: 1 },
          uDark: { value: 0 },
          uHz: { value: HZ },
          uSunX: { value: 0.5 },
          uLineY: { value: new Array(22).fill(0) },
          uBomb: {
            value: Array.from(
              { length: 24 },
              () => new THREE.Vector4(0, 0, 1, 0),
            ),
          },
          uBombC: {
            value: Array.from({ length: 24 }, () => new THREE.Vector3()),
          },
        },
      }),
    );
    overScene.add(over);
    return true;
  }

  // The drawing's resolution: 1.5x at most, lower if the frames come slowly.
  // Each second, if they averaged under about 50 a second, a step down (to
  // 1x at the least), so a slower Mac keeps the beat smooth.
  let ratio = 1.5;
  const pace = { n: 0, sum: 0 };
  function adapt(gap) {
    if (st.frames < 90 || gap > 100 || document.hidden) return; // the opening's compiles, or away
    pace.n++;
    pace.sum += gap;
    if (pace.n < 60) return;
    const avg = pace.sum / pace.n;
    pace.n = pace.sum = 0;
    if (avg > 20 && ratio > 1 && (devicePixelRatio || 1) > 1) {
      ratio = Math.max(1, ratio - 0.25);
      size();
    }
  }

  function size() {
    if (!renderer) return;
    const w = innerWidth,
      h = innerHeight;
    // 1.5x at most: soft gradients and fine lines look the same, at half the
    // pixels of a Retina screen's 2x.
    renderer.setPixelRatio(Math.min(ratio, devicePixelRatio || 1));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    const px = renderer.getDrawingBufferSize(new (T().Vector2)());
    sky.material.uniforms.uRes.value.copy(px);
    over.material.uniforms.uRes.value.copy(px);
    for (const h of hills) h.lm.resolution.set(px.x, px.y);
    W.console?.size?.(w, h);
  }
  const onPointer = (e) => {
    st.px = (e.clientX / innerWidth) * 2 - 1;
    st.py = (e.clientY / innerHeight) * 2 - 1;
  };

  // Where things are on screen, through the camera.
  const v3 = () => new (T().Vector3)();
  let tmp = null;
  function toScreen(x, y, z) {
    tmp.set(x, y, z).project(camera);
    return [(tmp.x + 1) / 2, (tmp.y + 1) / 2];
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
    if (now - last > 34 && st.frames > 10) st.slow++;
    adapt(now - last);
    last = now;
    st.frames++;
    const t = now / 1000;
    const S = B()?.S;

    // The intro: the room's waves fall into the floor as the dawn spreads.
    if (st.introT >= 0) {
      const k = Math.max(0, (t - st.introT - INTRO_HOLD) / INTRO);
      st.morph = Math.min(1, k);
      st.dark = 1 - Math.min(1, Math.max(0, (k - 0.1) / 0.75));
      st.sunUp = st.morph;
      if (k >= 0.7 && introDone) {
        introDone();
        introDone = null;
      }
      if (k >= 1) st.introT = -1;
    }
    // The way out: the reverse, faster.
    if (st.outT >= 0) {
      const k = Math.min(1, (t - st.outT) / OUT);
      st.dark = Math.min(1, k / 0.75);
      st.morph = 1 - Math.max(0, (k - 0.25) / 0.75);
      st.sunUp = st.morph;
      if (k >= 1 && outDone) {
        const d = outDone;
        outDone = null;
        d();
        return;
      }
    }
    st.color +=
      (st.target - st.color) * Math.min(1, dt * (st.final ? 2.6 : 1.4));
    st.pulse *= Math.exp(-dt * 6);
    st.push *= Math.exp(-dt * 0.9);
    st.sink += ((st.final ? 1 : 0) - st.sink) * Math.min(1, dt * 0.35);
    const playing = !!S?.playing;
    if (!calm.matches)
      st.scroll +=
        dt * (playing ? 2.2 + 0.7 * st.level : 0.8) * (1 + st.listen * 1.5);

    // The camera: a slow drift, a lean with the pointer, a nod on the kick,
    // in on each drop; at the finale, lower and closer, towards the sun.
    const m = calm.matches ? 0 : 1;
    st.lean += (st.px * 0.035 - st.lean) * Math.min(1, dt * 1.5);
    st.pitch += (st.py * 0.012 - st.pitch) * Math.min(1, dt * 1.5);
    const y =
      1.7 -
      0.55 * st.sink -
      0.03 * st.pulse * m +
      Math.sin(t * 0.11) * 0.06 * m;
    camera.position.set(
      Math.sin(t * 0.07) * 1.4 * m,
      y,
      -st.push * 6 - st.sink * 10,
    );
    const look =
      Math.atan(0.4 * Math.tan(((FOV / 2) * Math.PI) / 180)) +
      st.pitch * m -
      0.015 * st.sink;
    camera.rotation.set(
      look,
      -st.lean * m - Math.sin(t * 0.07) * 0.008 * m,
      Math.sin(t * 0.05) * 0.004 * m,
      "YXZ",
    );
    camera.updateMatrixWorld();
    // The horizon and the sun's place on screen, through it.
    const [sunX, hz] = toScreen(
      camera.position.x * 0,
      camera.position.y,
      camera.position.z - 5000,
    );
    const u = sky.material.uniforms;
    u.uTime.value = calm.matches ? 0 : t;
    u.uColor.value = st.color;
    u.uPulse.value = st.pulse;
    u.uHz.value = hz;
    u.uSunX.value = sunX;
    u.uSunUp.value = st.sunUp;
    const f = floor.material.uniforms;
    f.uColor.value = st.color;
    f.uPulse.value = st.pulse;
    f.uScroll.value = st.scroll % (GRID * 1000);
    f.uReveal.value = st.morph;
    f.uCam.value = camera.position.z;
    floor.position.x = camera.position.x;
    for (const h of hills) {
      h.mat.uniforms.uColor.value = st.color;
      // The ridge's light: silver at first, the grid's colour as it comes in,
      // brighter on the kick; dimmer in the haze.
      const k = st.color * st.color * (3 - 2 * st.color);
      const c = h.lm.color;
      c.setRGB(
        0.55 + 0.45 * k,
        0.6 - 0.35 * k,
        0.7 + 0.15 * k,
        T().SRGBColorSpace,
      );
      h.lm.opacity =
        (0.35 + 0.45 * k + 0.25 * st.pulse) * (1 - h.haze * 0.7) * st.morph;
    }

    renderer.clear();
    renderer.render(scene, camera);

    // Over it: the room and waves, and the bombs.
    const o = over.material.uniforms;
    let live = 0;
    for (let i = bombs.length - 1; i >= 0; i--)
      if (now - bombs[i].t0 > bombs[i].dur) bombs.splice(i, 1);
    const M = Math.max(innerWidth, innerHeight) / innerHeight;
    for (let i = 0; i < 24; i++) {
      const b = bombs[i];
      const v = o.uBomb.value[i];
      if (!b) {
        v.w = 0;
        continue;
      }
      const p = (now - b.t0) / b.dur;
      if (p < 0) {
        v.w = 0;
        continue;
      }
      live++;
      v.set(
        b.x,
        1 - b.y,
        Math.max(0.001, M * b.r * (0.3 + 0.7 * (1 - (1 - p) ** 3))),
        b.a * (p < 0.07 ? p / 0.07 : (1 - (p - 0.07) / 0.93) ** 1.6),
      );
      o.uBombC.value[i].set(b.c[0], b.c[1], b.c[2]);
    }
    if (st.dark > 0 || st.morph < 1 || live) {
      o.uTime.value = t;
      o.uMorph.value = st.morph;
      o.uDark.value = st.dark;
      o.uHz.value = hz;
      o.uSunX.value = sunX;
      // Where the floor's first lines are on screen, for the waves to fall onto.
      for (let i = 0; i < 22; i++) {
        const z =
          camera.position.z -
          2 -
          (i + 1 - ((st.scroll / GRID) % 1)) * GRID * (1 + i * 0.08);
        o.uLineY.value[i] = toScreen(camera.position.x, 0, z)[1];
      }
      renderer.render(overScene, quadCam);
    }
    W.console?.frame?.(renderer, t, dt, st);
  }

  // ── Bombs ──
  const rgb = (hex) =>
    [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  function bomb(color, strength, x, y, size) {
    if (calm.matches || !renderer) return;
    if (bombs.length >= 24) bombs.shift();
    const r = size ?? 0.2;
    bombs.push({
      c: rgb(color),
      r,
      a: strength,
      x: x ?? 0.05 + Math.random() * 0.9,
      y: y ?? 0.08 + Math.random() * 0.88,
      t0: performance.now(),
      dur: 900 + r * 2600,
    });
  }

  // ── The API ──
  const W = {
    console: null,
    open(r, { intro = true } = {}) {
      root = r;
      if (!window.THREE || !window.BeatArrange) return null;
      if (!renderer && !build()) return null;
      tmp = v3();
      root.prepend(cv);
      root.classList.add("has-world");
      Object.assign(st, {
        color: 0,
        target: 0,
        pulse: 0,
        push: 0,
        sink: 0,
        listen: 0,
        level: 0,
        final: false,
        frames: 0,
        slow: 0,
      });
      bombs.length = 0;
      size();
      addEventListener("resize", size);
      addEventListener("pointermove", onPointer, { passive: true });
      W.console?.open?.(root, renderer);
      // Its shaders compile in the background before it shows (compiling them
      // on the first frame held it for half a second); it fades in over the
      // room's own waves, which look the same.
      cv.style.opacity = "0";
      cv.style.transition = "opacity 0.5s ease";
      const ready = Promise.race([
        Promise.all([
          renderer.compileAsync?.(scene, camera),
          renderer.compileAsync?.(overScene, quadCam),
          W.console?.compile?.(renderer),
        ]).catch(() => {}),
        new Promise((r) => setTimeout(r, 2500)),
      ]);
      const me = root;
      const go = () => {
        if (root !== me) return;
        last = performance.now();
        if (st.introT >= 0) st.introT = performance.now() / 1000;
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(frame);
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            cv.style.opacity = "1";
          }),
        );
        // The room's own waves stop drawing once this covers them.
        setTimeout(() => {
          if (root === me)
            document.getElementById("room")?.classList.add("covered");
        }, 700);
      };
      ready.then(go);
      if (!intro) {
        Object.assign(st, {
          morph: 1,
          dark: 0,
          sunUp: 1,
          introT: -1,
          outT: -1,
        });
        return { intro: null };
      }
      Object.assign(st, { morph: 0, dark: 1, sunUp: 0, introT: 0, outT: -1 });
      return { intro: new Promise((res) => (introDone = res)) };
    },
    close(now) {
      document.getElementById("room")?.classList.remove("covered");
      const done = () => {
        cancelAnimationFrame(raf);
        removeEventListener("resize", size);
        removeEventListener("pointermove", onPointer);
        W.console?.close?.();
        cv?.remove();
        root = null;
      };
      if (now || !renderer || calm.matches) {
        done();
        return Promise.resolve();
      }
      st.outT = performance.now() / 1000;
      st.introT = -1;
      return new Promise(
        (res) =>
          (outDone = () => {
            done();
            res();
          }),
      );
    },
    // One step's hits: the kick bursts big; one other sound smaller (the busy
    // ticking ones only now and then); more at once the more it's amplified.
    beat(hits, amped) {
      const lvl = amped ? st.level : 0;
      const boost = 1 + 0.12 * lvl;
      const role = window.BeatArrange.role;
      const kick = hits.find((h) => role(h.id) === "kick");
      if (kick)
        bomb(
          INSTR()[kick.id].color,
          0.5 * Math.min(1, kick.vel + 0.1),
          undefined,
          undefined,
          0.3 * boost,
        );
      const rest = hits.filter(
        (h) =>
          role(h.id) !== "kick" &&
          h.vel >= 0.4 &&
          (!["hat", "shaker", "open"].includes(role(h.id)) ||
            Math.random() < 0.22),
      );
      for (let k = 0; k < Math.min(rest.length, lvl >= 3 ? 2 : 1); k++) {
        const h = rest.splice(Math.floor(Math.random() * rest.length), 1)[0];
        const big = ["bass", "chords", "pad", "lead"].includes(role(h.id))
          ? 0.26
          : 0.2;
        bomb(
          INSTR()[h.id].color,
          0.42 + 0.03 * lvl,
          undefined,
          undefined,
          big * boost * (0.85 + Math.random() * 0.3),
        );
      }
    },
    kick() {
      st.pulse = 1;
      W.console?.kick?.();
    },
    bomb(color, strength, x, y) {
      bomb(color, strength, x, y, 0.2);
    },
    listen(on) {
      st.listen = on ? 1 : 0;
      W.console?.listen?.(on);
    },
    level(level, final, live) {
      st.level = level;
      st.final = !!final;
      st.target = COLOR[final ? 5 : level] ?? 0;
      if (!live) st.color = st.target;
      W.console?.level?.(level, final);
    },
    drop(colors, level, final) {
      st.push = 0.25 + 0.12 * level;
      st.pulse = 1;
      colors.forEach((c, i) => {
        setTimeout(
          () => bomb(c, 0.55, undefined, undefined, 0.34 + Math.random() * 0.1),
          i * 70,
        );
      });
      if (final)
        colors.forEach((c, i) => {
          setTimeout(
            () => bomb(c, 0.55, undefined, undefined, 0.4),
            400 + i * 70,
          );
        });
      W.console?.drop?.(level, final);
    },
    splat(x, y) {
      W.console?.splat?.(x, y);
    },
    ended() {
      W.console?.ended?.();
    },
    layout() {
      W.console?.layout?.();
    },
    paint() {
      W.console?.paint?.();
    },
    get stats() {
      return {
        frames: st.frames,
        slow: st.slow,
        color: st.color,
        morph: st.morph,
        dark: st.dark,
        deep: !!W.console?.on,
      };
    },
    get camera() {
      return camera;
    },
  };
  window.BeatWorld = W;
})();
