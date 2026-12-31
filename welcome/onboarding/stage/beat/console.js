// The beatmaker's console in 3D: drawn by three.js on the world's
// canvas (world.js), exactly under the page's own console (beat.js), which
// keeps its buttons for tapping and its text for reading (.bm.deep in
// beat.css takes their backgrounds away).
//
// It gives the console a little depth so it doesn't read as a flat web page,
// without looking dated or chasing detail: timeless, with simple geometry.
// So it's a few simple forms, drawn in light:
//   the slab     a thick pane of glass, tilted back like a mixing desk: the
//                sunset seen through it, shifted and faintly warped, bent
//                hard round its rounded edges (refraction, a shader reading
//                the world as drawn), tinted so the keys read, a sheen, and a
//                fine line of light round its edge (the floor's line language)
//   the keys     gel, lit from inside in their colour, a glossy highlight
//                near the top; their light spills onto the glass; the step
//                playing lifts; Amplify's added ones carry a holographic sheen
//   Amplify      streaks of colour running round the edge while it listens
//                (the edge line, dashed and moving); the whole line flashes
//                on the drop
//   the ring     from where the robot lands (bot.js), over the pads: each
//                jumps as it passes, and a row Amplify brought comes in then
//   the splat    paint blobs bursting from the button at the camera; those
//                that land flatten on the glass and fade; then the glass
//                turns to moving colour under the keys
//   speakers     glass cabinets either side, their cones rings of light that
//                pulse with the kick
//
// How it lines up with the page: the page's console (.maker > .in) is tilted
// with a CSS perspective(P) rotateX(TILT); the 3D camera sits at the same
// eye, P pixels in front of the console's centre, with a frustum shifted to
// match the viewport, in CSS pixels. So each key is drawn exactly under its
// button, whatever the page's layout does.
(() => {
  const T = () => window.THREE;
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const P = 1400; // the eye's distance, px (beat.css: .bm.deep .maker > .in)
  const TILT = 9; // degrees, top away
  const DEPTH = 44; // the slab's thickness, px: a thick pane, its edges fully rounded
  const RAINBOW = ["#ff8fd8", "#c3a8ff", "#84efff", "#d6ff7f", "#ffd65c"];
  const MAX = 13 * 16;

  let root = null,
    renderer = null,
    scene = null,
    camera = null,
    group = null,
    towers = null;
  let slab = null,
    glassU = null,
    sceneTex = null,
    edge = null,
    streak = null,
    rainbow = null,
    keys = null,
    glows = null,
    panU = null;
  let keyGeo = null,
    envs = [],
    splats = [];
  let inEl = null,
    maker = null;
  const st = {
    level: 0,
    final: false,
    listen: 0,
    flash: 0,
    kick: 0,
    rain: 0,
    ended: false,
    w: 0,
    h: 0,
    cw: 0,
    ch: 0,
    relayout: 0,
    away: 0, // how far it has lifted off, px
    inT: -1, // when it began to come in (s), with the page's pads; -1: not yet
  };
  // It comes in as the page's console does (beat.css, .app.arriving: 1.2 s,
  // ease-out): the world as drawn under it is laid back over it, less and
  // less, so nothing of it shows before the pads do.
  const IN = 1.2;
  let veil = null;
  const shown = (t) => {
    if (st.inT < 0) return 0;
    if (st.inT === 0) st.inT = t;
    const x = Math.min(1, (t - st.inT) / IN);
    return 1 - (1 - x) ** 2;
  };
  let cells = []; // { x, y, w, h, el }
  const tmpM = () => new (T().Matrix4)();
  let M4 = null,
    C3 = null;

  // ── Shaders ──
  // Where the keys show, in the console's px: all of it, but on a phone the
  // part of the pads in view (swipe.js), its far edges fading.
  const CLIP = `
    uniform vec4 uClip; // left, bottom, right, top
    uniform vec2 uFade; // right, bottom
    float cut(vec2 p, float soft) {
      vec2 a = smoothstep(vec2(-soft - 0.5), vec2(0.5), p - uClip.xy);
      vec2 b = smoothstep(vec2(-soft - 0.5), vec2(0.5), uClip.zw - p);
      float f = min(1.0, (uClip.z - p.x) / max(uFade.x, 0.001));
      float g = min(1.0, (p.y - uClip.y) / max(uFade.y, 0.001));
      return a.x * a.y * b.x * b.y * mix(0.5, 1.0, max(f, 0.0)) * mix(0.5, 1.0, max(g, 0.0));
    }`;
  const KEY_VS = `
    attribute vec3 aColor;
    attribute vec4 aState; // on, soft, mine, now
    attribute float aLift;
    uniform vec2 uSize;
    varying vec3 vN, vW, vColor;
    varying vec4 vState;
    varying vec2 vQ, vAt;
    uniform vec2 uPan;
    varying float vSide;
    void main() {
      vec3 p = position + vec3(0.0, 0.0, aLift);
      vec4 w = modelMatrix * instanceMatrix * vec4(p, 1.0);
      vW = w.xyz;
      vAt = (instanceMatrix * vec4(p, 1.0)).xy + uPan;
      vN = normalize(mat3(modelMatrix) * normal);
      vQ = position.xy / uSize;
      vSide = 1.0 - step(0.6, normal.z);
      vColor = aColor;
      vState = aState;
      gl_Position = projectionMatrix * viewMatrix * w;
    }`;
  const KEY_FS = `
    precision highp float;
    uniform float uTime, uFinale;
    varying vec3 vN, vW, vColor;
    varying vec4 vState;
    varying vec2 vQ, vAt;
    varying float vSide;
    ${CLIP}
    vec3 holo(float x) { return 0.5 + 0.5 * cos(6.2831 * (x + vec3(0.0, 0.33, 0.67))); }
    void main() {
      float seen = cut(vAt, 0.0);
      if (seen <= 0.0) discard;
      vec3 n = normalize(vN), v = normalize(cameraPosition - vW);
      float on = vState.x, soft = vState.y, mine = vState.z, now = vState.w;
      float top = clamp(vQ.y + 0.5, 0.0, 1.0);
      float fres = pow(1.0 - max(dot(n, v), 0.0), 2.0);
      // Lit: gel, darker at the foot, lighter at the top, a glossy band.
      vec3 lit = mix(vColor * 0.6, mix(vColor, vec3(1.0), 0.3), top);
      float band = smoothstep(0.16, 0.0, abs(vQ.y - 0.27)) * smoothstep(0.46, 0.22, abs(vQ.x)) * (1.0 - vSide);
      lit += band * 0.5 + fres * 0.3 * vColor;
      lit = mix(lit, mix(lit, holo(vQ.x * 0.6 + vQ.y * 0.4 + uTime * 0.15), 0.22), mine);
      lit *= mix(1.0, 0.7, vSide);
      // Off: a dark glass well, a little lighter at the top; frosted at the finale.
      vec3 off = mix(vec3(0.075, 0.085, 0.14), vec3(0.12, 0.13, 0.2), top) + fres * 0.1;
      off = mix(off, vec3(1.0), uFinale * 0.32);
      vec3 c = mix(off, lit, on);
      c += now * (0.12 + 0.28 * on);
      float a = mix(mix(0.92, 0.42, uFinale), 1.0, on) * mix(1.0, 0.5, soft * on);
      gl_FragColor = vec4(c, a * seen);
    }`;
  const GLOW_VS = `
    attribute vec3 aColor;
    attribute float aGlow;
    varying vec2 vUv;
    varying vec3 vColor;
    varying float vGlow;
    varying vec2 vAt;
    uniform vec2 uPan;
    void main() {
      vUv = uv; vColor = aColor; vGlow = aGlow;
      vAt = (instanceMatrix * vec4(position, 1.0)).xy + uPan;
      gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
    }`;
  const GLOW_FS = `
    precision highp float;
    varying vec2 vUv;
    varying vec3 vColor;
    varying float vGlow;
    varying vec2 vAt;
    ${CLIP}
    void main() {
      vec2 q = abs(vUv - 0.5) * 2.0;
      float d = length(max(q - 0.32, 0.0)) / 0.68;
      float a = vGlow * pow(max(0.0, 1.0 - d), 2.2) * cut(vAt, 14.0);
      gl_FragColor = vec4(vColor * a, a);
    }`;
  const RAIN_FS = `
    precision highp float;
    uniform float uTime, uOn, uR;
    uniform vec2 uSize;
    varying vec2 vUv;
    void main() {
      // A rounded rectangle, uR px at the corners, as the glass round it (the
      // plane itself is square-cornered); a pixel to fade over at the edge.
      vec2 q = abs((vUv - 0.5) * uSize) - (uSize * 0.5 - uR);
      float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - uR;
      float k = clamp(0.5 - d, 0.0, 1.0);
      float x = vUv.x * 2.0 - uTime * 0.2 + vUv.y * 0.15;
      vec3 c[5];
      c[0] = vec3(1.0, 0.56, 0.85); c[1] = vec3(0.76, 0.66, 1.0); c[2] = vec3(0.52, 0.94, 1.0); c[3] = vec3(0.84, 1.0, 0.5); c[4] = vec3(1.0, 0.84, 0.36);
      float f = fract(x) * 5.0;
      int i = int(floor(f));
      vec3 a = c[0], b = c[1];
      if (i == 1) { a = c[1]; b = c[2]; } else if (i == 2) { a = c[2]; b = c[3]; } else if (i == 3) { a = c[3]; b = c[4]; } else if (i == 4) { a = c[4]; b = c[0]; }
      vec3 col = mix(a, b, smoothstep(0.0, 1.0, fract(f)));
      gl_FragColor = vec4(col * uOn * 0.92 * k, uOn * 0.92 * k);
    }`;
  const UV_VS = `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
  // The glass: what's behind it (the world, copied each frame before the
  // console is drawn) seen through a thick pane. The flat face shifts it a
  // little, with a slight lens and the faint ripple of real glass; the
  // rounded edges bend it hard, the colours parting; a tint keeps the keys
  // and text readable; a sheen, a highlight and a bright rim on top.
  const GLASS_VS = `
    varying vec3 vN, vV, vL;
    void main() {
      vL = position;
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      vV = mv.xyz;
      vN = normalize(normalMatrix * normal);
      gl_Position = projectionMatrix * mv;
    }`;
  const GLASS_FS = `
    uniform sampler2D uScene;
    uniform vec2 uRes, uHalf;
    uniform float uDark, uK, uThick;
    varying vec3 vN, vV, vL;
    void main() {
      vec3 n = normalize(vN), v = normalize(-vV);
      vec2 d = clamp(vL.xy / uHalf, -1.0, 1.0);
      vec3 r = refract(-v, n, 0.67);
      vec2 off = (r.xy + v.xy) * uThick;            // the bend: strong on the rounded edges
      float pr = uThick / 70.0;                      // the pixel ratio
      off -= d * 16.0 * pr;                          // a slight lens
      off += 6.0 * pr * vec2(sin(vL.x * 0.019 + vL.y * 0.011), sin(vL.y * 0.026 - vL.x * 0.009)); // the ripple
      float edge = 1.0 - abs(n.z);
      vec2 px = gl_FragCoord.xy;
      vec2 ca = off * (0.06 + 0.25 * edge);
      vec3 bg = vec3(
        texture2D(uScene, (px + off + ca) / uRes).r,
        texture2D(uScene, (px + off) / uRes).g,
        texture2D(uScene, (px + off - ca) / uRes).b);
      vec3 tint = mix(vec3(0.05, 0.06, 0.14), vec3(0.09, 0.04, 0.16), uK);
      vec3 col = mix(bg, tint, uDark * (1.0 - 0.35 * edge));
      float fres = pow(1.0 - max(dot(n, v), 0.0), 3.0);
      col += mix(vec3(0.85, 0.9, 1.0), vec3(1.0, 0.55, 0.85), uK) * fres * 0.45;
      vec3 h = normalize(normalize(vec3(-0.3, 0.8, 1.0)) + v);
      col += pow(max(dot(n, h), 0.0), 140.0) * 0.55;
      col += 0.035 * smoothstep(0.25, 0.0, abs(d.x * 0.6 + d.y - 0.35)) * (1.0 - edge); // a sheen across the face
      col += edge * 0.12;
      gl_FragColor = vec4(col, 1.0);
    }`;

  // ── The sky's reflection: a soft gradient all round, for the glass. ──
  function envFor(k) {
    const THREE = T();
    const cv = document.createElement("canvas");
    cv.width = 128;
    cv.height = 64;
    const g = cv.getContext("2d");
    const e = k * k * (3 - 2 * k);
    const mix = (a, b) =>
      a.map((x, i) => Math.round((x + (b[i] - x) * e) * 255));
    const top = mix([0.965, 0.97, 0.982], [0.2, 0.07, 0.42]),
      low = mix([0.875, 0.885, 0.91], [1, 0.36, 0.52]),
      ground = mix([0.6, 0.62, 0.66], [0.1, 0.03, 0.2]);
    const grad = g.createLinearGradient(0, 0, 0, 64);
    grad.addColorStop(0, `rgb(${top})`);
    grad.addColorStop(0.42, `rgb(${low})`);
    grad.addColorStop(0.5, "#ffffff");
    grad.addColorStop(0.56, `rgb(${ground})`);
    grad.addColorStop(1, `rgb(${ground})`);
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 64);
    // A softbox up high, for a gloss across the glass.
    g.fillStyle = "rgba(255,255,255,0.85)";
    g.fillRect(40, 12, 48, 6);
    const tex = new THREE.CanvasTexture(cv);
    tex.mapping = THREE.EquirectangularReflectionMapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    const pm = new THREE.PMREMGenerator(renderer);
    const out = pm.fromEquirectangular(tex).texture;
    pm.dispose();
    tex.dispose();
    return out;
  }

  // A rounded rectangle's outline, as points, starting at the bottom middle.
  function outline(w, h, r, n = 24) {
    const pts = [];
    const add = (x, y) => pts.push(x, y, 0);
    add(0, -h / 2);
    const corner = (cx, cy, a0) => {
      for (let i = 0; i <= n; i++) {
        const a = a0 + (i / n) * (Math.PI / 2);
        add(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      }
    };
    corner(w / 2 - r, -h / 2 + r, -Math.PI / 2);
    corner(w / 2 - r, h / 2 - r, 0);
    corner(-w / 2 + r, h / 2 - r, Math.PI / 2);
    corner(-w / 2 + r, -h / 2 + r, Math.PI);
    add(0, -h / 2);
    return pts;
  }
  function line(points, opts) {
    const THREE = T();
    const g = new THREE.LineGeometry();
    g.setPositions(points);
    if (opts.colors) g.setColors(opts.colors);
    const m = new THREE.LineMaterial({
      color: 0xffffff,
      linewidth: opts.width ?? 1.5,
      transparent: true,
      opacity: opts.opacity ?? 1,
      vertexColors: !!opts.colors,
      dashed: !!opts.dashed,
      dashSize: opts.dash ?? 120,
      gapSize: opts.gap ?? 260,
      depthWrite: false,
    });
    const l = new THREE.Line2(g, m);
    l.computeLineDistances();
    l.renderOrder = opts.order ?? 5;
    return l;
  }

  // ── Building ──
  function build() {
    const THREE = T();
    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera();
    camera.matrixAutoUpdate = false;
    M4 = tmpM();
    C3 = new THREE.Color();
    scene.add(new THREE.HemisphereLight(0xdfe6ff, 0x1a1830, 1.1));
    const sun = new THREE.DirectionalLight(0xffe6f2, 1.6);
    sun.position.set(0, 0.6, -1); // behind and above: the rim
    scene.add(sun);
    const front = new THREE.DirectionalLight(0xffffff, 0.6);
    front.position.set(-0.3, 0.8, 1);
    scene.add(front);
    group = new THREE.Group();
    group.position.set(0, 0, -P);
    group.rotation.x = (-TILT * Math.PI) / 180;
    scene.add(group);
    towers = new THREE.Group();
    towers.position.set(0, 0, -P);
    scene.add(towers);
    glassU = {
      uScene: { value: null },
      uRes: { value: new THREE.Vector2(1, 1) },
      uDark: { value: 0.6 },
      uK: { value: 0 },
      uThick: { value: 70 },
    };
    rainbow = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.ShaderMaterial({
        vertexShader: UV_VS,
        fragmentShader: RAIN_FS,
        transparent: true,
        depthWrite: false,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
        uniforms: {
          uTime: { value: 0 },
          uOn: { value: 0 },
          uSize: { value: new THREE.Vector2(1, 1) },
          uR: { value: 20 },
        },
      }),
    );
    rainbow.position.z = 0.6;
    rainbow.renderOrder = 2;
    group.add(rainbow);
    const FAR = 1e5;
    panU = {
      uPan: { value: new THREE.Vector2() },
      uClip: { value: new THREE.Vector4(-FAR, -FAR, FAR, FAR) },
      uFade: { value: new THREE.Vector2() },
    };
    const keyMat = new THREE.ShaderMaterial({
      vertexShader: KEY_VS,
      fragmentShader: KEY_FS,
      transparent: true,
      uniforms: {
        uSize: { value: new THREE.Vector2(40, 40) },
        uTime: { value: 0 },
        uFinale: { value: 0 },
        ...panU,
      },
    });
    keyGeo = new THREE.BoxGeometry(1, 1, 1);
    keys = new THREE.InstancedMesh(keyGeo, keyMat, MAX);
    keys.geometry.setAttribute(
      "aColor",
      new THREE.InstancedBufferAttribute(new Float32Array(MAX * 3), 3),
    );
    keys.geometry.setAttribute(
      "aState",
      new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4),
    );
    keys.geometry.setAttribute(
      "aLift",
      new THREE.InstancedBufferAttribute(new Float32Array(MAX), 1),
    );
    keys.count = 0;
    keys.renderOrder = 4;
    keys.frustumCulled = false;
    group.add(keys);
    const glowGeo = new THREE.PlaneGeometry(1, 1);
    glowGeo.setAttribute(
      "aColor",
      new THREE.InstancedBufferAttribute(new Float32Array(MAX * 3), 3),
    );
    glowGeo.setAttribute(
      "aGlow",
      new THREE.InstancedBufferAttribute(new Float32Array(MAX), 1),
    );
    glows = new THREE.InstancedMesh(
      glowGeo,
      new THREE.ShaderMaterial({
        vertexShader: GLOW_VS,
        fragmentShader: GLOW_FS,
        uniforms: panU,
        transparent: true,
        depthWrite: false,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneFactor,
      }),
      MAX,
    );
    glows.count = 0;
    glows.renderOrder = 3;
    glows.frustumCulled = false;
    group.add(glows);
    // The sky's reflections, one for each level: the first now, the rest one
    // a frame (each takes a few milliseconds; all at once held the intro).
    envs = [envFor(0)];
    scene.environment = envs[0];
  }

  // The keys' geometry for their size: rounded, a few segments.
  function keyGeometry(w, h) {
    const THREE = T();
    const g = new THREE.RoundedBoxGeometry(
      w,
      h,
      7,
      2,
      Math.min(9, Math.min(w, h) * 0.22),
    );
    for (const name of ["aColor", "aState", "aLift"])
      g.setAttribute(name, keys.geometry.getAttribute(name));
    keys.geometry.dispose();
    keys.geometry = g;
    keys.material.uniforms.uSize.value.set(w, h);
  }

  // A glass material for a box of this size (the world's copy shared).
  function glass(w, h) {
    const THREE = T();
    return new THREE.ShaderMaterial({
      vertexShader: GLASS_VS,
      fragmentShader: GLASS_FS,
      uniforms: {
        ...glassU,
        uHalf: { value: new THREE.Vector2(w / 2, h / 2) },
      },
    });
  }

  // The slab and its edge, for the console's size.
  function slabFor(w, h) {
    const THREE = T();
    if (slab) {
      group.remove(slab, edge, streak);
      slab.geometry.dispose();
      slab.material.dispose();
      edge.geometry.dispose();
      streak.geometry.dispose();
    }
    const R = 21;
    slab = new THREE.Mesh(
      new THREE.RoundedBoxGeometry(w + 6, h + 6, DEPTH, 6, DEPTH / 2),
      glass(w + 6, h + 6),
    );
    slab.position.z = -DEPTH / 2;
    slab.renderOrder = 1;
    const pts = outline(w + 4, h + 4, R + 2);
    edge = line(pts, { width: 1.4, opacity: 0.55, order: 6 });
    edge.position.z = 0.8;
    const colors = [];
    for (let i = 0; i < pts.length / 3; i++) {
      C3.set(
        RAINBOW[
          Math.floor((i / (pts.length / 3)) * RAINBOW.length * 2) %
            RAINBOW.length
        ],
      );
      colors.push(C3.r, C3.g, C3.b);
    }
    streak = line(pts, {
      width: 3.2,
      opacity: 0,
      colors,
      dashed: true,
      dash: 140,
      gap: 220,
      order: 7,
    });
    streak.position.z = 1;
    group.add(slab, edge, streak);
    rainbow.scale.set(w - 2, h - 2, 1);
    rainbow.material.uniforms.uSize.value.set(w - 2, h - 2);
    rainbow.material.uniforms.uR.value = R - 1;
  }

  // Speakers: where the page keeps their places, glass cabinets with rings of light.
  function towersFor() {
    const THREE = T();
    for (const c of [...towers.children]) {
      towers.remove(c);
      c.traverse?.((o) => {
        o.geometry?.dispose();
        if (o.isMesh) o.material?.dispose();
      });
    }
    const els = [...root.querySelectorAll(".tower")].filter(
      (t) => t.offsetParent,
    );
    for (const t of els) {
      const r = t.getBoundingClientRect();
      if (!r.width) continue;
      const g = new THREE.Group();
      g.userData.el = t;
      const w = r.width,
        h = r.width * (210 / 90);
      const box = new THREE.Mesh(
        new THREE.RoundedBoxGeometry(w, h, 40, 5, 20),
        glass(w, h),
      );
      box.position.z = -20;
      g.add(box);
      const rim = line(outline(w - 2, h - 2, 15), { width: 1.2, opacity: 0.5 });
      rim.position.z = 0.6;
      g.add(rim);
      g.userData.rings = [];
      for (const [y, rad] of [
        [h / 2 - (34 / 210) * h, 0.13 * w],
        [h / 2 - (92 / 210) * h, 0.34 * w],
        [h / 2 - (162 / 210) * h, 0.34 * w],
      ]) {
        const pts = [];
        for (let i = 0; i <= 48; i++) {
          const a = (i / 48) * Math.PI * 2;
          pts.push(Math.cos(a) * rad, Math.sin(a) * rad, 0);
        }
        const ring = line(pts, { width: 1.6, opacity: 0.8 });
        ring.position.set(0, y, 1);
        g.add(ring);
        const inner = line(
          pts.map((v, i) => (i % 3 === 2 ? v : v * 0.45)),
          { width: 1.2, opacity: 0.6 },
        );
        inner.position.set(0, y, 1);
        g.add(inner);
        g.userData.rings.push(ring, inner);
      }
      towers.add(g);
    }
  }

  // Where the page's console and keys are (layout, untouched by the tilt).
  function offsetIn(el) {
    let x = 0,
      y = 0;
    while (el && el !== inEl) {
      x += el.offsetLeft;
      y += el.offsetTop;
      el = el.offsetParent;
    }
    return [x, y];
  }
  function measure() {
    if (!inEl) return;
    const w = inEl.offsetWidth,
      h = inEl.offsetHeight;
    if (w !== st.w || h !== st.h) {
      st.w = w;
      st.h = h;
      slabFor(w, h);
    }
    cells = [...inEl.querySelectorAll(".grid .cell")].map((el) => {
      const [x, y] = offsetIn(el);
      return {
        x: x + el.offsetWidth / 2 - w / 2,
        y: h / 2 - (y + el.offsetHeight / 2),
        w: el.offsetWidth,
        h: el.offsetHeight,
        el,
      };
    });
    const c = cells[0];
    if (c && (c.w !== st.cw || c.h !== st.ch)) {
      st.cw = c.w;
      st.ch = c.h;
      keyGeometry(c.w, c.h);
    }
    keys.count = glows.count = Math.min(MAX, cells.length);
    cells.slice(0, MAX).forEach((c, i) => {
      M4.makeTranslation(c.x, c.y, 3.5);
      keys.setMatrixAt(i, M4);
      M4.makeScale(c.w * 2.3, c.h * 2.3, 1).setPosition(c.x, c.y, 0.9);
      glows.setMatrixAt(i, M4);
    });
    if (ring) ripple();
    keys.instanceMatrix.needsUpdate = true;
    glows.instanceMatrix.needsUpdate = true;
    towersFor();
    paint();
  }
  /** On a phone, the keys go where the pads are swiped to (swipe.js). */
  function pan() {
    const FAR = 1e5;
    const s = window.BeatSwipe;
    const v = s?.placed ? s.view : null;
    const x = v ? -v.x : 0,
      y = v ? v.y : 0;
    keys.position.set(x, y, 0);
    glows.position.set(x, y, 0);
    panU.uPan.value.set(x, y);
    panU.uFade.value.set(v?.fade[0] ?? 0, v?.fade[1] ?? 0);
    if (!v) panU.uClip.value.set(-FAR, -FAR, FAR, FAR);
    else
      panU.uClip.value.set(
        v.box[0] - st.w / 2,
        st.h / 2 - v.box[3],
        v.box[2] - st.w / 2,
        st.h / 2 - v.box[1],
      );
  }
  // The ring: each key's size, from how long since it passed.
  let ring = null; // { x, y (from the console's middle), t0 }
  const RING_V = 1500; // px a second
  function ripple() {
    const since = (performance.now() - ring.t0) / 1000;
    let busy = false;
    cells.slice(0, MAX).forEach((c, i) => {
      const t = since - Math.hypot(c.x - ring.x, c.y - ring.y) / RING_V;
      if (t < 0.5) busy = true;
      const fresh = !!c.el.closest(".row.new");
      const jump = t > 0 ? 0.34 * Math.exp(-t * 8) * Math.cos(t * 12) : 0;
      const k = Math.max(
        0.001,
        (fresh ? Math.min(1, Math.max(0, t / 0.12)) : 1) * (1 + jump),
      );
      M4.makeScale(k, k, 1).setPosition(c.x, c.y, 3.5);
      keys.setMatrixAt(i, M4);
      M4.makeScale(c.w * 2.3 * k, c.h * 2.3 * k, 1).setPosition(c.x, c.y, 0.9);
      glows.setMatrixAt(i, M4);
    });
    keys.instanceMatrix.needsUpdate = true;
    glows.instanceMatrix.needsUpdate = true;
    if (!busy) ring = null;
  }
  // Each key from its button's state.
  const lift = new Float32Array(MAX);
  const press = new Float32Array(MAX);
  function paint() {
    if (!keys || !cells.length) return;
    const col = keys.geometry.getAttribute("aColor"),
      s = keys.geometry.getAttribute("aState");
    const gc = glows.geometry.getAttribute("aColor"),
      gg = glows.geometry.getAttribute("aGlow");
    const n = Math.min(MAX, cells.length);
    for (let i = 0; i < n; i++) {
      const el = cells[i].el;
      const cl = el.classList;
      const on = cl.contains("on") ? 1 : 0,
        soft = cl.contains("soft") ? 1 : 0,
        mine = cl.contains("mine") ? 1 : 0,
        now = cl.contains("now") ? 1 : 0;
      C3.set(getRowColor(el));
      col.setXYZ(i, C3.r, C3.g, C3.b);
      gc.setXYZ(i, C3.r, C3.g, C3.b);
      s.setXYZW(i, on, soft, mine, now);
      lift[i] = on ? (now ? 7 : 3) : 0;
      gg.setX(i, on ? (soft ? 0.12 : 0.28) + now * 0.35 : 0);
    }
    col.needsUpdate = s.needsUpdate = gc.needsUpdate = gg.needsUpdate = true;
  }
  const rowColor = new WeakMap();
  function getRowColor(el) {
    const row = el.closest(".row");
    let c = rowColor.get(row);
    if (!c) {
      c = getComputedStyle(row).getPropertyValue("--c").trim() || "#ffffff";
      rowColor.set(row, c);
    }
    return c;
  }
  const onDown = (e) => {
    const c = e.target.closest?.(".bm .grid .cell");
    if (!c) return;
    const i = cells.findIndex((x) => x.el === c);
    if (i >= 0) press[i] = 1;
  };

  // The camera at the page's eye: P in front of the console's centre, its
  // frustum the viewport, in CSS px (y up).
  // The boxes are read only while things may be moving (st.relayout, after
  // a layout change, a resize or a scroll): read every frame, each forced
  // the page's styles to be worked out early.
  let box = null;
  function aim() {
    const fresh = !box || st.relayout > 0;
    if (fresh)
      box = {
        m: maker.getBoundingClientRect(),
        t: towers.children.map((g) => g.userData.el.getBoundingClientRect()),
      };
    const r = box.m;
    const cx = r.left + r.width / 2;
    let cy = r.top + r.height / 2;
    const vw = innerWidth,
      vh = innerHeight,
      n = 1;
    // The glass is see-through, more so on a small screen, where the console
    // covers most of it: the sunset still shows through.
    // On a phone the pads' names are on it, so it's darker, to read them.
    const small = window.BeatSwipe?.on ? 0.62 : 0.22;
    glassU.uDark.value = vw < 700 ? small : 0.35;
    // (as it leaves, the page's console lifts by the same amount: away())
    const cy0 = cy;
    cy -= st.away;
    camera.projectionMatrix.makePerspective(
      ((0 - cx) / P) * n,
      ((vw - cx) / P) * n,
      ((cy - 0) / P) * n,
      ((cy - vh) / P) * n,
      n,
      4000,
    );
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    camera.matrixWorld.identity();
    camera.matrixWorldInverse.identity();
    // The speakers stand flat, beside it: placed from their own boxes.
    towers.children.forEach((g, i) => {
      const t = box.t[i] ?? g.userData.el.getBoundingClientRect();
      g.position.set(
        t.left + t.width / 2 - cx,
        cy0 - (t.top + (t.width * (210 / 90)) / 2),
        0,
      );
    });
  }

  // ── Splat ──
  function splat(sx, sy) {
    const THREE = T();
    const r = maker.getBoundingClientRect();
    const cx = r.left + r.width / 2,
      cy = r.top + r.height / 2;
    const x0 = sx - cx,
      y0 = cy - sy;
    const geo = new THREE.IcosahedronGeometry(1, 2);
    for (let i = 0; i < 26; i++) {
      const a = Math.random() * Math.PI * 2,
        out = i < 9; // some fly at you, the rest land on the glass
      const m = new THREE.Mesh(
        geo,
        new THREE.MeshPhysicalMaterial({
          color: RAINBOW[i % RAINBOW.length],
          roughness: 0.2,
          clearcoat: 1,
          transparent: true,
        }),
      );
      const size = 10 + Math.random() * 26;
      m.scale.setScalar(size);
      m.position.set(x0, y0, 30);
      m.renderOrder = 9;
      const speed = 500 + Math.random() * 700;
      m.userData = {
        v: new THREE.Vector3(
          Math.cos(a) * speed,
          Math.sin(a) * speed * 0.8,
          out ? 900 + Math.random() * 600 : 220,
        ),
        out,
        t: 0,
        size,
        landed: false,
      };
      group.add(m);
      splats.push(m);
    }
    st.flash = 1;
  }
  function stepSplats(dt) {
    for (let i = splats.length - 1; i >= 0; i--) {
      const m = splats[i],
        u = m.userData;
      u.t += dt;
      if (!u.landed) {
        m.position.addScaledVector(u.v, dt);
        u.v.multiplyScalar(Math.exp(-dt * (u.out ? 0.5 : 2.4)));
        if (!u.out) u.v.z -= 1400 * dt;
        if (!u.out && m.position.z <= 2) {
          u.landed = true;
          m.position.z = 2;
          u.land = u.t;
        }
      } else {
        // Flattened on the glass, spreading a little, then fading.
        const k = Math.min(1, (u.t - u.land) / 0.18);
        m.scale.set(
          u.size * (1 + 0.7 * k),
          u.size * (1 + 0.6 * k),
          u.size * (1 - 0.9 * k),
        );
        m.material.opacity = Math.max(0, 1 - (u.t - u.land - 0.6) / 1.2);
      }
      if (
        u.t > 2.6 ||
        m.position.z > P - 40 ||
        (u.landed && m.material.opacity <= 0)
      ) {
        group.remove(m);
        m.material.dispose();
        splats.splice(i, 1);
      }
    }
  }

  // ── Each frame, after the world ──
  function frame(rend, t, dt) {
    if (!root || !maker || st.away > innerHeight * 1.2) return;
    const a = shown(t);
    if (a <= 0) return;
    if (envs.length < 6) {
      envs.push(envFor([0, 0.28, 0.42, 0.54, 0.64, 1][envs.length]));
      scene.environment = envs[st.final ? 5 : st.level] ?? scene.environment;
    }
    if (st.relayout > 0) {
      st.relayout -= dt;
      measure();
      box = null;
    } else if (ring) ripple();
    pan();
    aim();
    const k = st.final ? 1 : ([0, 0.28, 0.42, 0.54, 0.64][st.level] ?? 0);
    // The edge's light: silver, in colour as it comes in, a flash on the drop.
    st.flash *= Math.exp(-dt * 2.2);
    st.kick *= Math.exp(-dt * 7);
    C3.setRGB(0.75 + 0.25 * k, 0.8 - 0.45 * k, 0.9, T().SRGBColorSpace);
    edge.material.color.copy(C3);
    edge.material.opacity = 0.4 + 0.3 * k + 0.5 * st.flash + 0.15 * st.kick;
    edge.material.linewidth = 1.4 + 2.5 * st.flash;
    streak.material.opacity +=
      ((st.listen ? 1 : 0) - streak.material.opacity) * Math.min(1, dt * 6);
    streak.material.dashOffset = -t * 900;
    streak.visible = streak.material.opacity > 0.01;
    // The keys: lifted, pressed, eased.
    const L = keys.geometry.getAttribute("aLift");
    let moved = false;
    for (let i = 0; i < keys.count; i++) {
      press[i] *= Math.exp(-dt * 9);
      const target = lift[i] - press[i] * 6;
      const v = L.getX(i);
      if (Math.abs(v - target) > 0.05) {
        L.setX(i, v + (target - v) * Math.min(1, dt * 18));
        moved = true;
      }
    }
    if (moved) L.needsUpdate = true;
    keys.material.uniforms.uTime.value = t;
    st.rain += ((st.final ? 1 : 0) - st.rain) * Math.min(1, dt * 1.4);
    keys.material.uniforms.uFinale.value = st.rain;
    rainbow.material.uniforms.uOn.value = st.rain;
    rainbow.material.uniforms.uTime.value =
      st.ended || calm.matches ? rainbow.material.uniforms.uTime.value : t;
    rainbow.visible = st.rain > 0.005;
    // The speakers' rings pulse with the kick.
    for (const g of towers.children)
      for (const r of g.userData.rings) {
        r.scale.setScalar(1 + 0.06 * st.kick);
        r.material.opacity = 0.45 + 0.4 * st.kick;
        C3.setRGB(0.8 + 0.2 * k, 0.85 - 0.4 * k, 0.95, T().SRGBColorSpace);
        r.material.color.copy(C3);
      }
    stepSplats(dt);
    const px = rend.getDrawingBufferSize(new (T().Vector2)());
    for (const l of [edge, streak]) l.material.resolution.set(px.x, px.y);
    for (const g of towers.children)
      g.traverse((o) => o.material?.resolution?.set(px.x, px.y));
    // What's behind the glass: the world as drawn this frame.
    if (
      !sceneTex ||
      sceneTex.image.width !== px.x ||
      sceneTex.image.height !== px.y
    ) {
      sceneTex?.dispose();
      sceneTex = new (T().FramebufferTexture)(px.x, px.y);
      glassU.uScene.value = sceneTex;
      glassU.uRes.value.set(px.x, px.y);
    }
    rend.copyFramebufferToTexture(sceneTex);
    glassU.uK.value = k;
    glassU.uThick.value = 70 * rend.getPixelRatio();
    rend.clearDepth();
    rend.render(scene, camera);
    if (a < 1) {
      veil ??= makeVeil();
      const vu = veil.children[0].material.uniforms;
      vu.uTex.value = sceneTex;
      vu.uRes.value.set(px.x, px.y);
      vu.uA.value = 1 - a;
      rend.render(veil, veilCam);
    }
  }
  // The world as drawn before the console, over the whole view, at uA.
  let veilCam = null;
  function makeVeil() {
    const THREE = T();
    veilCam = new THREE.Camera();
    const q = new THREE.Scene();
    q.add(
      new THREE.Mesh(
        new THREE.PlaneGeometry(2, 2),
        new THREE.ShaderMaterial({
          uniforms: {
            uTex: { value: null },
            uRes: { value: new THREE.Vector2(1, 1) },
            uA: { value: 0 },
          },
          vertexShader:
            "void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }",
          fragmentShader:
            "uniform sampler2D uTex; uniform vec2 uRes; uniform float uA; void main() { gl_FragColor = vec4(texture2D(uTex, gl_FragCoord.xy / uRes).rgb, uA); }",
          transparent: true,
          depthTest: false,
          depthWrite: false,
        }),
      ),
    );
    q.frustumCulled = false;
    q.children[0].frustumCulled = false;
    return q;
  }

  const onScroll = () => {
    st.relayout = Math.max(st.relayout, 0.1);
  };
  const C = {
    on: false,
    open(r, rend) {
      if (!window.THREE?.RoundedBoxGeometry || !window.THREE?.Line2) return;
      root = r;
      renderer = rend;
      if (!scene) build();
      inEl = root.querySelector(".maker > .in");
      maker = root.querySelector(".maker");
      if (!inEl) return;
      Object.assign(st, {
        level: 0,
        final: false,
        listen: 0,
        flash: 0,
        kick: 0,
        rain: 0,
        ended: false,
        w: 0,
        h: 0,
        cw: 0,
        ch: 0,
        relayout: 1.5,
        away: 0,
        inT: -1,
      });
      ring = null;
      scene.environment = envs[0];
      root.classList.add("deep");
      root.addEventListener("pointerdown", onDown, true);
      root.addEventListener("scroll", onScroll, { passive: true });
      box = null;
      C.on = true;
      measure();
    },
    close() {
      root?.removeEventListener("pointerdown", onDown, true);
      root?.removeEventListener("scroll", onScroll);
      root?.classList.remove("deep");
      for (const m of splats) {
        group.remove(m);
        m.material.dispose();
      }
      splats = [];
      sceneTex?.dispose();
      sceneTex = null;
      root = null;
      inEl = null;
      maker = null;
      cells = [];
      C.on = false;
    },
    frame,
    compile(rend) {
      return rend.compileAsync?.(scene, camera);
    },
    size() {
      st.relayout = 0.5;
    },
    // The page changed: measure again for a moment (its transitions settle).
    layout() {
      st.relayout = Math.max(st.relayout, 0.9);
    },
    paint,
    // The page's pads are coming in: it comes in with them.
    appear() {
      if (st.inT < 0) st.inT = 0;
    },
    // It lifts off by this much (px), with nothing measured again.
    away(dy) {
      st.relayout = 0;
      st.away = dy;
    },
    kick() {
      st.kick = 1;
    },
    listen(on) {
      st.listen = on;
    },
    level(level, final) {
      st.level = level;
      st.final = !!final;
      scene.environment = envs[final ? 5 : level] ?? envs[0];
    },
    drop() {
      st.flash = 1;
    },
    splat,
    /** The ring, from (x, y) in the window. */
    ring(x, y) {
      const r = maker.getBoundingClientRect();
      ring = {
        x: x - r.left - r.width / 2 - keys.position.x,
        y: r.top + r.height / 2 - y - keys.position.y,
        t0: performance.now(),
      };
    },
    ended() {
      st.ended = true;
    },
  };
  const hook = () => {
    if (window.BeatWorld) window.BeatWorld.console = C;
  };
  hook();
  if (!window.BeatWorld) addEventListener("DOMContentLoaded", hook);
})();
