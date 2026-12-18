// The wall's "craft" cards: agents whose scenes are made of materials, in the
// looks of crafts (clay, thread, tile, veneer, felt, enamel, sand, quilting),
// each a frame from its own scene.
import { INTER, MONO, SERIF } from "../cardkit.js";

const TAU = Math.PI * 2;
const CAVEAT = "Caveat, cursive";
const CORM = '"Cormorant Garamond", Georgia, serif';
const DMSERIF = '"DM Serif Display", Georgia, serif';

// ── Local helpers ──

// two colour stops, for a gradient from a to b
const two = (a, b) => [
  [0, a],
  [1, b],
];

// a text style: a writer of labels in one font and colour
const ink = (K, font, color, align) => (s, x, y) =>
  K.text(s, x, y, font, color, align);

// a straight stroke, round-capped
function seg(g, x0, y0, x1, y1, color, lw) {
  g.lineCap = "round";
  g.strokeStyle = color;
  g.lineWidth = lw;
  g.beginPath();
  g.moveTo(x0, y0);
  g.lineTo(x1, y1);
  g.stroke();
}

// a drop shadow for what is drawn next
function shade(g, color, blur, dy = 0, dx = 0) {
  g.shadowColor = color;
  g.shadowBlur = blur;
  g.shadowOffsetX = dx;
  g.shadowOffsetY = dy;
}

// grain: n tiny marks over a rectangle, in one colour
function grain(g, K, n, color, s = 1.2, [x, y, w, h] = [0, 0, K.w, K.h]) {
  g.fillStyle = color;
  for (let i = 0; i < n; i++) g.fillRect(x + K.R() * w, y + K.R() * h, s, s);
}

// a soft, wobbly closed shape around (cx, cy)
function blob(g, R, cx, cy, rx, ry, wob = 0.2, n = 9) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU;
    const k = 1 + (R() - 0.5) * wob;
    pts.push([cx + Math.cos(a) * rx * k, cy + Math.sin(a) * ry * k]);
  }
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  g.beginPath();
  g.moveTo(...mid(pts[n - 1], pts[0]));
  for (let i = 0; i < n; i++)
    g.quadraticCurveTo(...pts[i], ...mid(pts[i], pts[(i + 1) % n]));
  g.closePath();
}

// a clay lump: soft shadow, lit from the top left, maybe a fingerprint
function clay(g, K, x, y, rx, ry, [light, mid, dark], print) {
  // a soft shadow under it, without a blur
  const r = Math.max(rx, ry) * 1.4;
  g.save();
  g.translate(x, y + 5);
  g.scale(rx / ry, 1);
  g.fillStyle = K.rad(0, 0, ry * 0.8, ry * 1.12, two("#3c1e284d", "#3c1e2800"));
  g.fillRect(-ry * 1.2, -ry * 1.2, ry * 2.4, ry * 2.4);
  g.restore();
  blob(g, K.R, x, y, rx, ry, 0.12);
  g.fillStyle = K.rad(x - rx * 0.35, y - ry * 0.45, 0, r, [
    [0, light],
    [0.45, mid],
    [1, dark],
  ]);
  g.fill();
  if (print) prints(g, x + (K.R() - 0.5) * rx, y + K.R() * ry * 0.5, rx / 2);
}

// the whorls of a fingertip pressed into clay
function prints(g, x, y, r) {
  g.lineWidth = 0.8;
  for (let i = 1; i < 6; i++) {
    g.strokeStyle = i % 2 ? "rgba(0,0,0,0.09)" : "rgba(255,255,255,0.12)";
    g.beginPath();
    g.ellipse(x, y, (r * i) / 6, (r * i) / 7.5, 0.4, 0.3, 4.6);
    g.stroke();
  }
}

// one cross stitch in a cell: its shadow, the thread, a sheen
function cross(g, x, y, s, color) {
  const p = s * 0.16;
  const q = s - p;
  g.lineCap = "round";
  g.lineWidth = s * 0.26;
  for (const [c, d] of [
    ["rgba(60,40,20,0.25)", 1],
    [color, 0],
  ]) {
    g.strokeStyle = c;
    g.beginPath();
    g.moveTo(x + p, y + p + d);
    g.lineTo(x + q, y + q + d);
    g.moveTo(x + q, y + p + d);
    g.lineTo(x + p, y + q + d);
    g.stroke();
  }
  seg(g, x + q - 1, y + p + 1, x + s / 2, y + s / 2, "#ffffff59", s * 0.07);
}

// veneer: fill the current path with wood, its grain along angle a
function veneer(g, K, cx, cy, a, base, line, span = 200, across = span) {
  g.save();
  g.clip();
  g.fillStyle = base;
  g.fillRect(cx - span, cy - span, span * 2, span * 2);
  g.translate(cx, cy);
  g.rotate(a);
  g.strokeStyle = line;
  g.lineWidth = 0.8;
  const ph = K.R() * 9;
  for (let y = -across; y < across; y += 3.2 + K.R() * 2.4) {
    g.globalAlpha = 0.25 + K.R() * 0.5;
    g.beginPath();
    for (let x = -span; x <= span; x += 50)
      g.lineTo(x, y + Math.sin(x * 0.02 + y * 0.05 + ph) * 3);
    g.stroke();
  }
  g.restore();
}

// felt: a felt cut-out with a drop shadow, fuzz, and running stitches inside
function felt(g, K, x, y, color, thread, r, cut) {
  const box = [-r, -r, r * 2, r * 2];
  g.save();
  g.translate(x, y);
  g.save();
  shade(g, "rgba(0,0,0,0.4)", 5, 3, 2);
  cut(1);
  g.fillStyle = color;
  g.fill();
  g.restore();
  g.save();
  g.clip();
  grain(g, K, 70, "rgba(255,255,255,0.18)", 1.3, box);
  grain(g, K, 70, "rgba(0,0,0,0.14)", 1.3, box);
  g.restore();
  cut(0.84);
  g.setLineDash([4, 3]);
  g.strokeStyle = thread;
  g.lineWidth = 1.4;
  g.stroke();
  g.setLineDash([]);
  g.restore();
}

// a groove raked into sand: shadow below, light above
function groove(g, draw) {
  g.lineWidth = 1.6;
  for (const [d, c] of [
    [1.2, "rgba(120,100,70,0.45)"],
    [-1, "rgba(255,252,240,0.75)"],
  ]) {
    g.save();
    g.translate(0, d);
    g.strokeStyle = c;
    draw();
    g.restore();
  }
}

// a stitched alphabet five rows high, for the sampler
const GLYPH = {
  R: ["110", "101", "110", "101", "101"],
  A: ["010", "101", "111", "101", "101"],
  I: ["111", "010", "010", "010", "111"],
  N: ["1001", "1101", "1011", "1001", "1001"],
  B: ["110", "101", "110", "101", "110"],
  Y: ["101", "101", "010", "010", "010"],
  O: ["111", "101", "101", "101", "111"],
  " ": ["00", "00", "00", "00", "00"],
};

// clay colours: light, mid, dark
const CREAM = ["#fff", "#f3f0ea", "#c9c2b5"];
const YOLK = ["#ffd27a", "#f39b1f", "#c46a10"];

