// A playfield: a flat thing in the world, like a board or a court, that
// can be touched. It's a plane at a depth, leaning back by a tilt (its far
// edge smaller), drawn through the camera with the same perspective as the
// presence, so the camera's moves have parallax on it, and the presence lines
// up with any point of it, at any depth. Whoever uses it paints on it, each
// frame, with its tools, and hears where it's touched.
//
//   Field.show({x, y, size, aspect, d, tilt, ease})   bring it in (or move it):
//                     its centre and depth, as the presence's (fractions of
//                     the room; d 1 is its usual plane), its height (a
//                     fraction of the room's height, at depth 1), its width
//                     against its height, how far it leans back (degrees),
//                     over `ease` seconds
//   Field.hide({ease})                  fade it out (its painters stay)
//   Field.paint(fn)                     draw on it each frame: fn(tools, t);
//                                       returns a function that removes it
//   Field.on(kind, fn)                  "tap" or "hover" ({u, v} or null), or
//                                       "move": every pointer move or press
//                                       anywhere in the room, as {u, v, inside}
//                                       (u and v may be off the plane: for
//                                       steering, like a paddle); returns a
//                                       function that removes it
//   Field.touchable = true              whether it takes touches (and shows a
//                                       pointer)
//   Field.cursor = "pointer"            the cursor over it while touchable
//                                       ("none" when something drawn is the
//                                       cursor, like a mallet)
//   Field.at(u, v, z)                   a point of it (u across, v down, 0..1;
//                                       z: raised off it, in units of its
//                                       height, toward the camera) as [x, y, d],
//                                       the presence's own coordinates, for
//                                       Pr.at, Pr.path and Pr.drive
//   Field.screen(u, v, z)               { x, y, scale }: where it's drawn, px
//   Field.pick(x, y)                    { u, v, inside }: a point on screen
//                                       (px in the room) back on the plane
//   Field.shown, Field.k                whether it's in, and how far (0..1)
//
// tools (in painters): line(u0, v0, u1, v1, o), ring(u, v, r, o),
// cross(u, v, r, o), fill(u0, v0, u1, v1, o). `o`: k (how much of it is
// drawn, 0..1), width (px at the usual plane), alpha, hue (else the mood's),
// glow (0..1), z (raised off the plane); for fill, light (its lightness,
// 0..100; low for a shadow) and sat. Sizes are in units of the field's
// height. Lines glow like the waves, take the mood's colour, and fade with
// the field. Solid things, with real height, lit from above:
//   box(u0, v0, u1, v1, o)    a block on the plane, from o.z0 to o.z1 (its
//                             faces that face the camera, then its top; o.top
//                             and o.side are their lightness, o.edge a glowing
//                             rim on the top, 0..1)
//   disc(u, v, r, o)          a cylinder standing on the plane (or from o.z0),
//                             o.height tall (0: a flat spot, for a shadow or a
//                             glow); o.top
//                             and o.side as for box, o.edge its rim
//   streak(points, o)         a shooting star's tail through points on screen
//                             ({x, y, r}, newest first), tapering and fading
//   g                         the canvas itself (px of the room), for anything else
(() => {
  const room = () => document.getElementById("room");
  const cv = document.createElement("canvas");
  cv.id = "field";
  cv.className = "field";
  cv.setAttribute("aria-hidden", "true");
  // Over the world, under the presence (and everything else in the shot).
  const world = document.getElementById("world");
  (world?.parentNode || room()).insertBefore(cv, world?.nextSibling ?? null);
  const g = cv.getContext("2d");

  // The plane, eased between where it was and where it's going.
  const plane = { x: 0.5, y: 0.45, size: 0.5, aspect: 1, d: 1, tilt: 24 };
  let from = { ...plane },
    to = { ...plane },
    t0 = 0,
    dur = 0;
  let kNow = 0,
    kFrom = 0,
    kTo = 0,
    kT0 = 0,
    kDur = 0;
  const smooth = (e) => e * e * (3 - 2 * e);
  const ease = (a, b, e) => a + (b - a) * smooth(Math.max(0, Math.min(1, e)));

  let w = 0,
    h = 0,
    dpr = 1;
  function fit() {
    const r = room();
    w = r.clientWidth || innerWidth;
    h = r.clientHeight || innerHeight;
    dpr = Math.min(2, devicePixelRatio || 1);
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
  }
  fit();
  if ("ResizeObserver" in window) new ResizeObserver(fit).observe(room());
  else addEventListener("resize", fit);

  // ── Where things are ──
  // A point of the plane in the presence's own coordinates (px in the room)
  // and its depth, and where that's drawn before the camera: the same
  // perspective as the presence's, about the middle of the room. Leaning
  // back, the far edge (v = 0) is deeper, so it's drawn smaller and drawn in.
  // The depth goes as one over the distance, a true perspective, so the
  // plane's straight lines stay straight on screen at any tilt.
  // Raised off the plane by z (its height's units), a point moves along the
  // plane's normal: up the screen, and nearer the camera.
  function world3(u, v, z = 0) {
    const H = plane.size * h,
      W = H * plane.aspect,
      a = (plane.tilt * Math.PI) / 180;
    const lv = (v - 0.5) * H,
      lz = z * H;
    const d =
      plane.d /
      Math.max(0.35, 1 - (lv * Math.sin(a) + lz * Math.cos(a)) / (h * 0.6));
    const px = plane.x * w + (u - 0.5) * W,
      py = plane.y * h + lv * Math.cos(a) - lz * Math.sin(a);
    return [px, py, d, w / 2 + (px - w / 2) * d, h / 2 + (py - h / 2) * d];
  }
  const Field = {
    shown: false,
    touchable: false,
    cursor: "pointer",
    get k() {
      return kNow;
    },
    at(u, v, z = 0) {
      const [x, y, d] = world3(u, v, z);
      return [x / w, y / h, d];
    },
    screen(u, v, z = 0) {
      const [, , d, sx, sy] = world3(u, v, z);
      const p = window.Cam
        ? Cam.project(sx, sy, d)
        : { x: sx, y: sy, scale: 1 };
      return { x: p.x, y: p.y, scale: p.scale * d };
    },
    // Back from the screen: a few steps of Newton's method on screen(u, v),
    // which is smooth and nearly flat, so it settles in three or four.
    pick(x, y) {
      let u = 0.5,
        v = 0.5;
      for (let i = 0; i < 8; i++) {
        const p = Field.screen(u, v),
          pu = Field.screen(u + 1e-3, v),
          pv = Field.screen(u, v + 1e-3);
        const a = (pu.x - p.x) / 1e-3,
          b = (pv.x - p.x) / 1e-3,
          c = (pu.y - p.y) / 1e-3,
          e = (pv.y - p.y) / 1e-3;
        const det = a * e - b * c;
        if (Math.abs(det) < 1e-9) break;
        const ex = x - p.x,
          ey = y - p.y;
        u += (e * ex - b * ey) / det;
        v += (-c * ex + a * ey) / det;
        if (Math.abs(ex) + Math.abs(ey) < 0.05) break;
      }
      return { u, v, inside: u >= 0 && u <= 1 && v >= 0 && v <= 1 };
    },
    show(o = {}) {
      const t = performance.now();
      from = { ...plane };
      to = { ...plane };
      for (const k of Object.keys(plane))
        if (Number.isFinite(o[k])) to[k] = o[k];
      t0 = t;
      dur = Math.max(0, Number(o.ease) || 0) * 1000;
      // Coming in, it comes in where it's asked: only its fade eases.
      if (!Field.shown || dur === 0) {
        Object.assign(plane, to);
        from = { ...to };
        dur = 0;
      }
      fade(1, Number.isFinite(o.ease) ? o.ease : 0.8);
      Field.shown = true;
    },
    hide({ ease = 0.6 } = {}) {
      Field.shown = false;
      Field.touchable = false;
      fade(0, ease);
    },
    paint(fn) {
      painters.add(fn);
      return () => painters.delete(fn);
    },
    on(kind, fn) {
      let set = listeners[kind];
      if (!set) {
        set = new Set();
        listeners[kind] = set;
      }
      set.add(fn);
      return () => set.delete(fn);
    },
  };
  function fade(k, s) {
    kFrom = kNow;
    kTo = k;
    kT0 = performance.now();
    kDur = Math.max(0, Number(s) || 0) * 1000;
    if (kDur === 0) kNow = k;
  }
  const painters = new Set();
  const listeners = {};
  const emit = (kind, at) => {
    for (const fn of listeners[kind] || []) {
      try {
        fn(at);
      } catch (e) {
        console.error(e);
      }
    }
  };

  // ── Touches: on the room, so the field's canvas never stands in the way of
  // what's over it (choices, panels); a touch counts when it lands on the
  // plane and not on something that takes its own clicks. ──
  const own = (el) =>
    el?.closest?.("button, a, input, label, .panel, .stage-choices, .shelf");
  let hovered = null;
  function where(e) {
    const r = room().getBoundingClientRect();
    const at = Field.pick(e.clientX - r.left, e.clientY - r.top);
    return at.inside ? { u: at.u, v: at.v } : null;
  }
  const moved = (e) => {
    if (!listeners.move?.size || own(e.target)) return;
    const r = room().getBoundingClientRect();
    emit("move", Field.pick(e.clientX - r.left, e.clientY - r.top));
  };
  room().addEventListener("pointermove", (e) => {
    if (!Field.touchable || !Field.shown) return;
    moved(e);
    const at = own(e.target) ? null : where(e);
    room().style.cursor = at ? Field.cursor : "";
    if (at || hovered) emit("hover", at);
    hovered = at;
  });
  room().addEventListener("pointerdown", (e) => {
    if (!Field.touchable || !Field.shown || own(e.target)) return;
    moved(e);
    const at = where(e);
    if (at) emit("tap", at);
  });

  // ── The tools ──
  let frameHue = 20,
    frameE = 0.3;
  const style = (o) => {
    const hue = Number.isFinite(o.hue) ? o.hue : frameHue;
    return {
      hue,
      alpha: (o.alpha ?? 1) * kNow,
      width: o.width ?? 2,
      glow: o.glow ?? 0.6,
    };
  };
  // Strokes a run of plane points, as a glowing wire: a wide faint stroke
  // under a thin bright one, both scaled by depth and the camera.
  function wire(pts, o) {
    if (pts.length < 2) return;
    const z = o.z ?? 0;
    wireScreen(
      pts.map(([u, v]) => Field.screen(u, v, z)),
      o,
    );
  }
  // A filled polygon of screen points, in the mood's colour at a lightness
  // (with o.sat, o.hue and o.alpha). `seam`: stroked in its own colour too,
  // so neighbouring faces of a curved side don't show hairlines between them.
  function poly(pts, o, light, seam = false) {
    const s = style(o);
    if (s.alpha <= 0.002 || pts.length < 3) return;
    g.globalAlpha = s.alpha;
    g.fillStyle = `hsl(${s.hue} ${o.sat ?? (light < 30 ? 40 : 70)}% ${light}%)`;
    g.beginPath();
    g.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) g.lineTo(pts[i].x, pts[i].y);
    g.closePath();
    g.fill();
    if (seam) {
      g.strokeStyle = g.fillStyle;
      g.lineWidth = 1;
      g.stroke();
    }
  }
  // Twice the signed area of a screen polygon: its winding.
  const wound = (p) => {
    let a = 0;
    for (let i = 0; i < p.length; i++) {
      const q = p[(i + 1) % p.length];
      a += p[i].x * q.y - q.x * p[i].y;
    }
    return a;
  };
  // A glowing wire through screen points (as `wire`, already projected).
  function wireScreen(sp, o) {
    const s = style(o);
    if (s.alpha <= 0.002 || sp.length < 2) return;
    const scale = sp.reduce((a, p) => a + p.scale, 0) / sp.length;
    const trace = () => {
      g.beginPath();
      g.moveTo(sp[0].x, sp[0].y);
      for (let i = 1; i < sp.length; i++) g.lineTo(sp[i].x, sp[i].y);
    };
    g.lineCap = g.lineJoin = "round";
    if (s.glow > 0) {
      g.globalAlpha = s.alpha * 0.22 * s.glow;
      g.strokeStyle = `hsl(${s.hue} 80% 62%)`;
      g.lineWidth = s.width * scale * 4.5;
      trace();
      g.stroke();
    }
    g.globalAlpha = s.alpha;
    g.strokeStyle = `hsl(${s.hue} 75% ${72 + frameE * 10}%)`;
    g.lineWidth = s.width * scale;
    trace();
    g.stroke();
  }
  // The first k of a polyline, by length on the plane.
  function upTo(pts, k) {
    if (k >= 1) return pts;
    if (k <= 0) return [];
    const len = [0];
    for (let i = 1; i < pts.length; i++)
      len.push(
        len[i - 1] +
          Math.hypot(
            (pts[i][0] - pts[i - 1][0]) * plane.aspect,
            pts[i][1] - pts[i - 1][1],
          ),
      );
    const want = len.at(-1) * k;
    const out = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      if (len[i] <= want) out.push(pts[i]);
      else {
        const f = (want - len[i - 1]) / (len[i] - len[i - 1] || 1);
        out.push([
          pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * f,
          pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * f,
        ]);
        break;
      }
    }
    return out;
  }
  // A straight line on the plane, as points (perspective and the camera
  // bend it a touch, so it's drawn in pieces).
  const segment = (u0, v0, u1, v1, n = 16) =>
    Array.from({ length: n + 1 }, (_, i) => [
      u0 + ((u1 - u0) * i) / n,
      v0 + ((v1 - v0) * i) / n,
    ]);
  const tools = {
    line(u0, v0, u1, v1, o = {}) {
      wire(upTo(segment(u0, v0, u1, v1), o.k ?? 1), o);
    },
    // A ring of radius r (in units of the field's height), drawn from its top
    // round, `k` of the way.
    ring(u, v, r, o = {}) {
      const n = 48,
        pts = [];
      for (let i = 0; i <= n; i++) {
        const a = -Math.PI / 2 + (i / n) * Math.PI * 2 * (o.turn ?? 1);
        pts.push([u + (Math.cos(a) * r) / plane.aspect, v + Math.sin(a) * r]);
      }
      wire(upTo(pts, o.k ?? 1), o);
    },
    // A cross: its two strokes in turn over k.
    cross(u, v, r, o = {}) {
      const k = o.k ?? 1,
        rx = r / plane.aspect;
      tools.line(u - rx, v - r, u + rx, v + r, { ...o, k: Math.min(1, k * 2) });
      if (k > 0.5)
        tools.line(u + rx, v - r, u - rx, v + r, { ...o, k: (k - 0.5) * 2 });
    },
    // A soft patch of the plane.
    fill(u0, v0, u1, v1, o = {}) {
      const z = o.z ?? 0;
      poly(
        [
          Field.screen(u0, v0, z),
          Field.screen(u1, v0, z),
          Field.screen(u1, v1, z),
          Field.screen(u0, v1, z),
        ],
        o,
        o.light ?? 65,
      );
    },
    box(u0, v0, u1, v1, o = {}) {
      const z0 = o.z0 ?? 0,
        z1 = o.z1 ?? 0.03;
      const P = (u, v, z) => Field.screen(u, v, z);
      const corners = [
        [u0, v0],
        [u1, v0],
        [u1, v1],
        [u0, v1],
      ];
      // The sides, each only if it faces the camera (wound the right way on screen).
      for (let i = 0; i < 4; i++) {
        const [ua, va] = corners[i],
          [ub, vb] = corners[(i + 1) % 4];
        const face = [
          P(ua, va, z0),
          P(ub, vb, z0),
          P(ub, vb, z1),
          P(ua, va, z1),
        ];
        if (wound(face) < 0) poly(face, o, o.side ?? 22);
      }
      const top = corners.map(([u, v]) => P(u, v, z1));
      poly(top, o, o.top ?? 40);
      if (o.edge)
        wireScreen([...top, top[0]], { ...o, alpha: (o.alpha ?? 1) * o.edge });
    },
    disc(u, v, r, o = {}) {
      const n = 28,
        hgt = o.height ?? 0,
        rx = r / plane.aspect;
      const ring = (z) =>
        Array.from({ length: n }, (_, i) => {
          const a = (i / n) * Math.PI * 2;
          return Field.screen(u + Math.cos(a) * rx, v + Math.sin(a) * r, z);
        });
      const z0 = o.z0 ?? 0;
      const base = ring(z0);
      if (hgt > 0) {
        const top = ring(z0 + hgt);
        for (let i = 0; i < n; i++) {
          const j = (i + 1) % n;
          const face = [base[i], base[j], top[j], top[i]];
          if (wound(face) < 0) poly(face, o, o.side ?? 22, true);
        }
        poly(top, o, o.top ?? 45);
        if (o.edge)
          wireScreen([...top, top[0]], {
            ...o,
            alpha: (o.alpha ?? 1) * o.edge,
          });
      } else {
        poly(base, o, o.top ?? 45);
        if (o.edge)
          wireScreen([...base, base[0]], {
            ...o,
            alpha: (o.alpha ?? 1) * o.edge,
          });
      }
    },
    streak(points, o = {}) {
      const s = style(o);
      if (s.alpha <= 0.002 || points.length < 2) return;
      g.save();
      g.globalCompositeOperation = "lighter";
      g.lineCap = "round";
      const n = points.length;
      for (let i = 1; i < n; i++) {
        const a = points[i - 1],
          b = points[i];
        const k = 1 - i / n;
        g.globalAlpha = s.alpha * k * k * 0.7;
        g.strokeStyle = `hsl(${s.hue} 85% ${60 + k * 25}%)`;
        g.lineWidth = Math.max(1, (a.r + b.r) * 0.9 * k);
        g.beginPath();
        g.moveTo(a.x, a.y);
        g.lineTo(b.x, b.y);
        g.stroke();
      }
      g.restore();
    },
    get g() {
      return g;
    },
  };

  // ── Once a frame ──
  let blank = false; // (so the first idle frame hides it)
  function fieldFrame(t) {
    requestAnimationFrame(fieldFrame);
    if (dur > 0 && t - t0 < dur)
      for (const k of Object.keys(plane))
        plane[k] = ease(from[k], to[k], (t - t0) / dur);
    else Object.assign(plane, to);
    kNow = kDur > 0 ? ease(kFrom, kTo, (t - kT0) / kDur) : kTo;
    if (kNow <= 0.001 || !painters.size) {
      if (!blank) {
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.clearRect(0, 0, cv.width, cv.height);
        blank = true;
        // blank, it's not composited at all
        cv.style.visibility = "hidden";
      }
      if (!Field.shown && room().style.cursor) room().style.cursor = "";
      return;
    }
    frameHue = window.Mood ? Mood.hue : 20;
    frameE = window.Mood ? Mood.energy : 0.3;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, cv.width, cv.height);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (blank) cv.style.visibility = "";
    blank = false;
    for (const fn of painters) {
      try {
        fn(tools, t / 1000);
      } catch (e) {
        console.error(e);
      }
    }
    g.globalAlpha = 1;
  }
  requestAnimationFrame(fieldFrame);

  window.Field = Field;
})();
