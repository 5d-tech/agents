// The wall's "life" cards: agents for the mind, the body, sport and the
// people we love, each a frame from its own scene.
import { BEBAS, INTER, MONO, SERIF } from "../cardkit.js";

const TAU = Math.PI * 2;
const CAVEAT = "Caveat, cursive";
const CORM = '"Cormorant Garamond", Georgia, serif';
const FLEX = '"Roboto Flex", Inter, sans-serif';

// ── Local helpers ──

// Many small marks for texture.
function grain(g, K, n, color, size = 1.4, y0 = 0, y1 = K.h) {
  g.fillStyle = color;
  for (let i = 0; i < n; i++)
    g.fillRect(K.R() * K.w, y0 + K.R() * (y1 - y0), size, size);
}

// A closed, smooth, wobbly shape around (cx, cy).
function blob(g, R, cx, cy, rx, ry, wob = 0.2, n = 10) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU;
    const k = 1 + (R() - 0.5) * wob;
    pts.push([cx + Math.cos(a) * rx * k, cy + Math.sin(a) * ry * k]);
  }
  g.beginPath();
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const m0 = mid(pts[n - 1], pts[0]);
  g.moveTo(m0[0], m0[1]);
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const m = mid(p, pts[(i + 1) % n]);
    g.quadraticCurveTo(p[0], p[1], m[0], m[1]);
  }
  g.closePath();
}

// Moves along points, starting a subpath at the first.
function trace(g, pts) {
  pts.forEach(([x, y], i) => {
    if (i) g.lineTo(x, y);
    else g.moveTo(x, y);
  });
}

// A polyline with round ends.
function stroke(g, pts, color, lw) {
  g.beginPath();
  trace(g, pts);
  g.strokeStyle = color;
  g.lineWidth = lw;
  g.lineCap = "round";
  g.lineJoin = "round";
  g.stroke();
}

// A stylised figure from joints: thick round limbs and a round head.
function figure(g, j, color, lw, head = lw * 0.95) {
  stroke(g, [j.neck, j.hip], color, lw * 1.25);
  stroke(g, [j.neck, j.le, j.lh], color, lw * 0.8);
  stroke(g, [j.neck, j.re, j.rh], color, lw * 0.8);
  stroke(g, [j.hip, j.lk, j.lf], color, lw);
  stroke(g, [j.hip, j.rk, j.rf], color, lw);
  g.beginPath();
  g.arc(j.head[0], j.head[1], head, 0, TAU);
  g.fillStyle = color;
  g.fill();
}

// Joints from a compact list, offset and scaled.
function pose(ox, oy, s, p) {
  const o = {};
  for (const k of Object.keys(p)) o[k] = [ox + p[k][0] * s, oy + p[k][1] * s];
  return o;
}

// Run fn with a glow.
function glow(g, blur, color, fn) {
  g.save();
  g.shadowBlur = blur;
  g.shadowColor = color;
  fn();
  g.restore();
}

// A head in profile facing right (dir 1) or left (dir -1).
function profile(g, x, y, s, dir) {
  g.save();
  g.translate(x, y);
  g.scale(s * dir, s);
  g.beginPath();
  g.moveTo(-70, 200);
  g.lineTo(-52, 50);
  g.bezierCurveTo(-95, 0, -85, -112, 0, -120);
  g.bezierCurveTo(52, -124, 76, -90, 72, -50);
  g.lineTo(76, -32);
  g.quadraticCurveTo(98, 0, 94, 4);
  g.lineTo(78, 10);
  g.lineTo(83, 22);
  g.lineTo(76, 30);
  g.lineTo(81, 40);
  g.bezierCurveTo(78, 62, 60, 68, 40, 66);
  g.lineTo(34, 200);
  g.closePath();
  g.restore();
}

// Stars: n points, some brighter.
function stars(g, K, n, y1, color = "#fff") {
  g.fillStyle = color;
  for (let i = 0; i < n; i++) {
    const r = K.R() < 0.08 ? 1.6 : 0.5 + K.R() * 0.8;
    g.globalAlpha = 0.3 + K.R() * 0.7;
    g.beginPath();
    g.arc(K.R() * K.w, K.R() * y1, r, 0, TAU);
    g.fill();
  }
  g.globalAlpha = 1;
}

// An isometric projector: world units to screen.
function iso(ox, oy, s) {
  const c = Math.cos(Math.PI / 6) * s;
  const k = Math.sin(Math.PI / 6) * s;
  return (x, y, z) => [ox + (x - y) * c, oy + (x + y) * k - z * s];
}

// An isometric box with three shaded faces.
function isoBox(g, P, x, y, z, sx, sy, sz, top, left, right) {
  const face = (pts, c) => {
    g.beginPath();
    trace(g, pts);
    g.closePath();
    g.fillStyle = c;
    g.fill();
  };
  face(
    [
      P(x, y + sy, z),
      P(x + sx, y + sy, z),
      P(x + sx, y + sy, z + sz),
      P(x, y + sy, z + sz),
    ],
    left,
  );
  face(
    [
      P(x + sx, y, z),
      P(x + sx, y + sy, z),
      P(x + sx, y + sy, z + sz),
      P(x + sx, y, z + sz),
    ],
    right,
  );
  face(
    [
      P(x, y, z + sz),
      P(x + sx, y, z + sz),
      P(x + sx, y + sy, z + sz),
      P(x, y + sy, z + sz),
    ],
    top,
  );
}

// A curved arrow from a to b, bending by k, with a head.
function arrow(g, a, b, k, color, lw, dash = null) {
  const mx = (a[0] + b[0]) / 2 - (b[1] - a[1]) * k;
  const my = (a[1] + b[1]) / 2 + (b[0] - a[0]) * k;
  g.save();
  g.strokeStyle = color;
  g.lineWidth = lw;
  g.lineCap = "round";
  if (dash) g.setLineDash(dash);
  g.beginPath();
  g.moveTo(a[0], a[1]);
  g.quadraticCurveTo(mx, my, b[0], b[1]);
  g.stroke();
  g.setLineDash([]);
  const ang = Math.atan2(b[1] - my, b[0] - mx);
  const hl = lw * 3.2;
  g.beginPath();
  g.moveTo(b[0] + Math.cos(ang) * hl * 0.6, b[1] + Math.sin(ang) * hl * 0.6);
  g.lineTo(b[0] + Math.cos(ang + 2.5) * hl, b[1] + Math.sin(ang + 2.5) * hl);
  g.lineTo(b[0] + Math.cos(ang - 2.5) * hl, b[1] + Math.sin(ang - 2.5) * hl);
  g.closePath();
  g.fillStyle = color;
  g.fill();
  g.restore();
}

