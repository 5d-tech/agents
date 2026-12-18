// The wall's "print" cards: agents whose scenes look printed or made of
// paper (riso, linocut, cut paper, letterpress, stamps, thermal rolls,
// screen print, origami), each a frame from its own scene.
import { BEBAS, INTER, MONO, SERIF } from "../cardkit.js";

const TAU = Math.PI * 2;
const DMS = '"DM Serif Display", Georgia, serif';
const CORM = '"Cormorant Garamond", Georgia, serif';
const MICH = "Michroma, Inter, sans-serif";
const FLEX = '"Roboto Flex", Inter, sans-serif';

// ── Local helpers ──

// Many small marks for texture, over a rectangle.
function grain(g, K, n, color, s = 1.3, x = 0, y = 0, w = K.w, h = K.h) {
  g.fillStyle = color;
  for (let i = 0; i < n; i++) g.fillRect(x + K.R() * w, y + K.R() * h, s, s);
}

// Short paper fibres: tiny strokes at random angles.
function fibres(g, K, n, color, x = 0, y = 0, w = K.w, h = K.h) {
  g.strokeStyle = color;
  g.lineWidth = 0.6;
  g.beginPath();
  for (let i = 0; i < n; i++) {
    const px = x + K.R() * w;
    const py = y + K.R() * h;
    const a = K.R() * TAU;
    const l = 2 + K.R() * 5;
    g.moveTo(px, py);
    g.lineTo(px + Math.cos(a) * l, py + Math.sin(a) * l);
  }
  g.stroke();
}

// A halftone field: a dot every `step`, radius from rf(x, y) (0..1).
function halftone(g, x0, y0, x1, y1, step, rf, color, ang = 0.26) {
  const c = Math.cos(ang);
  const s = Math.sin(ang);
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const span = Math.hypot(x1 - x0, y1 - y0) / 2;
  g.fillStyle = color;
  g.beginPath();
  for (let u = -span; u < span; u += step) {
    for (let v = -span; v < span; v += step) {
      const x = cx + u * c - v * s;
      const y = cy + u * s + v * c;
      if (x < x0 || x > x1 || y < y0 || y > y1) continue;
      const r = rf(x, y) * step * 0.62;
      if (r < 0.35) continue;
      g.moveTo(x + r, y);
      g.arc(x, y, r, 0, TAU);
    }
  }
  g.fill();
}

// A carved gouge: a thin lens from (x1, y1) to (x2, y2), wid at its middle.
function gouge(g, x1, y1, x2, y2, wid, bow = 0) {
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  const l = Math.hypot(x2 - x1, y2 - y1) || 1;
  const nx = -(y2 - y1) / l;
  const ny = (x2 - x1) / l;
  g.moveTo(x1, y1);
  g.quadraticCurveTo(mx + nx * (wid + bow), my + ny * (wid + bow), x2, y2);
  g.quadraticCurveTo(mx - nx * (wid - bow), my - ny * (wid - bow), x1, y1);
}

// A filled polygon.
function poly(g, pts, fill, stroke, lw = 1) {
  g.beginPath();
  pts.forEach(([x, y], i) => {
    i ? g.lineTo(x, y) : g.moveTo(x, y);
  });
  g.closePath();
  if (fill) {
    g.fillStyle = fill;
    g.fill();
  }
  if (stroke) {
    g.strokeStyle = stroke;
    g.lineWidth = lw;
    g.lineJoin = "round";
    g.stroke();
  }
}

