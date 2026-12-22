// Bob's presence: an orange blob with rings, that changes shape.
//
// One small canvas of its own, moved with translate3d, so the room's size
// never affects cost; spring movement, so speed comes from the physics; eased
// energy; fewer frames at rest; reduced motion honoured.
//
//   Pr.mount(room)            once, with the element it moves around in
//   Pr.show(on, { s })        fade in or out; with s (seconds), slowly, as if
//                             it were turning invisible (or coming back)
//   Pr.at(x, y, size, d)      go to fractions of the room, at a size in px, at a
//                             depth d (1: its usual plane; more is nearer the
//                             camera, less farther; unchanged when left out)
//   Pr.resize(size)           grow or shrink where it is
//   Pr.path(points, s, size, { stiff, damp, ease })   fly through [[x, y, d?], …]
//                             on a smooth curve in s seconds, on tighter springs (70
//                             and 10 unless given), so it's quick and overshoots the
//                             turns a little; then it lands. ease "inout" (default)
//                             starts and stops gently; "cruise" gets up to speed
//                             quickly and holds it, for one long flowing flight.
//                             Returns when it's done (ms, performance.now()).
//   Pr.fling(vx, vy)          set it moving (px a second) from where it is, as
//                             something handed over mid-flight would be
//   Pr.drive(x, y, d)         be exactly there now, with no spring: for something
//                             that moves it every frame itself (a ball in a game).
//                             Its velocity still shows (rings, trail). Any other
//                             placement ends it
//   Pr.squash(amount, angle)  an impact: squashed along `angle` (radians, on
//                             screen) by `amount` (0..0.5), springing back
//   Pr.flash({ hue, form, s })   a jolt: it snaps to a colour (hue, degrees)
//                             and a form (spiked, by default) at once, holds
//                             them s seconds (0.6), then eases back. Feedback
//                             for a moment like a goal
//   Pr.flying                 whether a path is under way
//   Pr.d                      its depth now; Pr.sx, Pr.sy, Pr.sr where it's drawn
//                             on screen, and its body's radius there (px)
//   Pr.dock(el)               sit on an element (#home, just out of frame), small
//   Pr.snap()                 jump to the target with no travel
//   Pr.become(form)           orb | blob | bloom | spike | star | wobble | halo
//   Pr.wander = px            a slow drift around the target
//   Pr.speed, Pr.breath       how fast it churns, how much it breathes
//   Pr.pulse = n              a short swell (a word spoken)
//   Pr.hue = h | null         a colour of its own (eased); null follows the mood
// The colour follows the mood's hue (mood.js) unless Pr.hue is set.
// Depth is perspective: nearer, it's bigger and further from the middle of
// the view; farther, smaller, nearer the middle and dimmer. Out on the
// stage it's drawn through the camera (camera.js) at its depth, so a camera
// move shifts it more when it's near; docked, neither applies.
//
// It reads the mood bus every frame. The values above are where it rests;
// as the mood's energy rises above rest, it churns faster, breathes and
// drifts more, cycles through the tone's shapes instead of its own, swings
// its colour, and its rings spin faster and brighter. At rest it looks just
// as the values above say.
(() => {
  // The outline is a sum of harmonics; each form is a set of amplitudes.
  const FORMS = {
    orb: { 2: 0.03, 3: 0.02 },
    blob: { 2: 0.13, 3: 0.09, 4: 0.05 },
    bloom: { 5: 0.22, 2: 0.04 },
    spike: { 9: 0.15, 13: 0.07, 2: 0.03 },
    star: { 6: 0.26 },
    wobble: { 3: 0.17, 7: 0.06 },
    halo: { 2: 0.02, ring: 1 },
  };
  // The rings: part of its standard look. Faint at rest, brighter when it speaks,
  // moves or plays; they tilt and trail with its velocity, as if they had weight.
  const RINGS = [
    { r: 84, sq: 0.32, spin: 0.4, ph: 0, w: 1.3 },
    { r: 97, sq: 0.2, spin: -0.27, ph: 2.1, w: 0.8 },
    { r: 74, sq: 0.46, spin: 0.55, ph: 4.2, w: 0.8 },
  ];
  const BODY = 62; // the blob's radius, in units of a 200-unit box (size = 200 units)
  const PAD = 1.7; // the canvas is this many times the size, for rings and halo

  const Pr = {
    amp: Array.from({ length: 16 }, () => 0),
    want: { ...FORMS.orb },
    ring: 0,
    ringWant: 0,
    ringBase: 0.22,
    breath: 0.03,
    speed: 1,
    pulse: 0,
    wander: 0,
    cx: 0,
    cy: 0,
    px: 28,
    d: 1,
    sx: 0,
    sy: 0,
    sr: 0,
    vel: { x: 0, y: 0 },
    lag: { x: 0, y: 0 },
    shown: false,
    hue: null,
  };
  window.Pr = Pr;
  // The colour drawn now, eased toward Pr.hue or the world's.
  let hueNow = null;
  let room,
    cv,
    g,
    dpr = 1;
  // Spring state: position and size, each with a velocity.
  const s = {
    x: 0,
    y: 0,
    z: 28,
    d: 1,
    vx: 0,
    vy: 0,
    vz: 0,
    vd: 0,
    tx: 0,
    ty: 0,
    tz: 28,
    td: 1,
  };
  let target = null; // { x, y, size, d } in fractions, or { el } when docked
  let flight = null; // a path being flown: { pts, t0, dur, size, stiff, damp }
  let driven = false; // placed every frame by its caller (Pr.drive)
  const squash = { a: 0, v: 0, angle: 0 };
  let flash = null; // { hue, form, until }
  // Depth stays within these: far enough to be small, near enough to fill a lot.
  const D_MIN = 0.3,
    D_MAX = 2.4;
  // How strongly depth shows: at the farthest, how much dimmer it is.
  const DEPTH_LOOK = { dim: 0.25 };
  const clampD = (d) => Math.max(D_MIN, Math.min(D_MAX, d));

  // A point on a Catmull-Rom curve through pts (each [x, y, d]), at k (0..1).
  function curve(pts, k) {
    const n = pts.length - 1;
    if (n < 1) return pts[0];
    const f = Math.min(n - 1e-6, k * n),
      i = Math.floor(f),
      u = f - i;
    const p = (j) => pts[Math.max(0, Math.min(n, j))];
    const [a, b, c, d] = [p(i - 1), p(i), p(i + 1), p(i + 2)];
    const q = (A, B, C, D) =>
      0.5 *
      (2 * B +
        (-A + C) * u +
        (2 * A - 5 * B + 4 * C - D) * u * u +
        (-A + 3 * B - 3 * C + D) * u * u * u);
    return [0, 1, 2].map((j) => q(a[j], b[j], c[j], d[j]));
  }
  let opacity = 0,
    opacityWant = 0;
  // A slow fade (Pr.show with s): from, to, start, seconds.
  let fading = null;

  // Adds the presence canvas to `el` and starts drawing.
  Pr.mount = (el) => {
    room = el;
    cv = document.createElement("canvas");
    cv.className = "presence";
    cv.setAttribute("aria-hidden", "true");
    room.append(cv);
    g = cv.getContext("2d");
    addEventListener("resize", () => aim());
    requestAnimationFrame(presenceFrame);
  };
  // Eases toward one of FORMS (orb when the name is unknown).
  Pr.become = (name) => {
    const form = FORMS[name] || FORMS.orb;
    Pr.want = { ...form };
    delete Pr.want.ring;
    Pr.ringWant = form.ring || 0;
  };
  // Fades in or out.
  Pr.show = (on, { s } = {}) => {
    Pr.shown = on;
    opacityWant = on ? 1 : 0;
    const secs = Number(s) || 0;
    fading =
      secs > 0
        ? { from: opacity, to: opacityWant, t0: performance.now(), s: secs }
        : null;
  };
  // Exactly there, now: no spring, no flight.
  // A place that isn't a number is ignored (as by Pr.fling): once NaN gets
  // into its springs, the blob is lost for good.
  Pr.drive = (x, y, d) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    flight = null;
    driven = true;
    target = {
      x,
      y,
      size: target?.size ?? Pr.px,
      d: Number.isFinite(d) ? clampD(d) : (target?.d ?? 1),
    };
    aim();
  };
  Pr.flash = ({ hue = 0, form = "spike", s = 0.6 } = {}) => {
    const f = FORMS[form] || FORMS.spike;
    flash = {
      hue: Number(hue) || 0,
      form: f,
      until: performance.now() + Math.max(0.05, Number(s) || 0.6) * 1000,
    };
    // At once: the colour and the shape, and a swell.
    hueNow = flash.hue;
    for (let i = 2; i < 16; i++) Pr.amp[i] = f[i] || 0;
    Pr.pulse = Math.max(Pr.pulse, 0.18);
  };
  Pr.squash = (amount, angle = 0) => {
    squash.a = Math.max(-0.5, Math.min(0.5, Number(amount) || 0));
    squash.v = 0;
    squash.angle = Number(angle) || 0;
  };
  // Goes to fractions of the room, at a size in px.
  Pr.at = (x, y, size, d) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    flight = null;
    driven = false;
    target = {
      x,
      y,
      size: Number.isFinite(size) ? size : (target?.size ?? Pr.px),
      d: Number.isFinite(d) ? clampD(d) : (target?.d ?? 1),
    };
    aim();
  };
  // Changes size where it is (or where it's going).
  Pr.resize = (size) => {
    if (!target || target.el || !Number.isFinite(size)) return;
    target.size = size;
    if (flight) flight.size = size;
    else aim();
  };
  // Flies through points on a Catmull-Rom curve, easing in and out.
  Pr.path = (
    points,
    seconds = 3,
    size,
    { stiff = 70, damp = 10, ease = "inout" } = {},
  ) => {
    driven = false;
    const d0 = target?.d ?? s.d;
    const pts = (points || [])
      .filter(
        (p) =>
          Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]),
      )
      .map((p) => [p[0], p[1], Number.isFinite(p[2]) ? clampD(p[2]) : d0]);
    if (!pts.length) return performance.now();
    const sz = Number.isFinite(size) ? size : (target?.size ?? Pr.px);
    // From where it is now.
    const R = room.getBoundingClientRect();
    pts.unshift([s.x / R.width, s.y / R.height, s.d]);
    const end = pts.at(-1);
    target = { x: end[0], y: end[1], size: sz, d: end[2] };
    flight = {
      pts,
      t0: performance.now(),
      dur: Math.max(0.2, seconds) * 1000,
      size: sz,
      stiff,
      damp,
      ease,
    };
    return flight.t0 + flight.dur;
  };
  Object.defineProperty(Pr, "flying", {
    get: () => !!flight && performance.now() < flight.t0 + flight.dur,
  });
  // Sits on an element (#home, just out of frame), small.
  Pr.dock = (el) => {
    flight = null;
    driven = false;
    target = { el };
    aim();
  };
  Pr.fling = (vx, vy) => {
    if (!Number.isFinite(vx) || !Number.isFinite(vy)) return;
    driven = false;
    s.vx = vx;
    s.vy = vy;
  };
  // Jumps to the target with no travel.
  Pr.snap = () => {
    flight = null;
    aim();
    Object.assign(s, {
      x: s.tx,
      y: s.ty,
      z: s.tz,
      d: s.td,
      vx: 0,
      vy: 0,
      vz: 0,
      vd: 0,
    });
    // Where it's seen, in perspective, so nothing reads as a sudden move.
    const R = room?.getBoundingClientRect();
    const dd = target?.el ? 1 : s.d;
    Pr.cx = R ? R.width / 2 + (s.x - R.width / 2) * dd : s.x;
    Pr.cy = R ? R.height / 2 + (s.y - R.height / 2) * dd : s.y;
    Pr.vel.x = Pr.vel.y = 0;
    Pr.lag.x = Pr.lag.y = 0;
  };

  // Sets the spring's target from the current target and the room's size.
  function aim() {
    if (!room || !target) return;
    const R = room.getBoundingClientRect();
    if (target.el) {
      const a = target.el.getBoundingClientRect();
      s.tx = a.left - R.left + a.width / 2;
      s.ty = a.top - R.top + a.height / 2;
      s.tz = 28;
      s.td = 1;
    } else {
      s.tx = R.width * target.x;
      s.ty = R.height * target.y;
      s.tz = Math.min(target.size, R.width * 0.38);
      s.td = target.d ?? 1;
    }
  }

  // Cruising: up to speed over the first eighth, a steady speed, and
  // slowing over the last eighth (progress along the curve, 0..1).
  const CRUISE = 0.125;
  function cruise(k) {
    const v = 1 / (1 - CRUISE);
    if (k < CRUISE) return (v * k * k) / (2 * CRUISE);
    if (k > 1 - CRUISE) return 1 - (v * (1 - k) * (1 - k)) / (2 * CRUISE);
    return v * (k - CRUISE / 2);
  }

  // Whether the person asked for reduced motion (kept, not asked every frame).
  const reducedQuery = matchMedia("(prefers-reduced-motion: reduce)");
  let reduced = reducedQuery.matches;
  reducedQuery.addEventListener?.("change", (e) => (reduced = e.matches));
  const reduce = () => reduced;
  // The room's size, kept up to date rather than measured every frame (a
  // measure can force a layout).
  let roomSize = null;
  const size = () => {
    if (!roomSize && room) {
      const r = room.getBoundingClientRect();
      roomSize = { width: r.width, height: r.height };
      if ("ResizeObserver" in window)
        new ResizeObserver(() => {
          const q = room.getBoundingClientRect();
          roomSize = { width: q.width, height: q.height };
        }).observe(room);
    }
    return roomSize || { width: 0, height: 0 };
  };
  let last = performance.now(),
    skip = false,
    aimedAt = 0;
  // Phases advanced by their rate each frame, so a change of speed changes
  // how fast things turn, never where they are: the outline's churn, the
  // drift, the colour's swing, and each ring's tilt and spark.
  const ph = {
    body: 0,
    breath: 0,
    drift: 0,
    hue: 0,
    ring: RINGS.map((R) => R.ph),
    spark: [0, 2.1, 4.2],
  };
  // Worked up, it churns through the tone's shapes: which one, and when next.
  let churn = 0,
    churnDue = 0;
  // How much it drifts: 1 at rest, low in flight, eased between.
  let driftK = 1,
    wanderK = 0;

  // One frame of physics: the spring, the outline easing, the velocity.
  function presenceFrame(now) {
    requestAnimationFrame(presenceFrame);
    const dt = Math.min(0.05, (now - last) / 1000);
    const t = now / 1000;
    // A docked presence follows its element, measured a few times a second,
    // not every frame: a measure forces a layout, and docked it's small and
    // just out of frame (#home, behind the opening chat, whose every new
    // message would otherwise be laid out twice a frame).
    if (target?.el && now - aimedAt > 200) {
      aimedAt = now;
      aim();
    }
    // Flying a path: the target runs along it, eased in and out.
    let stiff = 5,
      damp = 3.2;
    if (flight) {
      const k = Math.min(1, (now - flight.t0) / flight.dur);
      const e =
        flight.ease === "cruise"
          ? cruise(k)
          : k < 0.5
            ? 4 * k * k * k
            : 1 - (-2 * k + 2) ** 3 / 2;
      const [x, y, d] = curve(flight.pts, e);
      const R = size();
      s.tx = R.width * x;
      s.ty = R.height * y;
      s.td = clampD(d);
      s.tz = Math.min(flight.size, R.width * 0.38);
      stiff = flight.stiff;
      damp = flight.damp;
      // It keeps the tight springs a moment after, to land rather than drift.
      if (now - flight.t0 > flight.dur + 900) flight = null;
    }

    // Spring toward the target (stiffness 5, damping 3.2), a little stiffer
    // for size so it doesn't wobble in scale.
    const rm = reduce();
    if (rm || driven) {
      s.x = s.tx;
      s.y = s.ty;
      s.z = s.tz;
      s.d = s.td;
      s.vx = s.vy = s.vz = s.vd = 0;
    } else {
      s.vx += ((s.tx - s.x) * stiff - s.vx * damp) * dt;
      s.vy += ((s.ty - s.y) * stiff - s.vy * damp) * dt;
      s.vz += ((s.tz - s.z) * 7 - s.vz * 4.5) * dt;
      s.vd += ((s.td - s.d) * stiff - s.vd * damp) * dt;
      s.d = clampD(s.d + s.vd * dt);
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.z += s.vz * dt;
    }
    let shimmer = 1;
    if (fading) {
      // Slowly, on a smoothstep, flickering a little as it thins out, as
      // something turning invisible would.
      const k = Math.min(1, (now - fading.t0) / (fading.s * 1000));
      opacity = fading.from + (fading.to - fading.from) * k * k * (3 - 2 * k);
      const thin = Math.sin(Math.PI * k);
      shimmer =
        1 -
        thin *
          0.35 *
          (0.5 + 0.5 * Math.sin(now * 0.031) * Math.sin(now * 0.017));
      if (k >= 1) fading = null;
    } else opacity += (opacityWant - opacity) * (1 - 0.002 ** dt);

    // The mood: how far above rest it is, and what it's making.
    const X = window.Mood ? Mood.excite : 0,
      mk = window.Mood ? Mood.making : 0;
    const speed = Pr.speed * (1 + X * 2.6);
    ph.body += speed * dt;
    ph.breath += (1.3 + X * 2) * dt;
    ph.drift += (1 + X * 3.2) * dt;
    ph.hue += (0.4 + X * 2.4) * dt;
    RINGS.forEach((R, i) => {
      ph.ring[i] += R.spin * speed * dt;
      ph.spark[i] += (0.5 + X * 7) * (i % 2 ? -1 : 1) * (1 + i * 0.25) * dt;
    });

    // It drifts about where it rests, not while it flies: a body in flight
    // holds its line. The drift fades out and back in, never pops.
    const flyingNow = !!flight && now < flight.t0 + flight.dur;
    driftK += ((driven ? 0 : flyingNow ? 0.15 : 1) - driftK) * (1 - 0.02 ** dt);
    // (a new wander eases in too)
    wanderK += (Pr.wander - wanderK) * (1 - 0.1 ** dt);
    const wa = rm ? 0 : (wanderK + X * Math.max(28, s.z * 0.35)) * driftK;
    const wx =
        Math.sin(ph.drift * 0.37) * wa + Math.sin(ph.drift * 0.91) * wa * 0.4,
      wy =
        Math.sin(ph.drift * 0.53 + 1) * wa * 0.6 +
        Math.sin(ph.drift * 1.3) * wa * 0.25 * X;
    // Perspective about the middle of the room: nearer spreads out, farther
    // draws in. Docked, it's on its usual plane.
    const d = target?.el ? 1 : s.d;
    const R0 = size();
    const mx = R0.width / 2,
      my = R0.height / 2;
    const cx = mx + (s.x + wx - mx) * d,
      cy = my + (s.y + wy - my) * d;
    Pr.d = d;
    if (dt > 0) {
      const e = 1 - 0.002 ** dt;
      Pr.vel.x += ((cx - Pr.cx) / dt - Pr.vel.x) * e;
      Pr.vel.y += ((cy - Pr.cy) / dt - Pr.vel.y) * e;
    }
    Pr.cx = cx;
    Pr.cy = cy;
    Pr.px = Math.max(4, s.z);

    // Worked up, the shape is the tone's, changing every so often (sooner
    // the higher the energy), with a little swell each time.
    // It blends from its own shape toward the tone's, more the higher the
    // energy (no threshold, so a little excitement is a little churn).
    let want = Pr.want;
    if (flash && now > flash.until) flash = null;
    const mix = rm ? 0 : Math.max(0, Math.min(1, (X - 0.04) / 0.4));
    if (flash) want = flash.form;
    else if (mix > 0) {
      churnDue -= dt;
      if (churnDue <= 0) {
        churn++;
        churnDue = 2.6 - X * 2.1;
        Pr.pulse = Math.max(Pr.pulse, 0.05 * X);
      }
      const forms = Mood.TONES[Mood.tone]?.forms ?? ["blob"];
      const form = FORMS[forms[churn % forms.length]] || FORMS.blob;
      want = {};
      for (let i = 2; i < 16; i++)
        want[i] = (Pr.want[i] || 0) * (1 - mix) + (form[i] || 0) * mix;
    } else churnDue = 0;
    const k = 1 - (0.1 - X * 0.08) ** dt;
    for (let i = 0; i < 16; i++) Pr.amp[i] += ((want[i] || 0) - Pr.amp[i]) * k;
    Pr.ring += (Pr.ringWant - Pr.ring) * k;
    Pr.pulse *= 0.9 ** (dt * 60);
    // An impact's squash springs back, with a wobble.
    squash.v += (-squash.a * 900 - squash.v * 22) * dt;
    squash.a += squash.v * dt;
    if (Math.abs(squash.a) < 1e-4 && Math.abs(squash.v) < 1e-3)
      squash.a = squash.v = 0;
    const sp = Math.min(1, Math.hypot(Pr.vel.x, Pr.vel.y) / 500);
    const unit = 200 / Math.max(28, Pr.px),
      ls = 1 - 0.03 ** dt;
    Pr.lag.x += (-Pr.vel.x * 0.05 * unit - Pr.lag.x) * ls;
    Pr.lag.y += (-Pr.vel.y * 0.05 * unit - Pr.lag.y) * ls;
    last = now;

    const at = place(cx, cy, d);

    // Hidden, or at rest: draw less (every other frame at rest).
    // Far, it's dimmer, as an opacity on its layer: cheap to change every
    // frame, unlike a CSS filter (a blur or brightness filter re-filters the
    // layer each time it changes, and it changes with every move in depth).
    const dim = 1 - (Math.max(0, 1 - d) / (1 - D_MIN)) * DEPTH_LOOK.dim;
    const op = (opacity * dim * shimmer).toFixed(3);
    if (op !== opNow) cv.style.opacity = opNow = op;
    if (opacity < 0.005) {
      cv.style.visibility = "hidden";
      return;
    }
    cv.style.visibility = "visible";
    const busy =
      sp > 0.02 ||
      Pr.pulse > 0.01 ||
      squash.a !== 0 ||
      Math.abs(s.z - s.tz) > 0.5 ||
      Math.abs(s.d - s.td) > 0.002 ||
      X > 0.02 ||
      (window.Cam && Cam.moved);
    skip = !skip;
    if (!busy && skip) return;

    draw(t, sp, X, mk, d, at);
  }

  // Draws the halo, the rings and the body on the presence's canvas.
  let opNow = "";
  let boxNow = 0,
    dprNow = 0;
  // Where it's drawn on screen, and how big: through the camera at its
  // depth, unless docked. Worked out every frame, drawn or not, so
  // Pr.sx, Pr.sy and Pr.sr are always current.
  function place(cx, cy, d) {
    let roll = 0,
      size = Pr.px * d;
    if (window.Cam && !target?.el) {
      const p = Cam.project(cx, cy, d);
      cx = p.x;
      cy = p.y;
      size *= p.scale;
      roll = Cam.view(d).roll;
    }
    Pr.sx = cx;
    Pr.sy = cy;
    Pr.sr = (size * BODY) / 200;
    return { cx, cy, size, roll };
  }

  function draw(t, sp, X, mk, _d, { cx, cy, size, roll }) {
    // The canvas is resized in steps, not every frame its size changes (as it
    // does flying near and far): a new size costs a fresh canvas and a layout.
    // Generous steps, so a ball flying near and far doesn't reallocate it.
    dpr = Math.min(2, devicePixelRatio || 1);
    const need = size * PAD;
    if (need > boxNow || need < boxNow * 0.4 || dpr !== dprNow) {
      boxNow = Math.ceil((need * 1.4) / 16) * 16;
      dprNow = dpr;
      cv.width = cv.height = Math.ceil(boxNow * dpr);
      cv.style.width = cv.style.height = `${boxNow}px`;
    }
    const box = boxNow;
    cv.style.transform = `translate3d(${(cx - box / 2).toFixed(1)}px, ${(cy - box / 2).toFixed(1)}px, 0) rotate(${roll.toFixed(4)}rad)`;
    // Draw in a 200-unit box, centred.
    const u = size / 200;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, cv.width, cv.height);
    g.setTransform(dpr * u, 0, 0, dpr * u, (dpr * box) / 2, (dpr * box) / 2);

    const wantHue = flash
      ? flash.hue
      : (Pr.hue ?? (window.Mood ? Mood.hue : 20));
    hueNow =
      hueNow === null
        ? wantHue
        : hueNow + (wantHue - hueNow) * (flash ? 1 : 0.08);
    // The colour swings around its own as the mood rises.
    const swing = window.Mood ? (Mood.TONES[Mood.tone]?.swing ?? 0) : 0;
    const H =
      hueNow +
      swing * X * (Math.sin(ph.hue) * 0.75 + Math.sin(ph.hue * 2.3 + 1) * 0.25);
    const glow = Math.min(
      1,
      Pr.ringBase + Pr.ring + sp * 0.7 + Pr.pulse * 3 + X * 0.45 + mk * 0.2,
    );

    // Halo: a soft light around the body.
    const halo = g.createRadialGradient(0, 0, BODY * 0.6, 0, 0, BODY * 1.9);
    halo.addColorStop(
      0,
      `hsla(${H} 80% 60% / ${(0.42 + glow * 0.18).toFixed(3)})`,
    );
    halo.addColorStop(0.45, `hsla(${H} 80% 55% / 0.14)`);
    halo.addColorStop(1, `hsla(${H} 80% 50% / 0)`);
    g.fillStyle = halo;
    g.beginPath();
    g.arc(0, 0, BODY * 1.9, 0, 7);
    g.fill();

    // The rings, back halves first, so they pass behind the body and in front of it.
    const rings = RINGS.map((R, i) => {
      const rr = R.r + Math.sin(t * 2 + R.ph) * 4;
      return {
        rr,
        ry: rr * R.sq * (1 - sp * 0.35),
        w: R.w,
        x: Pr.lag.x * (0.5 + i * 0.35),
        y: Pr.lag.y * (0.5 + i * 0.35),
        tilt:
          ((Math.sin(ph.ring[i]) * (22 + X * 18) +
            Math.max(-30, Math.min(30, Pr.vel.x * 0.04))) *
            Math.PI) /
          180,
        a: Math.max(0, Math.min(0.85, glow * 0.9 - i * 0.22)),
        c: `hsl(${H + 30 + i * 12} 70% ${75 - i * 6}%)`,
        spark: ph.spark[i],
      };
    });
    // One ring, drawn between two angles (the back half, then the front).
    const ring = (r, from, to) => {
      if (r.a < 0.01) return;
      g.globalAlpha = r.a;
      g.strokeStyle = r.c;
      g.lineWidth = r.w;
      g.beginPath();
      g.ellipse(r.x, r.y, r.rr, r.ry, r.tilt, from, to);
      g.stroke();
      g.globalAlpha = 1;
      spark(r, from, to);
    };
    // A bright spark running round each ring, so its spin reads: faint and
    // slow at rest, quick and bright worked up. Drawn with the half it's on.
    const spark = (r, from, to) => {
      const a = ((r.spark % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
      if (a < from || a >= to) return;
      const alpha = Math.min(1, r.a * (0.35 + X * 0.9));
      if (alpha < 0.02) return;
      const c = Math.cos(r.tilt),
        sn = Math.sin(r.tilt);
      const ex = Math.cos(a) * r.rr,
        ey = Math.sin(a) * r.ry;
      const x = r.x + ex * c - ey * sn,
        y = r.y + ex * sn + ey * c;
      const glowR = 5 + X * 7;
      const sg = g.createRadialGradient(x, y, 0, x, y, glowR);
      sg.addColorStop(0, `hsla(${H + 40} 90% 92% / ${alpha.toFixed(3)})`);
      sg.addColorStop(1, `hsla(${H + 40} 90% 70% / 0)`);
      g.fillStyle = sg;
      g.beginPath();
      g.arc(x, y, glowR, 0, Math.PI * 2);
      g.fill();
    };
    for (const r of rings) ring(r, Math.PI, Math.PI * 2);

    // The body: a harmonic outline, a three-stop gradient lit from the upper left.
    g.beginPath();
    for (let j = 0; j <= 96; j++) {
      const th = (j / 96) * Math.PI * 2;
      let r = 1 + Math.sin(ph.breath) * (Pr.breath + X * 0.04) + Pr.pulse;
      for (let i = 2; i < 16; i++)
        if (Pr.amp[i] > 0.001)
          r += Pr.amp[i] * Math.sin(i * th + ph.body * (0.6 + i * 0.07) + i);
      if (squash.a)
        r *= 1 - squash.a * Math.cos(2 * (th - squash.angle + roll));
      const x = Math.cos(th) * r * BODY,
        y = Math.sin(th) * r * BODY;
      if (j) g.lineTo(x, y);
      else g.moveTo(x, y);
    }
    g.closePath();
    const body = g.createRadialGradient(
      -BODY * 0.24,
      -BODY * 0.32,
      0,
      0,
      0,
      BODY * 1.25,
    );
    body.addColorStop(0, `hsl(${H + 10} 90% 92%)`);
    body.addColorStop(0.45, `hsl(${H} 78% 62%)`);
    body.addColorStop(1, `hsl(${H - 4} 62% 22%)`);
    g.fillStyle = body;
    g.fill();
    // A thin rim of light, so the edge reads as a surface.
    g.strokeStyle = `hsla(${H + 20} 90% 85% / ${(0.25 + glow * 0.2).toFixed(3)})`;
    g.lineWidth = 1.2;
    g.stroke();

    for (const r of rings) ring(r, 0, Math.PI);
  }
})();
