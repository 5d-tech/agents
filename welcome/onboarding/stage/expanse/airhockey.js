// Air hockey: one rally on a table in the world, with the
// blob as the puck and the person's mouse as their mallet. Welcome's own
// scene code, on the engine's playfield (kit/field.js), presence and camera.
//
// How it goes:
//   scan    the blob sweeps across the top of the scene, and the table
//           builds itself under its beam as it passes: it's making it
//   meet    it drops onto the middle of the table and waits there
//   ready   their mallet is their mouse (on their half), with a hand sliding
//           from side to side on it. A hit with the mallet, or a click on
//           the blob, launches it at the far end. On a phone the hand taps
//           the mallet and the mallet slides with it, until they take hold
//           and drag it themselves; then a ring round the blob is what to
//           hit, and only a hit launches it
//   play    it starts slow; every hit makes it faster, quickly, until it's
//           in a goal. The far mallet is the scene's: it guards its goal,
//           with a top speed, so once the blob is fast it starts to miss.
//           A shooting-star tail follows the blob; each hit squashes it,
//           rings the table and climbs the mood (and so the waves and music)
//   goal    the blob spikes and flashes red, then settles back; the part
//           hears the result
//
// It runs here, with no turn and no model, so it answers at once:
//   hockey {speed, faster, top, mood: {tone, from, to, hits}, hint, free}
//                   the table comes in and the rally begins. Replayed, it
//                   waits until the scene is live, then starts over
//   hockey.close    the table sinks back into the waves; the blob is free
//   → part.hockey {result: "won" | "lost", hits}   once it's in a goal
//
// Played again after the welcome (`free: {input, you, blob}`), it never
// ends: a score board over the table (You, the blob, and Reset), and after
// each goal the blob comes back to the middle for the next rally. Each goal,
// and Reset, sends `input` {result?, hits?, reset?, you, blob}.
//   hockey.score {you, blob}   the score as the agent last heard it: a
//                   replay picks it up (live, the scene's own count leads)
//
// window.Hockey.state is there for tests.
(() => {
  if (!window.Field || !window.Pr) return;

  // The table: a plane leaning back, longer than it's wide. Physics is in
  // units of its height: x across (0..A), y down (0 the far end).
  const COURT = { x: 0.5, y: 0.45, size: 0.64, aspect: 0.6, d: 1, tilt: 46 };
  const A = COURT.aspect;
  // On a phone: less of a lean, so the near end isn't much the wider one, as
  // big as fits (`courtNow`).
  const PHONE = { ...COURT, y: 0.54, tilt: 27 };
  const R = 0.042; // the blob's radius on the table
  const M = 0.05; // a mallet's
  const GOAL = 0.17; // half a goal's width
  const RAIL = 0.028; // the rails' width
  const RAIL_H = 0.03; // and height
  const BODY = 0.085; // the table's thickness, under its top
  const TOP_LIGHT = 10; // the surface's lightness

  let st = null;
  let waiting = null;
  let unpaint = null,
    unmove = null;
  const ripples = [];
  const trail = [];

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const now = () => performance.now() / 1000;
  // A hit: a soft knock (sound/sfx.js), a touch brighter as it speeds up.
  const sfx = (name, opts = {}) => {
    if (name === "hockey-hit") window.Sfx?.play("puck", { speed: opts.pitch });
  };
  const room = () => document.getElementById("room");
  // Table units to the field's (0..1 across and down).
  const U = (x) => x / A;

  /** The table for the layout. On a phone, sized so its corners are on
   * screen, rails and all, with a margin: worked out as the field draws it
   * (kit/field.js `world3`), before it's shown. */
  function courtNow() {
    if (!E.layout.phone) return COURT;
    const w = room().clientWidth || innerWidth,
      h = room().clientHeight || innerHeight;
    const a = (PHONE.tilt * Math.PI) / 180;
    const nearHalf = (size) => {
      const H = size * h,
        lv = (0.5 + RAIL) * H,
        lz = RAIL_H * H;
      const d = 1 / (1 - (lv * Math.sin(a) + lz * Math.cos(a)) / (h * 0.6));
      return (0.5 + U(RAIL)) * H * A * d;
    };
    let size = 0.68;
    while (size > 0.3 && nearHalf(size) > w / 2 - 10) size -= 0.005;
    return { ...PHONE, size };
  }

  // The hit: a glass bell on a note of the music's key, with a soft knock;
  // a semitone higher each hit as the rally speeds up.
  const HIT = {
    desc: "The blob off a mallet in air hockey",
    level: -11,
    musical: true,
    reverb: 0.25,
    parts: [
      { sound: "glass-bell", notes: ["5'"], length: 0.35 },
      {
        noise: "white",
        filter: "bandpass",
        from: 2400,
        to: 1200,
        seconds: 0.03,
        level: -8,
      },
    ],
  };

  // ── Drawing ──
  function paint(tools, _t) {
    if (!st) return;
    const g = tools.g;
    const fade = st.closing ? clamp(1 - (now() - st.closing) / 1.1, 0, 1) : 1;
    const o = (extra = {}) => ({ alpha: fade, ...extra });
    const rw = RAIL;
    const gl = U(A / 2 - GOAL),
      gr = U(A / 2 + GOAL);

    // While it's being made, only what the beam has passed is there.
    const scanning = st.phase === "scan";
    if (scanning) {
      g.save();
      g.beginPath();
      g.rect(0, 0, Math.max(0, st.sweep), g.canvas.height);
      g.clip();
    }

    // The table: a dark slab with a little thickness, so it sits in the world.
    tools.box(
      -U(rw),
      -rw,
      1 + U(rw),
      1 + rw,
      o({ z0: -BODY, z1: 0, top: TOP_LIGHT, side: 6, sat: 30 }),
    );
    // A soft sheen down the middle of the surface.
    tools.fill(
      0.18,
      0.04,
      0.82,
      0.96,
      o({ light: 30, sat: 45, alpha: 0.07 * fade }),
    );
    // Its markings, faint wires: the centre line and circle.
    tools.line(
      0,
      0.5,
      1,
      0.5,
      o({ width: 1.5, alpha: 0.35 * fade, glow: 0.4 }),
    );
    tools.ring(
      0.5,
      0.5,
      0.11,
      o({ width: 1.2, alpha: 0.25 * fade, glow: 0.3 }),
    );
    // The goals: dark slots in the end rails, lit when one's scored in.
    const lit = (end) =>
      st.goalAt && st.goalEnd === end
        ? clamp(1 - (now() - st.goalAt) / 1.2, 0, 1)
        : 0;
    tools.fill(gl, -rw, gr, 0, o({ light: 3, sat: 20 }));
    tools.fill(gl, 1, gr, 1 + rw, o({ light: 3, sat: 20 }));
    tools.line(
      gl,
      0,
      gr,
      0,
      o({
        width: 3,
        glow: 1,
        alpha: (0.5 + lit("far") * 0.5) * fade,
        hue: lit("far") ? 0 : undefined,
      }),
    );
    tools.line(
      gl,
      1,
      gr,
      1,
      o({
        width: 3,
        glow: 1,
        alpha: (0.5 + lit("near") * 0.5) * fade,
        hue: lit("near") ? 0 : undefined,
      }),
    );
    // The far rails, and the sides.
    const rail = (u0, v0, u1, v1) =>
      tools.box(
        u0,
        v0,
        u1,
        v1,
        o({
          z0: 0,
          z1: RAIL_H,
          top: 34,
          side: 16,
          edge: 0.9,
          width: 1.5,
          glow: 0.7,
        }),
      );
    rail(-U(rw), -rw, gl, 0);
    rail(gr, -rw, 1 + U(rw), 0);
    rail(-U(rw), 0, 0, 1);
    rail(1, 0, 1 + U(rw), 1);

    if (scanning) g.restore();

    // The far mallet, then the blob's shadow and tail, then theirs.
    if (st.phase !== "scan") {
      mallet(
        tools,
        st.far,
        o({ hue: (window.Mood?.hue ?? 150) + 50, alpha: 0.9 * fade }),
      );
      const b = st.puck;
      tools.disc(
        U(b.x),
        b.y,
        R * 0.95,
        o({ height: 0, top: 2, sat: 10, alpha: 0.45 * fade }),
      );
      for (const r of ripples) {
        const age = (now() - r.t0) / 0.6;
        if (age < 1)
          tools.ring(
            U(r.x),
            r.y,
            0.02 + age * 0.13,
            o({ width: 2, alpha: (1 - age) * 0.8 * fade, glow: 0.8 }),
          );
      }
      if (st.phase !== "meet") halo(g, st.you, st.glow * fade);
      if (trail.length > 2) tools.streak(trail, o({ alpha: st.trailK * fade }));
      if (st.phase !== "meet") mallet(tools, st.you, o(), st.glow);
    }

    // The near rails last: they're in front of everything on the table.
    if (scanning) {
      g.save();
      g.beginPath();
      g.rect(0, 0, Math.max(0, st.sweep), g.canvas.height);
      g.clip();
    }
    rail(-U(rw), 1, gl, 1 + rw);
    rail(gr, 1, 1 + U(rw), 1 + rw);
    if (scanning) {
      g.restore();
      beam(g);
    }
  }

  // The light round their mallet while it's theirs, wide enough to show on
  // every side of a finger that covers it.
  function halo(g, m, k) {
    if (k < 0.01) return;
    const c = Field.screen(U(m.x), m.y);
    const r = Math.abs(Field.screen(U(m.x + M), m.y).x - c.x);
    const deep =
      (Field.screen(U(m.x), m.y + M).y - Field.screen(U(m.x), m.y - M).y) / 2;
    const hue = window.Mood?.hue ?? 24;
    const wide = r * 2.3;
    const light = g.createRadialGradient(0, 0, r * 0.8, 0, 0, wide);
    light.addColorStop(0, `hsla(${hue} 95% 66% / ${0.75 * k})`);
    light.addColorStop(0.35, `hsla(${hue} 92% 58% / ${0.48 * k})`);
    light.addColorStop(1, `hsla(${hue} 90% 50% / 0)`);
    g.save();
    g.globalCompositeOperation = "lighter";
    g.translate(c.x, c.y);
    g.scale(1, deep / r);
    g.fillStyle = light;
    g.beginPath();
    g.arc(0, 0, wide, 0, 2 * Math.PI);
    g.fill();
    g.restore();
  }

  // A mallet: a disc with a knob on it, its rim glowing (more, by `lit`).
  function mallet(tools, m, o, lit = 0) {
    tools.disc(U(m.x), m.y + 0.012, M * 1.02, {
      ...o,
      height: 0,
      top: 2,
      sat: 10,
      alpha: 0.4 * (o.alpha ?? 1),
    });
    tools.disc(U(m.x), m.y, M, {
      ...o,
      height: 0.03,
      top: 52,
      side: 30,
      edge: 1,
      width: 1.5 + lit,
      glow: 0.8 + lit * 0.8,
    });
    tools.disc(U(m.x), m.y, M * 0.45, {
      ...o,
      z0: 0.03,
      height: 0.045,
      top: 70,
      side: 40,
      edge: 0.6,
      width: 1,
    });
  }

  // The scanning beam: a fan of light from the blob down onto the table,
  // and a bright line across it where the table is being made.
  function beam(g) {
    if (
      !st.scanFrom ||
      !Number.isFinite(Pr.sx) ||
      !Number.isFinite(Pr.sy) ||
      !Number.isFinite(st.sweep)
    )
      return;
    const top = Field.screen(0.5, -0.05),
      bottom = Field.screen(0.5, 1.05);
    const x = st.sweep;
    const hue = window.Mood?.hue ?? 150;
    g.save();
    g.globalCompositeOperation = "lighter";
    const grad = g.createLinearGradient(Pr.sx, Pr.sy, x, bottom.y);
    grad.addColorStop(0, `hsla(${hue} 90% 75% / 0.5)`);
    grad.addColorStop(1, `hsla(${hue} 90% 60% / 0.05)`);
    g.fillStyle = grad;
    g.beginPath();
    g.moveTo(Pr.sx, Pr.sy);
    g.lineTo(x - 6, top.y);
    g.lineTo(x - 10, bottom.y);
    g.lineTo(x + 10, bottom.y);
    g.lineTo(x + 6, top.y);
    g.closePath();
    g.fill();
    g.strokeStyle = `hsla(${hue} 90% 85% / 0.8)`;
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(x, top.y);
    g.lineTo(x, bottom.y);
    g.stroke();
    g.restore();
  }

  // ── The hint: a hand that slides their mallet from side to side ──
  // On a phone it comes down on the mallet (a tap, with a ring) and the mallet
  // goes with it. With a mouse the mallet is already theirs, so the hand only
  // slides over it.
  const HINT = { tap: 0.7, slide: 1.9, lift: 0.4, rest: 0.6 }; // s
  const SWAY = 0.15; // how far to each side, in the table's units
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  // (its fingertip is at 25, 7)
  const HAND =
    '<svg class="hand" viewBox="0 0 64 64" width="58" height="58"><path d="M20 31V12a5 5 0 0 1 10 0v15.5a4.6 4.6 0 0 1 8.6 1.3 4.6 4.6 0 0 1 8.2 2 4.4 4.4 0 0 1 7.2 3.4V42c0 10-6.5 17-16.5 17h-3.5c-6 0-10-2.4-13.4-7.2L10.4 40.2a4.7 4.7 0 0 1 7.2-6L20 36.5z"/><path class="lines" d="M30 28v8M38.6 30v7M46.8 32v6"/></svg>';
  let finger = null;
  function showFinger(on) {
    if (on && !finger) {
      finger = E.el(
        `<div class="hockey-hint" aria-hidden="true"><i class="ring"></i>${HAND}</div>`,
      );
      finger.classList.toggle("taps", st.phone);
      st.hintFrom = now();
      room().append(finger);
    }
    if (!on && finger) {
      const f = finger;
      finger = null;
      f.classList.add("out");
      setTimeout(() => f.remove(), 400);
    }
  }

  /** The hand's place in its round, and with it (on a phone) the mallet's. */
  function moveHint(t, dt) {
    const { tap, slide, lift, rest } = HINT;
    const m = Field.screen(U(st.you.x), st.you.y);
    finger.style.left = `${m.x}px`;
    finger.style.top = `${m.y}px`;
    const s = finger.style;
    let sway = 0,
      seen = 1,
      up = 0;
    if (!calm.matches) {
      const at = (t - st.hintFrom) % (tap + slide + lift + rest);
      const off = clamp((at - tap - slide) / lift, 0, 1);
      sway = -Math.sin(clamp((at - tap) / slide, 0, 1) * 2 * Math.PI) * SWAY;
      seen = clamp(at / 0.25, 0, 1) * (1 - off);
      up = (1 - clamp(at / 0.4, 0, 1)) ** 2 + off;
      // (the ring goes out from where it's pressed)
      s.setProperty("--ring", clamp((at - 0.35) / 0.8, 0, 1).toFixed(3));
      s.setProperty("--press", at > 0.35 && !off ? "0.92" : "1");
    }
    s.setProperty("--seen", seen.toFixed(3));
    s.setProperty("--up", `${(up * 22).toFixed(1)}px`);
    if (!st.phone) {
      const to = Field.screen(U(st.you.x + sway), st.you.y);
      s.setProperty("--dx", `${(to.x - m.x).toFixed(1)}px`);
      return;
    }
    if (st.held) return;
    // From wherever they let go of it, home first.
    const k = 1 - 0.002 ** dt;
    st.home.x += (A / 2 - st.home.x) * k;
    st.home.y += (0.84 - st.home.y) * k;
    st.aim = { x: clamp(st.home.x + sway, M, A - M), y: st.home.y };
  }

  // Once they hold the mallet: what to hit with it.
  let target = null;
  function showTarget(on) {
    if (on && !target) {
      target = E.el('<div class="hockey-target" aria-hidden="true"></div>');
      room().append(target);
    }
    if (!on && target) {
      const f = target;
      target = null;
      f.classList.add("out");
      setTimeout(() => f.remove(), 400);
    }
  }

  // ── Their mallet: wherever the pointer is, on their half ──
  function steer(at) {
    if (!st || st.phase === "scan" || st.phase === "over") return;
    st.aim = { x: clamp(at.u * A, M, A - M), y: clamp(at.v, 0.5 + M, 1 - M) };
  }
  // On a phone, they take hold of the mallet and drag it: it moves as the
  // finger does, from wherever on it they took hold, and rises a little out
  // from under it.
  const GRAB = 76; // how near a touch has to be, px
  const RISE = 0.05;
  const onTable = (e) => {
    const r = room().getBoundingClientRect();
    return Field.pick(e.clientX - r.left, e.clientY - r.top);
  };
  function grab(e) {
    if (!st || st.held || st.closing) return;
    if (!["ready", "play", "over"].includes(st.phase)) return;
    if (e.target.closest?.("button")) return;
    const r = room().getBoundingClientRect(),
      m = Field.screen(U(st.you.x), st.you.y);
    if (Math.hypot(e.clientX - r.left - m.x, e.clientY - r.top - m.y) > GRAB)
      return;
    const at = onTable(e);
    st.held = {
      id: e.pointerId,
      du: U(st.you.x) - at.u,
      dv: st.you.y - at.v,
      from: now(),
    };
    st.aim = { x: st.you.x, y: st.you.y };
    finger?.classList.add("held");
    if (st.hint && st.phase === "ready") showTarget(true);
  }
  function drag(e) {
    const held = st?.held;
    if (held?.id !== e.pointerId) return;
    const at = onTable(e);
    const rise = RISE * clamp((now() - held.from) / 0.25, 0, 1);
    steer({ u: at.u + held.du, v: at.v + held.dv - rise });
  }
  function letGo(e) {
    if (st?.held?.id !== e.pointerId) return;
    st.held = null;
    showTarget(false);
    if (!finger) return;
    finger.classList.remove("held");
    st.home = { x: st.you.x, y: st.you.y };
    st.hintFrom = now();
  }
  const HOLDS = [
    ["pointerdown", grab],
    ["pointermove", drag],
    ["pointerup", letGo],
    ["pointercancel", letGo],
  ];

  // A click on the blob launches it.
  function press(e) {
    if (!st || st.phase !== "ready") return;
    const r = room().getBoundingClientRect();
    const x = e.clientX - r.left,
      y = e.clientY - r.top;
    if (Math.hypot(x - Pr.sx, y - Pr.sy) < Math.max(44, Pr.sr * 2.4))
      launch(null);
  }

  // ── The rally ──
  function start(o = {}) {
    stop();
    if (E.sound?.started)
      E.sound.op({ op: "sfx.define", name: "hockey-hit", ...HIT });
    const mood = o.mood || {};
    const h = room().clientHeight || innerHeight;
    E.layout.keep("hockey");
    const phone = E.layout.phone,
      court = courtNow();
    st = {
      phone,
      held: null,
      t0: now(),
      phase: "scan",
      sweep: 0,
      hits: 0,
      base: Number(o.speed) || 0.55,
      speed: Number(o.speed) || 0.55,
      faster: Number(o.faster) || 1.22,
      top: Number(o.top) || 2.8,
      mood: {
        tone: mood.tone || "excited",
        from: mood.from ?? 0.3,
        to: mood.to ?? 0.9,
        hits: mood.hits ?? 8,
      },
      hint: o.hint !== false,
      free: freeFrom(o.free),
      puck: { x: A / 2, y: 0.5, vx: 0, vy: 0 },
      you: { x: A / 2, y: 0.84, vx: 0, vy: 0 },
      far: { x: A / 2, y: 0.13, vx: 0, vy: 0 },
      aim: { x: A / 2, y: 0.84 },
      home: { x: A / 2, y: 0.84 }, // the middle of the hint's slide
      hintFrom: 0,
      moved: false,
      glow: 0, // their mallet's light, 0..1
      touching: { you: false, far: false },
      trailK: 0,
      closing: 0,
      result: null,
      size: (R * court.size * h) / 0.31, // the blob's px, to match its radius on the table
    };
    Field.show({ ...court, ease: 0 });
    if (st.free) board(true);
    Field.touchable = true;
    Field.cursor = "none";
    unpaint = Field.paint(paint);
    if (phone) {
      // (a drag is theirs, not the page's to scroll with)
      room().style.touchAction = "none";
      for (const [kind, fn] of HOLDS) room().addEventListener(kind, fn);
      unmove = () => {
        room().style.touchAction = "";
        for (const [kind, fn] of HOLDS) room().removeEventListener(kind, fn);
      };
    } else {
      // (with a mouse it's theirs from the first move)
      unmove = Field.on("move", (at) => {
        steer(at);
        if (st && ["ready", "play"].includes(st.phase)) st.moved = true;
      });
      room().addEventListener("pointerdown", press);
    }
    Mood.set({ tone: "focused", energy: 0.35, ease: 0.8 });
    // The scan: to the top left, then across the top while the table builds.
    Pr.become("blob");
    // On a phone the table is nearly as wide as the screen: from just off one
    // side to just off the other, so the beam passes all of it.
    // Lower, too: its line needs the room over it.
    const [left, right, y] = phone ? [-0.04, 1.08, 0.22] : [0.1, 0.9, 0.12];
    Pr.path([[left, y, 1]], 0.8, 64, { stiff: 40, damp: 11 });
    setTimeout(() => {
      if (!st || st.phase !== "scan") return;
      Pr.path(
        [
          [0.5, y - 0.02, 1],
          [right, y, 1],
        ],
        1.8,
        64,
        { stiff: 60, damp: 12, ease: "cruise" },
      );
      st.scanFrom = now();
    }, 800);
    requestAnimationFrame(hockeyTick);
  }

  // It swings round, down and in to the middle, on one curve, and is only
  // ready (the table holding it) once it's there: handing it over mid-flight
  // made it jump.
  function meet() {
    st.phase = "meet";
    st.meetFrom = now();
    const [x, y, d] = Field.at(0.5, 0.5, R);
    const [wx, wy, wd] = Field.at(0.8, 0.3, R);
    st.meetTo = Field.screen(0.5, 0.5, R);
    Pr.path(
      [
        [wx, wy, wd],
        [x, y, d],
      ],
      1.3,
      st.size,
      { stiff: 45, damp: 12, ease: "cruise" },
    );
    Mood.set({ tone: "playful", energy: st.mood.from, ease: 1 });
  }
  function ready() {
    st.phase = "ready";
    if (st.hint) showFinger(true);
  }

  function launch(by) {
    st.phase = "play";
    showFinger(false);
    showTarget(false);
    document.getElementById("caption")?.classList.add("out");
    if (!by) {
      // Off towards the far end, at an angle.
      const ang =
        ((Math.random() < 0.5 ? -1 : 1) * (12 + Math.random() * 18) * Math.PI) /
        180;
      st.puck.vx = Math.sin(ang) * st.speed;
      st.puck.vy = -Math.cos(ang) * st.speed;
      sfx("hockey-hit", { pitch: 0 });
      Pr.squash(0.2, -Math.PI / 2);
    }
    Mood.set({ tone: st.mood.tone, energy: st.mood.from, ease: 0.6 });
  }

  // The blob off a mallet: it bounces off it (and takes some of its swing),
  // then goes at the rally's speed, faster with every hit.
  function hit(m, who) {
    const b = st.puck;
    const nx = b.x - m.x,
      ny = b.y - m.y;
    const dist = Math.hypot(nx, ny) || 1;
    const n = { x: nx / dist, y: ny / dist };
    // Out of the mallet.
    b.x = m.x + n.x * (R + M);
    b.y = m.y + n.y * (R + M);
    const rel = (b.vx - m.vx) * n.x + (b.vy - m.vy) * n.y;
    if (st.touching[who]) return;
    st.touching[who] = true;
    if (st.phase === "ready") launch(who);
    let vx = b.vx,
      vy = b.vy;
    if (rel < 0) {
      vx -= 2 * rel * n.x;
      vy -= 2 * rel * n.y;
    }
    vx += m.vx * 0.5;
    vy += m.vy * 0.5;
    const away = who === "you" ? -1 : 1;
    let len = Math.hypot(vx, vy) || 1;
    vx /= len;
    vy /= len;
    // An angle from where it struck the mallet, off its centre (as in pong, where this began),
    // and a little chance, so no two returns are the same.
    vx += n.x * 0.9 + (Math.random() - 0.5) * 0.25;
    // The far mallet aims: at a corner of their goal, straight or off a wall.
    if (who === "far") {
      const side = Math.random() < 0.5 ? -1 : 1;
      const bank = Math.random() < 0.35;
      const tx = bank
        ? side < 0
          ? -A * 0.35
          : A * 1.35
        : A / 2 + side * (GOAL + 0.02);
      const ax = tx - b.x,
        ay = 1 - b.y;
      const al = Math.hypot(ax, ay) || 1;
      vx = vx * 0.3 + (ax / al) * 0.7;
      vy = vy * 0.3 + (ay / al) * 0.7;
    }
    len = Math.hypot(vx, vy) || 1;
    vx /= len;
    vy /= len;
    // It goes towards the other end, never along the table, and never
    // dead straight.
    if (vy * away < 0.45) {
      vy = 0.45 * away;
      vx = Math.sign(vx || 1) * Math.sqrt(1 - 0.45 ** 2);
    }
    if (Math.abs(vx) < 0.12)
      vx = (Math.sign(vx) || (Math.random() < 0.5 ? -1 : 1)) * 0.12;
    st.hits++;
    st.speed = Math.min(st.top, st.base * st.faster ** st.hits);
    len = Math.hypot(vx, vy);
    b.vx = (vx / len) * st.speed;
    b.vy = (vy / len) * st.speed;
    const e =
      st.mood.from +
      (st.mood.to - st.mood.from) * Math.min(1, st.hits / st.mood.hits);
    Mood.set({ tone: st.mood.tone, energy: e, ease: 0.5 });
    ripples.push({ x: b.x - n.x * R, y: b.y - n.y * R, t0: now() });
    if (ripples.length > 6) ripples.shift();
    const p0 = Field.screen(U(b.x), b.y),
      p1 = Field.screen(U(b.x - n.x * 0.05), b.y - n.y * 0.05);
    Pr.squash(0.24, Math.atan2(p1.y - p0.y, p1.x - p0.x));
    Pr.pulse = 0.12;
    sfx("hockey-hit", { pitch: Math.min(12, st.hits) });
  }

  // Where the blob will cross the line y, folding in the side walls.
  function predictX(y) {
    const b = st.puck;
    if (Math.abs(b.vy) < 1e-4) return b.x;
    const t = (y - b.y) / b.vy;
    if (t < 0) return A / 2;
    const lo = R,
      hi = A - R,
      span = hi - lo;
    let x = b.x + b.vx * t - lo;
    x = ((x % (2 * span)) + 2 * span) % (2 * span);
    return lo + (x > span ? 2 * span - x : x);
  }

  // Held (E.hold: an aside), the rally stands still where it is.
  let paused = false;
  E.pausers.push({
    pause: () => {
      paused = true;
    },
    resume: () => {
      paused = false;
    },
  });

  let last = 0;
  function hockeyTick() {
    if (!st) return;
    requestAnimationFrame(hockeyTick);
    const t = now();
    const dt = Math.min(0.05, last ? t - last : 0.016);
    last = t;
    if (st.closing) return;
    if (paused && st.phase === "play") return;

    if (st.phase === "meet") {
      const there = Math.hypot(Pr.sx - st.meetTo.x, Pr.sy - st.meetTo.y) < 1.5;
      if (there || t - st.meetFrom > 2.6) ready();
      else return;
    }

    if (st.phase === "scan") {
      // The beam follows the blob across; when it's past the table, it meets them.
      // Nothing shows until it's at the left and sweeping, and what it has
      // passed stays made.
      if (st.scanFrom && Number.isFinite(Pr.sx))
        st.sweep = Math.max(st.sweep, Pr.sx);
      const right = Field.screen(1 + U(RAIL), 1 + RAIL).x;
      if (st.scanFrom && (Pr.sx > right + 8 || t - st.scanFrom > 2.4)) {
        st.sweep = 1e5;
        meet();
      }
      return;
    }

    // Their mallet goes where they point, fast but not instantly (so a hit
    // has a speed), and the far mallet guards its goal.
    const steps = 4,
      h = dt / steps;
    for (let i = 0; i < steps; i++) {
      moveMallet(st.you, st.aim, 7, h);
      moveMallet(st.far, farAim(t), 0.6, h);
      if (st.phase === "play") stepPuck(h);
      else if (st.phase === "ready") {
        if (Math.hypot(st.puck.x - st.you.x, st.puck.y - st.you.y) < R + M)
          hit(st.you, "you");
      }
      for (const who of ["you", "far"]) {
        const m = st[who];
        const d = Math.hypot(st.puck.x - m.x, st.puck.y - m.y);
        if (st.phase === "play" && d < R + M) hit(m, who);
        else if (d > R + M + 0.01) st.touching[who] = false;
      }
    }

    if (st.phase === "ready" || st.phase === "play" || st.phase === "over")
      place();
    // Their mallet is lit while they have it: quick to come, slower to go.
    // Softer with a mouse, as no finger covers it.
    const lit = st.phone ? (st.held ? 1 : 0) : st.moved ? 0.65 : 0;
    st.glow += (lit - st.glow) * (1 - Math.exp(-dt / (lit ? 0.05 : 0.1)));
    if (finger) moveHint(t, dt);
    if (target) {
      target.style.left = `${Pr.sx}px`;
      target.style.top = `${Pr.sy}px`;
    }
    // The tail: where it's been drawn, newest first, while it flies.
    const moving = st.phase === "play";
    st.trailK += ((moving ? 1 : 0) - st.trailK) * (1 - 0.02 ** dt);
    trail.unshift({ x: Pr.sx, y: Pr.sy, r: Pr.sr * 0.75 });
    if (trail.length > 18) trail.pop();
  }

  function moveMallet(m, aim, maxv, h) {
    const dx = aim.x - m.x,
      dy = aim.y - m.y;
    const want = Math.hypot(dx, dy);
    const step = Math.min(want, maxv * h);
    const k = want > 0 ? step / want : 0;
    m.vx = (dx * k) / h;
    m.vy = (dy * k) / h;
    m.x += dx * k;
    m.y += dy * k;
  }

  // The far mallet: in front of its goal, across to where the blob will
  // come, stepping out to meet it. It reacts a beat late (REACT, after the
  // blob turns its way), and reads it less well the faster it comes, so
  // once the rally's fast it starts to miss.
  const REACT = 0.16;
  function farAim(t) {
    const b = st.puck;
    if (st.phase !== "play" || b.vy >= 0) {
      st.comingSince = 0;
      return { x: A / 2 + (b.x - A / 2) * 0.3, y: 0.13 };
    }
    st.comingSince ||= t;
    if (t - st.comingSince < REACT) return { x: st.far.x, y: st.far.y };
    if (st.misread === undefined || st.misreadFor !== st.hits) {
      st.misreadFor = st.hits;
      st.misread = (Math.random() - 0.5) * Math.max(0, st.speed - 0.8) * 0.2;
    }
    const y = b.y < 0.42 ? 0.2 : 0.13;
    return { x: clamp(predictX(y) + st.misread, M, A - M), y };
  }

  function stepPuck(h) {
    const b = st.puck;
    b.x += b.vx * h;
    b.y += b.vy * h;
    if (b.x < R) {
      b.x = R;
      b.vx = Math.abs(b.vx);
      sfx("tap", { level: -6 });
    } else if (b.x > A - R) {
      b.x = A - R;
      b.vx = -Math.abs(b.vx);
      sfx("tap", { level: -6 });
    }
    const inMouth = Math.abs(b.x - A / 2) < GOAL - R * 0.4;
    if (b.y < R && !inMouth) {
      b.y = R;
      b.vy = Math.abs(b.vy);
      sfx("tap", { level: -6 });
    } else if (b.y > 1 - R && !inMouth) {
      b.y = 1 - R;
      b.vy = -Math.abs(b.vy);
      sfx("tap", { level: -6 });
    }
    if (b.y < -R * 0.6) goal("far");
    else if (b.y > 1 + R * 0.6) goal("near");
  }

  // In a goal: it spikes and flashes red, the table jolts, the goal lights.
  function goal(end) {
    const b = st.puck;
    st.phase = "over";
    st.result = end === "far" ? "won" : "lost";
    st.goalAt = now();
    st.goalEnd = end;
    b.y = end === "far" ? -R * 1.1 : 1 + R * 1.1;
    b.vx = b.vy = 0;
    Pr.flash({ hue: 0, form: "spike", s: 0.55 });
    window.Cam?.shake(0.35, 0.35);
    window.Sfx?.play("goal", { won: end === "far" });
    Mood.set({ tone: "playful", energy: 0.45, ease: 1.2 });
    Field.cursor = "";
    room().style.cursor = "";
    const hits = st.hits,
      result = st.result;
    if (!st.free) {
      setTimeout(() => E.send("part.hockey", { result, hits }), 450);
      return;
    }
    // Played again: a point, and the next rally.
    const f = st.free;
    if (result === "won") f.you += 1;
    else f.blob += 1;
    board(true);
    E.send(f.input, { result, hits, you: f.you, blob: f.blob });
    const s = st;
    setTimeout(() => {
      if (st === s && !st.closing) again();
    }, 1500);
  }

  /** The next rally (played again): the blob back to the middle, the
   * mallets home, the speed back down. */
  function again() {
    Object.assign(st, {
      hint: false,
      hits: 0,
      speed: st.base,
      result: null,
      goalAt: 0,
      puck: { x: A / 2, y: 0.5, vx: 0, vy: 0 },
      far: { x: A / 2, y: 0.13, vx: 0, vy: 0 },
      touching: { you: false, far: false },
      misread: undefined,
      comingSince: 0,
    });
    trail.length = 0;
    Field.cursor = "none";
    meet();
  }

  /** `free` from the op: the input to send, and the score so far. */
  function freeFrom(f) {
    if (!f || !E.is.string(f.input)) return null;
    const n = (v) => (Number.isInteger(v) && v >= 0 ? v : 0);
    return { input: f.input, you: n(f.you), blob: n(f.blob) };
  }

  // ── The score board, played again: You, the blob, and Reset ──
  let scoreEl = null;
  function board(on) {
    if (!on) {
      const b = scoreEl;
      scoreEl = null;
      if (b) {
        b.classList.remove("on");
        setTimeout(() => b.remove(), 400);
      }
      return;
    }
    if (!scoreEl) {
      scoreEl = E.el(
        `<div class="hockey-score" role="status"><span class="hs-side"><b class="hs-you">0</b>You</span><span class="hs-dash" aria-hidden="true">–</span><span class="hs-side">Blob<b class="hs-blob">0</b></span><button type="button" class="hs-reset">Reset</button></div>`,
      );
      scoreEl.querySelector(".hs-reset").addEventListener("click", reset);
      room().append(scoreEl);
      requestAnimationFrame(() => scoreEl?.classList.add("on"));
    }
    const f = st?.free;
    if (!f) return;
    scoreEl.querySelector(".hs-you").textContent = String(f.you);
    scoreEl.querySelector(".hs-blob").textContent = String(f.blob);
  }
  function reset() {
    const f = st?.free;
    if (!f) return;
    f.you = f.blob = 0;
    board(true);
    E.send(f.input, { reset: true, you: 0, blob: 0 });
  }

  // The blob where the puck is, sitting on the table.
  function place() {
    const b = st.puck;
    const [x, y, d] = Field.at(U(b.x), b.y, R);
    Pr.drive(x, y, d);
    if (Math.abs(Pr.px - st.size) > 1) Pr.resize(st.size);
  }

  function close() {
    showFinger(false);
    showTarget(false);
    board(false);
    if (!st) return;
    st.closing = now();
    Field.touchable = false;
    Field.cursor = "pointer";
    room().style.cursor = "";
    Field.hide({ ease: 1.1 });
    const s = st;
    setTimeout(() => {
      if (st === s) stop();
    }, 1200);
  }
  function stop() {
    board(false);
    showTarget(false);
    unpaint?.();
    unmove?.();
    room().removeEventListener("pointerdown", press);
    unpaint = unmove = null;
    E.layout.free("hockey");
    ripples.length = 0;
    trail.length = 0;
    st = null;
    last = 0;
  }

  E.ops.hockey = (o) => {
    window.Sfx?.prepare("hockey");
    window.Sfx?.prepare("globe");
    if (E.replaying()) {
      waiting = o;
      return;
    }
    waiting = null;
    start(o);
  };
  E.ops["hockey.close"] = () => {
    waiting = null;
    if (!E.replaying()) close();
    else stop();
  };
  E.ops["hockey.score"] = ({ you, blob } = {}) => {
    if (!E.replaying() || !waiting?.free) return;
    waiting = { ...waiting, free: { ...waiting.free, you, blob } };
  };
  E.whenLive.push(() => {
    if (!waiting) return;
    const o = waiting;
    waiting = null;
    start(o);
  });

  window.Hockey = {
    get state() {
      if (!st) return null;
      return {
        phase: st.phase,
        hits: st.hits,
        speed: st.speed,
        u: U(st.puck.x),
        v: st.puck.y,
        you: { u: U(st.you.x), v: st.you.y },
        glow: st.glow,
        far: { u: U(st.far.x), v: st.far.y },
        result: st.result,
        score: st.free ? { you: st.free.you, blob: st.free.blob } : null,
      };
    },
  };
})();
