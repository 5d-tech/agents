// The other side of the wormhole (the beat "Arrive"): the waves, a sky
// of stars, and the blob, which comes out of the far dark and says its
// first words beside it, timed to its moves.
//
//   arrive {lines: {there, scene, freely}, skip}   waits for the view
//          to be through (Break.through), then plays. skip, or replayed:
//          straight to the end state (the blob at (0.5, 0.44), the waves up,
//          the mood calm), as air hockey expects it
//
//   Sky.stars          the stars: { x, y (fractions of the room), z (depth),
//                      tw (twinkle phase), s (size) }, seeded, so the
//                      wormhole's far side (rift.js) draws the same sky
//   Sky.show(s)        the stars come in over s seconds (0: at once)
//   Sky.hide()
//   Sky.at(star, t)    where a star is at time t (s) and how bright: the one
//                      formula both skies use
//   Arrive.state       "idle" | "playing" | "done"
//
// The stars are a canvas of their own over the waves (#stars, in #shot),
// at the device's pixel ratio, drawn only while they're shown. They follow
// the look receding (look.css): dimmer at the globe, gone at the beatmaker.
(() => {
  const shot = document.getElementById("shot");
  const room = document.getElementById("room");
  const cv = document.createElement("canvas");
  cv.id = "stars";
  cv.setAttribute("aria-hidden", "true");
  document.getElementById("world").after(cv);
  const g = cv.getContext("2d");
  let w = 0,
    h = 0,
    dpr = 1;
  function fit() {
    dpr = devicePixelRatio || 1;
    w = shot.clientWidth || innerWidth;
    h = shot.clientHeight || innerHeight;
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
  }
  fit();
  addEventListener("resize", fit);

  // Stars at depths; the near ones drift a little faster. Sparse, small, quiet.
  let seed = 20261116;
  const rnd = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const stars = Array.from({ length: 220 }, () => ({
    x: rnd(),
    y: rnd() ** 1.3 * 0.85,
    z: 0.2 + rnd() * 0.8,
    tw: rnd() * 6.28,
    s: 0.5 + rnd() * 1.1,
  }));
  /** Where a star is (x, a fraction of the width) and how bright (0..1) at t. */
  const at = (s, t) => ({
    x: (((s.x + t * 0.004 * s.z) % 1) + 1) % 1,
    a:
      s.z *
      (0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * (0.6 + s.z) + s.tw))) *
      Math.max(0, 1 - Math.max(0, s.y - 0.35) * 2.2),
  });

  let on = false,
    born = 0,
    fadeS = 2.5,
    drawn = false;
  function starsFrame(ms) {
    requestAnimationFrame(starsFrame);
    // Gone (the beatmaker's look): nothing to draw.
    const hidden = !on || room.dataset.look === "3";
    // Under a reel scene that fills the room: keep what's drawn, draw nothing.
    if (!hidden && room.classList.contains("covered")) return;
    if (hidden) {
      if (drawn) {
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.clearRect(0, 0, cv.width, cv.height);
        drawn = false;
      }
      return;
    }
    drawn = true;
    const t = ms / 1000,
      k = fadeS > 0 ? Math.min(1, (t - born) / fadeS) : 1;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    for (const s of stars) {
      const p = at(s, t);
      const a = k * p.a;
      if (a < 0.01) continue;
      const x = p.x * w,
        y = s.y * h,
        r = s.s * s.z;
      g.globalAlpha = a;
      g.fillStyle = s.z > 0.8 ? "#e9f3ff" : "#b9cde8";
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fill();
      if (s.z > 0.92) {
        g.globalAlpha = a * 0.25;
        g.fillRect(x - r * 4, y - 0.3, r * 8, 0.6);
        g.fillRect(x - 0.3, y - r * 4, 0.6, r * 8);
      }
    }
    g.globalAlpha = 1;
  }
  requestAnimationFrame(starsFrame);

  const Sky = {
    stars,
    at,
    show(s = 2.5) {
      if (on) return;
      on = true;
      fadeS = s;
      born = performance.now() / 1000;
    },
    hide() {
      on = false;
    },
    get shown() {
      return on;
    },
  };
  window.Sky = Sky;

  const Arrive = { state: "idle" };
  window.Arrive = Arrive;
  const sleep = E.sleep;

  /** The line, with **word** lit: the text without the marks, and what to light. */
  function lit(text, fallback) {
    const m = String(text).match(/\*\*(.+?)\*\*/);
    const plain = String(text).replace(/\*\*(.+?)\*\*/g, "$1");
    const word = m ? m[1] : fallback;
    if (!word) return { plain, strong: null };
    const esc = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return { plain, strong: new RegExp(`^${esc}[.,!?]?$`, "i") };
  }

  /** Where the arrival leaves everything: what air hockey starts from. */
  function land() {
    Motion.stop();
    Cam.move({ x: 0.5, y: 0.5, follow: 0, zoom: 1, roll: 0, ease: 0 });
    Mood.set({ tone: "calm", energy: 0.3, ease: 0 });
    Mood.snap();
    Sky.show(0);
    Pr.show(true, { s: 0 });
    Pr.become("blob");
    Pr.at(0.5, 0.44, 150, 1.2);
    Pr.wander = 4;
    Pr.snap();
  }

  /** The figure of eight on a phone, which is too narrow for it lying down:
   * the blob draws far back, flies it upright, small, with the whole of it in
   * view, and comes near again. One flight; returns how long it takes (s). */
  function upright() {
    const FAR = 0.4;
    const MID = 0.54;
    const BACK = 9; // points on the way back, and on the way near again
    const pts = [];
    // Where it's seen (fractions of the room) and how deep, as the presence's
    // own coordinates.
    const add = (x, y, d) =>
      pts.push([0.5 + (x - 0.5) / d, 0.5 + (y - 0.5) / d, d]);
    const smooth = (k) => k * k * (3 - 2 * k);
    for (let i = 1; i <= BACK; i++) {
      const k = smooth(i / BACK);
      add(0.5, 0.44 + (MID - 0.44) * k, 1 + (FAR - 1) * k);
    }
    const N = 44;
    for (let i = 1; i <= N; i++) {
      const a = (i / N) * Math.PI * 2;
      add(
        0.5 + Math.sin(a * 2) * 0.27,
        MID - Math.sin(a) * 0.23,
        FAR * (1 - 0.22 * Math.sin(a)),
      );
    }
    for (let i = 1; i <= BACK; i++) {
      const k = smooth(i / BACK);
      add(0.5, MID + (0.44 - MID) * k, FAR + (1.2 - FAR) * k);
    }
    const s = 6.4;
    Pr.path(pts, s, 150, { stiff: 60, damp: 14, ease: "cruise" });
    return s;
  }

  /** Sets the view as the break leaves it, for a start that has no break. */
  const pastBreak = () => {
    window.Rift?.reset?.();
    E.breakDone?.();
    window.Crack?.reset();
    window.Heap?.reset();
    room.classList.add("dim");
  };

  // Cut short by a reload, the arrival (about 18 s, after the dive) plays
  // again, unless it was a jump past it.
  E.replayAgain.arrive = (o) => (o.skip ? 0 : 25);

  E.ops.arrive = async ({ lines = {}, skip = false } = {}) => {
    const fast = skip || E.replaying();
    if (fast) {
      // The break is behind us (a later start, or the log redrawn).
      pastBreak();
      await E.room.up();
      land();
      Arrive.state = "done";
      return;
    }
    // A start at the arrival has no break to wait for.
    if (window.Break?.state === "idle") pastBreak();
    await window.Break?.through;
    Arrive.state = "playing";
    Sky.show(0);
    Mood.set({ tone: "calm", energy: 0.22, ease: 0 });
    await E.room.up();
    // Far off and small at first, coming closer as it shows.
    Pr.at(0.5, 0.42, 40, 0.35);
    Pr.become("orb");
    Pr.snap();
    await sleep(1100);
    Pr.show(true, { s: 1.6 });
    Pr.at(0.5, 0.44, 150, 1);
    await sleep(1900);
    Pr.become("blob");
    Pr.wander = 6;
    Mood.set({ energy: 0.32, ease: 2 });
    if (lines.there) await E.caption(lines.there, 200);
    // Air hockey's sounds, and the globe's, long before they're heard.
    window.Sfx?.after("arrive");
    if (lines.scene) {
      // "Welcome to a **scene**": the word lit.
      const { plain, strong } = lit(lines.scene, "scene");
      Words.strong = strong;
      try {
        await E.caption(plain, 600);
      } finally {
        Words.strong = null;
      }
    }
    // "…agents can express more freely!": and it does, flying one big figure
    // of eight over the whole view as it says so. The line stays a moment
    // after it's back, to be read at rest.
    const phone = E.layout.phone;
    const usual = Words.opts;
    // On a phone the line keeps to the top, over the flight.
    if (phone) Words.opts = { ...usual, y: room.clientHeight * 0.13 };
    const saying = lines.freely
      ? E.caption(lines.freely, 2600)
      : Promise.resolve();
    await sleep(700);
    Mood.set({ tone: "playful", energy: 0.6, ease: 1 });
    if (phone) {
      Words.opts = usual;
      await sleep(upright() * 1000 - 1000);
      Mood.set({ tone: "calm", energy: 0.3, ease: 2.5 });
      await sleep(1200);
      await saying;
      Pr.wander = 4;
      Arrive.state = "done";
      return;
    }
    Cam.move({ follow: 0.12, ease: 1 });
    Motion.tune({ area: 1, near: 1.5, far: 0.55 });
    // The figure of eight ends where it comes to rest: back in the middle, a
    // little nearer, slowing into it on its own curve (one flight, not a
    // stop and a second move).
    Motion.move("cruise", { home: [0.5, 0.44, 1.2, 150] });
    await sleep(3400);
    // As it comes round into the middle, the room calms with it.
    Cam.move({ x: 0.5, y: 0.5, follow: 0, zoom: 1, roll: 0, ease: 1.6 });
    Mood.set({ tone: "calm", energy: 0.3, ease: 2.5 });
    await sleep(1400);
    Motion.hold();
    await saying;
    Pr.wander = 4;
    Arrive.state = "done";
  };
})();
