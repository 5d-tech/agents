// The beatmaker's robot: the agent itself, the little speaker whose face is
// in the beatmaker's bubble (beat.js). When Amplify is pressed, it's the
// robot that does it: it flies out of its bubble and round the console, a
// trail of light behind it, then dives and lands on a pad exactly as the
// amplified beat does, and a ring of colour spreads from where it landed.
//
//   BeatBot.mount(root, face)   the beatmaker's page, and its drawing (SVG)
//   BeatBot.fly({ from: {x, y}, box, target, at, big })
//                      out of `from` (or on from where it is, if it's still
//                      up from the last flight), round `box` (the console's rect), to
//                      land on target() (where its feet go, asked each
//                      frame) at `at` (performance.now()). It circles till
//                      then. big: the max-out, higher, with a held breath
//   BeatBot.later(at)  it lands later instead: it keeps circling
//   BeatBot.stay(spot) after a big landing: it hops to spot() and dances
//   BeatBot.kick()     the beat's kick: it bounces, if it's standing
//   BeatBot.away(dy)   the console is leaving: it lifts off with it, by dy px
//   BeatBot.unmount()
//   BeatBot.state      { mode, x, y } for tests
// All in the window's px. The robot is one element moved by its transform;
// the trail and the ring are a canvas of their own, there only while it's up.
// With reduced motion there's no flight: it appears on the pad.
(() => {
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const COLORS = ["#ff7fd0", "#ffd65c", "#c8ff5a", "#5fe6ff", "#c3a8ff"];
  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  const smooth = (k) => k * k * (3 - 2 * k);
  const mix = (a, b, k) => a + (b - a) * k;

  const OUT = 550; // ms out of the bubble, into the circle
  const DIVE = 750; // ms from the circle to the pad, the drop included
  const DROP = 170; // ms of it, straight down
  const STAND = 1300; // ms on the pad after landing
  const LEAVE = 450; // ms to go
  const TURN = 3.5; // the circle, radians a second

  let root = null,
    el = null,
    cv = null,
    g = null,
    raf = 0;
  let f = null; // the flight
  let dots = [],
    rings = [];
  let bounce = 0,
    lifted = 0,
    leaving = false,
    last = 0,
    dpr = 1;

  const height = () => (innerWidth < 700 ? 84 : 124);

  function size() {
    if (!cv) return;
    dpr = Math.min(1.5, devicePixelRatio || 1);
    cv.width = Math.round(innerWidth * dpr);
    cv.height = Math.round(innerHeight * dpr);
  }

  // Where it is in the circle at `now`: nearer (bigger) along the bottom.
  function circle(now) {
    const b = f.box;
    const a = f.a0 + ((now - f.t0) / 1000) * TURN;
    const rx = Math.min(innerWidth * 0.42, b.width / 2 + 30),
      ry = Math.min(innerHeight * 0.26, b.height / 2 + 40);
    const cy = Math.max(b.top + b.height / 2, ry + height() * 0.6);
    return {
      x: b.left + b.width / 2 + Math.cos(a) * rx,
      y: cy + Math.sin(a) * ry,
      s: 0.9 + 0.22 * Math.sin(a),
    };
  }
  // Standing with its feet at p.
  const on = (p) => ({ x: p.x, y: p.y - height() / 2 + 6, s: 1 });

  function where(now) {
    if (f.mode === "fly") {
      if (calm.matches) return on(f.target());
      let p = circle(now);
      const o = smooth(clamp01((now - f.t0) / OUT));
      p = {
        x: mix(f.from.x, p.x, o),
        y: mix(f.from.y, p.y, o),
        s: mix(f.fromS, p.s, o),
      };
      const left = f.at - now;
      if (left < DIVE) {
        const to = on(f.target());
        const top = {
          x: to.x,
          y: Math.max(height() * 0.55, to.y - (f.big ? 340 : 180)),
          s: f.big ? 1.25 : 1.1,
        };
        // up over the pad (the max-out's a little sooner, and held there)
        const k = smooth(
          clamp01((DIVE - left) / (DIVE - DROP - (f.big ? 170 : 0))),
        );
        p = {
          x: mix(p.x, top.x, k),
          y: mix(p.y, top.y, k),
          s: mix(p.s, top.s, k),
        };
        if (left < DROP) {
          const d = clamp01(1 - left / DROP) ** 2.2;
          p = { x: top.x, y: mix(top.y, to.y, d), s: mix(top.s, 1, d) };
        }
      }
      return p;
    }
    if (f.mode === "hop") {
      const k = clamp01((now - f.since) / 520);
      const a = on(f.target()),
        b = on(f.spot());
      if (k >= 1) f.mode = "dance";
      return {
        x: mix(a.x, b.x, smooth(k)),
        y: mix(a.y, b.y, smooth(k)) - Math.sin(k * Math.PI) * 90,
        s: 1,
      };
    }
    if (f.mode === "dance") return on(f.spot());
    const p = on(f.target()); // stand, leave
    if (f.mode === "leave") {
      const k = clamp01((now - f.since) / LEAVE);
      p.y -= 150 * k * k;
      p.s = 1 - 0.75 * k;
    }
    return p;
  }

  function spark(x, y, n, speed) {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.4,
        v = speed * (0.6 + Math.random() * 0.7);
      dots.push({
        x,
        y,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v,
        r: 4 + Math.random() * 5,
        c: COLORS[i % COLORS.length],
        t0: last,
        life: 620,
      });
    }
  }
  function land(now) {
    f.mode = "stand";
    f.since = f.landed = now;
    const p = f.target();
    if (calm.matches) return;
    const far = Math.hypot(innerWidth, innerHeight) * (f.big ? 1 : 0.75);
    for (let i = 0; i < (f.big ? 4 : 3); i++)
      rings.push({
        x: p.x,
        y: p.y,
        far,
        c: COLORS[(i * 2) % COLORS.length],
        t0: now + i * 70,
        life: 850,
        w: f.big ? 16 : 11,
      });
    spark(p.x, p.y, f.big ? 34 : 20, f.big ? 620 : 420);
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
    last = now;
    bounce *= Math.exp(-dt * 7);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, innerWidth, innerHeight);
    if (f) step(now);
    draw(now, dt);
    if (!f && !dots.length && !rings.length) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
  }
  function step(now) {
    if (f.mode === "fly" && !leaving && now >= f.at) land(now);
    if (
      f.mode === "stand" &&
      !leaving &&
      now - f.since > (f.spot ? 800 : STAND)
    ) {
      f.mode = f.spot ? "hop" : "leave";
      f.since = now;
    }
    if (f.mode === "leave" && now - f.since >= LEAVE) {
      if (!calm.matches) spark(f.x, f.y, 14, 220);
      f = null;
      el.classList.remove("on");
      return;
    }
    // Leaving with the console, it stays where it stood, and only lifts.
    const p = leaving && f.x != null ? { x: f.x, y: f.y, s: 1 } : where(now);
    // It leans into where it's going; landing, it squashes and springs back.
    const vx = f.x == null ? 0 : p.x - f.x;
    f.lean = mix(f.lean, Math.max(-24, Math.min(24, vx * 1.6)), 0.2);
    f.x = p.x;
    f.y = p.y;
    f.s = p.s;
    let squash = 0;
    if (f.landed) {
      const t = (now - f.landed) / 1000;
      squash = (f.big ? 0.42 : 0.32) * Math.exp(-t * 6) * Math.cos(t * 22);
    }
    squash += bounce * 0.13;
    const sx = p.s * (1 + squash * 0.6),
      sy = p.s * (1 - squash);
    const h = height(),
      y = p.y + (h / 2) * (p.s - sy) - lifted;
    el.style.opacity = f.mode === "leave" && p.s < 0.4 ? "0" : "1";
    el.style.transform = `translate3d(${(p.x - el.offsetWidth / 2).toFixed(1)}px, ${(y - h / 2).toFixed(1)}px, 0) rotate(${f.lean.toFixed(1)}deg) scale(${sx.toFixed(3)}, ${sy.toFixed(3)})`;
    if (f.mode === "fly" && !calm.matches)
      dots.push({
        x: p.x,
        y: p.y + h * 0.2 * p.s,
        vx: 0,
        vy: 12,
        r: 13 * p.s,
        c: COLORS[f.n++ % COLORS.length],
        t0: now,
        life: 560,
      });
  }
  function draw(now, dt) {
    g.globalCompositeOperation = "source-over";
    dots = dots.filter((d) => now - d.t0 < d.life);
    for (const d of dots) {
      const k = (now - d.t0) / d.life;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.vx *= Math.exp(-dt * 3);
      d.vy *= Math.exp(-dt * 3);
      g.fillStyle = d.c;
      for (const [r, a] of [
        [2.1, 0.16],
        [1, 0.75],
      ]) {
        g.globalAlpha = a * (1 - k) ** 1.4;
        g.beginPath();
        g.arc(d.x, d.y - lifted, d.r * r * (1 - 0.6 * k), 0, Math.PI * 2);
        g.fill();
      }
    }
    rings = rings.filter((r) => now - r.t0 < r.life);
    for (const r of rings) {
      const k = (now - r.t0) / r.life;
      if (k <= 0) continue;
      g.strokeStyle = r.c;
      for (const [w, a] of [
        [3.2, 0.16],
        [1, 0.8],
      ]) {
        g.globalAlpha = a * (1 - k) ** 1.5;
        g.lineWidth = r.w * w * (1 - 0.6 * k);
        g.beginPath();
        g.arc(r.x, r.y, r.far * (1 - (1 - k) ** 1.8), 0, Math.PI * 2);
        g.stroke();
      }
    }
    g.globalAlpha = 1;
  }

  window.BeatBot = {
    mount(page, face) {
      root = page;
      cv = document.createElement("canvas");
      cv.className = "bot-light";
      cv.setAttribute("aria-hidden", "true");
      g = cv.getContext("2d");
      el = document.createElement("div");
      el.className = "bot";
      el.setAttribute("aria-hidden", "true");
      el.innerHTML = face;
      root.append(cv, el);
      size();
      addEventListener("resize", size);
      lifted = bounce = 0;
      leaving = false;
      f = null;
      dots = [];
      rings = [];
    },
    fly({ from, box, target, at, big = false }) {
      if (!root) return;
      const now = performance.now();
      // Still on screen from the last one (standing, hopping or leaving): it
      // flies on from where it is, at its size, rather than jumping back to
      // its bubble.
      const here = f && f.x != null ? { x: f.x, y: f.y, s: f.s ?? 1 } : null;
      f = {
        mode: "fly",
        from: here ? { x: here.x, y: here.y } : from,
        fromS: here ? here.s : 0.5,
        box,
        target,
        at,
        big,
        t0: now,
        since: now,
        landed: 0,
        a0: Math.PI * 0.9,
        lean: 0,
        x: null,
        y: null,
        n: 0,
        spot: null,
      };
      el.classList.add("on");
      last = now;
      if (!raf) raf = requestAnimationFrame(frame);
    },
    later(at) {
      if (f?.mode === "fly") f.at = at;
    },
    stay(spot) {
      if (f) f.spot = spot;
    },
    kick() {
      if (f && f.mode !== "fly") bounce = 1;
    },
    away(dy) {
      leaving = true;
      lifted = dy;
    },
    unmount() {
      cancelAnimationFrame(raf);
      raf = 0;
      removeEventListener("resize", size);
      cv?.remove();
      el?.remove();
      root = el = cv = g = f = null;
    },
    /** From the circle to the pad, in ms: how long before landing it must know. */
    DIVE,
    get state() {
      return f ? { mode: f.mode, x: f.x, y: f.y } : null;
    },
  };
})();
