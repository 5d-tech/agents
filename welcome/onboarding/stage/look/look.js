// The onboarding's look receding, a step at each interactive agent: 1 the blob's world (air hockey), 2 the waves dim
// (the globe), 3 the waves go and the blob has left (the beatmaker). 0 is
// the blob's world as the arrival leaves it.
//
// And the blob joining an agent: it comes apart into the globe's
// atmosphere, and gathers back out of it.
//
//   look {step}                          the look, a step at a time
//   words {y}                            where the blob's lines sit while it
//                                        darts about (the puck): a fixed top,
//                                        a fraction of the room's height, so
//                                        they keep above the rink and follow
//                                        it only across. `words {}` frees them
//   presence.dissolve {into, s}          the blob comes apart into particles
//                                        that fly out and swirl onto the
//                                        globe's rim, where they become its
//                                        glow (into: "globe", where it forms)
//   presence.gather {from, x, y, d, size, s}   the glow lifts off the globe's
//                                        rim as particles that swirl in to x,
//                                        y and are the blob again
// Neither holds what follows (add a wait). Replayed, the blob is simply gone,
// or simply there.
//
// The particles are drawn on a canvas of their own, at the device's pixel
// ratio, over the globe and under the blob, only while they fly: a few
// hundred glowing sprites (one cached image) and a cached ring for the
// glow, so a frame costs little.
//
// window.Look.state: { step, effect: "dissolve" | "gather" | null, k: 0..1
// (how far it is), particles } for tests.
(() => {
  const room = document.getElementById("room");
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const smooth = (k) => k * k * (3 - 2 * k);
  const outCubic = (k) => 1 - (1 - k) ** 3;
  const now = () => performance.now() / 1000;

  // The waves step back at the globe in world.js's shader (W.back), eased
  // and dithered: a CSS fade there would jump (the break turns the waves'
  // transitions off) and wipe the dither out. At the beatmaker they stay as
  // they are: its sunset covers them, starting from a copy of them, dim
  // as they are, and lifts the dim as it forms (beat/world.js). They come
  // back fully there after it.
  E.ops.look = ({ step = 0 } = {}) => {
    const n = Math.max(0, Math.min(3, Number(step) || 0));
    room.dataset.look = String(n);
    if (n === 3) return;
    window.W?.back(n === 2 ? 0.45 : 1, E.replaying() ? 0 : 2.6);
  };

  // words {y}: where the blob's words sit (none: beside it); words {gap}: a
  // pause after each line, in seconds, for a slower stretch (0: none)
  E.ops.words = ({ y, gap } = {}) => {
    if (Number.isFinite(gap)) E.captionGap = Math.max(0, Number(gap)) * 1000;
    if (gap !== undefined && y === undefined) return;
    const o = { ...Words.opts };
    if (Number.isFinite(y)) o.y = Number(y) * room.clientHeight;
    else delete o.y;
    Words.opts = o;
  };

  // ── The particles' layer ──
  const shot = () => document.getElementById("shot") || room;
  let fx = null; // { cv, g, w, h, dpr, kind, t0, s, parts, raf, done }

  // The globe's middle and radius on screen (px of the room): where it is,
  // or where it forms when it isn't up yet.
  function globeAt() {
    const at = window.Globe?.state?.at ?? { x: 0.5, y: 0.47, size: 0.74 };
    const w = room.clientWidth,
      h = room.clientHeight;
    return { x: at.x * w, y: at.y * h, r: (at.size * h) / 2 };
  }

  // One glowing dot, drawn once (white; tinted per frame would cost more,
  // so the sprite is redrawn only when the hue moves a few degrees).
  let sprite = null;
  function spriteFor(hue, dpr) {
    const H = Math.round(hue / 4) * 4;
    if (sprite && sprite.H === H && sprite.dpr === dpr) return sprite;
    const R = 9; // px
    const c = document.createElement("canvas");
    c.width = c.height = Math.ceil(R * 2 * dpr);
    const g = c.getContext("2d");
    g.scale(dpr, dpr);
    const gr = g.createRadialGradient(R, R, 0, R, R, R);
    gr.addColorStop(0, `hsla(${H + 20} 100% 96% / 1)`);
    gr.addColorStop(0.18, `hsla(${H} 90% 78% / 0.9)`);
    gr.addColorStop(0.45, `hsla(${H} 85% 62% / 0.25)`);
    gr.addColorStop(1, `hsla(${H} 85% 55% / 0)`);
    g.fillStyle = gr;
    g.fillRect(0, 0, R * 2, R * 2);
    sprite = { c, H, dpr, R };
    return sprite;
  }
  // The atmosphere: a soft ring just outside the rim, drawn once at a radius.
  let ringImg = null;
  function ringFor(hue, r, dpr) {
    const H = Math.round(hue / 4) * 4;
    if (
      ringImg &&
      ringImg.H === H &&
      ringImg.dpr === dpr &&
      Math.abs(ringImg.r - r) < 2
    )
      return ringImg;
    const out = r * 1.32;
    const c = document.createElement("canvas");
    c.width = c.height = Math.ceil(out * 2 * dpr);
    const g = c.getContext("2d");
    g.scale(dpr, dpr);
    const gr = g.createRadialGradient(out, out, r * 0.9, out, out, out);
    gr.addColorStop(0, `hsla(${H} 85% 70% / 0)`);
    gr.addColorStop(0.2, `hsla(${H + 10} 90% 78% / 0.55)`);
    gr.addColorStop(0.42, `hsla(${H} 85% 62% / 0.2)`);
    gr.addColorStop(1, `hsla(${H} 85% 55% / 0)`);
    g.fillStyle = gr;
    g.beginPath();
    g.arc(out, out, out, 0, Math.PI * 2);
    g.fill();
    ringImg = { c, H, dpr, r, out };
    return ringImg;
  }

  function mount(kind, s) {
    stopFx();
    const cv = document.createElement("canvas");
    cv.className = "look-fx";
    cv.setAttribute("aria-hidden", "true");
    const host = shot();
    host.insertBefore(cv, host.querySelector("canvas.presence"));
    fx = {
      cv,
      g: cv.getContext("2d"),
      w: 0,
      h: 0,
      dpr: 1,
      kind,
      t0: now(),
      s,
      parts: [],
      raf: 0,
      glow: 0,
    };
    size();
    return fx;
  }
  function size() {
    const w = room.clientWidth,
      h = room.clientHeight,
      dpr = devicePixelRatio || 1;
    if (w === fx.w && h === fx.h && dpr === fx.dpr) return;
    Object.assign(fx, { w, h, dpr });
    fx.cv.width = Math.round(w * dpr);
    fx.cv.height = Math.round(h * dpr);
  }
  function stopFx() {
    if (!fx) return;
    cancelAnimationFrame(fx.raf);
    fx.cv.remove();
    fx = null;
  }

  // A cubic Bézier, per axis.
  const bez = (a, b, c, d, k) => {
    const u = 1 - k;
    return (
      u * u * u * a + 3 * u * u * k * b + 3 * u * k * k * c + k * k * k * d
    );
  };
  const hueNow = () => Pr.hue ?? (window.Mood ? Mood.hue : 20);

  // Draws one frame of the particles and the ring glow.
  function paint(f, list, glow, C) {
    size();
    const g = f.g,
      dpr = f.dpr;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, f.cv.width, f.cv.height);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.globalCompositeOperation = "lighter";
    const H = hueNow();
    if (glow > 0.005) {
      const ring = ringFor(H, C.r, dpr);
      g.globalAlpha = Math.min(1, glow);
      g.drawImage(
        ring.c,
        C.x - ring.out,
        C.y - ring.out,
        ring.out * 2,
        ring.out * 2,
      );
    }
    const sp = spriteFor(H, dpr);
    for (const p of list) {
      if (p.a < 0.01) continue;
      const R = sp.R * p.size;
      // A short tail: where it was a moment ago, fainter and smaller.
      for (let j = p.tail.length - 1; j >= 0; j--) {
        const q = p.tail[j];
        g.globalAlpha = p.a * 0.35 * (1 - j / p.tail.length);
        const r = R * (0.8 - j * 0.12);
        g.drawImage(sp.c, q[0] - r, q[1] - r, r * 2, r * 2);
      }
      g.globalAlpha = p.a;
      g.drawImage(sp.c, p.x - R, p.y - R, R * 2, R * 2);
    }
    g.globalAlpha = 1;
    g.globalCompositeOperation = "source-over";
  }
  function trail(p) {
    p.tail.unshift([p.x, p.y]);
    if (p.tail.length > 3) p.tail.pop();
  }

  // ── Into the globe ──
  // The blob swells, and comes apart: its particles burst out of its body and
  // swirl onto the globe's rim (each to its own spot, round it), where they
  // run on round a little and fade as the ring of glow they made comes up;
  // then that glow hands over to the globe's own rim as it forms.
  E.ops["presence.dissolve"] = ({ s = 2.8 } = {}) => {
    const secs = Math.max(0.6, Number(s) || 2.8);
    Words.speak("");
    if (E.replaying()) {
      stopFx();
      return Pr.show(false, { s: 0 });
    }
    window.Sfx?.play("dissolve", { s: secs });
    const bx = Pr.sx,
      by = Pr.sy,
      br = Math.max(12, Pr.sr || 28);
    Pr.pulse = 0.3;
    Pr.show(false, { s: 0.45 });
    const f = mount("dissolve", secs);
    const N = 340;
    const C0 = globeAt();
    const k = secs / 2.8;
    for (let i = 0; i < N; i++) {
      const a = Math.random() * Math.PI * 2,
        rr = br * Math.sqrt(Math.random());
      const sx = bx + Math.cos(a) * rr,
        sy = by + Math.sin(a) * rr;
      // Out of the body, away from its middle, then round onto the rim.
      const burst = 50 + Math.random() * 120;
      const out = Math.atan2(sy - by, sx - bx) + (Math.random() - 0.5) * 0.6;
      // Its spot on the rim: near the side it burst toward, carried round
      // (all one way, so it reads as being drawn into an orbit).
      const at = out + 0.4 + Math.random() * 1.6;
      f.parts.push({
        sx,
        sy,
        bx: sx + Math.cos(out) * burst,
        by: sy + Math.sin(out) * burst,
        at,
        lift: 1.0 + Math.random() * 0.1,
        delay: ((rr / br) * 0.18 + Math.random() * 0.2) * k,
        dur: (1.0 + Math.random() * 0.8) * k,
        size: 0.55 + Math.random() * 0.6,
        spin: 0.18 + Math.random() * 0.2,
        x: sx,
        y: sy,
        a: 0,
        tail: [],
      });
    }
    let landed = 0;
    const tick = () => {
      if (fx !== f) return;
      f.raf = requestAnimationFrame(tick);
      const t = now() - f.t0;
      const C = window.Globe?.state ? globeAt() : C0;
      landed = 0;
      for (const p of f.parts) {
        const q = clamp((t - p.delay) / p.dur, 0, 1);
        const after = t - p.delay - p.dur;
        if (q < 1) {
          // On its curve: out of the blob, then sweeping in tangent to the rim.
          const e = outCubic(q),
            r = C.r * p.lift;
          const a3 = p.at,
            a2 = a3 - 0.55;
          const r2 = r * 1.12;
          p.x = bez(
            p.sx,
            p.bx,
            C.x + Math.cos(a2) * r2,
            C.x + Math.cos(a3) * r,
            e,
          );
          p.y = bez(
            p.sy,
            p.by,
            C.y + Math.sin(a2) * r2,
            C.y + Math.sin(a3) * r,
            e,
          );
          p.a = clamp(q / 0.08, 0, 1);
        } else {
          // On the rim: running round, fading into the glow.
          landed++;
          const a = p.at + p.spin * after;
          const r = C.r * p.lift;
          p.x = C.x + Math.cos(a) * r;
          p.y = C.y + Math.sin(a) * r;
          p.a = clamp(1 - after / 0.7, 0, 1);
        }
        trail(p);
      }
      // The glow: as much as has landed, then handing over to the globe's rim.
      const want =
        (landed / f.parts.length) *
        (1 - smooth(clamp((t - secs + 0.5) / 1.1, 0, 1)));
      f.glow += (want - f.glow) * 0.18;
      f.k = clamp(t / (secs + 0.6), 0, 1);
      paint(f, f.parts, f.glow, C);
      if (t > secs + 0.6) stopFx();
    };
    f.raf = requestAnimationFrame(tick);
  };

  // ── Out of the globe ──
  // As the globe dissolves, its glow lifts off its rim as particles; they
  // swirl in to where the blob will be, and it fills out of them.
  E.ops["presence.gather"] = ({
    x = 0.5,
    y = 0.46,
    d = 1,
    size = 120,
    s = 2.2,
  } = {}) => {
    const secs = Math.max(0.6, Number(s) || 2.2);
    Pr.at(x, y, size, d);
    Pr.snap();
    if (E.replaying()) {
      stopFx();
      return Pr.show(true, { s: 0 });
    }
    window.Sfx?.play("gather", { s: secs });
    Pr.show(false, { s: 0 });
    const f = mount("gather", secs);
    const C0 = globeAt();
    const k = secs / 2.2;
    const N = 340;
    const showAt = 0.62 * secs;
    for (let i = 0; i < N; i++) {
      const at = Math.random() * Math.PI * 2;
      f.parts.push({
        at,
        lift: 1.0 + Math.random() * 0.1,
        delay: Math.random() * 0.45 * k,
        dur: (0.9 + Math.random() * 0.45) * k,
        swirl: 0.8 + Math.random() * 0.8,
        jx: (Math.random() - 0.5) * 120,
        jy: (Math.random() - 0.5) * 120,
        size: 0.55 + Math.random() * 0.6,
        x: 0,
        y: 0,
        a: 0,
        tail: [],
      });
    }
    let shown = false;
    const tick = () => {
      if (fx !== f) return;
      f.raf = requestAnimationFrame(tick);
      const t = now() - f.t0;
      const C = window.Globe?.state ? globeAt() : C0;
      const tx = Pr.sx,
        ty = Pr.sy;
      let left = 0;
      for (const p of f.parts) {
        const q = clamp((t - p.delay) / p.dur, 0, 1);
        const r = C.r * p.lift;
        // Off the rim along it (the way the glow turns), then in to the blob.
        const a0 = p.at,
          a1 = a0 + p.swirl;
        const e = smooth(q);
        p.x = bez(
          C.x + Math.cos(a0) * r,
          C.x + Math.cos(a1) * r * 1.3,
          tx + p.jx,
          tx,
          e,
        );
        p.y = bez(
          C.y + Math.sin(a0) * r,
          C.y + Math.sin(a1) * r * 1.3,
          ty + p.jy,
          ty,
          e,
        );
        if (q > 0) left++;
        // In from the glow; into the blob at the end.
        p.a =
          clamp((t - p.delay + 0.15) / 0.3, 0, 1) *
          (q < 0.85 ? 1 : clamp((1 - q) / 0.15, 0, 1) + (shown ? 0 : 0.3));
        trail(p);
      }
      // The ring glow is there at first, and goes as the particles leave it.
      f.glow = Math.min(1, t / 0.25) * (1 - left / f.parts.length);
      if (!shown && t >= showAt) {
        shown = true;
        Pr.show(true, { s: 0.5 });
        Pr.flash({ hue: hueNow(), form: "bloom", s: 0.45 });
        Pr.pulse = 0.3;
      }
      f.k = clamp(t / (secs + 0.3), 0, 1);
      paint(f, f.parts, f.glow, C);
      if (t > secs + 0.3) stopFx();
    };
    f.raf = requestAnimationFrame(tick);
  };

  window.Look = {
    get state() {
      return {
        step: Number(room.dataset.look || 0),
        effect: fx ? fx.kind : null,
        k: fx ? (fx.k ?? 0) : 0,
        particles: fx ? fx.parts.length : 0,
      };
    },
  };
})();

// The audio engine's ops have no engine here (silent.js): dropped quietly.
(() => {
  for (const op of [
    "audio",
    "music",
    "music.transition",
    "sfx",
    "sfx.define",
    "sound",
    "ambience",
    "volume",
    "mute",
    "listener",
  ])
    E.ops[op] = () => {};
})();
