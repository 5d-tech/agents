// The globe: an agent that manifests itself as a globe. A globe of glowing dots, pointillist, in
// blues and violets: about 12,000 dots on an even spiral over the sphere,
// the land's bigger and brighter (globe-land.js, from Natural Earth), the
// ocean's small and faint, each its own brightness, some twinkling. A thin
// glowing rim; the far side's dots dimmed through it. It turns slowly, tilted
// like the Earth.
//
// It forms in front of them: the dots come in from a scatter around it and
// settle onto the sphere, nearest the middle first.
//
// Drawn with three.js (already in the page for creations), in one canvas over
// the waves and under the blob: every dot in one draw call, glowing
// additively. Without WebGL it's drawn on a 2D canvas, with a third of the
// dots.
//
// It speaks (part two): while its voice's caption shows (`captions {voice:
// "globe"}`), each word sends a pulse of light rippling through the dots from
// a point on its face, and beams of blue-violet light rise off its rim and
// sway, bright while it talks, then settling to a glimmer.
//
// Ops (E.ops):
//   globe {form: s}   it forms over s seconds (default 3.2) and stays, turning
//   globe.move {x, y, size, ease}   eases to a new place (fractions of the
//                     room; size a share of its height) over ease seconds
//   globe.mark {lat, lon}   their place: the dot nearest it flares, and
//                     the brightest beam rises straight out of the globe there,
//                     turning with it. `globe.mark {}` takes it away
//   globe.fly {lat, lon, s, x, fill}   the camera's flight to a place: one
//                     full orbit round the globe, then a glide in close, so
//                     the place sits at `x` across (default 0.38, leaving room
//                     for the panel on the right) and the globe is `fill`
//                     times the view's height (default 1.05). The globe stops
//                     turning. `globe.fly {home: true, s}` flies back out to
//                     where it was, and it turns again
//   globe.orbit {period}   while their place is being looked up: the
//                     camera eases off where it is onto a slow orbit round
//                     the globe, on a long oval. Close in (perigee) the whole
//                     globe still fits the view; far out (apogee) it's small
//                     and distant. It goes round, rising and dipping, until a
//                     `globe.fly`: then it zooms from wherever it is on the
//                     oval straight into the place (or home), the short way
//   globe.pick {input, chips}   they pick a spot themselves: the camera
//                     eases back so the whole globe shows (left of the panel,
//                     if it's open); it stops turning and they drag it round; a
//                     hand shows them how until they do. A tap on a land dot
//                     gives it the beam and shows Confirm; a tap on the sea
//                     says "Pick somewhere on land!". Confirm sends `input`
//                     with { picked: true, lat, lon } (the dot's). `chips`
//                     ([{label, place, lat, lon}]) are suggestions beside the
//                     globe: one turns the globe to its place and
//                     chooses it, and Confirm then also sends `chip: place`
//                     Each grab sends rings of light over the globe from
//                     where they took hold
//   globe.pick.close   picking ends (the agent sends it when the pick arrives)
//   globe.close {dissolve}   it fades away; with dissolve (seconds), its
//                     forming runs backwards: the dots drift back out to their
//                     scatter as they fade, the sky with them
// On a phone it's always whole, as wide as the screen lets it be, and where it
// sits is worked out here, not taken from the ops (globe-phone.js); a place is
// shown large, then small under its card; and two fingers zoom while they pick.
// Replayed, it waits for the scene to be live, then is simply there (formed);
// closed later in the log, it doesn't come back.
//
// window.Globe.state: { phase: "forming" | "up" | "closing", formed 0..1,
// turn (radians), dots, land, gl }; Globe.probe() renders a frame and reads it
// back ({ lit, r, g, b }: the share of lit pixels, and their mean colour).
(() => {
  const E = window.E;
  const room = () => document.getElementById("room");
  const now = () => performance.now() / 1000;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  // Where it sits (fractions of the room) and how big (of the room's height),
  // eased between where it was and where it's going (`globe.move`).
  const HOME = { x: 0.5, y: 0.47, size: 0.74 };
  let AT = { ...HOME };
  let move = null; // { from, to, t0, s }
  // On a phone it's sized by the screen's width, and where it goes is worked
  // out with what's round it (globe-phone.js). `k`: from the middle, where it
  // forms (0), to its place over the words (1).
  const onPhone = () => !!st?.phone;
  const PHONE_HOME = { x: 0.5, y: 0.47, size: 0.56, k: 0 };
  /** The camera's distance for the globe, glow and all, to be d px across. */
  const distFor = (r, d) =>
    r / Math.sin(Math.atan((d / RIM / GlobePhone.lay().h) * TAN));
  const TILT = (23.4 * Math.PI) / 180;
  const SPIN = 0.07; // radians a second
  // Its colours: blue to violet. The world is purple behind it.
  const BLUE = 220,
    VIOLET = 282;

  // ── The dots ──
  const LAND = window.GLOBE_LAND;
  const N = LAND?.dots ?? 12000;
  const bits = LAND
    ? Uint8Array.from(atob(LAND.land), (c) => c.charCodeAt(0))
    : new Uint8Array(Math.ceil(N / 8));
  const isLand = (i) => (bits[i >> 3] >> (i & 7)) & 1;
  const GOLD = Math.PI * (3 - Math.sqrt(5));
  // A small steady random per dot, so it looks the same every time.
  const rand = (i, k) => {
    const s = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453;
    return s - Math.floor(s);
  };
  // Dot i on the spiral (as scripts/globe-land.ts samples it): latitude from
  // y, longitude i·GOLD; longitude 0 faces the camera at turn 0.
  function dot(i) {
    const y = 1 - ((i + 0.5) / N) * 2;
    const r = Math.sqrt(1 - y * y);
    const lon = i * GOLD;
    return [r * Math.sin(lon), y, r * Math.cos(lon)];
  }
  let landCount = 0;
  const landIdx = [];
  for (let i = 0; i < N; i++)
    if (isLand(i)) {
      landCount++;
      landIdx.push(i);
    }
  /** A place on land, picked by k (for the sky's arcs). */
  const landDot = (k) =>
    dot(landIdx[Math.floor(rand(k, 61) * landIdx.length)] ?? 0);

  let st = null; // { t0, form, phase, closing, turn }
  let waiting = null;
  let view = null; // the renderer: gl (three.js) or flat (2D)

  // ── Drawing with three.js ──
  const VERT = `
    attribute float aLand;
    attribute float aSeed;
    attribute float aShade;
    attribute vec3 aFrom;
    uniform float uTime, uForm, uPx, uLight, uTalk;
    // Up to four pulses: where on its face (a direction in view space), and
    // when (seconds; below 0, none).
    uniform vec4 uPulse[4];
    // Their place: a direction (model space) and how lit (0..1).
    uniform vec4 uMark;
    // Grabs while picking: where on the globe (a direction, model
    // space, so the ripple stays on the spot as it turns) and when.
    uniform vec4 uGrab[3];
    varying float vAlpha;
    varying vec3 vColour;
    vec3 hsl(float h, float s, float l) {
      vec3 k = mod(vec3(0.0, 8.0, 4.0) + h / 30.0, 12.0);
      float a = s * min(l, 1.0 - l);
      return vec3(l) - a * clamp(min(k - 3.0, 9.0 - k), -1.0, 1.0);
    }
    void main() {
      // Forming: from its place in the scatter onto the sphere, the dots
      // nearest the middle of the view first.
      float k = clamp(uForm * 1.7 - aSeed * 0.7, 0.0, 1.0);
      float e = 1.0 - pow(1.0 - k, 3.0);
      vec3 p = mix(aFrom, position, e);
      vec4 mv = modelViewMatrix * vec4(p, 1.0);
      gl_Position = projectionMatrix * mv;
      // Facing us or away: the far side shows dimly through.
      vec3 n = normalize(mat3(modelViewMatrix) * position);
      float facing = dot(n, normalize(-mv.xyz));
      float front = smoothstep(-0.25, 0.35, facing);
      // Some twinkle, slowly, each at its own pace.
      float tw = aSeed > 0.62 ? 0.55 + 0.45 * sin(uTime * (0.6 + aSeed * 1.6) + aSeed * 40.0) : 1.0;
      float bright = aLand > 0.5 ? (0.85 + 1.0 * aShade * aShade) : (0.18 + 0.28 * aShade);
      // Pulses: a ring of light spreading out over the sphere from where it
      // started, fading as it goes.
      float boost = 0.0;
      for (int i = 0; i < 4; i++) {
        vec4 pu = uPulse[i];
        if (pu.w < 0.0) continue;
        float age = uTime - pu.w;
        if (age < 0.0 || age > 2.5) continue;
        float ang = acos(clamp(dot(n, pu.xyz), -1.0, 1.0));
        float ring = exp(-pow((ang - age * 1.5) / 0.2, 2.0));
        boost += ring * exp(-age * 1.2) * 1.3;
      }
      // Grabs: a flash where they took hold, then two rings of light
      // spreading over the whole globe, the sea's dots lit too.
      float grab = 0.0;
      for (int i = 0; i < 3; i++) {
        vec4 g = uGrab[i];
        if (g.w < 0.0) continue;
        float age = uTime - g.w;
        if (age < 0.0 || age > 3.0) continue;
        float ang = acos(clamp(dot(normalize(position), g.xyz), -1.0, 1.0));
        float fade = exp(-age * 1.0);
        grab += exp(-pow((ang - age * 1.35) / 0.15, 2.0)) * fade * 2.6;
        grab += exp(-pow((ang - age * 0.85) / 0.09, 2.0)) * fade * 1.2;
        grab += exp(-pow(ang / 0.14, 2.0)) * exp(-age * 3.5) * 2.2;
      }
      boost += grab * 0.55;
      // Their place: its dot blazes, the dots round it glow.
      float md = dot(position, uMark.xyz);
      boost += uMark.w * (smoothstep(0.99985, 0.99999, md) * 6.0 + smoothstep(0.992, 1.0, md) * 1.2);
      vAlpha = bright * tw * mix(0.16, 1.0, front) * e * uLight * (1.0 + boost + 0.2 * uTalk);
      vAlpha += grab * 0.9 * mix(0.1, 1.0, front) * e * uLight;
      // The rim of the sphere glows a little brighter.
      vAlpha *= 1.0 + 0.6 * pow(1.0 - abs(facing), 3.0);
      // Blue to violet: the sea's blue; the land drifts from blue to violet
      // across the globe, and its brightest dots run pale.
      float band = 0.5 + 0.5 * sin(position.y * 2.6 + position.x * 1.9 + position.z * 1.3);
      float hue = aLand > 0.5
        ? mix(${BLUE.toFixed(1)}, ${VIOLET.toFixed(1)}, clamp(band * 0.8 + aShade * 0.4 - 0.1, 0.0, 1.0))
        : mix(${BLUE.toFixed(1)} - 8.0, ${BLUE.toFixed(1)} + 25.0, aShade);
      float light = aLand > 0.5 ? 0.62 + 0.22 * aShade * aShade : 0.58;
      vColour = hsl(hue, aLand > 0.5 ? 0.85 : 0.9, light);
      // A grab's light runs pale, toward white-violet.
      vColour = mix(vColour, vec3(0.93, 0.9, 1.0), clamp(grab * 0.35, 0.0, 0.6));
      float size = aLand > 0.5 ? (1.45 + 1.3 * aShade) : (0.8 + 0.5 * aShade);
      // Capped, so close up the dots don't swell into big blots (each one a
      // patch of pixels to fill); round the far side, the sea's dots aren't
      // drawn at all (they'd hardly show through the core).
      // Far out (the loading orbit) the dots stop shrinking at 0.6 of
      // their home size, so the globe still glows, packed tighter.
      gl_PointSize = min(size * uPx * max(4.6 / -mv.z, 0.6) * mix(0.75, 1.0, front) * (1.0 + 0.3 * min(boost, 1.5) + 0.5 * min(grab, 1.5)), 6.5 * uPx);
      if (facing < -0.15 && aLand < 0.5) gl_PointSize = 0.0;
    }`;
  const FRAG = `
    varying float vAlpha;
    varying vec3 vColour;
    void main() {
      float d = length(gl_PointCoord - 0.5) * 2.0;
      float a = pow(clamp(1.0 - d, 0.0, 1.0), 1.6);
      // Premultiplied, added up: dense coasts bloom; the waves show between.
      float al = a * vAlpha;
      gl_FragColor = vec4(vColour * al, al * 0.8);
    }`;
  // Beams: thin rays of light off its rim, swaying, each its own length,
  // width and flicker; faint at rest, bright while it talks (uBeams).
  const BEAM_VERT = `
    attribute float aAngle;
    attribute float aSeed;
    attribute vec2 aCorner; // x across (-1..1), y along (0 at the rim, 1 at the tip)
    uniform float uTime;
    varying vec2 vUv;
    varying float vSeed;
    void main() {
      float a = aAngle + 0.06 * sin(uTime * (0.25 + aSeed * 0.3) + aSeed * 20.0);
      vec2 dir = vec2(cos(a), sin(a)), across = vec2(-dir.y, dir.x);
      float len = 0.22 + 0.5 * aSeed * aSeed;
      float width = (0.006 + 0.012 * aSeed) * (1.0 + aCorner.y * 2.5);
      vec2 p = dir * (0.99 + aCorner.y * len) + across * aCorner.x * width;
      vUv = aCorner;
      vSeed = aSeed;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 0.0, 1.0);
    }`;
  const BEAM_FRAG = `
    uniform float uTime, uBeams;
    varying vec2 vUv;
    varying float vSeed;
    void main() {
      float along = pow(1.0 - vUv.y, 1.8);
      float across = exp(-vUv.x * vUv.x * 3.0);
      float flicker = 0.6 + 0.4 * sin(uTime * (1.3 + vSeed * 2.0) + vSeed * 31.0);
      float a = along * across * flicker * uBeams * (0.25 + 0.5 * vSeed);
      vec3 c = mix(vec3(0.45, 0.6, 1.0), vec3(0.72, 0.5, 1.0), vSeed);
      gl_FragColor = vec4(c * a, a * 0.8);
    }`;

  // Their place's beam: a shaft of light straight out of the surface, always
  // turned to face the camera, white at its core and violet at its edge,
  // fading towards its tip, breathing a little.
  const MARK_VERT = `
    attribute vec2 aCorner; // x across (-1..1), y along (0 at the surface, 1 at the tip)
    uniform vec3 uP;
    uniform float uLen, uOn;
    varying vec2 vUv;
    varying float vVis;
    void main() {
      vec4 base = modelViewMatrix * vec4(uP, 1.0);
      vec4 tip = modelViewMatrix * vec4(uP * (1.0 + uLen * uOn), 1.0);
      vec3 axis = tip.xyz - base.xyz;
      vec3 side = normalize(cross(axis, base.xyz));
      float width = length(modelViewMatrix[0].xyz) * 0.035 * (1.0 - aCorner.y * 0.55);
      vec3 p = mix(base.xyz, tip.xyz, aCorner.y) + side * aCorner.x * width;
      vUv = aCorner;
      // Round the far side, it's hidden by the globe (all but a hint).
      float facing = dot(normalize(mat3(modelViewMatrix) * uP), normalize(-base.xyz));
      vVis = mix(0.06, 1.0, smoothstep(-0.25, 0.15, facing));
      gl_Position = projectionMatrix * vec4(p, 1.0);
    }`;
  const MARK_FRAG = `
    uniform float uOn, uTime;
    varying vec2 vUv;
    varying float vVis;
    void main() {
      float across = exp(-vUv.x * vUv.x * 4.0);
      float core = exp(-vUv.x * vUv.x * 40.0);
      float along = pow(1.0 - vUv.y, 1.3);
      float breathe = 0.85 + 0.15 * sin(uTime * 2.4);
      float a = (across * 0.7 + core) * along * uOn * breathe * vVis;
      vec3 c = mix(vec3(0.62, 0.48, 1.0), vec3(1.0, 0.97, 1.0), core);
      gl_FragColor = vec4(c * a, a * 0.8);
    }`;
  // The flare where the beam meets the globe: one soft, large point.
  const FLARE_VERT = `
    uniform vec3 uP;
    uniform float uOn, uPx;
    varying float vVis;
    void main() {
      vec4 mv = modelViewMatrix * vec4(uP, 1.0);
      gl_Position = projectionMatrix * mv;
      float facing = dot(normalize(mat3(modelViewMatrix) * uP), normalize(-mv.xyz));
      vVis = smoothstep(-0.1, 0.2, facing);
      gl_PointSize = 70.0 * uPx * uOn * (4.6 / -mv.z);
    }`;
  const FLARE_FRAG = `
    uniform float uOn, uTime;
    varying float vVis;
    void main() {
      float d = length(gl_PointCoord - 0.5) * 2.0;
      float a = pow(clamp(1.0 - d, 0.0, 1.0), 2.4) * uOn * vVis * (0.8 + 0.2 * sin(uTime * 2.4));
      gl_FragColor = vec4(vec3(0.8, 0.72, 1.0) * a, a * 0.8);
    }`;

  // The rim: a sphere a little bigger, bright only at its edge.
  const RIM_VERT = `
    varying float vEdge;
    void main() {
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      vec3 n = normalize(normalMatrix * normal);
      vEdge = 1.0 - abs(dot(n, normalize(-mv.xyz)));
      gl_Position = projectionMatrix * mv;
    }`;
  const RIM_FRAG = `
    uniform float uAlpha;
    uniform vec3 uColour;
    varying float vEdge;
    void main() {
      float a = pow(vEdge, 4.0) * uAlpha;
      gl_FragColor = vec4(uColour * a, a * 0.8);
    }`;

  function glView(cv) {
    const T = window.THREE;
    let renderer;
    try {
      renderer = new T.WebGLRenderer({
        canvas: cv,
        alpha: true,
        antialias: false,
        premultipliedAlpha: true,
        powerPreference: "high-performance",
      });
    } catch {
      return null;
    }
    // No error check after each shader links: it waits for the link on the
    // main thread, which undoes compiling ahead (a frozen frame per shader).
    renderer.debug.checkShaderErrors = false;
    renderer.setClearColor(0x000000, 0);
    const scene = new T.Scene();
    const camera = new T.PerspectiveCamera(30, 1, 0.1, 50);
    camera.position.set(0, 0, 4.6);
    const tilt = new T.Group();
    tilt.rotation.z = TILT;
    const spin = new T.Group();
    tilt.add(spin);
    scene.add(tilt);

    const pos = new Float32Array(N * 3),
      from = new Float32Array(N * 3),
      land = new Float32Array(N),
      seed = new Float32Array(N),
      shade = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const p = dot(i);
      pos.set(p, i * 3);
      // The scatter it forms from: out along its own line, and swirled.
      const out = 1.6 + rand(i, 1) * 2.4,
        sw = (rand(i, 2) - 0.5) * 1.6;
      const c = Math.cos(sw),
        s = Math.sin(sw);
      from.set(
        [
          (p[0] * c - p[2] * s) * out,
          p[1] * out + (rand(i, 3) - 0.5) * 0.8,
          (p[0] * s + p[2] * c) * out,
        ],
        i * 3,
      );
      land[i] = isLand(i);
      seed[i] = rand(i, 4);
      shade[i] = rand(i, 5);
    }
    const geo = new T.BufferGeometry();
    geo.setAttribute("position", new T.BufferAttribute(pos, 3));
    geo.setAttribute("aFrom", new T.BufferAttribute(from, 3));
    geo.setAttribute("aLand", new T.BufferAttribute(land, 1));
    geo.setAttribute("aSeed", new T.BufferAttribute(seed, 1));
    geo.setAttribute("aShade", new T.BufferAttribute(shade, 1));
    const uniforms = {
      uTime: { value: 0 },
      uForm: { value: 0 },
      uPx: { value: 1 },
      uLight: { value: 1 },
      uTalk: { value: 0 },
      uPulse: { value: [0, 1, 2, 3].map(() => new T.Vector4(0, 0, 1, -1)) },
      uMark: { value: new T.Vector4(0, 0, 1, 0) },
      uGrab: { value: [0, 1, 2].map(() => new T.Vector4(0, 0, 1, -1)) },
    };
    const mat = new T.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: T.AdditiveBlending,
      premultipliedAlpha: true,
    });
    const points = new T.Points(geo, mat);
    points.frustumCulled = false;
    spin.add(points);

    const rimU = {
      uAlpha: { value: 0 },
      uColour: { value: new T.Color().setHSL(255 / 360, 0.8, 0.62) },
    };
    const rimMat = new T.ShaderMaterial({
      vertexShader: RIM_VERT,
      fragmentShader: RIM_FRAG,
      uniforms: rimU,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: T.AdditiveBlending,
      premultipliedAlpha: true,
    });
    const rim = new T.Mesh(new T.SphereGeometry(1.06, 64, 48), rimMat);
    // A dark core, so it has a body: the waves behind are dimmed through it.
    const coreMat = new T.ShaderMaterial({
      vertexShader: RIM_VERT,
      fragmentShader: `
        uniform float uAlpha;
        varying float vEdge;
        void main() {
          float a = (1.0 - pow(vEdge, 2.5)) * uAlpha;
          gl_FragColor = vec4(vec3(0.05, 0.02, 0.1) * a, a);
        }`,
      uniforms: { uAlpha: { value: 0 } },
      transparent: true,
      depthWrite: false,
      depthTest: false,
      premultipliedAlpha: true,
    });
    const core = new T.Mesh(new T.SphereGeometry(0.99, 48, 32), coreMat);
    core.renderOrder = -1;
    scene.add(core);
    scene.add(rim);

    // The beams: one mesh of K thin quads round the rim, facing the camera
    // (the globe's silhouette is a circle in the view's plane).
    const K = 40;
    const bAngle = new Float32Array(K * 4),
      bSeed = new Float32Array(K * 4),
      bCorner = new Float32Array(K * 8),
      bIndex = [];
    for (let b = 0; b < K; b++) {
      const ang = ((b + rand(b, 7) * 0.8) / K) * Math.PI * 2,
        sd = rand(b, 8);
      [
        [-1, 0],
        [1, 0],
        [1, 1],
        [-1, 1],
      ].forEach(([x, y], v) => {
        bAngle[b * 4 + v] = ang;
        bSeed[b * 4 + v] = sd;
        bCorner.set([x, y], (b * 4 + v) * 2);
      });
      const o = b * 4;
      bIndex.push(o, o + 1, o + 2, o, o + 2, o + 3);
    }
    const beamGeo = new T.BufferGeometry();
    beamGeo.setAttribute(
      "position",
      new T.BufferAttribute(new Float32Array(K * 12), 3),
    );
    beamGeo.setAttribute("aAngle", new T.BufferAttribute(bAngle, 1));
    beamGeo.setAttribute("aSeed", new T.BufferAttribute(bSeed, 1));
    beamGeo.setAttribute("aCorner", new T.BufferAttribute(bCorner, 2));
    beamGeo.setIndex(bIndex);
    const beamU = { uTime: uniforms.uTime, uBeams: { value: 0 } };
    const beamMat = new T.ShaderMaterial({
      vertexShader: BEAM_VERT,
      fragmentShader: BEAM_FRAG,
      uniforms: beamU,
      // The quads wind clockwise as built: both sides, or they're culled.
      side: T.DoubleSide,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: T.AdditiveBlending,
      premultipliedAlpha: true,
    });
    const beams = new T.Mesh(beamGeo, beamMat);
    beams.frustumCulled = false;
    beams.renderOrder = -2;
    scene.add(beams);

    // Their place: the beam and the flare, on the turning globe.
    const markU = {
      uP: { value: new T.Vector3(0, 0, 1) },
      uLen: { value: 0.6 },
      uOn: { value: 0 },
      uTime: uniforms.uTime,
      uPx: uniforms.uPx,
    };
    const markGeo = new T.BufferGeometry();
    markGeo.setAttribute(
      "position",
      new T.BufferAttribute(new Float32Array(12), 3),
    );
    markGeo.setAttribute(
      "aCorner",
      new T.BufferAttribute(new Float32Array([-1, 0, 1, 0, 1, 1, -1, 1]), 2),
    );
    markGeo.setIndex([0, 1, 2, 0, 2, 3]);
    const glow = {
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: T.AdditiveBlending,
      premultipliedAlpha: true,
    };
    const markMat = new T.ShaderMaterial({
      vertexShader: MARK_VERT,
      fragmentShader: MARK_FRAG,
      uniforms: markU,
      side: T.DoubleSide,
      ...glow,
    });
    const markMesh = new T.Mesh(markGeo, markMat);
    markMesh.frustumCulled = false;
    const flareGeo = new T.BufferGeometry();
    flareGeo.setAttribute(
      "position",
      new T.BufferAttribute(new Float32Array(3), 3),
    );
    const flareMat = new T.ShaderMaterial({
      vertexShader: FLARE_VERT,
      fragmentShader: FLARE_FRAG,
      uniforms: markU,
      ...glow,
    });
    const flare = new T.Points(flareGeo, flareMat);
    flare.frustumCulled = false;
    spin.add(markMesh, flare);

    // What's round it: stars, the plexus, rings, arcs and the graticule
    // (globe-sky.js); no halo.
    const sky = window.GlobeSky
      ? window.GlobeSky(T, { scene, spin, tilt, uniforms, rand, landDot })
      : null;

    let w = 0,
      h = 0,
      px = 0,
      at = "";
    return {
      gl: true,
      size(cw, ch) {
        // Its pixel density: the device's, never lowered to keep frames.
        const ratio = devicePixelRatio || 1;
        const key = `${AT.x},${AT.y},${AT.size}`;
        if (cw === w && ch === h && ratio === px && key === at) return;
        if (cw !== w || ch !== h || ratio !== px) {
          renderer.setPixelRatio(ratio);
          renderer.setSize(cw, ch, false);
        }
        w = cw;
        h = ch;
        px = ratio;
        at = key;
        camera.aspect = cw / ch;
        // The globe's size is a share of the room's height; its place, a
        // shift of the view.
        const vh = 2 * 4.6 * Math.tan((30 * Math.PI) / 360);
        const scale = (AT.size * vh) / 2;
        tilt.scale.setScalar(scale);
        rim.scale.setScalar(scale);
        core.scale.setScalar(scale);
        beams.scale.setScalar(scale);
        sky?.scale(scale);
        uniforms.uPx.value = ratio * (ch / 800) * 1.7 * (AT.size / HOME.size);
      },
      // The globe's radius in the scene, for the camera's flight.
      get radius() {
        return tilt.scale.x;
      },
      project(W) {
        const v = new T.Vector3(W[0], W[1], W[2]).project(camera);
        return {
          x: ((v.x + 1) / 2) * w,
          y: ((1 - v.y) / 2) * h,
          behind: v.z > 1,
        };
      },
      // Where a point of the view (px) meets the globe's near side, in the
      // scene, or null off the globe (for picking).
      hit(x, y) {
        if (!w || !h) return null;
        const o = camera.position.clone();
        const d = new T.Vector3((x / w) * 2 - 1, 1 - (y / h) * 2, 0.5)
          .unproject(camera)
          .sub(o)
          .normalize();
        const R = tilt.scale.x;
        const b = o.dot(d),
          c = o.lengthSq() - R * R;
        const disc = b * b - c;
        if (disc < 0) return null;
        const k = -b - Math.sqrt(disc);
        if (k < 0) return null;
        return [o.x + d.x * k, o.y + d.y * k, o.z + d.z * k];
      },
      pulse(i, dir, t) {
        uniforms.uPulse.value[i].set(dir[0], dir[1], dir[2], t);
      },
      grab(i, dir, t) {
        uniforms.uGrab.value[i].set(dir[0], dir[1], dir[2], t);
      },
      draw({
        t,
        form,
        light,
        turn,
        talk = 0,
        glow = 0,
        excite = 0,
        view = null,
        mark = null,
      }) {
        // The camera: home (straight on, the globe at AT), or where the
        // flight has it.
        const v = view ?? {
          az: 0,
          el: 0,
          dist: 4.6,
          look: [0, 0, 0],
          offX: 0.5 - AT.x,
          offY: 0.5 - AT.y,
        };
        const ce = Math.cos(v.el);
        camera.position.set(
          v.dist * ce * Math.sin(v.az),
          v.dist * Math.sin(v.el),
          v.dist * ce * Math.cos(v.az),
        );
        camera.lookAt(v.look[0], v.look[1], v.look[2]);
        // The flight banks into its turn, and its lens widens at speed.
        if (v.roll) camera.rotateZ(v.roll);
        camera.fov = v.fov ?? 30;
        camera.setViewOffset(w, h, v.offX * w, v.offY * h, w, h);
        camera.updateProjectionMatrix();
        sky?.update(t, camera, form);
        // The talking beams face the camera, round the globe's middle.
        beams.quaternion.copy(camera.quaternion);
        // Their place.
        if (mark) {
          markU.uP.value.set(mark.p[0], mark.p[1], mark.p[2]);
          uniforms.uMark.value.set(mark.p[0], mark.p[1], mark.p[2], mark.on);
          flareGeo.attributes.position.array.set(mark.p);
          flareGeo.attributes.position.needsUpdate = true;
        } else uniforms.uMark.value.w = 0;
        markU.uOn.value = mark?.on ?? 0;
        markMesh.visible = flare.visible = !!mark && mark.on > 0.001;
        uniforms.uTime.value = t;
        uniforms.uForm.value = form;
        // excited, it blazes: every dot brighter, the rim and the beams too
        uniforms.uLight.value = light * (1 + 4 * excite);
        uniforms.uTalk.value = Math.max(talk, excite);
        beamU.uBeams.value = Math.max(glow, talk, excite) * form;
        rimU.uAlpha.value =
          0.3 * clamp(form * 1.4 - 0.5, 0, 1) * light * (1 + 9 * excite);
        coreMat.uniforms.uAlpha.value = 0.6 * clamp(form * 1.2 - 0.2, 0, 1);
        spin.rotation.y = turn;
        renderer.render(scene, camera);
      },
      probe() {
        const g = renderer.getContext();
        const W = g.drawingBufferWidth,
          H = g.drawingBufferHeight;
        const buf = new Uint8Array(W * H * 4);
        g.readPixels(0, 0, W, H, g.RGBA, g.UNSIGNED_BYTE, buf);
        return buf;
      },
      dispose() {
        geo.dispose();
        mat.dispose();
        rimMat.dispose();
        markGeo.dispose();
        markMat.dispose();
        flareGeo.dispose();
        flareMat.dispose();
        beamGeo.dispose();
        beamMat.dispose();
        coreMat.dispose();
        core.geometry.dispose();
        sky?.dispose();
        rim.geometry.dispose();
        renderer.dispose();
        // (a phone has little memory: given back now, not when it's noticed)
        if (E.layout.phone) renderer.forceContextLoss();
      },
    };
  }

  // ── Without WebGL: a 2D canvas, every third dot ──
  function flatView(cv) {
    const g = cv.getContext("2d");
    if (!g) return null;
    const pts = [];
    for (let i = 0; i < N; i += 3)
      pts.push({
        p: dot(i),
        land: isLand(i),
        seed: rand(i, 4),
        shade: rand(i, 5),
      });
    let w = 0,
      h = 0,
      px = 1;
    return {
      gl: false,
      size(cw, ch) {
        px = Math.min(2, devicePixelRatio || 1);
        if (cw === w && ch === h) return;
        w = cw;
        h = ch;
        cv.width = Math.round(cw * px);
        cv.height = Math.round(ch * px);
      },
      draw({ form, turn }) {
        g.setTransform(px, 0, 0, px, 0, 0);
        g.clearRect(0, 0, w, h);
        g.globalCompositeOperation = "lighter";
        const R = (AT.size * h) / 2,
          cx = AT.x * w,
          cy = AT.y * h;
        const ct = Math.cos(TILT),
          stt = Math.sin(TILT),
          cs = Math.cos(turn),
          sn = Math.sin(turn);
        for (const d of pts) {
          const k = clamp(form * 1.7 - d.seed * 0.7, 0, 1);
          if (k <= 0) continue;
          let [x, y, z] = d.p;
          [x, z] = [x * cs + z * sn, -x * sn + z * cs];
          [x, y] = [x * ct - y * stt, x * stt + y * ct];
          const front = clamp((z + 0.25) / 0.6, 0, 1);
          const bright =
            (d.land ? 0.55 + 0.45 * d.shade : 0.12 + 0.16 * d.shade) *
            (0.16 + 0.84 * front) *
            k *
            light;
          const hue = BLUE + (VIOLET - BLUE) * d.shade;
          const r = (d.land ? 1.4 : 0.9) * (h / 800) * 1.6;
          g.fillStyle = `hsla(${hue} 80% ${d.land ? 72 : 60}% / ${bright.toFixed(3)})`;
          g.beginPath();
          g.arc(cx + x * R, cy - y * R, r, 0, Math.PI * 2);
          g.fill();
        }
        g.globalCompositeOperation = "source-over";
      },
      pulse() {},
      grab() {},
      get radius() {
        return 1;
      },
      probe() {
        const d = g.getImageData(0, 0, cv.width, cv.height).data;
        return d;
      },
      dispose() {},
    };
  }

  // ── Their place, and the camera's flight ──
  const D2R = Math.PI / 180;
  const HOME_DIST = 4.6;
  const TAN = Math.tan(15 * D2R); // half the camera's 30° field of view
  // Their place: the nearest dot (a direction on the globe), and when it lit.
  let mark = null; // { p: [x, y, z], i, t0 }
  // Where the camera is, a flight under way, and one asked for but not yet
  // worked out (it needs the globe's size and turn, so it's worked out on a
  // frame).
  let pose = null; // null: home
  let flight = null; // { from, to, travel, t0, s }
  let flyAsk = null; // { lat, lon, s, x, fill, home }
  let parked = false; // the globe stops turning while the camera is on a place
  let orbit = null; // the loading orbit: { from, t0 }, set up on a frame
  let orbitAsk = false;
  let lastV = null; // the camera as last drawn

  // ── The loading orbit ──
  // Not a circle round the globe but an exaggerated oval, the apogee far
  // from the perigee; the perigee only as close as keeps the whole globe on
  // screen.
  const ORBIT = {
    period: 28, // seconds round the oval
    far: 3.6, // the apogee, in perigees
    margin: 1.14, // the perigee: the globe and its glow fit, with this to spare
    ease: 2.6, // seconds to ease from where the camera was onto the oval
    rise: 0.34, // how far the orbit tilts above and below the equator
  };
  /** The perigee: as near as the camera gets with the whole globe on screen,
   * whichever way the view is narrower. */
  function perigee(r) {
    if (onPhone()) return distFor(r, GlobePhone.lay().globe.d) * 1.05;
    const a = roomSize ? roomSize.w / roomSize.h : 16 / 10;
    const half = Math.min(15 * D2R, Math.atan(TAN * a));
    return (r / Math.sin(half)) * ORBIT.margin;
  }
  /** Where the oval has the camera at time t. The globe is at a focus of the
   * ellipse; the camera goes round at an even rate of the eccentric anomaly,
   * so it lingers far out and sweeps past close in, gently. */
  function orbitPose(o, t, r) {
    const rp = perigee(r),
      ra = rp * ORBIT.far;
    const a = (rp + ra) / 2,
      e = (ra - rp) / (ra + rp);
    // It starts a little past the perigee, already drawing away.
    const E = 0.5 + ((t - o.t0) / o.period) * Math.PI * 2;
    const th0 = trueAnomaly(0.5, e);
    const th = trueAnomaly(E, e);
    const dist = a * (1 - e * Math.cos(E));
    const orbitV = {
      az: o.from.az + (th - th0),
      el:
        0.08 +
        ORBIT.rise * Math.sin(th - th0 + 0.4) -
        ORBIT.rise * Math.sin(0.4),
      dist,
      look: [0, 0, 0],
      offX: 0,
      offY: onPhone() ? phoneOff(1) : 0,
      roll: 0.05 * Math.sin(th - th0),
      fov: 30,
    };
    // Eased on from where it was.
    const k = smoother(0, ORBIT.ease, t - o.t0);
    if (k >= 1) return orbitV;
    return blendPose(o.from, orbitV, k);
  }
  /** The angle round the focus for an eccentric anomaly E, kept continuous
   * past each full turn. */
  function trueAnomaly(E, e) {
    const th = Math.atan2(Math.sqrt(1 - e * e) * Math.sin(E), Math.cos(E) - e);
    return th + Math.PI * 2 * Math.round((E - th) / (Math.PI * 2));
  }
  /** Between two camera poses, by k (az the short way round unless `turn` is given). */
  function blendPose(a, b, k, turn) {
    let d = turn;
    if (d === undefined) {
      d = (b.az - a.az) % (Math.PI * 2);
      if (d > Math.PI) d -= Math.PI * 2;
      if (d < -Math.PI) d += Math.PI * 2;
    }
    return {
      az: a.az + d * k,
      el: mix(a.el, b.el, k),
      dist: mix(a.dist, b.dist, k),
      look: [0, 1, 2].map((j) => mix(a.look[j], b.look[j], k)),
      offX: mix(a.offX, b.offX, k),
      offY: mix(a.offY, b.offY, k),
      roll: mix(a.roll ?? 0, b.roll ?? 0, k),
      fov: mix(a.fov ?? 30, b.fov ?? 30, k),
    };
  }
  /** The zoom out of the orbit, shot like a film's: the orbit keeps going
   * under it at first (no jolt), the camera turns to find the place early,
   * swings round to it the shorter way, and pushes in long and slow, the lens
   * narrowing as it lands. */
  function zoomed(f, t) {
    const k = clamp((t - f.t0) / f.s, 0, 1);
    const live = orbitPose(f.orbit, t, view.radius);
    // The swing round, measured from the live orbit, kept continuous frame
    // to frame so it never flips the other way round the globe.
    let d = (f.to.az - live.az) % (Math.PI * 2);
    if (d > Math.PI) d -= Math.PI * 2;
    if (d < -Math.PI) d += Math.PI * 2;
    if (f.lastD !== undefined)
      d += Math.PI * 2 * Math.round((f.lastD - d) / (Math.PI * 2));
    f.lastD = d;
    const turn = smoother(0, 0.8, k);
    const push = smoother(0.1, 1, k) ** 0.8;
    const find = smoother(0, 0.55, k);
    const fly = Math.sin(Math.PI * k);
    const p = {
      az: live.az + d * turn,
      el:
        mix(live.el, f.to.el, smoother(0.05, 0.85, k)) +
        0.1 * fly * Math.sign(f.to.el || 1),
      dist: mix(live.dist, f.to.dist, push),
      look: [0, 1, 2].map((j) => mix(live.look[j], f.to.look[j], find)),
      offX: mix(live.offX, f.to.offX, smoother(0.3, 1, k)),
      offY: mix(live.offY, f.to.offY, smoother(0.3, 1, k)),
      roll: mix(live.roll, -0.08 * Math.sign(d || 1), fly) * (1 - k),
      fov: 30 + 6 * fly * (1 - k),
    };
    return { k, pose: p };
  }

  // ── Picking a spot ──
  // They turn the globe round themselves (a grabbing hand) and click a point
  // once: the dot chosen gets a beam of light, then Confirm appears. Never
  // a place on water.
  let pick = null; // { input, from, t0, az, el, vaz, vel, drag, chosen, layer, swing, zoom… }
  let pickAsk = null; // { input, chips }, asked for: set up on a frame
  let pickWaiting = null; // replayed: opened once live
  const PICK = {
    fill: 0.62, // the globe's height, of the view's
    ease: 1.6, // seconds from where the camera was
    glide: 0.22, // seconds the turn glides on after a drag
    zoomMax: 3, // scrolled in: up to this much closer
    swing: 1.4, // seconds a suggestion takes to turn the globe to its place
  };
  const TAU = Math.PI * 2;
  const HAND = `<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M17 23V11.5a2.5 2.5 0 0 1 5 0V21m0-1.5V8.5a2.5 2.5 0 0 1 5 0V21m0-1.5v-9a2.5 2.5 0 0 1 5 0V22m0-6.5a2.5 2.5 0 0 1 5 0V29c0 7-4.5 12-11.5 12h-2c-4 0-6.5-1.6-8.6-4.4L9.6 30.3a2.6 2.6 0 0 1 3.8-3.5L17 30" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  /** A point in the scene, back on the globe's own sphere (unturned, untilted): a direction. */
  function fromWorld(W, turn) {
    const ct = Math.cos(TILT),
      s2 = Math.sin(TILT);
    const x1 = W[0] * ct + W[1] * s2,
      y1 = -W[0] * s2 + W[1] * ct,
      z1 = W[2];
    const c = Math.cos(turn),
      sn = Math.sin(turn);
    const p = [x1 * c - z1 * sn, y1, x1 * sn + z1 * c];
    const len = Math.hypot(p[0], p[1], p[2]) || 1;
    return [p[0] / len, p[1] / len, p[2] / len];
  }
  /** The dot nearest a direction on the globe. */
  function nearestTo(q) {
    let best = -2,
      bi = 0;
    for (let i = 0; i < N; i++) {
      const p = dot(i);
      const d = p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
      if (d > best) {
        best = d;
        bi = i;
      }
    }
    return { i: bi, p: dot(bi) };
  }
  const latLonOf = (p) => ({
    lat: Math.asin(p[1]) / D2R,
    lon: Math.atan2(p[0], p[2]) / D2R,
  });
  /** What's under a point of the room (px): the dot, whether it's land, where. */
  function under(x, y) {
    if (!view?.hit || !st) return null;
    const W = view.hit(x, y);
    if (!W) return null;
    const n = nearestTo(fromWorld(W, st.turn));
    return { ...n, land: !!isLand(n.i), ...latLonOf(n.p) };
  }
  /** Where the globe sits while they pick: whole, left of the panel if it's open. */
  function pickOff() {
    if (onPhone()) return { offX: 0, offY: phoneOff(1) };
    const panel = room().dataset.panel === "open";
    return { offX: panel ? 0.2 : 0.5 - AT.x, offY: 0.06 };
  }
  function pickPose(t) {
    const r = view.radius;
    const off = pickOff();
    // Scrolled in: eased toward what they asked for.
    pick.zoom +=
      (pick.zoomTo - pick.zoom) * (1 - Math.exp(-(t - (pick.zt ?? t)) / 0.12));
    pick.zt = t;
    const target = {
      az: pick.az,
      el: pick.el,
      dist: pickDist(r, pick.zoom),
      look: [0, 0, 0],
      offX: off.offX,
      offY: off.offY,
      roll: 0,
      fov: 30,
    };
    const k = smoother(0, PICK.ease, t - pick.t0);
    return k >= 1 ? target : blendPose(pick.from, target, k);
  }
  /** The camera's distance while picking, scrolled in by `zoom`: the
   * globe's face is `zoom` times as big, and the camera never goes inside. */
  function pickDist(r, zoom) {
    const d0 = onPhone()
      ? distFor(r, GlobePhone.lay().globe.d)
      : r / (PICK.fill * TAN);
    return Math.max(r * 1.08, r + (d0 - r) / zoom);
  }
  /** Radians of turn per px of drag, so the surface under the pointer follows it. */
  function dragRate(zoom = pick.zoom) {
    const h = roomSize?.h || innerHeight;
    const r = view.radius,
      d = pickDist(r, zoom);
    // Near the middle of the face, a px is (d − r) / (h/2 / tan 15°) along the
    // surface, which is that over r in radians.
    return ((d - r) * (2 * TAN)) / h / r;
  }
  function openPick({ input, chips }) {
    closePick();
    const layer =
      E.el(`<div class="globe-pick" role="application" aria-label="Drag the globe, and tap a spot on land">
      <div class="hand">${HAND}</div>
      <div class="confirm"><button type="button">Confirm</button></div>
      ${chips.length ? `<div class="chips"><div class="label">Or try</div>${chips.map((c, n) => `<button type="button" data-n="${n}">${E.esc(c.label)}</button>`).join("")}</div>` : ""}
    </div>`);
    const panel = room().querySelector(".globe-panel");
    if (panel) room().insertBefore(layer, panel);
    else room().append(layer);
    const from = lastV ? { ...lastV, look: [...lastV.look] } : homePose();
    pick = {
      input,
      from,
      t0: null,
      az: from.az,
      el: clamp(from.el, -0.9, 0.9),
      vaz: 0,
      vel: 0,
      drag: null,
      chosen: null,
      layer,
      warned: 0,
      dragged: false,
      zoom: 1,
      zoomTo: 1,
    };
    const confirm = layer.querySelector(".confirm");
    const place = () => {
      const off = pickOff();
      if (onPhone()) {
        const L = GlobePhone.lay();
        const hand = layer.querySelector(".hand").style;
        hand.left = "50%";
        hand.top = `${L.globe.cy}px`;
        return;
      }
      const h = roomSize?.h || innerHeight;
      confirm.style.left = `${(0.5 - off.offX) * 100}%`;
      // Under the globe, and under its words if they reach further (a line
      // of two rows would cover it), kept on screen.
      const cap = document.getElementById("caption")?.getBoundingClientRect();
      const top = room().getBoundingClientRect().top;
      const below = cap?.height ? cap.bottom - top + 14 : 0;
      confirm.style.top = `${Math.min(h - 64, Math.max((0.5 - off.offY + PICK.fill / 2 + 0.035) * h, below))}px`;
      layer.querySelector(".hand").style.left = `${(0.5 - off.offX) * 100}%`;
      layer.querySelector(".hand").style.top = `${(0.5 - off.offY) * 100}%`;
      // The suggestions: right of the globe, level with its middle.
      const list = layer.querySelector(".chips");
      if (list) {
        const h = roomSize?.h || innerHeight;
        list.style.left = `calc(${(0.5 - off.offX) * 100}% + ${Math.round(((PICK.fill / 2) * RIM + 0.05) * h)}px)`;
        list.style.top = `${(0.5 - off.offY) * 100}%`;
      }
    };
    place();
    pick.place = place;
    const me = pick;
    // The words change under it as they come.
    const onWord = () =>
      pick === me
        ? place()
        : document.removeEventListener("caption.word", onWord);
    document.addEventListener("caption.word", onWord);
    // On a phone, two fingers zoom, toward the spot between them, and turn it
    // as they move together. One lifted, the other goes on turning it.
    const fingers = new Map();
    const between = () => {
      const [a, b] = [...fingers.values()];
      return {
        at: roomXY((a.x + b.x) / 2, (a.y + b.y) / 2),
        apart: Math.max(24, Math.hypot(a.x - b.x, a.y - b.y)),
      };
    };
    const pinch = () => {
      const { at, apart } = between();
      const u = under(...at);
      me.drag = null;
      me.vaz = me.vel = 0;
      me.pinch = { apart, zoom: me.zoom };
      me.anchor = u ? { x: at[0], y: at[1], p: u.p, t0: now() } : null;
      me.dragged = true;
      layer.classList.add("dragged");
    };
    const lifted = (e) => {
      if (!fingers.delete(e.pointerId) || !me.pinch) return;
      me.pinch = null;
      me.anchor = null;
      const [left] = fingers;
      if (!left) return;
      const [id, { x, y }] = left;
      // (moved already: letting go of it picks nothing)
      me.drag = { x, y, lx: x, ly: y, lt: now(), moved: 99, id };
    };
    layer.addEventListener("pointerdown", (e) => {
      if (pick !== me || e.target.closest(".confirm, .chips")) return;
      if (onPhone()) {
        if (fingers.size >= 2) return;
        fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (fingers.size === 2) {
          me.swing = null;
          try {
            layer.setPointerCapture(e.pointerId);
          } catch {}
          return pinch();
        }
      }
      me.drag = {
        x: e.clientX,
        y: e.clientY,
        lx: e.clientX,
        ly: e.clientY,
        lt: now(),
        moved: 0,
        id: e.pointerId,
      };
      me.anchor = null;
      me.swing = null;
      ripple(...roomXY(e.clientX, e.clientY));
      try {
        layer.setPointerCapture(e.pointerId);
      } catch {}
      layer.classList.add("grabbing");
    });
    layer.addEventListener("pointermove", (e) => {
      if (pick !== me) return;
      const finger = fingers.get(e.pointerId);
      if (finger) {
        finger.x = e.clientX;
        finger.y = e.clientY;
      }
      if (me.pinch) {
        const { at, apart } = between();
        me.zoom = me.zoomTo = clamp(
          (me.pinch.zoom * apart) / me.pinch.apart,
          1,
          PICK.zoomMax,
        );
        if (me.anchor)
          Object.assign(me.anchor, { x: at[0], y: at[1], t0: now() });
        return;
      }
      const d = me.drag;
      if (!d) return hover(e);
      if (onPhone() && d.id !== e.pointerId) return;
      const dx = e.clientX - d.lx,
        dy = e.clientY - d.ly;
      d.moved += Math.abs(dx) + Math.abs(dy);
      // The surface follows the finger, however far in they've scrolled.
      const k = dragRate();
      me.az -= dx * k;
      me.el = clamp(me.el + dy * k, -1.2, 1.2);
      const t = now(),
        dt = Math.max(0.008, t - d.lt);
      me.vaz = (-dx * k) / dt;
      me.vel = (dy * k) / dt;
      d.lx = e.clientX;
      d.ly = e.clientY;
      d.lt = t;
      if (d.moved > 6 && !me.dragged) {
        me.dragged = true;
        layer.classList.add("dragged");
      }
    });
    const up = (e) => {
      if (pick !== me) return;
      if (me.pinch) return lifted(e);
      fingers.delete(e.pointerId);
      if (!me.drag) return;
      const d = me.drag;
      me.drag = null;
      layer.classList.remove("grabbing");
      // A tap (not a drag): pick what's under it.
      if (d.moved <= 6 && e.type === "pointerup") tap(e.clientX, e.clientY);
      // Let go: it glides on a little, unless they held still at the end.
      if (now() - d.lt > 0.08) me.vaz = me.vel = 0;
    };
    layer.addEventListener("pointerup", up);
    // The scroll wheel (and a trackpad's pinch, which comes as a wheel with
    // ctrl) zooms in and out, to pick more precisely.
    layer.addEventListener(
      "wheel",
      (e) => {
        if (pick !== me) return;
        e.preventDefault();
        const dy = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaY;
        me.zoomTo = clamp(
          me.zoomTo * Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.0018)),
          1,
          PICK.zoomMax,
        );
        // Toward the pointer: what's under it is kept under it while the
        // zoom eases (each frame, in globeFrame), so they zoom in on the
        // spot they're after.
        const [x, y] = roomXY(e.clientX, e.clientY);
        // One spot for as long as the pointer stays put while they scroll.
        if (!me.anchor || Math.hypot(me.anchor.x - x, me.anchor.y - y) > 4) {
          const u = under(x, y);
          me.anchor = u ? { x, y, p: u.p, t0: now() } : null;
        } else me.anchor.t0 = now();
        me.vaz = me.vel = 0;
        layer.classList.add("dragged");
      },
      { passive: false },
    );
    layer.addEventListener("pointercancel", up);
    confirm.querySelector("button").addEventListener("click", () => {
      if (pick !== me || !me.chosen) return;
      const c = me.chosen;
      const picked = {
        picked: true,
        lat: Math.round(c.lat * 1e4) / 1e4,
        lon: Math.round(c.lon * 1e4) / 1e4,
      };
      if (c.chip) picked.chip = c.chip;
      E.send(me.input, picked);
      closePick(true);
    });
    layer.querySelectorAll(".chips button").forEach((b) => {
      b.addEventListener(
        "click",
        () => pick === me && suggest(chips[Number(b.dataset.n)]),
      );
    });
    requestAnimationFrame(() => layer.classList.add("on"));
    // Without WebGL there's no tapping the globe (the flat view can't tell
    // what's under a point): a dot on land facing them is chosen for them,
    // so Confirm is there and they're never stuck.
    if (!view?.hit) {
      const facing = [];
      for (let i = 0; i < N; i += 7)
        if (isLand(i) && toWorld(dot(i), st?.turn ?? 0, 1)[2] > 0.6)
          facing.push(i);
      const i = facing[Math.floor(Math.random() * facing.length)];
      if (i !== undefined) {
        const p = dot(i);
        pick.chosen = { i, p, land: true, ...latLonOf(p) };
        mark = { i, p, t0: now() };
        layer.classList.add("chosen");
      }
    }
  }
  /** Room px of a pointer event. */
  function roomXY(x, y) {
    const b = room().getBoundingClientRect();
    return [x - b.left, y - b.top];
  }
  let hoverAt = 0;
  function hover(e) {
    const t = now();
    if (t - hoverAt < 0.05) return;
    hoverAt = t;
    const u = under(...roomXY(e.clientX, e.clientY));
    pick.layer.classList.toggle("over-land", !!u?.land);
  }
  function tap(x, y) {
    const at = roomXY(x, y);
    let u = under(...at);
    if (!u) return;
    // A thumb isn't that exact: the sea right by land is that land.
    if (!u.land && onPhone()) u = shore(...at) ?? u;
    if (!u.land) {
      // The sea: said at once, in the globe's voice (not too often).
      const t = now();
      if (t - pick.warned > 2.5) {
        pick.warned = t;
        E.caption("Pick somewhere on land!");
      }
      return;
    }
    choose(u);
  }
  /** The land nearest a point (px), within a thumb's miss of it. */
  function shore(x, y) {
    for (const r of [5, 10, 15])
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * TAU;
        const u = under(x + r * Math.cos(a), y + r * Math.sin(a));
        if (u?.land) return u;
      }
    return null;
  }
  /** A grab: where they took hold, rings of light spread over
   * the globe, staying on that spot as it turns, with a soft tap. Off the
   * globe, nothing. */
  let grabs = 0;
  function ripple(x, y) {
    if (!view?.hit || !st) return;
    const W = view.hit(x, y);
    if (!W) return;
    view.grab(grabs++ % 3, fromWorld(W, st.turn), now());
    // its sound spreads out with it (sound/sfx.js)
    window.Sfx?.play("glow", { x });
  }
  function choose(u) {
    pick.chosen = u;
    mark = { i: u.i, p: u.p, t0: now() };
    pick.place();
    pick.layer.classList.add("chosen");
    if (E.sound?.started) E.sound.op({ op: "sfx", name: "select", level: -14 });
    pick.layer.querySelectorAll(".chips button").forEach((b) => {
      b.classList.toggle("on", !!u.chip && b.textContent === u.label);
    });
    pick.layer.querySelector(".confirm button")?.focus({ preventScroll: true });
  }
  /** A suggestion: the globe turns, the short way, to face its place
   * (zoomed back out), and its dot is chosen, for Confirm. */
  function suggest(c) {
    if (!c) return;
    const n = nearest(c.lat, c.lon);
    const W = toWorld(n.p, st?.turn ?? 0, 1);
    let az = Math.atan2(W[0], W[2]);
    az = pick.az + ((((az - pick.az) % TAU) + TAU * 1.5) % TAU) - TAU / 2;
    pick.swing = {
      az0: pick.az,
      el0: pick.el,
      az,
      el: clamp(Math.asin(W[1]), -1.2, 1.2),
      t0: now(),
    };
    pick.vaz = pick.vel = 0;
    pick.anchor = null;
    pick.zoomTo = 1;
    pick.layer.classList.add("dragged");
    choose({
      ...n,
      land: true,
      lat: c.lat,
      lon: c.lon,
      chip: c.place,
      label: c.label,
    });
    // Anywhere: the globe says where it picked.
    if (c.place !== c.label) E.caption(`How about ${c.place}?`);
  }
  /** Ends picking. Confirmed, the camera holds where it is until the orbit. */
  function closePick(confirmed = false) {
    pickAsk = null;
    if (!pick) return;
    const p = pick;
    pick = null;
    if (confirmed && lastV) {
      pose = { ...lastV, look: [...lastV.look] };
      parked = true;
    }
    p.layer.classList.remove("on");
    p.layer.classList.add("out");
    setTimeout(() => p.layer.remove(), 600);
  }

  /** The dot nearest a latitude and longitude, and its direction. */
  function nearest(lat, lon) {
    const f = lat * D2R,
      l = lon * D2R;
    const q = [
      Math.cos(f) * Math.sin(l),
      Math.sin(f),
      Math.cos(f) * Math.cos(l),
    ];
    let best = -2,
      bi = 0;
    for (let i = 0; i < N; i++) {
      const p = dot(i);
      const d = p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
      if (d > best) {
        best = d;
        bi = i;
      }
    }
    return { i: bi, p: dot(bi) };
  }
  /** A point on the globe, turned and tilted as it's drawn, at radius r. */
  function toWorld(p, turn, r) {
    const c = Math.cos(turn),
      sn = Math.sin(turn);
    const x1 = p[0] * c + p[2] * sn,
      y1 = p[1],
      z1 = -p[0] * sn + p[2] * c;
    const ct = Math.cos(TILT),
      st2 = Math.sin(TILT);
    return [(x1 * ct - y1 * st2) * r, (x1 * st2 + y1 * ct) * r, z1 * r];
  }
  const homePose = () => ({
    az: 0,
    el: 0,
    dist: onPhone()
      ? distFor(view.radius, GlobePhone.lay().globe.d)
      : HOME_DIST,
    look: [0, 0, 0],
    offX: 0.5 - AT.x,
    offY: onPhone() ? phoneOff(AT.k) : 0.5 - AT.y,
  });
  /** On a phone: the view's shift for the globe's middle, by `k` (AT.k). */
  function phoneOff(k) {
    const { globe, h } = GlobePhone.lay();
    return mix(0.5 - PHONE_HOME.y, 0.5 - globe.cy / h, k);
  }
  /** Where the camera ends over a place: a little off its normal (so its beam
   * leans, rather than pointing at the lens), near enough that the globe is
   * `fill` view-heights across, with the place at `x` across. */
  function placePose(p, turn, r, x = null, fill = 1.05) {
    const W = toWorld(p, turn, r);
    const len = Math.hypot(W[0], W[1], W[2]) || 1;
    if (onPhone()) {
      // Whole, its place facing them: large over the words; then small,
      // under its card, as that comes down (st.card).
      const { globe, small, h } = GlobePhone.lay();
      const k = smoother(0, 1, st.card);
      room().style.setProperty("--globe-cx", "50%");
      return {
        az: Math.atan2(W[0], W[2]) + 0.12,
        el: clamp(Math.asin(W[1] / len) - 0.2, -1.1, 1.1),
        dist: distFor(r, mix(globe.d, small.d, k)),
        look: [0, 0, 0],
        offX: 0,
        offY: 0.5 - mix(globe.cy, small.cy, k) / h,
        at: { p, fill, x },
      };
    }
    const pose = {
      // Beside the panel (no x), the place sits nearer the globe's middle,
      // so moving the globe left never takes it off the screen.
      az: Math.atan2(W[0], W[2]) + (x === null ? 0.12 : 0.32),
      el: clamp(Math.asin(W[1] / len) - 0.2, -1.1, 1.1),
      dist: r / (fill * TAN),
      look: W,
      offX: 0.5 - (x ?? 0.38),
      // A little above the middle, leaving room under it for the words and the box.
      offY: 0.09,
    };
    if (x === null) beside(pose, r, fill);
    pose.at = { p, fill, x, key: sizeKey() };
    return pose;
  }
  const RIM = 1.07; // the rim's glow, of the globe's radius
  const sizeKey = () => (roomSize ? `${roomSize.w}x${roomSize.h}` : "");
  /** Lands the globe just left of the panel: its edge a gap from
   * the panel's, never under it; smaller if it wouldn't fit. Sets the pose's
   * distance and offX, and --globe-cx on the room for the words under it. */
  function beside(pose, r, _fill) {
    const w = roomSize?.w || innerWidth,
      h = roomSize?.h || innerHeight;
    const b = window.GlobePanel?.box(w) ?? { left: w * 0.575, gap: 28 };
    const right = (b.left - b.gap) / w; // where its edge may come to, of the width
    // Too wide for the room left of the panel (more than a quarter of it cut
    // off on the left): further away until it fits.
    for (let n = 0; n < 6; n++) {
      const e = extent(pose, RIM * r, w / h);
      if (e.max - e.min <= right * 1.25) break;
      pose.dist *= Math.min(1.5, (e.max - e.min) / (right * 1.25));
    }
    // Its glowing rim, not only its dots, keeps clear of the panel.
    const e = extent(pose, RIM * r, w / h);
    pose.offX = e.max - right;
    room().style.setProperty(
      "--globe-cx",
      `${(((e.min + e.max) / 2 - pose.offX) * 100).toFixed(2)}%`,
    );
  }
  /** How far across the view (fractions, with no shift) the globe's outline
   * reaches, for a pose looking at a place off its middle: the circle where
   * the camera's lines touch the sphere, projected. */
  function extent(pose, r, aspect) {
    const C = [
      pose.dist * Math.cos(pose.el) * Math.sin(pose.az),
      pose.dist * Math.sin(pose.el),
      pose.dist * Math.cos(pose.el) * Math.cos(pose.az),
    ];
    const f = norm([
      pose.look[0] - C[0],
      pose.look[1] - C[1],
      pose.look[2] - C[2],
    ]);
    const rt = norm([-f[2], 0, f[0]]);
    const d2 = C[0] * C[0] + C[1] * C[1] + C[2] * C[2];
    const k = (r * r) / d2;
    const S = [C[0] * k, C[1] * k, C[2] * k];
    const rho = r * Math.sqrt(Math.max(0, 1 - k));
    // Two directions across the circle.
    const n = norm(C);
    const a = norm(Math.abs(n[1]) < 0.9 ? [n[2], 0, -n[0]] : [1, 0, 0]);
    const c2 = [
      n[1] * a[2] - n[2] * a[1],
      n[2] * a[0] - n[0] * a[2],
      n[0] * a[1] - n[1] * a[0],
    ];
    let min = Infinity,
      max = -Infinity;
    for (let i = 0; i < 72; i++) {
      const t = (i / 72) * Math.PI * 2;
      const P = [0, 1, 2].map(
        (j) => S[j] + rho * (Math.cos(t) * a[j] + Math.sin(t) * c2[j]),
      );
      const v = [P[0] - C[0], P[1] - C[1], P[2] - C[2]];
      const z = v[0] * f[0] + v[1] * f[1] + v[2] * f[2];
      if (z <= 0) continue;
      const x =
        0.5 +
        (0.5 * (v[0] * rt[0] + v[1] * rt[1] + v[2] * rt[2])) /
          z /
          (TAN * aspect);
      min = Math.min(min, x);
      max = Math.max(max, x);
    }
    return { min, max };
  }
  const norm = (a) => {
    const l = Math.hypot(a[0], a[1], a[2]) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
  };
  const smooth = (a, b, k) => {
    const x = clamp((k - a) / (b - a), 0, 1);
    return x * x * (3 - 2 * x);
  };
  const mix = (a, b, k) => a + (b - a) * k;
  // Smootherstep: starts and lands more gently than smoothstep.
  const smoother = (a, b, k) => {
    const x = clamp((k - a) / (b - a), 0, 1);
    return x * x * x * (x * (x * 6 - 15) + 10);
  };
  const outCubic = (a, b, k) => 1 - (1 - clamp((k - a) / (b - a), 0, 1)) ** 3;
  /** The camera now, on its flight, shot like a film's: it draws back a
   * little first; sweeps round on an arc that rises over the globe, banking
   * into the turn, its lens widening at speed; finds the place (looks to it)
   * before it gets there; and pushes in, slowing long and gently. */
  function flown(f, t) {
    const k = clamp((t - f.t0) / f.s, 0, 1);
    const sweep = smoother(0.04, 0.9, k);
    const fly = Math.sin(Math.PI * smoother(0.04, 0.88, k)); // 0 → 1 → 0, at speed
    const mid = f.mid;
    // Distance: back out to the middle, then the long push in.
    const out = smoother(0, 0.32, k),
      push = outCubic(0.5, 1, k);
    const dist = mix(mix(f.from.dist, mid.dist, out), f.to.dist, push);
    // Height: an arc over the top on the way round.
    const el = mix(f.from.el, f.to.el, smoother(0.45, 1, k)) + mid.lift * fly;
    // Where it looks: back to the globe's middle, then to the place, early.
    const away = smoother(0, 0.25, k),
      find = smoother(0.45, 0.85, k);
    const two = (a, m, b) => mix(mix(a, m, away), b, find);
    return {
      k,
      pose: {
        az: f.from.az + f.travel * sweep,
        el: clamp(el, -1.25, 1.25),
        dist,
        look: [0, 1, 2].map((j) => two(f.from.look[j], 0, f.to.look[j])),
        offX: two(f.from.offX, mid.offX, f.to.offX),
        offY: two(f.from.offY, mid.offY, f.to.offY),
        roll: -mid.bank * Math.sign(f.travel || 1) * fly,
        fov: 30 + mid.widen * fly,
      },
    };
  }
  /** Works out a flight that was asked for, now the globe is drawn. */
  function takeOff(t) {
    const a = flyAsk;
    flyAsk = null;
    const from = pose ?? homePose();
    const r = view.radius;
    // Out of the loading orbit: a zoom from wherever it is on the oval.
    if (orbit && a.s > 0) {
      const to = a.home
        ? homePose()
        : placePose(
            Number.isFinite(a.lat) && Number.isFinite(a.lon)
              ? nearest(a.lat, a.lon).p
              : (mark?.p ?? [0, 0, 1]),
            st.turn,
            r,
            a.x,
            a.fill,
          );
      parked = !a.home;
      flight = { zoom: true, orbit, to, t0: t, s: a.s, home: a.home };
      orbit = null;
      return;
    }
    orbit = null;
    if (a.home) {
      const to = homePose();
      let d = (to.az - from.az) % (Math.PI * 2);
      if (d > Math.PI) d -= Math.PI * 2;
      if (d < -Math.PI) d += Math.PI * 2;
      flight = {
        from,
        to,
        travel: d,
        t0: t,
        s: a.s,
        mid: {
          lift: 0.15,
          dist: HOME_DIST * 1.08,
          offX: to.offX,
          offY: to.offY,
          bank: 0.05,
          widen: 3,
        },
        home: true,
      };
    } else {
      parked = true;
      const p =
        Number.isFinite(a.lat) && Number.isFinite(a.lon)
          ? nearest(a.lat, a.lon).p
          : (mark?.p ?? [0, 0, 1]);
      const to = placePose(p, st.turn, r, a.x, a.fill);
      // One full orbit, then on round to the place.
      const d =
        (((to.az - from.az) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
      // Rising over the north on the way round (or the south, for a place there).
      const lift = (to.el < -0.3 ? -1 : 1) * 0.42;
      flight = {
        from,
        to,
        travel: d + Math.PI * 2,
        t0: t,
        s: a.s,
        mid: {
          lift,
          dist: HOME_DIST * 1.16,
          offX: 0.5 - AT.x,
          offY: 0.5 - AT.y,
          bank: 0.13,
          widen: 7,
        },
      };
    }
    if (a.s <= 0) {
      pose = flight.home ? null : flight.to;
      if (flight.home) parked = false;
      flight = null;
    }
  }

  // ── Running it ──
  let cv = null;
  function mount() {
    cv = document.createElement("canvas");
    cv.id = "globe";
    cv.setAttribute("aria-hidden", "true");
    cv.style.cssText =
      "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;opacity:0;transition:opacity 1.2s ease";
    // (The waves step back while it's up, so its sky reads: the look's
    // step 2, look.js.)
    room().dataset.globe = "up";
    // Over the waves and the playfield, under the blob.
    const field =
      document.getElementById("field") || document.getElementById("world");
    (field?.parentNode || room()).insertBefore(cv, field?.nextSibling ?? null);
    view = (window.THREE && glView(cv)) || flatView(cv);
    requestAnimationFrame(() => {
      if (cv) cv.style.opacity = "1";
    });
  }
  // Its pace, watched: slow frames are only logged, never answered with a
  // lower pixel density (`quality` stays for the tests' state).
  const quality = devicePixelRatio || 1;
  const pace = { sum: 0, n: 0, since: 0, cool: 0 };
  function watchPace(t, dt) {
    if (t < pace.cool) return;
    pace.sum += dt;
    pace.n++;
    if (pace.n < 45) return;
    const avg = pace.sum / pace.n;
    pace.sum = pace.n = 0;
    // It never lowers the resolution: slow frames are logged only, to be
    // fixed in the drawing.
    if (avg > 0.021 && !pace.warned) {
      pace.warned = true;
      pace.cool = t + 2;
      console.info(
        `globe: frames at ${(avg * 1000).toFixed(0)} ms at ${devicePixelRatio}x`,
      );
    }
  }
  let roomSize = null;
  let ro = null;
  function start(o = {}, formed = false) {
    stop();
    // The layout it was made for stays, for as long as it's up.
    E.layout.keep("globe");
    const phone = E.layout.phone;
    if (phone) AT = { ...PHONE_HOME, k: AT.k ?? 0 };
    mount();
    const s = Number(o.form) || 3.2;
    st = {
      t0: now(),
      s,
      phone,
      card: room().dataset.panel === "open" ? 1 : 0, // 1: its card is down
      phase: formed ? "up" : "forming",
      formed: formed ? 1 : 0,
      closing: 0,
      turn: -0.6,
      talk: 0,
      spoke: formed && spoke,
      pulses: 0,
    };
    const r = room();
    roomSize = {
      w: r.clientWidth || innerWidth,
      h: r.clientHeight || innerHeight,
    };
    ro = new ResizeObserver(() => {
      roomSize = {
        w: r.clientWidth || innerWidth,
        h: r.clientHeight || innerHeight,
      };
    });
    ro.observe(r);
    requestAnimationFrame(globeFrame);
  }
  const CARD_S = 0.9; // seconds a phone's globe takes to make way for the card
  let last = 0;
  function globeFrame() {
    if (!st) return;
    requestAnimationFrame(globeFrame);
    const t = now();
    const dt = Math.min(0.05, last ? t - last : 0.016);
    if (last && document.visibilityState === "visible") watchPace(t, t - last);
    last = t;
    if (st.phase === "forming") {
      st.formed = clamp((t - st.t0) / st.s, 0, 1);
      if (st.formed >= 1) st.phase = "up";
    } else if (st.phase === "dissolving") {
      // Forming, backwards; the canvas fades over the last of it.
      const k = clamp((t - st.dissolve.t0) / st.dissolve.s, 0, 1);
      st.formed = st.dissolve.from * (1 - k);
      if (k > 0.65 && cv && cv.style.opacity !== "0") cv.style.opacity = "0";
    }
    // Moving: eased on a smoothstep.
    if (move) {
      const k = clamp((t - move.t0) / move.s, 0, 1),
        e = k * k * (3 - 2 * k);
      AT = {
        x: move.from.x + (move.to.x - move.from.x) * e,
        y: move.from.y + (move.to.y - move.from.y) * e,
        size: move.from.size + (move.to.size - move.from.size) * e,
        k: mix(move.from.k ?? 0, move.to.k ?? 0, e),
      };
      if (k >= 1) move = null;
    }
    // Talking: up on each word, falling away between lines.
    st.talk *= Math.exp(-dt / 0.9);
    // It spins up as it forms, and turns slowly once it's there; it stops
    // while the camera is on a place.
    if (!parked && !flyAsk) st.turn += SPIN * dt * (1 + 3 * (1 - st.formed));
    const x = window.Mood ? Mood.excite : 0;
    const light = 0.9 + 0.35 * x;
    view.size(roomSize.w, roomSize.h);
    // The camera: a flight asked for, under way, or parked on a place
    // (drifting a touch, so it doesn't freeze).
    if (orbitAsk && !flyAsk) {
      // From the camera as it was last drawn, mid-flight or parked or home.
      orbit = {
        from: lastV ? { ...lastV, look: [...lastV.look] } : homePose(),
        t0: t,
        period: orbitAsk,
      };
      flight = null;
      pose = null;
      // The globe turns again while the camera goes round.
      parked = false;
      orbitAsk = false;
    }
    if (st.phone) {
      const to = room().dataset.panel === "open" ? 1 : 0;
      st.card += clamp(to - st.card, -dt / CARD_S, dt / CARD_S);
      st.card = clamp(st.card, 0, 1);
    }
    if (flyAsk) takeOff(t);
    let v = pose;
    if (pickAsk && !pick) {
      openPick(pickAsk);
      pickAsk = null;
    }
    if (pick) {
      if (pick.t0 === null) {
        pick.t0 = t;
        flight = orbit = null;
        parked = true;
      }
      // The glide after a drag.
      if (pick.swing) {
        const w = pick.swing,
          k = smoother(0, PICK.swing, t - w.t0);
        pick.az = w.az0 + (w.az - w.az0) * k;
        pick.el = w.el0 + (w.el - w.el0) * k;
        if (k >= 1 || pick.drag) pick.swing = null;
      }
      if (!pick.drag && (pick.vaz || pick.vel)) {
        pick.az += pick.vaz * dt;
        pick.el = clamp(pick.el + pick.vel * dt, -1.2, 1.2);
        const f = Math.exp(-dt / PICK.glide);
        pick.vaz *= f;
        pick.vel *= f;
        if (Math.abs(pick.vaz) + Math.abs(pick.vel) < 0.002)
          pick.vaz = pick.vel = 0;
      }
      // Zooming toward the pointer: turn so the spot that was under it is
      // under it again (as if dragged there), until the zoom settles.
      const an = pick.anchor;
      if (an && view.project) {
        const q = view.project(toWorld(an.p, st.turn, view.radius));
        const k = dragRate() * 0.8;
        pick.az -= (an.x - q.x) * k;
        pick.el = clamp(pick.el + (an.y - q.y) * k, -1.2, 1.2);
        const settled =
          Math.abs(pick.zoom - pick.zoomTo) < 0.002 &&
          Math.hypot(an.x - q.x, an.y - q.y) < 1;
        if (!pick.pinch && (settled || t - an.t0 > 2)) pick.anchor = null;
      }
      v = pickPose(t);
    } else if (orbit) v = orbitPose(orbit, t, view.radius);
    else if (flight) {
      const f = flight.zoom ? zoomed(flight, t) : flown(flight, t);
      v = f.pose;
      if (f.k >= 1) {
        pose = flight.home ? null : flight.to;
        if (flight.home) parked = false;
        flight = null;
        v = pose;
      }
    } else if (pose) {
      // On a phone it makes way for the card, and comes back as that goes.
      if (st.phone && pose.at)
        pose = placePose(pose.at.p, st.turn, view.radius);
      // The room changed size while it's on a place: land it beside the panel again.
      else if (pose.at && pose.at.x === null && pose.at.key !== sizeKey())
        pose = placePose(pose.at.p, st.turn, view.radius, null, pose.at.fill);
      v = {
        ...pose,
        az: pose.az + 0.025 * Math.sin(t * 0.22),
        el: pose.el + 0.012 * Math.sin(t * 0.17),
      };
    }
    lastV = v ?? homePose();
    const m = mark
      ? { p: mark.p, on: smooth(0, 1, (t - mark.t0) / 0.9) }
      : null;
    view.draw({
      t,
      form: st.formed,
      light,
      turn: st.turn,
      talk: st.talk,
      glow: st.spoke ? 0.14 : 0,
      // a flare up over a fifth of a second, then settling over a second and
      // a half, with a quick pulse in it
      excite: st.excite
        ? smooth(0, 1, (t - st.excite) / 0.2) *
          (1 - smooth(0, 1, (t - st.excite - 0.5) / 1.5)) *
          (0.85 + 0.15 * Math.sin((t - st.excite) * 18))
        : 0,
      view: v ?? (st.phone ? lastV : null),
      mark: m,
    });
  }

  // Each word of its voice: a pulse from a point on its face, and the beams up.
  let spoke = false;
  document.addEventListener("caption.word", (e) => {
    if (!st || !view || e.detail?.voice !== "globe") return;
    st.talk = Math.min(1, st.talk + 0.55);
    st.spoke = spoke = true;
    // Somewhere on the side facing us, not too near the edge.
    const a = Math.random() * Math.PI * 2,
      r = Math.random() * 0.75;
    const dir = [Math.cos(a) * r, Math.sin(a) * r, Math.sqrt(1 - r * r)];
    view.pulse(st.pulses++ % 4, dir, now());
  });
  function close(dissolve = 0) {
    if (!st) return;
    const s = st;
    if (dissolve > 0) {
      st.phase = "dissolving";
      st.dissolve = { t0: now(), s: dissolve, from: st.formed };
    } else {
      st.phase = "closing";
      if (cv) cv.style.opacity = "0";
    }
    setTimeout(
      () => {
        if (st === s) {
          stop();
          reset();
        }
      },
      dissolve > 0 ? dissolve * 1000 + 200 : 1300,
    );
  }
  function stop() {
    delete room().dataset.globe;
    E.layout.free("globe");
    ro?.disconnect();
    ro = null;
    view?.dispose();
    view = null;
    cv?.remove();
    cv = null;
    st = null;
    last = 0;
  }
  // Gone for good (closed): back to its first place, not yet spoken.
  function reset() {
    AT = { ...HOME };
    move = null;
    spoke = false;
    mark = null;
    pose = flight = flyAsk = orbit = lastV = null;
    orbitAsk = false;
    closePick();
    pickWaiting = null;
    parked = false;
  }

  E.ops.globe = (o) => {
    window.Sfx?.prepare("globe");
    if (E.replaying()) {
      waiting = o;
      return;
    }
    waiting = null;
    start(o);
  };
  E.ops["globe.move"] = ({ x, y, size, ease } = {}) => {
    const to = {
      x: Number.isFinite(x) ? x : (move?.to ?? AT).x,
      y: Number.isFinite(y) ? y : (move?.to ?? AT).y,
      size: Number.isFinite(size) ? size : (move?.to ?? AT).size,
      k: 1,
    };
    if (st?.phone) Object.assign(to, PHONE_HOME, { k: 1 });
    const s = Number(ease) || 0;
    if (E.replaying() || !st || s <= 0) {
      AT = to;
      move = null;
    } else move = { from: { ...AT }, to, t0: now(), s };
  };
  // globe.excite: it glows up bright, with excitement (its "Here is what I
  // found!"), then settles
  E.ops["globe.excite"] = () => {
    if (!st || E.replaying()) return;
    window.Sfx?.play("bloom");
    st.excite = performance.now() / 1000;
    // a flash over the room and a burst of light out from where it's landed
    // (the place sits left of the panel, at about 0.38 across)
    const room = document.getElementById("room");
    if (!room) return;
    const L = st.phone ? GlobePhone.lay() : null;
    const x = L ? 0.5 : 0.38,
      y = L ? L.globe.cy / L.h : 0.5;
    const flash = document.createElement("div");
    flash.className = "globe-flash";
    flash.style.setProperty("--fx", `${x * 100}%`);
    flash.style.setProperty("--fy", `${y * 100}%`);
    const burst = document.createElement("div");
    burst.className = "globe-burst";
    burst.style.left = `${x * 100}%`;
    burst.style.top = `${y * 100}%`;
    room.append(flash, burst);
    setTimeout(() => {
      flash.remove();
      burst.remove();
    }, 1700);
  };

  // caption.big: its next line is set big (cleared with it)
  E.ops["caption.big"] = () => {
    document.querySelector("#caption")?.classList.add("big");
  };

  E.ops["globe.mark"] = ({ lat, lon } = {}) => {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      mark = null;
      return;
    }
    const n = nearest(lat, lon);
    // Replayed, it's simply lit.
    mark = { ...n, t0: E.replaying() ? -1e9 : now() };
  };
  // Picking a spot. Replayed, it opens once live, unless it was
  // closed later in the log.
  E.ops["globe.pick"] = ({ input, chips } = {}) => {
    const i = {
      input: String(input || "part.place"),
      chips: (Array.isArray(chips) ? chips : [])
        .filter((c) => c && Number.isFinite(c.lat) && Number.isFinite(c.lon))
        .map((c) => ({
          label: String(c.label ?? c.place),
          place: String(c.place ?? c.label),
          lat: c.lat,
          lon: c.lon,
        }))
        .slice(0, 6),
    };
    if (E.replaying()) {
      pickWaiting = i;
      return;
    }
    pickWaiting = null;
    pickAsk = i;
  };
  E.ops["globe.pick.close"] = () => {
    pickWaiting = null;
    closePick(true);
  };
  E.whenLive.push(() => {
    if (!pickWaiting) return;
    pickAsk = pickWaiting;
    pickWaiting = null;
  });
  // Replayed, there's no orbit: the `globe.fly` after it lands at once.
  E.ops["globe.orbit"] = ({ period } = {}) => {
    if (E.replaying()) return;
    orbitAsk = Number(period) > 0 ? Number(period) : ORBIT.period;
    flyAsk = null;
  };
  E.ops["globe.fly"] = ({ lat, lon, s, x, fill, home } = {}) => {
    orbitAsk = false;
    const secs = E.replaying() ? 0 : Math.max(0, Number(s) || 0);
    // (on a phone it goes back to the middle, where it formed)
    if (home && st?.phone) AT = { ...PHONE_HOME };
    flyAsk = {
      lat: Number(lat),
      lon: Number(lon),
      s: secs,
      // No x: beside the panel.
      x: Number.isFinite(x) ? x : null,
      fill: Number.isFinite(fill) ? fill : 1.05,
      home: !!home,
    };
    flight = null;
  };
  E.ops["globe.close"] = ({ dissolve } = {}) => {
    waiting = null;
    if (!E.replaying()) close(Math.max(0, Number(dissolve) || 0));
    else {
      stop();
      reset();
    }
  };
  // Replayed: once live, it's simply there.
  E.whenLive.push(() => {
    if (!waiting) return;
    const o = waiting;
    waiting = null;
    start(o, true);
  });

  window.Globe = {
    /** What's under a point of the room (px): { i, land, lat, lon }, or null off the globe. */
    under(x, y) {
      const u = under(x, y);
      return u ? { i: u.i, land: u.land, lat: u.lat, lon: u.lon } : null;
    },
    /** Where a dot on the globe is drawn now, in px of the room (for tests). */
    screenOf(p) {
      if (!view?.gl || !st) return null;
      return view.project(toWorld(p, st.turn, view.radius));
    },
    get state() {
      if (!st) return null;
      return {
        phase: st.phase,
        formed: st.formed,
        turn: st.turn,
        dots: N,
        land: landCount,
        gl: !!view?.gl,
        at: { x: AT.x, y: AT.y, size: AT.size },
        talk: st.talk,
        pulses: st.pulses,
        grabs,
        mark: mark ? { i: mark.i, p: mark.p } : null,
        flying: !!flight || !!flyAsk,
        orbiting: !!orbit || !!orbitAsk,
        picking: !!pick || !!pickAsk,
        chosen: pick?.chosen
          ? { lat: pick.chosen.lat, lon: pick.chosen.lon, i: pick.chosen.i }
          : null,
        zoom: pick ? pick.zoom : null,
        zooming: !!flight?.zoom,
        camera: lastV ? { az: lastV.az, el: lastV.el, dist: lastV.dist } : null,
        perigee: view ? perigee(view.radius) : null,
        parked,
        quality,
      };
    },
    // Renders now and reads the frame back: the share of lit pixels, and
    // their mean colour (0..255).
    probe() {
      if (!st || !view) return null;
      view.draw({ t: now(), form: st.formed, light: 1, turn: st.turn });
      const px = view.probe();
      let lit = 0,
        r = 0,
        g = 0,
        b = 0;
      for (let i = 0; i < px.length; i += 4) {
        const sum = px[i] + px[i + 1] + px[i + 2];
        if (sum < 24) continue;
        lit++;
        r += px[i];
        g += px[i + 1];
        b += px[i + 2];
      }
      const n = Math.max(1, lit);
      return { lit: lit / (px.length / 4), r: r / n, g: g / n, b: b / n };
    },
  };
})();
