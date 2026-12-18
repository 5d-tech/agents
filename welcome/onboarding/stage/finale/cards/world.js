// The world set: agents for food, travel, fashion, architecture and design,
// plus Welcome's own three interactive scenes (air hockey, the globe and the
// beatmaker), drawn as they look in Welcome.
import { BEBAS, INTER, MONO, SERIF } from "../cardkit.js";

const TAU = Math.PI * 2;
const lerp = (a, b, t) => a + (b - a) * t;
const CAVEAT = "Caveat, cursive";

function ell(g, x, y, rx, ry, fill, stroke, lw = 1, rot = 0) {
  g.beginPath();
  g.ellipse(x, y, Math.max(rx, 0.01), Math.max(ry, 0.01), rot, 0, TAU);
  if (fill) {
    g.fillStyle = fill;
    g.fill();
  }
  if (stroke) {
    g.strokeStyle = stroke;
    g.lineWidth = lw;
    g.stroke();
  }
}

function poly(g, pts) {
  g.beginPath();
  pts.forEach(([x, y], i) => {
    if (i) g.lineTo(x, y);
    else g.moveTo(x, y);
  });
  g.closePath();
}

function glowOn(g, color, blur) {
  g.shadowColor = color;
  g.shadowBlur = blur;
}

// A point inside a quad [tl, tr, br, bl], at u across and v down.
function quadPt(q, u, v) {
  const tx = lerp(q[0][0], q[1][0], u);
  const ty = lerp(q[0][1], q[1][1], u);
  const bx = lerp(q[3][0], q[2][0], u);
  const by = lerp(q[3][1], q[2][1], u);
  return [lerp(tx, bx, v), lerp(ty, by, v)];
}
function quadCell(q, u0, v0, u1, v1) {
  return [
    quadPt(q, u0, v0),
    quadPt(q, u1, v0),
    quadPt(q, u1, v1),
    quadPt(q, u0, v1),
  ];
}

// Isometric projection around (ox, oy), s pixels to a unit.
function iso(ox, oy, s) {
  return (x, y, z = 0) => [
    ox + (x - y) * 0.866 * s,
    oy + (x + y) * 0.5 * s - z * s,
  ];
}
// The three visible faces of an iso box: top, left (y = y1), right (x = x1).
function isoBox(g, P, x0, y0, z0, x1, y1, z1, top, left, right) {
  poly(g, [P(x0, y1, z0), P(x1, y1, z0), P(x1, y1, z1), P(x0, y1, z1)]);
  g.fillStyle = left;
  g.fill();
  poly(g, [P(x1, y0, z0), P(x1, y1, z0), P(x1, y1, z1), P(x1, y0, z1)]);
  g.fillStyle = right;
  g.fill();
  poly(g, [P(x0, y0, z1), P(x1, y0, z1), P(x1, y1, z1), P(x0, y1, z1)]);
  g.fillStyle = top;
  g.fill();
}

// The convex hull of a few points (monotone chain), for cast shadows.
function hull(pts) {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [];
  for (const q of p) {
    while (
      lo.length >= 2 &&
      cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0
    )
      lo.pop();
    lo.push(q);
  }
  const up = [];
  for (const q of p.reverse()) {
    while (
      up.length >= 2 &&
      cross(up[up.length - 2], up[up.length - 1], q) <= 0
    )
      up.pop();
    up.push(q);
  }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}

function arrowHead(g, x, y, ang, size, color) {
  g.beginPath();
  g.moveTo(x, y);
  g.lineTo(x - Math.cos(ang - 0.45) * size, y - Math.sin(ang - 0.45) * size);
  g.lineTo(x - Math.cos(ang + 0.45) * size, y - Math.sin(ang + 0.45) * size);
  g.closePath();
  g.fillStyle = color;
  g.fill();
}

function bezPt(p0, p1, p2, p3, t) {
  const u = 1 - t;
  return [
    u * u * u * p0[0] +
      3 * u * u * t * p1[0] +
      3 * u * t * t * p2[0] +
      t * t * t * p3[0],
    u * u * u * p0[1] +
      3 * u * u * t * p1[1] +
      3 * u * t * t * p2[1] +
      t * t * t * p3[1],
  ];
}

// A 5 by 7 dot-matrix face, for the globe's place name.
const DOTS = {
  K: ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
  Y: ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
  O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
};
function dotText(g, str, x, y, step, r, color) {
  g.fillStyle = color;
  let cx = x;
  for (const ch of str) {
    const rows = DOTS[ch];
    if (rows) {
      rows.forEach((row, j) => {
        for (let i = 0; i < 5; i++) {
          if (row[i] === "1") {
            g.beginPath();
            g.arc(cx + i * step, y + j * step, r, 0, TAU);
            g.fill();
          }
        }
      });
    }
    cx += step * 6;
  }
}

