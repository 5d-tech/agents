// The civic set: agents for politics, economics, business, finance, law and
// the news, each with a scene that turns dry numbers and paper into a place.
import { BEBAS, INTER, MONO, SERIF } from "../cardkit.js";

const TAU = Math.PI * 2;
const CAVEAT = "Caveat, cursive";
const CORM = '"Cormorant Garamond", Georgia, serif';
const FLEX = '"Roboto Flex", Inter, sans-serif';

// Grain: n tiny marks over a rectangle, in one colour.
function grain(g, R, x, y, w, h, n, color, size = 1.2) {
  g.fillStyle = color;
  for (let i = 0; i < n; i++)
    g.fillRect(
      x + R() * w,
      y + R() * h,
      size * (0.5 + R()),
      size * (0.5 + R()),
    );
}

// A soft glow behind a point.
function glow(g, K, x, y, r, color) {
  g.save();
  g.globalCompositeOperation = "lighter";
  g.fillStyle = K.rad(x, y, 0, r, [
    [0, color],
    [1, "rgba(0,0,0,0)"],
  ]);
  g.fillRect(x - r, y - r, r * 2, r * 2);
  g.restore();
}

// An isometric box: base centre (x, y), half-width a, half-depth b, height z.
function isoBox(g, x, y, a, b, z, top, left, right) {
  g.fillStyle = left;
  g.beginPath();
  g.moveTo(x - a, y - b);
  g.lineTo(x, y);
  g.lineTo(x, y - z);
  g.lineTo(x - a, y - b - z);
  g.fill();
  g.fillStyle = right;
  g.beginPath();
  g.moveTo(x + a, y - b);
  g.lineTo(x, y);
  g.lineTo(x, y - z);
  g.lineTo(x + a, y - b - z);
  g.fill();
  g.fillStyle = top;
  g.beginPath();
  g.moveTo(x, y - z);
  g.lineTo(x + a, y - b - z);
  g.lineTo(x, y - 2 * b - z);
  g.lineTo(x - a, y - b - z);
  g.closePath();
  g.fill();
}

// A watercolour blob: a few translucent wobbly discs.
function wash(g, R, x, y, r, color, n = 5) {
  g.fillStyle = color;
  for (let k = 0; k < n; k++) {
    g.beginPath();
    const ox = x + (R() - 0.5) * r * 0.4;
    const oy = y + (R() - 0.5) * r * 0.4;
    for (let a = 0; a <= 24; a++) {
      const t = (a / 24) * TAU;
      const rr = r * (0.8 + R() * 0.25);
      a
        ? g.lineTo(ox + Math.cos(t) * rr, oy + Math.sin(t) * rr)
        : g.moveTo(ox + rr, oy);
    }
    g.fill();
  }
}

