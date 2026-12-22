// The bubbles fall and the glass cracks (the beats "Room" and "Crack"),
// and the taps that break it open (the break itself is rift.js).
//
//   break.arm            the bubbles fidget; a tap on any bubble or avatar makes
//                        them all fall (Matter.js), and the glass cracks as the
//                        first one lands; then part.fallen
//   break.arm            (as above: the bubbles fall out of the scene)
//                        The crack listens from the moment it opens: a tap
//                        before it's armed counts (at most EARLY of them)
//   crack.arm {ask, cheers}
//                        the lines that ask for the tap (ask: [{say, wait,
//                        early}], in the chat, `wait` s apart), then the crack
//                        is armed. A tap during the ask cuts it short: the
//                        line in its dots is dropped, one on screen isn't
//                        waited on, and the next line's `early` is said at
//                        once in place of the tap's cheer (the ask said
//                        through: the cheer, as below). Armed, the crack
//                        beckons; each tap on it but the last opens it
//                        further (ripple, quake, the chat's bubbles coming
//                        away, more each time) and shows the next cheer,
//                        already loose; the last sends part.broken at once and
//                        plays the break: the loose bubbles float off
//   Break.through        a promise: the view is through the wormhole, and the
//                        other side (the waves, the stars) is what's on screen
//
// Replayed, the ops do nothing; if the log ends on one (the page reopened
// mid-beat), it's armed again once the scene is live (the ask shown at once).
//
// The crack is drawn in the chat's glass, under its bubbles (#crackfx), at
// the device's pixel ratio. What changes only when it opens (its glow, its
// hairlines) is drawn once per opening into a layer and reused; each frame
// draws only what moves: the light spilling out, the stars deep inside it,
// the rim and the ripples.
//
//   Crack.open(x, y)  .glow(k)  .beckon(on)  .to(stage 0..5)  .hit(x, y)
//   Crack.cut(canvas, box)   the opening cut out of a painting of the chat
//   Crack.ripple(x, y, k)  .quake(k, s)  .reset()  .center
//   Heap.drop(chat, nodes, from, { instant, onLand })  .reset(): the fall
//   Loose.adopt()  .kick(level, x, y)  .els()  .take()  .reset(): the chat
//                     coming apart as they tap
(() => {
  const cv = document.getElementById("crackfx");
  const g = cv.getContext("2d");
  const chat = document.getElementById("chat");
  const column = document.getElementById("column");
  let w = 0,
    h = 0,
    dpr = 1;
  function fit() {
    dpr = devicePixelRatio || 1;
    w = innerWidth;
    h = innerHeight;
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
    layer.at = -1;
  }

  // A seeded random, so the crack has the same fracture every time.
  function rand(seed) {
    return () => {
      seed |= 0;
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ── The fracture: a main split (two arms out from the centre), branches off
  // it, and hairlines. Points carry their distance from where it started,
  // so a stage shows only what's within reach. ──
  const MAIN_LEN = [44, 100, 170, 255, 345, 900]; // each arm's reach, by stage
  const MAIN_W = [3, 6, 10, 16, 24, 44]; // the opening's width at the centre
  let fracture = null;
  function walk(r, x, y, ang, n, seg, jitter, d0 = 0) {
    const pts = [{ x, y, d: d0, jl: 1, jr: 1 }];
    let a = ang,
      d = d0;
    for (let i = 0; i < n; i++) {
      a += (r() - 0.5) * jitter;
      a += (ang - a) * 0.18; // drifts, but keeps its way
      const s = seg * (0.6 + r() * 0.8);
      x += Math.cos(a) * s;
      y += Math.sin(a) * s;
      d += s;
      pts.push({ x, y, d, jl: 0.55 + r() * 0.9, jr: 0.55 + r() * 0.9 });
    }
    return pts;
  }
  function build(cx, cy) {
    const r = rand(20261115);
    const a0 = -1.05 + r() * 0.25;
    const arms = [
      walk(r, cx, cy, a0, 60, 16, 0.9),
      walk(r, cx, cy, a0 + Math.PI, 60, 16, 0.9),
    ];
    const branches = [];
    for (let i = 0; i < 16; i++) {
      const arm = arms[i % 2];
      const k = 2 + Math.floor(r() ** 1.4 * 40);
      const p = arm[k],
        q = arm[k + 1];
      const dir =
        Math.atan2(q.y - p.y, q.x - p.x) +
        (r() < 0.5 ? -1 : 1) * (0.5 + r() * 0.7);
      branches.push({
        at: p.d,
        w: 0.28 + r() * 0.2,
        pts: walk(r, p.x, p.y, dir, 6 + Math.floor(r() * 14), 13, 1.1, 0),
      });
    }
    const hair = [];
    for (let i = 0; i < 70; i++) {
      const arm = arms[i % 2];
      const p = arm[Math.floor(r() ** 1.2 * 55)];
      hair.push({
        at: p.d + 10,
        stage: 0.6 + r() * 4.4,
        pts: walk(
          r,
          p.x,
          p.y,
          r() * Math.PI * 2,
          4 + Math.floor(r() * 12),
          14,
          1.4,
          0,
        ),
      });
    }
    // Stars deep inside it, at depths, for parallax.
    const stars = Array.from({ length: 240 }, () => ({
      x: (r() - 0.5) * 900,
      y: (r() - 0.5) * 900,
      z: 0.15 + r() * 0.85,
      s: 0.4 + r() * 1.4,
      tw: r() * 6.28,
    }));
    return { cx, cy, arms, branches, hair, stars };
  }

  /** The opening along a polyline, revealed up to `len`, `wide` at its
   * start and tapering to nothing: a polygon. */
  function opening(pts, len, wide, taper) {
    if (len <= 0.5) return null;
    const vis = [];
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      if (i === 0 || p.d - pts[0].d <= len) vis.push(p);
      else {
        const a = pts[i - 1],
          f = (len - (a.d - pts[0].d)) / (p.d - a.d);
        vis.push({
          x: a.x + (p.x - a.x) * f,
          y: a.y + (p.y - a.y) * f,
          d: pts[0].d + len,
          jl: p.jl,
          jr: p.jr,
        });
        break;
      }
    }
    if (vis.length < 2) return null;
    const L = [],
      R = [];
    for (let i = 0; i < vis.length; i++) {
      const a = vis[Math.max(0, i - 1)],
        b = vis[Math.min(vis.length - 1, i + 1)];
      let nx = -(b.y - a.y),
        ny = b.x - a.x;
      const nl = Math.hypot(nx, ny) || 1;
      nx /= nl;
      ny /= nl;
      const ww =
        (wide * Math.max(0, 1 - (vis[i].d - vis[0].d) / len) ** taper) / 2;
      L.push([vis[i].x + nx * ww * vis[i].jl, vis[i].y + ny * ww * vis[i].jl]);
      R.push([vis[i].x - nx * ww * vis[i].jr, vis[i].y - ny * ww * vis[i].jr]);
    }
    return L.concat(R.reverse());
  }

  const lerp = (a, b, f) => a + (b - a) * f;
  const at = (arr, s) => {
    s = Math.max(0, s || 0);
    const i = Math.min(arr.length - 2, Math.floor(s));
    return lerp(arr[i], arr[i + 1], Math.min(1, s - i));
  };
  /** Every opening at a stage: the main split's arms, and the branches the
   * arms have reached. */
  function openings(stage) {
    if (!fracture) return [];
    const len = at(MAIN_LEN, stage),
      wide = at(MAIN_W, stage);
    const out = [];
    for (const arm of fracture.arms) {
      const o = opening(arm, len, wide, 0.7);
      if (o) out.push(o);
    }
    for (const b of fracture.branches) {
      const l = Math.min(b.pts[b.pts.length - 1].d, (len - b.at) * 0.7);
      const o = opening(
        b.pts,
        l,
        wide * b.w * Math.max(0, 1 - b.at / len),
        0.9,
      );
      if (o) out.push(o);
    }
    return out;
  }
  function trace(c, polys) {
    c.beginPath();
    for (const poly of polys) {
      c.moveTo(poly[0][0], poly[0][1]);
      for (let i = 1; i < poly.length; i++) c.lineTo(poly[i][0], poly[i][1]);
      c.closePath();
    }
  }

  // ── The layer: what changes only as it opens (the glow round the opening,
  // the hairlines in the glass), drawn once per opening, at full strength.
  // A frame draws it at the glow it has then. ──
  const layer = { cv: document.createElement("canvas"), at: -1, x: 0, y: 0 };
  layer.g = layer.cv.getContext("2d");
  // The glow's strokes: width (px) and opacity. The widest is well inside
  // the layer's padding.
  const GLOW = [
    [64, 0.05],
    [44, 0.07],
    [28, 0.1],
    [16, 0.16],
    [8, 0.28],
    [3, 0.5],
  ];
  function drawLayer(stage) {
    const PAD = 80;
    const len = at(MAIN_LEN, stage);
    // Only the box the crack reaches, plus room for its glow.
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity;
    const grow = (p) => {
      x0 = Math.min(x0, p[0]);
      y0 = Math.min(y0, p[1]);
      x1 = Math.max(x1, p[0]);
      y1 = Math.max(y1, p[1]);
    };
    const polys = openings(stage);
    for (const poly of polys) poly.forEach(grow);
    const lines = [];
    for (const hl of fracture.hair) {
      if (stage < hl.stage || len < hl.at) continue;
      const end =
        hl.pts[hl.pts.length - 1].d * Math.min(1, (stage - hl.stage) * 1.5);
      const pts = [];
      for (const p of hl.pts) {
        if (p.d > end) break;
        pts.push([p.x, p.y]);
        grow([p.x, p.y]);
      }
      if (pts.length > 1) lines.push(pts);
    }
    if (!Number.isFinite(x0)) return;
    x0 = Math.max(0, Math.floor(x0 - PAD));
    y0 = Math.max(0, Math.floor(y0 - PAD));
    x1 = Math.min(w, Math.ceil(x1 + PAD));
    y1 = Math.min(h, Math.ceil(y1 + PAD));
    const lw = Math.max(1, Math.round((x1 - x0) * dpr)),
      lh = Math.max(1, Math.round((y1 - y0) * dpr));
    const c = layer.g;
    if (layer.cv.width !== lw || layer.cv.height !== lh) {
      layer.cv.width = lw;
      layer.cv.height = lh;
    } else {
      // (cleared in device pixels: the last opening's transform is still set)
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.clearRect(0, 0, lw, lh);
    }
    c.setTransform(dpr, 0, 0, dpr, -x0 * dpr, -y0 * dpr);
    // Hairlines in the glass: a dark line and a bright one beside it.
    c.lineCap = "round";
    c.lineJoin = "round";
    for (const [dx, col, wd] of [
      [0.6, "rgba(0, 0, 0, 0.35)", 1.1],
      [-0.4, "rgba(255, 246, 238, 0.8)", 0.7],
    ]) {
      c.strokeStyle = col;
      c.lineWidth = wd;
      c.beginPath();
      for (const pts of lines) {
        c.moveTo(pts[0][0] + dx, pts[0][1] + dx);
        for (const p of pts) c.lineTo(p[0] + dx, p[1] + dx);
      }
      c.stroke();
    }
    // The glow round the opening: soft strokes of its outline, widest and
    // faintest first. (Not a canvas shadow: a shadow's reach is cut short
    // under a scale, which showed as the glow ending in a straight edge.)
    c.save();
    c.lineJoin = "round";
    trace(c, polys);
    for (let i = 0; i < GLOW.length; i++) {
      const [wd, a] = GLOW[i];
      c.lineWidth = wd;
      c.strokeStyle = `rgba(226, 96, 56, ${a})`;
      c.stroke();
    }
    c.fillStyle = "rgba(255, 214, 190, 0.95)";
    c.fill();
    c.restore();
    layer.at = stage;
    layer.x = x0;
    layer.y = y0;
    layer.w = x1 - x0;
    layer.h = y1 - y0;
  }

  const Crack = { shown: false, stage: 0, center: { x: 0, y: 0 } };
  let stageNow = 0,
    stageTo = 0,
    glowNow = 0,
    glowTo = 0,
    born = 0,
    beckon = false,
    beckonAt = 0,
    drawn = false;
  const ripples = [];
  let mouse = { x: 0, y: 0 };
  const mouseEase = { x: 0, y: 0 };
  addEventListener("pointermove", (e) => {
    mouse = { x: e.clientX / w - 0.5, y: e.clientY / h - 0.5 };
  });

  let last = performance.now();
  function crackFrame(ms) {
    requestAnimationFrame(crackFrame);
    const dt = Math.max(0, Math.min(0.05, (ms - last) / 1000));
    last = ms;
    if (!Crack.shown && !ripples.length) {
      if (drawn) {
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.clearRect(0, 0, cv.width, cv.height);
        drawn = false;
      }
      return;
    }
    const t = ms / 1000;
    drawn = true;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    // A tap opens it with a snap, then it settles.
    stageNow +=
      (stageTo - stageNow) * (1 - Math.exp(-dt * (stageTo >= 5 ? 5 : 14)));
    if (Math.abs(stageTo - stageNow) < 0.002) stageNow = stageTo;
    glowNow += (glowTo - glowNow) * (1 - Math.exp(-dt * 3));
    mouseEase.x += (mouse.x - mouseEase.x) * dt * 3;
    mouseEase.y += (mouse.y - mouseEase.y) * dt * 3;

    if (Crack.shown && fracture) {
      const { cx, cy } = fracture;
      if (layer.at !== stageNow) drawLayer(stageNow);
      const appear = Math.min(1, (t - born) / 0.12);
      // Calling: a soft flash, quick to come and slow to go, every 1.6 s.
      const since = (t - beckonAt) % 1.6;
      const flash = beckon
        ? Math.min(1, since / 0.18) * Math.exp(-Math.max(0, since - 0.18) * 3.2)
        : 0;
      const breath = beckon
        ? 0.75 + 0.6 * flash
        : 0.78 + 0.22 * Math.sin(t * 2.4);
      const glow = Math.min(1, glowNow * breath);
      const polys = openings(stageNow);
      // Light spilling out of it onto the glass.
      if (glow > 0.01) {
        const rad = (90 + stageNow * 80) * (1 + 1.1 * flash);
        const sp = g.createRadialGradient(cx, cy, 0, cx, cy, rad);
        sp.addColorStop(
          0,
          `rgba(232, 110, 64, ${(0.32 + 0.4 * flash) * glow})`,
        );
        sp.addColorStop(
          0.4,
          `rgba(200, 70, 60, ${(0.1 + 0.16 * flash) * glow})`,
        );
        sp.addColorStop(1, "rgba(240, 140, 90, 0)");
        g.fillStyle = sp;
        g.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
      }
      // The hairlines and the glow, from the layer.
      if (layer.at >= 0) {
        g.globalAlpha = Math.max(0.55, glow) * appear;
        g.drawImage(layer.cv, layer.x, layer.y, layer.w, layer.h);
        g.globalAlpha = 1;
      }
      // The opening: black, with depth.
      g.save();
      trace(g, polys);
      g.fillStyle = "#010103";
      g.fill();
      g.clip();
      const deep = 60 + stageNow * 70;
      const dg = g.createRadialGradient(cx, cy, 0, cx, cy, deep);
      dg.addColorStop(0, `rgba(90, 40, 30, ${0.25 + 0.12 * stageNow})`);
      dg.addColorStop(0.5, `rgba(40, 22, 18, ${0.12 + 0.05 * stageNow})`);
      dg.addColorStop(1, "rgba(0, 0, 0, 0)");
      g.fillStyle = dg;
      g.fillRect(cx - deep, cy - deep, deep * 2, deep * 2);
      // Stars, far inside: the farther, the less they move with the pointer.
      const see = Math.min(1, Math.max(0, stageNow - 1.2));
      if (see > 0) {
        for (const s of fracture.stars) {
          const px = cx + s.x * (0.35 + s.z * 0.4) - mouseEase.x * 160 * s.z,
            py = cy + s.y * (0.35 + s.z * 0.4) - mouseEase.y * 160 * s.z;
          g.globalAlpha =
            see * (0.35 + 0.65 * Math.abs(Math.sin(t * 1.3 + s.tw))) * s.z;
          g.fillStyle = s.z > 0.6 ? "#fff8f2" : "#f2dccb";
          const sz = s.s * (0.6 + s.z);
          g.fillRect(px, py, sz, sz);
        }
        g.globalAlpha = 1;
        // A slow swirl far down, from the third tap.
        const sw = Math.max(0, stageNow - 2.5);
        if (sw > 0) {
          g.lineWidth = 1.4;
          g.strokeStyle = `rgba(255, 190, 150, ${0.12 * Math.min(1, sw)})`;
          for (let i = 0; i < 5; i++) {
            const rr = 10 + i * 14 + sw * 10,
              a = t * (0.6 + i * 0.2) + i;
            g.beginPath();
            g.arc(cx - mouseEase.x * 30, cy - mouseEase.y * 30, rr, a, a + 2.2);
            g.stroke();
          }
        }
      }
      // The last tap: a soft light rises through it from the other side.
      const rise = Math.max(0, Math.min(1, (stageNow - 4.15) / 0.6));
      if (rise > 0) {
        const bl = g.createRadialGradient(cx, cy, 0, cx, cy, 80 + rise * 260);
        bl.addColorStop(0, `rgba(250, 225, 205, ${rise * 0.35})`);
        bl.addColorStop(1, "rgba(230, 190, 160, 0)");
        g.fillStyle = bl;
        g.fillRect(0, 0, w, h);
      }
      g.restore();
      // The rim: a fine bright edge.
      g.lineWidth = 1;
      g.strokeStyle = `rgba(255, 240, 228, ${(0.35 + 0.6 * glow) * appear})`;
      trace(g, polys);
      g.stroke();
    }

    // Ripples: a bright ring and a darker one just inside it, like a bend in glass.
    for (let i = ripples.length - 1; i >= 0; i--) {
      const r = ripples[i],
        p = (t - r.t0) / r.life;
      if (p >= 1) {
        ripples.splice(i, 1);
        continue;
      }
      const rad = Math.max(0, r.v * (t - r.t0));
      const a = (1 - p) ** 2;
      g.lineWidth = 2 + r.k * 4;
      g.strokeStyle = `rgba(255, 236, 220, ${0.45 * a * (0.5 + r.k)})`;
      g.beginPath();
      g.arc(r.x, r.y, rad, 0, Math.PI * 2);
      g.stroke();
      g.lineWidth = 10 + r.k * 18;
      g.strokeStyle = `rgba(40, 20, 12, ${0.08 * a})`;
      g.beginPath();
      g.arc(r.x, r.y, Math.max(0, rad - 10 - r.k * 10), 0, Math.PI * 2);
      g.stroke();
    }
  }
  fit();
  addEventListener("resize", fit);
  requestAnimationFrame(crackFrame);

  Crack.open = (x, y) => {
    fracture = build(x, y);
    Crack.center = { x, y };
    Crack.shown = true;
    Crack.stage = 0;
    born = performance.now() / 1000;
    stageNow = stageTo = 0;
    glowTo = glowNow = 0;
    layer.at = -1;
  };
  Crack.glow = (k) => (glowTo = k);
  Crack.beckon = (on) => {
    beckon = on;
    beckonAt = performance.now() / 1000;
  };
  Crack.to = (stage, { now = false } = {}) => {
    Crack.stage = stage;
    stageTo = stage;
    if (now) stageNow = stage;
  };
  Crack.hit = (x, y) => {
    if (!fracture) return false;
    const len = at(MAIN_LEN, stageNow),
      reach = 44 + at(MAIN_W, stageNow);
    if (Math.hypot(x - fracture.cx, y - fracture.cy) < reach + 20) return true;
    for (const arm of fracture.arms)
      for (let i = 1; i < arm.length && arm[i].d <= len; i++) {
        const a = arm[i - 1],
          b = arm[i];
        const vx = b.x - a.x,
          vy = b.y - a.y;
        const f = Math.max(
          0,
          Math.min(1, ((x - a.x) * vx + (y - a.y) * vy) / (vx * vx + vy * vy)),
        );
        if (Math.hypot(x - (a.x + vx * f), y - (a.y + vy * f)) < reach)
          return true;
      }
    return false;
  };
  Crack.ripple = (x, y, k = 0.3) => {
    ripples.push({
      x,
      y,
      k,
      t0: performance.now() / 1000,
      v: 700 + k * 1500,
      life: 0.9 + k * 0.8,
    });
  };
  Crack.quake = (k = 0.4, s = 0.5) => {
    const t0 = performance.now();
    const quakeFrame = (ms) => {
      const p = (ms - t0) / 1000 / s;
      if (p >= 1) {
        chat.style.translate = "";
        chat.style.scale = "";
        return;
      }
      // A jolt and a thump: transform only, which the compositor does alone.
      const a = k * 22 * (1 - p) ** 2;
      chat.style.translate = `${((Math.random() - 0.5) * a).toFixed(1)}px ${((Math.random() - 0.5) * a).toFixed(1)}px`;
      chat.style.scale = (
        1 +
        0.012 * k * Math.sin(Math.min(1, p * 4) * Math.PI)
      ).toFixed(4);
      requestAnimationFrame(quakeFrame);
    };
    requestAnimationFrame(quakeFrame);
  };
  /** Cuts the opening (as wide as it gets) out of a painting of the chat
   * (`box`: where the painting is on screen), so the glass that breaks has a
   * hole where the crack is, and what's behind it shows through. */
  Crack.cut = (canvas, box) => {
    if (!fracture) return;
    const c = canvas.getContext("2d");
    const k = canvas.width / box.width;
    c.save();
    c.setTransform(k, 0, 0, k, -box.left * k, -box.top * k);
    c.globalCompositeOperation = "destination-out";
    trace(c, openings(5));
    c.fill();
    c.restore();
  };
  Crack.reset = () => {
    Crack.shown = false;
    fracture = null;
    ripples.length = 0;
    Crack.stage = 0;
    beckon = false;
    layer.at = -1;
    chat.style.translate = "";
    chat.style.scale = "";
  };
  window.Crack = Crack;

  // ── The fall: the chat's bubbles as rigid bodies (Matter.js), falling
  // out of the bottom of the scene. Each is gone (its copy and its body) once
  // it's out of the frame, and the physics stops when none are left. ──
  const Heap = {};
  // Holds a card still. (Spelled so the build, which packs the page's style
  // tags, doesn't take it for one.)
  const STILL = "\x3cstyle>*{animation:none!important}\x3c/style>";
  let world = null;
  Heap.drop = (
    chatEl,
    nodes,
    from,
    { instant = false, onLand = () => {} } = {},
  ) => {
    Heap.reset();
    const { Engine, Bodies, Body, Composite } = Matter;
    const box = chatEl.getBoundingClientRect();
    const floor = box.height;
    for (const node of nodes) node.style.visibility = "hidden";
    if (instant) {
      onLand();
      return Promise.resolve();
    }
    const fallen = document.createElement("div");
    fallen.className = "falls";
    chatEl.append(fallen);
    const tapAt = from ? from.getBoundingClientRect() : box;
    const engine = Engine.create();
    engine.gravity.y = 2.2;
    let items = nodes.map((node) => {
      const r = node.getBoundingClientRect();
      const copy = node.cloneNode(true);
      copy.style.width = `${r.width + 1}px`;
      copy.style.height = `${r.height}px`;
      copy.style.visibility = "";
      // A card's copy loads again: without its opening animation.
      const frame = copy.querySelector("iframe");
      if (frame) frame.srcdoc = `${STILL}${frame.srcdoc}`;
      // (a copy leaves a shadow root behind)
      const face = node.querySelector?.(".face");
      if (face?.shadowRoot)
        copy.querySelector(".face").attachShadow({
          mode: "open",
        }).innerHTML = `${STILL}${face.shadowRoot.innerHTML}`;
      fallen.append(copy);
      const cx = r.left - box.left + r.width / 2,
        cy = r.top - box.top + r.height / 2;
      const body = Bodies.rectangle(cx, cy, r.width, r.height, {
        restitution: 0.1,
        frictionAir: 0.008,
        density: 0.002,
      });
      // Held where it is until its turn to fall. (Made static after it's
      // made: Matter 0.20 loses a body's mass when it's made static first.)
      Body.setStatic(body, true);
      Composite.add(engine.world, body);
      const dist = Math.hypot(
        r.left + r.width / 2 - (tapAt.left + tapAt.width / 2),
        r.top + r.height / 2 - (tapAt.top + tapAt.height / 2),
      );
      return {
        copy,
        body,
        w: r.width,
        h: r.height,
        start: dist * 0.7 + Math.random() * 60,
        free: false,
      };
    });
    const me = { stop: false };
    world = me;
    let told = false;
    return new Promise((ok) => {
      let lastMs = null,
        t = 0;
      function fallFrame(ms) {
        if (me.stop) return ok();
        const dt = Math.min(33, ms - (lastMs ?? ms));
        lastMs = ms;
        t += dt;
        for (const it of items)
          if (!it.free && t >= it.start) {
            it.free = true;
            Body.setStatic(it.body, false);
            Body.setVelocity(it.body, {
              x: (Math.random() - 0.5) * 3,
              y: -1 - Math.random() * 2,
            });
            Body.setAngularVelocity(it.body, (Math.random() - 0.5) * 0.06);
          }
        Engine.update(engine, dt || 1);
        for (const it of items) {
          const { x, y } = it.body.position;
          it.copy.style.transform = `translate(${(x - it.w / 2).toFixed(2)}px, ${(y - it.h / 2).toFixed(2)}px) rotate(${it.body.angle.toFixed(4)}rad)`;
          // The glass gives as the first goes by where the floor was.
          if (!told && y > floor * 0.8) {
            told = true;
            onLand();
          }
        }
        // Out of the frame: gone, body and all.
        items = items.filter((it) => {
          const out = it.body.position.y - it.h > floor + 40;
          if (out) {
            Composite.remove(engine.world, it.body);
            it.copy.remove();
          }
          return !out;
        });
        if (!items.length) {
          fallen.remove();
          Engine.clear(engine);
          if (!told) onLand();
          if (world === me) world = null;
          return ok();
        }
        requestAnimationFrame(fallFrame);
      }
      requestAnimationFrame(fallFrame);
    });
  };
  Heap.reset = () => {
    if (world) world.stop = true;
    world = null;
    for (const e of chat.querySelectorAll(".falls:not(.loose)")) e.remove();
  };
  window.Heap = Heap;

  // ── The loose chat: as they tap the crack, the chat's bubbles come away
  // from the column, a little at first and more with every tap; a bubble
  // that comes after is loose from the start, already floating. At the
  // break, these are the ones loosed into the space round the wormhole. ──
  const Loose = { level: 0 };
  let loose = null; // { layer, items: [{ el, src, x, y, w, h, ox, oy, a, vx, vy, va, seed }] }
  // How far each tap lets them drift (px) and turn (rad), and how fast.
  const DRIFT = [0, 3, 9, 24, 46, 70];
  const TURN = [0, 0.01, 0.035, 0.08, 0.14, 0.2];
  function looseLayer() {
    if (loose) return loose;
    const layer = document.createElement("div");
    layer.className = "falls loose";
    chat.append(layer);
    loose = { layer, items: [], t0: performance.now() };
    requestAnimationFrame(looseFrame);
    return loose;
  }
  /** Every bubble and avatar in the column not loose yet comes away. */
  Loose.adopt = () => {
    const L = looseLayer();
    const box = chat.getBoundingClientRect();
    for (const node of column.querySelectorAll(".bubble, .avatar")) {
      if (node.dataset.loose) continue;
      node.dataset.loose = "1";
      // Its size as laid out (a new bubble is still scaling in, so its box
      // on screen is smaller), centred where it is on screen.
      const r = node.getBoundingClientRect();
      const w = node.offsetWidth,
        h = node.offsetHeight;
      const copy = node.cloneNode(true);
      copy.style.width = `${w + 1}px`;
      copy.style.height = `${h}px`;
      L.layer.append(copy);
      node.style.visibility = "hidden";
      const fresh = Loose.level > 0 && L.items.length > 0;
      L.items.push({
        el: copy,
        x: r.left + r.width / 2 - w / 2 - box.left,
        y: r.top + r.height / 2 - h / 2 - box.top,
        w,
        h,
        ox: 0,
        oy: fresh ? 14 : 0,
        a: 0,
        vx: 0,
        vy: 0,
        va: 0,
        seed: Math.random() * 100,
        born: fresh ? performance.now() : 0,
      });
    }
  };
  /** A tap: they jolt away from it, then drift further than before. */
  Loose.kick = (level, x, y) => {
    Loose.level = level;
    Loose.adopt();
    for (const it of loose.items) {
      const dx = it.x + it.w / 2 - x,
        dy = it.y + it.h / 2 - y,
        d = Math.hypot(dx, dy) || 1;
      const push = (60 + level * 90) * Math.max(0.3, 1 - d / 1200);
      it.vx += (dx / d) * push;
      it.vy += (dy / d) * push;
      it.va += (Math.random() - 0.5) * 0.4 * level;
    }
  };
  function looseFrame(ms) {
    const L = loose;
    if (!L) return;
    requestAnimationFrame(looseFrame);
    const dt = Math.min(0.033, (ms - (L.last ?? ms)) / 1000);
    L.last = ms;
    const t = (ms - L.t0) / 1000;
    const lv = Math.min(5, Loose.level);
    for (const it of L.items) {
      // Where it drifts to now: a slow wander of its own, wider each tap.
      const r = DRIFT[lv],
        tx =
          Math.sin(t * 0.45 + it.seed) * r +
          Math.sin(t * 0.21 + it.seed * 2) * r * 0.5,
        ty = Math.cos(t * 0.38 + it.seed * 1.3) * r * 0.7,
        ta = Math.sin(t * 0.3 + it.seed) * TURN[lv];
      // On springs: a jolt carries it off, and it settles into its drift.
      const k = 10,
        damp = 3.2;
      it.vx += ((tx - it.ox) * k - it.vx * damp) * dt;
      it.vy += ((ty - it.oy) * k - it.vy * damp) * dt;
      it.va += ((ta - it.a) * k - it.va * damp) * dt;
      it.ox += it.vx * dt;
      it.oy += it.vy * dt;
      it.a += it.va * dt;
      const fade = it.born ? Math.min(1, (ms - it.born) / 300) : 1;
      it.el.style.opacity = fade < 1 ? fade.toFixed(3) : "";
      it.el.style.transform = `translate(${(it.x + it.ox).toFixed(2)}px, ${(it.y + it.oy).toFixed(2)}px) rotate(${it.a.toFixed(4)}rad)`;
    }
  }
  Loose.els = () => (loose ? loose.items.map((it) => it.el) : []);
  /** The loose bubbles, for the break: where they are, how they're moving. */
  Loose.take = () => {
    if (!loose) return [];
    const out = loose.items.map((it) => ({
      el: it.el,
      x: it.x + it.ox + it.w / 2,
      y: it.y + it.oy + it.h / 2,
      w: it.w,
      h: it.h,
      angle: it.a,
      vx: it.vx / 30,
      vy: it.vy / 30,
    }));
    loose = null;
    return out;
  };
  Loose.reset = () => {
    loose?.layer.remove();
    loose = null;
    Loose.level = 0;
  };
  window.Loose = Loose;

  // ── The beats ──
  let through;
  const Break = {
    through: new Promise((r) => (through = r)),
    state: "idle",
    taps: 0,
  };
  window.Break = Break;
  // What a replayed log left armed, to arm again once live.
  let pending = null;
  // The crack's centre: the middle of the chat, a little above.
  const centre = () => ({ x: innerWidth / 2, y: innerHeight * 0.45 });
  const rift = () =>
    new Promise((ok) =>
      window.Rift?.break
        ? ok(window.Rift)
        : addEventListener("rift.ready", () => ok(window.Rift), { once: true }),
    );

  /** Every bubble, card and avatar in the chat's column. */
  const PIECES = ".bubble, .snippet, .avatar";
  const nodes = () => [...column.querySelectorAll(PIECES)];

  function fall(from, { instant = false } = {}) {
    column.classList.add("still");
    column.classList.remove("fidget");
    document.body.classList.add("cracked");
    const c = centre();
    const landed = new Promise((land) =>
      Heap.drop(chat, nodes(), from, {
        instant,
        onLand: () => {
          Crack.open(c.x, c.y);
          if (!instant) window.Sfx?.play("crack.open");
          if (!instant) Crack.quake(0.3, 0.35);
          if (!instant) listen();
          land();
        },
      }),
    );
    // What's left of them are the heap's copies; the agent's next lines
    // start a fresh column.
    column.innerHTML = "";
    column.classList.remove("still");
    return landed;
  }

  function armFall() {
    Break.state = "fidget";
    column.classList.add("fidget");
    const tap = (e) => {
      const hit = e.target.closest(PIECES);
      if (!hit) return;
      column.removeEventListener("click", tap);
      Break.state = "falling";
      fall(hit).then(() => {
        Break.state = "fallen";
        E.send("part.fallen", {});
      });
    };
    column.addEventListener("click", tap);
  }

  // A cheer while they tap: quick dots, then the bubble. Never holds a tap up.
  let cheering = Promise.resolve();
  function cheer(text) {
    if (!text) return cheering;
    cheering = cheering.then(async () => {
      const stack = Chat.agentStack(false);
      const dots = document.createElement("span");
      dots.className = "dots";
      dots.innerHTML = "<i></i><i></i><i></i>";
      stack.append(dots);
      Chat.toBottom();
      await E.sleep(280);
      dots.remove();
      const b = document.createElement("div");
      b.className = "bubble agent";
      b.textContent = String(text);
      stack.append(b);
      Chat.toBottom();
      // Once the chat is coming apart, a new line is loose from the start.
      if (Loose.level > 0) Loose.adopt();
    });
    return cheering;
  }

  // The taps on the crack. One listener, from the moment the crack opens
  // (listen) until the last tap: before crack.arm (taps null) a tap counts,
  // up to EARLY of them, and its cheer waits; after it, every tap counts and
  // the last breaks it open.
  const EARLY = 2;
  let TAPS = 0; // the taps it takes, known at crack.arm (0 before)
  let cheerList = [];
  let onDown = null;
  let tapped = null; // called on the first tap before the crack is armed
  const tapCentre = () => (Crack.center.x ? Crack.center : centre());

  function listen() {
    if (onDown) return;
    Break.state = "crack";
    Break.taps = 0;
    onDown = (e) => {
      if (!Crack.hit(e.clientX, e.clientY)) {
        // A tap that misses still ripples, a little.
        Crack.ripple(e.clientX, e.clientY, 0.06);
        return;
      }
      const armed = TAPS > 0;
      if (!armed && Break.taps >= EARLY) {
        Crack.ripple(e.clientX, e.clientY, 0.12);
        return;
      }
      const i = ++Break.taps;
      Crack.beckon(false);
      if (armed && i >= TAPS) {
        stop();
        E.send("part.broken", {});
        breakOpen(tapCentre());
        return;
      }
      opened(i, e.clientX, e.clientY);
      if (armed) said(i);
      else tapped?.();
    };
    addEventListener("pointerdown", onDown, true);
  }

  function stop() {
    if (onDown) removeEventListener("pointerdown", onDown, true);
    onDown = null;
  }

  /** Tap `i` (not the last): the crack opens a step further. */
  function opened(i, x, y) {
    const c = tapCentre();
    // Before crack.arm the count isn't known yet: Welcome's is five.
    const k = i / (TAPS || 5);
    Crack.to(i);
    Crack.glow(0.55 + k * 0.45);
    Crack.ripple(x, y, 0.12 + k * 0.5);
    Crack.quake(0.15 + k * 0.5, 0.35 + k * 0.4);
    Loose.kick(i, c.x, c.y);
    window.Sfx?.play("crack.tap", { i, x });
  }

  /** Tap `i`'s cheer; with one tap left, the break is made ready. */
  function said(i) {
    const c = tapCentre();
    const done = cheer(cheerList[i - 1]);
    // One tap left: paint the chat and cut it up now, while nothing much
    // is happening, so the last tap has nothing to build.
    if (i === TAPS - 1)
      done.then(() =>
        rift().then(
          (R) =>
            Break.state === "crack" &&
            R.prepare({ x: c.x, y: c.y, bubbles: Loose.els() }),
        ),
      );
  }

  /** The ask, line by line, until it's said or a tap cuts it short; then
   * the crack is armed, with the reply to that tap (if any). */
  async function ask(lines, cheers) {
    listen();
    const cut = new Promise((go) => {
      tapped = go;
      if (Break.taps > 0) go();
    });
    let reply = null;
    for (const l of lines) {
      const early = await Promise.race([
        E.sleep(l.wait * 1000).then(() => false),
        cut.then(() => true),
      ]);
      if (early || !(await E.agentSays(l.say, { cut }))) {
        reply = l.early || null;
        break;
      }
      if (Break.taps > 0) {
        reply = lines[lines.indexOf(l) + 1]?.early || null;
        break;
      }
    }
    tapped = null;
    // (unless the break came first, from a later op)
    if (!["breaking", "through"].includes(Break.state)) armCrack(cheers, reply);
  }

  /** Lines from an op: [{say, wait, early}], each checked. */
  const askLines = (v) =>
    (Array.isArray(v) ? v : []).flatMap((l) =>
      l && E.is.string(l.say)
        ? [
            {
              say: l.say,
              wait: Math.max(0, Number(l.wait) || 0),
              early: E.is.string(l.early) ? l.early : "",
            },
          ]
        : [],
    );

  function armCrack(cheers, reply = null) {
    Break.state = "crack";
    cheerList = cheers;
    TAPS = cheers.length + 1;
    listen();
    // Taps made before it was armed: the reply to them, or the cheer for
    // the latest one, now.
    const early = Break.taps;
    if (early > 0 && reply) cheer(reply);
    else if (early > 0) said(early);
    Crack.glow(early > 0 ? 0.55 + (early / TAPS) * 0.45 : 0.85);
    Crack.beckon(early === 0);
    document.body.classList.add("cracking");
  }

  // The last tap: a wave through the glass, then the break.
  async function breakOpen(c) {
    Break.state = "breaking";
    document.body.classList.remove("cracking");
    Crack.to(5);
    Crack.glow(1);
    Crack.ripple(c.x, c.y, 1);
    Crack.quake(1, 1.3);
    Loose.kick(5, c.x, c.y);
    window.Sfx?.play("break", { x: c.x });
    await E.sleep(120);
    const R = await rift();
    const bubbles = Loose.take();
    // The break copies the chat as it is, then hides it: the crack and the
    // heap have nothing more to draw.
    const done = R.break({ x: c.x, y: c.y, bubbles });
    Crack.reset();
    Heap.reset();
    Loose.reset();
    await done;
    Break.state = "through";
    through();
    setTimeout(() => window.Sfx?.drop("break"), 4000);
  }

  E.ops["break.arm"] = () => {
    if (E.replaying()) {
      pending = { kind: "fall", before: nodes().length };
      return;
    }
    pending = null;
    // The break's sounds (made ready when the page loaded; this only makes
    // sure, if it hasn't).
    window.Sfx?.prepare("break");
    window.Sfx?.prepare("reel");
    armFall();
  };

  E.ops["crack.arm"] = ({ ask: lines = [], cheers = [] } = {}) => {
    const list = Array.isArray(cheers) ? cheers.map(String) : [];
    const asked = askLines(lines);
    if (E.replaying()) {
      pending = {
        kind: "crack",
        ask: asked,
        cheers: list,
        before: pending?.before ?? 0,
      };
      return;
    }
    pending = null;
    ask(asked, list);
  };

  // Anything later in the log (the arrival) means the break is behind us.
  E.breakDone = () => {
    pending = null;
    Break.state = "through";
    through();
  };

  // Reopened mid-beat: arm again what the log left waiting on the person.
  E.whenLive.push(async () => {
    const p = pending;
    pending = null;
    if (!p) return;
    if (p.kind === "fall") return armFall();
    // The bubbles from before the fall fall at once; the lines since then
    // start the chat again, and the ask is there at once.
    const all = nodes();
    const after = all
      .slice(p.before)
      .filter((n) => n.classList.contains("bubble"));
    const kept = after.map((n) => n.cloneNode(true));
    for (const n of after) n.remove();
    await fall(null, { instant: true });
    const stack = Chat.agentStack(false);
    for (const n of kept) stack.append(n);
    for (const l of p.ask) await E.agentSays(l.say, { pace: false });
    armCrack(p.cheers);
  });
})();