export default [
  // ── Welcome's own scenes ──

  {
    id: "world-hockey",
    cat: "Gaming",
    /** Welcome's air hockey: the table from the player's end, the agent's predicted bank shot */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.lin(0, 0, 0, h, [
          [0, "#021416"],
          [0.5, "#06302e"],
          [1, "#021a19"],
        ]),
      );
      g.lineWidth = 1.4;
      for (let k = 0; k < 9; k++) {
        g.strokeStyle = `rgba(42,214,160,${0.05 + 0.03 * (k % 3)})`;
        g.beginPath();
        for (let x = -10; x <= w + 10; x += 10) {
          const y =
            h * 0.06 +
            k * h * 0.11 +
            Math.sin(x * 0.018 + k * 1.3) * 7 +
            Math.sin(x * 0.007 + k) * 5;
          x === -10 ? g.moveTo(x, y) : g.lineTo(x, y);
        }
        g.stroke();
      }
      for (let i = 0; i < 70; i++) {
        K.circle(
          R() * w,
          R() * h * 0.6,
          0.4 + R() * 1.1,
          `rgba(210,255,240,${0.25 + R() * 0.6})`,
        );
      }
      // the table, in perspective: x across (-1..1), z along (0 near .. L far)
      const y0 = h * 0.17;
      const y1 = h * 1.02;
      const yh = -h * 0.55;
      const k = (w * 0.17) / (y0 - yh);
      const L = 2.2;
      const a0 = 1 / (y1 - yh);
      const a1 = 1 / (y0 - yh);
      const P = (x, z) => {
        const y = yh + 1 / lerp(a0, a1, z / L);
        return [w / 2 + x * k * (y - yh), y, k * (y - yh)];
      };
      const quad = (x0, x1) =>
        [P(x0, 0), P(x1, 0), P(x1, L), P(x0, L)].map(([x, y]) => [x, y]);
      // rail body and halo
      const outer = [
        P(-1.12, -0.1),
        P(1.12, -0.1),
        P(1.12, L + 0.1),
        P(-1.12, L + 0.1),
      ];
      g.save();
      glowOn(g, "rgba(42,214,160,0.55)", 50);
      poly(g, outer);
      g.fillStyle = "#0c2a22";
      g.fill();
      g.restore();
      // the surface
      const surf = quad(-1, 1);
      poly(g, surf);
      g.fillStyle = K.lin(0, y0, 0, h, [
        [0, "#0b241c"],
        [1, "#06130f"],
      ]);
      g.fill();
      const [px, py, ps] = P(0.38, 1.2);
      g.save();
      poly(g, surf);
      g.clip();
      g.fillStyle = K.rad(px, py, 0, ps * 1.2, [
        [0, "rgba(160,255,210,0.28)"],
        [1, "rgba(160,255,210,0)"],
      ]);
      g.fillRect(0, 0, w, h);
      // air holes
      g.fillStyle = "rgba(120,255,200,0.12)";
      for (let zi = 1; zi < 22; zi++) {
        for (let xi = -9; xi <= 9; xi++) {
          const [hx, hy, hs] = P(xi / 10, (zi / 22) * L);
          g.fillRect(hx, hy, hs * 0.012 + 0.4, hs * 0.008 + 0.4);
        }
      }
      // markings
      g.strokeStyle = "rgba(42,214,160,0.45)";
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(...P(-1, L / 2).slice(0, 2));
      g.lineTo(...P(1, L / 2).slice(0, 2));
      g.stroke();
      const ring = (cz, r, a0r, a1r) => {
        g.beginPath();
        for (let i = 0; i <= 48; i++) {
          const a = lerp(a0r, a1r, i / 48);
          const [x, y] = P(Math.cos(a) * r, cz + Math.sin(a) * r);
          i ? g.lineTo(x, y) : g.moveTo(x, y);
        }
        g.stroke();
      };
      ring(L / 2, 0.34, 0, TAU);
      ring(L, 0.42, Math.PI, TAU);
      ring(0, 0.42, 0, Math.PI);
      g.restore();
      // glowing rails
      g.save();
      glowOn(g, "#2ad6a0", 22);
      poly(g, surf);
      g.strokeStyle = "#2ad6a0";
      g.lineWidth = 5;
      g.stroke();
      g.restore();
      poly(g, surf);
      g.strokeStyle = "#b8ffe6";
      g.lineWidth = 1.2;
      g.stroke();
      poly(
        g,
        outer.map(([x, y]) => [x, y]),
      );
      g.strokeStyle = "rgba(42,214,160,0.5)";
      g.lineWidth = 1.5;
      g.stroke();
      // far goal slot
      g.lineCap = "round";
      g.strokeStyle = "#010806";
      g.lineWidth = 6;
      g.beginPath();
      g.moveTo(...P(-0.32, L + 0.04).slice(0, 2));
      g.lineTo(...P(0.32, L + 0.04).slice(0, 2));
      g.stroke();
      // a mallet: a shadowed cylinder with a knob
      const mallet = (x, z, r, top, side, glowC) => {
        const [mx, my, s] = P(x, z);
        const rx = r * s;
        const ry = rx * 0.42;
        const hgt = rx * 0.35;
        ell(
          g,
          mx + rx * 0.15,
          my + ry * 0.4,
          rx * 1.15,
          ry * 1.1,
          "rgba(0,0,0,0.45)",
        );
        g.save();
        glowOn(g, glowC, rx * 1.2);
        ell(g, mx, my, rx, ry, side);
        g.restore();
        g.fillStyle = side;
        g.fillRect(mx - rx, my - hgt, rx * 2, hgt);
        ell(g, mx, my - hgt, rx, ry, top);
        ell(
          g,
          mx,
          my - hgt,
          rx * 0.72,
          ry * 0.72,
          null,
          "rgba(255,255,255,0.35)",
          1.2,
        );
        // knob
        const kr = rx * 0.38;
        const kh = rx * 0.55;
        g.fillStyle = side;
        g.fillRect(mx - kr, my - hgt - kh, kr * 2, kh);
        ell(g, mx, my - hgt, kr, kr * 0.42, side);
        ell(g, mx, my - hgt - kh, kr, kr * 0.42, top);
        ell(
          g,
          mx - kr * 0.3,
          my - hgt - kh - kr * 0.1,
          kr * 0.4,
          kr * 0.15,
          "rgba(255,255,255,0.7)",
        );
      };
      mallet(-0.18, 1.95, 0.15, "#6fb2ff", "#1d58c9", "rgba(60,140,255,0.9)");
      // the puck's trail and the agent's predicted bank shot
      const trail = [
        [-0.05, 0.55],
        [0.1, 0.8],
        [0.25, 1.02],
      ];
      trail.forEach(([tx, tz], i) => {
        const [x, y, s] = P(tx, tz);
        ell(
          g,
          x,
          y,
          s * 0.09,
          s * 0.04,
          `rgba(170,255,215,${0.08 + i * 0.07})`,
        );
      });
      const shot = [
        [0.38, 1.2],
        [1, 1.68],
        [0.05, L],
      ];
      g.save();
      g.setLineDash([7, 7]);
      g.strokeStyle = "rgba(190,255,225,0.85)";
      g.lineWidth = 2;
      glowOn(g, "#2ad6a0", 8);
      g.beginPath();
      shot.forEach(([sx, sz], i) => {
        const [x, y] = P(sx, sz);
        i ? g.lineTo(x, y) : g.moveTo(x, y);
      });
      g.stroke();
      g.restore();
      const [bx, by] = P(1, 1.68);
      K.circle(bx, by, 4, "#dfffee");
      K.text(
        "BANK 34°",
        bx - 10,
        by - 12,
        `600 10px ${MONO}`,
        "rgba(200,255,230,0.85)",
        "right",
      );
      const [gx, gy, gs] = P(0.05, L);
      ell(g, gx, gy, gs * 0.12, gs * 0.05, null, "rgba(220,255,240,0.9)", 1.5);
      // the puck: a soft glowing blob with rings
      for (let i = 3; i >= 1; i--) {
        ell(
          g,
          px,
          py,
          ps * 0.13 * (1 + i * 0.7),
          ps * 0.058 * (1 + i * 0.7),
          null,
          `rgba(170,255,215,${0.42 - i * 0.1})`,
          1.4,
        );
      }
      g.fillStyle = K.rad(px, py, 0, ps * 0.32, [
        [0, "rgba(200,255,225,0.55)"],
        [1, "rgba(200,255,225,0)"],
      ]);
      g.fillRect(px - ps * 0.4, py - ps * 0.4, ps * 0.8, ps * 0.8);
      g.save();
      glowOn(g, "#b8ffd8", 24);
      g.beginPath();
      for (let i = 0; i <= 24; i++) {
        const a = (i / 24) * TAU;
        const rr = 1 + Math.sin(a * 3 + 1) * 0.08 + Math.sin(a * 5) * 0.05;
        const x = px + Math.cos(a) * ps * 0.13 * rr;
        const y = py - ps * 0.012 + Math.sin(a) * ps * 0.062 * rr;
        i ? g.lineTo(x, y) : g.moveTo(x, y);
      }
      g.fillStyle = K.rad(px - ps * 0.03, py - ps * 0.03, 0, ps * 0.1, [
        [0, "#f6fff9"],
        [0.6, "#c4ffdf"],
        [1, "#7fe8b8"],
      ]);
      g.fill();
      g.restore();
      // the player's mallet, near
      mallet(-0.12, 0.3, 0.17, "#8dffd6", "#17a87c", "rgba(42,214,160,0.95)");
      // score
      K.text(
        "3",
        w / 2 - 22,
        h * 0.1,
        `400 30px ${BEBAS}`,
        "#2ad6a0",
        "center",
      );
      K.text(
        "2",
        w / 2 + 22,
        h * 0.1,
        `400 30px ${BEBAS}`,
        "#6fb2ff",
        "center",
      );
      K.circle(w / 2, h * 0.1 - 10, 2, "rgba(220,255,240,0.6)");
    },
  },

  {
    id: "world-globe",
    cat: "Travel",
    /** Welcome's globe explorer: a dotted globe, a beam on one place, the glass card about it */
    draw(g, K) {
      const { w, h, R } = K;
      const cx = w * 0.35;
      const cy = h * 0.53;
      const r = Math.min(h * 0.41, 168);
      K.fill(
        K.rad(cx, cy, 0, w * 0.85, [
          [0, "#1d0c3a"],
          [0.45, "#0d0624"],
          [1, "#04020b"],
        ]),
      );
      for (let i = 0; i < 140; i++) {
        K.circle(
          R() * w,
          R() * h,
          R() * 0.9 + 0.3,
          `rgba(220,210,255,${0.15 + R() * 0.6})`,
        );
      }
      K.circle(
        cx,
        cy,
        r * 1.3,
        K.rad(cx, cy, r * 0.85, r * 1.3, [
          [0, "rgba(150,90,255,0.4)"],
          [1, "rgba(150,90,255,0)"],
        ]),
      );
      K.circle(
        cx,
        cy,
        r,
        K.rad(cx - r * 0.35, cy - r * 0.35, 0, r * 1.1, [
          [0, "#1e1856"],
          [1, "#07051a"],
        ]),
      );
      const N = 5200;
      const ga = Math.PI * (3 - Math.sqrt(5));
      const rot = 2.2;
      const tilt = 0.4;
      for (let i = 0; i < N; i++) {
        const yy = Math.max(
          -1,
          Math.min(1, 1 - (2 * (i + 0.5)) / N + (R() - 0.5) * 0.03),
        );
        const rr = Math.sqrt(1 - yy * yy);
        const th = i * ga + ((R() - 0.5) * 0.05) / Math.max(rr, 0.2);
        const x = rr * Math.cos(th);
        const z = rr * Math.sin(th);
        const x2 = x * Math.cos(rot) + z * Math.sin(rot);
        const z2 = -x * Math.sin(rot) + z * Math.cos(rot);
        const y3 = yy * Math.cos(tilt) - z2 * Math.sin(tilt);
        const z3 = yy * Math.sin(tilt) + z2 * Math.cos(tilt);
        if (z3 < 0.02) continue;
        const sx = cx + x2 * r;
        const sy = cy - y3 * r;
        const n =
          Math.sin(2.1 * x + 0.4) +
          Math.sin(2.7 * yy + 1.1) +
          Math.sin(2.3 * z + 2.0) +
          0.6 * Math.sin(4.3 * x + 3.1 * yy) +
          0.5 * Math.sin(3.7 * z - 4.1 * yy + 0.7) +
          0.3 * Math.sin(9 * x + 7 * z);
        const land = n > 0.55 && Math.abs(yy) < 0.92;
        const hue = 210 + (x2 + 1) * 38 + yy * 10;
        if (land) {
          g.fillStyle = `hsla(${hue},95%,${62 + z3 * 18}%,${0.55 + 0.45 * z3})`;
          g.beginPath();
          g.arc(sx, sy, 1.2 + 1.1 * z3, 0, TAU);
          g.fill();
        } else {
          g.fillStyle = `hsla(${hue},85%,60%,${0.2 + 0.3 * z3})`;
          g.fillRect(sx - 0.7, sy - 0.7, 1.4, 1.4);
        }
      }
      g.save();
      glowOn(g, "#a070ff", 18);
      K.circle(cx, cy, r, null, "rgba(190,150,255,0.95)", 1.6);
      g.restore();
      // the beam on the marked place
      const bx = cx + r * 0.3;
      const by = cy - r * 0.12;
      g.save();
      g.globalCompositeOperation = "lighter";
      g.fillStyle = K.lin(0, by, 0, 0, [
        [0, "rgba(200,170,255,0.45)"],
        [1, "rgba(200,170,255,0)"],
      ]);
      g.fillRect(bx - 12, 0, 24, by);
      g.fillStyle = K.lin(0, by, 0, 0, [
        [0, "rgba(255,255,255,1)"],
        [0.6, "rgba(220,190,255,0.5)"],
        [1, "rgba(220,190,255,0)"],
      ]);
      g.fillRect(bx - 1.5, 0, 3, by);
      g.restore();
      for (let i = 1; i <= 3; i++) {
        ell(
          g,
          bx,
          by,
          6 * i,
          2.6 * i,
          null,
          `rgba(230,210,255,${0.9 - i * 0.22})`,
          1.2,
        );
      }
      g.save();
      glowOn(g, "#fff", 14);
      K.circle(bx, by, 3.2, "#fff");
      g.restore();
      // the glass card
      const pw = w * 0.32;
      const px = w - pw - w * 0.035;
      const py = h * 0.13;
      const ph = h * 0.74;
      g.save();
      glowOn(g, "rgba(0,0,0,0.5)", 30);
      K.box(px, py, pw, ph, 18, "rgba(40,24,80,0.45)");
      g.restore();
      K.box(
        px,
        py,
        pw,
        ph,
        18,
        K.lin(px, py, px + pw, py + ph, [
          [0, "rgba(255,255,255,0.16)"],
          [0.5, "rgba(255,255,255,0.05)"],
          [1, "rgba(255,255,255,0.1)"],
        ]),
        "rgba(225,205,255,0.35)",
        1.2,
      );
      const ix = px + 16;
      K.circle(ix + 4, py + 22, 3.5, "#c79bff");
      K.text(
        "NOW EXPLORING",
        ix + 13,
        py + 25.5,
        `600 8.5px ${MONO}`,
        "rgba(220,200,255,0.8)",
      );
      dotText(g, "KYOTO", ix, py + 40, (pw - 32) / 29, 1.55, "#efe6ff");
      K.text(
        "35.01° N  135.77° E",
        ix,
        py + 92,
        `500 8.5px ${MONO}`,
        "rgba(200,180,255,0.7)",
      );
      // a painted view of the place
      const vy = py + 102;
      const vw = pw - 32;
      const vh = ph * 0.42;
      g.save();
      K.rr(ix, vy, vw, vh, 10);
      g.clip();
      g.fillStyle = K.lin(0, vy, 0, vy + vh, [
        [0, "#5a3bc4"],
        [0.5, "#ff7aa8"],
        [1, "#ffcf8a"],
      ]);
      g.fillRect(ix, vy, vw, vh);
      K.circle(ix + vw * 0.7, vy + vh * 0.55, 13, "rgba(255,240,200,0.95)");
      g.fillStyle = "rgba(110,50,140,0.55)";
      g.beginPath();
      g.moveTo(ix, vy + vh * 0.7);
      for (let x = 0; x <= vw; x += 6)
        g.lineTo(ix + x, vy + vh * (0.62 + Math.sin(x * 0.05) * 0.06));
      g.lineTo(ix + vw, vy + vh);
      g.lineTo(ix, vy + vh);
      g.fill();
      // a pagoda
      const pgx = ix + vw * 0.34;
      g.fillStyle = "#2a1238";
      for (let t = 0; t < 5; t++) {
        const ty = vy + vh * (0.88 - t * 0.13);
        const tw = 34 - t * 5;
        g.beginPath();
        g.moveTo(pgx - tw / 2 - 4, ty - 4);
        g.quadraticCurveTo(pgx, ty - 9, pgx + tw / 2 + 4, ty - 4);
        g.lineTo(pgx + tw / 2 - 2, ty - 1);
        g.lineTo(pgx - tw / 2 + 2, ty - 1);
        g.fill();
        g.fillRect(pgx - tw / 2 + 5, ty - 1, tw - 10, vh * 0.13 - 3);
      }
      g.fillRect(pgx - 1, vy + vh * 0.2, 2, vh * 0.16);
      g.fillStyle = "#1c0c28";
      for (let i = 0; i < 9; i++) {
        K.circle(
          ix + i * (vw / 8),
          vy + vh * (0.98 - R() * 0.06),
          9 + R() * 8,
          "#1c0c28",
        );
      }
      g.restore();
      K.lines(ix, vy + vh + 14, vw, 3, 9, "rgba(225,210,255,0.35)", 3);
      let cxp = ix;
      for (const tag of ["Temples", "Tea", "Autumn"]) {
        g.font = `600 9px ${INTER}`;
        const tw = g.measureText(tag).width + 14;
        K.box(
          cxp,
          vy + vh + 46,
          tw,
          17,
          8.5,
          "rgba(170,120,255,0.25)",
          "rgba(200,170,255,0.5)",
        );
        K.text(
          tag,
          cxp + tw / 2,
          vy + vh + 57.5,
          `600 9px ${INTER}`,
          "#efe6ff",
          "center",
        );
        cxp += tw + 6;
      }
    },
  },

  {
    id: "world-beatmaker",
    cat: "Music",
    /** Welcome's beatmaker: the chrome and holographic console on a sunset floor, pads lit, Amplify glowing */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.lin(0, 0, 0, h, [
          [0, "#3a1670"],
          [0.32, "#a43a9e"],
          [0.58, "#ff6a8a"],
          [0.8, "#ffb05e"],
          [1, "#ffdc8a"],
        ]),
      );
      // the sunset floor's grid
      g.strokeStyle = "rgba(255,240,220,0.22)";
      g.lineWidth = 1;
      for (let i = -12; i <= 12; i++) {
        g.beginPath();
        g.moveTo(w / 2 + i * 14, h * 0.45);
        g.lineTo(w / 2 + i * 90, h);
        g.stroke();
      }
      for (let j = 0; j < 8; j++) {
        const y = h * 0.45 + (j / 8) ** 1.8 * h * 0.55;
        g.beginPath();
        g.moveTo(0, y);
        g.lineTo(w, y);
        g.stroke();
      }
      // colour splashes
      const splash = (x, y, r, col) => {
        g.save();
        g.globalAlpha = 0.85;
        g.fillStyle = col;
        g.beginPath();
        for (let i = 0; i <= 40; i++) {
          const a = (i / 40) * TAU;
          const rr =
            r *
            (0.75 + 0.35 * Math.abs(Math.sin(a * 4 + x))) *
            (0.9 + R() * 0.15);
          i
            ? g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr)
            : g.moveTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
        }
        g.fill();
        for (let i = 0; i < 12; i++) {
          const a = R() * TAU;
          const d = r * (1.2 + R() * 1.1);
          K.circle(
            x + Math.cos(a) * d,
            y + Math.sin(a) * d,
            2 + R() * r * 0.12,
            col,
          );
        }
        g.restore();
      };
      splash(w * 0.06, h * 0.14, 42, "#22e6ff");
      splash(w * 0.95, h * 0.3, 50, "#ff2d8a");
      splash(w * 0.9, h * 0.94, 46, "#ffe14a");
      splash(w * 0.08, h * 0.9, 36, "#a6ff2a");
      // the console, seen a little from above
      const q = [
        [w * 0.15, h * 0.13],
        [w * 0.85, h * 0.13],
        [w * 0.95, h * 0.78],
        [w * 0.05, h * 0.78],
      ];
      const fd = h * 0.065;
      g.save();
      glowOn(g, "rgba(70,0,80,0.55)", 40);
      g.shadowOffsetY = 18;
      poly(g, [q[3], q[2], [q[2][0], q[2][1] + fd], [q[3][0], q[3][1] + fd]]);
      g.fillStyle = "#6a5f88";
      g.fill();
      g.restore();
      poly(g, [q[3], q[2], [q[2][0], q[2][1] + fd], [q[3][0], q[3][1] + fd]]);
      g.fillStyle = K.lin(0, q[3][1], 0, q[3][1] + fd, [
        [0, "#f6f2ff"],
        [0.4, "#9d95bd"],
        [1, "#4c4468"],
      ]);
      g.fill();
      poly(g, q);
      g.fillStyle = K.lin(0, q[0][1], 0, q[3][1], [
        [0, "#fbf9ff"],
        [0.25, "#c3bcdb"],
        [0.5, "#eeeaf9"],
        [0.75, "#a29bbd"],
        [1, "#e2dcf0"],
      ]);
      g.fill();
      // holographic sheen
      g.save();
      poly(g, q);
      g.clip();
      g.globalAlpha = 0.42;
      g.fillStyle = K.lin(q[0][0], q[0][1], q[2][0], q[2][1], [
        [0, "#ff7ad9"],
        [0.25, "#7ae8ff"],
        [0.5, "#fff17a"],
        [0.75, "#b77aff"],
        [1, "#7affc4"],
      ]);
      g.fillRect(0, 0, w, h);
      g.restore();
      poly(g, q);
      g.strokeStyle = "rgba(255,255,255,0.9)";
      g.lineWidth = 1.5;
      g.stroke();
      // the pad well
      poly(g, quadCell(q, 0.04, 0.07, 0.96, 0.68));
      g.fillStyle = "rgba(24,10,44,0.9)";
      g.fill();
      const cols = ["#ff2d8a", "#ff7a1a", "#ffd21a", "#a6ff2a", "#22e6ff"];
      const pats = [
        "x...x...x...x.x.",
        "....x.......x...",
        "x.x.x.x.x.x.x.xx",
        "..x...x..x....x.",
        "x..x..x...x.x...",
      ];
      for (let r = 0; r < 5; r++) {
        for (let c = 0; c < 16; c++) {
          const u0 = 0.06 + (c / 16) * 0.88;
          const u1 = u0 + 0.88 / 16 - 0.007;
          const v0 = 0.1 + (r / 5) * 0.55;
          const v1 = v0 + 0.55 / 5 - 0.022;
          const cell = quadCell(q, u0, v0, u1, v1);
          const lit = pats[r][c] === "x";
          poly(g, cell);
          if (lit) {
            g.save();
            glowOn(g, cols[r], 14);
            g.fillStyle = cols[r];
            g.fill();
            g.restore();
            poly(g, quadCell(q, u0 + 0.004, v0 + 0.008, u1 - 0.004, v0 + 0.03));
            g.fillStyle = "rgba(255,255,255,0.55)";
            g.fill();
          } else {
            g.fillStyle = `${cols[r]}26`;
            g.fill();
            g.strokeStyle = "rgba(255,255,255,0.09)";
            g.lineWidth = 1;
            g.stroke();
          }
        }
      }
      // the playhead
      poly(
        g,
        quadCell(
          q,
          0.06 + (6 / 16) * 0.88 - 0.004,
          0.08,
          0.06 + (7 / 16) * 0.88 - 0.003,
          0.66,
        ),
      );
      g.fillStyle = "rgba(255,255,255,0.22)";
      g.fill();
      // knobs and a slider
      for (let i = 0; i < 3; i++) {
        const [kx, ky] = quadPt(q, 0.1 + i * 0.075, 0.84);
        ell(g, kx, ky + 3, 15, 9, "rgba(60,30,80,0.35)");
        ell(
          g,
          kx,
          ky,
          15,
          9,
          K.lin(kx - 15, ky - 9, kx + 15, ky + 9, [
            [0, "#ffffff"],
            [1, "#8a82ab"],
          ]),
          "rgba(255,255,255,0.8)",
        );
        const a = -2 + i * 1.3;
        K.path(
          [
            [kx, ky],
            [kx + Math.cos(a) * 11, ky + Math.sin(a) * 6.5],
          ],
          cols[i],
          2.5,
        );
      }
      const [s0x, s0y] = quadPt(q, 0.76, 0.84);
      const [s1x] = quadPt(q, 0.92, 0.84);
      K.box(s0x, s0y - 3, s1x - s0x, 6, 3, "rgba(40,20,70,0.6)");
      K.box(
        s0x,
        s0y - 3,
        (s1x - s0x) * 0.7,
        6,
        3,
        K.lin(s0x, 0, s1x, 0, [
          [0, "#22e6ff"],
          [1, "#ff2d8a"],
        ]),
      );
      K.circle(s0x + (s1x - s0x) * 0.7, s0y, 8, "#fff", "rgba(80,40,120,0.4)");
      // Amplify
      const [ax0, ay0] = quadPt(q, 0.33, 0.75);
      const [ax1, ay1] = quadPt(q, 0.67, 0.93);
      g.save();
      glowOn(g, "#ff3fa0", 36);
      K.box(
        ax0,
        ay0,
        ax1 - ax0,
        ay1 - ay0,
        (ay1 - ay0) / 2,
        K.lin(ax0, 0, ax1, 0, [
          [0, "#ff2d8a"],
          [0.55, "#ff7a1a"],
          [1, "#ffd21a"],
        ]),
      );
      g.restore();
      K.box(
        ax0 + 6,
        ay0 + 3,
        ax1 - ax0 - 12,
        (ay1 - ay0) * 0.4,
        (ay1 - ay0) * 0.2,
        "rgba(255,255,255,0.3)",
      );
      K.box(
        ax0,
        ay0,
        ax1 - ax0,
        ay1 - ay0,
        (ay1 - ay0) / 2,
        null,
        "rgba(255,255,255,0.85)",
        1.5,
      );
      K.text(
        "✦ Amplify",
        (ax0 + ax1) / 2,
        (ay0 + ay1) / 2 + 1,
        `800 ${Math.round((ay1 - ay0) * 0.5)}px ${INTER}`,
        "#fff",
        "center",
        "middle",
      );
    },
  },
  // ── Food ──

  {
    id: "world-spice-plumes",
    cat: "Food",
    /** A spice-blending agent: plumes of coloured powder streaming into one bowl, the ratios called out */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.rad(w / 2, h * 0.8, 10, w * 0.8, [
          [0, "#3a1a0a"],
          [0.5, "#150904"],
          [1, "#050201"],
        ]),
      );
      const bx = w / 2;
      const by = h * 0.8;
      const gauss = () => (R() + R() + R() - 1.5) * 1.3;
      const plumes = [
        {
          c: [255, 194, 26],
          p: [
            [-30, h * 0.05],
            [140, h * 0.0],
            [200, h * 0.55],
            [bx - 10, by - 14],
          ],
          label: "TURMERIC 1",
          lx: 24,
          ly: 40,
        },
        {
          c: [232, 64, 28],
          p: [
            [w + 30, h * 0.02],
            [w - 120, h * 0.05],
            [w - 160, h * 0.6],
            [bx + 10, by - 14],
          ],
          label: "SMOKED PAPRIKA 2",
          lx: w - 24,
          ly: 40,
        },
        {
          c: [176, 23, 74],
          p: [
            [-30, h * 0.62],
            [90, h * 0.44],
            [190, h * 0.92],
            [bx - 20, by - 10],
          ],
          label: "SUMAC 1",
          lx: 24,
          ly: h * 0.52,
        },
        {
          c: [127, 191, 74],
          p: [
            [w + 30, h * 0.6],
            [w - 90, h * 0.4],
            [w - 200, h * 0.95],
            [bx + 20, by - 10],
          ],
          label: "CARDAMOM ½",
          lx: w - 24,
          ly: h * 0.5,
        },
      ];
      g.save();
      g.globalCompositeOperation = "lighter";
      for (const pl of plumes) {
        const [r0, g0, b0] = pl.c;
        for (let t = 0; t <= 1; t += 0.06) {
          const [x, y] = bezPt(...pl.p, t);
          const sp = 60 * (1 - t) + 10;
          g.fillStyle = K.rad(x, y, 0, sp * 1.5, [
            [0, `rgba(${r0},${g0},${b0},0.14)`],
            [1, `rgba(${r0},${g0},${b0},0)`],
          ]);
          g.fillRect(x - sp * 1.5, y - sp * 1.5, sp * 3, sp * 3);
        }
      }
      g.restore();
      for (const pl of plumes) {
        const [r0, g0, b0] = pl.c;
        for (let i = 0; i < 520; i++) {
          const t = R() ** 0.8;
          const [x, y] = bezPt(...pl.p, t);
          const sp = 55 * (1 - t) + 6;
          const sz = 0.6 + R() * 2.4 * (1 - t * 0.5);
          const lift = 0.7 + R() * 0.5;
          g.fillStyle = `rgba(${Math.min(255, r0 * lift + 30)},${Math.min(255, g0 * lift + 20)},${Math.min(255, b0 * lift)},${0.35 + R() * 0.6})`;
          g.fillRect(x + gauss() * sp, y + gauss() * sp, sz, sz);
        }
      }
      // the bowl
      ell(g, bx, by + 50, 170, 26, "rgba(0,0,0,0.6)");
      g.beginPath();
      g.ellipse(bx, by, 130, 80, 0, 0, Math.PI);
      g.fillStyle = K.lin(bx - 130, 0, bx + 130, 0, [
        [0, "#1a1410"],
        [0.35, "#6a5444"],
        [0.5, "#4a3a2e"],
        [1, "#120c08"],
      ]);
      g.fill();
      ell(g, bx, by, 130, 30, "#2a1e16", "#8a7360", 2);
      g.save();
      ell(g, bx, by + 2, 118, 24, null);
      g.clip();
      g.fillStyle = K.rad(bx, by, 0, 120, [
        [0, "#e0782a"],
        [1, "#9a3014"],
      ]);
      g.fillRect(bx - 130, by - 30, 260, 60);
      for (let i = 0; i < 380; i++) {
        const pl = plumes[i % 4];
        g.fillStyle = `rgb(${pl.c.join(",")})`;
        g.fillRect(bx + (R() - 0.5) * 230, by - 24 + R() * 48, 2, 2);
      }
      g.restore();
      // labels
      for (const pl of plumes) {
        const right = pl.lx > w / 2;
        K.circle(
          right ? pl.lx - 4 : pl.lx + 4,
          pl.ly - 4,
          4,
          `rgb(${pl.c.join(",")})`,
        );
        K.text(
          pl.label,
          right ? pl.lx - 14 : pl.lx + 14,
          pl.ly,
          `700 11px ${MONO}`,
          "#f6e6d0",
          right ? "right" : "left",
        );
      }
      K.text(
        "Blend No. 7",
        w / 2,
        h * 0.18,
        `italic 500 34px ${SERIF}`,
        "#fff1dc",
        "center",
      );
      K.text(
        "for a roast squash with yoghurt",
        w / 2,
        h * 0.18 + 22,
        `500 12px ${INTER}`,
        "rgba(255,230,200,0.7)",
        "center",
      );
    },
  },

  {
    id: "world-sourdough",
    cat: "Food",
    /** A baking agent: a loaf cut open on cream paper, its crumb marked up in blue ink */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill("#f3e7d0");
      for (let i = 0; i < 1400; i++) {
        g.fillStyle = `rgba(120,85,40,${0.05 + R() * 0.08})`;
        g.fillRect(R() * w, R() * h, 1.2, 1.2);
      }
      const cx = w * 0.43;
      const cy = h * 0.6;
      const loaf = (s) => {
        g.beginPath();
        g.moveTo(cx - 200 * s, cy + 70 * s);
        g.bezierCurveTo(
          cx - 225 * s,
          cy - 20 * s,
          cx - 160 * s,
          cy - 125 * s,
          cx,
          cy - 128 * s,
        );
        g.bezierCurveTo(
          cx + 160 * s,
          cy - 125 * s,
          cx + 225 * s,
          cy - 20 * s,
          cx + 200 * s,
          cy + 70 * s,
        );
        g.quadraticCurveTo(cx, cy + 92 * s, cx - 200 * s, cy + 70 * s);
        g.closePath();
      };
      // board
      ell(g, cx + 10, cy + 96, 260, 30, "rgba(90,50,20,0.25)");
      K.box(
        cx - 250,
        cy + 62,
        500,
        30,
        14,
        K.lin(0, cy + 62, 0, cy + 92, [
          [0, "#c88a52"],
          [1, "#9a5e30"],
        ]),
      );
      g.save();
      glowOn(g, "rgba(80,40,10,0.4)", 18);
      g.shadowOffsetY = 6;
      loaf(1);
      g.fillStyle = K.lin(0, cy - 130, 0, cy + 80, [
        [0, "#5a2a0c"],
        [0.5, "#9a4e1a"],
        [1, "#6a3412"],
      ]);
      g.fill();
      g.restore();
      // the ear
      g.beginPath();
      g.moveTo(cx + 20, cy - 128);
      g.quadraticCurveTo(cx + 90, cy - 150, cx + 120, cy - 118);
      g.quadraticCurveTo(cx + 80, cy - 122, cx + 30, cy - 116);
      g.fillStyle = "#3e1a06";
      g.fill();
      g.save();
      g.translate(0, 6);
      loaf(0.9);
      g.fillStyle = K.rad(cx, cy - 10, 10, 210, [
        [0, "#fbecc6"],
        [1, "#e6c88e"],
      ]);
      g.fill();
      g.clip();
      for (let i = 0; i < 150; i++) {
        const x = cx + (R() - 0.5) * 380;
        const y = cy - 110 + R() * 170;
        const big = y < cy - 20 ? 1.5 : 1;
        const rx = (3 + R() * 10) * big;
        ell(
          g,
          x,
          y,
          rx,
          rx * (0.5 + R() * 0.5),
          "#d9b072",
          "rgba(150,100,50,0.55)",
          1.2,
          R() * 0.6 - 0.3,
        );
        ell(
          g,
          x - rx * 0.2,
          y - rx * 0.15,
          rx * 0.6,
          rx * 0.3,
          "rgba(255,245,215,0.5)",
          null,
          1,
          R() * 0.6 - 0.3,
        );
      }
      ell(
        g,
        cx - 40,
        cy - 40,
        30,
        20,
        "#cf9f5e",
        "rgba(140,90,40,0.6)",
        1.5,
        -0.2,
      );
      g.restore();
      // flour dust
      for (let i = 0; i < 90; i++)
        K.circle(
          cx - 120 + R() * 220,
          cy - 128 + R() * 16 + Math.abs(R() - 0.5) * 30,
          R() * 1.6,
          "rgba(255,250,240,0.8)",
        );
      // blue ink
      const ink = "#2340b0";
      g.save();
      g.strokeStyle = ink;
      g.lineWidth = 2.4;
      g.lineCap = "round";
      g.beginPath();
      g.ellipse(cx - 40, cy - 34, 50, 34, -0.15, 0.2, TAU + 0.05);
      g.stroke();
      g.beginPath();
      g.moveTo(cx - 90, cy - 60);
      g.quadraticCurveTo(cx - 150, cy - 140, cx - 196, cy - 150);
      g.stroke();
      arrowHead(g, cx - 90, cy - 60, 0.9, 10, ink);
      g.beginPath();
      g.moveTo(cx + 150, cy - 112);
      g.quadraticCurveTo(cx + 200, cy - 160, cx + 236, cy - 160);
      g.stroke();
      arrowHead(g, cx + 150, cy - 112, 2.3, 10, ink);
      g.restore();
      K.text("open crumb ✓", 24, cy - 158, `700 26px ${CAVEAT}`, ink);
      K.text("ear — lovely", cx + 220, cy - 168, `700 24px ${CAVEAT}`, ink);
      K.text(
        "next bake: +2% water",
        w - 210,
        h - 26,
        `700 22px ${CAVEAT}`,
        ink,
      );
      // proof chart
      const gx = w - 150;
      const gy = h * 0.4;
      K.path(
        [
          [gx, gy],
          [gx, gy + 70],
          [gx + 140, gy + 70],
        ],
        "rgba(60,40,20,0.6)",
        1.5,
      );
      g.save();
      g.strokeStyle = ink;
      g.lineWidth = 2.5;
      g.beginPath();
      for (let i = 0; i <= 20; i++) {
        const x = gx + i * 6.5;
        const y = gy + 64 - 54 * (1 - Math.exp(-i / 7));
        i ? g.lineTo(x, y) : g.moveTo(x, y);
      }
      g.stroke();
      g.restore();
      K.circle(
        gx + 130,
        gy + 64 - 54 * (1 - Math.exp(-20 / 7)),
        4.5,
        "#e0422a",
      );
      K.text("rise 2.1×", gx + 8, gy + 12, `700 18px ${CAVEAT}`, ink);
      K.text("Crumb", 26, 40, `italic 600 26px ${SERIF}`, "#5a2a0c");
    },
  },

  {
    id: "world-noodle-stall",
    cat: "Food",
    /** A street-food ordering agent in pixel art: a noodle stall at night, the chef bot asking about an egg */
    draw(g, K) {
      const { w, h, R } = K;
      const P = 8;
      const px = (x, y, ww, hh, c) => {
        g.fillStyle = c;
        g.fillRect(x * P, y * P, ww * P, hh * P);
      };
      const rows = Math.ceil(h / P);
      const sky = [
        "#120a2a",
        "#1a0f38",
        "#241446",
        "#311a52",
        "#42205c",
        "#552862",
      ];
      for (let y = 0; y < 34; y++)
        px(0, y, 80, 1, sky[Math.min(5, Math.floor(y / 6))]);
      for (let i = 0; i < 40; i++)
        px(
          Math.floor(R() * 80),
          Math.floor(R() * 20),
          1,
          1,
          R() < 0.3 ? "#ffe9a8" : "#b8a8ff",
        );
      // moon
      px(66, 3, 4, 6, "#ffefc0");
      px(65, 4, 6, 4, "#ffefc0");
      px(67, 4, 2, 2, "#e8d49a");
      // skyline
      const towers = [
        [0, 14, 7],
        [7, 18, 5],
        [12, 11, 6],
        [60, 13, 6],
        [66, 17, 5],
        [71, 10, 9],
      ];
      for (const [x, y, ww] of towers) {
        px(x, y, ww, 34 - y, "#1c1236");
        for (let wy = y + 2; wy < 32; wy += 3)
          for (let wx = x + 1; wx < x + ww - 1; wx += 2)
            if (R() < 0.45) px(wx, wy, 1, 1, "#ffcf5a");
      }
      // ground and puddles
      for (let y = 34; y < rows; y++)
        px(0, y, 80, 1, y % 2 ? "#221a2a" : "#261d30");
      px(6, 42, 14, 1, "#4a2a5a");
      px(58, 44, 16, 1, "#4a2a5a");
      px(62, 44, 3, 1, "#ff6a5a");
      // the stall
      px(17, 17, 46, 17, "#4a1e14");
      for (let y = 18; y < 30; y++)
        px(18, y, 44, 1, y < 24 ? "#6e2e1a" : "#5a2616");
      // warm inner light
      g.save();
      g.globalCompositeOperation = "lighter";
      g.fillStyle = K.rad(40 * P, 24 * P, 10, 30 * P, [
        [0, "rgba(255,170,80,0.5)"],
        [1, "rgba(255,170,80,0)"],
      ]);
      g.fillRect(0, 0, w, h);
      g.restore();
      // awning
      for (let x = 15; x < 65; x++)
        px(x, 12, 1, 5, Math.floor((x - 15) / 3) % 2 ? "#f5ead0" : "#d8322a");
      for (let x = 15; x < 65; x += 3)
        px(
          x + 1,
          17,
          1,
          1,
          Math.floor((x - 15) / 3) % 2 ? "#f5ead0" : "#d8322a",
        );
      px(14, 11, 52, 1, "#8a1e18");
      // posts
      px(17, 17, 1, 22, "#2a120c");
      px(62, 17, 1, 22, "#2a120c");
      // stove, pot and steam
      px(22, 25, 10, 5, "#2a2a32");
      px(23, 22, 8, 4, "#9aa0aa");
      px(23, 22, 8, 1, "#d8dde4");
      for (let i = 0; i < 14; i++)
        px(
          23 + Math.floor(R() * 8),
          12 + Math.floor(R() * 10),
          1,
          1,
          `rgba(255,255,255,${0.2 + R() * 0.4})`,
        );
      // the chef bot
      px(46, 19, 8, 7, "#c8ced8");
      px(47, 17, 6, 2, "#ffffff");
      px(46, 16, 8, 2, "#ffffff");
      px(47, 21, 2, 2, "#30e0ff");
      px(51, 21, 2, 2, "#30e0ff");
      px(48, 24, 4, 1, "#30304a");
      px(45, 26, 10, 4, "#e8e8f0");
      // counter
      px(15, 30, 50, 2, "#c27a3a");
      px(15, 32, 50, 4, "#8a4a22");
      px(15, 30, 50, 1, "#e0a060");
      // bowl
      px(37, 28, 7, 2, "#f2ead8");
      px(38, 30, 5, 0.6, "#c8b898");
      px(38, 27, 5, 1, "#ffd25a");
      px(39, 26, 1, 1, "#4ab04a");
      for (let i = 0; i < 6; i++)
        px(
          37 + Math.floor(R() * 7),
          22 + Math.floor(R() * 4),
          1,
          1,
          "rgba(255,255,255,0.4)",
        );
      // the customer on a stool, from behind
      px(28, 36, 6, 1, "#3a2a20");
      px(30, 37, 2, 6, "#3a2a20");
      px(27, 29, 8, 7, "#3a6ad8");
      px(28, 25, 6, 5, "#1a1018");
      px(28, 30, 6, 1, "#2a5ab8");
      // lanterns
      for (const lx of [20, 58]) {
        g.save();
        g.globalCompositeOperation = "lighter";
        g.fillStyle = K.rad(lx * P + 12, 21 * P, 0, 60, [
          [0, "rgba(255,80,60,0.6)"],
          [1, "rgba(255,80,60,0)"],
        ]);
        g.fillRect(lx * P - 60, 21 * P - 60, 140, 120);
        g.restore();
        px(lx, 18, 3, 6, "#ff3a2a");
        px(lx, 18, 3, 1, "#2a120c");
        px(lx, 23, 3, 1, "#2a120c");
        px(lx + 1, 19, 1, 4, "#ffb05a");
      }
      // the bot's bubble
      px(49, 3, 27, 9, "#14102a");
      px(50, 4, 25, 7, "#fff8e6");
      px(52, 11, 2, 2, "#14102a");
      px(52, 11, 1, 1, "#fff8e6");
      K.text(
        "ADD A SOFT EGG?",
        51.5 * P,
        6.6 * P,
        `700 13px ${MONO}`,
        "#14102a",
      );
      K.text("▶ YES   NO", 51.5 * P, 9.6 * P, `700 13px ${MONO}`, "#d8322a");
    },
  },

  // ── Travel ──

  {
    id: "world-itinerary-map",
    cat: "Travel",
    /** An itinerary agent: a folded paper map on a table, the route inked day by day, the pen still drawing */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.lin(0, 0, w, h, [
          [0, "#1d4a46"],
          [1, "#0f2a28"],
        ]),
      );
      g.save();
      g.translate(w / 2, h / 2);
      g.rotate(-0.06);
      const mw = w * 0.9;
      const mh = h * 0.86;
      const x0 = -mw / 2;
      const y0 = -mh / 2;
      g.save();
      glowOn(g, "rgba(0,0,0,0.55)", 30);
      g.shadowOffsetY = 12;
      g.fillStyle = "#efe3c4";
      g.fillRect(x0, y0, mw, mh);
      g.restore();
      g.save();
      g.beginPath();
      g.rect(x0, y0, mw, mh);
      g.clip();
      // sea and coast
      g.fillStyle = "#8fc3d2";
      g.beginPath();
      g.moveTo(x0, y0);
      g.lineTo(x0 + mw * 0.3, y0);
      for (let i = 0; i <= 20; i++) {
        const t = i / 20;
        g.lineTo(
          x0 + mw * (0.3 - t * 0.12) + Math.sin(t * 17) * 16 + (R() - 0.5) * 8,
          y0 + t * mh,
        );
      }
      g.lineTo(x0, y0 + mh);
      g.closePath();
      g.fill();
      g.strokeStyle = "rgba(255,255,255,0.5)";
      g.lineWidth = 1.2;
      for (let i = 0; i < 14; i++) {
        const x = x0 + 20 + R() * mw * 0.14;
        const y = y0 + 20 + R() * (mh - 40);
        g.beginPath();
        g.moveTo(x, y);
        g.quadraticCurveTo(x + 6, y - 4, x + 12, y);
        g.quadraticCurveTo(x + 18, y + 4, x + 24, y);
        g.stroke();
      }
      // hills: contours
      for (const [hx, hy] of [
        [mw * 0.15, -mh * 0.2],
        [mw * 0.32, mh * 0.18],
      ]) {
        for (let r = 1; r <= 6; r++)
          ell(
            g,
            hx,
            hy,
            r * 14,
            r * 9,
            r === 1 ? "rgba(140,170,90,0.4)" : null,
            "rgba(150,110,60,0.35)",
            1,
            0.3,
          );
      }
      // a river and roads
      K.path(
        [
          [x0 + mw * 0.2, y0 + mh * 0.62],
          [-60, 40],
          [10, 20],
          [80, 80],
          [x0 + mw, 120],
        ],
        "#7fb6d0",
        4,
      );
      g.strokeStyle = "#f9f3e4";
      g.lineWidth = 5;
      g.beginPath();
      g.moveTo(x0, -40);
      g.bezierCurveTo(-100, -120, 120, 40, x0 + mw, -100);
      g.stroke();
      g.strokeStyle = "#d8a24a";
      g.lineWidth = 2;
      g.stroke();
      // folds
      for (let i = 0; i < 4; i++) {
        g.fillStyle = K.lin(x0 + (i * mw) / 4, 0, x0 + ((i + 1) * mw) / 4, 0, [
          [0, i % 2 ? "rgba(0,0,0,0.1)" : "rgba(255,255,255,0.14)"],
          [1, i % 2 ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.08)"],
        ]);
        g.fillRect(x0 + (i * mw) / 4, y0, mw / 4, mh);
      }
      g.fillStyle = "rgba(0,0,0,0.06)";
      g.fillRect(x0, 0, mw, mh / 2);
      g.strokeStyle = "rgba(90,60,30,0.25)";
      g.lineWidth = 1;
      for (let i = 1; i < 4; i++)
        K.path(
          [
            [x0 + (i * mw) / 4, y0],
            [x0 + (i * mw) / 4, y0 + mh],
          ],
          "rgba(90,60,30,0.25)",
          1,
        );
      K.path(
        [
          [x0, 0],
          [x0 + mw, 0],
        ],
        "rgba(90,60,30,0.25)",
        1,
      );
      // the route
      const pins = [
        [-190, 110],
        [-80, -60],
        [60, 30],
        [190, -90],
      ];
      g.setLineDash([10, 7]);
      g.strokeStyle = "#e2352b";
      g.lineWidth = 5;
      g.lineCap = "round";
      g.beginPath();
      g.moveTo(...pins[0]);
      g.bezierCurveTo(-180, 20, -140, -60, pins[1][0], pins[1][1]);
      g.bezierCurveTo(-20, -60, 0, 50, pins[2][0], pins[2][1]);
      g.bezierCurveTo(110, 10, 120, -60, 150, -72);
      g.stroke();
      g.setLineDash([]);
      // the pen, drawing the last leg
      g.save();
      glowOn(g, "#ff6a4a", 16);
      K.circle(150, -72, 6, "#ff6a4a");
      g.restore();
      K.path(
        [
          [150, -72],
          [190, -90],
        ],
        "rgba(226,53,43,0.35)",
        3,
      );
      pins.forEach(([x, y], i) => {
        ell(g, x + 3, y + 4, 13, 5, "rgba(0,0,0,0.25)");
        K.circle(
          x,
          y,
          13,
          i === 3 ? "#f9f3e4" : "#e2352b",
          i === 3 ? "#e2352b" : "#fff",
          2.5,
        );
        K.text(
          String(i + 1),
          x,
          y + 1,
          `700 13px ${INTER}`,
          i === 3 ? "#e2352b" : "#fff",
          "center",
          "middle",
        );
      });
      K.text("harbour", -170, 140, `700 22px ${CAVEAT}`, "#7a1a14");
      K.text("vineyards", -66, -82, `700 22px ${CAVEAT}`, "#7a1a14");
      K.text("old town", 76, 56, `700 22px ${CAVEAT}`, "#7a1a14");
      // compass
      g.save();
      g.translate(x0 + mw - 50, y0 + mh - 48);
      poly(g, [
        [0, -24],
        [6, 0],
        [0, 24],
        [-6, 0],
      ]);
      g.fillStyle = "#3a2a1a";
      g.fill();
      poly(g, [
        [0, -24],
        [6, 0],
        [-6, 0],
      ]);
      g.fillStyle = "#e2352b";
      g.fill();
      K.text("N", 0, -28, `700 10px ${SERIF}`, "#3a2a1a", "center");
      g.restore();
      g.restore();
      g.restore();
      // sticky note
      g.save();
      g.translate(w * 0.8, h * 0.14);
      g.rotate(0.08);
      g.save();
      glowOn(g, "rgba(0,0,0,0.35)", 10);
      g.shadowOffsetY = 4;
      g.fillStyle = "#ffe36a";
      g.fillRect(-60, -26, 120, 74);
      g.restore();
      K.text("Day 3", -48, -4, `700 18px ${CAVEAT}`, "#3a2a10");
      K.text("ferry 9:40 —", -48, 16, `700 20px ${CAVEAT}`, "#3a2a10");
      K.text("booked ✓", -48, 36, `700 20px ${CAVEAT}`, "#1a6a3a");
      g.restore();
    },
  },

  {
    id: "world-packing",
    cat: "Travel",
    /** A packing agent: an open suitcase with its contents exploded above it, each piece ticked off */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.lin(0, 0, 0, h, [
          [0, "#d6efe6"],
          [1, "#9fd2c6"],
        ]),
      );
      for (let i = 0; i < 40; i++)
        K.circle(R() * w, R() * h, 1.5, "rgba(255,255,255,0.5)");
      const s = Math.min(34, h / 11);
      const P = iso(w * 0.47, h * 0.66, s);
      // shadow
      g.fillStyle = "rgba(30,90,80,0.22)";
      poly(
        g,
        [P(-0.2, -0.2), P(5.4, -0.2), P(5.4, 3.4), P(-0.2, 3.4)].map(
          ([x, y]) => [x + 10, y + 6],
        ),
      );
      g.fill();
      // lid, standing up behind
      poly(g, [P(0, 0, 0.7), P(5, 0, 0.7), P(5, -0.6, 3.6), P(0, -0.6, 3.6)]);
      g.fillStyle = "#e85848";
      g.fill();
      poly(g, [
        P(0.25, -0.05, 0.9),
        P(4.75, -0.05, 0.9),
        P(4.75, -0.55, 3.4),
        P(0.25, -0.55, 3.4),
      ]);
      g.fillStyle = "#24386a";
      g.fill();
      K.path([P(2.5, -0.1, 1), P(2.5, -0.5, 3.3)], "#ff8a6a", 2);
      // base: inner walls, floor, outer walls
      poly(g, [P(0, 0, 0), P(5, 0, 0), P(5, 0, 0.7), P(0, 0, 0.7)]);
      g.fillStyle = "#1c2c56";
      g.fill();
      poly(g, [P(0, 0, 0), P(0, 3, 0), P(0, 3, 0.7), P(0, 0, 0.7)]);
      g.fillStyle = "#16244a";
      g.fill();
      poly(g, [P(0, 0, 0.05), P(5, 0, 0.05), P(5, 3, 0.05), P(0, 3, 0.05)]);
      g.fillStyle = "#2a4280";
      g.fill();
      // slots where the pieces go
      const slots = [
        [0.3, 0.3, 2.2, 1.3],
        [2.7, 0.3, 4.7, 1.3],
        [0.3, 1.6, 1.8, 2.7],
        [2.1, 1.6, 4.7, 2.7],
      ];
      g.setLineDash([4, 4]);
      for (const [a, b, c, d] of slots) {
        poly(g, [P(a, b, 0.06), P(c, b, 0.06), P(c, d, 0.06), P(a, d, 0.06)]);
        g.strokeStyle = "rgba(255,255,255,0.55)";
        g.lineWidth = 1.2;
        g.stroke();
      }
      g.setLineDash([]);
      isoBox(g, P, 0, 2.85, 0, 5, 3, 0.7, "#ff7a66", "#e85848", "#c63e30");
      isoBox(g, P, 4.85, 0, 0, 5, 3, 0.7, "#ff7a66", "#e85848", "#c63e30");
      isoBox(g, P, 0, 0, 0.7, 0.15, 3, 0.75, "#ff8a76", "#e85848", "#c63e30");
      isoBox(g, P, 0, 0, 0.7, 5, 0.15, 0.75, "#ff8a76", "#e85848", "#c63e30");
      // exploded pieces, floating
      const pieces = [
        {
          b: [0.3, 0.3, 2.2, 1.3],
          z: 3.4,
          hgt: 0.5,
          c: ["#6aa8ff", "#3a78d8", "#2a5ab0"],
          label: "3 shirts",
        },
        {
          b: [2.7, 0.3, 4.7, 1.3],
          z: 4.4,
          hgt: 0.3,
          c: ["#ffd24a", "#e8a820", "#c88a10"],
          label: "guidebook",
        },
        {
          b: [0.3, 1.6, 1.8, 2.7],
          z: 2.3,
          hgt: 0.9,
          c: ["#4a4a58", "#2a2a36", "#1a1a24"],
          label: "camera",
        },
        {
          b: [2.1, 1.6, 4.7, 2.7],
          z: 2.9,
          hgt: 0.6,
          c: ["#7ad89a", "#4ab070", "#2e8a52"],
          label: "wash bag",
        },
      ];
      for (const pc of pieces) {
        const [a, b, c, d] = pc.b;
        g.save();
        g.setLineDash([3, 5]);
        K.path(
          [P((a + c) / 2, (b + d) / 2, 0.1), P((a + c) / 2, (b + d) / 2, pc.z)],
          "rgba(255,255,255,0.8)",
          1.5,
        );
        g.restore();
        g.save();
        glowOn(g, "rgba(20,60,60,0.35)", 18);
        g.shadowOffsetY = 14;
        isoBox(g, P, a, b, pc.z, c, d, pc.z + pc.hgt, ...pc.c);
        g.restore();
        isoBox(g, P, a, b, pc.z, c, d, pc.z + pc.hgt, ...pc.c);
      }
      for (const pc of pieces) {
        const [, b, c, d] = pc.b;
        const [lx, ly] = P(c, (b + d) / 2, pc.z + pc.hgt / 2);
        K.circle(lx + 18, ly, 9, "#ffffff");
        K.path(
          [
            [lx + 13.5, ly],
            [lx + 17, ly + 3.5],
            [lx + 23, ly - 3.5],
          ],
          "#2e8a52",
          2.2,
        );
        K.text(pc.label, lx + 32, ly + 4, `700 12px ${INTER}`, "#14403a");
      }
      // details on pieces
      const [cx2, cy2] = P(1.05, 2.15, 3.2);
      K.circle(cx2, cy2, 9, "#8ab4ff", "#1a1a24", 3);
      const [bx2, by2] = P(3.7, 0.8, 4.7);
      K.text("TRAVEL", bx2, by2, `400 14px ${BEBAS}`, "#7a4a08", "center");
      // weight
      K.box(20, h - 50, 190, 30, 15, "#ffffff");
      K.box(
        26,
        h - 44,
        120,
        18,
        9,
        K.lin(26, 0, 146, 0, [
          [0, "#7ad89a"],
          [1, "#ffd24a"],
        ]),
      );
      K.text("18.4 / 23 kg", 152, h - 30, `700 10px ${INTER}`, "#14403a");
      K.text(
        "Packed for Lisbon, 5 nights",
        24,
        36,
        `italic 600 19px ${SERIF}`,
        "#14403a",
      );
      K.text(
        "rain on Thursday: jacket added",
        24,
        56,
        `500 11px ${INTER}`,
        "rgba(20,64,58,0.7)",
      );
    },
  },

  {
    id: "world-train-window",
    cat: "Travel",
    /** A rail-journey guide: dusk mountains through a train window, the agent naming peaks and the next stop */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.lin(0, 0, 0, h, [
          [0, "#211a2a"],
          [1, "#120d18"],
        ]),
      );
      const wx = 46;
      const wy = h * 0.08;
      const ww = w - 92;
      const wh = h * 0.72;
      g.save();
      K.rr(wx, wy, ww, wh, 34);
      g.clip();
      g.fillStyle = K.lin(0, wy, 0, wy + wh, [
        [0, "#2a2a70"],
        [0.42, "#b04f8e"],
        [0.68, "#ff8a5a"],
        [0.82, "#ffcf8a"],
      ]);
      g.fillRect(wx, wy, ww, wh);
      // brushy sky
      for (let i = 0; i < 160; i++) {
        const y = wy + R() * wh * 0.7;
        g.fillStyle = `rgba(255,${180 + R() * 60},${150 + R() * 80},${0.05 + R() * 0.08})`;
        g.fillRect(wx + R() * ww, y, 30 + R() * 90, 2 + R() * 4);
      }
      const sx = wx + ww * 0.68;
      const sy = wy + wh * 0.6;
      g.fillStyle = K.rad(sx, sy, 0, 160, [
        [0, "rgba(255,240,200,0.9)"],
        [0.15, "rgba(255,210,150,0.6)"],
        [1, "rgba(255,160,120,0)"],
      ]);
      g.fillRect(wx, wy, ww, wh);
      K.circle(sx, sy, 20, "#fff2d0");
      // ridges, far to near
      const ridges = [
        [0.54, 70, "#c46a9a", 0.005],
        [0.58, 50, "#8a4a8a", 0.007],
        [0.66, 40, "#4e2e6a", 0.011],
      ];
      let peak = null;
      ridges.forEach(([yb, amp, col, f], ri) => {
        g.fillStyle = col;
        g.beginPath();
        g.moveTo(wx, wy + wh);
        let best = [0, 1e9];
        for (let x = wx; x <= wx + ww; x += 4) {
          const y =
            wy +
            wh * yb -
            amp *
              (0.6 * Math.sin(x * f + ri * 2) +
                0.4 * Math.sin(x * f * 2.7 + ri) +
                0.15 * Math.sin(x * f * 9)) -
            amp * 0.5;
          if (ri === 0 && y < best[1] && x > wx + 60 && x < wx + ww - 200)
            best = [x, y];
          g.lineTo(x, y);
        }
        g.lineTo(wx + ww, wy + wh);
        g.fill();
        if (ri === 0) peak = best;
        // snow on the far ridge
      });
      // lake
      const ly = wy + wh * 0.74;
      g.fillStyle = K.lin(0, ly, 0, wy + wh, [
        [0, "#ffb07a"],
        [1, "#6a3a7a"],
      ]);
      g.fillRect(wx, ly, ww, wh);
      g.fillStyle = "rgba(255,240,200,0.6)";
      for (let i = 0; i < 26; i++)
        g.fillRect(
          sx - 30 + (R() - 0.5) * 60,
          ly + 4 + i * 3,
          10 + R() * 40,
          1.5,
        );
      // the near blur
      const ny = wy + wh * 0.86;
      g.fillStyle = "#1a1224";
      g.fillRect(wx, ny, ww, wh);
      for (let i = 0; i < 40; i++) {
        g.fillStyle = `rgba(${60 + R() * 60},${30 + R() * 30},${70 + R() * 40},0.7)`;
        g.fillRect(
          wx + R() * ww,
          ny - 6 + R() * 30,
          60 + R() * 200,
          1 + R() * 3,
        );
      }
      // reflections on the glass
      g.fillStyle = "rgba(255,255,255,0.06)";
      poly(g, [
        [wx + ww * 0.1, wy],
        [wx + ww * 0.22, wy],
        [wx + ww * 0.05, wy + wh],
        [wx - ww * 0.07, wy + wh],
      ]);
      g.fill();
      // the agent's labels
      if (peak) {
        const [pkx, pky] = peak;
        K.circle(pkx, pky, 4, "#fff");
        K.path(
          [
            [pkx + 5, pky - 3],
            [pkx + 22, pky - 14],
          ],
          "rgba(255,255,255,0.85)",
          1.2,
        );
        K.box(
          pkx + 22,
          pky - 29,
          154,
          30,
          15,
          "rgba(20,10,40,0.55)",
          "rgba(255,255,255,0.4)",
        );
        K.text(
          "Mt. Aster · 2,914 m",
          pkx + 36,
          pky - 9,
          `600 12px ${INTER}`,
          "#fff",
        );
      }
      K.circle(sx - 120, ly + 14, 3, "#fff");
      K.text(
        "Lake Wren",
        sx - 112,
        ly + 18,
        `600 11px ${INTER}`,
        "rgba(255,255,255,0.9)",
      );
      // progress bar
      const bx = wx + 24;
      const by = wy + wh - 40;
      K.box(bx, by, 250, 24, 12, "rgba(20,10,40,0.6)");
      K.text(
        "next  Lindau · 14 min",
        bx + 14,
        by + 16,
        `600 11px ${INTER}`,
        "#ffe3c0",
      );
      K.box(bx + 160, by + 10, 76, 4, 2, "rgba(255,255,255,0.25)");
      K.box(bx + 160, by + 10, 50, 4, 2, "#ff9a6a");
      g.restore();
      // frame
      K.box(wx, wy, ww, wh, 34, null, "#3a3446", 10);
      K.box(
        wx - 5,
        wy - 5,
        ww + 10,
        wh + 10,
        38,
        null,
        "rgba(255,255,255,0.12)",
        1.5,
      );
      // the sill and a cup
      g.fillStyle = K.lin(0, wy + wh + 10, 0, h, [
        [0, "#4a3a2e"],
        [1, "#2a1e16"],
      ]);
      g.fillRect(0, wy + wh + 14, w, h);
      g.fillStyle = "rgba(255,180,120,0.18)";
      g.fillRect(0, wy + wh + 14, w, 3);
      const cx = w * 0.16;
      const cy = wy + wh + 40;
      ell(g, cx, cy + 22, 30, 7, "rgba(0,0,0,0.5)");
      g.fillStyle = "#f2ece2";
      g.beginPath();
      g.moveTo(cx - 22, cy - 10);
      g.lineTo(cx + 22, cy - 10);
      g.lineTo(cx + 17, cy + 20);
      g.lineTo(cx - 17, cy + 20);
      g.fill();
      ell(g, cx, cy - 10, 22, 6, "#5a3418", "#fff", 1.5);
      K.circle(cx + 26, cy + 4, 8, null, "#f2ece2", 4);
    },
  },

  {
    id: "world-balloon-winds",
    cat: "Travel",
    /** A balloon pilot's wind agent in watercolour: a striped balloon over patchwork fields, wind lines to the landing spot */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.lin(0, 0, 0, h, [
          [0, "#a9d8ef"],
          [0.55, "#fbefd8"],
          [1, "#f7e0b8"],
        ]),
      );
      // washes
      g.save();
      g.globalAlpha = 0.18;
      for (let i = 0; i < 14; i++) {
        K.circle(
          R() * w,
          R() * h * 0.5,
          40 + R() * 80,
          ["#ffffff", "#8cc8ea", "#ffd2b0"][i % 3],
        );
      }
      g.restore();
      // fields in perspective
      const hz = h * 0.52;
      const fcols = [
        "#a7c45a",
        "#d8c25a",
        "#8ab04a",
        "#e2a65a",
        "#6a9a4a",
        "#c8d27a",
        "#b8884a",
      ];
      for (let row = 0; row < 7; row++) {
        const t0 = (row / 7) ** 1.6;
        const t1 = ((row + 1) / 7) ** 1.6;
        const ya = hz + t0 * (h - hz + 30);
        const yb = hz + t1 * (h - hz + 30);
        let x = -40;
        while (x < w + 40) {
          const fw = (40 + R() * 80) * (0.5 + t1 * 2);
          const c = fcols[Math.floor(R() * fcols.length)];
          for (let k = 0; k < 2; k++) {
            g.save();
            g.globalAlpha = 0.55;
            poly(g, [
              [x + (R() - 0.5) * 4, ya + 1],
              [x + fw + (R() - 0.5) * 4, ya + 1],
              [x + fw * 1.05, yb],
              [x - fw * 0.05, yb],
            ]);
            g.fillStyle = c;
            g.fill();
            g.restore();
          }
          x += fw + 3;
        }
      }
      // a river
      g.save();
      g.globalAlpha = 0.7;
      g.strokeStyle = "#6ab4d8";
      g.lineCap = "round";
      g.lineWidth = 10;
      g.beginPath();
      g.moveTo(w * 0.1, hz + 4);
      g.bezierCurveTo(w * 0.4, hz + 30, w * 0.1, h * 0.8, w * 0.5, h + 10);
      g.stroke();
      g.restore();
      // the landing spot
      const lx = w * 0.8;
      const ly = h * 0.82;
      ell(g, lx, ly, 34, 12, null, "#d8322a", 3);
      K.path(
        [
          [lx - 12, ly - 6],
          [lx + 12, ly + 6],
        ],
        "#d8322a",
        3,
      );
      K.path(
        [
          [lx + 12, ly - 6],
          [lx - 12, ly + 6],
        ],
        "#d8322a",
        3,
      );
      K.text("land 07:40", lx - 10, ly + 34, `700 22px ${CAVEAT}`, "#8a1a14");
      // wind lines
      g.lineCap = "round";
      for (let i = 0; i < 6; i++) {
        const y = h * 0.1 + i * h * 0.075;
        const x = 20 + R() * 80;
        g.strokeStyle = "rgba(255,255,255,0.9)";
        g.lineWidth = 2.5;
        g.beginPath();
        g.moveTo(x, y);
        g.bezierCurveTo(
          x + 120,
          y - 20,
          x + 200,
          y + 30,
          x + 300 + i * 20,
          y + 10 + i * 6,
        );
        g.stroke();
        arrowHead(g, x + 300 + i * 20, y + 10 + i * 6, 0.25, 11, "#ffffff");
      }
      K.text("8 kn ↗ at 600 m", 30, h * 0.08, `700 22px ${CAVEAT}`, "#2a5a8a");
      // the balloon
      const bx = w * 0.42;
      const by = h * 0.36;
      const br = Math.min(78, h * 0.2);
      g.save();
      g.setLineDash([3, 8]);
      g.strokeStyle = "#8a1a14";
      g.lineWidth = 2.5;
      g.beginPath();
      g.moveTo(bx, by + br * 1.9);
      g.bezierCurveTo(
        bx + 120,
        by + br * 2.2,
        lx - 100,
        ly - 70,
        lx - 6,
        ly - 14,
      );
      g.stroke();
      g.restore();
      const env = () => {
        g.beginPath();
        g.moveTo(bx - br * 0.36, by + br * 1.3);
        g.bezierCurveTo(
          bx - br * 1.3,
          by + br * 0.4,
          bx - br * 1.15,
          by - br * 1.05,
          bx,
          by - br * 1.05,
        );
        g.bezierCurveTo(
          bx + br * 1.15,
          by - br * 1.05,
          bx + br * 1.3,
          by + br * 0.4,
          bx + br * 0.36,
          by + br * 1.3,
        );
        g.closePath();
      };
      g.save();
      env();
      g.clip();
      const gores = [
        "#e8402a",
        "#ffd23a",
        "#1aa6a0",
        "#ffd23a",
        "#e8402a",
        "#f5f0e4",
        "#1aa6a0",
      ];
      for (let i = 0; i < 7; i++) {
        const x0 = bx - br * 1.3 + (i * br * 2.6) / 7;
        g.fillStyle = gores[i];
        g.beginPath();
        g.moveTo(bx, by - br * 1.2);
        g.quadraticCurveTo(
          x0 + br * 0.1,
          by,
          bx + (x0 - bx) * 0.25,
          by + br * 1.4,
        );
        g.lineTo(bx + (x0 + (br * 2.6) / 7 - bx) * 0.25, by + br * 1.4);
        g.quadraticCurveTo(
          x0 + (br * 2.6) / 7 + br * 0.1,
          by,
          bx,
          by - br * 1.2,
        );
        g.fill();
      }
      g.fillStyle = K.rad(bx - br * 0.4, by - br * 0.4, 0, br * 1.6, [
        [0, "rgba(255,255,255,0.35)"],
        [0.5, "rgba(255,255,255,0)"],
        [1, "rgba(60,20,40,0.4)"],
      ]);
      g.fillRect(bx - br * 1.5, by - br * 1.5, br * 3, br * 3);
      g.restore();
      K.path(
        [
          [bx - br * 0.36, by + br * 1.3],
          [bx - br * 0.2, by + br * 1.75],
        ],
        "#5a3a20",
        1.2,
      );
      K.path(
        [
          [bx + br * 0.36, by + br * 1.3],
          [bx + br * 0.2, by + br * 1.75],
        ],
        "#5a3a20",
        1.2,
      );
      K.box(
        bx - br * 0.22,
        by + br * 1.72,
        br * 0.44,
        br * 0.3,
        3,
        "#a86a3a",
        "#6a3a1a",
        1.5,
      );
      K.text(
        "Skylark",
        w - 24,
        34,
        `italic 600 20px ${SERIF}`,
        "#2a5a8a",
        "right",
      );
    },
  },
  // ── Fashion ──

  {
    id: "world-wardrobe-carousel",
    cat: "Fashion",
    /** A wardrobe agent: outfits turning on a carousel rail, today's look stepping into the spotlight */
    draw(g, K) {
      const { w, h } = K;
      K.fill(
        K.rad(w / 2, h * 0.1, 10, w * 0.75, [
          [0, "#6a2e6a"],
          [0.55, "#2a1030"],
          [1, "#12060f"],
        ]),
      );
      const cx = w / 2;
      const ry0 = h * 0.2;
      const rx = 270;
      const ryy = 36;
      // spotlight cone
      g.save();
      g.globalCompositeOperation = "lighter";
      poly(g, [
        [cx - 30, 0],
        [cx + 30, 0],
        [cx + 130, h],
        [cx - 130, h],
      ]);
      g.fillStyle = K.lin(0, 0, 0, h, [
        [0, "rgba(255,220,180,0.28)"],
        [1, "rgba(255,220,180,0.04)"],
      ]);
      g.fill();
      g.restore();
      ell(g, cx, h * 0.93, 150, 22, "rgba(255,210,170,0.18)");
      const garment = (x, y, s, kind, col, lit) => {
        // hanger
        g.strokeStyle = lit ? "#e8d8c8" : "#8a7a8a";
        g.lineWidth = 2 * s;
        g.beginPath();
        g.arc(x, y - 8 * s, 6 * s, Math.PI, Math.PI * 2.4);
        g.moveTo(x, y);
        g.lineTo(x - 38 * s, y + 14 * s);
        g.lineTo(x + 38 * s, y + 14 * s);
        g.closePath();
        g.stroke();
        g.beginPath();
        const y1 = y + 12 * s;
        if (kind === "dress") {
          g.moveTo(x - 20 * s, y1);
          g.lineTo(x + 20 * s, y1);
          g.lineTo(x + 18 * s, y1 + 60 * s);
          g.quadraticCurveTo(
            x + 50 * s,
            y1 + 130 * s,
            x + 62 * s,
            y1 + 180 * s,
          );
          g.lineTo(x - 62 * s, y1 + 180 * s);
          g.quadraticCurveTo(x - 50 * s, y1 + 130 * s, x - 18 * s, y1 + 60 * s);
        } else if (kind === "coat") {
          g.moveTo(x - 38 * s, y1);
          g.lineTo(x + 38 * s, y1);
          g.lineTo(x + 56 * s, y1 + 80 * s);
          g.lineTo(x + 44 * s, y1 + 84 * s);
          g.lineTo(x + 44 * s, y1 + 190 * s);
          g.lineTo(x - 44 * s, y1 + 190 * s);
          g.lineTo(x - 44 * s, y1 + 84 * s);
          g.lineTo(x - 56 * s, y1 + 80 * s);
        } else {
          g.moveTo(x - 36 * s, y1);
          g.lineTo(x + 36 * s, y1);
          g.lineTo(x + 66 * s, y1 + 40 * s);
          g.lineTo(x + 50 * s, y1 + 54 * s);
          g.lineTo(x + 36 * s, y1 + 40 * s);
          g.lineTo(x + 38 * s, y1 + 112 * s);
          g.lineTo(x - 38 * s, y1 + 112 * s);
          g.lineTo(x - 36 * s, y1 + 40 * s);
          g.lineTo(x - 50 * s, y1 + 54 * s);
          g.lineTo(x - 66 * s, y1 + 40 * s);
        }
        g.closePath();
        g.fillStyle = K.lin(x - 60 * s, y1, x + 60 * s, y1 + 160 * s, [
          [0, col],
          [1, "rgba(0,0,0,0.35)"],
        ]);
        g.save();
        g.fillStyle = col;
        g.fill();
        g.fillStyle = K.lin(x - 60 * s, 0, x + 60 * s, 0, [
          [0, "rgba(255,255,255,0.18)"],
          [0.4, "rgba(255,255,255,0)"],
          [1, "rgba(0,0,0,0.3)"],
        ]);
        g.fill();
        g.restore();
        if (kind === "coat") {
          K.path(
            [
              [x - 14 * s, y1],
              [x, y1 + 70 * s],
              [x + 14 * s, y1],
            ],
            "rgba(0,0,0,0.35)",
            2 * s,
          );
          for (let i = 0; i < 3; i++)
            K.circle(
              x + 6 * s,
              y1 + (90 + i * 30) * s,
              3.5 * s,
              "rgba(0,0,0,0.4)",
            );
        }
        if (kind === "tee") {
          for (let i = 0; i < 5; i++) {
            g.fillStyle = "rgba(255,255,255,0.75)";
            g.fillRect(x - 37 * s, y1 + (52 + i * 12) * s, 74 * s, 5 * s);
          }
        }
        if (!lit) {
          g.fillStyle = "rgba(20,6,20,0.45)";
          g.fill();
        }
      };
      const items = [
        ["coat", "#e8a83a"],
        ["dress", "#2f5ae8"],
        ["tee", "#e8483a"],
        ["coat", "#7a9a7a"],
        ["dress", "#1a1a22"],
        ["shirt", "#f2e6d0"],
        ["coat", "#c84a8a"],
        ["dress", "#2aa89a"],
      ];
      const n = items.length;
      const list = items.map((it, i) => {
        const a = (i / n) * TAU + 0.0;
        return {
          it,
          a,
          d: Math.cos(a),
          x: cx + rx * Math.sin(a),
          y: ry0 + ryy * Math.cos(a),
        };
      });
      // back half of the rail
      g.strokeStyle = "rgba(220,200,220,0.5)";
      g.lineWidth = 3;
      g.beginPath();
      g.ellipse(cx, ry0, rx, ryy, 0, Math.PI, TAU);
      g.stroke();
      list.sort((p, q) => p.d - q.d);
      for (const p of list) {
        const front = p.d > 0.99;
        const s = front ? 1.12 : 0.55 + 0.35 * ((p.d + 1) / 2);
        if (front) {
          g.save();
          glowOn(g, "rgba(255,200,150,0.6)", 40);
          garment(p.x, p.y, s, p.it[0], p.it[1], true);
          g.restore();
        } else {
          garment(p.x, p.y, s, p.it[0], p.it[1], false);
        }
      }
      g.strokeStyle = "#e6d4e6";
      g.lineWidth = 3.5;
      g.beginPath();
      g.ellipse(cx, ry0, rx, ryy, 0, 0, Math.PI);
      g.stroke();
      K.path(
        [
          [cx, 0],
          [cx, ry0 - ryy],
        ],
        "#8a7a8a",
        3,
      );
      // the agent's ring and notes
      g.save();
      glowOn(g, "#ffb0e0", 18);
      ell(g, cx, h * 0.93, 92, 13, null, "#ffc8ea", 2.5);
      g.restore();
      K.box(
        24,
        h - 62,
        176,
        40,
        20,
        "rgba(255,255,255,0.1)",
        "rgba(255,200,230,0.4)",
      );
      K.text(
        "TUE · 14° · LIGHT RAIN",
        42,
        h - 37,
        `700 10px ${INTER}`,
        "#ffd8ee",
      );
      K.box(w - 190, h - 62, 166, 40, 20, "#ffc8ea");
      K.text(
        "Swap in the loafers?",
        w - 107,
        h - 37,
        `600 12px ${INTER}`,
        "#3a1030",
        "center",
      );
      K.text("Rotation", 24, 36, `400 26px ${BEBAS}`, "#ffd8ee");
    },
  },

  {
    id: "world-fabric-pattern",
    cat: "Fashion",
    /** A fabric-pattern generator: a printed cloth hanging in folds, its repeat tile picked out with handles */
    draw(g, K) {
      const { w, h } = K;
      K.fill("#f1e6d6");
      const x0 = 30;
      const x1 = w * 0.64;
      const top = h * 0.1;
      const hem = (x) => h * 0.94 + Math.sin(x * 0.07) * 8;
      const cloth = () => {
        g.beginPath();
        g.moveTo(x0, top);
        g.lineTo(x1, top);
        g.lineTo(x1 + 8, hem(x1));
        for (let x = x1; x >= x0; x -= 4)
          g.lineTo(x + Math.sin(x * 0.07) * 3, hem(x));
        g.lineTo(x0 - 8, hem(x0));
        g.closePath();
      };
      g.save();
      glowOn(g, "rgba(60,30,20,0.35)", 24);
      g.shadowOffsetX = 8;
      cloth();
      g.fillStyle = "#1f2a6b";
      g.fill();
      g.restore();
      const motif = (mx, my, s) => {
        for (let k = 0; k < 4; k++) {
          const a = (k / 4) * TAU + Math.PI / 4;
          ell(
            g,
            mx + Math.cos(a) * 9 * s,
            my + Math.sin(a) * 9 * s,
            9 * s,
            5.5 * s,
            "#ff6f59",
            null,
            1,
            a,
          );
        }
        for (let k = 0; k < 4; k++) {
          const a = (k / 4) * TAU;
          ell(
            g,
            mx + Math.cos(a) * 17 * s,
            my + Math.sin(a) * 17 * s,
            6 * s,
            2.6 * s,
            "#2fb3a0",
            null,
            1,
            a,
          );
        }
        K.circle(mx, my, 5 * s, "#ffc43a");
      };
      g.save();
      cloth();
      g.clip();
      const step = 52;
      for (let row = 0; row * step < h + step; row++) {
        for (let col = 0; col * step < x1 + step; col++) {
          const mx = x0 + col * step + (row % 2 ? step / 2 : 0);
          const my = top + 20 + row * step * 0.9;
          motif(mx, my, 1);
          K.circle(mx + step / 2, my, 2.5, "#f1e6d6");
        }
      }
      // folds
      for (let x = x0 - 10; x < x1 + 10; x += 3) {
        const v =
          Math.sin((x - x0) * 0.045) + 0.4 * Math.sin((x - x0) * 0.11 + 1);
        g.fillStyle =
          v < 0
            ? `rgba(10,5,30,${-v * 0.32})`
            : `rgba(255,240,220,${v * 0.12})`;
        g.fillRect(x, top, 3, h);
      }
      g.fillStyle = K.lin(0, top, 0, top + 30, [
        [0, "rgba(0,0,0,0.35)"],
        [1, "rgba(0,0,0,0)"],
      ]);
      g.fillRect(0, top, w, 30);
      g.restore();
      // the rod
      K.box(
        x0 - 20,
        top - 10,
        x1 - x0 + 40,
        12,
        6,
        K.lin(0, top - 10, 0, top + 2, [
          [0, "#c88a52"],
          [1, "#7a4a22"],
        ]),
      );
      K.circle(x0 - 22, top - 4, 9, "#5a3418");
      K.circle(x1 + 22, top - 4, 9, "#5a3418");
      // the repeat tile, picked out on the cloth
      const tx = x0 + step * 2.5;
      const ty = top + 20 + step * 0.9 * 1.5 - step * 0.45;
      g.save();
      g.setLineDash([5, 4]);
      K.box(tx, ty, step, step * 0.9, 0, null, "#ffffff", 2);
      g.restore();
      // the tile, enlarged
      const px = w * 0.69;
      const py = h * 0.12;
      const ps = w * 0.27;
      K.path(
        [
          [tx + step, ty],
          [px, py],
        ],
        "rgba(31,42,107,0.5)",
        1.2,
      );
      K.path(
        [
          [tx + step, ty + step * 0.9],
          [px, py + ps],
        ],
        "rgba(31,42,107,0.5)",
        1.2,
      );
      g.save();
      glowOn(g, "rgba(60,30,20,0.3)", 20);
      K.box(px, py, ps, ps, 4, "#1f2a6b");
      g.restore();
      g.save();
      K.rr(px, py, ps, ps, 4);
      g.clip();
      motif(px + ps / 2, py + ps / 2, ps / 52);
      for (const [cx2, cy2] of [
        [px, py],
        [px + ps, py],
        [px, py + ps],
        [px + ps, py + ps],
      ])
        motif(cx2, cy2, ps / 52);
      g.restore();
      K.box(px, py, ps, ps, 4, null, "#2a7aff", 2);
      for (const [hx, hy] of [
        [0, 0],
        [0.5, 0],
        [1, 0],
        [1, 0.5],
        [1, 1],
        [0.5, 1],
        [0, 1],
        [0, 0.5],
      ]) {
        K.box(
          px + hx * ps - 4,
          py + hy * ps - 4,
          8,
          8,
          1.5,
          "#fff",
          "#2a7aff",
          1.5,
        );
      }
      K.text(
        "REPEAT · HALF-DROP",
        px,
        py + ps + 22,
        `700 10px ${MONO}`,
        "#1f2a6b",
      );
      const sw = ["#1f2a6b", "#ff6f59", "#ffc43a", "#2fb3a0", "#f1e6d6"];
      sw.forEach((c, i) => {
        K.circle(
          px + 12 + i * 30,
          py + ps + 48,
          11,
          c,
          "rgba(31,42,107,0.4)",
          1,
        );
      });
      K.circle(px + 12 + 30, py + ps + 48, 15, null, "#2a7aff", 2);
      K.text("Motif", px, h - 22, `italic 600 22px ${SERIF}`, "#1f2a6b");
    },
  },

  {
    id: "world-pattern-cutting",
    cat: "Fashion",
    /** A tailoring agent: paper pattern pieces on a green cutting mat, the next cut traced in glowing chalk */
    draw(g, K) {
      const { w, h } = K;
      K.fill("#2c6e55");
      for (let x = 0; x <= w; x += 20)
        K.path(
          [
            [x, 0],
            [x, h],
          ],
          x % 100 ? "rgba(220,255,235,0.12)" : "rgba(220,255,235,0.3)",
          1,
        );
      for (let y = 0; y <= h; y += 20)
        K.path(
          [
            [0, y],
            [w, y],
          ],
          y % 100 ? "rgba(220,255,235,0.12)" : "rgba(220,255,235,0.3)",
          1,
        );
      for (let i = -10; i < 20; i++)
        K.path(
          [
            [i * 100, 0],
            [i * 100 + h, h],
          ],
          "rgba(220,255,235,0.08)",
          1,
        );
      for (let x = 100; x < w; x += 100)
        K.text(
          String(x / 10),
          x + 3,
          12,
          `600 9px ${MONO}`,
          "rgba(220,255,235,0.6)",
        );
      const paper = "#ead6a8";
      const piece = (pts, label, sub) => {
        g.save();
        glowOn(g, "rgba(0,30,20,0.45)", 12);
        g.shadowOffsetY = 4;
        g.beginPath();
        pts();
        g.fillStyle = paper;
        g.fill();
        g.restore();
        g.beginPath();
        pts();
        g.strokeStyle = "#6a4a20";
        g.lineWidth = 1.5;
        g.stroke();
        return [label, sub];
      };
      // bodice front
      const bodice = () => {
        g.moveTo(70, 70);
        g.lineTo(150, 54);
        g.quadraticCurveTo(170, 96, 214, 96);
        g.lineTo(250, 70);
        g.quadraticCurveTo(232, 150, 272, 176);
        g.lineTo(262, 330);
        g.lineTo(78, 340);
        g.closePath();
      };
      piece(bodice);
      // sleeve
      const sleeve = () => {
        g.moveTo(320, 150);
        g.bezierCurveTo(350, 60, 450, 60, 480, 150);
        g.lineTo(460, 330);
        g.lineTo(340, 330);
        g.closePath();
      };
      piece(sleeve);
      // collar
      const collar = () => {
        g.moveTo(510, 220);
        g.quadraticCurveTo(570, 190, 620, 230);
        g.lineTo(612, 262);
        g.quadraticCurveTo(570, 228, 514, 252);
        g.closePath();
      };
      piece(collar);
      // grain lines and labels
      const grain = (x, y0, y1) => {
        K.path(
          [
            [x, y0],
            [x, y1],
          ],
          "#6a4a20",
          1.5,
        );
        arrowHead(g, x, y0, -Math.PI / 2, 8, "#6a4a20");
        arrowHead(g, x, y1, Math.PI / 2, 8, "#6a4a20");
      };
      grain(160, 150, 300);
      grain(400, 130, 300);
      K.text("FRONT", 172, 230, `700 13px ${MONO}`, "#6a4a20");
      K.text("cut 2", 172, 250, `700 20px ${CAVEAT}`, "#6a4a20");
      K.text("SLEEVE", 412, 230, `700 13px ${MONO}`, "#6a4a20");
      K.text("cut 2", 412, 250, `700 20px ${CAVEAT}`, "#6a4a20");
      for (const [nx, ny] of [
        [268, 240],
        [342, 240],
        [458, 240],
      ]) {
        poly(g, [
          [nx - 5, ny - 6],
          [nx + 5, ny],
          [nx - 5, ny + 6],
        ]);
        g.fillStyle = "#6a4a20";
        g.fill();
      }
      // chalk seam allowance
      g.save();
      g.setLineDash([6, 5]);
      g.translate(171, 197);
      g.scale(1.07, 1.06);
      g.translate(-171, -197);
      g.beginPath();
      bodice();
      g.strokeStyle = "rgba(255,255,255,0.75)";
      g.lineWidth = 1.6;
      g.stroke();
      g.restore();
      // the next cut, glowing
      g.save();
      glowOn(g, "#ffb04a", 16);
      g.strokeStyle = "#ffcf6a";
      g.lineWidth = 4;
      g.lineCap = "round";
      g.beginPath();
      g.moveTo(250, 70);
      g.quadraticCurveTo(232, 150, 272, 176);
      g.lineTo(266, 260);
      g.stroke();
      g.restore();
      // scissors at the end of the cut
      g.save();
      g.translate(266, 268);
      g.rotate(0.15);
      K.path(
        [
          [-4, -26],
          [2, 6],
        ],
        "#e0e4ea",
        4,
      );
      K.path(
        [
          [4, -26],
          [-2, 6],
        ],
        "#c8ccd2",
        4,
      );
      K.circle(-6, 14, 7, null, "#ff4a5a", 4);
      K.circle(6, 14, 7, null, "#ff4a5a", 4);
      g.restore();
      // tape measure
      g.save();
      g.lineCap = "butt";
      g.strokeStyle = "#ffd23a";
      g.lineWidth = 20;
      g.beginPath();
      g.moveTo(-20, h * 0.95);
      g.bezierCurveTo(200, h * 0.8, 380, h * 1.05, w + 20, h * 0.78);
      g.stroke();
      for (let i = 0; i <= 80; i++) {
        const t = i / 80;
        const [x, y] = bezPt(
          [-20, h * 0.95],
          [200, h * 0.8],
          [380, h * 1.05],
          [w + 20, h * 0.78],
          t,
        );
        const [x2, y2] = bezPt(
          [-20, h * 0.95],
          [200, h * 0.8],
          [380, h * 1.05],
          [w + 20, h * 0.78],
          t + 0.001,
        );
        const a = Math.atan2(y2 - y, x2 - x) + Math.PI / 2;
        const len = i % 5 ? 4 : 8;
        K.path(
          [
            [x - Math.cos(a) * 9, y - Math.sin(a) * 9],
            [x - Math.cos(a) * (9 - len), y - Math.sin(a) * (9 - len)],
          ],
          "#3a2a10",
          1,
        );
      }
      g.restore();
      // pins
      for (const [x, y, c] of [
        [90, 90, "#ff4a5a"],
        [240, 320, "#3a8aff"],
        [470, 320, "#ff4a5a"],
        [600, 240, "#f2f2f2"],
      ]) {
        K.path(
          [
            [x, y],
            [x + 14, y + 10],
          ],
          "#c8ccd2",
          1.5,
        );
        K.circle(x, y, 4.5, c);
      }
      K.box(
        w - 200,
        22,
        178,
        36,
        18,
        "rgba(10,40,30,0.7)",
        "rgba(255,207,106,0.6)",
      );
      K.text(
        "Cut along the glow · 1.5 cm",
        w - 111,
        44,
        `600 11px ${INTER}`,
        "#ffe3a8",
        "center",
      );
    },
  },

  {
    id: "world-knit-chart",
    cat: "Fashion",
    /** A knitting agent: a close-up of fair-isle stitches with the chart beside it, the current row lit */
    draw(g, K) {
      const { w, h } = K;
      K.fill("#7a1420");
      const red = "#b8202e";
      const cream = "#f4e6c8";
      const navy = "#1c2a4a";
      const colour = (c, r) => {
        const rr = ((r % 24) + 24) % 24;
        if (rr === 0 || rr === 23 || rr === 12) return navy;
        if (rr >= 2 && rr <= 10) {
          const d = Math.abs((c % 8) - 4) + Math.abs(rr - 6);
          return d === 3 || d === 0 ? cream : red;
        }
        if (rr >= 14 && rr <= 21) {
          const cx = ((c + 4) % 12) - 6;
          const ry = rr - 17;
          const on =
            (cx === 0 && Math.abs(ry) <= 3) ||
            (ry === 0 && Math.abs(cx) <= 3) ||
            (Math.abs(cx) === Math.abs(ry) && Math.abs(cx) <= 2);
          return on ? cream : red;
        }
        return (c + rr) % 2 ? red : cream;
      };
      const sw = 16;
      const sh = 13;
      const curRow = 17;
      const cols = Math.ceil(w / sw) + 1;
      const rows = Math.ceil(h / sh) + 2;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const col = colour(c, r);
          const x = c * sw;
          const y = r * sh - 6;
          for (const side of [-1, 1]) {
            g.beginPath();
            g.ellipse(x + side * 3.8, y, 4.8, 8.6, side * 0.55, 0, TAU);
            g.fillStyle = col;
            g.fill();
            g.strokeStyle = "rgba(0,0,0,0.3)";
            g.lineWidth = 1;
            g.stroke();
            g.beginPath();
            g.ellipse(
              x + side * 3.2 - 0.8,
              y - 2,
              1.4,
              4.5,
              side * 0.55,
              0,
              TAU,
            );
            g.fillStyle = "rgba(255,255,255,0.18)";
            g.fill();
          }
        }
      }
      // current row
      g.save();
      g.globalCompositeOperation = "lighter";
      g.fillStyle = "rgba(255,220,120,0.22)";
      g.fillRect(0, curRow * sh - 14, w, sh + 2);
      g.restore();
      // vignette
      g.fillStyle = K.rad(w * 0.35, h / 2, h * 0.3, w * 0.75, [
        [0, "rgba(0,0,0,0)"],
        [1, "rgba(30,0,10,0.6)"],
      ]);
      g.fillRect(0, 0, w, h);
      // the chart
      const cw = w * 0.3;
      const cx0 = w - cw - 24;
      const cy0 = 24;
      const ch = h - 48;
      g.save();
      glowOn(g, "rgba(0,0,0,0.5)", 24);
      K.box(cx0, cy0, cw, ch, 8, "#fbf4e4");
      g.restore();
      const n = 12;
      const cell = (cw - 24) / n;
      const nr = Math.floor((ch - 60) / cell);
      for (let r = 0; r < nr; r++) {
        for (let c = 0; c < n; c++) {
          const v = colour(c, r);
          g.fillStyle =
            v === cream ? "#fbf4e4" : v === navy ? "#2a3a6a" : "#d8323e";
          g.fillRect(
            cx0 + 12 + c * cell,
            cy0 + 40 + r * cell,
            cell - 1,
            cell - 1,
          );
        }
      }
      const hr = curRow - 0;
      if (hr < nr) {
        g.save();
        glowOn(g, "#ffc83a", 10);
        K.box(
          cx0 + 9,
          cy0 + 40 + hr * cell - 3,
          cw - 18,
          cell + 5,
          3,
          null,
          "#ffb020",
          2.5,
        );
        g.restore();
        arrowHead(g, cx0 + 6, cy0 + 40 + hr * cell + cell / 2, 0, 9, "#ffb020");
      }
      K.text(
        "ROW 18 · 7 of 12",
        cx0 + 12,
        cy0 + 24,
        `700 11px ${MONO}`,
        "#3a1418",
      );
      // needle and yarn
      g.save();
      g.lineCap = "round";
      K.path(
        [
          [20, h * 0.08],
          [w * 0.55, h * 0.02],
        ],
        "#c8925a",
        8,
      );
      K.circle(20, h * 0.08, 7, "#a06a3a");
      g.strokeStyle = cream;
      g.lineWidth = 3;
      g.beginPath();
      g.moveTo(w * 0.42, h * 0.04);
      g.bezierCurveTo(w * 0.5, h * 0.2, w * 0.58, h * 0.0, w * 0.64, h * 0.12);
      g.stroke();
      g.restore();
      K.box(24, h - 52, 150, 30, 15, "rgba(28,42,74,0.85)");
      K.text(
        "Purl · knit 3, cream 1",
        99,
        h - 33,
        `600 11px ${INTER}`,
        cream,
        "center",
      );
    },
  },

  // ── Architecture ──

  {
    id: "world-dusk-lighting",
    cat: "Architecture",
    /** A lighting designer: a cutaway living room at dusk, pools of warm lamplight, the colour temperature dialled */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.lin(0, 0, 0, h, [
          [0, "#0c0e22"],
          [1, "#05060f"],
        ]),
      );
      const s = Math.min(24, h / 16.6);
      const P = iso(w * 0.5, h * 0.38, s);
      const N = 10;
      const H = 6;
      // walls
      poly(g, [P(0, 0, 0), P(0, N, 0), P(0, N, H), P(0, 0, H)]);
      g.fillStyle = "#2a2c50";
      g.fill();
      poly(g, [P(0, 0, 0), P(N, 0, 0), P(N, 0, H), P(0, 0, H)]);
      g.fillStyle = "#34365e";
      g.fill();
      // floor planks
      poly(g, [P(0, 0), P(N, 0), P(N, N), P(0, N)]);
      g.fillStyle = "#3e2e36";
      g.fill();
      for (let i = 1; i < 14; i++)
        K.path([P((i * N) / 14, 0), P((i * N) / 14, N)], "rgba(0,0,0,0.18)", 1);
      // window on the left wall
      const win = [P(0, 2, 1.8), P(0, 6.5, 1.8), P(0, 6.5, 5), P(0, 2, 5)];
      poly(g, win);
      g.fillStyle = K.lin(0, win[3][1], 0, win[0][1], [
        [0, "#3a2a7a"],
        [0.55, "#d0508a"],
        [1, "#ffa45a"],
      ]);
      g.fill();
      g.save();
      poly(g, win);
      g.clip();
      for (let i = 0; i < 9; i++) {
        const y = 2 + i * 0.5;
        const top = 1.8 + 0.4 + R() * 1.2;
        poly(g, [
          P(0, y, 1.7),
          P(0, y + 0.5, 1.7),
          P(0, y + 0.5, top),
          P(0, y, top),
        ]);
        g.fillStyle = "#1a1438";
        g.fill();
      }
      g.restore();
      poly(g, win);
      g.strokeStyle = "#1a1a2a";
      g.lineWidth = 4;
      g.stroke();
      K.path([P(0, 4.25, 1.8), P(0, 4.25, 5)], "#1a1a2a", 3);
      // window light on the floor
      g.save();
      g.globalCompositeOperation = "lighter";
      poly(g, [P(0.1, 2), P(0.1, 6.5), P(3.5, 7.5), P(3.5, 3)]);
      g.fillStyle = "rgba(255,120,140,0.12)";
      g.fill();
      g.restore();
      // rug, sofa, table
      poly(g, [P(2, 2.5), P(8, 2.5), P(8, 7.5), P(2, 7.5)]);
      g.fillStyle = "#6a3a4a";
      g.fill();
      isoBox(g, P, 2.5, 0.2, 0, 7.5, 2.2, 1.1, "#8a6a7a", "#5a3e4e", "#4a3040");
      isoBox(
        g,
        P,
        2.5,
        0.2,
        1.1,
        7.5,
        0.8,
        2.4,
        "#9a7a8a",
        "#6a4e5e",
        "#4a3040",
      );
      isoBox(g, P, 4, 4, 0, 6.5, 6, 0.9, "#c89a6a", "#8a5e3a", "#6a4a2a");
      // floor lamp
      K.path([P(8.6, 1.2, 0), P(8.6, 1.2, 4.2)], "#c8b8a0", 2.5);
      const [lx, ly] = P(8.6, 1.2, 4.5);
      // pendant
      const [qx, qy] = P(5.25, 5, 3.4);
      K.path([P(5.25, 5, H), [qx, qy]], "#888", 1.5);
      // light pools
      g.save();
      g.globalCompositeOperation = "lighter";
      const [fx, fy] = P(8, 2.5, 0);
      g.fillStyle = K.rad(fx, fy, 0, 190, [
        [0, "rgba(255,170,80,0.5)"],
        [1, "rgba(255,170,80,0)"],
      ]);
      g.fillRect(0, 0, w, h);
      g.fillStyle = K.rad(lx, ly, 0, 120, [
        [0, "rgba(255,190,110,0.55)"],
        [1, "rgba(255,190,110,0)"],
      ]);
      g.fillRect(0, 0, w, h);
      const [tx, ty] = P(5.25, 5, 0.9);
      poly(g, [
        [qx - 10, qy],
        [qx + 10, qy],
        [tx + 90, ty + 10],
        [tx - 90, ty + 10],
      ]);
      g.fillStyle = K.lin(0, qy, 0, ty, [
        [0, "rgba(255,210,140,0.4)"],
        [1, "rgba(255,210,140,0.04)"],
      ]);
      g.fill();
      g.fillStyle = K.rad(tx, ty, 0, 110, [
        [0, "rgba(255,200,120,0.55)"],
        [1, "rgba(255,200,120,0)"],
      ]);
      g.fillRect(0, 0, w, h);
      g.restore();
      // shades
      g.save();
      glowOn(g, "#ffb060", 24);
      poly(g, [
        [lx - 14, ly + 10],
        [lx + 14, ly + 10],
        [lx + 9, ly - 12],
        [lx - 9, ly - 12],
      ]);
      g.fillStyle = "#ffd8a0";
      g.fill();
      poly(g, [
        [qx - 18, qy],
        [qx + 18, qy],
        [qx + 6, qy - 14],
        [qx - 6, qy - 14],
      ]);
      g.fillStyle = "#ffe0b0";
      g.fill();
      g.restore();
      // the agent's controls
      g.save();
      g.setLineDash([3, 4]);
      ell(g, fx, fy, 70, 34, null, "rgba(255,220,170,0.8)", 1.5);
      g.restore();
      K.text("dim 40%", fx + 50, fy + 40, `700 20px ${CAVEAT}`, "#ffd8a0");
      const bx = w - 200;
      const by = h - 64;
      K.box(
        bx,
        by,
        176,
        44,
        22,
        "rgba(20,18,40,0.8)",
        "rgba(255,210,160,0.35)",
      );
      K.box(
        bx + 16,
        by + 26,
        144,
        6,
        3,
        K.lin(bx + 16, 0, bx + 160, 0, [
          [0, "#ff9a3a"],
          [0.5, "#fff2d8"],
          [1, "#9ad0ff"],
        ]),
      );
      K.circle(bx + 40, by + 29, 8, "#fff", "#ff9a3a", 2);
      K.text(
        "2700 K · warm evening",
        bx + 16,
        by + 17,
        `600 10px ${INTER}`,
        "#ffe3c0",
      );
      K.text("Lumen", 24, 36, `italic 500 24px ${SERIF}`, "#ffd8a0");
    },
  },

  {
    id: "world-city-shadows",
    cat: "Architecture",
    /** An urban-planning agent: a city from above at golden hour, a proposed tower's shadow swept through the day */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill("#f0c890");
      const sx = -1.1;
      const sy = 0.65;
      const blocks = [];
      const bs = 92;
      for (let by = -1; by < h / bs + 1; by++) {
        for (let bx = -1; bx < w / bs + 1; bx++) {
          const x = bx * bs + 14;
          const y = by * bs + 14;
          if ((bx === 2 && by === 2) || (bx === 3 && by === 2)) {
            blocks.push({ park: true, x, y });
            continue;
          }
          const n = 1 + Math.floor(R() * 3);
          for (let i = 0; i < n; i++) {
            const bw = 22 + R() * 34;
            const bh = 22 + R() * 34;
            blocks.push({
              x: x + R() * (bs - 28 - bw),
              y: y + R() * (bs - 28 - bh),
              bw,
              bh,
              z: 10 + R() * 40,
            });
          }
        }
      }
      // streets
      g.fillStyle = "#f8e2bc";
      for (let i = -1; i < w / bs + 1; i++) g.fillRect(i * bs, 0, 14, h);
      for (let j = -1; j < h / bs + 1; j++) g.fillRect(0, j * bs, w, 14);
      // parks
      for (const b of blocks) {
        if (!b.park) continue;
        K.box(b.x, b.y, bs - 14, bs - 14, 4, "#9ac06a");
        for (let i = 0; i < 8; i++)
          K.circle(
            b.x + 10 + R() * (bs - 34),
            b.y + 10 + R() * (bs - 34),
            6 + R() * 5,
            "#6a9a4a",
          );
      }
      // the new tower's shadow through the day
      const tx = w * 0.43;
      const ty = h * 0.32;
      const tw = 52;
      const tz = 150;
      const shadowOf = (x, y, bw, bh, z, vx, vy) => {
        const dx = vx * z;
        const dy = vy * z;
        const pts = [
          [x, y],
          [x + bw, y],
          [x + bw, y + bh],
          [x, y + bh],
        ];
        poly(g, hull([...pts, ...pts.map(([px, py]) => [px + dx, py + dy])]));
      };
      const hours = [
        [-1.2, 0.2],
        [-0.8, 0.6],
        [-0.2, 0.9],
        [0.5, 0.75],
        [1.0, 0.35],
      ];
      g.save();
      hours.forEach(([vx, vy], i) => {
        shadowOf(tx, ty, tw, tw, tz, vx, vy);
        g.fillStyle = `rgba(120,60,200,${i === 1 ? 0.0 : 0.16})`;
        g.fill();
      });
      g.restore();
      // shadows of everything
      g.save();
      g.fillStyle = "rgba(80,40,110,0.42)";
      for (const b of blocks) {
        if (b.park) continue;
        shadowOf(b.x, b.y, b.bw, b.bh, b.z, sx, sy);
        g.fill();
      }
      shadowOf(tx, ty, tw, tw, tz, -0.8, 0.6);
      g.fillStyle = "rgba(90,30,160,0.55)";
      g.fill();
      g.restore();
      // roofs
      const roofs = ["#fbeee0", "#f2d8c0", "#e8c8b0", "#fff6ea", "#e0d0e8"];
      for (const b of blocks) {
        if (b.park) continue;
        K.box(b.x, b.y, b.bw, b.bh, 2, roofs[Math.floor(R() * roofs.length)]);
        g.fillStyle = "rgba(255,255,255,0.6)";
        g.fillRect(b.x + b.bw - 3, b.y, 3, b.bh);
        g.fillRect(b.x, b.y, b.bw, 3);
      }
      // the tower
      g.save();
      glowOn(g, "#ff6a2a", 20);
      K.box(tx, ty, tw, tw, 3, "#ff8a4a", "#fff", 2.5);
      g.restore();
      K.path(
        [
          [tx + 8, ty + 8],
          [tx + tw - 8, ty + tw - 8],
        ],
        "rgba(255,255,255,0.6)",
        1.5,
      );
      K.path(
        [
          [tx + tw - 8, ty + 8],
          [tx + 8, ty + tw - 8],
        ],
        "rgba(255,255,255,0.6)",
        1.5,
      );
      ["9h", "12h", "15h", "18h"].forEach((lab, i) => {
        const [vx, vy] = hours[[0, 2, 3, 4][i]];
        K.text(
          lab,
          tx + tw / 2 + vx * tz * 0.9,
          ty + tw / 2 + vy * tz * 0.9,
          `700 11px ${MONO}`,
          "#4a1a80",
          "center",
        );
      });
      // sun dial
      const dx = w - 70;
      const dy = 70;
      K.circle(dx, dy, 52, "rgba(255,250,240,0.85)");
      g.strokeStyle = "#e8a04a";
      g.lineWidth = 2;
      g.beginPath();
      g.arc(dx, dy + 14, 36, Math.PI, TAU);
      g.stroke();
      const a = Math.PI * 1.22;
      g.save();
      glowOn(g, "#ffb02a", 14);
      K.circle(dx + Math.cos(a) * 36, dy + 14 + Math.sin(a) * 36, 8, "#ffb02a");
      g.restore();
      K.text("10:40", dx, dy + 34, `700 11px ${MONO}`, "#7a4a12", "center");
      K.box(20, h - 58, 270, 38, 19, "#4a1a80");
      K.text(
        "New tower shades the park 41 min a day",
        155,
        h - 34,
        `600 11px ${INTER}`,
        "#fff",
        "center",
      );
    },
  },

  // ── Design ──

  {
    id: "world-poster-layout",
    cat: "Design",
    /** A poster design agent: a bold geometric poster on the desk, guides snapping a circle into place, variants beside it */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill("#232327");
      for (let i = 0; i < 500; i++) {
        g.fillStyle = "rgba(255,255,255,0.05)";
        g.fillRect(
          Math.floor(R() * 40) * 16,
          Math.floor(R() * 30) * 16,
          1.5,
          1.5,
        );
      }
      const pw = Math.min(270, h * 0.66);
      const ph = h * 0.88;
      const px = (w - pw) / 2 + 30;
      const py = (h - ph) / 2;
      const poster = (x, y, ww, hh, sc) => {
        g.save();
        g.translate(x, y);
        g.scale(sc, sc);
        const W = ww / sc;
        const H = hh / sc;
        g.fillStyle = "#ff5a1f";
        g.fillRect(0, 0, W, H);
        g.save();
        g.translate(W * 0.08, H * 0.55);
        g.rotate(-0.12);
        g.fillStyle = "#1f4bff";
        g.fillRect(0, 0, W * 0.6, H * 0.2);
        g.restore();
        K.circle(W * 0.58, H * 0.36, W * 0.34, "#111014");
        K.circle(W * 0.58, H * 0.36, W * 0.14, "#f6eedc");
        for (let i = 0; i < 6; i++)
          K.path(
            [
              [W * 0.06, H * 0.08 + i * 6],
              [W * 0.3, H * 0.08 + i * 6],
            ],
            "#111014",
            1.5,
          );
        K.text(
          "NIGHT",
          W * 0.06,
          H * 0.86,
          `400 ${Math.round(W * 0.3)}px ${BEBAS}`,
          "#f6eedc",
        );
        K.text(
          "SWIM",
          W * 0.06,
          H * 0.97,
          `400 ${Math.round(W * 0.3)}px ${BEBAS}`,
          "#111014",
        );
        g.restore();
      };
      g.save();
      glowOn(g, "rgba(0,0,0,0.6)", 30);
      g.shadowOffsetY = 12;
      g.fillStyle = "#ff5a1f";
      g.fillRect(px, py, pw, ph);
      g.restore();
      poster(px, py, pw, ph, 1);
      // ghost of where the circle was
      g.save();
      g.setLineDash([4, 4]);
      K.circle(
        px + pw * 0.48,
        py + ph * 0.3,
        pw * 0.34,
        null,
        "rgba(255,255,255,0.55)",
        1.2,
      );
      g.restore();
      // guides
      const mag = "#ff2bd6";
      const ccx = px + pw * 0.58;
      const ccy = py + ph * 0.36;
      const cr = pw * 0.34;
      K.path(
        [
          [ccx, py - 10],
          [ccx, py + ph + 10],
        ],
        mag,
        1.2,
      );
      K.path(
        [
          [px - 10, ccy],
          [px + pw + 10, ccy],
        ],
        mag,
        1.2,
      );
      K.path(
        [
          [px + pw * 0.06, py - 10],
          [px + pw * 0.06, py + ph + 10],
        ],
        "rgba(255,43,214,0.5)",
        1,
      );
      // selection
      K.box(ccx - cr, ccy - cr, cr * 2, cr * 2, 0, null, "#2a8cff", 1.5);
      for (const [hx, hy] of [
        [-1, -1],
        [0, -1],
        [1, -1],
        [1, 0],
        [1, 1],
        [0, 1],
        [-1, 1],
        [-1, 0],
      ]) {
        K.box(
          ccx + hx * cr - 4,
          ccy + hy * cr - 4,
          8,
          8,
          1,
          "#fff",
          "#2a8cff",
          1.5,
        );
      }
      // cursor
      const mx = ccx + cr + 6;
      const my = ccy + cr + 6;
      poly(g, [
        [mx, my],
        [mx, my + 22],
        [mx + 6, my + 16],
        [mx + 11, my + 26],
        [mx + 15, my + 24],
        [mx + 10, my + 14],
        [mx + 18, my + 14],
      ]);
      g.fillStyle = "#fff";
      g.fill();
      g.strokeStyle = "#111";
      g.lineWidth = 1.2;
      g.stroke();
      K.box(mx + 22, my + 10, 120, 22, 11, mag);
      K.text(
        "snapped to the third",
        mx + 82,
        my + 25,
        `600 10px ${INTER}`,
        "#fff",
        "center",
      );
      // variants
      const vw = 62;
      const vh = vw * (ph / pw);
      for (let i = 0; i < 3; i++) {
        const vx = 26;
        const vy = 24 + i * (vh + 14);
        if (vy + vh > h) break;
        g.save();
        g.globalAlpha = i === 0 ? 1 : 0.75;
        poster(vx, vy, vw, vh, vw / pw);
        g.restore();
        if (i === 1) {
          g.save();
          g.globalCompositeOperation = "hue";
          g.fillStyle = "#2a9a7a";
          g.fillRect(vx, vy, vw, vh);
          g.restore();
        }
        if (i === 2) {
          g.save();
          g.globalCompositeOperation = "hue";
          g.fillStyle = "#c83aff";
          g.fillRect(vx, vy, vw, vh);
          g.restore();
        }
        if (i === 0)
          K.box(vx - 4, vy - 4, vw + 8, vh + 8, 4, null, "#2a8cff", 2);
      }
      // palette
      ["#ff5a1f", "#1f4bff", "#111014", "#f6eedc"].forEach((c, i) => {
        K.circle(w - 34, 40 + i * 34, 12, c, "rgba(255,255,255,0.3)", 1.5);
      });
    },
  },

  {
    id: "world-type-design",
    cat: "Design",
    /** A type-design agent: a giant S on its metric lines, nodes and handles out, a smoother terminal suggested */
    draw(g, K) {
      const { w, h } = K;
      K.fill("#0f1428");
      const base = h * 0.84;
      const xh = h * 0.12;
      const metrics = [
        [h * 0.12, "CAP 700"],
        [h * 0.28, "X 520"],
        [base, "BASELINE 0"],
      ];
      for (const [y, lab] of metrics) {
        K.path(
          [
            [0, y],
            [w, y],
          ],
          "rgba(140,170,255,0.3)",
          1,
        );
        K.text(
          lab,
          w - 18,
          y - 6,
          `600 9px ${MONO}`,
          "rgba(170,195,255,0.7)",
          "right",
        );
      }
      void xh;
      const cx = w * 0.46;
      const S = (y) => [cx + y[0], y[1]];
      const p = {
        a: S([90, h * 0.24]),
        b1: S([60, h * 0.1]),
        b2: S([-120, h * 0.08]),
        b: S([-110, h * 0.32]),
        c1: S([-100, h * 0.5]),
        c2: S([110, h * 0.42]),
        c: S([110, h * 0.64]),
        d1: S([110, h * 0.88]),
        d2: S([-90, h * 0.9]),
        d: S([-110, h * 0.7]),
      };
      const spine = () => {
        g.beginPath();
        g.moveTo(...p.a);
        g.bezierCurveTo(...p.b1, ...p.b2, ...p.b);
        g.bezierCurveTo(...p.c1, ...p.c2, ...p.c);
        g.bezierCurveTo(...p.d1, ...p.d2, ...p.d);
      };
      g.lineCap = "butt";
      g.lineJoin = "round";
      spine();
      g.strokeStyle = "#f5ecd8";
      g.lineWidth = h * 0.15;
      g.stroke();
      spine();
      g.strokeStyle = "#0f1428";
      g.lineWidth = h * 0.15 - 3;
      g.globalAlpha = 0.08;
      g.stroke();
      g.globalAlpha = 1;
      // the agent's suggestion for the lower terminal
      g.save();
      g.setLineDash([6, 5]);
      g.strokeStyle = "#ff6a5a";
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(...p.c);
      g.bezierCurveTo(
        p.c[0] + 4,
        p.c[1] + 70,
        p.d[0] + 40,
        p.d[1] + 70,
        p.d[0] - 20,
        p.d[1] - 30,
      );
      g.stroke();
      g.restore();
      K.text(
        "smoother terminal?",
        p.d[0] - 150,
        p.d[1] - 50,
        `700 24px ${CAVEAT}`,
        "#ff8a7a",
      );
      // nodes and handles
      const handle = (n, c) => {
        K.path([n, c], "#5ad0ff", 1.2);
        K.circle(c[0], c[1], 4.5, "#0f1428", "#5ad0ff", 1.8);
      };
      handle(p.a, p.b1);
      handle(p.b, p.b2);
      handle(p.b, p.c1);
      handle(p.c, p.c2);
      handle(p.c, p.d1);
      handle(p.d, p.d2);
      for (const n of [p.a, p.b, p.c, p.d]) {
        g.save();
        glowOn(g, "#5ad0ff", 10);
        K.box(n[0] - 5.5, n[1] - 5.5, 11, 11, 1.5, "#5ad0ff");
        g.restore();
      }
      K.box(p.b[0] - 8, p.b[1] - 8, 16, 16, 2, null, "#ffffff", 1.5);
      // specimen strip
      K.text(
        "Wren Display · Black",
        24,
        34,
        `600 11px ${INTER}`,
        "rgba(220,230,255,0.75)",
      );
      K.text(
        "S",
        w - 70,
        h * 0.62,
        `800 52px ${SERIF}`,
        "rgba(90,208,255,0.35)",
        "center",
      );
    },
  },

  {
    id: "world-palette-fan",
    cat: "Design",
    /** A colour-palette agent: a fan deck of paint chips spread open, one pulled out to match a sky it sampled */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.lin(0, 0, w, h, [
          [0, "#2e3a4a"],
          [1, "#161c26"],
        ]),
      );
      for (let i = 0; i < 600; i++) {
        g.fillStyle = `rgba(255,255,255,${R() * 0.05})`;
        g.fillRect(R() * w, R() * h, 2, 2);
      }
      // the sampled view: a painted harbour at dusk
      const vx = w * 0.6;
      const vy = h * 0.08;
      const vw = w * 0.34;
      const vh = vw * 0.66;
      g.save();
      g.translate(vx + vw / 2, vy + vh / 2);
      g.rotate(0.05);
      g.translate(-vw / 2, -vh / 2);
      g.save();
      glowOn(g, "rgba(0,0,0,0.5)", 20);
      K.box(-8, -8, vw + 16, vh + 30, 3, "#f6f0e4");
      g.restore();
      g.fillStyle = K.lin(0, 0, 0, vh, [
        [0, "#4a4ab0"],
        [0.5, "#ff8a6a"],
        [0.75, "#ffc46a"],
        [0.76, "#2a6a8a"],
        [1, "#1a3a5a"],
      ]);
      g.fillRect(0, 0, vw, vh);
      K.circle(vw * 0.62, vh * 0.66, 16, "#fff0c8");
      for (let i = 0; i < 12; i++)
        g.fillRect(
          vw * 0.62 - 14 + R() * 28,
          vh * 0.78 + i * 2.5,
          6 + R() * 18,
          1.5,
        );
      g.fillStyle = "#1a1830";
      for (let i = 0; i < 6; i++) {
        const bx = 10 + i * 18;
        g.fillRect(bx, vh * 0.75 - 14 - R() * 20, 14, 40);
      }
      K.path(
        [
          [vw * 0.8, vh * 0.76],
          [vw * 0.8, vh * 0.4],
        ],
        "#1a1830",
        2,
      );
      poly(g, [
        [vw * 0.72, vh * 0.78],
        [vw * 0.92, vh * 0.78],
        [vw * 0.88, vh * 0.84],
        [vw * 0.75, vh * 0.84],
      ]);
      g.fillStyle = "#1a1830";
      g.fill();
      K.text(
        "late summer harbour",
        2,
        vh + 16,
        `700 17px ${CAVEAT}`,
        "#3a3040",
      );
      // the sample point
      K.circle(vw * 0.4, vh * 0.42, 10, null, "#ffffff", 2.5);
      K.circle(vw * 0.4, vh * 0.42, 3, "#ffffff");
      g.restore();
      // the fan deck
      const pxv = w * 0.22;
      const pyv = h * 0.9;
      const cols = [
        ["#2a2a6a", "#4a4ab0", "#8a8ae0"],
        ["#5a2a7a", "#8a4ab0", "#c08ae0"],
        ["#8a2a4a", "#d0507a", "#f2a0b8"],
        ["#b0402a", "#ff6a4a", "#ffb0a0"],
        ["#c0602a", "#ff8a4a", "#ffc4a0"],
        ["#c0902a", "#ffc46a", "#ffe6b0"],
        ["#1a5a6a", "#2a8a9a", "#8ad0d8"],
        ["#1a3a5a", "#2a5a8a", "#8ab0d8"],
      ];
      const L = h * 0.82;
      const sw = 54;
      const pick = 3;
      cols.forEach((c, i) => {
        const a = -Math.PI / 2 - 0.5 + i * 0.16 + (i > pick ? 0.1 : 0);
        const out = i === pick ? 26 : 0;
        g.save();
        g.translate(pxv, pyv);
        g.rotate(a + Math.PI / 2);
        g.translate(0, -out);
        g.save();
        glowOn(
          g,
          i === pick ? "rgba(255,120,80,0.7)" : "rgba(0,0,0,0.45)",
          i === pick ? 30 : 12,
        );
        K.box(-sw / 2, -L, sw, L, 5, "#f6f2ea");
        g.restore();
        for (let k = 0; k < 3; k++) {
          K.box(
            -sw / 2 + 4,
            -L + 6 + k * (L * 0.2),
            sw - 8,
            L * 0.2 - 5,
            3,
            c[k],
          );
        }
        K.text(
          `${42 + i}-${3 - (i % 3)}`,
          -sw / 2 + 6,
          -L + L * 0.62 + 12,
          `700 9px ${MONO}`,
          "#3a3040",
        );
        g.restore();
      });
      K.circle(pxv, pyv, 9, "#c8c0b0", "#6a6050", 2);
      // the agent's line from the sample to the chip
      const pa = -0.5 + pick * 0.16;
      const tx = pxv + Math.sin(pa) * (L * 0.5 + 26);
      const ty = pyv - Math.cos(pa) * (L * 0.5 + 26);
      g.save();
      g.setLineDash([3, 6]);
      g.lineCap = "round";
      g.strokeStyle = "#ffffff";
      g.lineWidth = 2.5;
      g.beginPath();
      g.moveTo(vx + vw * 0.4, vy + vh * 0.44);
      g.quadraticCurveTo(w * 0.45, h * 0.5, tx, ty);
      g.stroke();
      g.restore();
      K.circle(tx, ty, 9, null, "#ffffff", 2.5);
      K.box(w * 0.5, h * 0.62, w * 0.44, 56, 12, "#f6f2ea");
      K.circle(w * 0.5 + 28, h * 0.62 + 28, 16, "#ff6a4a");
      K.text(
        "Ember 45-2",
        w * 0.5 + 54,
        h * 0.62 + 24,
        `600 17px ${SERIF}`,
        "#2a2030",
      );
      K.text(
        "98% match · walls, with 49-2 trim",
        w * 0.5 + 54,
        h * 0.62 + 42,
        `500 10px ${INTER}`,
        "#6a6070",
      );
      K.text("Swatch", w - 24, h - 22, `400 26px ${BEBAS}`, "#f6f2ea", "right");
    },
  },
];