export default [
  // ── Food ──
  {
    id: "print-riso-soba",
    cat: "Food",
    /** A supper agent's recipe card as a two-colour risograph, pink and blue slightly off register */
    draw(g, K) {
      const { w, h } = K;
      const PINK = "#ff4fa3";
      const BLUE = "#1f6fc4";
      K.fill("#f3ede0");
      fibres(g, K, 260, "rgba(150,130,100,0.18)");
      const bx = w * 0.64;
      const by = h * 0.6;
      const br = h * 0.3;
      g.globalCompositeOperation = "multiply";
      // pink plate: a dotted sun, the bowl, chopsticks, the title
      halftone(
        g,
        0,
        0,
        w,
        h,
        7,
        (x, y) => Math.max(0, 1 - Math.hypot(x - bx, y - by + br) / (h * 0.62)),
        PINK,
      );
      g.fillStyle = PINK;
      g.beginPath();
      g.moveTo(bx - br * 1.25, by - br * 0.1);
      g.bezierCurveTo(
        bx - br * 1.2,
        by + br * 0.95,
        bx + br * 1.2,
        by + br * 0.95,
        bx + br * 1.25,
        by - br * 0.1,
      );
      g.closePath();
      g.fill();
      g.fillRect(bx - br * 0.4, by + br * 0.68, br * 0.8, br * 0.14);
      g.save();
      g.translate(bx + br * 0.2, by - br * 0.55);
      g.rotate(-0.5);
      g.fillRect(-br * 0.2, -4, br * 1.9, 5);
      g.fillRect(-br * 0.2, 7, br * 1.9, 5);
      g.restore();
      K.text("COLD", 34, h * 0.3, `400 ${h * 0.2}px ${BEBAS}`, PINK);
      K.text("SOBA", 34, h * 0.49, `400 ${h * 0.2}px ${BEBAS}`, PINK);
      // blue plate, off register: noodles, wave band, steam, the agent's list
      g.save();
      g.translate(3, 2);
      g.fillStyle = BLUE;
      g.beginPath();
      g.ellipse(bx, by - br * 0.1, br * 1.25, br * 0.22, 0, 0, TAU);
      g.fill();
      g.strokeStyle = "#f3ede0";
      g.lineWidth = 2;
      g.globalCompositeOperation = "source-over";
      for (let i = 0; i < 7; i++) {
        g.beginPath();
        for (let x = -br * 1.05; x < br * 1.05; x += 6) {
          g.lineTo(
            bx + x,
            by - br * 0.2 + i * 3.2 + Math.sin(x * 0.12 + i * 1.7) * 3,
          );
        }
        g.stroke();
      }
      g.globalCompositeOperation = "multiply";
      g.strokeStyle = BLUE;
      g.lineWidth = 3;
      for (let k = 0; k < 3; k++) {
        const y = by + br * (0.18 + k * 0.17);
        g.beginPath();
        for (let x = -br; x < br; x += 4) {
          const inset = Math.abs(x) / br;
          if (y > by + br * 0.75 * Math.sqrt(1 - inset * inset)) continue;
          g.lineTo(bx + x, y + Math.sin(x * 0.18) * 3);
        }
        g.stroke();
      }
      for (let s = -1; s <= 1; s++) {
        g.beginPath();
        for (let t = 0; t < 1; t += 0.05) {
          g.lineTo(
            bx + s * br * 0.45 + Math.sin(t * 9 + s) * 7,
            by - br * 0.45 - t * br * 0.9,
          );
        }
        g.stroke();
      }
      K.text(
        "TONIGHT, 4 BOWLS",
        36,
        h * 0.12,
        `400 ${h * 0.055}px ${BEBAS}`,
        BLUE,
      );
      const lx = 36;
      const ly = h * 0.6;
      g.lineWidth = 1.5;
      g.strokeRect(lx, ly, 190, 96);
      K.text(
        "TWO DRUM · supper agent",
        lx + 10,
        ly + 18,
        `700 9px ${MONO}`,
        BLUE,
      );
      const steps = [
        ["x", "boil noodles 4 min"],
        ["x", "rinse in ice water"],
        ["→", "grate the daikon"],
        [" ", "dip: 1 tsuyu · 3 water"],
      ];
      steps.forEach(([m, s], i) => {
        const y = ly + 38 + i * 15;
        g.strokeRect(lx + 10, y - 8, 9, 9);
        K.text(m, lx + 14.5, y, `700 9px ${MONO}`, BLUE, "center");
        K.text(s, lx + 26, y, `500 11px ${INTER}`, BLUE);
      });
      g.restore();
      g.globalCompositeOperation = "source-over";
      // riso grain: specks where the drum missed, and stray ink
      grain(g, K, 2600, "rgba(243,237,224,0.75)", 1.3);
      grain(g, K, 500, "rgba(31,111,196,0.35)", 1);
      K.text("№ 3 of 12", w - 24, h - 18, `600 10px ${MONO}`, BLUE, "right");
    },
  },

  // ── Religion and spirituality ──
  {
    id: "print-linocut-bell",
    cat: "Religion and spirituality",
    /** A meditation bell agent's dawn as a black linocut with one red pull for the sun */
    draw(g, K) {
      const { w, h, R } = K;
      const INK = "#17140f";
      const PAPER = "#efe7d6";
      const RED = "#c8321f";
      K.fill(PAPER);
      fibres(g, K, 200, "rgba(120,100,70,0.2)");
      const m = 18;
      const hz = h * 0.62;
      const sx = w * 0.6;
      const sy = h * 0.4;
      // the block
      g.fillStyle = INK;
      g.fillRect(m, m, w - m * 2, h - m * 2);
      // the red sun, printed first, then carved rings around it
      K.circle(sx, sy, h * 0.13, RED);
      g.fillStyle = PAPER;
      g.beginPath();
      for (let r = h * 0.17; r < w * 0.6; r += 9 + r * 0.03) {
        const n = Math.floor(r / 9);
        for (let i = 0; i < n; i++) {
          const a0 = (i / n) * TAU + R() * 0.2;
          const a1 = a0 + (TAU / n) * (0.55 + R() * 0.3);
          const x1 = sx + Math.cos(a0) * r;
          const y1 = sy + Math.sin(a0) * r;
          const x2 = sx + Math.cos(a1) * r;
          const y2 = sy + Math.sin(a1) * r;
          if (y1 > hz - 4 || y2 > hz - 4) continue;
          gouge(g, x1, y1, x2, y2, 1.2 + R() * 1.4, 0);
        }
      }
      g.fill();
      // mountains, cut with slope lines
      const ridges = [
        [m, hz, w * 0.22, h * 0.36, w * 0.5, hz],
        [w * 0.35, hz, w * 0.72, h * 0.3, w - m, hz - 30],
      ];
      for (const [ax, ay, px, py, bx, by] of ridges) {
        poly(
          g,
          [
            [ax, ay],
            [px, py],
            [bx, by],
            [bx, hz],
          ],
          INK,
        );
        g.fillStyle = PAPER;
        g.beginPath();
        for (let i = 0; i < 16; i++) {
          const t = 0.08 + i * 0.055;
          const x1 = px + (bx - px) * t;
          const y1 = py + (by - py) * t + 4;
          gouge(g, x1, y1, x1 - 14 - R() * 20, y1 + 30 + R() * 40, 1.3, 0);
        }
        g.fill();
        g.strokeStyle = PAPER;
        g.lineWidth = 1.5;
        g.beginPath();
        g.moveTo(ax, ay);
        g.lineTo(px, py);
        g.lineTo(bx, by);
        g.stroke();
      }
      // the water: carved ripples, the sun's red path
      g.fillStyle = RED;
      for (let i = 0; i < 9; i++) {
        const y = hz + 8 + i * 9;
        const ww = 16 + i * 5;
        g.fillRect(sx - ww / 2 + (R() - 0.5) * 8, y, ww, 3);
      }
      g.fillStyle = PAPER;
      g.beginPath();
      for (let y = hz + 6; y < h - m - 6; y += 7 + (y - hz) * 0.08) {
        for (let x = m + 6; x < w - m - 20; x += 30 + R() * 30) {
          if (Math.abs(x - sx) < 40) continue;
          gouge(g, x, y, x + 18 + R() * 26, y + (R() - 0.5) * 2, 1.4, 1);
        }
      }
      g.fill();
      // a bell tower on the near shore
      const tx = w * 0.2;
      const ty = hz;
      g.fillStyle = PAPER;
      g.fillRect(tx - 3, ty - 70, 6, 70);
      g.fillRect(tx + 37, ty - 70, 6, 70);
      poly(
        g,
        [
          [tx - 18, ty - 70],
          [tx + 20, ty - 92],
          [tx + 58, ty - 70],
        ],
        PAPER,
      );
      g.fillStyle = INK;
      g.fillRect(tx - 12, ty - 72, 64, 4);
      // the bell
      g.fillStyle = PAPER;
      g.beginPath();
      g.moveTo(tx + 8, ty - 30);
      g.quadraticCurveTo(tx + 8, ty - 60, tx + 20, ty - 62);
      g.quadraticCurveTo(tx + 32, ty - 60, tx + 32, ty - 30);
      g.closePath();
      g.fill();
      g.fillRect(tx + 19, ty - 68, 2, 6);
      // ink wear: paper showing through the black
      grain(
        g,
        K,
        1400,
        "rgba(239,231,214,0.55)",
        1.2,
        m,
        m,
        w - m * 2,
        h - m * 2,
      );
      // the agent's carved caption, and its pencil margin on the paper
      g.fillStyle = PAPER;
      g.fillRect(w - m - 200, h - m - 52, 200 - 14, 38);
      K.text("STILL HOUR", w - m - 194, h - m - 26, `400 26px ${BEBAS}`, INK);
      K.text(
        "bell at 6:00",
        w - m - 26,
        h - m - 36,
        `600 10px ${MONO}`,
        RED,
        "right",
      );
      K.text(
        "12 min sit",
        w - m - 26,
        h - m - 22,
        `600 10px ${MONO}`,
        INK,
        "right",
      );
      K.text(
        "Kanshō · 1/1",
        w - m,
        h - 5,
        `italic 11px ${CORM}`,
        "#5a4d3a",
        "right",
      );
    },
  },

  // ── Architecture ──
  {
    id: "print-papercut-square",
    cat: "Architecture",
    /** A planning agent testing a new building as layers of cut paper, each casting a soft shadow */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.lin(0, 0, 0, h, [
          [0, "#f4efe6"],
          [1, "#e6dccb"],
        ]),
      );
      K.circle(w * 0.78, h * 0.26, h * 0.12, "#f2b48a");
      const layers = ["#d6e3dc", "#b3cdc0", "#86b09f", "#5a8c7d", "#2f5d56"];
      layers.forEach((col, li) => {
        const base = h * (0.52 + li * 0.1);
        const unit = 22 + li * 8;
        g.save();
        g.shadowColor = "rgba(30,40,35,0.35)";
        g.shadowBlur = 8 + li * 2;
        g.shadowOffsetY = 3 + li;
        g.beginPath();
        g.moveTo(0, h);
        g.lineTo(0, base);
        let x = -R() * unit;
        const wins = [];
        while (x < w) {
          const bw = unit * (1.2 + R() * 1.8);
          const bh = h * (0.1 + R() * 0.22) * (1 - li * 0.08);
          const top = base - bh;
          g.lineTo(x, base);
          g.lineTo(x, top);
          if (R() < 0.35) {
            g.lineTo(x + bw / 2, top - bw * 0.35);
          } else if (R() < 0.3) {
            g.arc(x + bw / 2, top, bw / 2, Math.PI, 0);
          }
          g.lineTo(x + bw, top);
          g.lineTo(x + bw, base);
          if (li >= 2) {
            const cols = Math.max(1, Math.floor(bw / (unit * 0.55)));
            const ww = (bw / cols) * 0.42;
            for (let c = 0; c < cols; c++) {
              for (let yy = top + 10; yy < base - 12; yy += unit * 0.8)
                wins.push([x + (bw / cols) * (c + 0.29), yy, ww, unit * 0.42]);
            }
          }
          x += bw + R() * unit * 0.4;
        }
        g.lineTo(w, base);
        g.lineTo(w, h);
        g.closePath();
        for (const [wx, wy, ww, wh] of wins) {
          g.moveTo(wx, wy);
          g.lineTo(wx, wy + wh);
          g.lineTo(wx + ww, wy + wh);
          g.lineTo(wx + ww, wy);
          g.closePath();
        }
        g.fillStyle = col;
        g.fill("evenodd");
        g.restore();
        fibres(
          g,
          K,
          40,
          "rgba(255,255,255,0.25)",
          0,
          base - h * 0.2,
          w,
          h * 0.3,
        );
        // the proposed building sits in the middle layer
        if (li === 2) {
          const px = w * 0.46;
          const pw = w * 0.13;
          const ph = h * 0.42;
          g.save();
          g.shadowColor = "rgba(60,30,10,0.4)";
          g.shadowBlur = 12;
          g.shadowOffsetY = 5;
          g.shadowOffsetX = 3;
          g.beginPath();
          g.rect(px, base - ph, pw, ph);
          for (let r = 0; r < 6; r++) {
            for (let c = 0; c < 3; c++) {
              g.rect(
                px + 9 + (c * (pw - 18)) / 3 + 3,
                base - ph + 12 + r * (ph / 7.4),
                (pw - 18) / 3 - 6,
                ph / 15,
              );
            }
          }
          g.fillStyle = "#e39b4c";
          g.fill("evenodd");
          g.restore();
          g.setLineDash([4, 4]);
          g.strokeStyle = "#8a4b17";
          g.lineWidth = 1.2;
          g.strokeRect(px - 6, base - ph - 6 - 40, pw + 12, ph + 6 + 40);
          g.setLineDash([]);
          K.text(
            "+2 floors?",
            px + pw / 2,
            base - ph - 14,
            `600 10px ${MONO}`,
            "#8a4b17",
            "center",
          );
        }
      });
      // the agent's tag: a paper label pinned on top
      g.save();
      g.translate(26, 22);
      g.rotate(-0.02);
      g.shadowColor = "rgba(0,0,0,0.2)";
      g.shadowBlur = 6;
      g.shadowOffsetY = 2;
      K.box(0, 0, 214, 64, 2, "#fffaf1");
      g.restore();
      K.text("CUTPLAN", 40, 42, `400 9px ${MICH}`, "#2f5d56");
      K.text("Plot 9 · six floors", 40, 62, `500 16px ${DMS}`, "#22332f");
      K.text(
        "square keeps sun till 15:40",
        40,
        78,
        `500 10px ${INTER}`,
        "#8a4b17",
      );
    },
  },

  // ── Design ──
  {
    id: "print-letterpress-specimen",
    cat: "Design",
    /** A type agent's specimen sheet pulled by letterpress, inked deep into soft cotton paper */
    draw(g, K) {
      const { w, h } = K;
      const PAPER = "#f4efe4";
      const INK = "#1d1b1a";
      const RED = "#c63a2b";
      K.fill(PAPER);
      fibres(g, K, 500, "rgba(140,125,100,0.16)");
      grain(g, K, 900, "rgba(120,100,80,0.12)", 1.2);
      // deckled right edge onto a dark table
      g.fillStyle = "#2b2622";
      g.beginPath();
      g.moveTo(w, 0);
      for (let y = 0; y <= h; y += 6) g.lineTo(w - 14 - K.R() * 5, y);
      g.lineTo(w, h);
      g.fill();
      // the bite: a highlight below each impression, a shadow above
      const bite = (str, x, y, font, color) => {
        K.text(str, x + 0.8, y + 1.2, font, "rgba(255,255,255,0.8)");
        K.text(str, x - 0.6, y - 0.8, font, "rgba(90,70,50,0.35)");
        K.text(str, x, y, font, color);
      };
      bite("Rg", 30, h * 0.66, `400 ${h * 0.52}px ${DMS}`, INK);
      // a blind (uninked) impression of a fleuron behind
      g.strokeStyle = "rgba(255,255,255,0.7)";
      g.lineWidth = 2;
      g.beginPath();
      g.arc(250, h * 0.22, 30, 0, TAU);
      g.stroke();
      g.strokeStyle = "rgba(120,100,80,0.25)";
      g.beginPath();
      g.arc(249, h * 0.215, 30, 0, TAU);
      g.stroke();
      // specimen column
      const cx = 330;
      g.fillStyle = RED;
      g.fillRect(cx, 32, w - cx - 40, 3);
      bite("WARBLER SERIF", cx, 58, `400 13px ${MICH}`, RED);
      const sizes = [9, 12, 16, 22, 30];
      let y = 84;
      for (const s of sizes) {
        K.text(String(s), cx, y, `600 8px ${MONO}`, RED);
        bite("Handset in lead", cx + 22, y, `400 ${s}px ${DMS}`, INK);
        y += s + 13;
      }
      g.fillStyle = INK;
      g.fillRect(cx, y - 4, w - cx - 40, 1);
      bite("abcdefghijklm", cx, y + 18, `italic 500 17px ${CORM}`, INK);
      bite("nopqrstuvwxyz", cx, y + 38, `italic 500 17px ${CORM}`, INK);
      // ink starve: paper specks inside the strokes
      grain(g, K, 1600, "rgba(244,239,228,0.7)", 1.1, 20, 20, w - 60, h - 40);
      // registration mark and crop marks
      g.strokeStyle = RED;
      g.lineWidth = 0.8;
      K.circle(w - 46, h - 30, 6, null, RED, 0.8);
      g.beginPath();
      g.moveTo(w - 56, h - 30);
      g.lineTo(w - 36, h - 30);
      g.moveTo(w - 46, h - 40);
      g.lineTo(w - 46, h - 20);
      g.moveTo(12, 20);
      g.lineTo(24, 20);
      g.moveTo(20, 8);
      g.lineTo(20, 16);
      g.stroke();
      // the agent's pencilled note
      K.text(
        "QUOIN · proof 3 of 40",
        30,
        h - 20,
        `600 10px ${MONO}`,
        "#6c6258",
      );
      K.text(
        "'Wa' −12 · more ink on the R",
        30,
        h - 38,
        `italic 600 16px ${CORM}`,
        RED,
      );
    },
  },

  // ── Culture and society ──
  {
    id: "print-stamp-almanac",
    cat: "Culture and society",
    /** A local-gatherings agent as a sheet of perforated stamps, one freshly cancelled */
    draw(g, K) {
      const { w, h } = K;
      K.fill("#2a2f2c");
      // glassine strips of a stockbook
      for (let y = h * 0.08; y < h; y += h * 0.46) {
        g.fillStyle = "rgba(220,230,225,0.08)";
        g.fillRect(0, y + h * 0.3, w, h * 0.12);
      }
      const cols = 4;
      const rows = 2;
      const sw = (w - 70) / cols;
      const sh = (h - 80) / rows;
      const ox = 35;
      const oy = 52;
      const themes = [
        ["#c2413b", "LANTERNS", "12"],
        ["#2f6f8f", "HARBOUR FAIR", "20"],
        ["#3f7d4a", "SEED SWAP", "8"],
        ["#8a4e9c", "CHOIR NIGHT", "12"],
        ["#c98a1c", "BREAD DAY", "5"],
        ["#25456b", "KITE HILL", "20"],
        ["#9a3d5a", "DANCE HALL", "8"],
        ["#4b6b62", "BOOK SWAP", "12"],
      ];
      // the stamps' backing sheet, perforated
      g.fillStyle = "#f1ead9";
      g.fillRect(ox - 6, oy - 6, sw * cols + 12, sh * rows + 12);
      themes.forEach(([col, name, val], i) => {
        const x = ox + (i % cols) * sw;
        const y = oy + Math.floor(i / cols) * sh;
        const p = 9;
        g.fillStyle = col;
        g.fillRect(x + p, y + p, sw - p * 2, sh - p * 2);
        // engraved-look line shading
        g.strokeStyle = "rgba(255,255,255,0.18)";
        g.lineWidth = 0.7;
        g.beginPath();
        for (let yy = y + p + 3; yy < y + sh - p; yy += 3) {
          g.moveTo(x + p, yy);
          g.lineTo(x + sw - p, yy);
        }
        g.stroke();
        const cx = x + sw / 2;
        const cy = y + sh * 0.45;
        const s = sh * 0.2;
        g.fillStyle = "#f7efdd";
        g.strokeStyle = "#f7efdd";
        g.lineWidth = 2;
        if (i % 4 === 0) {
          for (let k = -1; k <= 1; k++) {
            K.rr(
              cx + k * s * 0.8 - s * 0.3,
              cy - s * 0.4 + Math.abs(k) * 6,
              s * 0.6,
              s * 0.8,
              s * 0.3,
            );
            g.fill();
          }
        } else if (i % 4 === 1) {
          poly(
            g,
            [
              [cx - s, cy + s * 0.3],
              [cx + s, cy + s * 0.3],
              [cx + s * 0.6, cy + s * 0.7],
              [cx - s * 0.6, cy + s * 0.7],
            ],
            "#f7efdd",
          );
          poly(
            g,
            [
              [cx, cy - s],
              [cx, cy + s * 0.2],
              [cx + s * 0.7, cy + s * 0.2],
            ],
            "#f7efdd",
          );
        } else if (i % 4 === 2) {
          K.circle(cx, cy, s * 0.7, null, "#f7efdd", 2);
          for (let a = 0; a < 6; a++) {
            const ang = (a / 6) * TAU;
            K.circle(
              cx + Math.cos(ang) * s * 0.4,
              cy + Math.sin(ang) * s * 0.4,
              s * 0.18,
              "#f7efdd",
            );
          }
        } else {
          g.beginPath();
          g.moveTo(cx - s * 0.8, cy + s * 0.6);
          g.lineTo(cx - s * 0.8, cy - s * 0.5);
          g.quadraticCurveTo(cx, cy - s * 1.1, cx + s * 0.8, cy - s * 0.5);
          g.lineTo(cx + s * 0.8, cy + s * 0.6);
          g.stroke();
          for (let k = -2; k <= 2; k++)
            g.fillRect(cx + k * s * 0.3 - 1, cy - s * 0.3, 2, s * 0.9);
        }
        // the second row gets its own pictures, drawn over a fresh field
        if (i >= 4) {
          g.fillStyle = col;
          g.fillRect(cx - s * 1.2, cy - s * 1.2, s * 2.4, s * 2.2);
          g.fillStyle = "#f7efdd";
          if (i === 4) {
            // a loaf with three slashes
            g.beginPath();
            g.ellipse(cx, cy + s * 0.1, s, s * 0.6, 0, Math.PI, 0);
            g.lineTo(cx + s, cy + s * 0.5);
            g.lineTo(cx - s, cy + s * 0.5);
            g.fill();
            g.strokeStyle = col;
            for (let k = -1; k <= 1; k++) {
              g.beginPath();
              g.moveTo(cx + k * s * 0.5 - s * 0.15, cy - s * 0.1);
              g.lineTo(cx + k * s * 0.5 + s * 0.15, cy - s * 0.35);
              g.stroke();
            }
          } else if (i === 5) {
            // a kite on its string
            poly(
              g,
              [
                [cx, cy - s],
                [cx + s * 0.6, cy - s * 0.2],
                [cx, cy + s * 0.5],
                [cx - s * 0.6, cy - s * 0.2],
              ],
              "#f7efdd",
            );
            K.path(
              [
                [cx, cy + s * 0.5],
                [cx - s * 0.3, cy + s * 0.8],
                [cx + s * 0.1, cy + s],
                [cx - s * 0.4, cy + s * 1.1],
              ],
              "#f7efdd",
              1.2,
            );
          } else if (i === 6) {
            // a dancer mid-turn
            K.circle(cx, cy - s * 0.8, s * 0.2, "#f7efdd");
            poly(
              g,
              [
                [cx, cy - s * 0.55],
                [cx + s * 0.8, cy + s * 0.5],
                [cx - s * 0.7, cy + s * 0.4],
              ],
              "#f7efdd",
            );
            K.path(
              [
                [cx - s * 0.1, cy - s * 0.45],
                [cx - s * 0.8, cy - s * 0.9],
              ],
              "#f7efdd",
              2,
            );
            K.path(
              [
                [cx + s * 0.1, cy - s * 0.45],
                [cx + s * 0.7, cy - s * 0.2],
              ],
              "#f7efdd",
              2,
            );
          } else {
            // an open book
            poly(
              g,
              [
                [cx, cy - s * 0.4],
                [cx - s, cy - s * 0.6],
                [cx - s, cy + s * 0.5],
                [cx, cy + s * 0.7],
              ],
              "#f7efdd",
            );
            poly(
              g,
              [
                [cx, cy - s * 0.4],
                [cx + s, cy - s * 0.6],
                [cx + s, cy + s * 0.5],
                [cx, cy + s * 0.7],
              ],
              "#e6dcc4",
            );
          }
        }
        K.text(val, x + p + 5, y + p + 15, `400 15px ${BEBAS}`, "#f7efdd");
        K.text(
          name,
          cx,
          y + sh - p - 8,
          `400 ${Math.min(13, sh * 0.09)}px ${BEBAS}`,
          "#f7efdd",
          "center",
        );
        // perforation holes along the stamp's edges
        g.fillStyle = "#2a2f2c";
        g.beginPath();
        for (let t = 0; t <= sw; t += 7) {
          g.moveTo(x + t + 2.2, y);
          g.arc(x + t, y, 2.2, 0, TAU);
        }
        for (let t = 0; t <= sh; t += 7) {
          g.moveTo(x + 2.2, y + t);
          g.arc(x, y + t, 2.2, 0, TAU);
        }
        g.fill();
      });
      g.beginPath();
      for (let t = 0; t <= sw * cols; t += 7) {
        g.moveTo(ox + t + 2.2, oy + sh * rows);
        g.arc(ox + t, oy + sh * rows, 2.2, 0, TAU);
      }
      for (let t = 0; t <= sh * rows; t += 7) {
        g.moveTo(ox + sw * cols + 2.2, oy + t);
        g.arc(ox + sw * cols, oy + t, 2.2, 0, TAU);
      }
      g.fill();
      grain(
        g,
        K,
        900,
        "rgba(255,250,235,0.25)",
        1,
        ox,
        oy,
        sw * cols,
        sh * rows,
      );
      // the cancel: a round postmark with wavy lines over stamp 2
      const px = ox + sw * 1.55;
      const py = oy + sh * 0.55;
      g.save();
      g.globalAlpha = 0.8;
      g.translate(px, py);
      g.rotate(-0.2);
      K.circle(0, 0, sh * 0.32, null, "#141414", 2.2);
      K.circle(0, 0, sh * 0.22, null, "#141414", 1.2);
      K.text("SAT 21 NOV", 0, 4, `700 10px ${MONO}`, "#141414", "center");
      g.strokeStyle = "#141414";
      g.lineWidth = 2;
      for (let k = 0; k < 4; k++) {
        g.beginPath();
        for (let x = sh * 0.36; x < sh * 1.4; x += 4)
          g.lineTo(x, -sh * 0.18 + k * sh * 0.12 + Math.sin(x * 0.15) * 4);
        g.stroke();
      }
      g.restore();
      grain(g, K, 300, "rgba(20,20,20,0.3)", 1, px - 60, py - 60, 120, 120);
      // the agent's header
      K.text("ALMANAC", 35, 34, `400 22px ${BEBAS}`, "#f1ead9");
      K.text(
        "8 gatherings near you · tap a stamp to go",
        120,
        33,
        `500 11px ${INTER}`,
        "#b9c4bd",
      );
      K.text("1 booked", w - 35, 33, `700 10px ${MONO}`, "#e8b04a", "right");
    },
  },

  // ── News and current events ──
  {
    id: "print-thermal-roll",
    cat: "News and current events",
    /** A morning-news agent printing its digest on a curling thermal till roll */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.rad(w * 0.5, h * 0.3, 20, w * 0.8, [
          [0, "#4a4f57"],
          [1, "#1c1e22"],
        ]),
      );
      grain(g, K, 800, "rgba(255,255,255,0.05)", 1.4);
      // the printer
      const pw = 300;
      const px = w * 0.44 - pw / 2;
      const py = -10;
      const ph = h * 0.2;
      K.box(
        px,
        py,
        pw,
        ph,
        14,
        K.lin(0, py, 0, py + ph, [
          [0, "#2c2f34"],
          [1, "#101113"],
        ]),
      );
      K.box(px + 30, py + ph - 14, pw - 60, 6, 3, "#050506");
      K.circle(px + pw - 26, py + 30, 4, "#5df28a");
      K.text("TICKERTAPE", px + 20, py + 36, `400 9px ${MICH}`, "#8d939c");
      // the strip, slightly turned, curling at the end
      const sx = px + 40;
      const sw = pw - 80;
      const top = py + ph - 11;
      const len = h - top - 30;
      g.save();
      g.translate(sx + sw / 2, top);
      g.rotate(0.035);
      g.translate(-sw / 2, 0);
      g.shadowColor = "rgba(0,0,0,0.5)";
      g.shadowBlur = 18;
      g.shadowOffsetY = 8;
      g.fillStyle = "#f3f1ec";
      g.fillRect(0, 0, sw, len);
      g.shadowColor = "transparent";
      g.fillStyle = K.lin(0, 0, sw, 0, [
        [0, "rgba(0,0,0,0.08)"],
        [0.15, "rgba(0,0,0,0)"],
        [0.85, "rgba(0,0,0,0)"],
        [1, "rgba(0,0,0,0.1)"],
      ]);
      g.fillRect(0, 0, sw, len);
      // the curl: a rolled lip, darker underneath
      g.fillStyle = K.lin(0, len, 0, len + 26, [
        [0, "#cfcbc2"],
        [0.5, "#fbfaf6"],
        [1, "#a9a59c"],
      ]);
      g.beginPath();
      g.ellipse(sw / 2, len + 4, sw / 2, 14, 0, 0, Math.PI);
      g.fill();
      // printed lines, in thermal grey that fades unevenly
      const ink = () => `rgba(40,40,44,${0.72 + R() * 0.25})`;
      const L = (str, y, font, align = "left") =>
        K.text(str, align === "center" ? sw / 2 : 14, y, font, ink(), align);
      L("MORNING ROLL", 30, `700 16px ${MONO}`, "center");
      L("THU 19 NOV   07:02", 46, `500 10px ${MONO}`, "center");
      L("- - - - - - - - - - - - - - -", 62, `500 10px ${MONO}`, "center");
      const items = [
        "* Old mill bridge reopens Fri",
        "* Rain clears by 15:00",
        "* Council backs bus lane 7-2",
        "* Library late till 21:00",
      ];
      items.forEach((s, i) => {
        L(s, 82 + i * 17, `500 11px ${MONO}`);
      });
      L("BUS LANE VOTE", 166, `700 10px ${MONO}`);
      [7, 2].forEach((n, i) => {
        g.fillStyle = ink();
        g.fillRect(14, 174 + i * 12, n * 18, 8);
        K.text(
          i ? "no" : "yes",
          20 + n * 18,
          181 + i * 12,
          `500 9px ${MONO}`,
          ink(),
        );
      });
      L("- - - - - - - - - - - - - - -", 214, `500 10px ${MONO}`, "center");
      for (let x = 30; x < sw - 30; x += 2 + Math.floor(R() * 3)) {
        g.fillStyle = ink();
        g.fillRect(x, 224, 1 + Math.floor(R() * 2), 22);
      }
      // thermal dropout: pale streaks down the roll
      g.fillStyle = "rgba(243,241,236,0.45)";
      g.fillRect(sw * 0.62, 0, 3, len);
      g.fillRect(sw * 0.2, 0, 1.5, len);
      grain(g, K, 700, "rgba(243,241,236,0.6)", 1, 0, 0, sw, len);
      g.restore();
      // the agent's side panel
      const bx = px + pw + 24;
      K.box(
        bx,
        h * 0.3,
        w - bx - 22,
        110,
        10,
        "rgba(255,255,255,0.06)",
        "rgba(255,255,255,0.14)",
      );
      K.text(
        "4 MIN READ",
        bx + 14,
        h * 0.3 + 26,
        `400 20px ${BEBAS}`,
        "#f3f1ec",
      );
      K.text(
        "tear here for the bus,",
        bx + 14,
        h * 0.3 + 50,
        `500 11px ${INTER}`,
        "#b8bec7",
      );
      K.text(
        "rest is on your phone",
        bx + 14,
        h * 0.3 + 65,
        `500 11px ${INTER}`,
        "#b8bec7",
      );
      K.text("✂ - - - -", bx + 14, h * 0.3 + 92, `600 11px ${MONO}`, "#5df28a");
    },
  },

  // ── Architecture ──
  {
    id: "print-screen-open-house",
    cat: "Architecture",
    /** An architecture-walk agent's screen-printed poster: three spot inks, coarse halftone, a tower */
    draw(g, K) {
      const { w, h } = K;
      const SUN = "#f3c133";
      const RED = "#e2452f";
      const NAVY = "#1d2443";
      K.fill(SUN);
      // red halftone sky, densest behind the tower
      halftone(
        g,
        0,
        0,
        w,
        h,
        9,
        (x, y) =>
          Math.min(
            1,
            Math.max(
              0,
              1.1 - Math.hypot(x - w * 0.62, y - h * 0.42) / (h * 0.6),
            ),
          ),
        RED,
        0.78,
      );
      // a solid red disc, off register with its halftone
      K.circle(w * 0.62 + 4, h * 0.42 - 3, h * 0.2, RED);
      // the tower: stacked offset slabs in navy, with a halftone shade side
      const bx = w * 0.5;
      const base = h * 0.92;
      g.fillStyle = NAVY;
      const slabs = 8;
      const sh = (h * 0.72) / slabs;
      for (let i = 0; i < slabs; i++) {
        const off = (i % 3) * 14 - 14;
        const y = base - (i + 1) * sh;
        g.fillRect(bx + off, y + 3, 130, sh - 3);
        // window band, knocked out to yellow
        g.fillStyle = SUN;
        for (let k = 0; k < 6; k++)
          g.fillRect(bx + off + 8 + k * 20, y + sh * 0.35, 12, sh * 0.3);
        g.fillStyle = NAVY;
      }
      halftone(
        g,
        bx + 130 - 14,
        base - sh * slabs,
        bx + 160,
        base,
        6,
        (x) => 1 - (x - bx - 116) / 50,
        NAVY,
        0.4,
      );
      g.fillRect(0, base, w, h - base);
      // ink texture: thin and thick spots, a squeegee streak
      grain(g, K, 1500, "rgba(243,193,51,0.45)", 1.4);
      grain(g, K, 400, "rgba(29,36,67,0.3)", 1.2);
      g.fillStyle = "rgba(255,240,200,0.12)";
      g.fillRect(0, h * 0.18, w, 5);
      // type
      K.text("OPEN", 30, h * 0.24, `400 ${h * 0.2}px ${BEBAS}`, NAVY);
      K.text("HOUSE", 30, h * 0.42, `400 ${h * 0.2}px ${BEBAS}`, NAVY);
      K.text(
        "12 BUILDINGS · 1 WEEKEND",
        32,
        h * 0.5,
        `400 ${h * 0.045}px ${BEBAS}`,
        RED,
      );
      // the agent's route stub along the bottom
      K.text("PLINTH · your route", 30, h - 12, `400 8px ${MICH}`, SUN);
      const stops = ["Slab Tower", "Glass Hall", "Rope Works"];
      stops.forEach((s, i) => {
        const x = 200 + i * 130;
        K.circle(x, h - 15, 5, i === 0 ? SUN : null, SUN, 1.5);
        K.text(s, x + 10, h - 11, `600 11px ${INTER}`, "#f9e7b0");
      });
      K.text("2/12", w - 20, h - 11, `700 11px ${MONO}`, SUN, "right");
      // the print's edge: a hand-pulled border with the paper showing
      g.strokeStyle = "#f5eedc";
      g.lineWidth = 10;
      g.strokeRect(0, 0, w, h);
    },
  },

  // ── Education ──
  {
    id: "print-origami-crane",
    cat: "Education",
    /** A folding tutor guiding a paper crane step by step, with crease diagrams in the margin */
    draw(g, K) {
      const { w, h } = K;
      K.fill(
        K.lin(0, 0, w, h, [
          [0, "#e4e8ee"],
          [1, "#c9d0da"],
        ]),
      );
      fibres(g, K, 260, "rgba(255,255,255,0.4)");
      // step diagrams down the left
      const dx = 26;
      const ds = Math.min(64, (h - 90) / 3 - 18);
      const folds = [
        [[0, 0, 1, 1]],
        [
          [0, 0, 1, 1],
          [1, 0, 0, 1],
        ],
        [
          [0.5, 0, 0.5, 1],
          [0, 0.5, 1, 0.5],
          [0, 0, 1, 1],
        ],
      ];
      folds.forEach((ls, i) => {
        const y = 54 + i * (ds + 22);
        K.text(String(i + 5), dx, y + 12, `700 11px ${MONO}`, "#5b6573");
        g.save();
        g.translate(dx + 18 + ds / 2, y + ds / 2);
        g.rotate(Math.PI / 4);
        const s = ds * 0.68;
        g.fillStyle = "#fbfbfa";
        g.fillRect(-s / 2, -s / 2, s, s);
        g.strokeStyle = "#3b4350";
        g.lineWidth = 1;
        g.strokeRect(-s / 2, -s / 2, s, s);
        ls.forEach(([a, b, c, d], k) => {
          g.setLineDash(k === ls.length - 1 ? [4, 3] : [1, 0]);
          g.strokeStyle = k === ls.length - 1 ? "#e05a47" : "#9aa3b0";
          g.beginPath();
          g.moveTo(-s / 2 + a * s, -s / 2 + b * s);
          g.lineTo(-s / 2 + c * s, -s / 2 + d * s);
          g.stroke();
        });
        g.setLineDash([]);
        g.restore();
        // a fold arrow
        g.strokeStyle = "#e05a47";
        g.lineWidth = 1.2;
        g.beginPath();
        g.arc(dx + 18 + ds / 2, y + ds / 2, Math.max(0, ds * 0.58), -1.2, 0.2);
        g.stroke();
      });
      // the crane: flat facets, lit from the top left
      const cx = w * 0.6;
      const cy = h * 0.6;
      const s = h / 400;
      const P = (x, y) => [cx + x * s, cy + y * s];
      g.save();
      g.shadowColor = "rgba(40,50,70,0.35)";
      g.shadowBlur = 24;
      g.shadowOffsetY = 18;
      poly(g, [P(-70, 10), P(0, -30), P(80, 10), P(0, 46)], "#c2412f");
      g.restore();
      const facets = [
        [[P(30, -10), P(110, -150), P(70, -6)], "#a8331f"], // far wing
        [[P(70, 4), P(160, -90), P(150, -80), P(60, 10)], "#b8402e"], // tail
        [[P(-70, 10), P(0, -30), P(0, 46)], "#f07457"],
        [[P(0, -30), P(80, 10), P(0, 46)], "#d4503b"],
        [[P(-60, 6), P(-150, -100), P(-138, -102), P(-40, -6)], "#e8654d"], // neck
        [[P(-150, -100), P(-168, -84), P(-138, -102)], "#b8402e"], // head
        [[P(-10, -20), P(-60, -170), P(30, -24)], "#ff8d70"], // near wing
        [[P(-10, -20), P(-60, -170), P(-30, -150), P(10, -24)], "#f9a089"],
      ];
      for (const [pts, col] of facets)
        poly(g, pts, col, "rgba(120,30,20,0.35)", 0.8);
      // crease lines left from earlier steps
      g.strokeStyle = "rgba(255,255,255,0.35)";
      g.lineWidth = 0.8;
      g.beginPath();
      g.moveTo(...P(-35, -10));
      g.lineTo(...P(40, 28));
      g.moveTo(...P(-40, -90));
      g.lineTo(...P(0, -24));
      g.stroke();
      grain(
        g,
        K,
        500,
        "rgba(255,255,255,0.18)",
        1,
        cx - 170 * s,
        cy - 170 * s,
        340 * s,
        220 * s,
      );
      // the agent's next move: a dashed valley fold and its instruction
      g.setLineDash([6, 4]);
      g.strokeStyle = "#1f2a3a";
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(...P(-150, -100));
      g.lineTo(...P(-120, -70));
      g.stroke();
      g.setLineDash([]);
      const bx = w - 230;
      K.box(bx, 22, 208, 70, 10, "#fdfdfc", "rgba(31,42,58,0.15)");
      K.text(
        "FOLDWISE · step 8 of 12",
        bx + 14,
        42,
        `700 9px ${MONO}`,
        "#e05a47",
      );
      K.text(
        "Inside-reverse fold",
        bx + 14,
        63,
        `500 16px ${SERIF}`,
        "#1f2a3a",
      );
      K.text(
        "the head, on the dashed line",
        bx + 14,
        80,
        `500 11px ${INTER}`,
        "#5b6573",
      );
      // progress dots
      for (let i = 0; i < 12; i++)
        K.circle(
          w - 200 + i * 15,
          h - 22,
          3.5,
          i < 8 ? "#e05a47" : null,
          "#9aa3b0",
          1,
        );
      K.text(
        "the crane",
        w - 214,
        h - 18,
        `italic 600 12px ${FLEX}`,
        "#5b6573",
        "right",
      );
    },
  },
];
