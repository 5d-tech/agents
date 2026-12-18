// The presence's motion: how it moves on its own. Not clips: a vocabulary
// of moves, each a small generator that shapes a fresh curve through the
// space (left and right, up and down, near the camera and far from it) from
// where the presence is now, with chance in every choice; and a roamer that
// strings moves together, picking the next by the mood. Calm, it glides,
// hovers and drifts away; worked up, it dashes, swoops at the camera, loops,
// zigzags and slingshots, faster; it sails on long heavy curves either way. The speed follows the mood's energy at every move.
//
//   Motion.roam(opts)         keep moving: one move after another, until held
//   Motion.move(kind, opts)   one move now; roaming carries on after it.
//                             opts.home [x, y, d, size] (the presence's own
//                             coordinates): the move ends there, at that
//                             size, on its own curve (to land somewhere
//                             without a second move after it)
//   Motion.hold()             stop choosing moves; it finishes the one it's on
//   Motion.tune(opts)         change the roaming settings while it roams
//   Motion.MOVES              the moves, by name
//   Motion.now                { mode, move, n }: what it's doing (for readouts)
//   opts: speed (×1), area (0..1 of the screen it uses), near, far (its depth
//         range: 1 is its usual plane, more is nearer), moves (names it may
//         use), seed (the same seed makes the same choices), cx, cy (the
//         middle of the area it uses, fractions of the screen: 0.5, 0.47)
//
// It drives the presence (presence.js) through Pr.path and Pr.at, and reads
// the mood (mood.js). Positions here are on screen (fractions, before the
// camera) and depth; it turns them into the presence's own coordinates.
// With reduced motion it doesn't roam.
(() => {
  // A small seeded random source (mulberry32).
  const rng = (seed) => {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };

  const DEFAULTS = {
    speed: 1,
    area: 0.85,
    near: 1.7,
    far: 0.45,
    moves: null,
    cx: 0.5,
    cy: 0.47,
  };
  let opts = { ...DEFAULTS };
  let rand = rng(1);
  const between = (a, b) => a + (b - a) * rand();
  const TAU = Math.PI * 2;

  // The room, and where the presence is now as [X, Y, d]: on screen
  // (fractions, before the camera) and its depth.
  const room = () => document.getElementById("room");
  function here() {
    const r = room();
    const w = r.clientWidth || innerWidth,
      h = r.clientHeight || innerHeight;
    return [Pr.cx / w, Pr.cy / h, Pr.d];
  }
  // Keeps a point where it can be seen: within the area, and its depth
  // within near and far.
  function fit([X, Y, d]) {
    const ax = 0.44 * opts.area,
      ay = 0.36 * opts.area;
    return [
      Math.max(opts.cx - ax, Math.min(opts.cx + ax, X)),
      Math.max(opts.cy - ay, Math.min(opts.cy + ay, Y)),
      Math.max(opts.far, Math.min(opts.near, d)),
    ];
  }
  // Depth as a share of the range, so every move uses all of it, however
  // wide or narrow it's set: 0 is the farthest, 1 the nearest, and 0.5 its
  // usual plane (depth 1). depthOf is the other way round.
  const depth = (k) => {
    k = Math.max(0, Math.min(1, k));
    return k < 0.5
      ? opts.far + (1 - opts.far) * (k / 0.5)
      : 1 + (opts.near - 1) * ((k - 0.5) / 0.5);
  };
  const depthOf = (d) =>
    d < 1
      ? opts.far < 1
        ? 0.5 * Math.max(0, (d - opts.far) / (1 - opts.far))
        : 0.5
      : opts.near > 1
        ? 0.5 + 0.5 * Math.min(1, (d - 1) / (opts.near - 1))
        : 0.5;
  // A point somewhere in the area, at any depth in the range.
  function anywhere() {
    const ax = 0.44 * opts.area,
      ay = 0.36 * opts.area;
    return fit([
      opts.cx + between(-ax, ax),
      opts.cy + between(-ay, ay),
      depth(rand()),
    ]);
  }
  // Somewhere within `reach` of a point on screen (reach is a share of the
  // area), and within `dk` of its depth (a share of the range).
  const near = ([X, Y, d], reach, dk = 0.2) =>
    fit([
      X + between(-reach, reach) * opts.area,
      Y + between(-reach, reach) * 0.8 * opts.area,
      depth(depthOf(d) + between(-dk, dk)),
    ]);
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

  // The moves. Each is given where the presence is and returns the points it
  // flies through ([X, Y, d]), how fast it goes against the roaming speed
  // (pace), and how its springs feel (stiff and damp: high and low makes it
  // snap and overshoot; low and high, float). `calm` and `excited` weigh how
  // likely it is at each end of the mood.
  const MOVES = {
    // A slow drift somewhere near.
    glide: {
      calm: 5,
      excited: 1,
      make: (at) => ({
        pts: [near(at, 0.22), near(at, 0.3)],
        pace: 0.5,
        stiff: 22,
        damp: 7,
      }),
    },
    // It stays a moment, drifting on the spot.
    hover: { calm: 4, excited: 0.6, make: () => ({ hover: true }) },
    // Back, away from the camera, toward the middle.
    retreat: {
      calm: 2,
      excited: 0.8,
      make: (at) => ({
        pts: [
          fit([
            opts.cx + (at[0] - opts.cx) * 0.4 + between(-0.1, 0.1),
            0.45 + between(-0.08, 0.08),
            depth(between(0, 0.12)),
          ]),
        ],
        pace: 0.65,
        stiff: 30,
        damp: 8,
      }),
    },
    // Straight across, fast, overshooting where it stops.
    dash: {
      calm: 0.3,
      excited: 4,
      make: (at) => {
        let to = anywhere();
        for (let i = 0; i < 4 && dist(to, at) < 0.35; i++) to = anywhere();
        return { pts: [to], pace: 2, stiff: 150, damp: 12 };
      },
    },
    // Up to the camera, close, and away again.
    swoop: {
      calm: 0.6,
      excited: 3,
      make: (at) => {
        const close = fit([
          between(0.35, 0.65),
          between(0.38, 0.56),
          depth(between(0.9, 1)),
        ]);
        const side = rand() < 0.5 ? -1 : 1;
        const via = fit([
          (at[0] + close[0]) / 2 + side * 0.15,
          (at[1] + close[1]) / 2 - 0.08,
          (at[2] + close[2]) / 2,
        ]);
        return {
          pts: [via, close, anywhere()],
          pace: 1.15,
          stiff: 70,
          damp: 10,
        };
      },
    },
    // A quick lunge at the camera and straight back.
    lunge: {
      calm: 0.2,
      excited: 2,
      make: (at) => ({
        pts: [
          fit([at[0] * 0.7 + 0.15, at[1] * 0.7 + 0.14, depth(1)]),
          near(at, 0.08, 0.05),
        ],
        pace: 1.8,
        stiff: 120,
        damp: 11,
      }),
    },
    // Round a point, passing near the camera on one side and far on the other.
    orbit: {
      calm: 2,
      excited: 2,
      make: (at) => {
        const c = near([opts.cx, opts.cy, 1], 0.2);
        const r = between(0.12, 0.28) * opts.area,
          turns = between(0.9, 1.6),
          dir = rand() < 0.5 ? -1 : 1;
        const a0 = Math.atan2(at[1] - c[1], at[0] - c[0]);
        const depthSwing = between(0.25, 0.5);
        const pts = [];
        const n = Math.round(10 * turns) + 2;
        for (let i = 1; i <= n; i++) {
          const a = a0 + dir * (i / n) * turns * TAU;
          pts.push(
            fit([
              c[0] + Math.cos(a) * r,
              c[1] + Math.sin(a) * r * 0.75,
              depth(0.5 + Math.sin(a) * depthSwing),
            ]),
          );
        }
        return { pts, pace: 1, stiff: 60, damp: 10 };
      },
    },
    // Back and forth across a line, sharp at the corners.
    zigzag: {
      calm: 0,
      excited: 3,
      make: (at) => {
        const to = anywhere();
        const n = 3 + Math.floor(rand() * 4);
        const dx = to[0] - at[0],
          dy = to[1] - at[1];
        const len = Math.hypot(dx, dy) || 1;
        const off = between(0.06, 0.14);
        const pts = [];
        for (let i = 1; i <= n; i++) {
          const k = i / n,
            side = i === n ? 0 : i % 2 ? 1 : -1;
          pts.push(
            fit([
              at[0] + dx * k + (-dy / len) * off * side,
              at[1] + dy * k + (dx / len) * off * side,
              at[2] + (to[2] - at[2]) * k,
            ]),
          );
        }
        return { pts, pace: 1.6, stiff: 140, damp: 11 };
      },
    },
    // A loop-the-loop, then on its way.
    loop: {
      calm: 0.2,
      excited: 2.5,
      make: (at) => {
        const v = Pr.vel,
          sp = Math.hypot(v.x, v.y);
        const dir = sp > 30 ? Math.atan2(v.y, v.x) : rand() * TAU;
        const r = between(0.07, 0.13),
          side = rand() < 0.5 ? -1 : 1;
        const c = [
          at[0] + Math.cos(dir + (side * Math.PI) / 2) * r,
          at[1] + Math.sin(dir + (side * Math.PI) / 2) * r,
        ];
        const a0 = dir - (side * Math.PI) / 2;
        const pts = [];
        for (let i = 1; i <= 9; i++) {
          const a = a0 + side * (i / 9) * TAU;
          pts.push(
            fit([
              c[0] + Math.cos(a) * r,
              c[1] + Math.sin(a) * r,
              depth(depthOf(at[2]) + Math.sin((i / 9) * TAU) * 0.3),
            ]),
          );
        }
        pts.push(
          fit([
            at[0] + Math.cos(dir) * 0.25,
            at[1] + Math.sin(dir) * 0.2,
            at[2],
          ]),
        );
        return { pts, pace: 1.3, stiff: 90, damp: 10 };
      },
    },
    // A figure of eight where it is, dipping toward the camera and away.
    figure8: {
      calm: 0.5,
      excited: 2,
      make: (at) => {
        const c = near(at, 0.08),
          sx = between(0.14, 0.26) * opts.area,
          sy = between(0.08, 0.15) * opts.area;
        const pts = [];
        for (let i = 1; i <= 16; i++) {
          const a = (i / 16) * TAU;
          pts.push(
            fit([
              c[0] + Math.sin(a) * sx,
              c[1] + Math.sin(a * 2) * sy,
              depth(depthOf(c[2]) + Math.cos(a) * 0.35),
            ]),
          );
        }
        return { pts, pace: 1.2, stiff: 80, damp: 10 };
      },
    },
    // A slingshot: it pulls back, slowly, away from where it's going, then
    // lets go and flies across to the far side of the screen, overshooting.
    // Two flights: the pull, then (`next`) the release.
    slingshot: {
      calm: 0.2,
      excited: 2.5,
      make: (at) => {
        const ax = 0.44 * opts.area;
        const right = at[0] < 0.5;
        const to = fit([
          opts.cx + (right ? 1 : -1) * ax * between(0.72, 0.9),
          opts.cy + between(-0.32, 0.32) * opts.area,
          depth(between(0.15, 0.85)),
        ]);
        const dx = to[0] - at[0],
          dy = to[1] - at[1];
        const len = Math.hypot(dx, dy) || 1;
        const pull = between(0.06, 0.1);
        const back = fit([
          at[0] - (dx / len) * pull,
          at[1] - (dy / len) * pull,
          at[2] * 0.95,
        ]);
        return {
          pts: [back],
          pace: 0.3,
          stiff: 40,
          damp: 9,
          next: { pts: [to], pace: 3.2, stiff: 95, damp: 7 },
        };
      },
    },
    // A cruise: one large figure of eight over the whole screen, from where
    // it is and back, flown at a steady speed with no stops: one lobe near
    // the camera and the other far, so it banks through depth. It slows a
    // little at the far ends, as anything with weight does turning. Takes
    // about four seconds, whatever the screen. Never picked when roaming:
    // it's asked for (`motion.move`).
    cruise: {
      calm: 0,
      excited: 0,
      make: () => {
        const c = [opts.cx, opts.cy + 0.01];
        const sx = 0.43 * opts.area,
          sy = 0.21 * opts.area;
        const dir = rand() < 0.5 ? -1 : 1;
        const lean = between(0.3, 0.42);
        const n = 48;
        const pts = [];
        for (let i = 1; i <= n; i++) {
          const a = (i / n) * TAU;
          pts.push(
            fit([
              c[0] + dir * Math.sin(a) * sx,
              c[1] + Math.sin(a * 2) * sy,
              depth(0.5 + Math.sin(a) * dir * lean),
            ]),
          );
        }
        // It passes through the middle, where it starts and ends.
        return { pts, seconds: 4.2, ease: "cruise", stiff: 26, damp: 10 };
      },
    },
    // A sail: a long, heavy glide across the screen on a wide curve. Soft
    // springs, so it lags behind the curve, leans into it and settles
    // past where it lands, with weight.
    sail: {
      calm: 1,
      excited: 1.5,
      make: (at) => {
        const ax = 0.44 * opts.area;
        const right = at[0] < 0.5;
        const to = fit([
          opts.cx + (right ? 1 : -1) * ax * between(0.55, 0.85),
          opts.cy + between(-0.28, 0.28) * opts.area,
          depth(between(0.25, 0.75)),
        ]);
        // The curve bows up or down, through a point off the straight line.
        const bow = (rand() < 0.5 ? -1 : 1) * between(0.12, 0.22);
        const via = fit([
          (at[0] + to[0]) / 2,
          (at[1] + to[1]) / 2 + bow,
          depth(between(0.35, 0.8)),
        ]);
        return { pts: [via, to], pace: 0.6, stiff: 14, damp: 5.5 };
      },
    },
    // A spiral from far away to close to the camera.
    spiral: {
      calm: 0.8,
      excited: 2,
      make: (_at) => {
        const c = near([opts.cx, opts.cy, 1], 0.12);
        const turns = between(1.2, 2),
          dir = rand() < 0.5 ? -1 : 1;
        const out = rand() < 0.5;
        const pts = [];
        const n = Math.round(9 * turns);
        for (let i = 1; i <= n; i++) {
          const k = i / n,
            a = dir * k * turns * TAU,
            r = (0.05 + (out ? k : 1 - k) * 0.22) * opts.area;
          pts.push(
            fit([
              c[0] + Math.cos(a) * r,
              c[1] + Math.sin(a) * r * 0.8,
              depth(out ? k : 1 - k),
            ]),
          );
        }
        return { pts, pace: 1, stiff: 60, damp: 10 };
      },
    },
  };

  let mode = "hold";
  let current = null; // the move under way: { kind, until }
  let queued = null; // a move asked for, to start next
  let n = 0;

  // How likely each move is now, by the mood.
  function choose() {
    const E = window.Mood ? Mood.excite : 0;
    const names = (opts.moves || Object.keys(MOVES)).filter((m) => MOVES[m]);
    const weights = names.map((m) =>
      m === current?.kind ? 0 : MOVES[m].calm * (1 - E) + MOVES[m].excited * E,
    );
    const total = weights.reduce((a, b) => a + b, 0);
    if (total <= 0) return names[0] || "glide";
    let r = rand() * total;
    for (let i = 0; i < names.length; i++) {
      r -= weights[i];
      if (r < 0) return names[i];
    }
    return names.at(-1);
  }

  // Starts a move: shapes it, works out how long it takes, and flies it.
  // A plan with `next` flies on into that plan when it lands (start again,
  // with the plan given).
  function start(kind, speed = 1, given = null, home = null) {
    const mv = MOVES[kind];
    if (!mv || !window.Pr) return;
    const at = here();
    const E = window.Mood ? Mood.energy : 0.15;
    const plan = given || mv.make(at);
    if (!given) n++;
    if (plan.hover) {
      const [x, y, d] = presence(at);
      Pr.at(x, y, undefined, d);
      current = {
        kind,
        until: performance.now() + between(0.4, 2.4 - E * 1.6) * 1000,
      };
      return;
    }
    // Screen speed, in px a second: the mood's energy, the move's pace,
    // the roaming speed, and a little chance.
    const r = room();
    const w = r.clientWidth || innerWidth;
    const v =
      (220 + E * 1100) * plan.pace * opts.speed * speed * between(0.75, 1.25);
    let len = 0,
      prev = at;
    for (const p of plan.pts) {
      len += Math.hypot(
        (p[0] - prev[0]) * w,
        (p[1] - prev[1]) * w * 0.7,
        (p[2] - prev[2]) * w * 0.35,
      );
      prev = p;
    }
    const seconds = plan.seconds ?? Math.max(0.35, Math.min(9, len / v));
    const pts = plan.pts.map((p) => presence(p));
    if (home) {
      // its last stretch bends gradually toward home, ending on it
      const m = Math.max(1, Math.round(pts.length / 3));
      for (let j = 0; j < m; j++) {
        const i = pts.length - m + j;
        const w = ((j + 1) / m) ** 2;
        pts[i] = pts[i].map((v, c) => v + (home[c] - v) * w);
      }
    }
    const ends = Pr.path(pts, seconds, home?.[3], {
      stiff: plan.stiff,
      damp: plan.damp,
      ease: plan.ease,
    });
    current = plan.next
      ? { kind, until: ends, next: plan.next, speed }
      : { kind, until: ends + between(0, 0.25) * 1000 };
  }
  // A point on screen, as the presence's own coordinates (it applies the
  // perspective itself).
  const presence = ([X, Y, d]) => [0.5 + (X - 0.5) / d, 0.5 + (Y - 0.5) / d, d];

  // Once a frame: the next move when this one is over.
  function tick() {
    requestAnimationFrame(tick);
    if (!window.Pr?.shown) return;
    const now = performance.now();
    if (current && now < current.until) return;
    if (current?.next && !queued) {
      start(current.kind, current.speed, current.next);
      return;
    }
    if (queued) {
      const q = queued;
      queued = null;
      start(q.kind, q.speed, null, q.home);
      return;
    }
    current = null;
    if (mode !== "roam") return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    start(choose());
  }
  requestAnimationFrame(tick);

  const settle = (o = {}) => {
    for (const k of Object.keys(DEFAULTS))
      if (o[k] !== undefined) opts[k] = o[k];
    if (Array.isArray(o.moves)) opts.moves = o.moves.filter((m) => MOVES[m]);
    opts.speed = Math.max(0.1, Math.min(4, Number(opts.speed) || 1));
    opts.area = Math.max(0.1, Math.min(1, Number(opts.area) || 0.85));
    opts.near = Math.max(1, Math.min(2.4, Number(opts.near) || 1.7));
    opts.far = Math.max(0.3, Math.min(1, Number(opts.far) || 0.45));
  };

  window.Motion = {
    MOVES,
    roam(o = {}) {
      opts = { ...DEFAULTS };
      settle(o);
      rand = rng(
        Number.isFinite(o.seed) ? o.seed : (Math.random() * 2 ** 32) >>> 0,
      );
      mode = "roam";
      current = null;
    },
    move(kind, { speed = 1, home = null } = {}) {
      if (!MOVES[kind]) return;
      queued = { kind, speed, home };
      current = null;
    },
    hold() {
      mode = "hold";
      queued = null;
    },
    // Stops at once: an explicit placement has taken over.
    stop() {
      mode = "hold";
      queued = null;
      current = null;
    },
    tune(o = {}) {
      settle(o);
    },
    get now() {
      return { mode, move: current?.kind ?? null, n, ...opts };
    },
  };
})();