export default [
  // ── Food ──
  {
    id: "craft-clay-ramen",
    cat: "Food",
    /** A cooking agent as a plasticine bowl of ramen, its little clay chef calling the next step */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(K.rad(w * 0.4, h * 0.4, 20, w * 0.8, two("#cfe9df", "#8fc4b4")));
      grain(g, K, 900, "rgba(255,255,255,0.25)", 1.4);
      grain(g, K, 700, "rgba(30,80,70,0.12)", 1.4);
      prints(g, w * 0.9, h * 0.85, 30);
      prints(g, w * 0.08, h * 0.2, 26);
      // the bowl
      const bx = w * 0.38;
      const by = h * 0.55;
      const br = Math.min(h * 0.4, 165);
      const pot = ["#ffb38a", "#e8653f", "#a93a24"];
      clay(g, K, bx, by + 6, br * 1.05, br * 0.86, pot, true);
      const broth = ["#ffe0a6", "#e9a24c", "#b86a28"];
      clay(g, K, bx, by - 2, br * 0.86, br * 0.68, broth);
      // noodles: soft coils with a shadow and a sheen
      g.save();
      g.beginPath();
      g.ellipse(bx, by - 2, br * 0.8, br * 0.62, 0, 0, TAU);
      g.clip();
      for (let i = 0; i < 9; i++) {
        const y0 = by - br * 0.45 + i * br * 0.12;
        for (const [c, lw, dy] of [
          ["#c79a4f", 9, 2.5],
          ["#fbe7b0", 8, 0],
          ["rgba(255,255,255,0.5)", 2, -2],
        ]) {
          const pts = [];
          for (let x = -br; x <= br; x += 14)
            pts.push([bx + x, y0 + dy + Math.sin(x * 0.07 + i * 1.3) * 7]);
          K.path(pts, c, lw);
        }
      }
      g.restore();
      // toppings: eggs, nori, a fishcake, spring onion
      for (const [ex, ey] of [
        [0.32, -0.22],
        [0.52, 0.06],
      ]) {
        const [x, y] = [bx + br * ex, by + br * ey];
        clay(g, K, x, y, 30, 24, ["#fff", "#f6efe2", "#cfc3ae"], true);
        clay(g, K, x + 2, y + 1, 15, 13, YOLK);
      }
      g.save();
      g.translate(bx - br * 0.55, by - br * 0.25);
      g.rotate(-0.25);
      K.box(-20, -34, 40, 64, 6, "#1f3a2c");
      K.box(-18, -32, 12, 60, 5, "rgba(255,255,255,0.08)");
      g.restore();
      const fx = bx - br * 0.2;
      const fy = by + br * 0.28;
      clay(g, K, fx, fy, 22, 18, ["#fff", "#f7eef0", "#cdb6bb"]);
      g.strokeStyle = "#ee5d8f";
      g.lineWidth = 3;
      g.beginPath();
      for (let t = 0; t < 14; t += 0.3)
        g.lineTo(fx + Math.cos(t) * t * 1.2, fy + Math.sin(t) * t);
      g.stroke();
      for (let i = 0; i < 9; i++) {
        const x = bx - br * 0.1 + (R() - 0.5) * br * 0.6;
        const y = by - br * 0.05 + (R() - 0.5) * br * 0.4;
        K.circle(x, y + 1, 6, null, "#2f7a2c", 4);
        K.circle(x, y, 6, null, "#7bd05a", 3.5);
      }
      // chopsticks
      for (const d of [0, 14]) {
        const [x0, y0] = [bx + br * 0.3 + d, by - br * 0.95];
        const [x1, y1] = [bx + br * 1.25 + d, by - br * 0.2];
        g.save();
        shade(g, "rgba(60,30,40,0.3)", 6, 4);
        seg(g, x0, y0, x1, y1, "#8a4d2a", 11);
        g.restore();
        seg(g, x0 - 1, y0 - 2, x1 - 1, y1 - 2, "#c98756", 5);
      }
      // the clay chef
      const cx = w * 0.84;
      const cy = h * 0.66;
      clay(g, K, cx, cy + 34, 34, 40, ["#ff9aa0", "#e2414b", "#9e1e2a"], true);
      clay(g, K, cx, cy - 18, 28, 26, ["#ffe6cf", "#f5bd92", "#c98a62"]);
      clay(g, K, cx - 12, cy - 50, 14, 12, CREAM);
      clay(g, K, cx + 10, cy - 54, 16, 14, CREAM);
      for (const s of [-1, 1]) {
        K.circle(cx + s * 9, cy - 20, 3.4, "#2a1a1a");
        K.circle(cx + s * 9 + 1, cy - 21, 1, "#fff");
        K.circle(cx + s * 17, cy - 10, 5, "rgba(240,90,90,0.4)");
      }
      g.strokeStyle = "#5a2a22";
      g.lineWidth = 2;
      g.beginPath();
      g.arc(cx, cy - 12, 6, 0.3, Math.PI - 0.3);
      g.stroke();
      // its speech: a rolled clay slab with pressed lettering
      const sx = w * 0.6;
      const sy = h * 0.1;
      const slab = K.lin(0, sy, 0, sy + 62, two("#fff9ef", "#eadcc4"));
      g.save();
      shade(g, "rgba(60,30,40,0.3)", 8, 4);
      K.box(sx, sy, 228, 62, 22, slab);
      g.restore();
      const tail = [
        [sx + 150, sy + 60],
        [cx - 6, cy - 54],
        [sx + 180, sy + 58],
      ];
      K.path(tail, null, 0, true, "#eadcc4");
      K.text("STEP 3 OF 5", sx + 20, sy + 22, `700 9.5px ${INTER}`, "#c0563a");
      ink(K, `600 21px ${SERIF}`, "#6b3b2a")(
        "Egg in, yolk up!",
        sx + 18,
        sy + 46,
      );
      // the agent's name, pressed into the slab
      K.text("Squish", 25, 41, `700 26px ${SERIF}`, "rgba(255,255,255,0.6)");
      K.text("Squish", 24, 40, `700 26px ${SERIF}`, "#3e7a6a");
      K.text("shoyu ramen · 2 bowls", 25, 58, `500 11px ${INTER}`, "#3e7a6a");
    },
  },

  // ── News and current events ──
  {
    id: "craft-stitch-forecast",
    cat: "News and current events",
    /** A morning-news agent that cross-stitches the day's top story onto linen in a hoop */
    draw(g, K) {
      const { w, h } = K;
      K.fill("#d9cdb4");
      // linen weave
      g.fillStyle = "rgba(255,255,255,0.18)";
      for (let x = 0; x < w; x += 3) g.fillRect(x, 0, 1, h);
      g.fillStyle = "rgba(110,90,60,0.12)";
      for (let y = 0; y < h; y += 3) g.fillRect(0, y, w, 1);
      grain(g, K, 600, "rgba(120,95,60,0.25)", 1.6);
      const r = Math.min(h * 0.45, 190);
      const cx = w * 0.36;
      const cy = h * 0.5;
      // the hoop, and its fabric, taut and lighter
      g.save();
      shade(g, "rgba(60,40,20,0.45)", 18, 6);
      K.circle(cx, cy, r + 9, "#b98a52");
      g.restore();
      K.circle(cx, cy, r + 9, null, "#8e6436", 2);
      K.circle(cx, cy, r + 2, "#f1e9d8");
      g.save();
      g.beginPath();
      g.arc(cx, cy, r, 0, TAU);
      g.clip();
      g.fillStyle = "rgba(160,140,100,0.14)";
      for (let x = cx - r; x < cx + r; x += 4) g.fillRect(x, cy - r, 1, r * 2);
      for (let y = cy - r; y < cy + r; y += 4) g.fillRect(cx - r, y, r * 2, 1);
      const lit = two("rgba(255,255,255,0.35)", "rgba(120,90,50,0.15)");
      g.fillStyle = K.rad(cx - r * 0.3, cy - r * 0.4, 10, r * 1.2, lit);
      g.fillRect(cx - r, cy - r, r * 2, r * 2);
      // the motif: sun behind a raining cloud
      const pic = [
        "....y..y........",
        ".....yyyy.......",
        "...yyoyyy.ww....",
        "....yooywwwwww..",
        "..y.yoywwwwwwww.",
        "....wwwwwwwwwwww",
        ".....ggggggggggg",
        "......b..b..b...",
        ".....b..b..b..b.",
      ];
      const col = {
        y: "#f2b632",
        o: "#e0761f",
        w: "#fdfdfb",
        g: "#9aa3ad",
        b: "#2f6db5",
      };
      const s1 = r * 0.075;
      const px = cx - 8 * s1;
      const py = cy - r * 0.72;
      pic.forEach((row, j) => {
        for (let i = 0; i < row.length; i++)
          if (col[row[i]]) cross(g, px + i * s1, py + j * s1, s1, col[row[i]]);
      });
      // the headline, stitched in red
      const s2 = r * 0.047;
      const word = (str, y) => {
        const gls = [...str].map((ch) => GLYPH[ch]);
        let x0 =
          cx - (gls.reduce((n, gl) => n + gl[0].length + 1, -1) * s2) / 2;
        for (const gl of gls) {
          gl.forEach((row, j) => {
            for (let i = 0; i < row.length; i++)
              if (row[i] === "1")
                cross(g, x0 + i * s2, y + j * s2, s2, "#c4302b");
          });
          x0 += (gl[0].length + 1) * s2;
        }
      };
      word("RAIN", py + 10 * s1 + 4);
      word("BY NOON", py + 10 * s1 + 4 + 6.4 * s2);
      // a backstitched border
      g.setLineDash([s2 * 0.9, s2 * 0.5]);
      K.circle(cx, cy, r * 0.9, null, "#2f6db5", 2);
      g.setLineDash([]);
      g.restore();
      // the hoop's brass screw
      K.box(cx - 9, cy - r - 22, 18, 16, 3, "#c9a24a", "#8a6a22", 1.5);
      K.circle(cx, cy - r - 14, 3, "#8a6a22");
      // the needle and its thread, from the last stitch
      const nx = cx + r * 0.62 + 96;
      const ny = cy + r * 0.62 - 20;
      g.strokeStyle = "#c4302b";
      g.lineWidth = 1.6;
      g.beginPath();
      g.moveTo(cx + 40, cy + r * 0.48);
      g.bezierCurveTo(cx + r * 0.9, cy + r * 0.2, nx - 26, ny + 80, nx, ny);
      g.stroke();
      seg(g, nx, ny, nx + 54, ny - 76, "#d8dde2", 2.6);
      seg(g, nx + 1, ny - 1, nx + 54, ny - 76, "rgba(255,255,255,0.9)", 0.8);
      // the agent's tag: what made today's headline
      g.save();
      g.translate(w - 196, h * 0.14);
      g.rotate(0.03);
      g.save();
      shade(g, "rgba(60,40,20,0.3)", 10, 4);
      K.box(0, 0, 172, 158, 4, "#fffaf0");
      g.restore();
      K.circle(86, 14, 5, "#d9cdb4", "#a08a64", 1);
      K.text("Morning Sampler", 14, 42, `italic 600 18px ${CORM}`, "#3a2c1c");
      K.text("TUE · EDITION 112", 14, 58, `600 9px ${INTER}`, "#a0482a");
      const items = [
        ["#c4302b", "Rain by noon"],
        ["#2f6db5", "Ferry runs late"],
        ["#f2b632", "Bakery reopens"],
      ];
      items.forEach(([c, t], i) => {
        const y = 82 + i * 22;
        for (let k = 0; k < 3; k++) cross(g, 14 + k * 7, y - 9, 7, c);
        K.text(t, 42, y - 1, `500 12px ${INTER}`, i ? "#7a6a52" : "#3a2c1c");
      });
      ink(K, `500 9.5px ${MONO}`, "#a08a64")(
        "stitching story 1 · 64%",
        14,
        144,
      );
      g.restore();
    },
  },

  // ── Architecture ──
  {
    id: "craft-azulejo-facade",
    cat: "Architecture",
    /** A restoration agent matching cracked blue-and-white glazed tiles on an old house front */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill("#e4ddcf");
      const s = Math.round(h / 7.2);
      const blue = "#1f4fa0";
      const lost = ["4,1", "5,1", "5,2"];
      const tile = (i, j, alpha = 1) => {
        const x = i * s;
        const y = j * s;
        g.save();
        g.globalAlpha = alpha;
        g.fillStyle = K.lin(x, y, x + s, y + s, two("#fbfaf4", "#e8e6dc"));
        g.fillRect(x + 1.5, y + 1.5, s - 3, s - 3);
        // a quarter motif, turned so four tiles make one rose
        g.translate(x + s / 2, y + s / 2);
        g.rotate((Math.PI / 2) * [0, 3, 1, 2][(i % 2) * 2 + (j % 2)]);
        g.translate(-s / 2, -s / 2);
        g.scale(s, s);
        g.strokeStyle = blue;
        g.fillStyle = blue;
        for (const [rr, lw] of [
          [0.78, 0.06],
          [0.62, 0.03],
        ]) {
          g.lineWidth = lw;
          g.beginPath();
          g.arc(1, 1, rr, Math.PI, Math.PI * 1.5);
          g.stroke();
        }
        // petals along the diagonal, and a leaf in the far corner
        g.beginPath();
        g.ellipse(0.72, 0.72, 0.24, 0.1, Math.PI / 4, 0, TAU);
        g.ellipse(0.88, 0.5, 0.16, 0.06, -0.2, 0, TAU);
        g.ellipse(0.5, 0.88, 0.06, 0.16, 0.2, 0, TAU);
        g.fill();
        g.beginPath();
        g.moveTo(0, 0);
        g.quadraticCurveTo(0.3, 0, 0.26, 0.26);
        g.quadraticCurveTo(0, 0.3, 0, 0);
        g.fill();
        K.circle(1, 1, 0.12, "#f2b632", blue, 0.03);
        g.restore();
        // glaze sheen
        g.fillStyle = "rgba(255,255,255,0.35)";
        g.beginPath();
        g.ellipse(x + s * 0.3, y + s * 0.25, s * 0.22, s * 0.06, -0.6, 0, TAU);
        g.fill();
      };
      for (let j = 0; j * s < h; j++)
        for (let i = 0; i * s < w; i++)
          if (!lost.includes(`${i},${j}`) && `${i},${j}` !== "4,2") tile(i, j);
      grain(g, K, 500, "rgba(60,50,30,0.25)");
      // bare plaster where tiles fell, with trowel scratches
      for (const k of lost) {
        const [i, j] = k.split(",").map(Number);
        g.fillStyle = "#b9ad97";
        g.fillRect(i * s + 1, j * s + 1, s - 2, s - 2);
        g.strokeStyle = "rgba(90,75,55,0.4)";
        g.lineWidth = 1;
        for (let n = 0; n < 6; n++) {
          g.beginPath();
          g.arc((i + 0.5) * s, (j + 1.4) * s, s * (0.6 + n * 0.09), 4.2, 5.2);
          g.stroke();
        }
      }
      // cracks
      for (const [i, j] of [
        [3, 2],
        [6, 3],
        [1, 1],
      ]) {
        const pts = [];
        for (let n = 0; n < 6; n++)
          pts.push([(i + n * 0.18 + 0.1) * s, (j + 0.2 + R() * 0.6) * s]);
        K.path(pts, "rgba(50,40,30,0.6)", 1.2);
      }
      // the agent's replacement tile, being painted
      tile(4, 2, 0.55);
      g.setLineDash([5, 4]);
      K.box(4 * s + 3, 2 * s + 3, s - 6, s - 6, 2, null, "#e0761f", 2);
      g.setLineDash([]);
      // the door: an arch of green-painted boards in a stone surround
      const dx = w * 0.7;
      const dw = s * 2.4;
      const dy = s * 1.4;
      const arch = (o) => {
        g.beginPath();
        g.moveTo(dx - o, h);
        g.arc(dx + dw / 2, dy + dw / 2, dw / 2 + o, Math.PI, 0);
        g.lineTo(dx + dw + o, h);
      };
      g.save();
      shade(g, "rgba(0,0,0,0.4)", 12);
      arch(12);
      g.fillStyle = "#cfc2a8";
      g.fill();
      g.restore();
      arch(0);
      g.save();
      g.clip();
      for (let x = dx; x < dx + dw; x += dw / 6) {
        g.fillStyle = K.lin(x, 0, x + dw / 6, 0, [
          [0, "#2d7560"],
          [0.8, "#1c5242"],
          [1, "#123a2e"],
        ]);
        g.fillRect(x, dy, dw / 6, h);
      }
      grain(g, K, 200, "rgba(255,255,255,0.12)", 1.5, [dx, dy, dw, h - dy]);
      g.restore();
      K.circle(dx + dw * 0.8, h * 0.72, 5, "#d4a84a", "#7a5a1a", 1.5);
      // the house number, on its own tile
      const nx = dx + dw / 2;
      const ny = dy - s * 0.95;
      K.box(nx - 26, ny, 52, 36, 3, "#fbfaf4", blue, 2.5);
      K.text("27", nx, ny + 28, `400 26px ${DMSERIF}`, blue, "center");
      // the agent's panel
      g.save();
      g.translate(18, h - 118);
      shade(g, "rgba(20,30,60,0.35)", 16);
      K.box(0, 0, 232, 100, 10, "rgba(252,251,246,0.96)");
      shade(g, "transparent", 0);
      K.box(0, 0, 6, 100, [3, 0, 0, 3], blue);
      K.text("Tilewise", 18, 24, `italic 600 17px ${SERIF}`, blue);
      K.text("ROW 2 · TILE 5", 214, 23, `700 9px ${INTER}`, "#e0761f", "right");
      const say = ink(K, `500 11.5px ${INTER}`, "#2a3550");
      say("3 tiles lost, 1840s rose pattern", 18, 46);
      say("Matched: cobalt on tin glaze", 18, 64);
      K.box(18, 76, 196, 7, 4, "#dfe4ef");
      K.box(18, 76, 128, 7, 4, blue);
      K.text("painting", 214, 94, `500 9px ${MONO}`, "#7d869c", "right");
      g.restore();
    },
  },

  // ── Design ──
  {
    id: "craft-marquetry-star",
    cat: "Design",
    /** A pattern agent laying a sixteen-point star in wood veneers, one piece still to cut */
    draw(g, K) {
      const { w, h } = K;
      // walnut ground
      K.rr(0, 0, w, h, 0);
      veneer(g, K, w / 2, h / 2, 0.02, "#5b3620", "#2e1a0e", 380);
      const vig = two("rgba(255,200,140,0.12)", "rgba(0,0,0,0.45)");
      K.fill(K.rad(w * 0.38, h * 0.5, 40, w * 0.7, vig));
      const cx = w * 0.37;
      const cy = h * 0.52;
      const Rr = Math.min(h * 0.44, 180);
      const ring = (a, b, a0 = 0, a1 = TAU) => {
        g.beginPath();
        g.arc(cx, cy, Rr * a, a0, a1);
        g.arc(cx, cy, Rr * b, a1, a0, true);
      };
      // a banded ring of light and dark stringing
      ring(1, 0.88);
      g.fillStyle = "#e9c98f";
      g.fill();
      g.fillStyle = "#24140a";
      for (let i = 0; i < 48; i += 2) {
        ring(0.985, 0.895, (i / 48) * TAU, ((i + 1) / 48) * TAU);
        g.fill();
      }
      K.circle(cx, cy, Rr, null, "#1a0e06", 1.5);
      K.circle(cx, cy, Rr * 0.88, null, "#1a0e06", 1.5);
      // the field inside: cherry
      g.beginPath();
      g.arc(cx, cy, Rr * 0.88, 0, TAU);
      veneer(g, K, cx, cy, -0.6, "#a4532e", "#6a2a14", Rr);
      // the star: kites of maple, oak and rosewood, grain along each
      const n = 16;
      const da = Math.PI / n;
      const side = Rr * 0.22;
      const at = (a, r) => [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU - Math.PI / 2;
        const long = i % 2 === 0;
        const tip = at(a, Rr * (long ? 0.84 : 0.6));
        const kite = (half) => {
          g.beginPath();
          g.moveTo(cx, cy);
          if (!half) g.lineTo(...at(a - da, side));
          g.lineTo(...tip);
          g.lineTo(...at(a + da, side));
          g.closePath();
        };
        kite();
        if (i === 9) {
          // the empty slot for the next piece
          g.fillStyle = "#d8c7a4";
          g.fill();
          g.setLineDash([4, 3]);
          g.strokeStyle = "#e0761f";
          g.lineWidth = 1.6;
          g.stroke();
          g.setLineDash([]);
          continue;
        }
        const dark = long && i % 4 !== 0;
        const base = dark ? "#3a1f14" : long ? "#f0d7a2" : "#d9a866";
        const grainc = dark ? "#12080a" : "#b98d4e";
        veneer(g, K, cx, cy, a, base, grainc, Rr, side + 2);
        // half of each kite shaded, so it reads as a bevelled point
        kite(true);
        g.fillStyle = "rgba(40,15,5,0.28)";
        g.fill();
        kite();
        g.strokeStyle = "#1a0e06";
        g.lineWidth = 1;
        g.stroke();
      }
      K.circle(cx, cy, Rr * 0.07, "#24140a", "#e9c98f", 2);
      // lacquer sheen
      K.fill(
        K.lin(0, 0, w, h, [
          [0.2, "rgba(255,255,255,0)"],
          [0.35, "rgba(255,240,210,0.13)"],
          [0.5, "rgba(255,255,255,0)"],
        ]),
      );
      // the agent's panel, on a pale holly card
      g.save();
      g.translate(w - 206, 22);
      g.save();
      shade(g, "rgba(0,0,0,0.5)", 18, 6);
      K.box(0, 0, 186, Math.min(h - 44, 262), 6, "#f3ead8");
      g.restore();
      K.text("Inlay", 16, 32, `400 26px ${DMSERIF}`, "#3a1f14");
      K.text("STAR · 16 POINTS", 16, 50, `700 9px ${INTER}`, "#a4532e");
      const woods = [
        ["#f0d7a2", "#b98d4e", "Maple"],
        ["#d9a866", "#a06c32", "Oak"],
        ["#a4532e", "#6a2a14", "Cherry"],
        ["#3a1f14", "#12080a", "Rosewood"],
      ];
      woods.forEach(([b, l, name], i) => {
        const y = 66 + i * 30;
        K.rr(16, y, 36, 22, 3);
        veneer(g, K, 34, y + 11, 0.1, b, l, 30);
        K.box(16, y, 36, 22, 3, null, "rgba(0,0,0,0.3)");
        K.text(name, 62, y + 15, `500 12px ${INTER}`, "#3a2a1a");
      });
      if (h > 300) {
        K.box(12, 192, 162, 46, 6, "#fff8ea", "#e0761f", 1.2);
        K.text(
          "Next: piece 10 of 16",
          22,
          211,
          `600 11.5px ${INTER}`,
          "#3a1f14",
        );
        ink(K, `italic 13px ${CORM}`, "#7a4a2a")(
          "cut maple, grain out",
          22,
          227,
        );
      }
      g.restore();
    },
  },

  // ── Education ──
  {
    id: "craft-felt-lifecycle",
    cat: "Education",
    /** A felt-board teacher arranging a butterfly's life cycle in stitched felt shapes */
    draw(g, K) {
      const { w, h } = K;
      K.fill("#1f5c63");
      grain(g, K, 1800, "rgba(255,255,255,0.1)", 1.5);
      grain(g, K, 1400, "rgba(0,0,0,0.16)", 1.5);
      const vig = two("rgba(255,255,255,0.08)", "rgba(0,0,0,0.35)");
      K.fill(K.rad(w * 0.4, h * 0.45, 40, w * 0.75, vig));
      const cx = w * 0.36;
      const cy = h * 0.54;
      const rr = Math.min(h * 0.3, 125);
      const gold = ["#f2d46a", "#9a7a1a"];
      const oval =
        (rx, ry, rot = 0) =>
        (k) => {
          g.beginPath();
          g.ellipse(0, 0, rx * k, ry * k, rot, 0, TAU);
        };
      // felt arrows round the cycle
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * TAU - Math.PI / 2 + 0.42;
        const e = a + 0.75;
        felt(g, K, cx, cy, ...gold, rr + 20, (k) => {
          g.beginPath();
          g.arc(0, 0, rr + 6 * (1 - k), a, e);
          g.arc(0, 0, rr - 10 + 6 * (1 - k), e, a, true);
          g.closePath();
        });
        const [ux, uy] = [Math.cos(e), Math.sin(e)];
        const ax = cx + ux * (rr - 2);
        const ay = cy + uy * (rr - 2);
        felt(g, K, ax, ay, ...gold, 20, (k) => {
          const d = 12 * k;
          g.beginPath();
          g.moveTo(-uy * d * 1.3, ux * d * 1.3);
          g.lineTo(ux * d * 1.2, uy * d * 1.2);
          g.lineTo(-ux * d * 1.2, -uy * d * 1.2);
          g.closePath();
        });
      }
      const at = (i) => [
        cx + Math.cos((i / 4) * TAU - Math.PI / 2) * rr,
        cy + Math.sin((i / 4) * TAU - Math.PI / 2) * rr,
      ];
      // 1: a leaf with eggs
      let [x, y] = at(0);
      felt(g, K, x, y, "#6dbb4c", "#2f6a22", 45, (k) => {
        g.beginPath();
        g.moveTo(-42 * k, 0);
        g.quadraticCurveTo(0, -30 * k, 42 * k, 0);
        g.quadraticCurveTo(0, 30 * k, -42 * k, 0);
      });
      for (let i = 0; i < 4; i++)
        K.circle(
          x - 12 + i * 8,
          y - 3 + (i % 2) * 6,
          3.5,
          "#fff6d8",
          "#c9b37a",
        );
      // 2: a caterpillar of felt circles
      [x, y] = at(1);
      for (let i = 0; i < 6; i++) {
        const r = i === 5 ? 15 : 12;
        const c = i % 2 ? "#a6d64a" : "#4d9a3a";
        const sy = y + Math.sin(i * 1.4) * 6;
        felt(g, K, x - 34 + i * 14, sy, c, "#f2f2d0", r + 4, oval(r, r));
      }
      K.circle(x + 40, y - 2, 2.6, "#111");
      // 3: the chrysalis, today's step, glowing a little
      [x, y] = at(2);
      const glow = two("rgba(255,240,170,0.35)", "rgba(255,240,170,0)");
      g.fillStyle = K.rad(x, y, 0, 70, glow);
      g.fillRect(x - 70, y - 70, 140, 140);
      felt(g, K, x, y, "#8fb36a", "#3d5a22", 40, (k) => {
        g.beginPath();
        g.moveTo(0, -36 * k);
        g.bezierCurveTo(26 * k, -20 * k, 20 * k, 26 * k, 0, 36 * k);
        g.bezierCurveTo(-20 * k, 26 * k, -26 * k, -20 * k, 0, -36 * k);
      });
      seg(g, x, y - 36, x, y - 52, "#3d2a1a", 2);
      // 4: the butterfly
      [x, y] = at(3);
      for (const sd of [-1, 1]) {
        const wing = oval(22, 18, sd * 0.5);
        felt(g, K, x + sd * 20, y - 10, "#f08a24", "#7a3a0a", 26, wing);
        const low = oval(14, 12, -sd * 0.4);
        felt(g, K, x + sd * 16, y + 16, "#e8622a", "#7a3a0a", 18, low);
        K.circle(x + sd * 24, y - 14, 5, "#2a1a10");
        K.circle(x + sd * 16, y + 17, 3.5, "#fff2d0");
      }
      felt(g, K, x, y, "#3a2a20", "#c9a070", 28, oval(5, 26));
      // little white felt labels
      const tag = (str, tx, ty) => {
        const font = `700 17px ${CAVEAT}`;
        g.font = font;
        const tw = g.measureText(str).width + 18;
        felt(g, K, tx, ty, "#f6f1e4", "#c44a3a", tw / 2 + 4, (k) =>
          K.rr((-tw / 2) * k, -12 * k, tw * k, 24 * k, 4),
        );
        K.text(str, tx, ty + 6, font, "#2a3a3a", "center");
      };
      tag("egg", at(0)[0] + 66, at(0)[1] - 4);
      tag("caterpillar", at(1)[0], at(1)[1] + 38);
      tag("chrysalis", at(2)[0] - 78, at(2)[1] + 10);
      tag("butterfly", at(3)[0], at(3)[1] + 50);
      // the agent's question card, in felt too
      g.save();
      g.translate(w - 110, h * 0.2 + 72);
      felt(g, K, 0, 0, "#fbf6ea", "#2a8a8a", 95, (k) =>
        K.rr(-90 * k, -72 * k, 180 * k, 144 * k, 10),
      );
      K.text(
        "FUZZBOARD · STEP 3 OF 4",
        -74,
        -46,
        `700 8.5px ${INTER}`,
        "#c44a3a",
      );
      const ask = ink(K, `700 22px ${CAVEAT}`, "#24393a");
      ask("What comes", -74, -20);
      ask("out of it?", -74, 2);
      for (const [str, by, c] of [
        ["a moth", 28, "#5a8a9a"],
        ["a butterfly", 58, "#e8622a"],
      ]) {
        felt(g, K, 0, by, c, "rgba(255,255,255,0.8)", 76, (k) =>
          K.rr(-72 * k, -12 * k, 144 * k, 24 * k, 12),
        );
        K.text(str, 0, by + 4.5, `600 12px ${INTER}`, "#fff", "center");
      }
      g.restore();
    },
  },

  // ── Culture and society ──
  {
    id: "craft-cloisonne-plate",
    cat: "Culture and society",
    /** A museum guide explaining the symbols on a brass-wired enamel plate */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(K.rad(w * 0.38, h * 0.5, 30, w * 0.75, two("#3a2440", "#120a16")));
      grain(g, K, 800, "rgba(255,255,255,0.04)", 1.5);
      const cx = w * 0.37;
      const cy = h * 0.52;
      const Rr = Math.min(h * 0.44, 180);
      const gold = K.lin(cx - Rr, cy - Rr, cx + Rr, cy + Rr, [
        [0, "#fff1b0"],
        [0.35, "#d4a23a"],
        [0.6, "#8a5a14"],
        [1, "#e8c060"],
      ]);
      // brass wire along the current path
      const wire = (lw = 1.6) => {
        g.strokeStyle = "#5a3a0a";
        g.lineWidth = lw + 1.2;
        g.stroke();
        g.strokeStyle = gold;
        g.lineWidth = lw;
        g.stroke();
      };
      const disc = (r, fill, lw) => {
        K.circle(cx, cy, r, fill);
        g.beginPath();
        g.arc(cx, cy, r, 0, TAU);
        if (lw) wire(lw);
      };
      const field = (r) => [cx - r, cy - r, r * 2, r * 2];
      g.save();
      shade(g, "rgba(0,0,0,0.7)", 20, 10);
      K.circle(cx, cy, Rr, gold);
      g.restore();
      // red outer band with cloud-collar scallops
      disc(Rr * 0.93, "#a3202c", 2.6);
      grain(g, K, 300, "rgba(255,180,160,0.25)", 1.2, field(Rr * 0.9));
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * TAU;
        const [x, y] = [
          cx + Math.cos(a) * Rr * 0.8,
          cy + Math.sin(a) * Rr * 0.8,
        ];
        g.beginPath();
        g.arc(x, y, Rr * 0.1, a + 0.6, a - 0.6 + TAU);
        wire();
      }
      // turquoise field
      disc(
        Rr * 0.72,
        K.rad(cx, cy, 0, Rr * 0.72, two("#3fc9c0", "#11807f")),
        2.6,
      );
      grain(g, K, 500, "rgba(255,255,255,0.25)", 1.2, field(Rr * 0.6));
      grain(g, K, 300, "rgba(0,40,50,0.3)", 1.2, field(Rr * 0.6));
      // cloud scrolls: gold spirals filled with white enamel
      const clouds = [];
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * TAU + 0.5;
        const x = cx + Math.cos(a) * Rr * 0.54;
        const y = cy + Math.sin(a) * Rr * 0.54;
        clouds.push([x, y]);
        for (const [ox, oy, sr] of [
          [-9, 4, 10],
          [9, 4, 10],
          [0, -4, 13],
        ]) {
          K.circle(x + ox, y + oy, sr, "#f4f1e8");
          g.beginPath();
          for (let t = 0; t < 10; t += 0.25) {
            const d = (sr * t) / 10;
            g.lineTo(
              x + ox + Math.cos(t + a) * d,
              y + oy + Math.sin(t + a) * d,
            );
          }
          wire(1.4);
        }
      }
      // the lotus: two rings of petals, shaded pink to white
      for (const [len, wd, off, tip, root] of [
        [0.42, 0.13, 0, "#ffffff", "#e0507a"],
        [0.28, 0.1, Math.PI / 8, "#ffe6ee", "#f07aa0"],
      ]) {
        const L = Rr * len;
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * TAU + off;
          const [ux, uy] = [Math.cos(a), Math.sin(a)];
          g.beginPath();
          g.ellipse(
            cx + ux * L * 0.55,
            cy + uy * L * 0.55,
            L / 2,
            Rr * wd,
            a,
            0,
            TAU,
          );
          g.fillStyle = K.lin(cx, cy, cx + ux * L, cy + uy * L, two(root, tip));
          g.fill();
          wire();
        }
      }
      disc(Rr * 0.1, "#f2b632", 1.6);
      for (let i = 0; i < 7; i++) {
        const [dx, dy] = [(R() - 0.5) * Rr * 0.12, (R() - 0.5) * Rr * 0.12];
        K.circle(cx + dx, cy + dy, 1.6, "#8a5a14");
      }
      // polished glaze
      g.save();
      g.beginPath();
      g.arc(cx, cy, Rr * 0.93, 0, TAU);
      g.clip();
      g.fillStyle = K.lin(cx - Rr, cy - Rr, cx, cy, [
        [0, "rgba(255,255,255,0.35)"],
        [0.5, "rgba(255,255,255,0.06)"],
        [1, "rgba(255,255,255,0)"],
      ]);
      g.beginPath();
      g.ellipse(
        cx - Rr * 0.3,
        cy - Rr * 0.45,
        Rr * 0.7,
        Rr * 0.28,
        -0.6,
        0,
        TAU,
      );
      g.fill();
      g.restore();
      // the guide's callout, from one cloud to its label
      const [kx, ky] = clouds[5];
      const lx = w - 214;
      const ly = h * 0.16;
      K.circle(kx, ky - 2, 24, null, "rgba(255,240,200,0.9)", 1.5);
      const lead = [
        [kx + 24, ky - 6],
        [lx - 10, ly + 40],
        [lx, ly + 40],
      ];
      K.path(lead, "rgba(255,240,200,0.7)", 1.2);
      g.save();
      g.translate(lx, ly);
      K.box(0, 0, 196, 124, 4, "#f6efe0");
      K.box(0, 0, 196, 4, [4, 4, 0, 0], "#a3202c");
      K.text("CLOISON · ROOM 4", 14, 24, `700 9px ${INTER}`, "#a3202c");
      K.text("The cloud scroll", 14, 50, `italic 600 21px ${CORM}`, "#2a1a24");
      const say = ink(K, `500 11.5px ${INTER}`, "#5a4a50");
      say("Wire bent by hand, then", 14, 72);
      say("filled with glass and fired.", 14, 88);
      K.text(
        "It wishes a long life.",
        14,
        108,
        `italic 14px ${CORM}`,
        "#8a5a14",
      );
      K.box(0, 140, 196, 32, 16, "#ffffff14", "rgba(255,240,200,0.4)");
      K.text("Ask: why turquoise?", 16, 160, `500 11.5px ${INTER}`, "#f6efe0");
      K.circle(178, 156, 9, "#d4a23a");
      K.text("→", 178, 160, `700 11px ${INTER}`, "#2a1a24", "center");
      g.restore();
    },
  },

  // ── Religion and spirituality ──
  {
    id: "craft-raked-sand",
    cat: "Religion and spirituality",
    /** A quiet-hour guide raking one line of a sand garden per breath, around three stones */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill("#e9e1cd");
      grain(g, K, 1600, "rgba(150,130,95,0.3)");
      grain(g, K, 900, "rgba(255,255,250,0.6)");
      const stones = [
        [w * 0.24, h * 0.36, 34],
        [w * 0.62, h * 0.62, 24],
        [w * 0.72, h * 0.27, 14],
      ];
      const gap = 9;
      const raked = h * 0.8;
      // straight grooves, outside the stones' rings and above the unraked strip
      g.save();
      g.beginPath();
      g.rect(0, 0, w, raked);
      for (const [x, y, r] of stones) {
        g.moveTo(x + r + 58, y);
        g.arc(x, y, r + 58, 0, TAU, true);
      }
      g.clip("evenodd");
      for (let y = 6; y < raked; y += gap)
        groove(g, () => {
          g.beginPath();
          for (let x = 0; x <= w; x += 32)
            g.lineTo(x, y + Math.sin(x * 0.01 + y * 0.03) * 1.2);
          g.stroke();
        });
      g.restore();
      // rings around each stone
      for (const [x, y, r] of stones)
        for (let k = 1; k <= 6; k++)
          groove(g, () => {
            g.beginPath();
            g.ellipse(x, y, r + k * gap, (r + k * gap) * 0.96, 0, 0, TAU);
            g.stroke();
          });
      // the stones, with moss at the foot
      for (const [x, y, r] of stones) {
        g.save();
        shade(g, "rgba(70,55,30,0.45)", 10, 6, 5);
        blob(g, R, x, y, r * 1.05, r * 0.92, 0.35, 8);
        g.fillStyle = K.rad(x - r * 0.4, y - r * 0.4, 1, r * 1.3, [
          [0, "#9a9a92"],
          [0.6, "#5e5f5a"],
          [1, "#33332f"],
        ]);
        g.fill();
        g.restore();
        g.save();
        g.clip();
        grain(g, K, 90, "rgba(255,255,255,0.25)", 1.3, [
          x - r,
          y - r,
          r * 2,
          r * 2,
        ]);
        g.restore();
        g.fillStyle = "rgba(80,120,40,0.75)";
        for (let i = 0; i < r * 3; i++) {
          const a = 0.4 + R() * 2.2;
          const d = r * (0.85 + R() * 0.3);
          g.fillRect(x + Math.cos(a) * d, y + Math.sin(a) * d * 0.9, 2, 2);
        }
      }
      // the rake, mid-stroke along the last line
      const rx = w * 0.58;
      const ry = raked - 32;
      g.save();
      shade(g, "rgba(60,40,20,0.4)", 6, 4);
      seg(g, rx + 4, ry + 6, w + 20, h + 40, "#8a6a40", 7);
      K.box(rx - 4, ry, 16, 70, 2, "#a07a48");
      g.restore();
      for (let i = 0; i < 7; i++)
        K.box(rx - 10, ry + 4 + i * 10, 8, 3, 1, "#7a5a32");
      // a few fallen maple leaves
      for (const [lx, ly, la] of [
        [w * 0.42, h * 0.2, 0.4],
        [w * 0.47, h * 0.26, 2.1],
        [w * 0.86, h * 0.56, 1.2],
      ]) {
        g.save();
        g.translate(lx, ly);
        g.rotate(la);
        shade(g, "rgba(70,55,30,0.35)", 3, 2);
        g.beginPath();
        for (let i = 0; i <= 10; i++) {
          const d = i % 2 ? 4 : 10;
          g.lineTo(Math.cos((i / 10) * TAU) * d, Math.sin((i / 10) * TAU) * d);
        }
        g.fillStyle = "#c8442a";
        g.fill();
        shade(g, "transparent", 0);
        seg(g, 0, 0, 0, 9, "#7a2a1a", 1.2);
        g.restore();
      }
      // the frame of the garden: timber edges
      for (const [x, y, ew, eh] of [
        [0, 0, w, 12],
        [0, h - 12, w, 12],
        [0, 0, 12, h],
        [w - 12, 0, 12, h],
      ]) {
        K.rr(x, y, ew, eh, 0);
        const a = ew > eh ? 0 : Math.PI / 2;
        veneer(
          g,
          K,
          x + ew / 2,
          y + eh / 2,
          a,
          "#6a4a2a",
          "#3a2412",
          ew / 2 + eh,
        );
      }
      // the agent: a quiet line of text and a count
      K.text("Still Sand", 30, 44, `italic 600 24px ${CORM}`, "#4a3a24");
      K.text("evening practice", 31, 61, `500 10px ${INTER}`, "#8a7454");
      K.box(28, h - 66, 214, 36, 18, "#fffcf2d9", "rgba(120,100,70,0.35)");
      K.circle(48, h - 48, 6, "#9aae6a");
      const hush = ink(K, `italic 15px ${CORM}`, "#4a3a24");
      hush("breathe out, draw one line", 62, h - 44);
      const count = ink(K, `600 10px ${INTER}`, "#6a5434", "right");
      count("LINE 31 OF 40", w - 30, h - 30);
    },
  },

  // ── Relationships ──
  {
    id: "craft-family-quilt",
    cat: "Relationships",
    /** A family keepsake agent piecing a quilt from loved ones' clothes, one patch on its way in */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill("#c7b79e");
      grain(g, K, 600, "rgba(90,70,40,0.2)", 1.5);
      const s = Math.min((h - 70) / 3, 110);
      const qx = w * 0.43 - 2.5 * s;
      const qy = h * 0.52 - 1.5 * s + 6;
      // the fabrics: a pattern, its ground, its print
      const pats = [
        ["dots", "#2f5d8a", "#f6e9c8"],
        ["stripe", "#e9b44a", "#c4482c"],
        ["flower", "#f2d7c9", "#c4486a"],
        ["plaid", "#3f6e4a", "#d9c070"],
        ["star", "#f6e9c8", "#2f5d8a"],
        ["cord", "#9a4a2a", "#7a3218"],
        ["heart", "#6aa0a8", "#e8604c"],
        ["twill", "#7a92b8", "#5a72a0"],
      ];
      // diagonal lines across the patch
      const diag = (x, y, step, lw) => {
        g.lineWidth = lw;
        for (let i = -s; i < s; i += step)
          seg(g, x + i, y, x + i + s, y + s, g.strokeStyle, lw);
      };
      const patch = (x, y, k) => {
        const [type, a, b] = pats[k % pats.length];
        g.save();
        K.rr(x, y, s, s, 2);
        g.clip();
        g.fillStyle = a;
        g.fillRect(x, y, s, s);
        g.fillStyle = b;
        g.strokeStyle = b;
        if (type === "dots") {
          g.beginPath();
          for (let i = 0; i < 49; i++) {
            const j = Math.floor(i / 7);
            const dx = x + (i % 7) * 16 + (j % 2) * 8 + 4;
            g.moveTo(dx + 2.6, y + j * 16 + 4);
            g.arc(dx, y + j * 16 + 4, 2.6, 0, TAU);
          }
          g.fill();
        } else if (type === "stripe") diag(x, y, 18, 7);
        else if (type === "flower") {
          for (let i = 0; i < 9; i++) {
            const fx = x + R() * s;
            const fy = y + R() * s;
            for (let p = 0; p < 5; p++)
              K.circle(
                fx + Math.cos(p * 1.26) * 4,
                fy + Math.sin(p * 1.26) * 4,
                3,
                b,
              );
            K.circle(fx, fy, 2, "#f2c84a");
          }
        } else if (type === "plaid") {
          g.globalAlpha = 0.45;
          for (let i = 0; i < s; i += 26) {
            g.fillRect(x + i, y, 9, s);
            g.fillRect(x, y + i, s, 9);
          }
          g.globalAlpha = 0.6;
          g.fillStyle = "#1a2a1a";
          for (let i = 13; i < s; i += 26) {
            g.fillRect(x + i, y, 2, s);
            g.fillRect(x, y + i, s, 2);
          }
        } else if (type === "star" || type === "heart") {
          // pieced and appliquéd shapes, drawn on a unit patch
          g.translate(x + s / 2, y + s / 2);
          g.scale(s, s);
          if (type === "star") {
            for (let q = 0; q < 4; q++) {
              g.rotate(Math.PI / 2);
              K.path(
                [
                  [0, 0],
                  [-0.5, -0.5],
                  [0, -0.5],
                ],
                null,
                0,
                true,
                q % 2 ? b : "#e8604c",
              );
            }
          } else {
            g.beginPath();
            g.moveTo(0, 0.28);
            g.bezierCurveTo(-0.42, 0, -0.2, -0.34, 0, -0.12);
            g.bezierCurveTo(0.2, -0.34, 0.42, 0, 0, 0.28);
            g.fill();
            g.setLineDash([0.03, 0.03]);
            g.strokeStyle = "#fff";
            g.lineWidth = 0.012;
            g.stroke();
          }
        } else if (type === "cord") {
          g.globalAlpha = 0.5;
          for (let i = 0; i < s; i += 5) g.fillRect(x + i, y, 2, s);
        } else {
          g.globalAlpha = 0.35;
          diag(x, y, 4, 1);
        }
        g.restore();
        // puffed by the batting, and quilted round the edge
        g.fillStyle = K.rad(x + s * 0.45, y + s * 0.4, s * 0.1, s * 0.75, [
          [0, "rgba(255,255,255,0.18)"],
          [0.7, "rgba(0,0,0,0)"],
          [1, "rgba(40,20,10,0.35)"],
        ]);
        g.fillRect(x, y, s, s);
        grain(g, K, 60, "rgba(255,255,255,0.15)", 1.2, [x, y, s, s]);
        g.setLineDash([4, 3]);
        K.box(
          x + 7,
          y + 7,
          s - 14,
          s - 14,
          0,
          null,
          "rgba(255,248,230,0.75)",
          1.2,
        );
        g.setLineDash([]);
      };
      // the quilt, on a slight tilt, with a gap for the new patch
      g.save();
      g.translate(w * 0.43, h * 0.52);
      g.rotate(-0.025);
      g.translate(-w * 0.43, -h * 0.52);
      g.save();
      shade(g, "rgba(50,30,10,0.45)", 12, 8);
      K.box(qx - 14, qy - 14, s * 5 + 28, s * 3 + 28, 8, "#7a2a2a");
      g.restore();
      g.setLineDash([4, 3]);
      K.box(qx - 8, qy - 8, s * 5 + 16, s * 3 + 16, 5, null, "#f6e9c8", 1.2);
      g.setLineDash([]);
      for (let k = 0, n = 0; n < 15; n++) {
        const x = qx + (n % 5) * s;
        const y = qy + Math.floor(n / 5) * s;
        if (n !== 8) {
          patch(x, y, k++);
          continue;
        }
        // the gap: batting, held with pins
        K.box(x, y, s, s, 2, "#f4efe4");
        grain(g, K, 120, "rgba(160,150,130,0.4)", 1.6, [x, y, s, s]);
        for (const [px, py] of [
          [0.15, 0.15],
          [0.85, 0.15],
          [0.15, 0.85],
          [0.85, 0.85],
        ]) {
          const [x0, y0] = [x + px * s, y + py * s];
          seg(g, x0, y0, x0 + 10, y0 - 10, "#9aa0a8", 1.4);
          K.circle(x0 + 10, y0 - 10, 3, "#e8604c");
        }
      }
      g.restore();
      // the new patch, lifted above its gap: a checked work shirt
      const nx = qx + 3 * s + 14;
      const ny = qy + s - 30;
      g.save();
      g.translate(nx + s / 2, ny + s / 2);
      g.rotate(0.12);
      g.translate(-s / 2, -s / 2);
      g.save();
      shade(g, "rgba(40,20,10,0.5)", 14, 14);
      K.box(0, 0, s, s, 2, "#3d5f8a");
      g.restore();
      g.fillStyle = "rgba(240,230,210,0.35)";
      for (let i = 4; i < s; i += 14) {
        g.fillRect(i, 0, 4, s);
        g.fillRect(0, i, s, 4);
      }
      // the shirt's pocket and a button
      K.box(s * 0.3, s * 0.18, s * 0.4, s * 0.36, 3, "rgba(0,0,0,0.12)");
      g.setLineDash([3, 2]);
      K.box(s * 0.3, s * 0.18, s * 0.4, s * 0.36, 3, null, "#e9d9b8", 1);
      g.setLineDash([]);
      K.circle(s * 0.5, s * 0.75, 3, "#e9e4da", "#999", 0.6);
      g.restore();
      // its keepsake tag, on a thread
      const tx = w - 178;
      const ty = h * 0.12;
      seg(g, nx + s - 4, ny + 4, tx + 20, ty + 46, "#7a2a2a", 1);
      g.save();
      g.translate(tx, ty);
      g.rotate(0.04);
      g.save();
      shade(g, "rgba(40,20,10,0.35)", 10, 4);
      K.box(0, 0, 160, 96, 4, "#fbf5e8");
      g.restore();
      K.circle(16, 46, 4, "#c7b79e", "#7a2a2a", 1.2);
      const hand = ink(K, `700 22px ${CAVEAT}`, "#3a2a20");
      hand("Grandad's", 30, 30);
      hand("work shirt, 1974", 30, 52);
      K.text("from Aunt May", 30, 72, `500 10.5px ${INTER}`, "#8a6a4a");
      K.text("13 / 15", 146, 88, `600 9.5px ${MONO}`, "#b0503a", "right");
      g.restore();
      K.text("Heirloom", 22, 30, `400 21px ${DMSERIF}`, "#4a2a1a");
      K.text("· the family quilt", 112, 30, `500 11px ${INTER}`, "#5a4030");
    },
  },
];
