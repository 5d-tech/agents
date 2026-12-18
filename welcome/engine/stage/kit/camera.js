// The camera over the world and the presence. They draw through it (it
// doesn't scale the page), so lines stay sharp at any zoom, and with depth:
// things near the camera move and grow more than things far away, so a pan
// or a push-in has parallax. Moves ease on a smoothstep and never jump, like
// the mood (mood.js).
//
//   Cam.move({ x, y, zoom, roll, follow, ease })   aim the camera; ease in seconds
//            x, y: where it looks, fractions of the room (0.5, 0.5 is the middle)
//            zoom: 1 is as the room is; roll: degrees
//            follow: 0..1, how much it chases the presence instead of x, y
//            Only the fields given change.
//   Cam.shake(amount, s)    a short shake: amount 0..1, over s seconds
//   Cam.reset()             back to the plain view at once
//   Cam.view(depth)         the view at a depth (1: the presence's plane,
//                           0: infinitely far): { cx, cy, lx, ly, zoom, roll }
//   Cam.apply(g, depth, dpr)   set a 2D context's transform to that view
//   Cam.project(x, y, depth)   a point of the room (px) → the screen (px), and its scale
//   Cam.bounds(depth)       the part of the room on screen at a depth
//
// Readers: the world (world.js) and the presence (presence.js). Writers:
// scene ops (`camera`, `camera.shake`, scene.js); room.js resets it.
(() => {
  const now = () => performance.now();
  // Eased numbers, as in mood.js.
  const track = (v) => ({ from: v, to: v, t0: 0, dur: 0 });
  const at = (tr, t) => {
    const span = tr.dur * 1000;
    if (span <= 0 || t >= tr.t0 + span) return tr.to;
    const k = Math.max(0, (t - tr.t0) / span);
    return tr.from + (tr.to - tr.from) * k * k * (3 - 2 * k);
  };
  const aim = (tr, to, dur, t) => {
    tr.from = at(tr, t);
    tr.to = to;
    tr.t0 = t;
    tr.dur = dur;
  };

  const T = {
    x: track(0.5),
    y: track(0.5),
    zoom: track(1),
    roll: track(0),
    follow: track(0),
  };
  // Where the presence is, smoothed, for following; the shake now; and the
  // view this frame, worked out once per frame (tick).
  const chase = { x: 0, y: 0, on: false };
  let shakes = [];
  let bank = 0;
  const v = { lx: 0, ly: 0, zoom: 1, roll: 0, sx: 0, sy: 0 };

  const room = () => document.getElementById("room");
  // The room's size, read from the page only when it changes: it's asked
  // for many times a frame, and reading it after a style change would make
  // the browser lay the page out again then and there.
  // One observer, made once: making one each time the size was forgotten
  // (its first report forgets it again) measured the room every frame, a
  // forced layout each time, and piled up observers.
  let known = null;
  let watched = null;
  const size = () => {
    if (known) return known;
    const r = room();
    const s = {
      w: r?.clientWidth || innerWidth,
      h: r?.clientHeight || innerHeight,
    };
    if (r && "ResizeObserver" in window) {
      known = s;
      if (watched !== r) {
        watched = r;
        new ResizeObserver(() => {
          known = {
            w: r.clientWidth || innerWidth,
            h: r.clientHeight || innerHeight,
          };
        }).observe(r);
      }
    }
    return s;
  };

  let last = now();
  // Once a frame, before the world and the presence draw (this file loads first).
  function tick(t) {
    requestAnimationFrame(tick);
    const dt = Math.min(0.05, (t - last) / 1000);
    last = t;
    const { w, h } = size();
    const f = at(T.follow, t);
    const P = window.Pr;
    if (P && f > 0.001) {
      // It chases the presence with a little lag, so it feels like a camera.
      if (!chase.on) Object.assign(chase, { x: P.cx, y: P.cy, on: true });
      const k = 1 - 0.004 ** dt;
      chase.x += (P.cx - chase.x) * k;
      chase.y += (P.cy - chase.y) * k;
      // And banks into fast sideways moves.
      const want = Math.max(-9, Math.min(9, -P.vel.x * 0.006)) * f;
      bank += (want - bank) * (1 - 0.02 ** dt);
    } else {
      chase.on = false;
      bank *= 0.02 ** dt;
    }
    const lx = at(T.x, t) * w,
      ly = at(T.y, t) * h;
    v.lx = chase.on ? lx + (chase.x - lx) * f : lx;
    v.ly = chase.on ? ly + (chase.y - ly) * f : ly;
    v.zoom = Math.max(0.2, at(T.zoom, t));
    v.roll = ((at(T.roll, t) + bank) * Math.PI) / 180;
    // Shakes: a few fast wobbles, fading.
    v.sx = v.sy = 0;
    shakes = shakes.filter((s) => t < s.t0 + s.dur);
    for (const s of shakes) {
      const k = (t - s.t0) / s.dur,
        a = s.amount * 18 * (1 - k) ** 2,
        u = (t - s.t0) / 1000;
      v.sx += Math.sin(u * 53 + s.seed) * a;
      v.sy += Math.sin(u * 61 + s.seed * 2) * a * 0.8;
    }
  }
  requestAnimationFrame(tick);

  const Cam = {
    move({ x, y, zoom, roll, follow, ease = 1.5 } = {}) {
      const t = now(),
        dur = Math.max(0, Number(ease) || 0);
      for (const [k, val] of Object.entries({ x, y, zoom, roll, follow }))
        if (Number.isFinite(val)) aim(T[k], val, dur, t);
    },
    shake(amount = 0.5, s = 0.5) {
      const a = Math.max(0, Math.min(1, Number(amount) || 0));
      if (a > 0)
        shakes.push({
          t0: now(),
          dur: Math.max(0.05, s) * 1000,
          amount: a,
          seed: Math.random() * 9,
        });
    },
    reset() {
      Cam.move({ x: 0.5, y: 0.5, zoom: 1, roll: 0, follow: 0, ease: 0 });
      shakes = [];
      bank = 0;
      chase.on = false;
    },
    view(depth = 1) {
      const { w, h } = size();
      const cx = w / 2,
        cy = h / 2;
      return {
        cx: cx + v.sx * depth,
        cy: cy + v.sy * depth,
        lx: cx + (v.lx - cx) * depth,
        ly: cy + (v.ly - cy) * depth,
        zoom: 1 + (v.zoom - 1) * depth,
        roll: v.roll,
      };
    },
    apply(g, depth, dpr) {
      const c = Cam.view(depth);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.translate(c.cx, c.cy);
      g.rotate(c.roll);
      g.scale(c.zoom, c.zoom);
      g.translate(-c.lx, -c.ly);
      return c;
    },
    project(x, y, depth = 1) {
      const c = Cam.view(depth);
      const dx = (x - c.lx) * c.zoom,
        dy = (y - c.ly) * c.zoom;
      const cs = Math.cos(c.roll),
        sn = Math.sin(c.roll);
      return {
        x: c.cx + dx * cs - dy * sn,
        y: c.cy + dx * sn + dy * cs,
        scale: c.zoom,
      };
    },
    bounds(depth = 1) {
      const c = Cam.view(depth);
      const { w, h } = size();
      const cs = Math.cos(-c.roll),
        sn = Math.sin(-c.roll);
      const xs = [],
        ys = [];
      for (const [sx, sy] of [
        [0, 0],
        [w, 0],
        [0, h],
        [w, h],
      ]) {
        const dx = sx - c.cx,
          dy = sy - c.cy;
        xs.push(c.lx + (dx * cs - dy * sn) / c.zoom);
        ys.push(c.ly + (dx * sn + dy * cs) / c.zoom);
      }
      return {
        x0: Math.min(...xs),
        x1: Math.max(...xs),
        y0: Math.min(...ys),
        y1: Math.max(...ys),
      };
    },
    /** Whether the camera is anywhere but the plain view. */
    get moved() {
      return (
        Math.abs(v.zoom - 1) > 1e-3 ||
        Math.abs(v.roll) > 1e-4 ||
        v.sx ||
        v.sy ||
        Math.abs(v.lx - size().w / 2) > 0.5 ||
        Math.abs(v.ly - size().h / 2) > 0.5
      );
    },
  };
  window.Cam = Cam;
})();
