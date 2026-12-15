// The wall's "hand" cards: agents whose scenes come in hand-drawn and
// graphic-design looks (ink, pencil, crayon, sign paint, posters, maps).
import { BEBAS, INTER, MONO, SERIF } from "../cardkit.js";

const TAU = Math.PI * 2;
const CAVEAT = "Caveat, cursive";
const DMSERIF = '"DM Serif Display", Georgia, serif';
const MICH = "Michroma, Inter, sans-serif";

// grain: n tiny marks over a rectangle, in one colour
function grain(g, K, n, color, x = 0, y = 0, w = K.w, h = K.h, s = 1.2) {
  g.fillStyle = color;
  for (let i = 0; i < n; i++) {
    g.fillRect(x + K.R() * w, y + K.R() * h, s, s);
  }
}

// a hand line through points, each nudged a little
function ink(g, K, pts, color, lw = 1.2, j = 1) {
  g.strokeStyle = color;
  g.lineWidth = lw;
  g.lineCap = "round";
  g.lineJoin = "round";
  g.beginPath();
  pts.forEach(([x, y], i) => {
    const px = x + (K.R() - 0.5) * j;
    const py = y + (K.R() - 0.5) * j;
    i ? g.lineTo(px, py) : g.moveTo(px, py);
  });
  g.stroke();
}

// a straight hand stroke from a to b, wobbling, overshooting its ends by `over`
function stroke(g, K, x0, y0, x1, y1, color, lw = 1.2, j = 1, over = 0) {
  const d = Math.hypot(x1 - x0, y1 - y0) || 1;
  const ux = (x1 - x0) / d;
  const uy = (y1 - y0) / d;
  const ax = x0 - ux * over;
  const ay = y0 - uy * over;
  const bx = x1 + ux * over;
  const by = y1 + uy * over;
  const n = Math.max(2, Math.ceil(d / 22));
  const pts = [];
  for (let i = 0; i <= n; i++)
    pts.push([ax + ((bx - ax) * i) / n, ay + ((by - ay) * i) / n]);
  ink(g, K, pts, color, lw, j);
}

// a box of four hand strokes
function sbox(g, K, x, y, w, h, color, lw = 1.2, j = 1, over = 0) {
  stroke(g, K, x, y, x + w, y, color, lw, j, over);
  stroke(g, K, x, y + h, x + w, y + h, color, lw, j, over);
  stroke(g, K, x, y, x, y + h, color, lw, j, over);
  stroke(g, K, x + w, y, x + w, y + h, color, lw, j, over);
}

// parallel lines at angle a, every `gap`, clipped to a box or to outline()
function hatch(g, K, x, y, w, h, a, gap, color, lw = 0.8, outline = null) {
  g.save();
  g.beginPath();
  outline ? outline() : g.rect(x, y, w, h);
  g.clip();
  const c = Math.cos(a);
  const s = Math.sin(a);
  const d = Math.hypot(w, h) / 2 + 4;
  const cx = x + w / 2;
  const cy = y + h / 2;
  g.strokeStyle = color;
  g.lineWidth = lw;
  g.beginPath();
  for (let t = -d; t <= d; t += gap) {
    const px = cx - s * t;
    const py = cy + c * t;
    g.moveTo(px - c * d + (K.R() - 0.5) * 3, py - s * d);
    g.lineTo(px + c * d, py + s * d + (K.R() - 0.5) * 3);
  }
  g.stroke();
  g.restore();
}

// a waxy crayon line: three thin, translucent passes
function crayon(g, K, pts, color, lw = 6) {
  g.strokeStyle = color;
  g.lineCap = "round";
  g.lineJoin = "round";
  for (let p = 0; p < 3; p++) {
    g.globalAlpha = 0.5;
    g.lineWidth = lw * (0.55 + K.R() * 0.5);
    g.beginPath();
    pts.forEach(([x, y], i) => {
      const px = x + (K.R() - 0.5) * lw * 0.5;
      const py = y + (K.R() - 0.5) * lw * 0.5;
      i ? g.lineTo(px, py) : g.moveTo(px, py);
    });
    g.stroke();
  }
  g.globalAlpha = 1;
}

// a crayon scribble filling a box (or outline()) side to side
function scribble(g, K, x, y, w, h, color, outline = null, gap = 5, lw = 5) {
  g.save();
  g.beginPath();
  outline ? outline() : g.rect(x, y, w, h);
  g.clip();
  const pts = [];
  for (let yy = y - 4, k = 0; yy < y + h + 6; yy += gap, k++)
    pts.push([k % 2 ? x + w + 6 : x - 6, yy + K.R() * 2]);
  crayon(g, K, pts, color, lw);
  g.restore();
}

// points round an ellipse arc
function arcPts(cx, cy, rx, ry, a0, a1, n = 24) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    pts.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]);
  }
  return pts;
}

// a lumpy closed blob, as a path
function blob(g, cx, cy, rx, ry, p, wob = 0.18) {
  g.beginPath();
  for (let i = 0; i <= 40; i++) {
    const a = (i / 40) * TAU;
    const r =
      1 + wob * Math.sin(2 * a + p) + wob * 0.5 * Math.sin(3 * a + p * 2.3);
    const x = cx + Math.cos(a) * rx * r;
    const y = cy + Math.sin(a) * ry * r;
    i ? g.lineTo(x, y) : g.moveTo(x, y);
  }
  g.closePath();
}

// loose looping scribble, for foliage
function loops(g, K, cx, cy, rx, ry, color, lw = 0.9, turns = 9) {
  const pts = [];
  for (let t = 0; t < turns * TAU; t += 0.45) {
    const r = 0.55 + 0.45 * Math.abs(Math.sin(t * 0.37 + K.R()));
    pts.push([
      cx + Math.cos(t * 1.07) * rx * r + Math.cos(t * 3) * 6,
      cy + Math.sin(t) * ry * r + Math.sin(t * 3) * 6,
    ]);
  }
  ink(g, K, pts, color, lw, 1.5);
}

// a wooden pencil lying at angle a, tip first at (x, y)
function pencil(g, x, y, a, len, body, end = "#e88a9a") {
  g.save();
  g.translate(x, y);
  g.rotate(a);
  g.fillStyle = "rgba(0,0,0,0.18)";
  g.fillRect(6, 4, len, 9);
  g.fillStyle = "#e9c9a0";
  g.beginPath();
  g.moveTo(0, 0);
  g.lineTo(22, -4.5);
  g.lineTo(22, 4.5);
  g.closePath();
  g.fill();
  g.fillStyle = "#333";
  g.beginPath();
  g.moveTo(0, 0);
  g.lineTo(7, -1.5);
  g.lineTo(7, 1.5);
  g.closePath();
  g.fill();
  g.fillStyle = body;
  g.fillRect(22, -4.5, len - 40, 9);
  g.fillStyle = "rgba(255,255,255,0.28)";
  g.fillRect(22, -4.5, len - 40, 2.5);
  g.fillStyle = "rgba(0,0,0,0.2)";
  g.fillRect(22, 2, len - 40, 2.5);
  g.fillStyle = "#b9b9b0";
  g.fillRect(len - 18, -4.8, 8, 9.6);
  g.fillStyle = end;
  g.fillRect(len - 10, -4.5, 10, 9);
  g.restore();
}

// font strings: Inter and Caveat at a size and weight
const sans = (px, wt = 500) => `${wt} ${px}px ${INTER}`;
const hand = (px, wt = 500) => `${wt} ${px}px ${CAVEAT}`;

// flat x, y pairs as points: xy(x0, y0, x1, y1, ...)
function xy(...n) {
  const pts = [];
  for (let i = 0; i < n.length; i += 2) pts.push([n[i], n[i + 1]]);
  return pts;
}

// the hand helpers, bound to one context
const pen = (g, K) => ({
  ln: (...a) => stroke(g, K, ...a),
  box: (...a) => sbox(g, K, ...a),
  ht: (...a) => hatch(g, K, ...a),
  ink: (...a) => ink(g, K, ...a),
  cr: (...a) => crayon(g, K, ...a),
  sc: (...a) => scribble(g, K, ...a),
  loops: (...a) => loops(g, K, ...a),
});