export default [
  // ── Psychology ──

  {
    id: "life-mood-island",
    cat: "Psychology",
    /** A mood-journal agent: today's feelings as weather over a little island, the storm clearing. */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.lin(0, 0, 0, h * 0.62, [
          [0, "#3d4f78"],
          [0.5, "#b394b0"],
          [1, "#f7cfa6"],
        ]),
      );
      // the sun, breaking through on the right
      const sx = w * 0.7;
      const sy = h * 0.3;
      K.fill(
        K.rad(sx, sy, 10, 320, [
          [0, "rgba(255,236,170,0.95)"],
          [0.25, "rgba(255,190,120,0.45)"],
          [1, "rgba(255,180,120,0)"],
        ]),
      );
      g.save();
      g.globalAlpha = 0.22;
      for (let i = 0; i < 14; i++) {
        const a = -0.4 + i * 0.26;
        g.beginPath();
        g.moveTo(sx, sy);
        g.lineTo(sx + Math.cos(a) * 520, sy + Math.sin(a) * 520);
        g.lineTo(sx + Math.cos(a + 0.08) * 520, sy + Math.sin(a + 0.08) * 520);
        g.fillStyle = "#fff4d0";
        g.fill();
      }
      g.restore();
      K.circle(sx, sy, 42, "#fff1c4");
      // watercolour wash
      for (let i = 0; i < 26; i++) {
        blob(g, R, R() * w, R() * h * 0.6, 40 + R() * 90, 20 + R() * 40, 0.5);
        g.fillStyle = `rgba(${R() < 0.5 ? "255,220,200" : "90,90,150"},0.07)`;
        g.fill();
      }
      // the storm cloud, drifting off left
      const cx = w * 0.36;
      const cy = h * 0.24;
      g.save();
      g.globalAlpha = 0.5;
      g.strokeStyle = "#4c5c86";
      g.lineWidth = 2.2;
      g.lineCap = "round";
      for (let i = 0; i < 46; i++) {
        const x = cx - 150 + R() * 230;
        const y = cy + 30 + R() * 90;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x - 7, y + 18 + R() * 12);
        g.stroke();
      }
      g.restore();
      const puffs = [
        [-130, 18, 44],
        [-80, -6, 58],
        [-10, -22, 70],
        [70, -2, 56],
        [130, 18, 40],
        [10, 20, 56],
        [-60, 26, 48],
        [80, 24, 44],
      ];
      for (const [dx, dy, r] of puffs)
        K.circle(
          cx + dx,
          cy + dy,
          r,
          K.rad(cx + dx - r * 0.3, cy + dy - r * 0.5, 2, r * 1.2, [
            [0, "#8d93b8"],
            [1, "#3e4570"],
          ]),
        );
      // lightning, small
      K.path(
        [
          [cx - 40, cy + 50],
          [cx - 54, cy + 82],
          [cx - 40, cy + 80],
          [cx - 52, cy + 112],
        ],
        "#ffe59a",
        3,
      );
      // sea
      const sea = h * 0.6;
      g.fillStyle = K.lin(0, sea, 0, h, [
        [0, "#5aa3a8"],
        [1, "#1d4a62"],
      ]);
      g.fillRect(0, sea, w, h - sea);
      g.fillStyle = "rgba(255,235,190,0.55)";
      for (let i = 0; i < 70; i++) {
        const y = sea + 6 + R() ** 1.6 * (h - sea);
        const x = sx - 120 + R() * 240 + (y - sea) * (R() - 0.5) * 1.4;
        g.fillRect(x, y, 8 + R() * 30, 1.6);
      }
      g.fillStyle = "rgba(255,255,255,0.18)";
      for (let i = 0; i < 60; i++)
        g.fillRect(R() * w, sea + R() * (h - sea), 12 + R() * 30, 1.2);
      // island
      const ix = w * 0.5;
      const iy = sea + 4;
      blob(g, R, ix, iy, 170, 22, 0.15, 12);
      g.fillStyle = "#f2d39a";
      g.fill();
      blob(g, R, ix - 10, iy - 14, 120, 40, 0.2, 12);
      g.fillStyle = K.lin(0, iy - 60, 0, iy, [
        [0, "#7fbf6e"],
        [1, "#2f6b49"],
      ]);
      g.fill();
      g.save();
      g.beginPath();
      g.rect(0, 0, w, iy - 2);
      g.clip();
      blob(g, R, ix - 30, iy - 34, 70, 34, 0.25, 10);
      g.fillStyle = "#4f9b5e";
      g.fill();
      g.restore();
      // a little house with a lit window
      K.box(ix + 34, iy - 58, 34, 26, 2, "#f6efe2");
      K.path(
        [
          [ix + 28, iy - 56],
          [ix + 51, iy - 76],
          [ix + 74, iy - 56],
        ],
        null,
        1,
        true,
        "#c4553f",
      );
      K.box(ix + 46, iy - 50, 10, 10, 1, "#ffcf5a");
      // palm
      g.strokeStyle = "#3b2a1e";
      g.lineWidth = 5;
      g.lineCap = "round";
      g.beginPath();
      g.moveTo(ix - 70, iy - 30);
      g.quadraticCurveTo(ix - 80, iy - 70, ix - 64, iy - 104);
      g.stroke();
      for (let i = 0; i < 6; i++) {
        const a = -Math.PI + i * 0.62;
        g.beginPath();
        g.moveTo(ix - 64, iy - 104);
        g.quadraticCurveTo(
          ix - 64 + Math.cos(a) * 30,
          iy - 120 + Math.sin(a) * 14,
          ix - 64 + Math.cos(a) * 46,
          iy - 96 + Math.sin(a) * 18,
        );
        g.strokeStyle = "#245c3a";
        g.lineWidth = 6;
        g.stroke();
      }
      // reflection
      g.globalAlpha = 0.25;
      blob(g, R, ix, iy + 22, 140, 12, 0.2);
      g.fillStyle = "#1c3c34";
      g.fill();
      g.globalAlpha = 1;
      // the agent's notes, in hand
      K.text("tense", cx - 180, cy - 50, `700 26px ${CAVEAT}`, "#e8eaff");
      K.text(
        "lighter by noon",
        sx - 10,
        sy - 66,
        `700 26px ${CAVEAT}`,
        "#fff8e4",
        "center",
      );
      arrow(g, [cx + 90, cy - 70], [sx - 70, sy - 40], -0.25, "#fff8e4", 2.4);
      K.text(
        "Tidewater",
        24,
        h - 22,
        `italic 600 20px ${SERIF}`,
        "rgba(255,255,255,0.85)",
      );
    },
  },

  {
    id: "life-worry-knot",
    cat: "Psychology",
    /** A worry-untangling coach: a scribbled knot of thoughts drawn out into one calm line. */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill("#f3ead8");
      K.fill(
        K.lin(0, 0, w, 0, [
          [0.45, "rgba(255,160,120,0)"],
          [1, "rgba(120,190,255,0.35)"],
        ]),
      );
      g.strokeStyle = "rgba(90,120,160,0.18)";
      g.lineWidth = 1;
      for (let y = 30; y < h; y += 26) {
        g.beginPath();
        g.moveTo(0, y);
        g.lineTo(w, y);
        g.stroke();
      }
      g.strokeStyle = "rgba(200,80,80,0.35)";
      g.beginPath();
      g.moveTo(54, 0);
      g.lineTo(54, h);
      g.stroke();
      grain(g, K, 900, "rgba(120,90,50,0.08)", 1.6);
      // the knot
      const kx = w * 0.28;
      const ky = h * 0.5;
      g.strokeStyle = "#1b1b2a";
      g.lineCap = "round";
      g.lineJoin = "round";
      g.lineWidth = 6;
      g.beginPath();
      let x = kx - 60;
      let y = ky;
      g.moveTo(x, y);
      for (let i = 0; i < 26; i++) {
        const a = R() * TAU;
        const r = 40 + R() * 80;
        const nx = kx + Math.cos(a) * r * 1.1;
        const ny = ky + Math.sin(a) * r * 0.9;
        g.bezierCurveTo(
          x + (R() - 0.5) * 160,
          y + (R() - 0.5) * 160,
          nx + (R() - 0.5) * 160,
          ny + (R() - 0.5) * 160,
          nx,
          ny,
        );
        x = nx;
        y = ny;
      }
      // out of the knot into one smooth line
      g.bezierCurveTo(kx + 160, ky + 80, kx + 190, ky - 10, kx + 230, ky + 10);
      g.stroke();
      const pts = [];
      for (let i = 0; i <= 60; i++) {
        const t = i / 60;
        pts.push([
          kx + 230 + t * (w - kx - 290),
          ky + 10 + Math.sin(t * 7) * 24 * (1 - t) - t * 10,
        ]);
      }
      stroke(g, pts, "#1b1b2a", 6);
      // the agent's pen, glowing gold at the tip
      const tip = pts[pts.length - 1];
      g.save();
      g.globalAlpha = 0.25;
      stroke(g, pts.slice(30), "#e8a32c", 16);
      g.restore();
      glow(g, 30, "#ffb53d", () => K.circle(tip[0], tip[1], 9, "#ffbf47"));
      K.circle(tip[0], tip[1], 4, "#fff6dc");
      // labels
      K.text(
        "everything at once",
        kx,
        ky - 130,
        `700 30px ${CAVEAT}`,
        "#9a3b2e",
        "center",
      );
      K.text(
        "one thing: call Sam",
        w * 0.72,
        ky - 40,
        `700 30px ${CAVEAT}`,
        "#245a8a",
        "center",
      );
      const notes = [
        ["can't control", "#9a3b2e"],
        ["can control", "#245a8a"],
      ];
      notes.forEach(([t, c], i) => {
        const bx = w * 0.56 + i * 120;
        const by = ky + 70;
        K.circle(bx, by + 8, 5, c);
        K.text(t, bx + 12, by + 14, `600 20px ${CAVEAT}`, c);
      });
      g.save();
      g.strokeStyle = "#245a8a";
      g.lineWidth = 2.5;
      g.beginPath();
      g.ellipse(w * 0.72, ky - 48, 118, 28, -0.03, 0, TAU);
      g.stroke();
      g.restore();
      K.text("Unknot", w - 24, h - 20, `600 13px ${MONO}`, "#8a7a62", "right");
    },
  },

  {
    id: "life-breath-orb",
    cat: "Psychology",
    /** A breathing coach: a seated figure before a swelling orb of light that paces each breath. */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.lin(0, 0, 0, h, [
          [0, "#120c2e"],
          [1, "#2c1450"],
        ]),
      );
      const cx = w / 2;
      const cy = h * 0.44;
      K.fill(
        K.rad(cx, cy, 0, 360, [
          [0, "rgba(140,120,255,0.5)"],
          [1, "rgba(80,40,160,0)"],
        ]),
      );
      // rings breathing out
      for (let i = 7; i >= 1; i--) {
        K.circle(
          cx,
          cy,
          60 + i * 26,
          null,
          `rgba(190,170,255,${0.5 - i * 0.06})`,
          i === 1 ? 3 : 1.5,
        );
      }
      // particles drawn in
      for (let i = 0; i < 160; i++) {
        const a = R() * TAU;
        const r = 110 + R() * 260;
        const len = 6 + R() * 12;
        g.strokeStyle = `rgba(220,210,255,${0.15 + R() * 0.5})`;
        g.lineWidth = 1.4;
        g.beginPath();
        g.moveTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
        g.lineTo(cx + Math.cos(a) * (r - len), cy + Math.sin(a) * (r - len));
        g.stroke();
      }
      // the orb
      glow(g, 60, "#b9a4ff", () =>
        K.circle(
          cx,
          cy,
          78,
          K.rad(cx - 24, cy - 30, 4, 90, [
            [0, "#ffffff"],
            [0.35, "#d9ccff"],
            [1, "#7a5cf0"],
          ]),
        ),
      );
      K.text("in", cx, cy + 12, `italic 500 40px ${CORM}`, "#2c1a66", "center");
      // the count, in an arc
      g.font = `600 13px ${MONO}`;
      g.fillStyle = "rgba(220,210,255,0.85)";
      g.textAlign = "center";
      ["1", "2", "3", "4"].forEach((n, i) => {
        const a = -Math.PI / 2 - 0.5 + i * 0.33;
        g.fillStyle = i < 3 ? "#fff" : "rgba(220,210,255,0.4)";
        g.fillText(n, cx + Math.cos(a) * 112, cy + Math.sin(a) * 112 + 4);
      });
      // a seated figure, in silhouette
      const fy = h * 0.95;
      g.fillStyle = "#07051a";
      g.beginPath();
      g.ellipse(cx, fy, 120, 34, 0, Math.PI, TAU);
      g.fill();
      g.beginPath();
      g.moveTo(cx - 70, fy - 8);
      g.quadraticCurveTo(cx - 60, fy - 92, cx, fy - 100);
      g.quadraticCurveTo(cx + 60, fy - 92, cx + 70, fy - 8);
      g.fill();
      K.circle(cx, fy - 122, 26, "#07051a");
      g.fillRect(cx - 9, fy - 104, 18, 12);
      // breath curve along the bottom
      const pts = [];
      for (let x = 0; x <= w; x += 6)
        pts.push([x, h * 0.83 + Math.sin(x * 0.03) * 12]);
      g.save();
      g.globalAlpha = 0.5;
      stroke(g, pts, "#a58cff", 2);
      g.restore();
      K.text("STILLWELL", 24, 32, `400 18px ${BEBAS}`, "rgba(220,210,255,0.7)");
    },
  },

  {
    id: "life-memory-palace",
    cat: "Psychology",
    /** A memory-palace tutor: an isometric room where each object holds a glowing thing to remember. */
    draw(g, K) {
      const { w, h } = K;
      K.fill(
        K.lin(0, 0, w, h, [
          [0, "#fbe3d4"],
          [1, "#e8c9e6"],
        ]),
      );
      const P = iso(w / 2, h * 0.4, 30);
      // floor and walls
      const N = 7;
      const poly = (pts, c) => {
        g.beginPath();
        trace(g, pts);
        g.closePath();
        g.fillStyle = c;
        g.fill();
      };
      poly([P(0, 0, 0), P(N, 0, 0), P(N, N, 0), P(0, N, 0)], "#d9a77c");
      for (let i = 0; i < N; i++) {
        const a = P(i, 0, 0);
        const b = P(i, N, 0);
        K.path([a, b], "rgba(120,70,40,0.25)", 1);
      }
      poly([P(0, 0, 0), P(0, N, 0), P(0, N, 5), P(0, 0, 5)], "#f1d9c2");
      poly([P(0, 0, 0), P(N, 0, 0), P(N, 0, 5), P(0, 0, 5)], "#e2c0a8");
      // window on the right wall
      poly(
        [P(2.5, 0, 1.8), P(4.6, 0, 1.8), P(4.6, 0, 4), P(2.5, 0, 4)],
        "#9fd2f0",
      );
      poly(
        [P(2.5, 0, 1.8), P(3.2, 0, 1.8), P(4.1, 0, 4), P(3.4, 0, 4)],
        "rgba(255,255,255,0.45)",
      );
      // rug
      poly(
        [
          P(1.6, 2, 0.01),
          P(5.2, 2, 0.01),
          P(5.2, 5.4, 0.01),
          P(1.6, 5.4, 0.01),
        ],
        "#5c6fd1",
      );
      poly(
        [P(2, 2.4, 0.02), P(4.8, 2.4, 0.02), P(4.8, 5, 0.02), P(2, 5, 0.02)],
        "#7f90ea",
      );
      // bookshelf on the left wall
      isoBox(g, P, 0, 0.6, 0, 0.7, 2.2, 3.4, "#7a4630", "#5a3020", "#8c5338");
      const bookC = ["#e2574c", "#f2b134", "#3fa7a0", "#f5f0e6", "#5c6fd1"];
      for (let s = 0; s < 3; s++)
        for (let b = 0; b < 7; b++)
          isoBox(
            g,
            P,
            0.72,
            0.7 + b * 0.29,
            0.35 + s * 1.05,
            0.04,
            0.22,
            0.6 + ((b * 7 + s) % 3) * 0.12,
            "#333",
            bookC[(b + s) % 5],
            bookC[(b + s) % 5],
          );
      // armchair
      isoBox(g, P, 3.3, 3, 0, 1.6, 1.5, 0.8, "#f08a5d", "#c4603a", "#d9714a");
      isoBox(
        g,
        P,
        3.3,
        4.2,
        0.8,
        1.6,
        0.35,
        1.1,
        "#f08a5d",
        "#c4603a",
        "#d9714a",
      );
      // lamp
      isoBox(g, P, 5.6, 1.2, 0, 0.12, 0.12, 2.6, "#333", "#222", "#444");
      const lamp = P(5.66, 1.26, 2.9);
      K.circle(
        lamp[0],
        lamp[1] + 40,
        120,
        K.rad(lamp[0], lamp[1], 0, 120, [
          [0, "rgba(255,230,140,0.55)"],
          [1, "rgba(255,230,140,0)"],
        ]),
      );
      K.path(
        [
          [lamp[0] - 22, lamp[1] + 12],
          [lamp[0] - 12, lamp[1] - 14],
          [lamp[0] + 12, lamp[1] - 14],
          [lamp[0] + 22, lamp[1] + 12],
        ],
        null,
        1,
        true,
        "#ffd76a",
      );
      // plant
      const pot = P(1.6, 6.2, 0);
      isoBox(g, P, 1.3, 5.9, 0, 0.6, 0.6, 0.6, "#3b3b3b", "#d4785a", "#e08b6c");
      for (let i = 0; i < 7; i++) {
        g.save();
        g.translate(pot[0], pot[1] - 30);
        g.rotate(-1.2 + i * 0.4);
        g.beginPath();
        g.ellipse(0, -22, 8, 24, 0, 0, TAU);
        g.fillStyle = i % 2 ? "#3d8c5a" : "#55a96e";
        g.fill();
        g.restore();
      }
      // the memory tags, glowing
      const tags = [
        [P(0.7, 1.7, 3.6), "1  Rome, 753 BC", "#e2574c"],
        [P(4.1, 3.7, 1.6), "2  the Senate", "#5c6fd1"],
        [P(5.66, 1.26, 3.3), "3  Caesar", "#f2b134"],
        [P(1.6, 6.2, 1.8), "4  the Republic falls", "#2f9b6a"],
      ];
      for (const [p, t, c] of tags) {
        glow(g, 18, c, () => K.circle(p[0], p[1], 9, c));
        K.circle(p[0], p[1], 4, "#fff");
        g.font = `600 13px ${INTER}`;
        const tw = g.measureText(t).width + 20;
        const tx = p[0] + 16;
        const ty = p[1] - 32;
        K.path([p, [tx, ty + 12]], c, 2);
        K.box(tx, ty, tw, 24, 12, "#fff");
        K.box(tx, ty, 6, 24, 3, c);
        K.text(t, tx + 12, ty + 16.5, `600 13px ${INTER}`, "#2a1f2e");
      }
      K.brand("Loci", "#4a2c40", {
        dot: "#e2574c",
        pill: "walk the room",
        pillBg: "#4a2c40",
      });
    },
  },

  {
    id: "life-dream-journal",
    cat: "Psychology",
    /** A dream-journal agent: last night's dream rebuilt as a paper cut-out: a door of light in a night sea. */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.lin(0, 0, 0, h, [
          [0, "#1b2457"],
          [1, "#4a3a86"],
        ]),
      );
      stars(g, K, 90, h * 0.5, "#ffeec9");
      const cut = (fn, fill, depth = 8) => {
        g.save();
        g.shadowColor = "rgba(5,5,30,0.55)";
        g.shadowBlur = depth * 1.6;
        g.shadowOffsetY = depth * 0.6;
        fn();
        g.fillStyle = fill;
        g.fill();
        g.restore();
      };
      // the moon
      cut(
        () => {
          g.beginPath();
          g.arc(w * 0.78, h * 0.22, 46, 0, TAU);
        },
        "#ffe9b8",
        6,
      );
      cut(
        () => {
          g.beginPath();
          g.arc(w * 0.8 + 16, h * 0.2 - 8, 40, 0, TAU);
        },
        "#1f2a5e",
        0,
      );
      // the door, floating, light spilling
      const dx = w * 0.46;
      const dy = h * 0.2;
      K.fill(
        K.rad(dx + 34, dy + 70, 10, 240, [
          [0, "rgba(255,220,150,0.55)"],
          [1, "rgba(255,200,120,0)"],
        ]),
      );
      g.save();
      g.globalAlpha = 0.35;
      g.beginPath();
      g.moveTo(dx, dy + 140);
      g.lineTo(dx + 68, dy + 140);
      g.lineTo(dx + 200, h);
      g.lineTo(dx - 130, h);
      g.closePath();
      g.fillStyle = K.lin(0, dy + 140, 0, h, [
        [0, "rgba(255,226,160,0.9)"],
        [1, "rgba(255,226,160,0)"],
      ]);
      g.fill();
      g.restore();
      cut(
        () => {
          g.beginPath();
          g.rect(dx - 8, dy - 8, 84, 156);
        },
        "#d26b5a",
        10,
      );
      g.fillStyle = "#fff4cf";
      g.fillRect(dx, dy, 68, 140);
      cut(
        () => {
          g.beginPath();
          g.moveTo(dx, dy);
          g.lineTo(dx - 30, dy + 12);
          g.lineTo(dx - 30, dy + 152);
          g.lineTo(dx, dy + 140);
          g.closePath();
        },
        "#a8483e",
        6,
      );
      // waves, layered paper
      const layers = ["#2a3f8a", "#22357a", "#1a2a66", "#122054"];
      layers.forEach((c, l) => {
        const y0 = h * (0.56 + l * 0.11);
        cut(
          () => {
            g.beginPath();
            g.moveTo(-10, h + 10);
            for (let x = -10; x <= w + 20; x += 20)
              g.lineTo(
                x,
                y0 +
                  Math.sin(x * 0.025 + l * 1.7) * 12 +
                  Math.sin(x * 0.07 + l) * 5,
              );
            g.lineTo(w + 20, h + 10);
            g.closePath();
          },
          c,
          8,
        );
        if (l === 1) {
          // a paper boat on the second wave
          const bx = w * 0.22;
          const by = y0 + Math.sin(bx * 0.025 + 1.7) * 12 - 4;
          cut(
            () => {
              g.beginPath();
              g.moveTo(bx - 40, by - 14);
              g.lineTo(bx + 40, by - 14);
              g.lineTo(bx + 26, by + 6);
              g.lineTo(bx - 26, by + 6);
              g.closePath();
            },
            "#f4ece0",
            5,
          );
          cut(
            () => {
              g.beginPath();
              g.moveTo(bx - 2, by - 14);
              g.lineTo(bx - 2, by - 62);
              g.lineTo(bx + 30, by - 14);
              g.closePath();
            },
            "#ffffff",
            4,
          );
        }
      });
      // the agent's caption, as a torn slip
      cut(
        () => {
          g.beginPath();
          g.moveTo(w * 0.56, h * 0.72);
          g.lineTo(w - 26, h * 0.7);
          g.lineTo(w - 22, h * 0.83);
          g.lineTo(w * 0.57, h * 0.85);
          g.closePath();
        },
        "#f7f0e2",
        6,
      );
      K.text(
        "a door, standing in the sea…",
        w * 0.585,
        h * 0.795,
        `italic 500 20px ${CORM}`,
        "#2a2350",
      );
      g.fillStyle = "rgba(255,255,255,0.05)";
      for (let i = 0; i < 400; i++) g.fillRect(R() * w, R() * h, 2, 2);
      K.text("Nightpaper", 24, 32, `italic 500 18px ${CORM}`, "#ffe9b8");
    },
  },

  // ── Health ──

  {
    id: "life-sleep-window",
    cat: "Health",
    /** A sleep coach: from bed, a window of night sky whose stars dim one by one as the room winds down. */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill("#0a0b1c");
      // the window
      const wx = w * 0.2;
      const wy = h * 0.08;
      const ww = w * 0.6;
      const wh = h * 0.62;
      g.save();
      K.rr(wx, wy, ww, wh, 140);
      g.clip();
      g.fillStyle = K.lin(0, wy, 0, wy + wh, [
        [0, "#0c1a4a"],
        [0.7, "#2a3a86"],
        [1, "#6a5a9e"],
      ]);
      g.fillRect(wx, wy, ww, wh);
      // stars dim left to right
      for (let i = 0; i < 150; i++) {
        const x = wx + R() * ww;
        const y = wy + R() * wh * 0.8;
        const t = (x - wx) / ww;
        g.globalAlpha = (0.15 + R() * 0.85) * (0.15 + t * 0.85);
        K.circle(x, y, R() < 0.1 ? 1.8 : 1, "#fff6dc");
      }
      g.globalAlpha = 1;
      // moon
      glow(g, 40, "#fff2c0", () =>
        K.circle(wx + ww * 0.7, wy + wh * 0.32, 34, "#fff1c6"),
      );
      K.circle(wx + ww * 0.7 + 12, wy + wh * 0.32 - 6, 30, "#132056");
      // hills and a town falling asleep
      g.fillStyle = "#151a3e";
      g.beginPath();
      g.moveTo(wx, wy + wh);
      for (let x = 0; x <= ww; x += 20)
        g.lineTo(wx + x, wy + wh * 0.82 - Math.sin(x * 0.012) * 28);
      g.lineTo(wx + ww, wy + wh);
      g.fill();
      for (let i = 0; i < 14; i++) {
        const x = wx + 30 + i * (ww / 14);
        const bh = 14 + R() * 26;
        g.fillStyle = "#0f1330";
        g.fillRect(x, wy + wh - bh - 10, 22, bh + 10);
        if (R() < 0.3) {
          g.fillStyle = "#ffcf73";
          g.fillRect(x + 8, wy + wh - bh, 5, 5);
        }
      }
      g.restore();
      // frame
      K.rr(wx, wy, ww, wh, 140);
      g.strokeStyle = "#2a2645";
      g.lineWidth = 10;
      g.stroke();
      K.path(
        [
          [wx + ww / 2, wy],
          [wx + ww / 2, wy + wh],
        ],
        "#2a2645",
        6,
      );
      // a dimming dial on the sill
      const dx = wx + ww * 0.5;
      const dy = wy + wh + 2;
      // bed: duvet hills and a head on the pillow
      g.fillStyle = "#1b1838";
      g.beginPath();
      g.moveTo(0, h);
      g.lineTo(0, h * 0.82);
      g.bezierCurveTo(w * 0.2, h * 0.7, w * 0.35, h * 0.86, w * 0.55, h * 0.78);
      g.bezierCurveTo(w * 0.75, h * 0.7, w * 0.9, h * 0.84, w, h * 0.8);
      g.lineTo(w, h);
      g.fill();
      g.fillStyle = "#3d3878";
      g.beginPath();
      g.ellipse(w * 0.14, h * 0.8, 110, 32, -0.08, 0, TAU);
      g.fill();
      g.fillStyle = "#0b0a1a";
      g.beginPath();
      g.ellipse(w * 0.16, h * 0.75, 34, 26, -0.2, 0, TAU);
      g.fill();
      g.fillStyle = "#1b1838";
      g.beginPath();
      g.moveTo(w * 0.2, h);
      g.bezierCurveTo(w * 0.2, h * 0.8, w * 0.3, h * 0.76, w * 0.42, h * 0.8);
      g.lineTo(w * 0.42, h);
      g.fill();
      // the agent's sleep curve, softly over the duvet
      const steps = [0, 1, 2, 3, 2, 3, 3, 1, 2, 3, 2, 1, 0];
      const pts = [];
      steps.forEach((s, i) => {
        const x = w * 0.36 + i * 30;
        const y = h * 0.86 + s * 9;
        pts.push([x, y], [x + 30, y]);
      });
      stroke(g, pts, "rgba(150,140,255,0.8)", 3);
      glow(g, 16, "#ffd27a", () => K.circle(dx, dy - 4, 6, "#ffd27a"));
      K.text(
        "lights down · 22:40",
        dx,
        dy - 18,
        `500 12px ${INTER}`,
        "rgba(255,230,180,0.75)",
        "center",
      );
      K.text("hush", w - 24, 34, `italic 500 22px ${CORM}`, "#b3a8ff", "right");
    },
  },

  {
    id: "life-physio-knee",
    cat: "Health",
    /** A physio agent: a leg in blueprint with a glowing knee and the range of motion it measured today. */
    draw(g, K) {
      const { w, h } = K;
      K.fill("#0b2440");
      g.strokeStyle = "rgba(120,190,255,0.09)";
      g.lineWidth = 1;
      for (let x = 0; x < w; x += 20) {
        g.beginPath();
        g.moveTo(x, 0);
        g.lineTo(x, h);
        g.stroke();
      }
      for (let y = 0; y < h; y += 20) {
        g.beginPath();
        g.moveTo(0, y);
        g.lineTo(w, y);
        g.stroke();
      }
      const kx = w * 0.42;
      const ky = h * 0.56;
      const hip = [kx - 190, ky - 40];
      const ang = 1.95;
      const foot = [kx + Math.cos(ang) * 170, ky + Math.sin(ang) * 170];
      // range arc: full and achieved
      g.save();
      g.setLineDash([4, 6]);
      K.circle(kx, ky, 120, null, "rgba(140,210,255,0.4)", 2);
      g.restore();
      g.beginPath();
      g.moveTo(kx, ky);
      g.arc(kx, ky, 120, 0.2, ang);
      g.closePath();
      g.fillStyle = "rgba(255,150,70,0.22)";
      g.fill();
      g.beginPath();
      g.arc(kx, ky, 120, 0.2, ang);
      g.strokeStyle = "#ff9a4a";
      g.lineWidth = 5;
      g.stroke();
      // ghost of the straight leg
      stroke(
        g,
        [
          [kx, ky],
          [kx + 170 * Math.cos(0.2), ky + 170 * Math.sin(0.2)],
        ],
        "rgba(140,210,255,0.25)",
        26,
      );
      // the leg, translucent
      stroke(g, [hip, [kx, ky], foot], "rgba(90,180,255,0.28)", 58);
      stroke(g, [hip, [kx, ky], foot], "rgba(150,215,255,0.9)", 2);
      // bones
      stroke(
        g,
        [
          [hip[0] + 20, hip[1] + 4],
          [kx - 14, ky - 2],
        ],
        "#e8f4ff",
        10,
      );
      stroke(
        g,
        [
          [kx + Math.cos(ang) * 16, ky + Math.sin(ang) * 16],
          [foot[0] - Math.cos(ang) * 16, foot[1] - Math.sin(ang) * 16],
        ],
        "#e8f4ff",
        9,
      );
      K.path(
        [
          foot,
          [foot[0] + 56, foot[1] + 6],
          [foot[0] + 50, foot[1] + 20],
          [foot[0] - 6, foot[1] + 16],
        ],
        "rgba(150,215,255,0.9)",
        2,
        true,
        "rgba(90,180,255,0.28)",
      );
      // the knee glows
      K.fill(
        K.rad(kx, ky, 0, 110, [
          [0, "rgba(255,170,80,0.65)"],
          [1, "rgba(255,120,40,0)"],
        ]),
      );
      glow(g, 30, "#ffb060", () => K.circle(kx, ky, 18, "#ffc77f"));
      K.circle(kx, ky, 8, "#fff3df");
      // reading
      const lx = w * 0.7;
      K.text("FLEXION", lx, h * 0.3, `600 13px ${MONO}`, "#8cd2ff");
      K.text(
        `${Math.round((ang * 180) / Math.PI - 11)}°`,
        lx - 4,
        h * 0.3 + 78,
        `400 92px ${BEBAS}`,
        "#ffb060",
      );
      K.text(
        "+6° since Monday",
        lx,
        h * 0.3 + 104,
        `500 14px ${INTER}`,
        "#cfe8ff",
      );
      // mini bars: the week
      for (let i = 0; i < 7; i++) {
        const bh = 14 + i * 6 + (i % 2) * 4;
        K.box(
          lx + i * 18,
          h * 0.3 + 160 - bh,
          12,
          bh,
          2,
          i === 6 ? "#ffb060" : "rgba(140,210,255,0.5)",
        );
      }
      K.text("KNEE · LEFT · REHAB WK 4", 24, 32, `600 12px ${MONO}`, "#8cd2ff");
      K.text(
        "Joint",
        w - 24,
        h - 20,
        `italic 600 18px ${SERIF}`,
        "#8cd2ff",
        "right",
      );
    },
  },

  {
    id: "life-plate-planner",
    cat: "Health",
    /** A nutrition agent: a plate from above on a gingham cloth, its portions measured by a ring of colour. */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill("#ffd84d");
      g.fillStyle = "rgba(255,255,255,0.35)";
      for (let x = 0; x < w; x += 40) g.fillRect(x, 0, 20, h);
      for (let y = 0; y < h; y += 40) g.fillRect(0, y, w, 20);
      const cx = w * 0.5;
      const cy = h * 0.52;
      // macro ring
      const parts = [
        [0.42, "#ff6b4a"],
        [0.33, "#3fb56b"],
        [0.25, "#5b7cf7"],
      ];
      let a0 = -Math.PI / 2;
      for (const [f, c] of parts) {
        g.beginPath();
        g.arc(cx, cy, 170, a0 + 0.04, a0 + f * TAU - 0.04);
        g.strokeStyle = c;
        g.lineWidth = 16;
        g.lineCap = "round";
        g.stroke();
        a0 += f * TAU;
      }
      // plate
      glow(g, 30, "rgba(120,80,0,0.45)", () =>
        K.circle(cx, cy + 6, 140, "#fbfbf6"),
      );
      K.circle(cx, cy, 140, "#ffffff");
      K.circle(cx, cy, 104, "#f3f2ea");
      // salmon
      g.save();
      g.translate(cx + 38, cy - 30);
      g.rotate(-0.4);
      K.box(-52, -30, 104, 60, 18, "#ff8a5c");
      g.strokeStyle = "rgba(255,240,220,0.75)";
      g.lineWidth = 3;
      for (let i = -3; i <= 3; i++) {
        g.beginPath();
        g.moveTo(i * 14 - 6, -26);
        g.quadraticCurveTo(i * 14 + 8, 0, i * 14 - 6, 26);
        g.stroke();
      }
      g.restore();
      // greens
      for (let i = 0; i < 40; i++) {
        const a = Math.PI * 0.55 + R() * 1.0;
        const r = 20 + R() * 66;
        blob(
          g,
          R,
          cx + Math.cos(a) * r,
          cy + Math.sin(a) * r * 0.9,
          12,
          9,
          0.5,
          6,
        );
        g.fillStyle = R() < 0.5 ? "#3fa85a" : "#7ccf5a";
        g.fill();
      }
      // rice
      for (let i = 0; i < 140; i++) {
        const a = Math.PI * 1.65 + R() * 1.0 - 0.4;
        const r = 10 + R() * 74;
        g.save();
        g.translate(cx + Math.cos(a) * r - 10, cy + Math.sin(a) * r + 40);
        g.rotate(R() * 3);
        g.fillStyle = "#ece6d2";
        g.beginPath();
        g.ellipse(0, 0, 4, 1.8, 0, 0, TAU);
        g.fill();
        g.restore();
      }
      // tomatoes
      for (const [tx, ty] of [
        [cx - 60, cy - 50],
        [cx - 30, cy - 70],
      ]) {
        K.circle(tx, ty, 16, "#e8392f");
        K.circle(tx - 4, ty - 5, 4, "rgba(255,255,255,0.6)");
      }
      // cutlery
      K.box(cx - 220, cy - 110, 12, 220, 6, "#b9bcc6");
      K.box(cx + 208, cy - 110, 12, 220, 6, "#b9bcc6");
      for (let i = 0; i < 4; i++)
        K.box(cx - 223 + i * 5, cy - 140, 3, 40, 1.5, "#b9bcc6");
      // tags
      const tag = (x, y, t, c) => {
        g.font = `700 13px ${INTER}`;
        const tw = g.measureText(t).width + 22;
        K.box(x, y, tw, 26, 13, "#1f1a10");
        K.circle(x + 12, y + 13, 4, c);
        K.text(t, x + 20, y + 17.5, `700 13px ${INTER}`, "#fff");
      };
      tag(w - 190, 30, "protein 34g", "#ff6b4a");
      tag(w - 190, 62, "fibre 9g", "#3fb56b");
      tag(w - 190, 94, "carbs 48g", "#5b7cf7");
      K.text("PLATE", 26, 48, `400 40px ${BEBAS}`, "#1f1a10");
      K.text("lunch, balanced", 26, 70, `600 14px ${INTER}`, "#1f1a10");
    },
  },

  {
    id: "life-heart-neon",
    cat: "Health",
    /** A heart-health agent: the pulse traced in neon through the outline of a heart, steady at 64. */
    draw(g, K) {
      const { w, h } = K;
      K.fill("#14040c");
      g.strokeStyle = "rgba(255,60,120,0.08)";
      g.lineWidth = 1;
      for (let x = 0; x < w; x += 16) {
        g.beginPath();
        g.moveTo(x, 0);
        g.lineTo(x, h);
        g.stroke();
      }
      for (let y = 0; y < h; y += 16) {
        g.beginPath();
        g.moveTo(0, y);
        g.lineTo(w, y);
        g.stroke();
      }
      const cx = w * 0.5;
      const cy = h * 0.5;
      K.fill(
        K.rad(cx, cy, 0, 300, [
          [0, "rgba(255,40,100,0.35)"],
          [1, "rgba(255,40,100,0)"],
        ]),
      );
      // heart outline
      const heart = () => {
        g.beginPath();
        g.moveTo(cx, cy + 130);
        g.bezierCurveTo(cx - 220, cy - 10, cx - 120, cy - 170, cx, cy - 70);
        g.bezierCurveTo(cx + 120, cy - 170, cx + 220, cy - 10, cx, cy + 130);
      };
      heart();
      g.fillStyle = "rgba(255,40,100,0.12)";
      g.fill();
      for (const [lw, c, b] of [
        [10, "rgba(255,40,110,0.5)", 30],
        [3, "#ff6fa5", 10],
      ]) {
        g.save();
        g.shadowBlur = b;
        g.shadowColor = "#ff2a7a";
        heart();
        g.strokeStyle = c;
        g.lineWidth = lw;
        g.stroke();
        g.restore();
      }
      // ECG through
      const pts = [];
      const base = cy + 10;
      for (let x = 0; x <= w; x += 4) {
        const d = x - cx;
        let y = base;
        if (Math.abs(d) < 60) {
          if (d < -30) y = base - Math.sin(((d + 60) / 30) * Math.PI) * 10;
          else if (d < -10) y = base + (d + 30) * 1.2;
          else if (d < 0) y = base + 24 - (d + 10) * 14;
          else if (d < 12) y = base - 116 + d * 15;
          else y = base + 64 - (d - 12) * 1.4;
        }
        const d2 = x - (cx - 260);
        if (Math.abs(d2) < 14) y = base - (14 - Math.abs(d2)) * 4;
        const d3 = x - (cx + 260);
        if (Math.abs(d3) < 14) y = base - (14 - Math.abs(d3)) * 4;
        pts.push([x, y]);
      }
      glow(g, 24, "#ffffff", () => stroke(g, pts, "#fff0f6", 3.5));
      glow(g, 30, "#fff", () => K.circle(cx + 90, base, 6, "#fff"));
      K.text("64", w - 40, h - 40, `200 84px ${FLEX}`, "#ffd0e2", "right");
      K.text(
        "BPM · RESTING",
        w - 40,
        h - 26,
        `600 11px ${MONO}`,
        "#ff6fa5",
        "right",
      );
      K.text("Pulse", 26, 38, `800 20px ${FLEX}`, "#ff6fa5");
      K.text(
        "rhythm regular",
        26,
        58,
        `500 12px ${INTER}`,
        "rgba(255,200,220,0.7)",
      );
    },
  },

  {
    id: "life-pill-week",
    cat: "Health",
    /** A medicine reminder: a pastel pill box for the week, today's lid open and glowing. */
    draw(g, K) {
      const { w, h } = K;
      K.fill(
        K.lin(0, 0, 0, h, [
          [0, "#2f8f80"],
          [1, "#1d6157"],
        ]),
      );
      const days = ["M", "T", "W", "T", "F", "S", "S"];
      const cols = [
        "#ffb4a8",
        "#ffd59a",
        "#fff2a0",
        "#bff0b0",
        "#a8e4ff",
        "#c8b8ff",
        "#ffc0e6",
      ];
      const bw = 74;
      const gap = 8;
      const total = 7 * bw + 6 * gap;
      const x0 = (w - total) / 2;
      const y0 = h * 0.42;
      const today = 3;
      // shadow under the box
      g.save();
      g.globalAlpha = 0.3;
      g.beginPath();
      g.ellipse(w / 2, y0 + 150, total * 0.55, 22, 0, 0, TAU);
      g.fillStyle = "#06261f";
      g.filter = "blur(10px)";
      g.fill();
      g.restore();
      for (let i = 0; i < 7; i++) {
        const x = x0 + i * (bw + gap);
        // body
        K.box(
          x,
          y0 + 20,
          bw,
          110,
          14,
          K.lin(0, y0, 0, y0 + 130, [
            [0, cols[i]],
            [1, "#ffffff"],
          ]),
        );
        K.box(x + 6, y0 + 28, bw - 12, 90, 10, "rgba(255,255,255,0.45)");
        if (i === today) {
          // open: glow and pills
          K.fill(
            K.rad(x + bw / 2, y0 + 50, 0, 140, [
              [0, "rgba(255,255,220,0.8)"],
              [1, "rgba(255,255,220,0)"],
            ]),
          );
          // capsule
          g.save();
          g.translate(x + bw / 2 - 6, y0 + 70);
          g.rotate(-0.5);
          K.box(-20, -9, 20, 18, [9, 0, 0, 9], "#ff5d6c");
          K.box(0, -9, 20, 18, [0, 9, 9, 0], "#fff");
          K.box(-16, -6, 30, 4, 2, "rgba(255,255,255,0.6)");
          g.restore();
          K.circle(x + bw / 2 + 14, y0 + 96, 11, "#ffffff", "rgba(0,0,0,0.08)");
          K.path(
            [
              [x + bw / 2 + 6, y0 + 96],
              [x + bw / 2 + 22, y0 + 96],
            ],
            "rgba(0,0,0,0.12)",
            1.5,
          );
          // lid swung up
          K.box(
            x - 4,
            y0 - 70,
            bw + 8,
            80,
            14,
            K.lin(0, y0 - 70, 0, y0, [
              [0, "#ffffff"],
              [1, cols[i]],
            ]),
          );
          K.text(
            days[i],
            x + bw / 2,
            y0 - 22,
            `400 34px ${BEBAS}`,
            "#3d6f63",
            "center",
          );
        } else {
          K.box(
            x - 3,
            y0 + 10,
            bw + 6,
            26,
            10,
            K.lin(0, y0, 0, y0 + 36, [
              [0, "#ffffff"],
              [1, cols[i]],
            ]),
          );
          K.text(
            days[i],
            x + bw / 2,
            y0 + 98,
            `400 34px ${BEBAS}`,
            "rgba(61,111,99,0.7)",
            "center",
          );
          if (i < today) {
            K.circle(x + bw / 2, y0 + 60, 12, "#3d6f63");
            K.path(
              [
                [x + bw / 2 - 5, y0 + 60],
                [x + bw / 2 - 1, y0 + 64],
                [x + bw / 2 + 6, y0 + 55],
              ],
              "#fff",
              2.5,
            );
          }
        }
      }
      // agent bubble
      const bx = x0 + today * (bw + gap) + bw + 30;
      K.box(bx, y0 - 94, 210, 48, 24, "#fff4c2");
      K.path(
        [
          [bx + 20, y0 - 48],
          [bx + 8, y0 - 34],
          [bx + 36, y0 - 48],
        ],
        null,
        1,
        true,
        "#fff4c2",
      );
      K.text(
        "with food, 8:00",
        bx + 22,
        y0 - 64,
        `700 16px ${INTER}`,
        "#1d6157",
      );
      K.text("Dosewise", 26, 36, `800 18px ${INTER}`, "#ffffff");
      K.text("3 of 3 days on time", 26, 56, `500 12px ${INTER}`, "#bff0e0");
    },
  },

  // ── Fitness ──

  {
    id: "life-climb-wall",
    cat: "Fitness",
    /** A climbing coach: a climber mid-reach on a plywood wall, the agent's route lit hold by hold. */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.lin(0, 0, w, h, [
          [0, "#f2a35c"],
          [1, "#d9783a"],
        ]),
      );
      // panels and bolt holes
      g.strokeStyle = "rgba(90,40,10,0.25)";
      g.lineWidth = 2;
      for (let x = 0; x < w; x += 160) {
        g.beginPath();
        g.moveTo(x, 0);
        g.lineTo(x, h);
        g.stroke();
      }
      for (let y = 0; y < h; y += 130) {
        g.beginPath();
        g.moveTo(0, y);
        g.lineTo(w, y);
        g.stroke();
      }
      g.fillStyle = "rgba(70,30,5,0.35)";
      for (let x = 10; x < w; x += 22)
        for (let y = 10; y < h; y += 22) {
          g.beginPath();
          g.arc(x + ((y / 22) % 2) * 11, y, 1.6, 0, TAU);
          g.fill();
        }
      grain(g, K, 700, "rgba(255,230,190,0.18)", 1.5);
      // random holds
      const hc = [
        "#2a9d8f",
        "#e9c46a",
        "#264653",
        "#f4f1de",
        "#9b5de5",
        "#e63946",
      ];
      for (let i = 0; i < 24; i++) {
        const x = R() * w;
        const y = R() * h;
        g.save();
        g.shadowColor = "rgba(60,20,0,0.5)";
        g.shadowBlur = 6;
        g.shadowOffsetY = 4;
        blob(g, R, x, y, 10 + R() * 12, 8 + R() * 10, 0.6, 7);
        g.fillStyle = hc[Math.floor(R() * hc.length)];
        g.fill();
        g.restore();
      }
      // the route
      const route = [
        [w * 0.18, h * 0.9],
        [w * 0.3, h * 0.72],
        [w * 0.24, h * 0.5],
        [w * 0.42, h * 0.38],
        [w * 0.56, h * 0.2],
        [w * 0.74, h * 0.12],
      ];
      g.save();
      g.setLineDash([2, 10]);
      stroke(g, route, "#fffbe8", 4);
      g.restore();
      route.forEach(([x, y], i) => {
        g.save();
        g.shadowColor = "rgba(60,20,0,0.6)";
        g.shadowBlur = 8;
        g.shadowOffsetY = 5;
        blob(g, R, x, y, 20, 15, 0.5, 8);
        g.fillStyle = "#1f8fff";
        g.fill();
        g.restore();
        glow(g, 20, "#bfe6ff", () => K.circle(x, y, 28, null, "#e6f6ff", 3));
        K.circle(x + 24, y - 22, 11, "#10213a");
        K.text(
          `${i + 1}`,
          x + 24,
          y - 17.5,
          `700 12px ${INTER}`,
          "#fff",
          "center",
        );
      });
      // the climber, reaching for hold 4
      const j = pose(w * 0.36, h * 0.5, 1, {
        head: [-10, -50],
        neck: [-6, -30],
        hip: [-14, 40],
        le: [16, -54],
        lh: [w * 0.42 - w * 0.36 - 6, h * 0.38 - h * 0.5 + 2],
        re: [-34, -10],
        rh: [w * 0.24 - w * 0.36 + 6, 0],
        lk: [26, 70],
        lf: [w * 0.3 - w * 0.36, h * 0.72 - h * 0.5],
        rk: [-46, 74],
        rf: [-60, 120],
      });
      figure(g, j, "#1a1028", 16, 15);
      K.circle(j.head[0] - 4, j.head[1] - 4, 15, "#e63946");
      // tip
      K.box(w - 228, h - 72, 204, 48, 12, "#10213a");
      K.text(
        "drop your left hip",
        w - 212,
        h - 51,
        `700 15px ${INTER}`,
        "#fff",
      );
      K.text(
        "then flag right",
        w - 212,
        h - 33,
        `500 12px ${INTER}`,
        "#9fc9ff",
      );
      K.text("V3", 26, 52, `400 46px ${BEBAS}`, "#10213a");
      K.text("Beta", 26, 72, `800 14px ${INTER}`, "#10213a");
    },
  },

  {
    id: "life-yoga-align",
    cat: "Fitness",
    /** A yoga teacher: a flat poster of a figure in warrior pose, the agent's alignment lines drawn over it. */
    draw(g, K) {
      const { w, h } = K;
      K.fill("#f7e4cf");
      const cx = w * 0.5;
      const cy = h * 0.98;
      const bands = ["#e8714a", "#f08f5d", "#f5ac78", "#f8c69a", "#fadbb9"];
      for (let i = 0; i < bands.length; i++)
        K.circle(cx, cy, 330 - i * 58, bands[i]);
      K.circle(cx, cy - 30, 70, "#fff2df");
      // ground
      g.fillStyle = "#5b2a4a";
      g.fillRect(0, h * 0.86, w, h);
      // the figure, warrior II
      const j = pose(cx, h * 0.5, 1, {
        head: [0, -88],
        neck: [0, -62],
        hip: [0, 10],
        le: [-80, -60],
        lh: [-160, -60],
        re: [80, -60],
        rh: [160, -60],
        lk: [-78, 16],
        lf: [-82, 112],
        rk: [60, 60],
        rf: [120, 114],
      });
      figure(g, j, "#3a1638", 20, 20);
      g.beginPath();
      g.ellipse(0 + cx, h * 0.5 + 14, 26, 18, 0, 0, TAU);
      g.fillStyle = "#3a1638";
      g.fill();
      // alignment guides
      g.save();
      g.setLineDash([8, 7]);
      K.path(
        [
          [cx - 240, h * 0.5 - 60],
          [cx + 240, h * 0.5 - 60],
        ],
        "#ffffff",
        2.5,
      );
      K.path(
        [
          [cx - 80, h * 0.5 - 140],
          [cx - 80, h * 0.5 + 130],
        ],
        "#ffffff",
        2.5,
      );
      K.path(
        [
          [cx, h * 0.5 - 130],
          [cx, h * 0.5 + 40],
        ],
        "rgba(255,255,255,0.7)",
        2,
      );
      g.restore();
      // knee angle
      const kn = j.lk;
      g.beginPath();
      g.arc(kn[0], kn[1], 30, Math.PI / 2 - 0.02, Math.PI * 1.04, false);
      g.strokeStyle = "#ffe066";
      g.lineWidth = 4;
      g.stroke();
      K.circle(kn[0], kn[1], 7, "#ffe066");
      K.text("90°", kn[0] - 70, kn[1] + 42, `400 30px ${BEBAS}`, "#fff");
      K.circle(j.rh[0], j.rh[1], 7, "#ffe066");
      K.circle(j.lh[0], j.lh[1], 7, "#ffe066");
      K.text(
        "reach long",
        j.rh[0] - 10,
        j.rh[1] - 18,
        `700 22px ${CAVEAT}`,
        "#3a1638",
        "center",
      );
      K.text("WARRIOR II", 26, 44, `400 32px ${BEBAS}`, "#5b2a4a");
      K.text("hold · 4 breaths", 26, 64, `500 13px ${INTER}`, "#5b2a4a");
      K.text(
        "Asana Studio",
        w - 26,
        h - 18,
        `italic 500 16px ${SERIF}`,
        "#f7e4cf",
        "right",
      );
    },
  },

  {
    id: "life-pixel-reps",
    cat: "Fitness",
    /** A strength trainer as a pixel game: a squatting sprite, a rep counter and a combo meter. */
    draw(g, K) {
      const { w, h } = K;
      const p = 8;
      K.fill("#1b1430");
      // pixel backdrop: windows of a gym
      for (let i = 0; i < 6; i++) {
        g.fillStyle = "#2b2450";
        g.fillRect(24 + i * 104, 56, 88, 120);
        g.fillStyle = "#3d3570";
        g.fillRect(24 + i * 104, 56, 88, 8);
        g.fillStyle = "#f6a04a";
        g.fillRect(32 + i * 104, 140 - (i % 3) * 16, 8, 8);
      }
      // floor
      const fy = Math.round((h * 0.8) / p) * p;
      g.fillStyle = "#4a3b2a";
      g.fillRect(0, fy, w, h - fy);
      g.fillStyle = "#6b553b";
      for (let x = 0; x < w; x += p * 6) g.fillRect(x, fy, p * 3, p);
      g.fillStyle = "#2a2014";
      g.fillRect(0, fy + p * 2, w, p);
      // the sprite
      const S = [
        "......KKKK......",
        ".....KSSSSK.....",
        ".....KSWSWK.....",
        "BBBBBKSSSSKBBBBB",
        "BBBBBBRRRRBBBBBB",
        "BB...KRRRRK...BB",
        "......RRRR......",
        ".....RRRRRR.....",
        "....NNNNNNNN....",
        "...NNN....NNN...",
        "..NNN......NNN..",
        "..SS........SS..",
        "..SS........SS..",
        ".KKK........KKK.",
      ];
      const C = {
        K: "#111",
        S: "#f2c39a",
        W: "#111",
        B: "#c8d0e0",
        R: "#ff4a6e",
        N: "#3b6cff",
      };
      const sx = Math.round((w / 2 - 8 * p * 1.5) / p) * p;
      const sy = fy - S.length * p * 1.5;
      const q = p * 1.5;
      S.forEach((row, r) => {
        [...row].forEach((ch, c) => {
          if (ch === ".") return;
          g.fillStyle = C[ch];
          g.fillRect(sx + c * q, sy + r * q, q, q);
        });
      });
      // plates
      for (const dx of [-3, 16]) {
        g.fillStyle = "#222";
        g.fillRect(sx + dx * q, sy + 1 * q, q * 2, q * 6);
        g.fillStyle = "#ffd23f";
        g.fillRect(sx + dx * q + 4, sy + 1 * q + 4, q * 2 - 8, q * 6 - 8);
      }
      // HUD
      g.fillStyle = "#000";
      g.fillRect(0, 0, w, 40);
      K.text("REP 08/10", 20, 28, `800 22px ${MONO}`, "#ffd23f");
      for (let i = 0; i < 10; i++) {
        g.fillStyle = i < 8 ? "#4cff8a" : "#2b3a30";
        g.fillRect(200 + i * 18, 14, 14, 14);
      }
      K.text("x3 COMBO", w - 20, 28, `800 18px ${MONO}`, "#ff4a6e", "right");
      // speech bubble from the coach
      const bx = sx + 210;
      const by = sy - 30;
      g.fillStyle = "#fff";
      g.fillRect(bx, by, 196, 56);
      g.fillRect(bx - p, by + p, p, 56 - 2 * p);
      g.fillRect(bx + 196, by + p, p, 56 - 2 * p);
      g.fillRect(bx - 2 * p, by + 40, p * 2, p);
      K.text("KNEES OUT!", bx + 12, by + 24, `800 17px ${MONO}`, "#1b1430");
      K.text("2 MORE ▲", bx + 12, by + 44, `800 15px ${MONO}`, "#ff4a6e");
      // XP
      K.text(
        "+120 XP",
        sx - 60,
        sy - 10,
        `800 16px ${MONO}`,
        "#4cff8a",
        "right",
      );
    },
  },

  {
    id: "life-synth-ride",
    cat: "Fitness",
    /** An indoor-cycling coach: a neon road climbing into a striped sun, the rider's power lit in the sky. */
    draw(g, K) {
      const { w, h } = K;
      const hz = h * 0.56;
      K.fill(
        K.lin(0, 0, 0, hz, [
          [0, "#13042e"],
          [1, "#6b1a6e"],
        ]),
      );
      // the sun with stripes
      const sx = w / 2;
      g.save();
      g.beginPath();
      g.arc(sx, hz - 8, 120, Math.PI, TAU);
      g.clip();
      g.fillStyle = K.lin(0, hz - 130, 0, hz, [
        [0, "#ffe25a"],
        [1, "#ff3d8b"],
      ]);
      g.fillRect(sx - 130, hz - 140, 260, 140);
      g.fillStyle = "#4a1258";
      for (let i = 0; i < 6; i++)
        g.fillRect(sx - 130, hz - 70 + i * 11, 260, 2 + i * 1.3);
      g.restore();
      // the climb: mountains in outline
      const ridge = [];
      for (let x = 0; x <= w; x += 16)
        ridge.push([
          x,
          hz - 30 - Math.abs(Math.sin(x * 0.011)) * 60 - Math.sin(x * 0.04) * 8,
        ]);
      K.path([[0, hz], ...ridge, [w, hz]], null, 1, true, "#1d0636");
      glow(g, 12, "#2ef2ff", () => stroke(g, ridge, "#2ef2ff", 2));
      // floor grid
      g.fillStyle = "#0a0118";
      g.fillRect(0, hz, w, h - hz);
      g.save();
      g.shadowBlur = 8;
      g.shadowColor = "#ff2fd0";
      g.strokeStyle = "#ff2fd0";
      g.lineWidth = 1.6;
      for (let i = -14; i <= 14; i++) {
        g.beginPath();
        g.moveTo(sx + i * 10, hz);
        g.lineTo(sx + i * 120, h + 40);
        g.stroke();
      }
      for (let k = 1; k < 12; k++) {
        const y = hz + (h - hz) * (k / 11) ** 2;
        g.beginPath();
        g.moveTo(0, y);
        g.lineTo(w, y);
        g.stroke();
      }
      g.restore();
      // the road
      g.beginPath();
      g.moveTo(sx - 6, hz);
      g.lineTo(sx + 6, hz);
      g.lineTo(sx + 130, h);
      g.lineTo(sx - 130, h);
      g.closePath();
      g.fillStyle = "rgba(20,0,40,0.85)";
      g.fill();
      glow(g, 12, "#2ef2ff", () => {
        K.path(
          [
            [sx - 6, hz],
            [sx - 130, h],
          ],
          "#2ef2ff",
          2.5,
        );
        K.path(
          [
            [sx + 6, hz],
            [sx + 130, h],
          ],
          "#2ef2ff",
          2.5,
        );
      });
      // rider, from behind, rim-lit
      const ry = h * 0.86;
      g.save();
      g.shadowBlur = 22;
      g.shadowColor = "#2ef2ff";
      K.circle(sx, ry - 60, 46, "rgba(46,242,255,0.18)");
      g.restore();
      g.fillStyle = "#050010";
      K.circle(sx, ry - 92, 16, "#050010");
      g.beginPath();
      g.moveTo(sx - 28, ry - 78);
      g.quadraticCurveTo(sx, ry - 88, sx + 28, ry - 78);
      g.lineTo(sx + 18, ry - 20);
      g.lineTo(sx - 18, ry - 20);
      g.closePath();
      g.fill();
      stroke(
        g,
        [
          [sx - 12, ry - 24],
          [sx - 16, ry + 6],
        ],
        "#050010",
        12,
      );
      stroke(
        g,
        [
          [sx + 12, ry - 24],
          [sx + 10, ry - 2],
        ],
        "#050010",
        12,
      );
      K.box(sx - 4, ry - 10, 8, 50, 4, "#050010");
      g.save();
      g.shadowBlur = 14;
      g.shadowColor = "#ff2fd0";
      g.beginPath();
      g.arc(sx, ry - 92, 17, Math.PI * 1.1, Math.PI * 1.9);
      g.strokeStyle = "#ff8ff0";
      g.lineWidth = 2.5;
      g.stroke();
      g.beginPath();
      g.moveTo(sx - 29, ry - 76);
      g.quadraticCurveTo(sx, ry - 89, sx + 29, ry - 76);
      g.stroke();
      g.restore();
      glow(g, 10, "#ff2fd0", () => K.box(sx - 3, ry - 4, 6, 10, 2, "#ff2fd0"));
      // power HUD
      glow(g, 16, "#2ef2ff", () =>
        K.text("248", 40, 96, `900 64px ${FLEX}`, "#2ef2ff"),
      );
      K.text("WATTS", 44, 118, `700 12px ${MONO}`, "#2ef2ff");
      K.text("GRADE 6%", w - 40, 70, `700 16px ${MONO}`, "#ffe25a", "right");
      K.text(
        "summit in 1.2 km",
        w - 40,
        92,
        `500 13px ${INTER}`,
        "#ffb6f0",
        "right",
      );
      K.text(
        "NEONROLL",
        w - 40,
        h - 20,
        `400 18px ${BEBAS}`,
        "#ff2fd0",
        "right",
      );
    },
  },

  {
    id: "life-chalk-plan",
    cat: "Fitness",
    /** A training planner on a chalkboard: the week sketched in chalk, the agent's chalk still writing Thursday. */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill("#22302a");
      K.fill(
        K.rad(w * 0.4, h * 0.4, 20, 500, [
          [0, "rgba(80,110,95,0.5)"],
          [1, "rgba(0,0,0,0.3)"],
        ]),
      );
      // smudges
      for (let i = 0; i < 12; i++) {
        blob(g, R, R() * w, R() * h, 60 + R() * 80, 20 + R() * 30, 0.5);
        g.fillStyle = "rgba(220,230,220,0.035)";
        g.fill();
      }
      // a chalky stroke: many offset passes
      const chalk = (pts, color, lw) => {
        for (let k = 0; k < 3; k++) {
          g.save();
          g.globalAlpha = 0.45;
          g.translate((R() - 0.5) * 2, (R() - 0.5) * 2);
          stroke(g, pts, color, lw * (0.6 + R() * 0.4));
          g.restore();
        }
      };
      const ctext = (t, x, y, size, color, align = "left") => {
        for (let k = 0; k < 3; k++) {
          g.save();
          g.globalAlpha = 0.5;
          K.text(
            t,
            x + (R() - 0.5) * 1.5,
            y + (R() - 0.5) * 1.5,
            `700 ${size}px ${CAVEAT}`,
            color,
            align,
          );
          g.restore();
        }
      };
      const days = ["Mon", "Tue", "Wed", "Thu", "Fri"];
      const what = ["run 5k", "rest", "upper", "legs!", "swim"];
      days.forEach((d, i) => {
        const x = 40 + i * 120;
        ctext(d, x + 40, 70, 34, "#f4f1e6", "center");
        chalk(
          [
            [x + 10, 82],
            [x + 72, 82],
          ],
          "#f4f1e6",
          2,
        );
        ctext(
          what[i],
          x + 40,
          250,
          26,
          i === 3 ? "#ffd56b" : "#cfe6da",
          "center",
        );
        if (i < 3) {
          chalk(
            [
              [x + 20, 290],
              [x + 34, 306],
              [x + 64, 270],
            ],
            "#9fe3a8",
            4,
          );
        }
      });
      // little chalk figures
      const figs = [
        {
          head: [0, -50],
          neck: [0, -38],
          hip: [4, 0],
          le: [-14, -24],
          lh: [-20, -8],
          re: [16, -28],
          rh: [22, -46],
          lk: [-16, 18],
          lf: [-30, 34],
          rk: [20, 14],
          rf: [26, 36],
        },
        {
          head: [0, -14],
          neck: [6, -6],
          hip: [36, 4],
          le: [10, 10],
          lh: [12, 22],
          re: [20, 6],
          rh: [34, 14],
          lk: [50, 14],
          lf: [64, 22],
          rk: [52, 18],
          rf: [66, 26],
        },
        {
          head: [0, -50],
          neck: [0, -38],
          hip: [0, 0],
          le: [-18, -50],
          lh: [-20, -66],
          re: [18, -50],
          rh: [20, -66],
          lk: [-10, 20],
          lf: [-12, 38],
          rk: [10, 20],
          rf: [12, 38],
        },
        {
          head: [0, -36],
          neck: [0, -24],
          hip: [-4, 6],
          le: [-20, -20],
          lh: [-34, -20],
          re: [20, -20],
          rh: [34, -20],
          lk: [-24, 14],
          lf: [-20, 38],
          rk: [18, 14],
          rf: [16, 38],
        },
        {
          head: [-30, -10],
          neck: [-18, -6],
          hip: [16, 0],
          le: [-30, -20],
          lh: [-46, -24],
          re: [-4, 6],
          rh: [4, 14],
          lk: [32, -4],
          lf: [48, 2],
          rk: [34, 6],
          rf: [50, 10],
        },
      ];
      figs.forEach((f, i) => {
        const j = pose(80 + i * 120, 180, 1.1, f);
        for (let k = 0; k < 2; k++) {
          g.save();
          g.globalAlpha = 0.6;
          g.translate((R() - 0.5) * 2, (R() - 0.5) * 2);
          figure(g, j, i === 3 ? "#ffd56b" : "#f4f1e6", 3.5, 7);
          g.restore();
        }
      });
      // circle around Thursday
      const tx = 40 + 3 * 120 + 40;
      const ring = [];
      for (let a = 0; a <= TAU * 1.08; a += 0.1)
        ring.push([
          tx + Math.cos(a) * (62 + a * 2),
          170 + Math.sin(a) * (108 + a),
        ]);
      chalk(ring, "#ffd56b", 4);
      // the stick of chalk, writing
      const cx = tx + 56;
      const cy = 260;
      g.save();
      g.translate(cx, cy);
      g.rotate(-0.7);
      K.box(0, -7, 60, 14, 4, "#f7f4ea");
      K.box(0, -7, 8, 14, 3, "#ffd56b");
      g.restore();
      glow(g, 20, "#fff2c0", () => K.circle(cx, cy, 4, "#fff"));
      // chalk dust and the tray
      grain(g, K, 500, "rgba(255,255,255,0.12)", 1.6);
      g.fillStyle = "#6b4a2e";
      g.fillRect(0, h - 26, w, 26);
      g.fillStyle = "#86603e";
      g.fillRect(0, h - 26, w, 5);
      K.box(80, h - 34, 40, 10, 4, "#f4f1e6");
      K.box(140, h - 33, 28, 9, 4, "#ffd56b");
      ctext("Coach Slate", w - 30, h - 46, 22, "#cfe6da", "right");
    },
  },

  // ── Sports ──

  {
    id: "life-tennis-serve",
    cat: "Sports",
    /** A tennis coach: a serve broken into motion trails, the ball's path dropping into the box at speed. */
    draw(g, K) {
      const { w, h } = K;
      K.fill("#2c5fb8");
      // court in perspective
      const hz = h * 0.3;
      g.fillStyle = "#c86a3c";
      g.fillRect(0, 0, w, hz);
      g.fillStyle = "#e07a46";
      g.fillRect(0, hz - 30, w, 30);
      g.fillStyle = "#2c5fb8";
      g.beginPath();
      g.moveTo(w * 0.2, hz);
      g.lineTo(w * 0.8, hz);
      g.lineTo(w * 1.2, h);
      g.lineTo(-w * 0.2, h);
      g.closePath();
      g.fill();
      g.fillStyle = "#3f78d6";
      g.fillRect(0, hz, w * 0.2, h);
      g.strokeStyle = "#ffffff";
      g.lineWidth = 3;
      const L = (a, b) => {
        g.beginPath();
        g.moveTo(a[0], a[1]);
        g.lineTo(b[0], b[1]);
        g.stroke();
      };
      L([w * 0.2, hz], [-w * 0.2, h]);
      L([w * 0.8, hz], [w * 1.2, h]);
      L([w * 0.2, hz], [w * 0.8, hz]);
      const sy = hz + (h - hz) * 0.28;
      L([w * 0.2 - 0.28 * w * 0.4, sy], [w * 0.8 + 0.28 * w * 0.4, sy]);
      L([w / 2, hz], [w / 2, sy]);
      // net
      const ny = hz + 2;
      g.fillStyle = "rgba(20,20,30,0.5)";
      g.fillRect(w * 0.16, ny - 24, w * 0.68, 24);
      g.fillStyle = "#fff";
      g.fillRect(w * 0.16, ny - 26, w * 0.68, 4);
      // target box glows
      g.fillStyle = "rgba(220,255,90,0.3)";
      g.beginPath();
      g.moveTo(w * 0.5, hz + 2);
      g.lineTo(w * 0.8 - 6, hz + 2);
      g.lineTo(w * 0.8 + 0.28 * w * 0.4 - 10, sy);
      g.lineTo(w * 0.5, sy);
      g.closePath();
      g.fill();
      // player silhouette in the foreground, right
      const px = w * 0.3;
      const py = h * 0.62;
      // racket trail arcs
      for (let i = 0; i < 9; i++) {
        const a = -2.6 + i * 0.32;
        const rx = px + 10 + Math.cos(a) * 96;
        const ry = py - 110 + Math.sin(a) * 96;
        g.save();
        g.globalAlpha = 0.12 + i * 0.07;
        g.translate(rx, ry);
        g.rotate(a + Math.PI / 2);
        g.beginPath();
        g.ellipse(0, 0, 14, 22, 0, 0, TAU);
        g.strokeStyle = "#dfff5a";
        g.lineWidth = 3;
        g.stroke();
        g.restore();
      }
      g.beginPath();
      g.arc(px + 10, py - 110, 96, -2.6, 0.2);
      g.strokeStyle = "rgba(223,255,90,0.5)";
      g.lineWidth = 10;
      g.stroke();
      const j = pose(px, py, 1, {
        head: [-6, -128],
        neck: [-4, -108],
        hip: [-14, -20],
        le: [20, -150],
        lh: [36, -196],
        re: [-46, -120],
        rh: [-60, -168],
        lk: [-30, 30],
        lf: [-44, 84],
        rk: [16, 26],
        rf: [30, 80],
      });
      figure(g, j, "#0e1a33", 20, 20);
      // racket at the top
      g.save();
      g.translate(j.lh[0] + 10, j.lh[1] - 28);
      g.rotate(0.3);
      g.beginPath();
      g.ellipse(0, 0, 16, 24, 0, 0, TAU);
      g.strokeStyle = "#0e1a33";
      g.lineWidth = 5;
      g.stroke();
      g.restore();
      // ball and path
      const bx = j.lh[0] + 24;
      const by = j.lh[1] - 60;
      g.save();
      g.setLineDash([6, 8]);
      g.beginPath();
      g.moveTo(bx, by);
      g.quadraticCurveTo(w * 0.62, hz - 80, w * 0.68, hz + 30);
      g.strokeStyle = "#dfff5a";
      g.lineWidth = 3;
      g.stroke();
      g.restore();
      glow(g, 24, "#e8ff6a", () => K.circle(bx, by, 11, "#dfff5a"));
      K.circle(w * 0.68, hz + 30, 14, null, "#dfff5a", 3);
      K.circle(w * 0.68, hz + 30, 4, "#dfff5a");
      K.text("187", w - 30, h - 54, `400 80px ${BEBAS}`, "#ffffff", "right");
      K.text(
        "KM/H · FIRST SERVE",
        w - 30,
        h - 34,
        `600 11px ${MONO}`,
        "#dfff5a",
        "right",
      );
      K.text(
        "toss 10 cm further forward",
        w - 30,
        h - 130,
        `700 22px ${CAVEAT}`,
        "#ffffff",
        "right",
      );
      K.text("Ace", 26, 34, `800 18px ${INTER}`, "#fff");
    },
  },

  {
    id: "life-tactics-board",
    cat: "Sports",
    /** A football tactics agent: a magnetic board of the pitch with tokens and the run it is proposing. */
    draw(g, K) {
      const { w, h } = K;
      K.fill("#1f6b3a");
      for (let i = 0; i < 10; i++) {
        g.fillStyle = i % 2 ? "#237541" : "#1f6b3a";
        g.fillRect((i * w) / 10, 0, w / 10, h);
      }
      g.strokeStyle = "rgba(255,255,255,0.85)";
      g.lineWidth = 3;
      g.strokeRect(20, 20, w - 40, h - 40);
      g.beginPath();
      g.moveTo(w / 2, 20);
      g.lineTo(w / 2, h - 20);
      g.stroke();
      K.circle(w / 2, h / 2, 54, null, "rgba(255,255,255,0.85)", 3);
      g.strokeRect(w - 20 - 90, h / 2 - 100, 90, 200);
      g.strokeRect(w - 20 - 34, h / 2 - 46, 34, 92);
      g.strokeRect(20, h / 2 - 100, 90, 200);
      // passing lane cone
      const ball = [w * 0.46, h * 0.6];
      const to = [w * 0.74, h * 0.3];
      g.beginPath();
      g.moveTo(ball[0], ball[1]);
      g.lineTo(to[0] - 30, to[1] - 24);
      g.lineTo(to[0] + 34, to[1] + 22);
      g.closePath();
      g.fillStyle = "rgba(255,230,80,0.25)";
      g.fill();
      const token = (x, y, c, n, ink) => {
        g.save();
        g.shadowColor = "rgba(0,0,0,0.45)";
        g.shadowBlur = 8;
        g.shadowOffsetY = 4;
        K.circle(x, y, 17, c);
        g.restore();
        K.circle(x, y, 17, null, "rgba(0,0,0,0.25)", 2);
        K.circle(x - 5, y - 6, 5, "rgba(255,255,255,0.35)");
        K.text(n, x, y + 5, `800 14px ${INTER}`, ink, "center");
      };
      const us = [
        [0.08, 0.5, "1"],
        [0.22, 0.24, "2"],
        [0.2, 0.44, "4"],
        [0.2, 0.62, "5"],
        [0.24, 0.8, "3"],
        [0.38, 0.4, "6"],
        [0.46, 0.6, "8"],
        [0.4, 0.78, "10"],
        [0.6, 0.2, "7"],
        [0.66, 0.56, "9"],
        [0.6, 0.86, "11"],
      ];
      const them = [
        [0.92, 0.5],
        [0.8, 0.3],
        [0.82, 0.46],
        [0.8, 0.64],
        [0.78, 0.82],
        [0.66, 0.36],
        [0.68, 0.7],
        [0.56, 0.46],
        [0.54, 0.66],
        [0.5, 0.3],
        [0.56, 0.12],
      ];
      for (const [x, y] of them) token(x * w, y * h, "#f4f4f0", "", "#000");
      // proposed runs
      arrow(g, [w * 0.6, h * 0.2], [w * 0.76, h * 0.28], 0.4, "#ffe14d", 5);
      arrow(
        g,
        [w * 0.66, h * 0.56],
        [w * 0.84, h * 0.56],
        -0.25,
        "#ffe14d",
        5,
        [10, 8],
      );
      arrow(
        g,
        [w * 0.6, h * 0.86],
        [w * 0.8, h * 0.72],
        0.2,
        "rgba(255,255,255,0.8)",
        3,
        [6, 6],
      );
      for (const [x, y, n] of us) token(x * w, y * h, "#e23b3b", n, "#fff");
      // the ball
      K.circle(ball[0] + 16, ball[1] + 14, 7, "#fff", "#111", 2);
      // the agent's chalk note
      K.box(28, 28, 210, 54, 10, "rgba(10,30,18,0.82)");
      K.text("Overload the right", 42, 52, `700 15px ${INTER}`, "#ffe14d");
      K.text(
        "7 runs in behind on the 8's look",
        42,
        70,
        `500 11px ${INTER}`,
        "#d8eadc",
      );
      K.text(
        "Formline",
        w - 30,
        h - 30,
        `800 14px ${INTER}`,
        "rgba(255,255,255,0.75)",
        "right",
      );
    },
  },

  {
    id: "life-swim-stroke",
    cat: "Sports",
    /** A swimming coach underwater: a swimmer from the side in caustic light, the arm's pull traced and measured. */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.lin(0, 0, 0, h, [
          [0, "#38d0e0"],
          [0.4, "#0f8fb0"],
          [1, "#033a5c"],
        ]),
      );
      // light rays
      g.save();
      g.globalCompositeOperation = "lighter";
      for (let i = 0; i < 9; i++) {
        const x = R() * w;
        g.beginPath();
        g.moveTo(x, 0);
        g.lineTo(x + 30 + R() * 30, 0);
        g.lineTo(x + 160 + R() * 60, h);
        g.lineTo(x + 90, h);
        g.closePath();
        g.fillStyle = "rgba(160,240,255,0.07)";
        g.fill();
      }
      g.restore();
      // the surface, from below
      g.fillStyle = "rgba(220,250,255,0.5)";
      g.beginPath();
      g.moveTo(0, 0);
      for (let x = 0; x <= w; x += 10)
        g.lineTo(x, 34 + Math.sin(x * 0.05) * 5 + Math.sin(x * 0.13) * 3);
      g.lineTo(w, 0);
      g.fill();
      // caustics on the floor
      g.strokeStyle = "rgba(170,240,255,0.25)";
      g.lineWidth = 2;
      for (let i = 0; i < 40; i++) {
        const x = R() * w;
        const y = h * 0.82 + R() * h * 0.2;
        g.beginPath();
        g.ellipse(x, y, 16 + R() * 20, 5 + R() * 4, R(), 0, TAU);
        g.stroke();
      }
      // lane rope
      for (let x = 0; x < w; x += 22) {
        K.circle(x + 11, 40, 9, (x / 22) % 2 ? "#ff4d4d" : "#ffffff");
      }
      // the swimmer, horizontal
      const sy = h * 0.34;
      const j = {
        head: [w * 0.66, sy + 6],
        neck: [w * 0.62, sy + 8],
        hip: [w * 0.4, sy + 14],
        le: [w * 0.72, sy + 40],
        lh: [w * 0.66, sy + 90],
        re: [w * 0.7, sy - 8],
        rh: [w * 0.8, sy - 4],
        lk: [w * 0.3, sy + 20],
        lf: [w * 0.18, sy + 4],
        rk: [w * 0.3, sy + 8],
        rf: [w * 0.18, sy + 30],
      };
      figure(g, j, "#05243a", 24, 20);
      K.circle(j.head[0] + 2, j.head[1] - 4, 18, "#ffd23f");
      // bubbles
      for (let i = 0; i < 30; i++) {
        const x = j.head[0] - 40 - R() * 300;
        const y = sy - 20 + R() * 60 - (j.head[0] - x) * 0.08;
        K.circle(x, y, 2 + R() * 5, null, "rgba(230,255,255,0.7)", 1.5);
      }
      // the pull path: an S curve
      const path = [];
      for (let t = 0; t <= 1.001; t += 0.05) {
        path.push([
          w * 0.8 - t * 260,
          sy + 10 + Math.sin(t * Math.PI) * 110 + Math.sin(t * TAU) * 22,
        ]);
      }
      g.save();
      g.setLineDash([3, 9]);
      stroke(g, path, "#ffffff", 4);
      g.restore();
      for (let i = 0; i < path.length; i += 4) {
        glow(g, 10, "#fff", () =>
          K.circle(path[i][0], path[i][1], 4, "#ffe86a"),
        );
      }
      // elbow angle
      const e = j.le;
      g.beginPath();
      g.arc(e[0], e[1], 26, -2.4, 1.8);
      g.strokeStyle = "#ffe86a";
      g.lineWidth = 3;
      g.stroke();
      K.box(e[0] + 30, e[1] + 10, 116, 44, 10, "rgba(3,40,64,0.8)");
      K.text("ELBOW", e[0] + 42, e[1] + 27, `700 10px ${MONO}`, "#8fe8ff");
      K.text("104°  high ✓", e[0] + 42, e[1] + 46, `700 15px ${INTER}`, "#fff");
      K.text("Lanes", 26, h - 22, `italic 700 22px ${SERIF}`, "#bff4ff");
      K.text(
        "freestyle · stroke 14",
        w - 26,
        h - 22,
        `500 12px ${MONO}`,
        "#bff4ff",
        "right",
      );
    },
  },

  {
    id: "life-ski-line",
    cat: "Sports",
    /** A ski coach: a slalom slope from above, the agent's ideal line glowing past the skier's own tracks. */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.lin(0, 0, w, h, [
          [0, "#f7fbff"],
          [1, "#d6e6f5"],
        ]),
      );
      // snow shading
      for (let i = 0; i < 18; i++) {
        blob(g, R, R() * w, R() * h, 80 + R() * 100, 30 + R() * 30, 0.4);
        g.fillStyle = "rgba(140,170,210,0.08)";
        g.fill();
      }
      grain(g, K, 600, "rgba(120,150,200,0.15)", 1.5);
      // trees along the sides, from above
      const tree = (x, y, r) => {
        K.circle(x + r * 0.5, y + r * 0.6, r, "rgba(70,90,140,0.25)");
        for (let k = 0; k < 3; k++)
          K.circle(
            x,
            y,
            r * (1 - k * 0.28),
            ["#1f4a3a", "#2c6a4f", "#3b8a62"][k],
          );
        K.circle(x - r * 0.2, y - r * 0.2, r * 0.25, "rgba(255,255,255,0.7)");
      };
      for (let i = 0; i < 16; i++) {
        tree(R() * 90, R() * h, 14 + R() * 10);
        tree(w - R() * 90, R() * h, 14 + R() * 10);
      }
      // the skier's actual tracks: wide, late
      const actual = [];
      const ideal = [];
      for (let t = 0; t <= 1.001; t += 0.02) {
        const y = -20 + t * (h + 40);
        actual.push([w / 2 + Math.sin(t * TAU * 2 + 0.6) * 150, y]);
        ideal.push([w / 2 + Math.sin(t * TAU * 2 + 0.3) * 112, y]);
      }
      for (const off of [-5, 5])
        stroke(
          g,
          actual.map(([x, y]) => [x + off, y]),
          "rgba(120,140,180,0.5)",
          2,
        );
      glow(g, 16, "#ff7a1a", () => stroke(g, ideal, "#ff7a1a", 6));
      // gates
      for (let i = 0; i < 4; i++) {
        const t = 0.125 + i * 0.25;
        const y = -20 + t * (h + 40);
        const x = w / 2 + Math.sin(t * TAU * 2 + 0.3) * 112;
        const side = Math.sin(t * TAU * 2 + 0.3) > 0 ? 1 : -1;
        const c = i % 2 ? "#e2342f" : "#2a5ce0";
        K.circle(x + side * 22 + 4, y + 6, 8, "rgba(60,80,130,0.3)");
        K.box(x + side * 22 - 6, y - 14, 12, 26, 3, c);
      }
      // the skier, small, mid-turn
      const t = 0.58;
      const sx = w / 2 + Math.sin(t * TAU * 2 + 0.6) * 150;
      const sy = -20 + t * (h + 40);
      g.save();
      g.translate(sx, sy);
      g.rotate(-0.5);
      K.box(-4, -22, 4, 44, 2, "#222");
      K.box(6, -22, 4, 44, 2, "#222");
      K.circle(3, 0, 10, "#e2342f");
      K.circle(3, -4, 6, "#ffd23f");
      g.restore();
      // the agent's notes
      K.box(w * 0.62, h * 0.62, 190, 62, 14, "#ffffff");
      K.box(w * 0.62, h * 0.62, 190, 62, 14, null, "#ff7a1a", 2);
      K.text(
        "turn earlier",
        w * 0.62 + 16,
        h * 0.62 + 26,
        `800 17px ${INTER}`,
        "#1a2a44",
      );
      K.text(
        "−0.4 s on this pitch",
        w * 0.62 + 16,
        h * 0.62 + 46,
        `500 12px ${INTER}`,
        "#ff7a1a",
      );
      K.text("FALL LINE", 110, 40, `400 26px ${BEBAS}`, "#1a2a44");
    },
  },

  {
    id: "life-hoop-arcs",
    cat: "Sports",
    /** A shooting coach in a dark gym: three ghost arcs to the hoop, the agent marking the one that drops. */
    draw(g, K) {
      const { w, h } = K;
      K.fill("#0b0a10");
      // spotlight
      g.save();
      g.globalCompositeOperation = "lighter";
      g.beginPath();
      g.moveTo(w * 0.58, 0);
      g.lineTo(w * 0.72, 0);
      g.lineTo(w * 1.05, h);
      g.lineTo(w * 0.15, h);
      g.closePath();
      g.fillStyle = K.lin(0, 0, 0, h, [
        [0, "rgba(255,220,170,0.25)"],
        [1, "rgba(255,200,140,0.05)"],
      ]);
      g.fill();
      g.restore();
      // floor
      const fy = h * 0.8;
      g.fillStyle = K.lin(0, fy, 0, h, [
        [0, "#7a4a22"],
        [1, "#3a210e"],
      ]);
      g.fillRect(0, fy, w, h - fy);
      g.strokeStyle = "rgba(0,0,0,0.25)";
      g.lineWidth = 1;
      for (let x = -200; x < w + 200; x += 26) {
        g.beginPath();
        g.moveTo(x, fy);
        g.lineTo(x + (x - w / 2) * 0.6, h);
        g.stroke();
      }
      K.fill(
        K.rad(w * 0.6, fy + 20, 0, 260, [
          [0, "rgba(255,210,150,0.25)"],
          [1, "rgba(255,210,150,0)"],
        ]),
      );
      // hoop and backboard
      const hx = w * 0.8;
      const hy = h * 0.34;
      K.box(hx + 30, hy - 90, 12, 96, 2, "rgba(255,255,255,0.85)");
      g.fillStyle = "rgba(255,255,255,0.12)";
      g.fillRect(hx + 30, hy - 90, 6, 96);
      g.beginPath();
      g.ellipse(hx - 4, hy, 34, 8, 0, 0, TAU);
      g.strokeStyle = "#ff5a1f";
      g.lineWidth = 5;
      g.stroke();
      g.strokeStyle = "rgba(255,255,255,0.7)";
      g.lineWidth = 1.5;
      for (let i = 0; i <= 6; i++) {
        g.beginPath();
        g.moveTo(hx - 36 + i * 11, hy + 4);
        g.lineTo(hx - 24 + i * 7, hy + 50);
        g.stroke();
      }
      // arcs
      const sx = w * 0.14;
      const sy = h * 0.6;
      const arcs = [
        [hy - 40, "rgba(255,90,90,0.75)", hx - 52, hy + 18],
        [hy - 150, "#5aff9a", hx - 4, hy],
        [hy - 130, "rgba(255,170,90,0.75)", hx + 26, hy - 6],
      ];
      for (const [cy, c, ex, ey] of arcs) {
        const pts = [];
        for (let t = 0; t <= 1.001; t += 0.04) {
          const x = sx + (ex - sx) * t;
          const y = (1 - t) ** 2 * sy + 2 * (1 - t) * t * cy + t * t * ey;
          pts.push([x, y]);
        }
        g.save();
        if (c !== "#5aff9a") g.setLineDash([4, 8]);
        glow(g, c === "#5aff9a" ? 20 : 0, c, () =>
          stroke(g, pts, c, c === "#5aff9a" ? 5 : 3),
        );
        g.restore();
      }
      // the ball at the apex of the good arc
      const bx = sx + (hx - 4 - sx) * 0.5;
      const by = 0.25 * sy + 0.5 * (hy - 150) + 0.25 * hy;
      glow(g, 30, "#ff8a3a", () =>
        K.circle(
          bx,
          by,
          22,
          K.rad(bx - 7, by - 8, 2, 26, [
            [0, "#ffb070"],
            [1, "#d24e12"],
          ]),
        ),
      );
      g.strokeStyle = "#5a1c04";
      g.lineWidth = 2;
      g.beginPath();
      g.arc(bx, by, 22, 0, TAU);
      g.moveTo(bx - 22, by);
      g.lineTo(bx + 22, by);
      g.moveTo(bx, by - 22);
      g.bezierCurveTo(bx - 12, by - 8, bx - 12, by + 8, bx, by + 22);
      g.stroke();
      // the shooter, in a pool of light
      K.fill(
        K.rad(sx, sy + 20, 0, 150, [
          [0, "rgba(255,170,90,0.4)"],
          [1, "rgba(255,170,90,0)"],
        ]),
      );
      const j = pose(sx - 8, sy + 10, 1, {
        head: [0, -30],
        neck: [0, -14],
        hip: [-4, 54],
        le: [14, -36],
        lh: [12, -60],
        re: [-10, -32],
        rh: [6, -60],
        lk: [-12, 88],
        lf: [-14, fy - sy - 14],
        rk: [8, 90],
        rf: [12, fy - sy - 14],
      });
      glow(g, 14, "#ff8a3a", () => figure(g, j, "#140c08", 18, 16));
      K.text("ARC 47°", bx, by - 40, `400 34px ${BEBAS}`, "#5aff9a", "center");
      K.text(
        "swish zone",
        bx,
        by - 72,
        `600 12px ${MONO}`,
        "rgba(90,255,154,0.8)",
        "center",
      );
      K.text(
        "too flat",
        hx - 150,
        hy + 52,
        `600 12px ${MONO}`,
        "rgba(255,90,90,0.9)",
      );
      K.text("Swish", 26, 34, `800 18px ${FLEX}`, "#ff8a3a");
      K.text("12 / 20", 26, 54, `500 12px ${MONO}`, "rgba(255,255,255,0.6)");
    },
  },

  // ── Relationships ──

  {
    id: "life-two-homes",
    cat: "Relationships",
    /** A long-distance family agent: two homes, one in day and one at night, joined by a thread of light. */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.lin(0, 0, w, 0, [
          [0, "#8fd0f5"],
          [0.45, "#f7b98a"],
          [0.6, "#6a4c9a"],
          [1, "#0d1338"],
        ]),
      );
      // stars on the night side
      for (let i = 0; i < 80; i++) {
        const x = w * 0.6 + R() * w * 0.4;
        g.globalAlpha = (x - w * 0.6) / (w * 0.4);
        K.circle(x, R() * h * 0.6, R() < 0.1 ? 1.5 : 0.8, "#fff");
      }
      g.globalAlpha = 1;
      // sun and moon
      glow(g, 40, "#fff0b0", () => K.circle(w * 0.12, h * 0.2, 30, "#fff3c2"));
      K.circle(w * 0.88, h * 0.18, 22, "#f2efe0");
      K.circle(w * 0.88 + 9, h * 0.18 - 5, 19, "#0f1640");
      // the planet's curve
      const R0 = 900;
      const cy = h * 0.75 + R0;
      g.beginPath();
      g.arc(w / 2, cy, R0, 0, TAU);
      g.fillStyle = K.lin(0, 0, w, 0, [
        [0, "#5fbf74"],
        [0.5, "#3c6e6a"],
        [1, "#141c3a"],
      ]);
      g.fill();
      g.beginPath();
      g.arc(w / 2, cy, R0, Math.PI, TAU);
      g.strokeStyle = "rgba(255,255,255,0.35)";
      g.lineWidth = 3;
      g.stroke();
      // a little house on the planet's edge
      const house = (x, night) => {
        const a = Math.atan2(0, 0) + (x - w / 2) / R0;
        const hx = w / 2 + Math.sin(a) * R0;
        const hy = cy - Math.cos(a) * R0;
        g.save();
        g.translate(hx, hy);
        g.rotate(a);
        K.box(-34, -46, 68, 48, 3, night ? "#2a2d58" : "#fff6ea");
        K.path(
          [
            [-42, -44],
            [0, -82],
            [42, -44],
          ],
          null,
          1,
          true,
          night ? "#3d2a5a" : "#e2604a",
        );
        K.box(-8, -24, 16, 26, 2, night ? "#1a1c3a" : "#a0623a");
        const wc = night ? "#ffd56b" : "#9fd2f0";
        if (night) glow(g, 18, "#ffd56b", () => K.box(14, -36, 14, 14, 2, wc));
        else K.box(14, -36, 14, 14, 2, wc);
        K.box(-28, -36, 14, 14, 2, wc);
        g.restore();
        return [hx + Math.sin(a) * 60 + (night ? -10 : 10), hy - 40];
      };
      const a = house(w * 0.2, false);
      const b = house(w * 0.8, true);
      // the thread
      const top = [w / 2, h * 0.08];
      const thread = (lw, c, blur) => {
        g.save();
        g.shadowBlur = blur;
        g.shadowColor = "#ffe2a0";
        g.beginPath();
        g.moveTo(a[0], a[1]);
        g.quadraticCurveTo(top[0], top[1], b[0], b[1]);
        g.strokeStyle = c;
        g.lineWidth = lw;
        g.stroke();
        g.restore();
      };
      thread(10, "rgba(255,226,160,0.3)", 30);
      thread(2.5, "#fff6dc", 12);
      // messages travelling along it
      const along = (t) => {
        const x = (1 - t) ** 2 * a[0] + 2 * (1 - t) * t * top[0] + t * t * b[0];
        const y = (1 - t) ** 2 * a[1] + 2 * (1 - t) * t * top[1] + t * t * b[1];
        return [x, y];
      };
      for (const [t, c] of [
        [0.3, "#ff8aa8"],
        [0.62, "#fff"],
      ]) {
        const [x, y] = along(t);
        glow(g, 20, c, () => K.circle(x, y, 8, c));
      }
      // card from the agent
      const [mx, my] = along(0.5);
      K.box(mx - 110, my + 30, 220, 52, 26, "rgba(15,20,56,0.85)");
      K.text(
        "Grandma's up. 07:10 for her",
        mx,
        my + 52,
        `600 13px ${INTER}`,
        "#fff",
        "center",
      );
      K.text(
        "call before your bedtime?",
        mx,
        my + 70,
        `500 12px ${INTER}`,
        "#ffd56b",
        "center",
      );
      K.text(
        "Lisbon",
        w * 0.2,
        h - 12,
        `700 12px ${MONO}`,
        "rgba(255,255,255,0.8)",
        "center",
      );
      K.text(
        "Auckland",
        w * 0.8,
        h - 12,
        `700 12px ${MONO}`,
        "rgba(255,255,255,0.8)",
        "center",
      );
      K.text("Kinline", 24, 34, `italic 600 18px ${SERIF}`, "#173048");
    },
  },

  {
    id: "life-date-map",
    cat: "Relationships",
    /** A date-night planner: a small illustrated map at dusk, the evening's route lit from stop to stop. */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill("#2b2348");
      // blocks
      for (let x = -20; x < w; x += 74)
        for (let y = -20; y < h; y += 64) {
          const bx = x + (R() - 0.5) * 6;
          const by = y + (R() - 0.5) * 6;
          K.box(bx, by, 62, 52, 6, R() < 0.12 ? "#3b6a4f" : "#3a3060");
          if (R() < 0.5) {
            g.fillStyle = "rgba(255,210,130,0.35)";
            for (let k = 0; k < 4; k++)
              g.fillRect(bx + 8 + R() * 44, by + 8 + R() * 36, 3, 3);
          }
        }
      // river
      g.beginPath();
      g.moveTo(-20, h * 0.78);
      g.bezierCurveTo(w * 0.3, h * 0.58, w * 0.5, h * 1.0, w + 20, h * 0.72);
      g.lineTo(w + 20, h * 0.92);
      g.bezierCurveTo(w * 0.5, h * 1.18, w * 0.3, h * 0.76, -20, h * 0.96);
      g.closePath();
      g.fillStyle = "#1c3b6e";
      g.fill();
      g.strokeStyle = "rgba(140,190,255,0.35)";
      g.lineWidth = 2;
      g.stroke();
      // route
      const stops = [
        [w * 0.14, h * 0.3, "7:00", "ramen", "#ff9a5a"],
        [w * 0.4, h * 0.5, "8:15", "walk", "#9ae6b4"],
        [w * 0.66, h * 0.32, "9:00", "rooftop jazz", "#ffd56b"],
        [w * 0.86, h * 0.62, "10:30", "gelato", "#ff8ac2"],
      ];
      const pts = stops.map((s) => [s[0], s[1]]);
      g.save();
      g.shadowBlur = 20;
      g.shadowColor = "#ffcf6a";
      g.beginPath();
      g.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) {
        const p = pts[i - 1];
        const q = pts[i];
        g.bezierCurveTo(p[0] + 60, p[1], q[0] - 60, q[1], q[0], q[1]);
      }
      g.strokeStyle = "#ffcf6a";
      g.lineWidth = 5;
      g.stroke();
      g.restore();
      for (const [x, y, t, name, c] of stops) {
        g.save();
        g.shadowColor = "rgba(0,0,0,0.5)";
        g.shadowBlur = 10;
        g.shadowOffsetY = 4;
        g.beginPath();
        g.arc(x, y - 30, 20, Math.PI * 0.8, Math.PI * 2.2);
        g.lineTo(x, y);
        g.closePath();
        g.fillStyle = c;
        g.fill();
        g.restore();
        K.circle(x, y - 30, 8, "#2b2348");
        K.text(t, x, y + 22, `800 14px ${INTER}`, "#fff", "center");
        K.text(name, x, y + 40, `700 20px ${CAVEAT}`, c, "center");
      }
      // two little figures walking, at stop 2
      K.circle(w * 0.4 + 30, h * 0.5 - 6, 6, "#ffe3c4");
      K.circle(w * 0.4 + 46, h * 0.5 - 6, 6, "#ffe3c4");
      // header card
      K.box(w - 236, 20, 212, 64, 14, "#fff4e4");
      K.text(
        "Friday, for two",
        w - 220,
        46,
        `italic 600 18px ${SERIF}`,
        "#2b2348",
      );
      K.text(
        "under £80 · rain-proof",
        w - 220,
        68,
        `500 12px ${INTER}`,
        "#a0507a",
      );
      K.text("Evening", 24, h - 22, `italic 600 20px ${SERIF}`, "#ffcf6a");
    },
  },

  {
    id: "life-gift-box",
    cat: "Relationships",
    /** A gift-finding agent: a glossy box bursting open, ideas floating up from it, matched to what she loves. */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.rad(w / 2, h * 0.6, 20, 520, [
          [0, "#ffd6e2"],
          [1, "#e889a9"],
        ]),
      );
      // confetti
      const cc = ["#ffd23f", "#5b7cf7", "#ffffff", "#3fb56b", "#ff5d6c"];
      for (let i = 0; i < 60; i++) {
        g.save();
        g.translate(R() * w, R() * h * 0.8);
        g.rotate(R() * 3);
        g.fillStyle = cc[i % 5];
        g.fillRect(-4, -2, 8, 4);
        g.restore();
      }
      const cx = w / 2;
      const by = h * 0.66;
      // light from the box
      g.save();
      g.globalCompositeOperation = "lighter";
      g.beginPath();
      g.moveTo(cx - 90, by);
      g.lineTo(cx + 90, by);
      g.lineTo(cx + 260, -20);
      g.lineTo(cx - 260, -20);
      g.closePath();
      g.fillStyle = K.lin(0, by, 0, 0, [
        [0, "rgba(255,250,210,0.7)"],
        [1, "rgba(255,250,210,0)"],
      ]);
      g.fill();
      g.restore();
      // box
      g.save();
      g.shadowColor = "rgba(120,30,60,0.5)";
      g.shadowBlur = 30;
      g.shadowOffsetY = 14;
      K.box(
        cx - 100,
        by,
        200,
        130,
        10,
        K.lin(cx - 100, 0, cx + 100, 0, [
          [0, "#3a5be0"],
          [0.5, "#5b7cf7"],
          [1, "#2a44b8"],
        ]),
      );
      g.restore();
      K.box(cx - 100, by, 200, 18, [10, 10, 0, 0], "#1d2f8a");
      K.box(cx - 16, by, 32, 130, 2, "#ffd23f");
      K.box(cx - 10, by, 6, 130, 2, "rgba(255,255,255,0.4)");
      // lid, tipped up and away
      g.save();
      g.translate(cx + 120, by - 60);
      g.rotate(0.35);
      g.shadowColor = "rgba(120,30,60,0.4)";
      g.shadowBlur = 20;
      K.box(
        -108,
        -24,
        216,
        48,
        8,
        K.lin(0, -24, 0, 24, [
          [0, "#7d97ff"],
          [1, "#2a44b8"],
        ]),
      );
      g.restore();
      g.save();
      g.translate(cx + 120, by - 60);
      g.rotate(0.35);
      K.box(-16, -24, 32, 48, 2, "#ffd23f");
      K.box(-102, -20, 204, 6, 3, "rgba(255,255,255,0.4)");
      // bow
      for (const s of [-1, 1]) {
        g.beginPath();
        g.ellipse(s * 22, -36, 24, 13, s * 0.4, 0, TAU);
        g.fillStyle = "#ffd23f";
        g.fill();
      }
      K.circle(0, -30, 9, "#f2b800");
      g.restore();
      // ideas, floating up as rounded tiles with simple icons
      const ideas = [
        [cx - 170, h * 0.36, "#3fb56b", "seed kit"],
        [cx - 40, h * 0.18, "#ff8a3a", "pottery class"],
        [cx + 100, h * 0.3, "#ffffff", "rose book"],
      ];
      for (const [x, y, c, t] of ideas) {
        g.save();
        g.shadowColor = "rgba(120,30,60,0.35)";
        g.shadowBlur = 16;
        g.shadowOffsetY = 6;
        K.box(x - 50, y - 44, 100, 88, 20, "#fff");
        g.restore();
        K.circle(x, y - 10, 22, c === "#ffffff" ? "#ff5d6c" : c);
        K.text(t, x, y + 32, `700 12px ${INTER}`, "#5a2040", "center");
      }
      // icons
      K.path(
        [
          [cx - 170, h * 0.36 + 2],
          [cx - 170, h * 0.36 - 20],
        ],
        "#fff",
        3,
      );
      g.beginPath();
      g.ellipse(cx - 162, h * 0.36 - 18, 8, 4, -0.5, 0, TAU);
      g.fillStyle = "#fff";
      g.fill();
      K.box(cx - 52, h * 0.18 - 20, 24, 22, [2, 2, 10, 10], "#fff");
      K.box(cx + 90, h * 0.3 - 24, 20, 26, 2, "#fff");
      // match note
      K.box(24, h - 86, 220, 60, 14, "#5a2040");
      K.text("For Mum, 60", 40, h - 60, `700 15px ${INTER}`, "#fff");
      K.text(
        "loves her garden, hates clutter",
        40,
        h - 40,
        `500 12px ${INTER}`,
        "#ffc6d8",
      );
      K.text("Ribbon", w - 26, 36, `800 20px ${FLEX}`, "#5a2040", "right");
    },
  },

  {
    id: "life-talk-coach",
    cat: "Relationships",
    /** A conversation coach: two faces in profile, their voices meeting in the middle as interleaved waves. */
    draw(g, K) {
      const { w, h } = K;
      K.fill("#ff7a45");
      g.fillStyle = "#2b3fd6";
      g.fillRect(w / 2, 0, w / 2, h);
      const cy = h * 0.46;
      // faces
      profile(g, w * 0.14, cy, 1.2, 1);
      g.fillStyle = "#5a1d0e";
      g.fill();
      profile(g, w * 0.86, cy, 1.2, -1);
      g.fillStyle = "#0d145a";
      g.fill();
      // waves between them
      const wave = (c, ph, amp, x0, x1) => {
        const pts = [];
        for (let x = x0; x <= x1; x += 3) {
          const t = (x - x0) / (x1 - x0);
          const env = Math.sin(t * Math.PI);
          pts.push([
            x,
            cy +
              Math.sin(x * 0.08 + ph) *
                amp *
                env *
                (0.6 + 0.4 * Math.sin(x * 0.02)),
          ]);
        }
        stroke(g, pts, c, 4);
      };
      wave("#ffd9c8", 0, 50, w * 0.27, w * 0.58);
      wave("#c8d4ff", 1.8, 22, w * 0.42, w * 0.73);
      // the pause
      K.box(w / 2 - 70, cy + 80, 140, 34, 17, "#fff");
      K.text(
        "let them finish",
        w / 2,
        cy + 102,
        `700 14px ${INTER}`,
        "#1a1a2a",
        "center",
      );
      K.path(
        [
          [w / 2, cy + 64],
          [w / 2, cy + 80],
        ],
        "#fff",
        2,
      );
      K.circle(w / 2, cy + 60, 5, "#fff");
      // talk-time bar
      K.box(w / 2 - 140, h - 46, 280, 12, 6, "rgba(255,255,255,0.3)");
      K.box(w / 2 - 140, h - 46, 280 * 0.62, 12, [6, 0, 0, 6], "#ffd9c8");
      K.text("you 62%", w / 2 - 140, h - 54, `600 11px ${MONO}`, "#fff");
      K.text(
        "38% them",
        w / 2 + 140,
        h - 54,
        `600 11px ${MONO}`,
        "#fff",
        "right",
      );
      K.text("HEARD", w / 2, 44, `400 30px ${BEBAS}`, "#fff", "center");
    },
  },
];