export default [
  // ── Politics ──
  {
    id: "civ-city-budget",
    cat: "Politics",
    /** A city-budget agent: the isometric town grows where you drop the budget's coins */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.lin(0, 0, 0, h, [
          [0, "#bfe9f0"],
          [1, "#fde4cf"],
        ]),
      );
      grain(g, R, 0, 0, w, h, 500, "rgba(255,255,255,0.35)");
      const cx = w * 0.46;
      const cy = h * 0.5;
      const TW = 35;
      const TH = 17.5;
      const N = 8;
      const at = (i, j) => [cx + (i - j) * TW, cy + (i + j - N) * TH + 40];
      // the island slab
      const [lx, ly] = at(0, N);
      const [tx, ty] = at(0, 0);
      const [rx, ry] = at(N, 0);
      const [bx, by] = at(N, N);
      g.fillStyle = "#8a6b52";
      g.beginPath();
      g.moveTo(lx, ly);
      g.lineTo(bx, by);
      g.lineTo(rx, ry);
      g.lineTo(rx, ry + 26);
      g.lineTo(bx, by + 26);
      g.lineTo(lx, ly + 26);
      g.fill();
      g.fillStyle = "#6b5040";
      g.beginPath();
      g.moveTo(bx, by);
      g.lineTo(rx, ry);
      g.lineTo(rx, ry + 26);
      g.lineTo(bx, by + 26);
      g.fill();
      g.fillStyle = "#9bd27a";
      g.beginPath();
      g.moveTo(lx, ly);
      g.lineTo(tx, ty);
      g.lineTo(rx, ry);
      g.lineTo(bx, by);
      g.fill();
      // zones: 0 park, 1 housing, 2 transit, 3 school
      const zone = (i, j) => (i < 3 && j < 4 ? 0 : i >= 5 ? 1 : j >= 5 ? 3 : 2);
      const zc = [
        ["#7cc65e", "#5aa242", "#4b8a36"],
        ["#ffb48a", "#e7845a", "#c96a44"],
        ["#9cc4ff", "#6c95e0", "#5579c0"],
        ["#ffe08a", "#e6b84a", "#c79a30"],
      ];
      const items = [];
      for (let i = 0; i < N; i++)
        for (let j = 0; j < N; j++) items.push([i, j]);
      items.sort((a, b) => a[0] + a[1] - (b[0] + b[1]));
      for (const [i, j] of items) {
        const [x, y] = at(i + 0.5, j + 0.5);
        const z = zone(i, j);
        if (i === 4 || j === 4) {
          g.fillStyle = "#d9d2c5";
          g.beginPath();
          g.moveTo(x, y - TH);
          g.lineTo(x + TW, y);
          g.lineTo(x, y + TH);
          g.lineTo(x - TW, y);
          g.fill();
          continue;
        }
        if (z === 0) {
          const r = 7 + R() * 5;
          g.fillStyle = "rgba(40,80,30,0.25)";
          g.beginPath();
          g.ellipse(x + 4, y + 2, r, r * 0.5, 0, 0, TAU);
          g.fill();
          g.fillStyle = "#6b4a2a";
          g.fillRect(x - 1.5, y - 10, 3, 10);
          K.circle(x, y - 16, r, "#3f9a3a");
          K.circle(x - r * 0.3, y - 18 - r * 0.2, r * 0.5, "#6fcc58");
          continue;
        }
        const hgt =
          z === 1 ? 20 + R() * 60 : z === 2 ? 14 + R() * 30 : 12 + R() * 16;
        isoBox(
          g,
          x,
          y + TH - 2,
          TW - 5,
          TH - 2.5,
          hgt,
          zc[z][0],
          zc[z][1],
          zc[z][2],
        );
        // windows
        g.fillStyle = "rgba(255,255,255,0.55)";
        for (let k = 8; k < hgt - 4; k += 9)
          g.fillRect(x - TW + 9, y + TH - 2 - TH + 4 - k, 5, 3);
      }
      // the construction spot: a scaffold rising, a beam of coins
      const [sx, sy] = at(6.5, 2.5);
      glow(g, K, sx, sy - 40, 90, "rgba(255,220,120,0.7)");
      g.strokeStyle = "#fff";
      g.lineWidth = 1.5;
      g.setLineDash([4, 3]);
      isoBox(
        g,
        sx,
        sy + TH - 2,
        TW - 5,
        TH - 2.5,
        0,
        "rgba(255,255,255,0.4)",
        "#fff",
        "#fff",
      );
      g.strokeRect(sx - 10, sy - 70, 20, 64);
      g.setLineDash([]);
      for (let k = 0; k < 6; k++) {
        const yy = sy - 90 - k * 22;
        g.fillStyle = "#c98a00";
        g.beginPath();
        g.ellipse(sx + (R() - 0.5) * 8, yy + 2, 11, 5, 0, 0, TAU);
        g.fill();
        g.fillStyle = "#ffd23f";
        g.beginPath();
        g.ellipse(sx + (R() - 0.5) * 8, yy, 11, 5, 0, 0, TAU);
        g.fill();
      }
      // the budget ring, top right
      const ox = w - 92;
      const oy = 92;
      const parts = [0.22, 0.34, 0.27, 0.17];
      let a0 = -Math.PI / 2;
      K.circle(ox, oy + 6, 58, "rgba(80,60,40,0.15)");
      parts.forEach((p, k) => {
        g.fillStyle = zc[k][1];
        g.beginPath();
        g.moveTo(ox, oy);
        g.arc(ox, oy, k === 1 ? 62 : 56, a0, a0 + p * TAU);
        g.fill();
        a0 += p * TAU;
      });
      K.circle(ox, oy, 30, "#fffaf2");
      K.text("$4.2M", ox, oy + 6, `24px ${BEBAS}`, "#3a2a20", "center");
      K.text("Ashford Commons", 26, 40, `700 20px ${SERIF}`, "#2c3a40");
      K.text(
        "+ housing, 34%  ·  drop to build",
        26,
        60,
        `500 11px ${INTER}`,
        "#4d6068",
      );
      K.text(
        "tallyhall",
        w - 26,
        h - 20,
        `600 12px ${MONO}`,
        "#6b5040",
        "right",
      );
    },
  },
  {
    id: "civ-poll-hills",
    cat: "Politics",
    /** A polling explorer: the opinion poll as a dusk landscape of coloured hills, with flags on the peaks */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.lin(0, 0, 0, h, [
          [0, "#2a2350"],
          [0.45, "#c45a6a"],
          [0.7, "#f7b267"],
          [1, "#f7b267"],
        ]),
      );
      K.circle(w * 0.5, h * 0.5, 64, "#ffe3a3");
      glow(g, K, w * 0.5, h * 0.5, 200, "rgba(255,200,140,0.5)");
      for (let i = 0; i < 50; i++)
        K.circle(
          R() * w,
          R() * h * 0.3,
          R() * 1.1 + 0.2,
          "rgba(255,255,255,0.7)",
        );
      const hills = [
        { c: "#7a54b0", peak: 0.15, ht: 0.46, wd: 95 },
        { c: "#2f9c95", peak: 0.38, ht: 0.26, wd: 115 },
        { c: "#e8505b", peak: 0.64, ht: 0.34, wd: 110 },
        { c: "#f2c14e", peak: 0.87, ht: 0.56, wd: 85 },
      ];
      const ridge = (pk, ht, wd, x) => {
        const d = (x - pk * w) / wd;
        return (
          h * (0.92 - (1 - ht) * 0) -
          h * (0.92 - ht) * Math.exp(-d * d) -
          8 * Math.sin(x * 0.05)
        );
      };
      // far range
      g.fillStyle = "rgba(60,40,90,0.55)";
      g.beginPath();
      g.moveTo(0, h);
      for (let x = 0; x <= w; x += 8)
        g.lineTo(x, h * 0.6 - Math.sin(x * 0.02) * 18 - Math.sin(x * 0.07) * 6);
      g.lineTo(w, h);
      g.fill();
      const order = [1, 2, 0, 3];
      for (const k of order) {
        const hl = hills[k];
        g.fillStyle = hl.c;
        g.beginPath();
        g.moveTo(0, h);
        for (let x = 0; x <= w; x += 4)
          g.lineTo(x, ridge(hl.peak, hl.ht, hl.wd, x));
        g.lineTo(w, h);
        g.fill();
        // light on the left flank, hatching
        g.save();
        g.clip();
        g.fillStyle = K.lin(hl.peak * w - hl.wd, 0, hl.peak * w + hl.wd, 0, [
          [0, "rgba(255,240,200,0.35)"],
          [0.5, "rgba(255,240,200,0)"],
          [1, "rgba(20,10,40,0.3)"],
        ]);
        g.fillRect(0, 0, w, h);
        g.strokeStyle = "rgba(255,255,255,0.22)";
        g.lineWidth = 1.2;
        for (let c = 1; c < 6; c++) {
          g.beginPath();
          for (let x = 0; x <= w; x += 4) {
            const y =
              h - (h - ridge(hl.peak, hl.ht, hl.wd, x)) * (1 - c * 0.16);
            x ? g.lineTo(x, y) : g.moveTo(x, y);
          }
          g.stroke();
        }
        g.strokeStyle = "rgba(0,0,0,0.12)";
        g.lineWidth = 1;
        for (let i = 0; i < 160; i++) {
          const x = R() * w;
          const y = ridge(hl.peak, hl.ht, hl.wd, x) + 6 + R() * 60;
          g.beginPath();
          g.moveTo(x, y);
          g.lineTo(x + 5, y + 3);
          g.stroke();
        }
        g.restore();
      }
      // the margin of error: a mist band, from the agent
      g.fillStyle = "rgba(255,255,255,0.22)";
      g.fillRect(0, h * 0.5, w, 26);
      g.strokeStyle = "rgba(255,255,255,0.8)";
      g.setLineDash([6, 6]);
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(0, h * 0.5);
      g.lineTo(w, h * 0.5);
      g.stroke();
      g.setLineDash([]);
      // flags on peaks
      const nums = ["24", "31", "28", "17"];
      hills.forEach((hl, k) => {
        const x = hl.peak * w;
        const y = ridge(hl.peak, hl.ht, hl.wd, x) - 4;
        g.strokeStyle = "#fff";
        g.lineWidth = 2;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x, y - 42);
        g.stroke();
        g.fillStyle = "#fff";
        g.beginPath();
        g.moveTo(x, y - 42);
        g.lineTo(x + 34, y - 34);
        g.lineTo(x, y - 26);
        g.fill();
        K.text(nums[k], x + 3, y - 29, `15px ${BEBAS}`, hl.c);
      });
      // a tiny walker on the teal ridge, with the agent's note
      const wx = w * 0.43;
      const wy = ridge(0.38, 0.26, 115, wx);
      K.circle(wx, wy - 9, 3, "#fff");
      g.fillStyle = "#fff";
      g.fillRect(wx - 2, wy - 6, 4, 6);
      glow(g, K, wx, wy - 8, 18, "rgba(255,255,200,0.9)");
      g.save();
      g.shadowColor = "rgba(30,10,40,0.8)";
      g.shadowBlur = 6;
      K.text("up 3 since spring", 296, 64, `700 24px ${CAVEAT}`, "#fff");
      g.restore();
      g.strokeStyle = "#fff";
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(300, 72);
      g.quadraticCurveTo(290, wy - 30, wx + 6, wy - 14);
      g.stroke();
      K.text(
        "RIDGELINE · regional survey · n = 2,400",
        24,
        34,
        `600 11px ${MONO}`,
        "rgba(255,255,255,0.8)",
      );
    },
  },
  {
    id: "civ-turnout-hex",
    cat: "Politics",
    /** A civic-turnout agent: districts as glowing hex columns, tall where people voted, one picked out */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.rad(w / 2, h * 0.55, 20, w * 0.7, [
          [0, "#1d1640"],
          [1, "#07060f"],
        ]),
      );
      const S = 19;
      const sy = 0.55;
      const cols = 15;
      const rows = 11;
      const ox = w / 2 - cols * S * 0.86;
      const oy = h * 0.3;
      const hexPath = (x, y) => {
        g.beginPath();
        for (let a = 0; a < 6; a++) {
          const t = (a / 6) * TAU + Math.PI / 6;
          const px = x + Math.cos(t) * S;
          const py = y + Math.sin(t) * S * sy;
          a ? g.lineTo(px, py) : g.moveTo(px, py);
        }
        g.closePath();
      };
      const pal = (v) => {
        const stops = [
          [60, 40, 140],
          [190, 50, 160],
          [255, 110, 90],
          [255, 220, 100],
        ];
        const t = Math.min(0.999, v) * 3;
        const i = Math.floor(t);
        const f = t - i;
        const c = stops[i].map((c0, k) =>
          Math.round(c0 + (stops[i + 1][k] - c0) * f),
        );
        return c;
      };
      const pick = [8, 5];
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const x = ox + c * S * 1.73 + (r % 2) * S * 0.86;
          const y = oy + r * S * 1.5 * sy;
          const dx = (c - 7) / 7;
          const dy = (r - 5) / 5;
          if (dx * dx + dy * dy * 1.3 > 1.15 + R() * 0.2) continue;
          const v = Math.max(
            0.05,
            0.85 - (dx * dx + dy * dy) * 0.5 + (R() - 0.5) * 0.45,
          );
          const hz = 8 + v * 80;
          const [cr, cg, cb] = pal(v);
          // side
          g.fillStyle = `rgb(${cr * 0.45},${cg * 0.45},${cb * 0.55})`;
          g.beginPath();
          g.moveTo(x - S * 0.866, y + S * 0.5 * sy);
          g.lineTo(x, y + S * sy);
          g.lineTo(x + S * 0.866, y + S * 0.5 * sy);
          g.lineTo(x + S * 0.866, y + S * 0.5 * sy - hz);
          g.lineTo(x - S * 0.866, y + S * 0.5 * sy - hz);
          g.fill();
          g.fillStyle = `rgb(${cr * 0.65},${cg * 0.65},${cb * 0.75})`;
          g.beginPath();
          g.moveTo(x, y + S * sy);
          g.lineTo(x + S * 0.866, y + S * 0.5 * sy);
          g.lineTo(x + S * 0.866, y + S * 0.5 * sy - hz);
          g.lineTo(x, y + S * sy - hz);
          g.fill();
          hexPath(x, y - hz);
          g.fillStyle = `rgb(${cr},${cg},${cb})`;
          g.fill();
          if (c === pick[0] && r === pick[1]) {
            g.strokeStyle = "#fff";
            g.lineWidth = 3;
            g.stroke();
            glow(g, K, x, y - hz, 60, "rgba(255,255,255,0.5)");
            pick.push(x, y - hz);
          }
        }
      }
      const [, , px, py] = pick;
      g.strokeStyle = "#fff";
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(px, py);
      g.lineTo(px + 60, py - 90);
      g.lineTo(px + 130, py - 90);
      g.stroke();
      K.circle(px, py, 4, "#fff");
      K.text("78%", px + 64, py - 98, `40px ${BEBAS}`, "#fff");
      K.text(
        "WARD 12 · up from 61%",
        px + 64,
        py - 76,
        `600 10px ${MONO}`,
        "#ffd78a",
      );
      K.text("Turnout", 26, 44, `800 26px ${FLEX}`, "#fff");
      K.text(
        "by ward, this election",
        26,
        62,
        `500 11px ${INTER}`,
        "rgba(255,255,255,0.6)",
      );
      K.text("hexwise", w - 24, 34, `600 12px ${MONO}`, "#c86cff", "right");
    },
  },
  {
    id: "civ-bill-river",
    cat: "Politics",
    /** A legislation tracker: the bill is a paper boat on a watercolour river, passing the locks of each stage */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill("#f6efe2");
      grain(g, R, 0, 0, w, h, 900, "rgba(140,110,70,0.12)", 1.4);
      // land washes
      wash(g, R, 120, 80, 90, "rgba(150,190,110,0.18)");
      wash(g, R, 540, h - 60, 110, "rgba(150,190,110,0.18)");
      wash(g, R, 520, 70, 70, "rgba(230,180,110,0.16)");
      wash(g, R, 90, h - 50, 80, "rgba(230,180,110,0.16)");
      // the river: a wide translucent ribbon
      const rv = (t) => [
        t * (w + 80) - 40,
        h * 0.52 + Math.sin(t * 7.5) * h * 0.2 + Math.sin(t * 2) * 20,
      ];
      for (let pass = 0; pass < 5; pass++) {
        g.strokeStyle = `rgba(40,110,180,${0.2 + pass * 0.05})`;
        g.lineWidth = 64 - pass * 11 + R() * 6;
        g.lineCap = "round";
        g.beginPath();
        for (let i = 0; i <= 80; i++) {
          const [x, y] = rv(i / 80);
          i ? g.lineTo(x, y + (R() - 0.5) * 2) : g.moveTo(x, y);
        }
        g.stroke();
      }
      // ripples
      g.strokeStyle = "rgba(255,255,255,0.7)";
      g.lineWidth = 1.2;
      for (let i = 0; i < 40; i++) {
        const [x, y] = rv(R());
        g.beginPath();
        g.moveTo(x - 6, y + (R() - 0.5) * 30);
        g.lineTo(x + 6, y + (R() - 0.5) * 30);
        g.stroke();
      }
      // the locks, with stamps
      const stages = [
        [0.17, "INTRODUCED", "#3a7a4a", true],
        [0.42, "COMMITTEE", "#3a7a4a", true],
        [0.68, "FLOOR VOTE", "#b0402a", false],
        [0.9, "SIGNED", "#8a8070", false],
      ];
      for (const [t, name, col, done] of stages) {
        const [x, y] = rv(t);
        const [x2, y2] = rv(t + 0.01);
        const ang = Math.atan2(y2 - y, x2 - x) + Math.PI / 2;
        g.save();
        g.translate(x, y);
        g.rotate(ang);
        g.fillStyle = "#6b4a30";
        g.fillRect(-40, -4, 80, 8);
        g.fillStyle = "#8a6440";
        g.fillRect(-40, -4, 80, 3);
        g.restore();
        const sy = y + (y > h * 0.52 ? -66 : 66);
        g.save();
        g.translate(x, sy);
        g.rotate((R() - 0.5) * 0.3);
        g.globalAlpha = done ? 0.85 : 0.45;
        K.circle(0, 0, 26, null, col, 2.5);
        K.circle(0, 0, 21, null, col, 1);
        K.text(name, 0, 4, `11px ${BEBAS}`, col, "center");
        g.restore();
      }
      // the boat, between committee and floor
      const [bx, by] = rv(0.55);
      const [bx2, by2] = rv(0.56);
      g.save();
      g.translate(bx, by);
      g.rotate(Math.atan2(by2 - by, bx2 - bx));
      g.scale(1.7, 1.7);
      g.strokeStyle = "rgba(255,255,255,0.9)";
      g.lineWidth = 2;
      for (let k = 1; k < 4; k++) {
        g.beginPath();
        g.moveTo(-24 - k * 10, -k * 5);
        g.lineTo(-16, 0);
        g.lineTo(-24 - k * 10, k * 5);
        g.stroke();
      }
      g.fillStyle = "rgba(30,60,90,0.25)";
      g.beginPath();
      g.ellipse(3, 5, 28, 10, 0, 0, TAU);
      g.fill();
      g.fillStyle = "#fff";
      g.beginPath();
      g.moveTo(-26, 0);
      g.lineTo(26, 0);
      g.lineTo(16, 10);
      g.lineTo(-16, 10);
      g.fill();
      g.fillStyle = "#e8e2d4";
      g.beginPath();
      g.moveTo(-14, 0);
      g.lineTo(0, -28);
      g.lineTo(14, 0);
      g.fill();
      g.fillStyle = "#fff";
      g.beginPath();
      g.moveTo(0, -28);
      g.lineTo(14, 0);
      g.lineTo(4, 0);
      g.fill();
      g.restore();
      // the agent's pencil route ahead
      g.strokeStyle = "#c0392b";
      g.lineWidth = 2;
      g.setLineDash([2, 6]);
      g.lineCap = "round";
      g.beginPath();
      for (let i = 0; i <= 20; i++) {
        const [x, y] = rv(0.59 + i * 0.004);
        i ? g.lineTo(x, y - 14) : g.moveTo(x, y - 14);
      }
      g.stroke();
      g.setLineDash([]);
      K.text(
        "needs 6 more votes",
        bx - 40,
        by - 62,
        `700 22px ${CAVEAT}`,
        "#c0392b",
      );
      K.text(
        "H.B. 214 · Clean Wells Act",
        24,
        36,
        `italic 600 20px ${SERIF}`,
        "#3a2c20",
      );
      K.text("Riverclerk", 24, h - 20, `600 14px ${CAVEAT}`, "#6b4a30");
    },
  },
  // ── Economics ──
  {
    id: "civ-bazaar-curves",
    cat: "Economics",
    /** A market simulator as a living bazaar: striped stalls at dusk, and the agent draws supply and demand across the sky */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.lin(0, 0, 0, h, [
          [0, "#1f3b6e"],
          [0.55, "#7a4a8a"],
          [1, "#e98a5a"],
        ]),
      );
      for (let i = 0; i < 40; i++)
        K.circle(R() * w, R() * h * 0.4, R() * 1.2, "rgba(255,255,255,0.6)");
      // the curves in the sky
      const P = (t, up) => [
        80 + t * 480,
        up ? 230 - t * 170 + Math.sin(t * 3) * 6 : 60 + t * 170 + t * t * 10,
      ];
      for (const [up, col] of [
        [true, "#7ff0c8"],
        [false, "#ffcf5a"],
      ]) {
        g.save();
        g.shadowColor = col;
        g.shadowBlur = 16;
        g.strokeStyle = col;
        g.lineWidth = 4;
        g.lineCap = "round";
        g.beginPath();
        for (let i = 0; i <= 40; i++) {
          const [x, y] = P(i / 40, up);
          i ? g.lineTo(x, y) : g.moveTo(x, y);
        }
        g.stroke();
        g.restore();
      }
      K.text("supply", 548, 70, `700 24px ${CAVEAT}`, "#7ff0c8");
      K.text("demand", 548, 228, `700 24px ${CAVEAT}`, "#ffcf5a");
      const ex = 80 + 0.5 * 480;
      const ey = 146;
      glow(g, K, ex, ey, 60, "rgba(255,255,255,0.8)");
      K.circle(ex, ey, 7, "#fff");
      g.strokeStyle = "rgba(255,255,255,0.5)";
      g.setLineDash([3, 5]);
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(ex, ey);
      g.lineTo(ex, h * 0.62);
      g.stroke();
      g.setLineDash([]);
      K.text(
        "fair price: 3 coppers",
        ex + 14,
        ey - 12,
        `700 20px ${CAVEAT}`,
        "#fff",
      );
      // the stalls
      const stall = (x, wd, c1, c2, base) => {
        const top = base - 120;
        g.fillStyle = "#3a2030";
        g.fillRect(x + 6, top + 30, 5, 120);
        g.fillRect(x + wd - 11, top + 30, 5, 120);
        // awning
        const n = 6;
        for (let i = 0; i < n; i++) {
          g.fillStyle = i % 2 ? c1 : c2;
          g.beginPath();
          g.moveTo(x + (i * wd) / n + wd * 0.06 * (1 - i / n), top);
          g.lineTo(x + ((i + 1) * wd) / n, top);
          g.lineTo(x + ((i + 1) * wd) / n, top + 34);
          g.arc(x + ((i + 0.5) * wd) / n, top + 34, wd / n / 2, 0, Math.PI);
          g.fill();
        }
        g.fillStyle = "rgba(0,0,0,0.25)";
        g.fillRect(x, top + 34, wd, 10);
        // the counter, with fruit
        g.fillStyle = "#6a3a28";
        g.fillRect(x - 4, base - 38, wd + 8, 38);
        g.fillStyle = "#8a5038";
        g.fillRect(x - 4, base - 38, wd + 8, 5);
        const fc = ["#ff6b4a", "#ffc23a", "#9be05a", "#ff9a3a"];
        for (let i = 0; i < 14; i++)
          K.circle(
            x + 8 + R() * (wd - 16),
            base - 42 - R() * 8,
            6 + R() * 2,
            fc[Math.floor(R() * 4)],
          );
        // a lantern
        glow(g, K, x + wd / 2, top + 58, 50, "rgba(255,190,90,0.7)");
        K.circle(x + wd / 2, top + 58, 7, "#ffd27a");
      };
      const base = h * 0.98;
      stall(20, 170, "#e8505b", "#fff3e0", base);
      stall(236, 168, "#2f9c95", "#fff3e0", base + 8);
      stall(450, 170, "#f2c14e", "#7a3a8a", base);
      // price tags, floating, up and down
      const tags = [
        [104, h - 146, "4 ▲", "#e8505b"],
        [320, h - 138, "3 ●", "#2f9c95"],
        [536, h - 146, "2 ▼", "#5a7a2a"],
      ];
      for (const [x, y, t, col] of tags) {
        g.save();
        g.translate(x, y);
        g.rotate(-0.08);
        K.box(-24, -14, 48, 26, 5, "#fff8e8");
        K.circle(-16, -1, 3, "#3a2030");
        K.text(t, 6, 6, `20px ${BEBAS}`, col, "center");
        g.restore();
      }
      // crowd silhouettes
      for (let i = 0; i < 12; i++) {
        const x = R() * w;
        const s = 0.8 + R() * 0.5;
        g.fillStyle = "#1a1020";
        K.circle(x, h - 50 * s + 10, 9 * s, "#1a1020");
        g.beginPath();
        g.ellipse(x, h + 4, 16 * s, 40 * s, 0, 0, TAU);
        g.fill();
      }
      K.text("Souk·sim", 24, 36, `italic 700 22px ${SERIF}`, "#ffe9c8");
    },
  },
  {
    id: "civ-supply-sea",
    cat: "Economics",
    /** A supply-chain agent: ships on a glowing night sea map, one route jammed, the agent drawing a way round */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.rad(w * 0.5, h * 0.5, 30, w * 0.75, [
          [0, "#0b3a4a"],
          [1, "#021018"],
        ]),
      );
      // graticule
      g.strokeStyle = "rgba(90,220,230,0.08)";
      g.lineWidth = 1;
      for (let x = 0; x < w; x += 40) {
        g.beginPath();
        g.moveTo(x, 0);
        g.lineTo(x, h);
        g.stroke();
      }
      for (let y = 0; y < h; y += 40) {
        g.beginPath();
        g.moveTo(0, y);
        g.lineTo(w, y);
        g.stroke();
      }
      // invented landmasses
      const land = (cx, cy, r, n) => {
        const pts = [];
        for (let i = 0; i < n; i++) {
          const t = (i / n) * TAU;
          const rr = r * (0.65 + R() * 0.45);
          pts.push([cx + Math.cos(t) * rr * 1.3, cy + Math.sin(t) * rr]);
        }
        g.save();
        g.shadowColor = "#3ee6e0";
        g.shadowBlur = 14;
        g.fillStyle = "#0f2a33";
        g.strokeStyle = "#3ee6e0";
        g.lineWidth = 1.5;
        g.beginPath();
        pts.forEach(([x, y], i) => {
          const [nx, ny] = pts[(i + 1) % n];
          const mx = (x + nx) / 2;
          const my = (y + ny) / 2;
          i ? g.quadraticCurveTo(x, y, mx, my) : g.moveTo(mx, my);
        });
        g.closePath();
        g.fill();
        g.stroke();
        g.restore();
        // contour dots inside
        for (let i = 0; i < 40; i++) {
          const a = R() * TAU;
          const d = R() * r * 0.6;
          g.fillStyle = "rgba(62,230,224,0.25)";
          g.fillRect(
            cx + Math.cos(a) * d * 1.3,
            cy + Math.sin(a) * d,
            1.5,
            1.5,
          );
        }
      };
      land(90, 110, 80, 14);
      land(560, 300, 95, 16);
      land(500, 70, 50, 11);
      land(150, 340, 55, 12);
      // routes
      const route = (a, b, c, d, col, lw, dash) => {
        g.save();
        g.shadowColor = col;
        g.shadowBlur = 10;
        g.strokeStyle = col;
        g.lineWidth = lw;
        if (dash) g.setLineDash(dash);
        g.beginPath();
        g.moveTo(...a);
        g.bezierCurveTo(...b, ...c, ...d);
        g.stroke();
        g.restore();
      };
      const portA = [175, 140];
      const portB = [470, 270];
      const portC = [470, 95];
      const portD = [205, 315];
      route(
        portA,
        [260, 140],
        [330, 110],
        portC,
        "rgba(80,240,220,0.8)",
        2.5,
        [8, 6],
      );
      route(
        portD,
        [300, 330],
        [380, 300],
        portB,
        "rgba(80,240,220,0.8)",
        2.5,
        [8, 6],
      );
      route(portA, [260, 200], [380, 200], portB, "#ff4d5e", 3.5);
      route(portA, [200, 240], [360, 290], portB, "#ffd34d", 3, [2, 7]);
      // the jam: a red pulse
      glow(g, K, 322, 194, 50, "rgba(255,60,80,0.7)");
      for (let r = 10; r < 40; r += 10)
        K.circle(322, 194, r, null, `rgba(255,90,100,${0.9 - r / 50})`, 1.5);
      // ports
      for (const [x, y] of [portA, portB, portC, portD]) {
        glow(g, K, x, y, 26, "rgba(120,255,240,0.8)");
        K.circle(x, y, 5, "#e8fffd");
      }
      // ships, top-down
      const ship = (x, y, ang, s, col) => {
        g.save();
        g.translate(x, y);
        g.rotate(ang);
        g.scale(s, s);
        g.strokeStyle = "rgba(200,255,250,0.35)";
        g.lineWidth = 1.5;
        g.beginPath();
        g.moveTo(-14, -3);
        g.lineTo(-40, -10);
        g.moveTo(-14, 3);
        g.lineTo(-40, 10);
        g.stroke();
        g.fillStyle = "#dfe8ea";
        g.beginPath();
        g.moveTo(-14, -5);
        g.lineTo(10, -5);
        g.quadraticCurveTo(18, 0, 10, 5);
        g.lineTo(-14, 5);
        g.closePath();
        g.fill();
        const cc = [col, "#ffb84d", "#4da6ff", col];
        for (let i = 0; i < 4; i++) {
          g.fillStyle = cc[i];
          g.fillRect(-11 + i * 5, -3.5, 4, 7);
        }
        g.restore();
      };
      ship(260, 132, -0.15, 1.5, "#ff6b6b");
      ship(300, 196, 0, 1.5, "#ff4d5e");
      ship(334, 195, 0.1, 1.5, "#ff6b6b");
      ship(250, 262, 0.55, 1.9, "#ffd34d");
      ship(390, 312, -0.2, 1.5, "#7cd992");
      // the agent's card
      g.save();
      g.shadowColor = "rgba(0,0,0,0.5)";
      g.shadowBlur = 20;
      K.box(
        w - 214,
        20,
        192,
        74,
        10,
        "rgba(8,30,38,0.92)",
        "rgba(120,255,240,0.5)",
      );
      g.restore();
      K.text(
        "REROUTE VIA SOUTH PASS",
        w - 200,
        44,
        `600 10px ${MONO}`,
        "#ffd34d",
      );
      K.text(
        "+1.5 days  ·  saves 9 days",
        w - 200,
        64,
        `600 13px ${INTER}`,
        "#e8fffd",
      );
      K.text(
        "44 containers on time",
        w - 200,
        82,
        `500 11px ${INTER}`,
        "rgba(232,255,253,0.6)",
      );
      K.text("TIDEWAY", 24, 38, `22px ${BEBAS}`, "#3ee6e0");
    },
  },
  {
    id: "civ-price-balloon",
    cat: "Economics",
    /** An inflation explainer: a basket of groceries lifted by a striped balloon, held down by the agent's rate tethers */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.lin(0, 0, 0, h, [
          [0, "#9fd6ff"],
          [1, "#fff0e0"],
        ]),
      );
      // clouds
      const cloud = (x, y, s) => {
        for (let i = 0; i < 6; i++)
          K.circle(
            x + (i - 2.5) * 16 * s,
            y - Math.sin((i / 5) * Math.PI) * 14 * s,
            (14 + R() * 6) * s,
            "rgba(255,255,255,0.9)",
          );
      };
      cloud(110, 90, 1.2);
      cloud(520, 60, 0.9);
      cloud(560, 230, 1.4);
      // ground: rolling fields
      g.fillStyle = "#9bd27a";
      g.beginPath();
      g.moveTo(0, h);
      for (let x = 0; x <= w; x += 10)
        g.lineTo(x, h - 50 - Math.sin(x * 0.012) * 14);
      g.lineTo(w, h);
      g.fill();
      g.fillStyle = "#7cbc5c";
      g.beginPath();
      g.moveTo(0, h);
      for (let x = 0; x <= w; x += 10)
        g.lineTo(x, h - 26 - Math.sin(x * 0.02 + 2) * 8);
      g.lineTo(w, h);
      g.fill();
      // the altitude ruler
      const rx = 52;
      g.fillStyle = "rgba(255,255,255,0.7)";
      g.fillRect(rx - 4, 70, 8, h - 140);
      for (let i = 0; i <= 8; i++) {
        const y = h - 70 - i * ((h - 140) / 8);
        g.fillStyle = "#3a4a6a";
        g.fillRect(rx - 10, y, i % 2 ? 10 : 20, 2);
        if (i % 2 === 0)
          K.text(`${i}%`, rx + 14, y + 5, `16px ${BEBAS}`, "#3a4a6a");
      }
      const by = h * 0.43;
      g.fillStyle = "#e8505b";
      g.beginPath();
      g.moveTo(rx + 6, by + 36);
      g.lineTo(rx + 20, by + 28);
      g.lineTo(rx + 20, by + 44);
      g.fill();
      // balloon
      const bx = w * 0.52;
      const top = 30;
      const R0 = 92;
      const cols = [
        "#e8505b",
        "#ffd23f",
        "#2f9c95",
        "#ff8a3a",
        "#7a54b0",
        "#ffd23f",
      ];
      g.save();
      g.beginPath();
      g.arc(bx, top + R0, R0, Math.PI * 0.82, Math.PI * 2.18);
      g.quadraticCurveTo(bx + 30, top + R0 * 2.1, bx + 16, top + R0 * 2.35);
      g.lineTo(bx - 16, top + R0 * 2.35);
      g.quadraticCurveTo(
        bx - 30,
        top + R0 * 2.1,
        bx - R0 * 0.94,
        top + R0 * 1.34,
      );
      g.closePath();
      g.clip();
      for (let i = 0; i < 6; i++) {
        g.fillStyle = cols[i];
        g.beginPath();
        g.ellipse(bx, top + R0 * 1.2, R0 * (1 - i / 6), R0 * 1.4, 0, 0, TAU);
        g.fill();
      }
      g.fillStyle = K.rad(bx - 30, top + 60, 10, 140, [
        [0, "rgba(255,255,255,0.45)"],
        [1, "rgba(0,0,0,0.25)"],
      ]);
      g.fillRect(0, 0, w, h);
      g.restore();
      // basket ropes
      const bt = top + R0 * 2.35;
      const kb = bt + 34;
      g.strokeStyle = "#5a3a22";
      g.lineWidth = 1.5;
      for (const d of [-16, -6, 6, 16]) {
        g.beginPath();
        g.moveTo(bx + d, bt);
        g.lineTo(bx + d * 2.2, kb);
        g.stroke();
      }
      // groceries poking out
      g.fillStyle = "#e8b06a";
      g.beginPath();
      g.ellipse(bx - 14, kb - 4, 22, 10, -0.4, 0, TAU);
      g.fill();
      K.box(bx + 8, kb - 26, 14, 26, 3, "#fff", "#9ab", 1);
      K.box(bx + 8, kb - 26, 14, 8, 2, "#4da6ff");
      K.circle(bx + 30, kb - 4, 8, "#e8505b");
      // basket
      K.box(bx - 38, kb, 76, 34, 5, "#b0763c");
      g.strokeStyle = "#8a5428";
      for (let i = 0; i < 6; i++) {
        g.beginPath();
        g.moveTo(bx - 38, kb + 6 + i * 5);
        g.lineTo(bx + 38, kb + 6 + i * 5);
        g.stroke();
      }
      // tethers to the ground, held by the agent
      const gy = h - 40;
      g.strokeStyle = "#3a4a6a";
      g.lineWidth = 1.5;
      g.setLineDash([5, 4]);
      for (const [gx, lab] of [
        [bx - 140, "rate 5.25"],
        [bx + 150, "rate 5.25"],
      ]) {
        g.beginPath();
        g.moveTo(bx + Math.sign(gx - bx) * 36, kb + 30);
        g.quadraticCurveTo((bx + gx) / 2, kb + 70, gx, gy);
        g.stroke();
        K.box(gx - 30, gy - 4, 60, 22, 4, "#3a4a6a");
        K.text(lab, gx, gy + 11, `600 10px ${MONO}`, "#fff", "center");
      }
      g.setLineDash([]);
      K.text(
        "why bread costs more",
        w - 24,
        40,
        `italic 700 22px ${SERIF}`,
        "#2a3a5a",
        "right",
      );
      K.text("Lift", w - 24, 62, `700 20px ${CAVEAT}`, "#e8505b", "right");
    },
  },
  {
    id: "civ-water-economy",
    cat: "Economics",
    /** An economy tutor as a hydraulic machine: glass tanks of money flowing through pipes, the agent turning a valve */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill("#efe6d2");
      grain(g, R, 0, 0, w, h, 700, "rgba(120,90,50,0.1)", 1.5);
      // blueprint frame lines
      g.strokeStyle = "rgba(60,60,80,0.15)";
      for (let x = 0; x < w; x += 20) {
        g.beginPath();
        g.moveTo(x, 0);
        g.lineTo(x, h);
        g.stroke();
      }
      const tank = (x, y, tw, th, lvl, label, col) => {
        // back glass
        g.fillStyle = "rgba(255,255,255,0.35)";
        K.rr(x, y, tw, th, 10);
        g.fill();
        g.save();
        K.rr(x, y, tw, th, 10);
        g.clip();
        const ly = y + th * (1 - lvl);
        g.fillStyle = K.lin(0, ly, 0, y + th, [
          [0, col],
          [1, "#0a3a6a"],
        ]);
        g.fillRect(x, ly, tw, th);
        g.fillStyle = "rgba(255,255,255,0.5)";
        g.beginPath();
        g.ellipse(x + tw / 2, ly, tw / 2, 4, 0, 0, TAU);
        g.fill();
        // bubbles
        for (let i = 0; i < 10; i++)
          K.circle(
            x + 6 + R() * (tw - 12),
            ly + 8 + R() * (th * lvl - 12),
            1 + R() * 2.5,
            "rgba(255,255,255,0.45)",
          );
        g.restore();
        g.strokeStyle = "#2a2a3a";
        g.lineWidth = 3;
        K.rr(x, y, tw, th, 10);
        g.stroke();
        g.fillStyle = "rgba(255,255,255,0.55)";
        g.fillRect(x + 6, y + 8, 5, th - 16);
        K.box(x + tw / 2 - 40, y + th + 8, 80, 20, 3, "#2a2a3a");
        K.text(
          label,
          x + tw / 2,
          y + th + 23,
          `14px ${BEBAS}`,
          "#efe6d2",
          "center",
        );
      };
      const pipe = (pts, flow) => {
        g.lineCap = "round";
        g.lineJoin = "round";
        K.path(pts, "#2a2a3a", 14);
        K.path(pts, "#7a8a9a", 9);
        if (flow) {
          g.setLineDash([6, 8]);
          K.path(pts, "#4db8ff", 5);
          g.setLineDash([]);
        }
      };
      const y0 = h * 0.18;
      pipe(
        [
          [140, y0 + 160],
          [140, y0 + 190],
          [250, y0 + 190],
          [250, y0 + 60],
          [290, y0 + 60],
        ],
        true,
      );
      pipe(
        [
          [410, y0 + 60],
          [450, y0 + 60],
          [450, y0 + 140],
          [490, y0 + 140],
        ],
        true,
      );
      pipe(
        [
          [560, y0 + 230],
          [560, y0 + 260],
          [100, y0 + 260],
          [100, y0 + 200],
        ],
        true,
      );
      pipe(
        [
          [350, y0 + 200],
          [350, y0 + 240],
        ],
        false,
      );
      tank(60, y0 + 20, 120, 160, 0.55, "HOUSEHOLDS", "#4db8ff");
      tank(290, y0 - 20, 120, 210, 0.75, "SPENDING", "#5ad1c8");
      tank(490, y0 + 60, 110, 160, 0.35, "SAVINGS", "#7a9cff");
      // the valve, turned by the agent
      const vx = 450;
      const vy = y0 + 100;
      glow(g, K, vx, vy, 70, "rgba(255,170,40,0.65)");
      g.strokeStyle = "#d9480f";
      g.lineWidth = 5;
      K.circle(vx, vy, 20, null, "#d9480f", 5);
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * TAU + 0.4;
        g.beginPath();
        g.moveTo(vx, vy);
        g.lineTo(vx + Math.cos(a) * 20, vy + Math.sin(a) * 20);
        g.stroke();
      }
      K.circle(vx, vy, 5, "#d9480f");
      g.strokeStyle = "#d9480f";
      g.lineWidth = 2.5;
      g.beginPath();
      g.arc(vx, vy, 34, -2.2, -0.6);
      g.stroke();
      g.fillStyle = "#d9480f";
      g.beginPath();
      g.moveTo(vx + Math.cos(-0.6) * 34 + 6, vy + Math.sin(-0.6) * 34 - 2);
      g.lineTo(vx + Math.cos(-0.6) * 34 - 6, vy + Math.sin(-0.6) * 34 - 6);
      g.lineTo(vx + Math.cos(-0.6) * 34, vy + Math.sin(-0.6) * 34 + 7);
      g.fill();
      K.text(
        "open the tax valve a little:",
        440,
        40,
        `700 19px ${CAVEAT}`,
        "#d9480f",
      );
      K.text("watch saving fall", 450, 60, `700 19px ${CAVEAT}`, "#d9480f");
      g.strokeStyle = "#d9480f";
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(520, 68);
      g.quadraticCurveTo(520, 110, vx + 26, vy - 18);
      g.stroke();
      K.text("THE FLOW ROOM", 24, 38, `24px ${BEBAS}`, "#2a2a3a");
      K.text(
        "a working model of an economy",
        24,
        56,
        `italic 500 13px ${CORM}`,
        "#5a5040",
      );
    },
  },
  // ── Business ──
  {
    id: "civ-pitch-stage",
    cat: "Business",
    /** A pitch coach: you on a dark stage under a spotlight, the audience's reactions floating up, cues on the prompter */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill("#0c0a14");
      // the screen
      const sx = 196;
      const sy = 34;
      const sw = 290;
      const sh = 180;
      glow(g, K, w / 2, sy + sh / 2, 260, "rgba(110,90,255,0.35)");
      K.box(sx, sy, sw, sh, 4, "#f4f1ff");
      K.text("Seed boxes", sx + 24, sy + 44, `800 30px ${FLEX}`, "#1a1440");
      K.text(
        "for every balcony",
        sx + 24,
        sy + 68,
        `500 14px ${INTER}`,
        "#6a64a0",
      );
      // the slide's growth bars
      for (let i = 0; i < 5; i++) {
        const bh = 20 + i * i * 6;
        K.box(
          sx + 150 + i * 24,
          sy + sh - 22 - bh,
          18,
          bh,
          3,
          i === 4 ? "#ff6a3d" : "#7b6cff",
        );
      }
      K.lines(sx + 24, sy + 100, 140, 4, 14, "#cfcaf0", 5);
      // stage floor
      g.fillStyle = K.lin(0, h * 0.58, 0, h, [
        [0, "#2a1f3a"],
        [1, "#120d1c"],
      ]);
      g.beginPath();
      g.moveTo(0, h * 0.62);
      g.lineTo(w, h * 0.62);
      g.lineTo(w, h);
      g.lineTo(0, h);
      g.fill();
      // spotlight cone
      const px = w * 0.2;
      const py = h * 0.66;
      g.save();
      g.globalCompositeOperation = "lighter";
      g.fillStyle = K.lin(0, 0, 0, py, [
        [0, "rgba(255,230,170,0.05)"],
        [1, "rgba(255,230,170,0.35)"],
      ]);
      g.beginPath();
      g.moveTo(px - 10, 0);
      g.lineTo(px + 10, 0);
      g.lineTo(px + 70, py);
      g.lineTo(px - 70, py);
      g.fill();
      g.restore();
      g.fillStyle = "rgba(255,230,170,0.45)";
      g.beginPath();
      g.ellipse(px, py, 72, 14, 0, 0, TAU);
      g.fill();
      // presenter
      g.fillStyle = "#1a1228";
      K.circle(px, py - 92, 13, "#1a1228");
      g.beginPath();
      g.moveTo(px - 18, py - 76);
      g.lineTo(px + 18, py - 76);
      g.lineTo(px + 14, py - 30);
      g.lineTo(px + 10, py);
      g.lineTo(px - 10, py);
      g.lineTo(px - 14, py - 30);
      g.fill();
      g.strokeStyle = "#1a1228";
      g.lineWidth = 7;
      g.lineCap = "round";
      g.beginPath();
      g.moveTo(px + 14, py - 70);
      g.lineTo(px + 40, py - 98);
      g.stroke();
      g.strokeStyle = "rgba(255,230,170,0.8)";
      g.lineWidth = 2;
      g.beginPath();
      g.arc(px, py - 92, 13, -2.6, -0.8);
      g.stroke();
      // the audience, backs of heads
      const rx = [];
      for (let row = 0; row < 2; row++) {
        for (let i = 0; i < 9; i++) {
          const x = 20 + i * 76 + row * 38 + (R() - 0.5) * 10;
          const y = h - 30 + row * 26;
          rx.push([x, y]);
          K.circle(x, y - 34, 22, row ? "#05040a" : "#0e0a18");
          g.fillStyle = row ? "#05040a" : "#0e0a18";
          g.beginPath();
          g.ellipse(x, y + 10, 40, 30, 0, Math.PI, TAU);
          g.fill();
          if (!row) {
            g.strokeStyle = "rgba(255,200,140,0.35)";
            g.lineWidth = 1.5;
            g.beginPath();
            g.arc(x, y - 34, 22, -2.4, -0.7);
            g.stroke();
          }
        }
      }
      // reactions floating up
      const reacts = [
        [rx[1], "♥", "#ff4d7a"],
        [rx[3], "?", "#ffd23f"],
        [rx[5], "♥", "#ff4d7a"],
        [rx[6], "★", "#7ff0c8"],
        [rx[8], "♥", "#ff4d7a"],
      ];
      for (const [[x, y], t, col] of reacts) {
        for (let k = 0; k < 2; k++) {
          const yy = y - 80 - k * 34 - R() * 10;
          const xx = x + (R() - 0.5) * 20;
          glow(g, K, xx, yy, 24, col.replace(")", ",0.5)").replace("#", "#"));
          K.circle(xx, yy, 13 - k * 3, col);
          K.text(
            t,
            xx,
            yy + 5 - k,
            `800 ${15 - k * 3}px ${INTER}`,
            "#120d1c",
            "center",
          );
        }
      }
      // the prompter cue
      K.box(
        w - 146,
        h * 0.22,
        112,
        74,
        8,
        "rgba(20,14,34,0.92)",
        "#7ff0c8",
        1.5,
      );
      K.text(
        "PODIUM · cue",
        w - 136,
        h * 0.22 + 18,
        `600 9px ${MONO}`,
        "#7ff0c8",
      );
      K.text("Pause. Let", w - 136, h * 0.22 + 38, `600 14px ${INTER}`, "#fff");
      K.text("it land.", w - 136, h * 0.22 + 58, `600 14px ${INTER}`, "#fff");
      // energy meter
      for (let i = 0; i < 12; i++) {
        g.fillStyle = i < 9 ? `hsl(${150 - i * 10},90%,60%)` : "#2a2440";
        g.fillRect(w - 28, h * 0.38 - i * 9, 10, 6);
      }
    },
  },
  {
    id: "civ-night-shop",
    cat: "Business",
    /** A small-shop agent: a bakery window glowing on a wet night street, the agent chalking tonight's offer where footsteps gather */
    draw(g, K) {
      const { w, h, R } = K;
      // brick wall
      K.fill("#3a1e22");
      for (let y = 0; y < h * 0.74; y += 14) {
        for (let x = ((y / 14) % 2) * -16; x < w; x += 32) {
          g.fillStyle = `rgb(${90 + R() * 30},${40 + R() * 14},${38 + R() * 10})`;
          g.fillRect(x + 1, y + 1, 30, 12);
        }
      }
      g.fillStyle = "rgba(10,5,20,0.45)";
      g.fillRect(0, 0, w, h);
      // pavement, wet
      const py = h * 0.74;
      g.fillStyle = K.lin(0, py, 0, h, [
        [0, "#1c1a2a"],
        [1, "#0a0912"],
      ]);
      g.fillRect(0, py, w, h - py);
      // window
      const wx = 120;
      const wy = 96;
      const ww = 300;
      const wh = 150;
      g.save();
      g.shadowColor = "rgba(255,180,80,0.9)";
      g.shadowBlur = 50;
      g.fillStyle = K.lin(0, wy, 0, wy + wh, [
        [0, "#ffcf7a"],
        [1, "#e8873a"],
      ]);
      g.fillRect(wx, wy, ww, wh);
      g.restore();
      // shelves with bread
      for (let s = 0; s < 3; s++) {
        const y = wy + 46 + s * 44;
        g.fillStyle = "#6a3a1a";
        g.fillRect(wx + 10, y, ww - 20, 5);
        for (let i = 0; i < 9; i++) {
          const x = wx + 26 + i * 31 + (R() - 0.5) * 4;
          g.fillStyle = ["#b0602a", "#c9803a", "#8a4a20"][Math.floor(R() * 3)];
          g.beginPath();
          g.ellipse(x, y - 9, 13, 9, 0, Math.PI, TAU);
          g.fill();
          g.strokeStyle = "rgba(255,230,180,0.6)";
          g.lineWidth = 1.2;
          g.beginPath();
          g.moveTo(x - 5, y - 12);
          g.lineTo(x - 1, y - 7);
          g.moveTo(x + 2, y - 13);
          g.lineTo(x + 6, y - 8);
          g.stroke();
        }
      }
      g.strokeStyle = "#1a0e10";
      g.lineWidth = 8;
      g.strokeRect(wx, wy, ww, wh);
      g.lineWidth = 4;
      g.beginPath();
      g.moveTo(wx + ww / 2, wy);
      g.lineTo(wx + ww / 2, wy + wh);
      g.stroke();
      // door
      g.fillStyle = "#1a2a3a";
      g.fillRect(wx + ww + 30, wy - 10, 80, py - wy + 10);
      g.fillStyle = "#ffcf7a";
      g.fillRect(wx + ww + 42, wy + 6, 56, 70);
      K.circle(wx + ww + 96, wy + 120, 3, "#ffcf7a");
      // neon sign
      g.save();
      g.shadowColor = "#ff4fa8";
      g.shadowBlur = 20;
      K.text(
        "Little Crumb",
        wx + ww / 2,
        wy - 22,
        `700 46px ${CAVEAT}`,
        "#ffd0ea",
        "center",
      );
      g.shadowBlur = 10;
      K.text(
        "Little Crumb",
        wx + ww / 2,
        wy - 22,
        `700 46px ${CAVEAT}`,
        "#ff8ac8",
        "center",
      );
      g.restore();
      // reflections
      g.save();
      g.globalAlpha = 0.25;
      g.fillStyle = "#ffb04a";
      for (let i = 0; i < 26; i++)
        g.fillRect(wx + R() * ww, py + 8 + R() * 60, 2 + R() * 14, 2);
      g.fillStyle = "#ff4fa8";
      for (let i = 0; i < 16; i++)
        g.fillRect(wx + 30 + R() * 200, py + 4 + R() * 30, 2 + R() * 18, 1.5);
      g.restore();
      // footfall heat: where people stopped
      for (let i = 0; i < 9; i++) {
        const x = wx + 40 + R() * 260;
        const y = py + 30 + R() * 50;
        glow(g, K, x, y, 26 + R() * 20, "rgba(120,200,255,0.35)");
      }
      for (let i = 0; i < 14; i++) {
        const x = wx + 30 + i * 22;
        const y = py + 56 + Math.sin(i) * 10;
        g.fillStyle = "rgba(170,225,255,0.6)";
        g.beginPath();
        g.ellipse(x, y + (i % 2) * 8, 4, 2, 0, 0, TAU);
        g.fill();
      }
      // the A-frame chalkboard, being written
      const ax = 520;
      const ay = py + 40;
      g.fillStyle = "#4a2a14";
      g.beginPath();
      g.moveTo(ax - 50, ay + 50);
      g.lineTo(ax - 40, ay - 92);
      g.lineTo(ax + 40, ay - 92);
      g.lineTo(ax + 50, ay + 50);
      g.lineTo(ax + 40, ay + 50);
      g.lineTo(ax + 32, ay - 82);
      g.lineTo(ax - 32, ay - 82);
      g.lineTo(ax - 40, ay + 50);
      g.fill();
      g.fillStyle = "#1c2a24";
      g.fillRect(ax - 34, ay - 84, 68, 100);
      K.text("after 8", ax, ay - 56, `700 18px ${CAVEAT}`, "#fff", "center");
      K.text("2 for 1", ax, ay - 30, `700 24px ${CAVEAT}`, "#ffd23f", "center");
      K.text("loaves", ax, ay - 8, `700 16px ${CAVEAT}`, "#fff", "center");
      glow(g, K, ax + 28, ay - 4, 22, "rgba(255,255,200,0.9)");
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * TAU;
        K.path(
          [
            [ax + 28 + Math.cos(a) * 6, ay - 4 + Math.sin(a) * 6],
            [ax + 28 + Math.cos(a) * 12, ay - 4 + Math.sin(a) * 12],
          ],
          "#fff8c0",
          1.5,
        );
      }
      K.text(
        "most stop here, 7–9 pm",
        wx + 20,
        h - 16,
        `600 11px ${MONO}`,
        "#a8dcff",
      );
    },
  },
  {
    id: "civ-team-mobile",
    cat: "Business",
    /** A team planner as a hanging mobile: teams balance on wire arms, the agent adding one where it tips */
    draw(g, K) {
      const { w, h } = K;
      K.fill("#f3ead8");
      grain(g, K.R, 0, 0, w, h, 600, "rgba(90,70,40,0.1)", 1.4);
      g.strokeStyle = "#1a1a1a";
      g.lineCap = "round";
      const wire = (x1, y1, x2, y2, lw = 3) => {
        g.lineWidth = lw;
        g.beginPath();
        g.moveTo(x1, y1);
        g.quadraticCurveTo((x1 + x2) / 2, Math.min(y1, y2) - 10, x2, y2);
        g.stroke();
      };
      const drop = (x, y1, y2) => {
        g.lineWidth = 1.5;
        g.beginPath();
        g.moveTo(x, y1);
        g.lineTo(x, y2);
        g.stroke();
      };
      // the top hook
      drop(320, 0, 50);
      wire(110, 60, 470, 50);
      // left arm
      drop(110, 60, 110);
      wire(40, 120, 200, 112);
      drop(40, 120, 170);
      K.circle(40, 198, 30, "#e63c2e");
      drop(200, 112, 140);
      g.fillStyle = "#1f4fa8";
      g.beginPath();
      g.arc(200, 172, 34, 0, Math.PI);
      g.fill();
      g.fillRect(166, 168, 68, 4);
      // right arm
      drop(470, 50, 100);
      wire(380, 108, 600, 100);
      drop(380, 108, 160);
      K.circle(380, 196, 40, "#f2b71f");
      drop(600, 100, 200);
      g.fillStyle = "#1a1a1a";
      g.beginPath();
      g.moveTo(600, 200);
      g.lineTo(626, 250);
      g.lineTo(574, 250);
      g.fill();
      // middle drop: the new team, being placed by the agent
      drop(300, 54, 210);
      g.setLineDash([6, 5]);
      g.strokeStyle = "#e63c2e";
      g.lineWidth = 2.5;
      K.circle(300, 250, 38, "rgba(230,60,46,0.12)", "#e63c2e", 2.5);
      g.setLineDash([]);
      K.text("+ Support", 300, 256, `700 16px ${INTER}`, "#e63c2e", "center");
      // little labels
      K.text("Design 4", 40, 254, `600 12px ${INTER}`, "#1a1a1a", "center");
      K.text("Build 7", 200, 226, `600 12px ${INTER}`, "#1a1a1a", "center");
      K.text("Sales 5", 380, 252, `600 12px ${INTER}`, "#1a1a1a", "center");
      K.text("Ops 2", 600, 268, `600 12px ${INTER}`, "#1a1a1a", "center");
      K.text(
        "tips right: hire 2 on the left",
        400,
        h - 70,
        `700 24px ${CAVEAT}`,
        "#1f4fa8",
      );
      K.text("Equilibre", 24, h - 24, `italic 600 26px ${SERIF}`, "#1a1a1a");
      K.text(
        "Q3 headcount",
        w - 24,
        h - 24,
        `600 11px ${MONO}`,
        "#6a5a40",
        "right",
      );
    },
  },
  {
    id: "civ-journey-board",
    cat: "Business",
    /** A customer-journey agent as a board game: pawns move square to square, slides where people drop off, a new ladder pencilled in */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill("#2a7a5a");
      grain(g, R, 0, 0, w, h, 1400, "rgba(0,0,0,0.12)", 1.2);
      // the board, tilted
      g.save();
      g.translate(w / 2, h / 2 + 6);
      g.rotate(-0.06);
      K.box(-260, -170, 520, 340, 14, "rgba(0,0,0,0.3)");
      K.box(-264, -178, 520, 340, 14, "#fff6e4");
      const cols = [
        "#ff6a3d",
        "#ffd23f",
        "#4dc3ff",
        "#a77bff",
        "#ff4d7a",
        "#5ad18a",
      ];
      const S = 58;
      const cells = [];
      for (let r = 0; r < 5; r++) {
        for (let c = 0; c < 8; c++) {
          const cc = r % 2 ? 7 - c : c;
          cells.push([-240 + cc * S + 4, 100 - r * S - 10]);
        }
      }
      cells.forEach(([x, y], i) => {
        K.box(x, y, S - 6, S - 6, 6, cols[i % 6]);
        g.fillStyle = "rgba(255,255,255,0.25)";
        g.fillRect(x + 4, y + 4, S - 14, 5);
        K.text(
          String(i + 1),
          x + 6,
          y + 18,
          `14px ${BEBAS}`,
          "rgba(0,0,0,0.45)",
        );
      });
      const ctr = (i) => [cells[i][0] + (S - 6) / 2, cells[i][1] + (S - 6) / 2];
      const label = (i, t) =>
        K.text(
          t,
          ctr(i)[0],
          ctr(i)[1] + 14,
          `700 10px ${INTER}`,
          "#1a1020",
          "center",
        );
      label(0, "AD");
      label(6, "VISIT");
      label(17, "CART");
      label(29, "PAY");
      label(39, "AGAIN!");
      // a slide: drop off from cart back to visit
      const [ax, ay] = ctr(17);
      const [bx, by] = ctr(4);
      g.strokeStyle = "#1a1020";
      g.lineWidth = 16;
      g.lineCap = "round";
      g.beginPath();
      g.moveTo(ax, ay);
      g.bezierCurveTo(ax + 80, ay + 20, bx - 60, by - 40, bx, by);
      g.stroke();
      g.strokeStyle = "#ff4d7a";
      g.lineWidth = 10;
      g.stroke();
      // the ladder, pencilled in by the agent
      const [lx, ly] = ctr(18);
      const [mx, my] = ctr(29);
      const ang = Math.atan2(my - ly, mx - lx);
      const len = Math.hypot(mx - lx, my - ly);
      g.save();
      g.translate(lx, ly);
      g.rotate(ang);
      g.strokeStyle = "#3a2a8a";
      g.lineWidth = 3;
      g.setLineDash([7, 5]);
      g.beginPath();
      g.moveTo(0, -12);
      g.lineTo(len, -12);
      g.moveTo(0, 12);
      g.lineTo(len, 12);
      g.stroke();
      g.setLineDash([]);
      for (let k = 14; k < len; k += 22) {
        g.beginPath();
        g.moveTo(k, -12);
        g.lineTo(k, 12);
        g.stroke();
      }
      g.restore();
      // pawns
      const pawn = (x, y, col) => {
        g.fillStyle = "rgba(0,0,0,0.3)";
        g.beginPath();
        g.ellipse(x + 4, y + 4, 14, 6, 0, 0, TAU);
        g.fill();
        g.fillStyle = col;
        g.beginPath();
        g.moveTo(x - 12, y);
        g.quadraticCurveTo(x, y - 34, x + 12, y);
        g.fill();
        K.circle(x, y - 30, 9, col);
        K.circle(x - 3, y - 33, 3, "rgba(255,255,255,0.6)");
      };
      pawn(...ctr(17), "#1a1020");
      pawn(ctr(9)[0] - 8, ctr(9)[1], "#fff");
      pawn(ctr(9)[0] + 10, ctr(9)[1] + 4, "#3a2a8a");
      g.restore();
      // the die
      g.save();
      g.translate(560, 300);
      g.rotate(0.3);
      K.box(-26, -26, 52, 52, 10, "#fff", "#1a1020", 2);
      for (const [dx, dy] of [
        [-12, -12],
        [12, 12],
        [0, 0],
        [12, -12],
        [-12, 12],
      ])
        K.circle(dx, dy, 4.5, "#1a1020");
      g.restore();
      K.box(400, 18, 222, 46, 10, "#3a2a8a");
      K.text(
        "a reminder email: a ladder",
        412,
        37,
        `600 12px ${INTER}`,
        "#fff",
      );
      K.text("from cart to pay, +18%", 412, 54, `600 12px ${INTER}`, "#c8bfff");
      K.text("PATHGAME", 24, 40, `28px ${BEBAS}`, "#fff6e4");
    },
  },
  // ── Finance ──
  {
    id: "civ-money-garden",
    cat: "Finance",
    /** A savings agent as a garden: each goal a plant growing from coin-filled soil, the agent watering one */
    draw(g, K) {
      const { w, h, R } = K;
      const gy = h * 0.6;
      K.fill(
        K.lin(0, 0, 0, gy, [
          [0, "#ffe9a8"],
          [1, "#d6f5c0"],
        ]),
      );
      K.circle(w - 90, 70, 40, "#fff3c0");
      glow(g, K, w - 90, 70, 120, "rgba(255,240,170,0.7)");
      // soil cross-section
      g.fillStyle = K.lin(0, gy, 0, h, [
        [0, "#7a4a2a"],
        [1, "#3a200f"],
      ]);
      g.fillRect(0, gy, w, h - gy);
      for (let i = 0; i < 300; i++) {
        g.fillStyle = `rgba(${R() < 0.5 ? "255,220,180" : "20,10,0"},${0.1 + R() * 0.15})`;
        g.fillRect(R() * w, gy + R() * (h - gy), 2, 2);
      }
      g.fillStyle = "#5aa83a";
      g.fillRect(0, gy - 4, w, 8);
      // plants: x, height, colour, goal, coins below
      const plants = [
        [110, 120, "#e8505b", "Trip", 9],
        [300, 200, "#7a54b0", "Home", 22],
        [480, 70, "#ff9a3a", "Rainy day", 5],
      ];
      for (const [x, ph, col, name, coins] of plants) {
        // coins in the soil: a stack like roots
        for (let i = 0; i < coins; i++) {
          const cx = x + (R() - 0.5) * 50;
          const cy = gy + 16 + R() * (h - gy - 30);
          g.fillStyle = "#b8860b";
          g.beginPath();
          g.ellipse(cx, cy + 2, 8, 4, 0, 0, TAU);
          g.fill();
          g.fillStyle = "#ffd23f";
          g.beginPath();
          g.ellipse(cx, cy, 8, 4, 0, 0, TAU);
          g.fill();
        }
        // roots
        g.strokeStyle = "rgba(255,230,180,0.35)";
        g.lineWidth = 1.5;
        for (let k = 0; k < 5; k++) {
          g.beginPath();
          g.moveTo(x, gy);
          g.quadraticCurveTo(
            x + (R() - 0.5) * 60,
            gy + 30,
            x + (R() - 0.5) * 70,
            gy + 50 + R() * 40,
          );
          g.stroke();
        }
        // stem and leaves
        g.strokeStyle = "#3f8a2a";
        g.lineWidth = 6;
        g.beginPath();
        g.moveTo(x, gy);
        g.quadraticCurveTo(x - 10, gy - ph / 2, x, gy - ph);
        g.stroke();
        for (let k = 1; k < ph / 34; k++) {
          const ly = gy - k * 34;
          const s = k % 2 ? 1 : -1;
          g.fillStyle = k % 2 ? "#5aba3a" : "#4aa02a";
          g.beginPath();
          g.ellipse(x + s * 18, ly, 20, 8, s * -0.5, 0, TAU);
          g.fill();
        }
        // bloom
        for (let p = 0; p < 6; p++) {
          const a = (p / 6) * TAU;
          K.circle(x + Math.cos(a) * 14, gy - ph + Math.sin(a) * 14, 12, col);
        }
        K.circle(x, gy - ph, 9, "#ffe066");
        K.box(x - 40, gy + 6, 80, 22, 11, "rgba(255,248,230,0.92)");
        K.text(name, x, gy + 22, `700 12px ${INTER}`, "#3a200f", "center");
      }
      // the future, as a ghost outline over the rainy-day plant
      g.setLineDash([5, 5]);
      g.strokeStyle = "#3f8a2a";
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(480, gy - 70);
      g.lineTo(480, gy - 170);
      g.stroke();
      K.circle(480, gy - 170, 22, null, "#ff9a3a", 2);
      g.setLineDash([]);
      K.text("by March", 506, gy - 170, `700 20px ${CAVEAT}`, "#a85a10");
      // the watering can, tipping
      g.save();
      g.translate(560, gy - 120);
      g.rotate(-0.5);
      K.box(-30, -20, 54, 40, 8, "#4da6ff");
      g.fillStyle = "#4da6ff";
      g.beginPath();
      g.moveTo(-28, -6);
      g.lineTo(-62, -22);
      g.lineTo(-62, -14);
      g.lineTo(-28, 6);
      g.fill();
      g.strokeStyle = "#2a7ad0";
      g.lineWidth = 5;
      g.beginPath();
      g.arc(-2, -20, 16, Math.PI, 0);
      g.stroke();
      g.restore();
      for (let i = 0; i < 12; i++)
        K.circle(
          500 + R() * 14,
          gy - 108 + i * 3 + R() * 6,
          2,
          "rgba(77,166,255,0.8)",
        );
      K.text(
        "+ $40 a week",
        520,
        gy - 150 + 128,
        `700 18px ${CAVEAT}`,
        "#1a5a9a",
      );
      K.text("sprout", 24, 38, `800 24px ${FLEX}`, "#2a6a1a");
    },
  },
  {
    id: "civ-pixel-quest",
    cat: "Finance",
    /** A savings-goal agent as a pixel-art quest: your hero walks the coin road to the treasure chest, a fairy pointing the way */
    draw(g, K) {
      const { w, h, R } = K;
      const P = 8;
      const px = (x, y, c, ww = 1, hh = 1) => {
        g.fillStyle = c;
        g.fillRect(x * P, y * P, ww * P, hh * P);
      };
      const cw = Math.ceil(w / P);
      const chh = Math.ceil(h / P);
      // sky bands
      const sky = ["#5a3ab0", "#7a4ac0", "#a65ac0", "#e07aa0", "#ffa070"];
      for (let y = 0; y < chh; y++)
        px(0, y, sky[Math.min(4, Math.floor(y / 5))], cw, 1);
      for (let i = 0; i < 30; i++)
        px(Math.floor(R() * cw), Math.floor(R() * 12), "#fff");
      // pixel sun
      for (let y = -4; y <= 4; y++)
        for (let x = -4; x <= 4; x++)
          if (x * x + y * y <= 17)
            px(62 + x, 14 + y, y > 1 ? "#ff7a4a" : "#ffd27a");
      // mountains
      for (let x = 0; x < cw; x++) {
        const mh = Math.floor(
          4 +
            (13 - Math.abs((x % 26) - 13)) * 0.9 +
            ((x * 13) % 7 === 0 ? 1 : 0),
        );
        for (let y = chh - 18 - mh; y < chh; y++) px(x, y, "#3a2a6a");
      }
      // grass land
      for (let x = 0; x < cw; x++) {
        const top = chh - 18 + Math.round(Math.sin(x * 0.15) * 1.5);
        for (let y = top; y < chh; y++)
          px(x, y, y === top ? "#8ae05a" : (x + y) % 5 ? "#3aa04a" : "#2a8a3a");
      }
      // the road of coins: steps
      const road = [];
      for (let i = 0; i < 9; i++)
        road.push([8 + i * 7, chh - 14 + Math.round(Math.sin(i * 0.9) * 2)]);
      road.forEach(([x, y], i) => {
        px(x, y, "#c89a5a", 5, 2);
        if (i < 6) {
          px(x + 1, y - 2, "#ffd23f", 2, 2);
          px(x + 1, y - 2, "#fff6a0", 1, 1);
        }
      });
      // treasure chest on the hill
      const [tx, ty] = [72, chh - 22];
      for (let i = 0; i < 8; i++)
        px(tx - 4 + i, ty + 5 - Math.floor(i / 3), "#2a8a3a", 1, 4);
      px(tx - 3, ty - 4, "#8a4a1a", 8, 6);
      px(tx - 3, ty - 4, "#b06a2a", 8, 2);
      px(tx - 3, ty - 2, "#ffd23f", 8, 1);
      px(tx, ty - 2, "#fff6a0", 2, 2);
      glow(g, K, (tx + 1) * P, (ty - 2) * P, 70, "rgba(255,230,120,0.7)");
      // the hero
      const [hx, hy] = [35, chh - 20];
      px(hx, hy, "#3a2010", 3, 1);
      px(hx, hy + 1, "#ffcc99", 3, 2);
      px(hx + 2, hy + 1, "#1a1020");
      px(hx - 1, hy + 3, "#2a5ae0", 5, 3);
      px(hx, hy + 6, "#1a1020", 1, 2);
      px(hx + 2, hy + 6, "#1a1020", 1, 2);
      px(hx + 4, hy + 2, "#c0c0d0", 1, 4);
      // the fairy guide
      const [fx, fy] = [44, chh - 28];
      glow(g, K, (fx + 1) * P, (fy + 1) * P, 50, "rgba(140,255,240,0.8)");
      px(fx, fy, "#e8fffd", 2, 2);
      px(fx - 1, fy - 1, "rgba(180,255,250,0.7)", 1, 1);
      px(fx + 2, fy - 1, "rgba(180,255,250,0.7)", 1, 1);
      // dialogue box
      const bx = 2;
      const by = 2;
      px(bx, by, "#1a1030", 44, 9);
      px(bx, by, "#fff", 44, 1);
      px(bx, by + 8, "#fff", 44, 1);
      px(bx, by, "#fff", 1, 9);
      px(bx + 43, by, "#fff", 1, 9);
      K.text(
        "SAGE: 6 more deposits",
        bx * P + 18,
        by * P + 30,
        `bold 15px ${MONO}`,
        "#fff",
      );
      K.text(
        "and the chest is yours!",
        bx * P + 18,
        by * P + 52,
        `bold 15px ${MONO}`,
        "#8ae0ff",
      );
      // HUD
      px(cw - 26, 2, "#1a1030", 24, 6);
      K.text("FUND", (cw - 24) * P, 2 * P + 20, `bold 13px ${MONO}`, "#ffd23f");
      px(cw - 24, 5, "#3a2a5a", 20, 2);
      px(cw - 24, 5, "#ffd23f", 13, 2);
      K.text(
        "$620/$1000",
        (cw - 13) * P,
        2 * P + 20,
        `bold 12px ${MONO}`,
        "#fff",
      );
    },
  },
  {
    id: "civ-compound-shell",
    cat: "Finance",
    /** A retirement agent: compound growth as a glowing golden shell, each chamber a year, the agent marking the year you could stop */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.rad(w * 0.45, h * 0.5, 10, w * 0.7, [
          [0, "#2a1a0a"],
          [1, "#050302"],
        ]),
      );
      for (let i = 0; i < 160; i++) {
        g.fillStyle = `rgba(255,200,120,${R() * 0.25})`;
        g.fillRect(R() * w, R() * h, 1.2, 1.2);
      }
      const cx = w * 0.44;
      const cy = h * 0.52;
      const b = 0.17;
      const a0 = 4.2;
      const r = (t) => a0 * Math.exp(b * t);
      const T = 26;
      // chambers, from the outside in
      glow(g, K, cx, cy, 220, "rgba(255,170,60,0.35)");
      for (let k = Math.floor(T / 0.6); k >= 0; k--) {
        const t0 = k * 0.6;
        const t1 = t0 + 0.6;
        const ri0 = r(t0 - TAU);
        g.beginPath();
        for (let s = 0; s <= 6; s++) {
          const t = t0 + ((t1 - t0) * s) / 6;
          g.lineTo(cx + Math.cos(t) * r(t), cy + Math.sin(t) * r(t));
        }
        for (let s = 6; s >= 0; s--) {
          const t = t0 + ((t1 - t0) * s) / 6;
          const ri = Math.max(0, r(t - TAU));
          g.lineTo(cx + Math.cos(t) * ri, cy + Math.sin(t) * ri);
        }
        g.closePath();
        const f = k / (T / 0.6);
        const mid = (r(t0) + ri0) / 2;
        g.fillStyle = K.rad(
          cx + Math.cos(t0) * mid,
          cy + Math.sin(t0) * mid,
          0,
          r(t0) * 0.6 + 4,
          [
            [0, `hsl(${40 + f * 6},100%,${70 - f * 10}%)`],
            [1, `hsl(${30 - f * 6},90%,${30 + f * 5}%)`],
          ],
        );
        g.fill();
        g.strokeStyle = "rgba(255,240,200,0.7)";
        g.lineWidth = 1;
        g.stroke();
      }
      // sheen
      g.save();
      g.globalCompositeOperation = "lighter";
      g.fillStyle = K.rad(cx - 60, cy - 70, 0, 120, [
        [0, "rgba(255,255,230,0.35)"],
        [1, "rgba(255,255,230,0)"],
      ]);
      g.fillRect(0, 0, w, h);
      g.restore();
      // the marker on a chamber
      const tm = T - 3;
      const mx = cx + Math.cos(tm) * (r(tm) + r(tm - TAU)) * 0.5;
      const my = cy + Math.sin(tm) * (r(tm) + r(tm - TAU)) * 0.5;
      K.circle(mx, my, 10, null, "#fff", 2.5);
      K.circle(mx, my, 4, "#fff");
      g.strokeStyle = "#fff";
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(mx + 10, my);
      g.lineTo(w - 180, 120);
      g.lineTo(w - 30, 120);
      g.stroke();
      K.text("AGE 58", w - 180, 110, `40px ${BEBAS}`, "#fff");
      K.text(
        "enough to stop working",
        w - 180,
        140,
        `italic 500 17px ${CORM}`,
        "#ffd9a0",
      );
      K.text("$1,240,000", w - 180, 166, `600 14px ${MONO}`, "#ffb347");
      K.text("Nautilus", 24, 40, `italic 600 26px ${CORM}`, "#ffd9a0");
      K.text(
        "one chamber a year · 6.4% a year",
        24,
        h - 22,
        `500 11px ${MONO}`,
        "rgba(255,217,160,0.6)",
      );
    },
  },
  {
    id: "civ-receipt-desk",
    cat: "Finance",
    /** An expenses agent on a wooden desk: crumpled receipts fly into coloured envelopes, a sticky note keeps the tally */
    draw(g, K) {
      const { w, h, R } = K;
      // wood
      K.fill("#a8693a");
      for (let i = 0; i < 40; i++) {
        g.strokeStyle = `rgba(${R() < 0.5 ? "80,40,15" : "200,140,80"},${0.15 + R() * 0.2})`;
        g.lineWidth = 1 + R() * 3;
        const y = R() * h;
        g.beginPath();
        g.moveTo(0, y);
        g.bezierCurveTo(
          w * 0.3,
          y + (R() - 0.5) * 30,
          w * 0.6,
          y + (R() - 0.5) * 30,
          w,
          y + (R() - 0.5) * 20,
        );
        g.stroke();
      }
      const receipt = (x, y, ang, rw, rh, amt) => {
        g.save();
        g.translate(x, y);
        g.rotate(ang);
        g.fillStyle = "rgba(0,0,0,0.25)";
        g.fillRect(-rw / 2 + 5, -rh / 2 + 6, rw, rh);
        g.fillStyle = "#fdfcf6";
        g.beginPath();
        g.moveTo(-rw / 2, -rh / 2);
        g.lineTo(rw / 2, -rh / 2);
        for (let k = 0; k <= 8; k++)
          g.lineTo(rw / 2 - (k * rw) / 8, rh / 2 + (k % 2 ? 5 : 0));
        g.closePath();
        g.fill();
        K.lines(
          -rw / 2 + 8,
          -rh / 2 + 12,
          rw - 16,
          Math.floor(rh / 14) - 1,
          10,
          "#b8b4a8",
          3,
        );
        K.text(
          amt,
          rw / 2 - 8,
          rh / 2 - 8,
          `700 12px ${MONO}`,
          "#1a1a1a",
          "right",
        );
        g.restore();
      };
      // envelopes along the bottom
      const env = [
        [110, "#ff6a3d", "FOOD"],
        [300, "#4d9bff", "TRAVEL"],
        [490, "#5ac87a", "HOME"],
      ];
      for (const [x, col, name] of env) {
        const y = h - 90;
        g.fillStyle = "rgba(0,0,0,0.3)";
        g.fillRect(x - 76, y + 6, 160, 100);
        g.fillStyle = col;
        g.fillRect(x - 80, y, 160, 100);
        g.fillStyle = "rgba(0,0,0,0.15)";
        g.beginPath();
        g.moveTo(x - 80, y);
        g.lineTo(x, y + 44);
        g.lineTo(x + 80, y);
        g.fill();
        K.text(name, x, y + 80, `26px ${BEBAS}`, "#fff", "center");
      }
      // scattered receipts at the top
      receipt(90, 110, -0.3, 70, 110, "12.40");
      receipt(200, 80, 0.2, 64, 90, "8.95");
      receipt(560, 120, 0.4, 70, 120, "61.00");
      // one in flight into TRAVEL
      g.strokeStyle = "rgba(255,255,255,0.8)";
      g.lineWidth = 2.5;
      g.setLineDash([3, 7]);
      g.lineCap = "round";
      g.beginPath();
      g.moveTo(420, 70);
      g.quadraticCurveTo(380, 120, 318, h - 100);
      g.stroke();
      g.setLineDash([]);
      receipt(372, 150, -0.6, 58, 84, "214.00");
      glow(g, K, 372, 150, 60, "rgba(255,255,220,0.35)");
      // the sticky note
      g.save();
      g.translate(w - 120, 230);
      g.rotate(0.06);
      g.fillStyle = "rgba(0,0,0,0.25)";
      g.fillRect(-56, -46, 116, 100);
      g.fillStyle = "#ffe95a";
      g.fillRect(-60, -50, 116, 100);
      K.text("this month", -2, -24, `700 18px ${CAVEAT}`, "#3a3010", "center");
      K.text("$1,486", -2, 10, `700 32px ${CAVEAT}`, "#c0392b", "center");
      K.text(
        "3 left to sort",
        -2,
        36,
        `600 15px ${CAVEAT}`,
        "#3a3010",
        "center",
      );
      g.restore();
      K.text("Shoebox", 24, 34, `700 22px ${SERIF}`, "#fff3e0");
    },
  },
  // ── Law ──
  {
    id: "civ-evidence-board",
    cat: "Law",
    /** A trial-prep agent: evidence pinned on a corkboard with red string, the agent flagging a gap in the timeline */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill("#b77d45");
      for (let i = 0; i < 2200; i++) {
        g.fillStyle =
          R() < 0.5 ? "rgba(90,50,20,0.35)" : "rgba(240,200,140,0.3)";
        g.fillRect(R() * w, R() * h, 1.5 + R() * 1.5, 1.5 + R());
      }
      g.fillStyle = K.rad(w / 2, h / 2, 100, w * 0.7, [
        [0, "rgba(0,0,0,0)"],
        [1, "rgba(40,20,0,0.45)"],
      ]);
      g.fillRect(0, 0, w, h);
      const shadowed = (x, y, ang, fn) => {
        g.save();
        g.translate(x, y);
        g.rotate(ang);
        g.shadowColor = "rgba(0,0,0,0.45)";
        g.shadowBlur = 10;
        g.shadowOffsetY = 5;
        fn();
        g.restore();
      };
      const pins = [];
      const pin = (x, y, col) => {
        pins.push([x, y]);
        return col;
      };
      // polaroid: a lit window at night
      shadowed(110, 120, -0.08, () => {
        g.fillStyle = "#fbfaf4";
        g.fillRect(-64, -70, 128, 146);
        g.shadowColor = "transparent";
        g.fillStyle = "#1c2a4a";
        g.fillRect(-56, -62, 112, 108);
        g.fillStyle = "#2a3a5a";
        g.fillRect(-30, -40, 60, 86);
        g.fillStyle = "#ffd27a";
        g.fillRect(-18, -28, 36, 30);
        K.text(
          "east door, 9:40",
          0,
          66,
          `600 15px ${CAVEAT}`,
          "#333",
          "center",
        );
      });
      pin(110, 56);
      // polaroid: a car
      shadowed(320, 96, 0.06, () => {
        g.fillStyle = "#fbfaf4";
        g.fillRect(-60, -60, 120, 134);
        g.shadowColor = "transparent";
        g.fillStyle = "#8ab4c8";
        g.fillRect(-52, -52, 104, 96);
        g.fillStyle = "#555";
        g.fillRect(-52, 18, 104, 26);
        g.fillStyle = "#c0392b";
        g.beginPath();
        g.moveTo(-38, 22);
        g.lineTo(-30, 2);
        g.lineTo(18, 2);
        g.lineTo(32, 14);
        g.lineTo(42, 22);
        g.fill();
        K.circle(-22, 24, 7, "#111");
        K.circle(26, 24, 7, "#111");
        K.text("red hatchback", 0, 64, `600 15px ${CAVEAT}`, "#333", "center");
      });
      pin(320, 40);
      // index card: witness
      shadowed(520, 110, 0.1, () => {
        g.fillStyle = "#fff";
        g.fillRect(-74, -48, 148, 96);
        g.shadowColor = "transparent";
        g.fillStyle = "#e05050";
        g.fillRect(-74, -34, 148, 2);
        g.fillStyle = "#9ab8d8";
        for (let k = 0; k < 5; k++) g.fillRect(-74, -18 + k * 14, 148, 1);
        K.text("WITNESS B", -64, -38, `600 10px ${MONO}`, "#333");
        K.text("heard a car", -64, -6, `600 17px ${CAVEAT}`, "#1a3a8a");
        K.text("“around ten”", -64, 16, `600 17px ${CAVEAT}`, "#1a3a8a");
      });
      pin(520, 66);
      // clock clipping
      shadowed(170, 290, 0.12, () => {
        g.fillStyle = "#f2ecd8";
        g.fillRect(-58, -50, 116, 104);
        g.shadowColor = "transparent";
        K.circle(0, 0, 38, "#fff", "#222", 3);
        g.strokeStyle = "#222";
        g.lineWidth = 3;
        g.beginPath();
        g.moveTo(0, 0);
        g.lineTo(0, -26);
        g.moveTo(0, 0);
        g.lineTo(18, 8);
        g.stroke();
      });
      pin(170, 244);
      // receipt
      shadowed(430, 290, -0.12, () => {
        g.fillStyle = "#fdfdf8";
        g.fillRect(-40, -56, 80, 116);
        g.shadowColor = "transparent";
        K.lines(-32, -46, 64, 6, 11, "#aaa", 3);
        K.text("10:15", 0, 42, `700 16px ${MONO}`, "#222", "center");
      });
      pin(430, 238);
      // the string
      const order = [0, 1, 2, 4, 3, 0];
      g.strokeStyle = "#d4161e";
      g.lineWidth = 2.5;
      g.shadowColor = "rgba(0,0,0,0.4)";
      g.shadowBlur = 3;
      g.shadowOffsetY = 2;
      for (let i = 0; i < order.length - 1; i++) {
        const [x1, y1] = pins[order[i]];
        const [x2, y2] = pins[order[i + 1]];
        g.beginPath();
        g.moveTo(x1, y1);
        g.quadraticCurveTo((x1 + x2) / 2, (y1 + y2) / 2 + 18, x2, y2);
        g.stroke();
      }
      g.shadowColor = "transparent";
      for (const [x, y] of pins) {
        K.circle(x + 2, y + 3, 7, "rgba(0,0,0,0.35)");
        K.circle(x, y, 7, "#e82a2a");
        K.circle(x - 2, y - 2, 2.5, "#ffb0b0");
      }
      // the agent's flag: the gap, glowing
      const [gx, gy] = pins[4];
      glow(g, K, gx, gy, 70, "rgba(90,255,220,0.6)");
      K.circle(gx, gy, 18, null, "#5affdc", 3);
      shadowed(590, 280, -0.05, () => {
        g.fillStyle = "#5affdc";
        g.fillRect(-46, -40, 92, 84);
        g.shadowColor = "transparent";
        K.text("gap!", 0, -14, `700 20px ${CAVEAT}`, "#0a3a34", "center");
        K.text("9:40 to", 0, 8, `700 18px ${CAVEAT}`, "#0a3a34", "center");
        K.text("10:15", 0, 30, `700 18px ${CAVEAT}`, "#0a3a34", "center");
      });
    },
  },
  {
    id: "civ-contract-scroll",
    cat: "Law",
    /** A contract reader: a long scroll unrolled on a desk, the agent highlighting the clauses to worry about in the margin */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.lin(0, 0, w, h, [
          [0, "#3a2416"],
          [1, "#1a0e08"],
        ]),
      );
      for (let i = 0; i < 30; i++) {
        g.strokeStyle = `rgba(120,70,30,${0.1 + R() * 0.15})`;
        g.lineWidth = 1 + R() * 2;
        const y = R() * h;
        g.beginPath();
        g.moveTo(0, y);
        g.lineTo(w, y + (R() - 0.5) * 30);
        g.stroke();
      }
      g.save();
      g.translate(w * 0.42, h / 2);
      g.rotate(-0.12);
      const pw = 300;
      const top = -h * 0.75;
      const bot = h * 0.62;
      g.shadowColor = "rgba(0,0,0,0.6)";
      g.shadowBlur = 30;
      g.shadowOffsetY = 12;
      g.fillStyle = "#f2e4c4";
      g.fillRect(-pw / 2, top, pw, bot - top);
      g.shadowColor = "transparent";
      g.fillStyle = K.lin(-pw / 2, 0, pw / 2, 0, [
        [0, "rgba(160,110,50,0.3)"],
        [0.12, "rgba(160,110,50,0)"],
        [0.88, "rgba(160,110,50,0)"],
        [1, "rgba(160,110,50,0.3)"],
      ]);
      g.fillRect(-pw / 2, top, pw, bot - top);
      for (let i = 0; i < 300; i++) {
        g.fillStyle = "rgba(140,100,50,0.15)";
        g.fillRect(-pw / 2 + R() * pw, top + R() * (bot - top), 2, 2);
      }
      // clauses
      let y = top + 40;
      const clauses = [
        "6.1",
        "6.2",
        "7.1",
        "7.2",
        "8.1",
        "8.2",
        "9.1",
        "9.2",
        "10.1",
        "10.2",
      ];
      const hl = { 7.2: "rgba(255,230,0,0.55)", 9.1: "rgba(255,90,160,0.4)" };
      for (const c of clauses) {
        const n = 3 + Math.floor(R() * 3);
        if (hl[c]) {
          g.fillStyle = hl[c];
          for (let k = 0; k < n; k++)
            g.fillRect(
              -pw / 2 + 50,
              y - 3 + k * 11,
              pw - 76 - (k === n - 1 ? 60 : 0),
              9,
            );
        }
        K.text(c, -pw / 2 + 18, y + 7, `700 11px ${SERIF}`, "#5a3a1a");
        K.lines(-pw / 2 + 52, y, pw - 80, n, 11, "#6a5640", 3);
        y += n * 11 + 14;
        if (y > bot - 30) break;
      }
      // the rolled bottom end
      g.fillStyle = K.lin(0, bot - 10, 0, bot + 22, [
        [0, "#c9a870"],
        [0.4, "#fff3d8"],
        [1, "#8a6a3a"],
      ]);
      K.rr(-pw / 2 - 12, bot - 8, pw + 24, 30, 15);
      g.fill();
      g.fillStyle = "#5a3a1a";
      g.beginPath();
      g.ellipse(-pw / 2 - 12, bot + 7, 6, 15, 0, 0, TAU);
      g.fill();
      // wax seal
      K.circle(pw / 2 - 40, bot - 50, 26, "#a01a1a");
      K.circle(pw / 2 - 40, bot - 50, 18, null, "#d04040", 3);
      K.text("✦", pw / 2 - 40, bot - 43, `20px ${SERIF}`, "#d04040", "center");
      g.restore();
      // the agent's margin notes, on the desk beside it
      const note = (x, y, lines, col, tx, ty) => {
        g.strokeStyle = col;
        g.lineWidth = 2.5;
        g.beginPath();
        g.moveTo(x - 8, y - 4);
        g.quadraticCurveTo(x - 40, y - 4, tx, ty);
        g.stroke();
        K.circle(tx, ty, 4, col);
        lines.forEach((t, i) => {
          K.text(t, x, y + i * 26, `700 24px ${CAVEAT}`, col);
        });
      };
      glow(g, K, 380, 130, 80, "rgba(255,230,0,0.25)");
      note(440, 116, ["renews itself", "every year!"], "#ffe14a", 400, 118);
      note(450, 250, ["you pay their", "legal fees"], "#ff8ac0", 392, 236);
      K.text("FINE PRINT", w - 24, h - 24, `22px ${BEBAS}`, "#c9a870", "right");
    },
  },
  {
    id: "civ-court-diorama",
    cat: "Law",
    /** A witness-rehearsal agent: a tiny isometric courtroom, a spotlight on the stand, the next practice question floating above */
    draw(g, K) {
      const { w, h } = K;
      K.fill(
        K.lin(0, 0, 0, h, [
          [0, "#e6eef5"],
          [1, "#c9d6e2"],
        ]),
      );
      const cx = w * 0.48;
      const cy = h * 0.2;
      const A = 30;
      const B = 15;
      const iso = (i, j, z = 0) => [cx + (i - j) * A, cy + (i + j) * B - z];
      const N = 8;
      // walls
      const wallH = 120;
      const [p0x, p0y] = iso(0, 0);
      const [p1x, p1y] = iso(N, 0);
      const [p2x, p2y] = iso(0, N);
      g.fillStyle = "#e8d6b8";
      g.beginPath();
      g.moveTo(p0x, p0y);
      g.lineTo(p1x, p1y);
      g.lineTo(p1x, p1y - wallH);
      g.lineTo(p0x, p0y - wallH);
      g.fill();
      g.fillStyle = "#d4c0a0";
      g.beginPath();
      g.moveTo(p0x, p0y);
      g.lineTo(p2x, p2y);
      g.lineTo(p2x, p2y - wallH);
      g.lineTo(p0x, p0y - wallH);
      g.fill();
      // wall panelling
      g.strokeStyle = "rgba(120,80,40,0.25)";
      g.lineWidth = 1.5;
      for (let i = 1; i < N; i++) {
        const [ax, ay] = iso(i, 0);
        g.beginPath();
        g.moveTo(ax, ay - 10);
        g.lineTo(ax, ay - wallH + 10);
        g.stroke();
        const [bx, by] = iso(0, i);
        g.beginPath();
        g.moveTo(bx, by - 10);
        g.lineTo(bx, by - wallH + 10);
        g.stroke();
      }
      // floor planks
      const [p3x, p3y] = iso(N, N);
      g.fillStyle = "#a8683a";
      g.beginPath();
      g.moveTo(p0x, p0y);
      g.lineTo(p1x, p1y);
      g.lineTo(p3x, p3y);
      g.lineTo(p2x, p2y);
      g.fill();
      g.strokeStyle = "rgba(60,30,10,0.3)";
      g.lineWidth = 1;
      for (let i = 0; i <= N * 2; i++) {
        const [ax, ay] = iso(i / 2, 0);
        const [bx, by] = iso(i / 2, N);
        g.beginPath();
        g.moveTo(ax, ay);
        g.lineTo(bx, by);
        g.stroke();
      }
      // slab edge
      g.fillStyle = "#6a3a1a";
      g.beginPath();
      g.moveTo(p2x, p2y);
      g.lineTo(p3x, p3y);
      g.lineTo(p3x, p3y + 14);
      g.lineTo(p2x, p2y + 14);
      g.fill();
      g.fillStyle = "#4a2810";
      g.beginPath();
      g.moveTo(p1x, p1y);
      g.lineTo(p3x, p3y);
      g.lineTo(p3x, p3y + 14);
      g.lineTo(p1x, p1y + 14);
      g.fill();
      // a box on the grid: footprint (i, j) to (i + di, j + dj), height z
      const box = (i, j, di, dj, z, c) => {
        const q = (a, b, zz) => iso(a, b, zz);
        const face = (pts, col) => {
          g.fillStyle = col;
          g.beginPath();
          pts.forEach(([x, y], k) => {
            if (k) g.lineTo(x, y);
            else g.moveTo(x, y);
          });
          g.closePath();
          g.fill();
        };
        face(
          [
            q(i, j + dj, 0),
            q(i + di, j + dj, 0),
            q(i + di, j + dj, z),
            q(i, j + dj, z),
          ],
          c[1],
        );
        face(
          [
            q(i + di, j, 0),
            q(i + di, j + dj, 0),
            q(i + di, j + dj, z),
            q(i + di, j, z),
          ],
          c[2],
        );
        face(
          [q(i, j, z), q(i + di, j, z), q(i + di, j + dj, z), q(i, j + dj, z)],
          c[0],
        );
      };
      const wood = ["#8a4a24", "#6a3418", "#55280f"];
      const person = (i, j, z, col) => {
        const [x, y] = iso(i, j, z);
        g.fillStyle = col;
        g.beginPath();
        g.ellipse(x, y - 11, 9, 14, 0, 0, TAU);
        g.fill();
        K.circle(x, y - 31, 8, "#f0c8a0");
      };
      // judge's bench at the back
      box(2.5, 0.4, 3, 0.6, 30, wood);
      person(4, 0.7, 44, "#1a1a2a");
      box(2.5, 1, 3, 1.2, 46, wood);
      // jury box on the right
      box(6.4, 2.2, 0.5, 3.8, 22, wood);
      for (let k = 0; k < 4; k++)
        person(
          7.3,
          2.6 + k * 0.9,
          0,
          ["#4a6ad0", "#c04a4a", "#4a9a6a", "#d08a2a"][k],
        );
      // tables
      const tw = ["#b07a4a", "#8a5a30", "#6a4220"];
      box(2.6, 5.6, 1.8, 0.8, 16, tw);
      box(5, 5.6, 1.8, 0.8, 16, tw);
      person(3.5, 7, 0, "#2a3a5a");
      person(5.9, 7, 0, "#5a2a3a");
      // the witness stand, in the spotlight
      const [sx, sy] = iso(1.45, 4);
      g.save();
      g.globalCompositeOperation = "lighter";
      g.fillStyle = K.lin(0, 0, 0, sy, [
        [0, "rgba(255,240,180,0)"],
        [1, "rgba(255,240,180,0.45)"],
      ]);
      g.beginPath();
      g.moveTo(sx - 10, 0);
      g.lineTo(sx + 10, 0);
      g.lineTo(sx + 50, sy);
      g.lineTo(sx - 50, sy);
      g.fill();
      g.restore();
      g.fillStyle = "rgba(255,240,180,0.5)";
      g.beginPath();
      g.ellipse(sx, sy, 50, 25, 0, 0, TAU);
      g.fill();
      person(1.4, 3.6, 0, "#e8a020");
      box(1, 3.8, 0.9, 0.9, 22, wood);
      // speech bubble
      const bx = 34;
      const by = 40;
      g.save();
      g.shadowColor = "rgba(30,50,80,0.25)";
      g.shadowBlur = 16;
      K.box(bx, by, 208, 76, 14, "#fff");
      g.restore();
      g.fillStyle = "#fff";
      g.beginPath();
      g.moveTo(bx + 150, by + 74);
      g.lineTo(sx - 20, sy - 70);
      g.lineTo(bx + 176, by + 74);
      g.fill();
      K.text(
        "QUESTION 3 OF 12",
        bx + 16,
        by + 22,
        `600 9px ${MONO}`,
        "#8a5a30",
      );
      K.text(
        "Where were you",
        bx + 16,
        by + 44,
        `italic 600 17px ${SERIF}`,
        "#1a1a2a",
      );
      K.text(
        "standing at 9pm?",
        bx + 16,
        by + 64,
        `italic 600 17px ${SERIF}`,
        "#1a1a2a",
      );
      K.text(
        "calm, slower ✓",
        w - 26,
        h - 26,
        `700 22px ${CAVEAT}`,
        "#2a7a5a",
        "right",
      );
    },
  },
  {
    id: "civ-patent-blueprint",
    cat: "Law",
    /** A patent agent: your invention as a blueprint, its claims boxed in yellow, near matches stamped beside it */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill("#14427e");
      g.strokeStyle = "rgba(255,255,255,0.08)";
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
      grain(g, R, 0, 0, w, h, 400, "rgba(255,255,255,0.06)", 1.5);
      const ink = "#e8f2ff";
      g.strokeStyle = ink;
      g.lineWidth = 2.5;
      g.lineCap = "round";
      // the invention: a solar umbrella lamp
      const cx = w * 0.42;
      const cy = h * 0.34;
      g.beginPath();
      g.moveTo(cx - 150, cy + 20);
      g.quadraticCurveTo(cx, cy - 110, cx + 150, cy + 20);
      for (let k = 0; k < 6; k++) {
        const x0 = cx + 150 - k * 50;
        g.quadraticCurveTo(x0 - 25, cy + 4, x0 - 50, cy + 20);
      }
      g.stroke();
      // ribs and solar cells
      g.lineWidth = 1.2;
      for (let k = 0; k <= 6; k++) {
        g.beginPath();
        g.moveTo(cx, cy - 46);
        g.lineTo(cx - 150 + k * 50, cy + 20);
        g.stroke();
      }
      g.fillStyle = "rgba(232,242,255,0.18)";
      for (let k = 1; k < 5; k++) {
        const x = cx - 100 + k * 34;
        g.fillRect(x, cy - 30 + Math.abs(k - 2.5) * 8, 22, 12);
      }
      // pole and lamp
      g.lineWidth = 2.5;
      g.beginPath();
      g.moveTo(cx, cy - 46);
      g.lineTo(cx, h - 40);
      g.stroke();
      g.beginPath();
      g.moveTo(cx - 50, h - 40);
      g.lineTo(cx + 50, h - 40);
      g.stroke();
      K.circle(cx, cy + 46, 14, null, ink, 2.5);
      g.setLineDash([3, 4]);
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * TAU;
        g.beginPath();
        g.moveTo(cx + Math.cos(a) * 20, cy + 46 + Math.sin(a) * 20);
        g.lineTo(cx + Math.cos(a) * 32, cy + 46 + Math.sin(a) * 32);
        g.stroke();
      }
      g.setLineDash([]);
      // dimension line
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(cx - 150, cy + 40);
      g.lineTo(cx - 150, cy + 80);
      g.moveTo(cx + 150, cy + 40);
      g.lineTo(cx + 150, cy + 80);
      g.moveTo(cx - 150, cy + 70);
      g.lineTo(cx + 150, cy + 70);
      g.stroke();
      K.text("2.4 m", cx - 90, cy + 66, `600 11px ${MONO}`, ink, "center");
      // callouts
      const call = (n, x, y, tx, ty) => {
        g.strokeStyle = ink;
        g.lineWidth = 1;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(tx, ty);
        g.stroke();
        K.circle(tx, ty, 12, "#14427e", ink, 1.5);
        K.text(n, tx, ty + 4, `600 11px ${MONO}`, ink, "center");
      };
      call("12", cx - 60, cy - 26, cx - 130, cy - 70);
      call("14", cx, cy + 60, cx - 80, cy + 120);
      call("16", cx + 30, h - 40, cx + 90, h - 70);
      // the agent's claim boxes
      g.strokeStyle = "#ffd23f";
      g.lineWidth = 3;
      g.setLineDash([10, 5]);
      g.strokeRect(cx - 110, cy - 50, 220, 44);
      g.strokeRect(cx - 40, cy + 22, 80, 54);
      g.setLineDash([]);
      glow(g, K, cx, cy - 28, 110, "rgba(255,210,63,0.25)");
      K.text("CLAIM 1", cx + 116, cy - 40, `16px ${BEBAS}`, "#ffd23f");
      K.text("CLAIM 3", cx + 46, cy + 70, `16px ${BEBAS}`, "#ffd23f");
      // stamp
      g.save();
      g.translate(w - 110, 110);
      g.rotate(0.18);
      g.strokeStyle = "#ff8a4a";
      g.lineWidth = 3;
      g.strokeRect(-82, -34, 164, 68);
      K.text("PRIOR ART", 0, -6, `26px ${BEBAS}`, "#ff8a4a", "center");
      K.text("2 NEAR MATCHES", 0, 20, `16px ${BEBAS}`, "#ff8a4a", "center");
      g.restore();
      // title block
      g.strokeStyle = ink;
      g.lineWidth = 1.5;
      g.strokeRect(w - 190, h - 74, 170, 56);
      g.beginPath();
      g.moveTo(w - 190, h - 50);
      g.lineTo(w - 20, h - 50);
      g.stroke();
      K.text("FIG. 1 · SHADE LAMP", w - 180, h - 57, `600 10px ${MONO}`, ink);
      K.text("claimwright", w - 180, h - 28, `italic 600 16px ${SERIF}`, ink);
    },
  },
  // ── News and current events ──
  {
    id: "civ-story-map",
    cat: "News and current events",
    /** A local-news agent building a story from a paper street map, live pins pulsing where reports come in */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill("#ede4cf");
      // park and river
      g.fillStyle = "#b8d89a";
      K.rr(60, 210, 150, 120, 20);
      g.fill();
      g.strokeStyle = "#6aaee0";
      g.lineWidth = 34;
      g.lineCap = "butt";
      g.beginPath();
      g.moveTo(-20, 120);
      g.bezierCurveTo(160, 160, 260, 60, 420, 150);
      g.bezierCurveTo(520, 200, 560, 330, 660, 360);
      g.stroke();
      g.strokeStyle = "#8cc4ec";
      g.lineWidth = 20;
      g.stroke();
      // streets
      const street = (pts, lw) => {
        K.path(pts, "#cbbf9f", lw + 3);
        K.path(pts, "#fffaf0", lw);
      };
      for (let x = 30; x < w; x += 70)
        street(
          [
            [x + (R() - 0.5) * 10, -10],
            [x + 30 + (R() - 0.5) * 10, h + 10],
          ],
          7,
        );
      for (let y = 40; y < h; y += 64)
        street(
          [
            [-10, y],
            [w + 10, y + 26],
          ],
          6,
        );
      street(
        [
          [0, h],
          [w, 0],
        ],
        11,
      );
      // the bridge
      g.fillStyle = "#6a5a4a";
      g.fillRect(392, 118, 16, 60);
      // blocks hatched
      for (let i = 0; i < 70; i++) {
        g.fillStyle = "rgba(180,160,120,0.35)";
        g.fillRect(R() * w, R() * h, 18 + R() * 20, 12 + R() * 10);
      }
      // pins
      const pinAt = (x, y, col, n, live) => {
        if (live) {
          for (let r = 12; r < 46; r += 11)
            K.circle(x, y, r, null, `rgba(230,40,60,${0.7 - r / 70})`, 2);
        }
        g.fillStyle = "rgba(0,0,0,0.25)";
        g.beginPath();
        g.ellipse(x + 3, y + 2, 7, 3, 0, 0, TAU);
        g.fill();
        g.fillStyle = col;
        g.beginPath();
        g.moveTo(x, y);
        g.bezierCurveTo(x - 16, y - 18, x - 14, y - 40, x, y - 40);
        g.bezierCurveTo(x + 14, y - 40, x + 16, y - 18, x, y);
        g.fill();
        K.circle(x, y - 27, 8, "#fff");
        K.text(n, x, y - 23, `700 11px ${INTER}`, col, "center");
      };
      const pins = [
        [400, 150, "#e8283c", "1", true],
        [330, 200, "#e8283c", "2", true],
        [450, 108, "#e8283c", "3", false],
        [180, 140, "#2a5ab0", "4", false],
        [130, 290, "#2a5ab0", "5", false],
      ];
      // threads to the story card
      g.strokeStyle = "rgba(232,40,60,0.6)";
      g.lineWidth = 1.5;
      g.setLineDash([4, 4]);
      for (const [x, y] of pins.slice(0, 3)) {
        g.beginPath();
        g.moveTo(x, y - 27);
        g.lineTo(486, 236);
        g.stroke();
      }
      g.setLineDash([]);
      for (const p of pins) pinAt(...p);
      // the story card being written
      g.save();
      g.shadowColor = "rgba(60,40,20,0.35)";
      g.shadowBlur = 20;
      g.shadowOffsetY = 6;
      K.box(486, 200, 136, 168, 6, "#fff");
      g.restore();
      K.box(486, 200, 136, 6, 0, "#e8283c");
      K.text("● LIVE · 3 reports", 496, 224, `700 9px ${INTER}`, "#e8283c");
      K.text("Water over", 496, 248, `800 16px ${SERIF}`, "#1a1a1a");
      K.text("the old mill", 496, 266, `800 16px ${SERIF}`, "#1a1a1a");
      K.text("bridge", 496, 284, `800 16px ${SERIF}`, "#1a1a1a");
      K.lines(496, 298, 116, 5, 10, "#c8c0b0", 3);
      K.box(496, 352, 66, 3, 1, "#e8283c");
      K.text("Dispatch", 24, 36, `italic 800 24px ${SERIF}`, "#1a1a1a");
      K.text(
        "confirm pin 3 first",
        220,
        h - 18,
        `700 22px ${CAVEAT}`,
        "#e8283c",
      );
    },
  },
  {
    id: "civ-press-type",
    cat: "News and current events",
    /** A headline-writing agent as a letterpress: wooden type blocks set in rows, the agent lowering the last letter into place */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.lin(0, 0, 0, h, [
          [0, "#2a2826"],
          [1, "#141312"],
        ]),
      );
      grain(g, R, 0, 0, w, h, 900, "rgba(255,255,255,0.05)", 1.5);
      const block = (x, y, s, ch, lift = 0) => {
        if (lift) {
          g.fillStyle = "rgba(0,0,0,0.5)";
          g.fillRect(x + 6, y + 8, s, s);
        }
        const yy = y - lift;
        // side
        g.fillStyle = "#8a5a2a";
        g.fillRect(x, yy + s, s, 8);
        g.fillStyle = K.lin(x, yy, x + s, yy + s, [
          [0, "#e8b878"],
          [1, "#c08a4a"],
        ]);
        g.fillRect(x, yy, s, s);
        g.strokeStyle = "rgba(90,50,10,0.35)";
        g.lineWidth = 1;
        for (let k = 0; k < 4; k++) {
          g.beginPath();
          g.moveTo(x, yy + 6 + k * (s / 4) + R() * 3);
          g.lineTo(x + s, yy + 4 + k * (s / 4) + R() * 3);
          g.stroke();
        }
        K.text(
          ch,
          x + s / 2,
          yy + s * 0.86,
          `${s * 0.95}px ${BEBAS}`,
          "#16130f",
          "center",
        );
        g.fillStyle = "rgba(255,255,255,0.25)";
        g.fillRect(x, yy, s, 2);
      };
      const rows = [
        ["MILL", 46],
        ["MARKET", 46],
        ["REOPENS", 52],
      ];
      let y = 70;
      const lastAt = [];
      rows.forEach(([word, s], ri) => {
        const total = word.length * (s + 4);
        let x = (w - total) / 2 - (ri === 2 ? 44 : 110);
        // the composing stick rail
        g.fillStyle = "#6a6a70";
        g.fillRect(x - 14, y + s + 8, total + 28, 6);
        for (let i = 0; i < word.length; i++) {
          if (ri === 2 && i === word.length - 1) {
            lastAt.push(x, y, s);
          } else block(x, y, s, word[i]);
          x += s + 4;
        }
        y += s + 34;
      });
      // the empty slot and the floating last letter
      const [lx, ly, ls] = lastAt;
      g.strokeStyle = "#7ff0ff";
      g.lineWidth = 2;
      g.setLineDash([5, 4]);
      g.strokeRect(lx, ly, ls, ls);
      g.setLineDash([]);
      glow(g, K, lx + ls / 2, ly - 30, 90, "rgba(120,230,255,0.55)");
      block(lx, ly, ls, "S", 66);
      g.strokeStyle = "rgba(127,240,255,0.7)";
      g.lineWidth = 2;
      for (const dx of [6, ls - 6]) {
        g.beginPath();
        g.moveTo(lx + dx, ly - 66 + ls + 10);
        g.lineTo(lx + dx, ly - 4);
        g.stroke();
      }
      // a proof sheet, top right, with red marks
      g.save();
      g.translate(w - 80, 140);
      g.rotate(0.1);
      g.fillStyle = "#f4efe2";
      g.fillRect(-70, -70, 150, 190);
      K.text("MILL MARKET", -58, -40, `22px ${BEBAS}`, "#16130f");
      K.text("REOPEN_", -58, -18, `22px ${BEBAS}`, "#16130f");
      K.lines(-58, -4, 124, 8, 10, "#9a948a", 3);
      g.strokeStyle = "#d42a2a";
      g.lineWidth = 2;
      K.circle(10, -26, 13, null, "#d42a2a", 2);
      K.text("+S", 26, -36, `700 18px ${CAVEAT}`, "#d42a2a");
      g.restore();
      K.text(
        "Compositor · 64 characters fit",
        24,
        h - 18,
        `600 11px ${MONO}`,
        "#c08a4a",
      );
    },
  },
  {
    id: "civ-fact-lens",
    cat: "News and current events",
    /** A fact-checking agent: a magnifying glass over a newspaper, and inside the lens every claim is marked true or doubtful */
    draw(g, K) {
      const { w, h } = K;
      K.fill("#efeadc");
      // halftone shading
      for (let y = 0; y < h; y += 7) {
        for (let x = 0; x < w; x += 7) {
          const v = (x / w) * 0.5 + (y / h) * 0.4;
          const r = v * 2.2;
          if (r > 0.3)
            K.circle(x + (y % 14 ? 3.5 : 0), y, r, "rgba(60,50,40,0.18)");
        }
      }
      // masthead and headline
      K.text(
        "THE MORNING PAGE",
        w / 2,
        36,
        `700 26px ${CORM}`,
        "#1a1714",
        "center",
      );
      g.fillStyle = "#1a1714";
      g.fillRect(24, 46, w - 48, 2);
      g.fillRect(24, 51, w - 48, 1);
      K.text("Town hall budget", 24, 96, `900 40px ${SERIF}`, "#1a1714");
      K.text("doubles in a year", 24, 138, `900 40px ${SERIF}`, "#1a1714");
      // columns
      for (let c = 0; c < 3; c++)
        K.lines(24 + c * 204, 162, 188, 18, 11, "#6a6258", 3.5);
      // the lens
      const lx = w * 0.62;
      const ly = h * 0.56;
      const lr = 112;
      // handle
      g.save();
      g.translate(lx, ly);
      g.rotate(0.75);
      g.fillStyle = "rgba(0,0,0,0.25)";
      g.fillRect(lr + 4, -10, 140, 26);
      g.fillStyle = K.lin(0, -12, 0, 12, [
        [0, "#3a2010"],
        [0.4, "#8a4a20"],
        [1, "#2a1408"],
      ]);
      K.rr(lr, -12, 140, 24, 10);
      g.fill();
      g.restore();
      g.save();
      g.beginPath();
      g.arc(lx, ly, lr, 0, TAU);
      g.clip();
      g.fillStyle = "#fbf8ee";
      g.fillRect(lx - lr, ly - lr, lr * 2, lr * 2);
      // magnified, annotated lines
      const lines = [
        ["Budget rose 96%", "#3ac46a", "✓"],
        ["since spring, and", null, ""],
        ["“every road fixed”", "#ff4a5a", "?"],
        ["said the treasurer", null, ""],
      ];
      lines.forEach(([t, col, mark], i) => {
        const y = ly - 52 + i * 34;
        if (col) {
          g.fillStyle = col.replace(")", "") === col ? `${col}44` : col;
          g.fillRect(lx - lr + 14, y - 21, 170, 28);
        }
        K.text(t, lx - lr + 22, y, `700 19px ${SERIF}`, "#1a1714");
        if (mark) {
          K.circle(lx + lr - 34, y - 8, 13, col);
          K.text(
            mark,
            lx + lr - 34,
            y - 2,
            `800 15px ${INTER}`,
            "#fff",
            "center",
          );
        }
      });
      // glass sheen
      g.fillStyle = K.rad(lx - 40, ly - 50, 4, lr, [
        [0, "rgba(255,255,255,0.45)"],
        [1, "rgba(255,255,255,0)"],
      ]);
      g.fillRect(lx - lr, ly - lr, lr * 2, lr * 2);
      g.restore();
      K.circle(lx, ly, lr, null, "#1a1714", 10);
      K.circle(lx, ly, lr - 6, null, "#8a8a8a", 2);
      // source chips
      K.box(lx - lr - 120, ly + 70, 120, 40, 6, "#1a1714");
      K.text(
        "✓ council report",
        lx - lr - 110,
        ly + 87,
        `600 10px ${INTER}`,
        "#3ac46a",
      );
      K.text(
        "? no source found",
        lx - lr - 110,
        ly + 102,
        `600 10px ${INTER}`,
        "#ff6a7a",
      );
      K.text(
        "Lantern",
        w - 24,
        34,
        `italic 700 16px ${SERIF}`,
        "#a03a2a",
        "right",
      );
    },
  },
];