export default [
  // ── Culture and society ──
  {
    id: "hand-sketchbook",
    cat: "Culture and society",
    /** An urban-sketching companion: an ink sketchbook spread of a corner café, hatched and annotated */
    draw(g, K) {
      const P = pen(g, K);
      const { w, h, R } = K;
      const INK = "#1f1b24";
      const PAPER = "#f2ead7";
      K.fill(
        K.lin(0, 0, w, h, [
          [0, "#3d3029"],
          [1, "#211a16"],
        ]),
      );
      grain(g, K, 500, "rgba(255,255,255,0.05)");
      const top = h * 0.06;
      const bot = h * 0.95;
      const L = 22;
      const mid = w * 0.565;
      g.save();
      g.translate(w / 2, h / 2);
      g.rotate(-0.012);
      g.translate(-w / 2, -h / 2);
      g.shadowColor = "rgba(0,0,0,0.55)";
      g.shadowBlur = 8;
      g.shadowOffsetY = 5;
      K.box(L, top, w - 2 * L, bot - top, 5, PAPER);
      g.shadowColor = "transparent";
      g.fillStyle = K.lin(mid - 34, 0, mid + 34, 0, [
        [0, "rgba(90,70,40,0)"],
        [0.5, "rgba(90,70,40,0.28)"],
        [1, "rgba(90,70,40,0)"],
      ]);
      g.fillRect(mid - 34, top, 68, bot - top);
      grain(g, K, 600, "rgba(120,95,60,0.16)", L, top, w - 2 * L, bot - top);

      // the café, in ink
      const bx0 = 76;
      const bx1 = mid - 70;
      const by0 = top + h * 0.12;
      const gy = bot - h * 0.15;
      const fh = gy - by0;
      P.ln(bx0 - 8, by0, bx1 + 8, by0, INK, 1.6, 1, 3);
      P.ln(bx0 - 4, by0 + 6, bx1 + 4, by0 + 6, INK, 1, 1);
      P.ln(bx0, by0 + 6, bx0, gy, INK, 1.4, 1, 4);
      P.ln(bx1, by0 + 6, bx1, gy, INK, 1.4, 1, 4);
      P.ht(bx1 - 26, by0 + 8, 26, fh - 8, 1.25, 5, "rgba(31,27,36,0.5)", 0.7);
      // two rows of shuttered windows
      for (let row = 0; row < 2; row++) {
        const wy = by0 + 16 + row * fh * 0.25;
        const wh = fh * 0.17;
        for (let i = 0; i < 4; i++) {
          const wx = bx0 + 16 + i * ((bx1 - bx0 - 52) / 3);
          P.box(wx, wy, 20, wh, INK, 1.1, 0.8, 1);
          P.ht(wx, wy, 20, wh * 0.7, 0.9, 2.2, INK, 0.7);
          P.ln(wx + 10, wy, wx + 10, wy + wh, INK, 0.8, 0.5);
          P.ln(wx - 4, wy + wh + 2, wx + 24, wy + wh + 2, INK, 1.3, 0.6);
          P.box(wx - 7, wy, 6, wh, INK, 0.7, 0.6);
          P.box(wx + 21, wy, 6, wh, INK, 0.7, 0.6);
          if (row === 0 && (i === 1 || i === 2)) {
            P.ln(wx - 6, wy + wh * 0.7, wx + 26, wy + wh * 0.7, INK, 0.9);
            for (let k = 0; k <= 6; k++)
              P.ln(
                wx - 6 + k * 5.3,
                wy + wh * 0.7,
                wx - 6 + k * 5.3,
                wy + wh + 2,
                INK,
                0.6,
                0.4,
              );
          }
        }
      }
      // the shop under its striped awning, deep in cross-hatching
      const aw = by0 + fh * 0.56;
      const ab = aw + 22;
      P.ht(bx0 + 6, ab, bx1 - bx0 - 12, gy - ab, 0.8, 3, INK, 0.7);
      P.ht(bx0 + 6, ab, bx1 - bx0 - 12, gy - ab, -0.8, 4, INK, 0.6);
      const dx = (bx0 + bx1) / 2 - 15;
      K.box(dx, ab + 10, 30, gy - ab - 10, 0, PAPER);
      P.box(dx, ab + 10, 30, gy - ab - 10, INK, 1.2);
      P.ht(dx, ab + 10, 30, gy - ab - 10, 1.4, 6, "rgba(31,27,36,0.45)", 0.6);
      const awn = () => {
        g.moveTo(bx0 - 8, ab);
        g.lineTo(bx1 + 8, ab);
        g.lineTo(bx1 - 2, aw);
        g.lineTo(bx0 + 2, aw);
        g.closePath();
      };
      g.save();
      g.beginPath();
      awn();
      g.fillStyle = PAPER;
      g.fill();
      g.shadowColor = "rgba(196,92,58,0.6)";
      g.shadowBlur = 8;
      g.fillStyle = "rgba(201,96,60,0.55)";
      g.fill();
      g.restore();
      for (let k = 0, x = bx0 + 2; x < bx1; x += 14, k++) {
        const t = (x - bx0) / (bx1 - bx0);
        const xb = bx0 - 8 + t * (bx1 - bx0 + 16);
        P.ln(x, aw, xb, ab, INK, 0.8, 0.5);
        if (k % 2)
          P.ht(x, aw, 14, 22, 0.2, 2.4, INK, 0.6, () => {
            g.moveTo(x, aw);
            g.lineTo(x + 14, aw);
            g.lineTo(xb + 14.6, ab);
            g.lineTo(xb, ab);
            g.closePath();
          });
      }
      P.ln(bx0 + 2, aw, bx1 - 2, aw, INK, 1.2);
      for (let x = bx0 - 8; x < bx1 + 6; x += 9.6)
        P.ink(arcPts(x + 4.8, ab, 4.8, 4, 0, Math.PI, 6), INK, 1, 0.3);
      K.text(
        "CAFÉ  DO  LARGO",
        (bx0 + bx1) / 2,
        by0 - 6,
        `600 9px ${SERIF}`,
        INK,
        "center",
      );
      // tables, chairs and two people in front
      for (const [tx, flip] of [
        [bx0 + 34, 1],
        [bx1 - 42, -1],
      ]) {
        const ty = gy - 18;
        g.fillStyle = PAPER;
        g.beginPath();
        g.ellipse(tx, ty, 17, 4.5, 0, 0, TAU);
        g.fill();
        P.ink(arcPts(tx, ty, 17, 4.5, 0, TAU, 16), INK, 1.1, 0.5);
        P.ln(tx, ty + 4, tx, gy + 10, INK, 1.1);
        P.ln(tx - 7, gy + 10, tx + 7, gy + 10, INK, 1);
        const px = tx + flip * 22;
        K.circle(px, ty - 20, 6.5, PAPER);
        P.ink(arcPts(px, ty - 20, 6, 6.5, 0, TAU, 12), INK, 1.1, 0.6);
        g.fillStyle = PAPER;
        g.fillRect(px - 8, ty - 13, 16, 26);
        P.ink(
          xy(
            px - 7,
            ty + 12,
            px - 8,
            ty - 6,
            px,
            ty - 13,
            px + 8,
            ty - 6,
            px + 7,
            ty + 12,
          ),
          INK,
          1.1,
        );
        P.ln(px, ty - 4, tx + flip * 8, ty - 2, INK, 1);
        P.ln(px - 6, ty + 12, px - 6 - flip * 2, gy + 10, INK, 1);
        P.ln(px + 6, ty + 12, px + 6 + flip * 4, gy + 10, INK, 1);
        P.ht(px - 7, ty - 6, 14, 18, 0.7, 2.6, INK, 0.6);
      }
      // the street: kerb, cobbles, a lamp post, a tree
      P.ln(L + 14, gy + 10, mid - 18, gy + 10, INK, 1.5, 1.2);
      P.ln(L + 14, gy + 16, mid - 18, gy + 17, INK, 0.8, 1.2);
      for (let i = 0; i < 40; i++) {
        const x = L + 20 + R() * (mid - L - 50);
        const y = gy + 22 + R() * (bot - gy - 30);
        P.ink(
          arcPts(x, y, 4, 2, Math.PI, TAU, 4),
          "rgba(31,27,36,0.55)",
          0.7,
          0.4,
        );
      }
      const lx = 50;
      P.ln(lx, gy + 10, lx, by0 + fh * 0.32, INK, 1.6, 0.6);
      P.box(lx - 6, by0 + fh * 0.32 - 16, 12, 16, INK, 1, 0.6);
      P.ht(lx - 6, by0 + fh * 0.32 - 16, 12, 16, 0.8, 2, INK, 0.5);
      P.loops(mid - 40, by0 + fh * 0.3, 26, 40, "rgba(31,27,36,0.6)", 0.7, 6);
      P.ln(mid - 42, by0 + fh * 0.5, mid - 44, gy + 10, INK, 1.4, 1);
      P.ln(mid - 37, by0 + fh * 0.5, mid - 36, gy + 10, INK, 1.1, 1);
      for (let i = 0; i < 3; i++) {
        const x = 120 + i * 40 + R() * 10;
        const y = top + 20 + R() * 12;
        P.ink(xy(x - 5, y - 2, x, y + 1, x + 5, y - 3), INK, 0.9, 0.3);
      }

      // the right page: notes, thumbnails, colour dabs
      const rx = mid + 26;
      K.text("Largo do Carmo, 4 pm", rx, top + 38, hand(25, 600), INK);
      K.text(
        "light from the left —",
        rx + 4,
        top + 66,
        hand(19, 500),
        "#4a4450",
      );
      P.ink(
        xy(rx - 2, top + 60, rx - 30, top + 54, mid - 40, by0 + 8),
        "#4a4450",
        1,
        0.5,
      );
      for (let i = 0; i < 2; i++) {
        const tx = rx + 4 + i * 88;
        const ty = top + 86;
        P.box(tx, ty, 72, 48, INK, 1, 0.8);
        P.ht(tx + 8 + i * 22, ty + 12, 30, 30, 0.8, i ? 2 : 3, INK, 0.6);
        P.ht(tx, ty + 36, 72, 12, -0.7, 4, INK, 0.5);
        K.text(i ? "B" : "A", tx + 4, ty + 64, hand(17, 700), INK);
      }
      P.ink(arcPts(rx + 96, top + 145, 10, 9, 0, TAU, 14), "#b5452c", 1.2, 0.8);
      const dabs = [
        ["#c9603c", "sienna"],
        ["#d8a640", "ochre"],
        ["#5c7088", "slate"],
      ];
      dabs.forEach(([c, n], i) => {
        const cx = rx + 22 + i * 62;
        const cy = top + h * 0.48;
        g.save();
        g.shadowColor = c;
        g.shadowBlur = 6;
        g.globalAlpha = 0.7;
        blob(g, cx, cy, 20, 12, i * 2 + R(), 0.12);
        g.fillStyle = c;
        g.fill();
        g.restore();
        K.text(n, cx, cy + 30, hand(16, 500), "#4a4450", "center");
      });
      // the agent's slip, tucked into the page
      const sx = rx;
      const sy = bot - h * 0.3;
      g.save();
      g.translate(sx, sy);
      g.rotate(0.025);
      g.shadowColor = "rgba(60,40,20,0.25)";
      g.shadowBlur = 6;
      g.shadowOffsetY = 2;
      K.box(0, 0, 200, 54, 3, "#fffaf0");
      g.shadowColor = "transparent";
      K.box(0, 0, 4, 54, 0, "#c9603c");
      g.letterSpacing = "1.5px";
      K.text("LINEWORK", 14, 17, sans(9, 800), "#c9603c");
      g.letterSpacing = "0px";
      K.text("Next: shade under the awning", 14, 34, sans(11, 600), INK);
      for (let i = 0; i < 4; i++)
        K.circle(18 + i * 11, 44, 3, i < 3 ? INK : "rgba(31,27,36,0.2)");
      K.text("step 3 of 4", 190, 47, sans(9, 500), "#7a7068", "right");
      g.restore();
      g.restore();
      // a fountain pen across the corner
      g.save();
      g.translate(w - 170, h - 18);
      g.rotate(-0.28);
      g.fillStyle = "rgba(0,0,0,0.3)";
      g.fillRect(4, 5, 150, 10);
      g.fillStyle = "#c9b27a";
      g.beginPath();
      g.moveTo(0, 0);
      g.lineTo(20, -5);
      g.lineTo(20, 5);
      g.closePath();
      g.fill();
      g.fillStyle = K.lin(0, -6, 0, 6, [
        [0, "#3a4a5e"],
        [0.4, "#1a2433"],
        [1, "#0c1119"],
      ]);
      K.rr(20, -6, 130, 12, 5);
      g.fill();
      g.fillStyle = "#d9bd72";
      g.fillRect(60, -6, 4, 12);
      g.restore();
    },
  },

  // ── News and current events ──
  {
    id: "hand-swiss-brief",
    cat: "News and current events",
    /** A morning news agent that sets the day's story as a strict six-column grid poster with one red */
    draw(g, K) {
      const { w, h } = K;
      const RED = "#e2321e";
      const BLK = "#121212";
      K.fill("#eeebe3");
      grain(g, K, 900, "rgba(0,0,0,0.05)");
      const m = 26;
      const gut = 12;
      const cw = (w - 2 * m - 5 * gut) / 6;
      const col = (i) => m + i * (cw + gut);
      // the grid, faintly
      g.fillStyle = "rgba(0,0,0,0.06)";
      for (let i = 0; i < 6; i++) {
        g.fillRect(col(i), 0, 0.8, h);
        g.fillRect(col(i) + cw, 0, 0.8, h);
      }
      for (let y = h / 24; y < h; y += h / 24) g.fillRect(0, y, w, 0.5);
      // the red field, bleeding off the edge
      const fb = h * 0.58;
      K.box(col(3), 0, w - col(3), fb, 0, RED);
      g.save();
      g.beginPath();
      g.rect(col(3), 0, w - col(3), fb);
      g.clip();
      g.letterSpacing = `${-h * 0.03}px`;
      K.text(
        "14",
        col(3) - 6,
        fb + h * 0.06,
        `800 ${h * 0.6}px ${INTER}`,
        "#f6f2ea",
      );
      g.letterSpacing = "0px";
      g.restore();
      K.text("mm of rain overnight", col(3) + 8, 24, sans(11, 600), "#fff");
      K.text(
        "Valley gauge 3",
        col(3) + 8,
        38,
        sans(10, 400),
        "rgba(255,255,255,0.8)",
      );
      // masthead and headline
      K.text("Daybrief", m, 34, sans(15, 800), BLK);
      K.text("Nº 312 · Thursday 07:00", m, 50, sans(10, 500), "#555");
      const hs = h * 0.118;
      g.letterSpacing = "-1.5px";
      const words = ["Rain", "returns", "to the", "valley"];
      words.forEach((t, i) => {
        K.text(t, m - 2, h * 0.27 + i * hs * 0.98, `800 ${hs}px ${INTER}`, BLK);
      });
      g.font = `800 ${hs}px ${INTER}`;
      const vw = g.measureText("valley").width;
      K.text(
        ".",
        m - 2 + vw,
        h * 0.27 + 3 * hs * 0.98,
        `800 ${hs}px ${INTER}`,
        RED,
      );
      g.letterSpacing = "0px";
      // the rule
      g.fillStyle = BLK;
      g.fillRect(m, h * 0.66, w - 2 * m, 2.5);
      K.text(
        "grid 6 × 24 · one colour",
        w - m,
        h * 0.64,
        `500 9px ${MONO}`,
        "#8a8578",
        "right",
      );
      // two columns of text
      const ty = h * 0.72;
      for (let c = 0; c < 2; c++) {
        K.text(
          c ? "Schools open late" : "Roads clear by noon",
          col(c * 1.5),
          ty,
          sans(11, 700),
          BLK,
        );
        K.lines(col(c * 1.5), ty + 10, cw * 1.4, 6, h * 0.033, "#3a3a3a", 2.2);
      }
      // a week of rain, today in red
      const bx = col(3);
      const bw = w - m - bx;
      const base = h * 0.93;
      const vals = [0.15, 0.05, 0.3, 0.1, 0.45, 0.2, 1];
      const days = ["F", "S", "S", "M", "T", "W", "T"];
      vals.forEach((v, i) => {
        const x = bx + i * (bw / 7);
        const bh = v * h * 0.17;
        K.box(x, base - bh, bw / 7 - 8, bh, 0, i === 6 ? RED : BLK);
        K.text(days[i], x, base + 13, sans(9, 600), "#555");
      });
      K.text("Rain, this week", bx, h * 0.71, sans(11, 700), BLK);
      K.text(
        "set from 4 reports",
        w - m,
        h * 0.71,
        sans(9.5, 500),
        "#777",
        "right",
      );
      // vertical slug
      g.save();
      g.translate(w - 12, h * 0.46);
      g.rotate(-Math.PI / 2);
      g.letterSpacing = "3px";
      K.text("WEATHER · LOCAL", 0, 0, sans(8, 700), "#fff", "center");
      g.letterSpacing = "0px";
      g.restore();
    },
  },

  // ── Design ──
  {
    id: "hand-memphis-wall",
    cat: "Design",
    /** A pattern agent composing a café wall from loud Memphis shapes, squiggles and confetti */
    draw(g, K) {
      const P = pen(g, K);
      const { w, h, R } = K;
      const B = "#141414";
      const PAL = [
        "#ff7fa8",
        "#2ec4b6",
        "#ffcd1c",
        "#2f5bff",
        "#9a6cf0",
        "#ff5a36",
      ];
      K.fill("#fff2cc");
      // terrazzo floor
      const fy = h * 0.8;
      K.box(0, fy, w, h - fy, 0, "#f3e7df");
      for (let i = 0; i < 160; i++) {
        g.fillStyle = PAL[i % 6];
        g.globalAlpha = 0.7;
        blob(
          g,
          R() * w,
          fy + R() * (h - fy),
          2 + R() * 4,
          1.5 + R() * 3,
          R() * 6,
          0.3,
        );
        g.fill();
      }
      g.globalAlpha = 1;
      K.box(0, fy, w, 3, 0, B);
      // dot grid
      for (let i = 0; i < 7; i++)
        for (let j = 0; j < 5; j++) K.circle(26 + i * 12, 28 + j * 12, 2.2, B);
      // hard-shadowed shapes
      const shad = (fn, dx = 6, dy = 6) => {
        g.save();
        g.translate(dx, dy);
        fn();
        g.fillStyle = B;
        g.fill();
        g.restore();
        fn();
      };
      const pc = [w * 0.22, h * 0.36, h * 0.21];
      shad(() => {
        g.beginPath();
        g.arc(pc[0], pc[1], pc[2], 0, TAU);
      });
      g.fillStyle = PAL[0];
      g.fill();
      g.strokeStyle = B;
      g.lineWidth = 3;
      g.stroke();
      P.ht(pc[0] - pc[2], pc[1], pc[2] * 2, pc[2], 0, 7, B, 2.2, () =>
        g.arc(pc[0], pc[1], pc[2], 0, Math.PI),
      );
      // teal triangle
      const tri = () => {
        g.beginPath();
        g.moveTo(w * 0.44, h * 0.08);
        g.lineTo(w * 0.56, h * 0.34);
        g.lineTo(w * 0.37, h * 0.3);
        g.closePath();
      };
      shad(tri);
      g.fillStyle = PAL[1];
      g.fill();
      g.stroke();
      // purple column
      const cx = w * 0.54;
      const ct = h * 0.42;
      const ch = h * 0.34;
      shad(() => {
        g.beginPath();
        g.rect(cx - 20, ct, 40, ch);
      });
      g.fillStyle = PAL[4];
      g.fill();
      g.stroke();
      g.fillStyle = "rgba(255,255,255,0.35)";
      g.fillRect(cx - 12, ct + 4, 6, ch - 8);
      g.beginPath();
      g.ellipse(cx, ct, 20, 7, 0, 0, TAU);
      g.fillStyle = "#c7b0ff";
      g.fill();
      g.stroke();
      // yellow half disc, sat on the floor
      const yc = [w * 0.36, fy];
      shad(
        () => {
          g.beginPath();
          g.arc(yc[0], yc[1], h * 0.15, Math.PI, TAU);
          g.closePath();
        },
        5,
        -0,
      );
      g.fillStyle = PAL[2];
      g.fill();
      g.stroke();
      for (let r = h * 0.04; r < h * 0.15; r += 9) {
        g.beginPath();
        g.arc(yc[0], yc[1], r, Math.PI, TAU);
        g.lineWidth = 1.4;
        g.stroke();
      }
      // the big blue squiggle
      const sq = [];
      for (let x = w * 0.04; x <= w * 0.6; x += 4)
        sq.push([x, h * 0.66 + Math.sin(x / 14) * 10]);
      K.path(sq, B, 13);
      K.path(sq, PAL[3], 8);
      // zigzag band
      const zz = [];
      for (let i = 0; i <= 14; i++)
        zz.push([w * 0.05 + i * 12, h * 0.12 + (i % 2) * 14 + h * 0.6]);
      K.path(
        zz.map(([x, y]) => [x, y + 16]),
        B,
        4,
      );
      // confetti
      for (let i = 0; i < 46; i++) {
        const x = R() * w * 0.62;
        const y = R() * fy * 0.95;
        const c = PAL[i % 6];
        g.save();
        g.translate(x, y);
        g.rotate(R() * TAU);
        const t = i % 4;
        if (t === 0) K.box(-6, -2, 12, 4, 1, c, B, 1.2);
        else if (t === 1) K.path(xy(-5, 4, 0, -5, 5, 4), B, 1.2, true, c);
        else if (t === 2) K.circle(0, 0, 3.5, null, c, 2.2);
        else K.path(xy(-6, 0, -3, -3, 0, 0, 3, -3, 6, 0), c, 2);
        g.restore();
      }
      // the agent's panel
      const px = w * 0.665;
      const py = h * 0.09;
      const pw = w - px - 26;
      const ph = h * 0.78;
      K.box(px + 6, py + 6, pw, ph, 0, B);
      K.box(px, py, pw, ph, 0, "#fff", B, 2.5);
      K.box(px, py, pw, 32, 0, PAL[0], B, 2.5);
      K.text("ZIGZAG CLUB", px + 12, py + 24, `22px ${BEBAS}`, B);
      K.circle(px + pw - 16, py + 16, 6, PAL[2], B, 2);
      K.text(
        "café wall · 3 m × 2 m",
        px + 12,
        py + 52,
        sans(10.5, 500),
        "#444",
      );
      const rows = [
        ["Squiggle", 0.7, PAL[3]],
        ["Confetti", 0.45, PAL[1]],
        ["Calm", 0.2, PAL[5]],
      ];
      rows.forEach(([n, v, c], i) => {
        const ry = py + ph * 0.3 + i * ph * 0.14;
        K.text(n, px + 12, ry, sans(10.5, 700), B);
        K.box(px + 12, ry + 8, pw - 24, 3, 1.5, B);
        K.circle(px + 12 + v * (pw - 24), ry + 9.5, 6.5, c, B, 2);
      });
      const sw = (pw - 24) / 5;
      PAL.slice(0, 5).forEach((c, i) => {
        K.box(px + 12 + i * sw, py + ph * 0.72, sw - 4, 16, 0, c, B, 1.5);
      });
      K.box(px + 12, py + ph - 36, pw - 24, 26, 0, B);
      K.text(
        "PRINT TILES",
        px + pw / 2,
        py + ph - 17,
        `17px ${BEBAS}`,
        "#fff",
        "center",
      );
    },
  },

  // ── Sports ──
  {
    id: "hand-orienteer",
    cat: "Sports",
    /** An orienteering coach over a contour map, the course in magenta and the runner on leg 3 */
    draw(g, K) {
      const { w, h, R } = K;
      const MAG = "#b8178f";
      const BRN = "#b6652a";
      K.fill("#fdfbf4");
      // open land and thicket
      for (const [x, y, rx, ry, c] of [
        [w * 0.12, h * 0.2, 70, 46, "#f8da7e"],
        [w * 0.78, h * 0.62, 90, 50, "#f8da7e"],
        [w * 0.44, h * 0.62, 80, 36, "#c9e7b5"],
        [w * 0.86, h * 0.18, 70, 50, "#c9e7b5"],
        [w * 0.3, h * 0.9, 60, 30, "#a5d68f"],
      ]) {
        blob(g, x, y, rx, ry, R() * 6, 0.22);
        g.fillStyle = c;
        g.fill();
      }
      // the lake and its marsh
      blob(g, w * 0.66, h * 0.86, 58, 26, 1.3, 0.2);
      g.fillStyle = "#8fd2ee";
      g.fill();
      g.strokeStyle = "#111";
      g.lineWidth = 1.3;
      g.stroke();
      g.fillStyle = "#3d8fd1";
      for (let i = 0; i < 24; i++)
        g.fillRect(w * 0.52 + R() * 70, h * 0.7 + R() * 26, 9, 1.4);
      // contours: nested, lopsided loops round three hills
      const hills = [
        [w * 0.28, h * 0.48, 150, 0.9, 8, 0.4, 3, -1],
        [w * 0.62, h * 0.3, 110, 0.7, 6, 2.1, -2, 2],
        [w * 0.9, h * 0.86, 90, 0.8, 5, 4.2, -3, -1],
      ];
      for (const [hx, hy, R0, sy, n, p, dx, dy] of hills) {
        for (let k = 0; k < n; k++) {
          const s = 1 - k / n;
          const cx = hx + k * dx;
          const cy = hy + k * dy;
          g.beginPath();
          for (let i = 0; i <= 56; i++) {
            const a = (i / 56) * TAU;
            const r =
              R0 *
              s *
              (1 +
                0.2 * Math.sin(2 * a + p) +
                0.08 * Math.sin(3 * a + p * 1.7) +
                0.04 * Math.sin(5 * a + p));
            const x = cx + Math.cos(a) * r;
            const y = cy + Math.sin(a) * r * sy * 0.62;
            i ? g.lineTo(x, y) : g.moveTo(x, y);
          }
          g.closePath();
          g.strokeStyle = BRN;
          g.lineWidth = k % 4 === 0 ? 1.8 : 0.9;
          g.stroke();
        }
      }
      // magnetic north lines
      g.strokeStyle = "rgba(40,110,200,0.45)";
      g.lineWidth = 0.8;
      for (let x = 30; x < w + 40; x += 74) {
        g.beginPath();
        g.moveTo(x, 0);
        g.lineTo(x - 18, h);
        g.stroke();
      }
      // paths and rocks
      g.setLineDash([7, 3]);
      K.path(
        xy(
          0,
          h * 0.7,
          w * 0.2,
          h * 0.66,
          w * 0.4,
          h * 0.42,
          w * 0.55,
          h * 0.48,
          w,
          h * 0.4,
        ),
        "#151515",
        1.6,
      );
      g.setLineDash([]);
      K.path(
        xy(w * 0.1, h, w * 0.16, h * 0.8, w * 0.13, h * 0.6, w * 0.22, 0),
        "#151515",
        2.2,
      );
      for (let i = 0; i < 16; i++) {
        const x = R() * w;
        const y = R() * h;
        K.path(
          xy(x - 3, y + 2, x, y - 3, x + 3, y + 2),
          null,
          1,
          true,
          "#151515",
        );
      }
      for (let i = 0; i < 6; i++) {
        const x = w * 0.48 + i * 9;
        K.path(
          xy(x, h * 0.2 + i * 2, x + 9, h * 0.2 + i * 2 + 2),
          "#151515",
          2,
        );
        K.path(
          xy(x + 4, h * 0.2 + i * 2 + 1, x + 5, h * 0.2 + i * 2 + 6),
          "#151515",
          1,
        );
      }
      // the course
      const cs = [
        [w * 0.2, h * 0.3],
        [w * 0.42, h * 0.18],
        [w * 0.62, h * 0.4],
        [w * 0.47, h * 0.58],
        [w * 0.84, h * 0.44],
        [w * 0.9, h * 0.16],
      ];
      g.strokeStyle = MAG;
      g.lineWidth = 2.2;
      for (let i = 0; i < cs.length - 1; i++) {
        const [x0, y0] = cs[i];
        const [x1, y1] = cs[i + 1];
        const d = Math.hypot(x1 - x0, y1 - y0);
        const ux = (x1 - x0) / d;
        const uy = (y1 - y0) / d;
        g.beginPath();
        g.moveTo(x0 + ux * 16, y0 + uy * 16);
        g.lineTo(x1 - ux * 16, y1 - uy * 16);
        g.stroke();
      }
      const [sx, sy] = cs[0];
      K.path(xy(sx, sy - 13, sx + 12, sy + 8, sx - 12, sy + 8), MAG, 2.2, true);
      for (let i = 1; i < cs.length - 1; i++) {
        const [x, y] = cs[i];
        K.circle(x, y, 13, null, MAG, 2.2);
        K.text(String(i), x + 15, y - 10, sans(14, 700), MAG);
      }
      const [fx, fy] = cs[cs.length - 1];
      K.circle(fx, fy, 9, null, MAG, 2);
      K.circle(fx, fy, 14, null, MAG, 2);
      // the runner on leg 3 → 4, and the trail behind
      const [ax, ay] = cs[3];
      const [bx, by] = cs[4];
      const rx = ax + (bx - ax) * 0.42;
      const ry = ay + (by - ay) * 0.42 - 16;
      g.setLineDash([3, 3]);
      K.path(xy(ax + 12, ay - 4, ax + 30, ay - 16, rx, ry), "#ff5a1f", 2);
      g.setLineDash([]);
      K.circle(rx, ry, 9, "rgba(255,90,31,0.2)");
      K.circle(rx, ry, 5, "#ff5a1f", "#fff", 2);
      // the agent's panel
      const pw = 214;
      const ph = 70;
      const px = 16;
      const py = h - ph - 14;
      g.shadowColor = "rgba(0,0,0,0.18)";
      g.shadowBlur = 10;
      K.box(px, py, pw, ph, 8, "#fff");
      g.shadowColor = "transparent";
      g.letterSpacing = "1.5px";
      K.text("BEARING", px + 14, py + 18, sans(9, 800), MAG);
      g.letterSpacing = "0px";
      K.text("Leg 3 → 4 · 410 m", px + 14, py + 37, sans(13, 700), "#1a1a1a");
      K.text(
        "Take the ridge, not the marsh: −40 s",
        px + 14,
        py + 55,
        sans(10, 500),
        "#555",
      );
      // control descriptions, top left
      const dx = 14;
      const dy = 12;
      K.box(dx, dy, 120, 66, 2, "#fff", "#222", 1);
      K.text("Course B · 3.2 km", dx + 6, dy + 13, `600 9px ${MONO}`, "#222");
      ["31 ⌒", "47 ◆", "52 ≈", "38 ▲"].forEach((t, i) => {
        const yy = dy + 18 + i * 12;
        g.fillStyle = "#222";
        g.fillRect(dx, yy, 120, 0.7);
        K.text(
          String(i + 1),
          dx + 6,
          yy + 10,
          sans(9, 700),
          i === 3 ? MAG : "#222",
        );
        K.text(t, dx + 24, yy + 10, `500 9px ${MONO}`, "#222");
      });
      // scale bar
      K.box(w - 104, h - 18, 40, 4, 0, "#111");
      K.box(w - 64, h - 18, 40, 4, 0, null, "#111", 1);
      K.text("100 m", w - 24, h - 22, sans(9, 500), "#111", "right");
    },
  },

  // ── Food ──
  {
    id: "hand-sign-menu",
    cat: "Food",
    /** A soup kitchen's agent keeping its sign-painted menu board, gold leaf on oxblood, up to date */
    draw(g, K) {
      const { w, h, R } = K;
      const CREAM = "#f4e6c6";
      // the wooden frame, and the painted panel
      K.fill("#4b2c1a");
      for (let i = 0; i < 90; i++) {
        g.fillStyle = R() < 0.5 ? "rgba(0,0,0,0.12)" : "rgba(255,200,150,0.06)";
        g.fillRect(0, R() * h, w, 0.6 + R() * 1.2);
      }
      const f = 18;
      g.shadowColor = "rgba(0,0,0,0.6)";
      g.shadowBlur = 8;
      K.box(
        f,
        f,
        w - 2 * f,
        h - 2 * f,
        3,
        K.lin(0, f, 0, h - f, [
          [0, "#6a1c1c"],
          [1, "#4a1010"],
        ]),
      );
      g.shadowColor = "transparent";
      for (let i = 0; i < 140; i++) {
        g.fillStyle =
          R() < 0.5 ? "rgba(255,255,255,0.025)" : "rgba(0,0,0,0.06)";
        const y = f + R() * (h - 2 * f);
        g.fillRect(f + R() * 100, y, 120 + R() * 300, 1 + R() * 2);
      }
      const gold = K.lin(0, h * 0.18, 0, h * 0.36, [
        [0, "#fbe08f"],
        [0.5, "#b8812a"],
        [0.55, "#e8bd5c"],
        [1, "#f6d880"],
      ]);
      K.box(
        f + 9,
        f + 9,
        w - 2 * f - 18,
        h - 2 * f - 18,
        2,
        null,
        "#c99a45",
        1.4,
      );
      K.box(
        f + 13,
        f + 13,
        w - 2 * f - 26,
        h - 2 * f - 26,
        2,
        null,
        "rgba(201,154,69,0.5)",
        0.7,
      );
      // corner teardrops in pinstripe
      for (const [cx, cy, sx, sy] of [
        [f + 22, f + 22, 1, 1],
        [w - f - 22, f + 22, -1, 1],
        [f + 22, h - f - 22, 1, -1],
        [w - f - 22, h - f - 22, -1, -1],
      ]) {
        g.strokeStyle = CREAM;
        g.lineWidth = 1.4;
        g.beginPath();
        g.moveTo(cx, cy);
        g.bezierCurveTo(
          cx + sx * 40,
          cy,
          cx + sx * 30,
          cy + sy * 16,
          cx + sx * 16,
          cy + sy * 10,
        );
        g.moveTo(cx, cy);
        g.bezierCurveTo(
          cx,
          cy + sy * 40,
          cx + sx * 16,
          cy + sy * 30,
          cx + sx * 10,
          cy + sy * 16,
        );
        g.stroke();
        K.circle(cx + sx * 4, cy + sy * 4, 2.2, "#e8bd5c");
      }
      // the title: script over shaded gold block letters
      const mx = w / 2;
      K.text(
        "today at the kettle",
        mx,
        h * 0.17,
        hand(24, 600),
        CREAM,
        "center",
      );
      const ts = Math.min(56, h * 0.14);
      const ty = h * 0.33;
      g.letterSpacing = "2px";
      K.text(
        "SOUP & BREAD",
        mx + 3,
        ty + 4,
        `${ts}px ${DMSERIF}`,
        "#1c0404",
        "center",
      );
      g.lineWidth = 5;
      g.strokeStyle = "#2a0808";
      g.strokeText("SOUP & BREAD", mx, ty);
      K.text("SOUP & BREAD", mx, ty, `${ts}px ${DMSERIF}`, gold, "center");
      g.letterSpacing = "0px";
      // the flourish beneath
      for (const s of [-1, 1]) {
        g.strokeStyle = CREAM;
        g.lineWidth = 1.6;
        g.beginPath();
        g.moveTo(mx + s * 10, ty + 16);
        g.bezierCurveTo(
          mx + s * 50,
          ty + 6,
          mx + s * 90,
          ty + 28,
          mx + s * 130,
          ty + 14,
        );
        g.bezierCurveTo(
          mx + s * 146,
          ty + 9,
          mx + s * 150,
          ty + 22,
          mx + s * 140,
          ty + 22,
        );
        g.stroke();
      }
      K.path(
        xy(mx, ty + 10, mx + 6, ty + 16, mx, ty + 22, mx - 6, ty + 16),
        null,
        1,
        true,
        "#e8bd5c",
      );
      // the list, with gold dotted leaders
      const items = [
        ["Roast squash & sage", "6"],
        ["Leek & potato", "5"],
        ["Rye, butter, salt", "3"],
        ["Soup + bread", "8"],
      ];
      const x0 = f + 60;
      const x1 = w - f - 60;
      items.forEach(([n, p], i) => {
        const y = h * 0.52 + i * h * 0.095;
        K.text(n, x0, y, `600 ${h * 0.068}px ${CAVEAT}`, CREAM);
        const nw = g.measureText(n).width;
        K.text(`£${p}`, x1, y, `${h * 0.06}px ${DMSERIF}`, "#e8bd5c", "right");
        g.fillStyle = "#c99a45";
        for (let x = x0 + nw + 10; x < x1 - 34; x += 7)
          g.fillRect(x, y - 3, 2, 2);
        if (i === 1) {
          // the painter's strike-through, the agent's swap
          K.path(xy(x0 - 4, y - 8, x0 + nw + 4, y - 10), CREAM, 2);
        }
      });
      K.text(
        "bread from the 5 am bake",
        mx,
        h * 0.9,
        hand(17, 500),
        "rgba(244,230,198,0.75)",
        "center",
      );
      // the agent's tag, hanging on a string
      const tx = w - 150;
      const tyy = 4;
      K.path(xy(w - f - 10, f - 6, tx + 20, tyy + 6), "#d8c8a0", 1);
      K.circle(w - f - 10, f - 6, 3, "#9a9a9a");
      g.save();
      g.translate(tx, tyy);
      g.rotate(0.09);
      g.shadowColor = "rgba(0,0,0,0.4)";
      g.shadowBlur = 8;
      g.shadowOffsetY = 3;
      K.path(
        xy(10, 0, 128, 0, 128, 64, 10, 64, 0, 52, 0, 12),
        null,
        1,
        true,
        "#e7cf98",
      );
      g.shadowColor = "transparent";
      K.circle(12, 32, 4, "#4b2c1a");
      g.letterSpacing = "1.5px";
      K.text("KETTLE", 24, 18, sans(9, 800), "#7a2a1a");
      g.letterSpacing = "0px";
      K.text("6 bowls of leek left", 24, 34, sans(10.5, 700), "#2a1a10");
      K.text("swap in squash? ✓", 24, 50, sans(10, 500), "#5a4030");
      g.restore();
    },
  },

  // ── Religion and spirituality ──
  {
    id: "hand-retreat-poster",
    cat: "Religion and spirituality",
    /** A retreat-planning agent's mid-century travel poster: a hill monastery in flat layered colour */
    draw(g, K) {
      const P = pen(g, K);
      const { w, h } = K;
      const CREAM = "#f1e6cf";
      K.fill(CREAM);
      const b = 14;
      const iw = w - 2 * b;
      const ih = h - 2 * b;
      g.save();
      g.beginPath();
      g.rect(b, b, iw, ih);
      g.clip();
      K.fill(
        K.lin(0, 0, 0, h * 0.6, [
          [0, "#eaa968"],
          [1, "#f6dfae"],
        ]),
      );
      // the sun and its rays
      const sx = w * 0.66;
      const sy = h * 0.34;
      g.fillStyle = "rgba(255,245,220,0.22)";
      for (let i = 0; i < 18; i += 2) {
        g.beginPath();
        g.moveTo(sx, sy);
        g.arc(sx, sy, w, (i / 18) * TAU, ((i + 1) / 18) * TAU);
        g.fill();
      }
      K.circle(sx, sy, h * 0.16, "#fbf0d8");
      // layered hills: far, mid (with the monastery), near
      const hill = (base, amp, px, ps, wob, ph, color) => {
        g.beginPath();
        g.moveTo(0, h);
        for (let x = 0; x <= w; x += 8) {
          const y =
            base -
            amp * Math.exp(-(((x - px) / ps) ** 2)) +
            Math.sin(x / 60 + ph) * wob;
          g.lineTo(x, y);
        }
        g.lineTo(w, h);
        g.closePath();
        g.fillStyle = color;
        g.fill();
      };
      hill(h * 0.56, h * 0.18, w * 0.82, 130, 8, 0, "#d79a62");
      hill(h * 0.62, h * 0.24, w * 0.34, 110, 6, 2, "#7c9c84");
      const my = h * 0.62 - h * 0.24 + 2;
      const mx = w * 0.34;
      // the monastery
      const WALL = "#f6ecd6";
      const SHADE = "#d6bf96";
      const ROOF = "#bd552e";
      K.box(mx - 66, my - 30, 92, 34, 0, WALL);
      K.box(mx + 26, my - 22, 40, 26, 0, SHADE);
      K.path(
        xy(mx - 70, my - 30, mx - 20, my - 46, mx + 30, my - 30),
        null,
        1,
        true,
        ROOF,
      );
      K.path(
        xy(mx + 24, my - 22, mx + 46, my - 34, mx + 70, my - 22),
        null,
        1,
        true,
        "#9c4425",
      );
      K.box(mx - 14, my - 86, 22, 60, 0, WALL);
      K.box(mx + 2, my - 86, 6, 60, 0, SHADE);
      K.path(
        xy(mx - 17, my - 86, mx - 3, my - 104, mx + 11, my - 86),
        null,
        1,
        true,
        ROOF,
      );
      g.fillStyle = "#3a2a25";
      K.rr(mx - 9, my - 78, 8, 14, [4, 4, 0, 0]);
      g.fill();
      for (let i = 0; i < 5; i++) g.fillRect(mx - 58 + i * 16, my - 20, 4, 9);
      for (let i = 0; i < 2; i++) g.fillRect(mx + 36 + i * 14, my - 14, 4, 8);
      // cypresses
      const cyp = (x, y, s) => {
        g.fillStyle = "#1f3a33";
        g.beginPath();
        g.moveTo(x, y - 60 * s);
        g.quadraticCurveTo(x + 11 * s, y - 20 * s, x + 4 * s, y);
        g.lineTo(x - 4 * s, y);
        g.quadraticCurveTo(x - 11 * s, y - 20 * s, x, y - 60 * s);
        g.fill();
        g.fillStyle = "rgba(255,255,255,0.12)";
        g.fillRect(x - 1, y - 48 * s, 1.5 * s, 40 * s);
      };
      cyp(mx - 82, my + 4, 0.8);
      cyp(mx - 94, my + 8, 0.6);
      cyp(mx + 80, my + 6, 0.9);
      hill(h * 0.86, h * 0.14, w * 0.58, 200, 5, 4, "#3f6b5b");
      // fields on the near hill, in stripes
      g.save();
      g.beginPath();
      g.rect(0, h * 0.7, w, h * 0.3);
      g.clip();
      P.ht(0, h * 0.68, w, h * 0.3, -0.35, 9, "rgba(255,255,255,0.08)", 3.5);
      g.restore();
      // the path up
      K.path(
        xy(
          w * 0.52,
          h,
          w * 0.44,
          h * 0.82,
          w * 0.5,
          h * 0.74,
          w * 0.4,
          h * 0.62,
          mx + 8,
          my + 4,
        ),
        "#efd9a8",
        3,
      );
      cyp(w * 0.56, h * 0.86, 1.2);
      cyp(w * 0.6, h * 0.88, 1);
      cyp(w * 0.22, h * 0.9, 1.4);
      // birds
      for (let i = 0; i < 3; i++) {
        const x = w * 0.5 + i * 22;
        const y = h * 0.16 + (i % 2) * 10;
        K.path(xy(x - 6, y - 3, x, y + 1, x + 6, y - 3), "#3a2a25", 1.6);
      }
      // texture: grain and a halftone fade in the sky
      grain(g, K, 1800, "rgba(40,20,10,0.12)");
      grain(g, K, 900, "rgba(255,250,230,0.16)");
      g.fillStyle = "rgba(190,90,40,0.18)";
      for (let y = b + 4; y < h * 0.22; y += 7)
        for (let x = b + 4; x < w * 0.45; x += 7) {
          const r = 1.8 * (1 - (y - b) / (h * 0.22));
          g.beginPath();
          g.arc(x + (y % 14 ? 3.5 : 0), y, r, 0, TAU);
          g.fill();
        }
      g.restore();
      // the title, in the cream margin's colour
      K.text(
        "THE QUIET HILL",
        b + 22,
        h - b - 46,
        `${h * 0.15}px ${BEBAS}`,
        CREAM,
      );
      K.text(
        "three days of silence · bells at six",
        b + 24,
        h - b - 20,
        `italic 500 14px ${SERIF}`,
        "#f1e6cf",
      );
      // the agent's ticket stub
      const tx = w - b - 150;
      const ty = h - b - 66;
      g.save();
      g.translate(tx, ty);
      g.rotate(-0.04);
      K.box(0, 0, 136, 52, 3, "#f1e6cf");
      g.fillStyle = "#3f6b5b";
      for (let y = 4; y < 52; y += 7) K.circle(30, y, 1.6, "#3f6b5b");
      K.circle(15, 26, 9, null, "#bd552e", 2);
      K.path(xy(11, 30, 15, 19, 19, 30), "#bd552e", 2);
      g.letterSpacing = "1.5px";
      K.text("VESPER", 40, 17, sans(9, 800), "#bd552e");
      g.letterSpacing = "0px";
      K.text("3 nights", 40, 33, sans(12, 700), "#23423a");
      K.text("arrive Fri, 4 pm", 40, 45, sans(9, 500), "#4a5a50");
      g.restore();
    },
  },

  // ── Architecture ──
  {
    id: "hand-elevation",
    cat: "Architecture",
    /** An architect's helper checking a pencil elevation, construction lines and red regulating diagonals */
    draw(g, K) {
      const P = pen(g, K);
      const { w, h } = K;
      const GR = "rgba(55,55,64,0.85)";
      const LT = "rgba(60,60,72,0.2)";
      const RED = "#c43d2c";
      K.fill("#eeede6");
      grain(g, K, 1600, "rgba(60,60,70,0.07)");
      const x0 = w * 0.17;
      const x1 = w * 0.57;
      const cx = (x0 + x1) / 2;
      const gy = h * 0.83;
      const ey = h * 0.36;
      const ry = h * 0.12;
      const fh = gy - ey;
      const wy = ey + fh * 0.1;
      const wh = fh * 0.3;
      const wxs = [0.12, 0.42, 0.72].map((t) => x0 + t * (x1 - x0));
      const ww = (x1 - x0) * 0.16;
      // construction lines, long and faint
      for (const y of [gy, ey, ry, wy, wy + wh, gy - fh * 0.38])
        P.ln(8, y, w - 8, y, LT, 0.6, 0.4);
      for (const x of [x0, x1, cx, ...wxs, ...wxs.map((x) => x + ww)])
        P.ln(x, 8, x, h - 8, LT, 0.6, 0.4);
      // the façade and its gable
      P.ln(x0, ey, x0, gy, GR, 1.5, 0.6, 6);
      P.ln(x1, ey, x1, gy, GR, 1.5, 0.6, 6);
      P.ln(x0 - 12, ey, x1 + 12, ey, GR, 1.5, 0.6, 4);
      P.ln(x0 - 12, ey, cx, ry, GR, 1.5, 0.6, 5);
      P.ln(cx, ry, x1 + 12, ey, GR, 1.5, 0.6, 5);
      P.ht(x0, ry, x1 - x0, ey - ry, 0.05, 4, "rgba(55,55,64,0.3)", 0.6, () => {
        g.moveTo(x0 - 12, ey);
        g.lineTo(cx, ry);
        g.lineTo(x1 + 12, ey);
        g.closePath();
      });
      P.ht(x0, ey, x1 - x0, 9, 0.8, 2.4, GR, 0.6);
      P.ink(arcPts(cx, (ry + ey) / 2 + 8, 14, 14, 0, TAU, 20), GR, 1.2, 0.5);
      P.ln(
        cx - 14,
        (ry + ey) / 2 + 8,
        cx + 14,
        (ry + ey) / 2 + 8,
        GR,
        0.7,
        0.3,
      );
      P.ln(cx, (ry + ey) / 2 - 6, cx, (ry + ey) / 2 + 22, GR, 0.7, 0.3);
      // brick coursing, fading out to the right
      for (let y = gy - 4, k = 0; y > gy - fh * 0.38; y -= 4, k++) {
        const len = (x1 - x0) * (0.5 - k * 0.012);
        P.ln(x0, y, x0 + len, y, "rgba(55,55,64,0.3)", 0.5, 0.3);
      }
      // the upper windows
      for (const x of wxs) {
        K.box(x, wy, ww, wh, 0, "#eeede6");
        P.box(x, wy, ww, wh, GR, 1.2, 0.5, 2);
        P.ln(x + ww / 2, wy, x + ww / 2, wy + wh, GR, 0.8, 0.3);
        for (let k = 1; k < 4; k++)
          P.ln(x, wy + (wh * k) / 4, x + ww, wy + (wh * k) / 4, GR, 0.6, 0.3);
        P.ln(x - 5, wy + wh + 3, x + ww + 5, wy + wh + 3, GR, 1.6, 0.4);
        P.ln(
          x + 4,
          wy + wh * 0.6,
          x + 12,
          wy + wh * 0.4,
          "rgba(55,55,64,0.4)",
          0.6,
          0.2,
        );
        P.ln(
          x + 6,
          wy + wh * 0.68,
          x + 16,
          wy + wh * 0.42,
          "rgba(55,55,64,0.4)",
          0.6,
          0.2,
        );
      }
      // the ground floor: an arched door between two windows
      const dw = ww * 1.1;
      const dt = gy - fh * 0.34;
      K.box(cx - dw / 2, dt, dw, gy - dt, 0, "#eeede6");
      P.ink(
        [
          [cx - dw / 2, gy],
          ...arcPts(cx, dt, dw / 2, dw / 2, Math.PI, TAU, 14),
          [cx + dw / 2, gy],
        ],
        GR,
        1.3,
        0.5,
      );
      P.ht(
        cx - dw / 2,
        dt - dw / 2,
        dw,
        gy - dt + dw / 2,
        1.3,
        3,
        "rgba(55,55,64,0.45)",
        0.6,
        () => {
          g.rect(cx - dw / 2, dt, dw, gy - dt);
          g.arc(cx, dt, dw / 2, Math.PI, TAU);
        },
      );
      for (const x of [wxs[0], wxs[2]]) {
        const y = gy - fh * 0.34;
        K.box(x, y, ww, fh * 0.22, 0, "#eeede6");
        P.box(x, y, ww, fh * 0.22, GR, 1.2, 0.5, 2);
        P.ln(x + ww / 2, y, x + ww / 2, y + fh * 0.22, GR, 0.8, 0.3);
      }
      // the ground and its hatched earth
      P.ln(14, gy, w - 14, gy, GR, 2.4, 0.6);
      P.ht(14, gy, w - 28, 9, 0.9, 4, "rgba(55,55,64,0.35)", 0.6);
      // a tree and a scale figure
      P.loops(x0 - 50, ey + 10, 34, 44, "rgba(55,55,64,0.45)", 0.6, 6);
      P.ln(x0 - 52, ey + 40, x0 - 50, gy, GR, 1.2, 0.8);
      const fx = x1 + 22;
      P.ink(arcPts(fx, gy - 42, 4, 4.5, 0, TAU, 10), GR, 1, 0.3);
      P.ink(
        xy(
          fx - 5,
          gy,
          fx - 3,
          gy - 20,
          fx,
          gy - 37,
          fx + 3,
          gy - 20,
          fx + 5,
          gy,
        ),
        GR,
        1,
        0.3,
      );
      // dimensions
      const dx = x1 + 46;
      P.ln(dx, ey, dx, gy, GR, 0.8, 0.2);
      for (const y of [ey, gy])
        P.ln(dx - 4, y + 4, dx + 4, y - 4, GR, 1.2, 0.2);
      g.save();
      g.translate(dx - 5, (ey + gy) / 2);
      g.rotate(-Math.PI / 2);
      K.text("7.20", 0, 0, `400 9px ${MICH}`, GR, "center");
      g.restore();
      P.ln(x0, gy + 22, x1, gy + 22, GR, 0.8, 0.2);
      for (const x of [x0, x1])
        P.ln(x - 4, gy + 26, x + 4, gy + 18, GR, 1.2, 0.2);
      K.text("9.60", cx, gy + 18, `400 9px ${MICH}`, GR, "center");
      // red regulating lines through the window corners
      P.ln(x0, gy, x1, ey, RED, 1, 0.4, 14);
      P.ln(x1, gy, x0, ey, RED, 1, 0.4, 14);
      for (const [x, y] of [
        [wxs[0] + ww, wy + wh],
        [wxs[2], wy + wh],
      ]) {
        const t = (gy - y) / (gy - ey);
        const px = x === wxs[2] ? x1 - t * (x1 - x0) : x0 + t * (x1 - x0);
        P.ink(arcPts(px, y, 5, 5, 0, TAU, 10), RED, 1.2, 0.5);
      }
      K.text("windows sit on", x1 + 62, h * 0.22, hand(19, 600), RED);
      K.text("the diagonals ✓", x1 + 62, h * 0.22 + 20, hand(19, 600), RED);
      P.ink(
        xy(x1 + 60, h * 0.27, x1 + 30, h * 0.36, x1 - 30, wy + wh * 0.5),
        RED,
        1,
        0.5,
      );
      // the title block, with the agent's name
      const tw = 164;
      const th = 56;
      const tx = w - tw - 16;
      const ty = h - th - 34;
      K.box(tx, ty, tw, th, 0, "rgba(255,255,255,0.4)", GR, 1);
      P.ln(tx, ty + 22, tx + tw, ty + 22, GR, 0.8, 0.2);
      P.ln(tx + 94, ty + 22, tx + 94, ty + th, GR, 0.8, 0.2);
      K.text("EAST ELEVATION", tx + 8, ty + 15, `400 9.5px ${MICH}`, "#2c2c34");
      K.text("SCALE 1:50", tx + 8, ty + 36, `400 7.5px ${MICH}`, "#2c2c34");
      K.text("Sightline", tx + 8, ty + 49, sans(10, 700), RED);
      K.text("A-201", tx + 102, ty + 42, `400 12px ${MICH}`, "#2c2c34");
      K.text(
        "checking proportions · 3 notes",
        tx + tw,
        ty - 6,
        sans(9, 500),
        "#6a6a72",
        "right",
      );
      pencil(g, 40, h - 16, -0.12, 170, "#e8b43a");
    },
  },

  // ── Education ──
  {
    id: "hand-crayon-rainbow",
    cat: "Education",
    /** A science buddy for small children, asking about the rainbow in their crayon drawing */
    draw(g, K) {
      const P = pen(g, K);
      const { w, h } = K;
      const PAPER = "#fffdf5";
      K.fill(PAPER);
      // sky strip and grass, as a child does them
      P.sc(0, 0, w, h * 0.1, "#3d7be0", null, 6, 7);
      P.sc(0, h * 0.86, w, h * 0.14, "#3fae3a", null, 5, 7);
      for (let x = 6; x < w; x += 9)
        P.cr(xy(x, h * 0.87, x + 3, h * 0.82), "#2e8f2c", 3);
      // the smiling sun
      const sx = w * 0.09;
      const sy = h * 0.24;
      P.sc(
        sx - 28,
        sy - 28,
        56,
        56,
        "#ffc61a",
        () => g.arc(sx, sy, 26, 0, TAU),
        4,
        6,
      );
      P.cr(arcPts(sx, sy, 27, 27, 0, TAU, 20), "#f28c18", 4);
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * TAU;
        P.cr(
          xy(
            sx + Math.cos(a) * 34,
            sy + Math.sin(a) * 34,
            sx + Math.cos(a) * 50,
            sy + Math.sin(a) * 50,
          ),
          "#f28c18",
          4,
        );
      }
      K.circle(sx - 8, sy - 5, 2.4, "#333");
      K.circle(sx + 8, sy - 5, 2.4, "#333");
      P.cr(arcPts(sx, sy + 2, 10, 8, 0.4, Math.PI - 0.4, 8), "#333", 2.5);
      // the rainbow, with two clouds
      const rx = w * 0.34;
      const ry = h * 0.84;
      const cols = [
        "#e8362c",
        "#f5851f",
        "#ffd21c",
        "#4cb944",
        "#2f6fe0",
        "#8a3fc9",
      ];
      cols.forEach((c, i) => {
        P.cr(
          arcPts(rx, ry, h * 0.42 - i * 9, h * 0.42 - i * 9, Math.PI, TAU, 30),
          c,
          10,
        );
      });
      for (const cx of [rx - h * 0.37, rx + h * 0.37]) {
        P.sc(
          cx - 40,
          ry - 30,
          80,
          40,
          "#e8eef8",
          () => {
            g.arc(cx - 16, ry - 8, 16, 0, TAU);
            g.arc(cx + 2, ry - 18, 20, 0, TAU);
            g.arc(cx + 20, ry - 8, 15, 0, TAU);
          },
          4,
          5,
        );
        P.cr(
          [
            ...arcPts(cx - 16, ry - 8, 16, 16, 1.6, 4.5, 8),
            ...arcPts(cx + 2, ry - 18, 20, 20, 3.6, 6.1, 8),
            ...arcPts(cx + 20, ry - 8, 15, 15, 4.9, 7.9, 8),
          ],
          "#7d8fb0",
          2.5,
        );
      }
      // the family under it
      [
        [rx - 40, 60, "#e8362c"],
        [rx, 52, "#2f6fe0"],
        [rx + 32, 36, "#8a3fc9"],
      ].forEach(([x, s, c]) => {
        const by = ry + 6;
        P.cr(arcPts(x, by - s, s * 0.2, s * 0.22, 0, TAU, 12), "#333", 2.5);
        P.sc(
          x - s * 0.22,
          by - s * 0.8,
          s * 0.44,
          s * 0.45,
          c,
          () => {
            g.moveTo(x, by - s * 0.78);
            g.lineTo(x + s * 0.22, by - s * 0.32);
            g.lineTo(x - s * 0.22, by - s * 0.32);
            g.closePath();
          },
          3,
          4,
        );
        P.cr(
          xy(
            x - s * 0.34,
            by - s * 0.7,
            x,
            by - s * 0.62,
            x + s * 0.34,
            by - s * 0.72,
          ),
          "#333",
          2.5,
        );
        P.cr(xy(x - 4, by - s * 0.32, x - 6, by), "#333", 2.5);
        P.cr(xy(x + 4, by - s * 0.32, x + 6, by), "#333", 2.5);
        K.circle(x - 3, by - s - 2, 1.5, "#333");
        K.circle(x + 3, by - s - 2, 1.5, "#333");
      });
      // the house
      const hx = w * 0.6;
      const hw = 78;
      const hb = h * 0.86;
      const ht = hb - 62;
      P.sc(hx, ht, hw, 62, "#ffe08a", null, 5, 6);
      P.cr(xy(hx, hb, hx, ht, hx + hw, ht, hx + hw, hb), "#5b3a1e", 3);
      P.sc(
        hx - 10,
        ht - 44,
        hw + 20,
        46,
        "#e8362c",
        () => {
          g.moveTo(hx - 10, ht);
          g.lineTo(hx + hw / 2, ht - 44);
          g.lineTo(hx + hw + 10, ht);
          g.closePath();
        },
        4,
        6,
      );
      P.sc(hx + 31, hb - 30, 16, 30, "#8a5a2b", null, 3, 5);
      P.sc(hx + 8, ht + 12, 16, 16, "#7cc4f0", null, 3, 4);
      P.cr(xy(hx + 16, ht + 12, hx + 16, ht + 28), "#333", 2);
      P.cr(xy(hx + 8, ht + 20, hx + 24, ht + 20), "#333", 2);
      P.cr(
        xy(
          hx + hw - 20,
          ht - 26,
          hx + hw - 20,
          ht - 44,
          hx + hw - 10,
          ht - 44,
          hx + hw - 10,
          ht - 16,
        ),
        "#5b3a1e",
        3,
      );
      const sm = [];
      for (let t = 0; t < 12; t += 0.4)
        sm.push([hx + hw - 15 + Math.sin(t) * 6 + t * 2, ht - 50 - t * 4]);
      P.cr(sm, "#9a9a9a", 2.5);
      // the child's title, letter by letter
      const title = "MY RAINBOW";
      [...title].forEach((ch, i) => {
        g.save();
        g.translate(w * 0.2 + i * 19, h * 0.21 + Math.sin(i * 1.7) * 4);
        g.rotate(Math.sin(i * 2.3) * 0.18);
        K.text(
          ch,
          0,
          0,
          hand(30, 700),
          i % 2 ? "#8a3fc9" : "#e8362c",
          "center",
        );
        g.restore();
      });
      // paper tooth through the wax
      grain(g, K, 2600, PAPER, 0, 0, w, h, 1.3);
      // the agent's bubble
      const bx = w * 0.655;
      const by = h * 0.15;
      const bw = w - bx - 18;
      const bh = h * 0.3;
      g.shadowColor = "rgba(60,50,30,0.2)";
      g.shadowBlur = 12;
      g.shadowOffsetY = 3;
      K.box(bx, by, bw, bh, 16, "#fff");
      g.shadowColor = "transparent";
      K.path(
        xy(bx + 30, by + bh - 1, bx + 22, by + bh + 14, bx + 46, by + bh - 1),
        null,
        1,
        true,
        "#fff",
      );
      K.circle(bx + 20, by + 20, 9, "#e8362c");
      K.circle(bx + 17, by + 17, 1.8, "#222");
      K.circle(bx + 23, by + 22, 1.8, "#222");
      K.text("Doodlebug", bx + 34, by + 24, sans(11, 700), "#333");
      K.text("Which colour is on", bx + 14, by + 50, sans(13.5, 650), "#222");
      K.text(
        "top of every rainbow?",
        bx + 14,
        by + 67,
        sans(13.5, 650),
        "#222",
      );
      ["red", "green", "blue"].forEach((t, i) => {
        const c = ["#e8362c", "#4cb944", "#2f6fe0"][i];
        K.box(bx + 14 + i * 58, by + bh - 30, 52, 20, 10, c);
        K.text(
          t,
          bx + 40 + i * 58,
          by + bh - 16,
          sans(10, 700),
          "#fff",
          "center",
        );
      });
      // a real crayon, lying on the page
      g.save();
      g.translate(w - 168, h - 22);
      g.rotate(-0.14);
      g.fillStyle = "rgba(0,0,0,0.15)";
      g.fillRect(6, 4, 130, 12);
      g.fillStyle = "#6a2fa8";
      g.beginPath();
      g.moveTo(0, 0);
      g.lineTo(16, -6);
      g.lineTo(16, 6);
      g.closePath();
      g.fill();
      K.box(16, -7, 120, 14, 2, "#8a3fc9");
      g.fillStyle = "rgba(255,255,255,0.75)";
      g.fillRect(40, -7, 70, 14);
      K.text("PURPLE", 75, 3.5, sans(8, 800), "#6a2fa8", "center");
      g.restore();
    },
  },
];
