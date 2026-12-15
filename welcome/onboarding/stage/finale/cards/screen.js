// The wall's "screen" cards: agents whose scenes take the look of a screen or
// a display: a phosphor terminal, an e-ink page, a split-flap board, an LCD
// calculator, an old desktop, a watch face, a broadcast monitor and a
// windscreen HUD.
import { BEBAS, INTER, MONO } from "../cardkit.js";

const TAU = Math.PI * 2;
const CORM = '"Cormorant Garamond", Georgia, serif';
const FLEX = '"Roboto Flex", Inter, sans-serif';

// points from a flat list: P(x0, y0, x1, y1, ...)
const P = (...n) => n.flatMap((v, i) => (i % 2 ? [] : [[v, n[i + 1]]]));

// a font: weight, size and family
const F = (wt, px, fam = INTER) => `${wt} ${px}px ${fam}`;

// gradient stops written as one string: "0 #fff|0.5 rgba(0,0,0,0.2)|1 #000"
const stops = (s) =>
  s.split("|").map((p) => {
    const i = p.indexOf(" ");
    return [+p.slice(0, i), p.slice(i + 1)];
  });
const lg = (K, x0, y0, x1, y1, s) => K.lin(x0, y0, x1, y1, stops(s));
const rg = (K, x, y, r0, r1, s) => K.rad(x, y, r0, r1, stops(s));

// grain: n tiny marks over a rectangle, in one colour
function grain(g, K, n, color, x = 0, y = 0, w = K.w, h = K.h, s = 1.2) {
  g.fillStyle = color;
  for (let i = 0; i < n; i++) {
    g.fillRect(x + K.R() * w, y + K.R() * h, s, s);
  }
}

// a soft glow
function glow(g, K, x, y, r, color) {
  g.fillStyle = K.rad(x, y, 0, r, [
    [0, color],
    [1, "rgba(0,0,0,0)"],
  ]);
  g.fillRect(x - r, y - r, r * 2, r * 2);
}

// scanlines: a line every `step` px over a rectangle
function scan(g, x, y, w, h, step, color) {
  g.fillStyle = color;
  for (let yy = y; yy < y + h; yy += step) g.fillRect(x, yy, w, 1);
}

// a filled polygon
function poly(g, pts, fill) {
  g.beginPath();
  pts.forEach(([x, y], i) => {
    i ? g.lineTo(x, y) : g.moveTo(x, y);
  });
  g.closePath();
  g.fillStyle = fill;
  g.fill();
}

// a seven-segment digit, s wide and 2s tall, top left at (x, y), slanted;
// segments that are off are drawn faintly, as on a real LCD
const SEGS = {
  0: "abcdef",
  1: "bc",
  2: "abdeg",
  3: "abcdg",
  4: "bcfg",
  5: "acdfg",
  6: "acdefg",
  7: "abc",
  8: "abcdefg",
  9: "abcdfg",
  "-": "g",
};
function seg7(g, ch, x, y, s, on, off) {
  const t = s * 0.2;
  const H = s * 2;
  const p = t * 0.18;
  const hz = (px, py) => [
    [px + p, py],
    [px + p + t / 2, py - t / 2],
    [px + s - p - t / 2, py - t / 2],
    [px + s - p, py],
    [px + s - p - t / 2, py + t / 2],
    [px + p + t / 2, py + t / 2],
  ];
  const vt = (px, py) => [
    [px, py + p],
    [px + t / 2, py + p + t / 2],
    [px + t / 2, py + s - p - t / 2],
    [px, py + s - p],
    [px - t / 2, py + s - p - t / 2],
    [px - t / 2, py + p + t / 2],
  ];
  const at = {
    a: hz(0, 0),
    g: hz(0, s),
    d: hz(0, H),
    f: vt(0, 0),
    b: vt(s, 0),
    e: vt(0, s),
    c: vt(s, s),
  };
  const lit = SEGS[ch] || "";
  g.save();
  g.translate(x, y);
  g.transform(1, 0, -0.1, 1, 0, 0);
  for (const k of "abcdefg") {
    const ok = lit.includes(k);
    if (ok || off) poly(g, at[k], ok ? on : off);
  }
  g.restore();
}

// a raised (or pressed) bevelled panel
function bevel(g, x, y, w, h, down = false, face = "#d4cfc2") {
  g.fillStyle = face;
  g.fillRect(x, y, w, h);
  g.fillStyle = down ? "#6b675d" : "#fffdf6";
  g.fillRect(x, y, w, 1.5);
  g.fillRect(x, y, 1.5, h);
  g.fillStyle = down ? "#fffdf6" : "#6b675d";
  g.fillRect(x, y + h - 1.5, w, 1.5);
  g.fillRect(x + w - 1.5, y, 1.5, h);
}

export default [
  // ── Food ──
  {
    id: "screen-phosphor-dal",
    cat: "Food",
    /** A cooking agent on an amber phosphor terminal: an ASCII pot, the steps, a timer */
    draw(g, K) {
      const { w, h } = K;
      K.fill(lg(K, 0, 0, 0, h, "0 #2b2520|1 #15110e"));
      // the monitor's beige case
      K.box(
        12,
        10,
        w - 24,
        h - 20,
        26,
        lg(K, 0, 10, 0, h, "0 #d6cbb4|0.55 #bdb198|1 #8c8170"),
      );
      grain(g, K, 900, "rgba(70,55,40,0.2)", 12, 10, w - 24, h - 20, 1);
      const sx = 40;
      const sy = 32;
      const sw = w - 80;
      const sh = h - 82;
      K.box(
        sx - 9,
        sy - 9,
        sw + 18,
        sh + 18,
        32,
        lg(K, 0, sy, 0, sy + sh, "0 #3a342b|1 #6d6555"),
      );
      K.box(sx, sy, sw, sh, 26, "#0d0602");
      g.save();
      K.rr(sx, sy, sw, sh, 26);
      g.clip();
      g.fillStyle = rg(
        K,
        w / 2,
        sy + sh / 2,
        10,
        sw * 0.62,
        "0 #2e1904|1 #0a0501",
      );
      g.fillRect(sx, sy, sw, sh);
      const A = "#ffb341";
      const dim = "rgba(255,179,65,0.62)";
      const f = F(500, 11, MONO);
      g.shadowColor = "rgba(255,140,30,0.9)";
      g.shadowBlur = 7;
      const tx = sx + 24;
      K.text("SIMMER/OS 2.1  kitchen terminal", tx, sy + 26, f, dim);
      K.text("tty1  18:42", sx + sw - 24, sy + 26, f, dim, "right");
      K.text("> recipe dal-tadka --serves 4", tx, sy + 48, f, A);
      // the ASCII pot, steaming
      const art = [
        "       )  (    )  (",
        "      (    )  (    )",
        "   .-~~~~~~~~~~~~~~~~-.",
        "  (  o  .  o  .  o  . )",
        "   \\ .  o  .  o  .  o/",
        "    \\________________/",
        "  ===[________________]===",
      ];
      art.forEach((l, i) => {
        K.text(l, tx - 6, sy + 80 + i * 16, F(600, 14, MONO), A);
      });
      K.text("serves 4 . 35 min . mild", tx + 10, sy + 80 + 7 * 16 + 8, f, dim);
      // the steps, the current one in inverse
      const rx = sx + sw * 0.54;
      const cw = sw * 0.4;
      K.text("STEPS", rx, sy + 82, F(700, 11, MONO), dim);
      const steps = [
        ["01 rinse lentils", "[ok]"],
        ["02 boil 20 min", "[ok]"],
        ["03 temper spices", "<--"],
        ["04 fold, rest 5", "[  ]"],
      ];
      steps.forEach(([s, st], i) => {
        const yy = sy + 104 + i * 19;
        const on = i === 2;
        if (on) {
          g.fillStyle = A;
          g.fillRect(rx - 5, yy - 13, cw + 8, 18);
        }
        K.text(s, rx, yy, f, on ? "#1a0d02" : A);
        K.text(st, rx + cw, yy, f, on ? "#1a0d02" : A, "right");
      });
      const ty = sy + 104 + 4 * 19 + 24;
      K.text("TIMER", rx, ty, F(700, 11, MONO), dim);
      K.text("04:32", rx + cw, ty + 8, F(700, 30, MONO), A, "right");
      K.text("[##########......]", rx, ty + 30, f, A);
      // the agent's prompt, with a block cursor
      const py = sy + sh - 24;
      K.text("simmer> cumin is popping. add garlic now? (y/n)", tx, py, f, A);
      g.fillStyle = A;
      g.fillRect(
        tx +
          8 +
          g.measureText("simmer> cumin is popping. add garlic now? (y/n)")
            .width,
        py - 10,
        7,
        12,
      );
      g.shadowBlur = 0;
      scan(g, sx, sy, sw, sh, 3, "rgba(0,0,0,0.38)");
      // the tube's curve: a dark vignette and a glass highlight
      g.fillStyle = rg(
        K,
        w / 2,
        sy + sh / 2,
        sh * 0.42,
        sw * 0.62,
        "0 rgba(0,0,0,0)|1 rgba(0,0,0,0.75)",
      );
      g.fillRect(sx, sy, sw, sh);
      g.fillStyle = lg(
        K,
        sx,
        sy,
        sx + sw * 0.5,
        sy + sh,
        "0 rgba(255,240,220,0.1)|0.45 rgba(255,240,220,0.03)|0.46 rgba(255,240,220,0)",
      );
      g.fillRect(sx, sy, sw, sh);
      g.restore();
      // the case's badge, vents and power light
      const by = h - 30;
      K.text("SIMMER  TERM-80", 44, by + 5, F(700, 9), "#6a604f");
      for (let i = 0; i < 9; i++)
        K.box(w - 200 + i * 10, by - 4, 5, 14, 2, "#8a7f6c");
      K.circle(w - 52, by + 2, 4, "#7dff6a");
      glow(g, K, w - 52, by + 2, 12, "rgba(120,255,100,0.5)");
    },
  },

  // ── Religion and spirituality ──
  {
    id: "screen-eink-vigil",
    cat: "Religion and spirituality",
    /** An evening-reading guide on an e-ink reader: a dithered moonrise, a highlight, a reflection prompt */
    draw(g, K) {
      const { w, h, R } = K;
      // a walnut bedside table under a warm lamp
      K.fill(lg(K, 0, 0, w, h, "0 #5a3a26|1 #2a1a10"));
      g.strokeStyle = "rgba(20,10,4,0.35)";
      g.lineWidth = 1;
      for (let i = 0; i < 40; i++) {
        const y0 = R() * h;
        g.beginPath();
        g.moveTo(0, y0);
        g.bezierCurveTo(
          w * 0.3,
          y0 + 14 * R() - 7,
          w * 0.6,
          y0 + 16 * R() - 8,
          w,
          y0 + 10 * R() - 5,
        );
        g.stroke();
      }
      glow(g, K, w * 0.1, h * 0.05, h * 0.9, "rgba(255,200,130,0.35)");
      // a cup of tea, from above
      const cx = w * 0.84;
      const cy = h * 0.72;
      K.circle(cx + 6, cy + 8, 62, "rgba(0,0,0,0.35)");
      K.circle(cx, cy, 60, "#ece6da");
      K.circle(cx, cy, 34, "#e2dccf", "#cfc7b6", 2);
      K.circle(cx, cy, 30, rg(K, cx - 8, cy - 8, 2, 30, "0 #c98a3e|1 #7a4614"));
      g.globalAlpha = 0.5;
      K.circle(cx - 10, cy - 10, 6, "#ffe0a8");
      g.globalAlpha = 1;
      // the reader, tilted
      const dw = 280;
      const dh = Math.min(h * 0.94, 380);
      g.save();
      g.translate(w * 0.4, h * 0.5);
      g.rotate(-0.06);
      g.shadowColor = "rgba(0,0,0,0.55)";
      g.shadowBlur = 24;
      g.shadowOffsetY = 10;
      K.box(-dw / 2, -dh / 2, dw, dh, 16, "#2c2d2f");
      g.shadowColor = "transparent";
      K.box(
        -dw / 2 + 2,
        -dh / 2 + 2,
        dw - 4,
        dh - 4,
        14,
        null,
        "rgba(255,255,255,0.12)",
        1.5,
      );
      const x0 = -dw / 2 + 16;
      const y0 = -dh / 2 + 16;
      const pw = dw - 32;
      const ph = dh - 44;
      g.fillStyle = "#dcdad2";
      g.fillRect(x0, y0, pw, ph);
      grain(g, K, 1400, "rgba(60,60,55,0.14)", x0, y0, pw, ph, 1);
      const ink = "#2f302d";
      const grey = "#77776f";
      // ghost of the last page, as e-ink keeps it
      g.globalAlpha = 0.07;
      for (let i = 0; i < 9; i++)
        g.fillRect(x0 + 18, y0 + ph * 0.6 + i * 11, pw - 40, 3);
      g.globalAlpha = 1;
      K.text("Quietleaf", x0 + 10, y0 + 14, F(600, 9), grey);
      K.text("10:12 pm", x0 + pw - 30, y0 + 14, F(500, 9), grey, "right");
      K.box(x0 + pw - 24, y0 + 6, 14, 8, 1.5, null, grey, 1);
      g.fillStyle = grey;
      g.fillRect(x0 + pw - 22, y0 + 8, 7, 4);
      // a dithered moonrise over hills and a pond
      const ix = x0 + 10;
      const iy = y0 + 22;
      const iw = pw - 20;
      const ih = ph * 0.34;
      const c = 2.5;
      const B = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
      g.fillStyle = ink;
      const lum = (u, v) => {
        const hill =
          0.62 + 0.07 * Math.sin(u * 7) + 0.05 * Math.sin(u * 15 + 1);
        if (v > 0.8) {
          const m = 1.6 - v + Math.sin(v * 90) * 0.03;
          return lum(u, m) * 0.75;
        }
        if (v > hill) return 0.08 + (v - hill) * 0.6;
        const d = Math.hypot(u - 0.7, (v - 0.32) * 0.55);
        if (d < 0.07) return 1;
        return 0.25 + v * 0.7 + Math.max(0, 0.22 - d) * 1.6;
      };
      for (let yy = 0; yy < ih / c; yy++) {
        for (let xx = 0; xx < iw / c; xx++) {
          const l = lum(xx / (iw / c), yy / (ih / c));
          if (l < (B[(yy % 4) * 4 + (xx % 4)] + 0.5) / 16)
            g.fillRect(ix + xx * c, iy + yy * c, c, c);
        }
      }
      // the page
      let ty = iy + ih + 26;
      K.text("III. The Lamp", ix, ty, `italic 500 20px ${CORM}`, ink);
      ty += 22;
      const words = [
        "Sit until the noise in you",
        "settles, like silt in a jar.",
        "What is left is clear water,",
      ];
      words.forEach((l, i) => {
        K.text(l, ix, ty + i * 16, F(500, 14, CORM), ink);
      });
      // the highlight, with a dotted underline
      g.setLineDash([2, 2]);
      g.strokeStyle = ink;
      g.beginPath();
      g.moveTo(ix, ty + 19);
      g.lineTo(ix + 150, ty + 19);
      g.stroke();
      g.setLineDash([]);
      K.lines(
        ix,
        ty + 36,
        iw,
        Math.max(2, Math.floor((y0 + ph - 40 - ty - 36) / 11)),
        11,
        "#9a9a92",
        2.5,
      );
      // the agent's margin prompt, as a boxed e-ink popup
      const bx = ix + iw * 0.36;
      const by = ty + 58;
      K.box(bx + 2, by + 2, iw * 0.64, 40, 4, "#444");
      K.box(bx, by, iw * 0.64, 40, 4, "#f0eee7", ink, 1.2);
      K.text("REFLECT", bx + 8, by + 14, F(700, 8), grey);
      K.text(
        "What settled in you today?",
        bx + 8,
        by + 30,
        `italic 600 12px ${CORM}`,
        ink,
      );
      // footer, progress
      const fy = y0 + ph - 10;
      K.text("p. 41 of 118  .  6 min left", ix, fy, F(500, 8.5), grey);
      g.fillStyle = "#b8b6ae";
      g.fillRect(ix + iw * 0.6, fy - 4, iw * 0.4, 2);
      g.fillStyle = ink;
      g.fillRect(ix + iw * 0.6, fy - 4, iw * 0.4 * 0.35, 2);
      K.text("QUIETLEAF", 0, dh / 2 - 10, F(600, 7), "#77787a", "center");
      g.restore();
    },
  },

  // ── News and current events ──
  {
    id: "screen-flap-news",
    cat: "News and current events",
    /** A local news desk as a split-flap board, one flap mid-turn, an LED strip with the agent's note */
    draw(g, K) {
      const { w, h } = K;
      K.fill(lg(K, 0, 0, 0, h, "0 #232624|1 #121413"));
      grain(g, K, 1200, "rgba(255,255,255,0.05)");
      for (const [x, y] of [
        [12, 12],
        [w - 12, 12],
        [12, h - 12],
        [w - 12, h - 12],
      ]) {
        K.circle(x, y, 4, "#3a3e3b", "#0c0d0c", 1);
      }
      K.text("FLAPWIRE", 24, 40, F(400, 28, BEBAS), "#f3c937");
      K.text("LOCAL DESK", 124, 40, F(600, 10), "#9aa39d");
      K.text("14:31", w - 24, 40, F(400, 28, BEBAS), "#f3c937", "right");
      const tw = 15.8;
      const st = 17.7;
      const th = 25;
      const x1 = 24;
      const x2 = x1 + 5 * st + 10;
      const x3 = x2 + 20 * st + 12;
      const hy = 62;
      const sub = F(600, 8.5);
      K.text("TIME", x1, hy, sub, "#7c857f");
      K.text("STORY", x2, hy, sub, "#7c857f");
      K.text("STATUS", x3, hy, sub, "#7c857f");
      const rows = [
        ["13:58", "RIVER BRIDGE REOPENS", "CONFIRMED", "#5fd38a"],
        ["14:02", "COUNCIL VOTES AT 6PM", "LIVE", "#ff5a4a"],
        ["14:05", "STORM TURNS NORTH", "UPDATED", "#f3c937"],
        ["14:11", "LIBRARY OPENS LATE", "CONFIRMED", "#5fd38a"],
        ["14:20", "FERRY STRIKE ENDS", "DEVELOPING", "#f3c937"],
        ["14:26", "MARKET PRICES HOLD", "CONFIRMED", "#5fd38a"],
      ];
      const rs = Math.min(44, (h - 150) / rows.length);
      const flap = (x, y, ch) => {
        g.fillStyle = lg(
          K,
          0,
          y,
          0,
          y + th,
          "0 #333634|0.5 #272a28|0.5 #1c1e1d|1 #141615",
        );
        g.fillRect(x, y, tw, th);
        K.text(
          ch,
          x + tw / 2,
          y + th / 2 + 1,
          F(600, 18, MONO),
          "#f1ede0",
          "center",
          "middle",
        );
        g.fillStyle = "#050605";
        g.fillRect(x, y + th / 2 - 0.5, tw, 1.2);
        g.fillStyle = "#545955";
        g.fillRect(x - 1, y + th / 2 - 2, 1.5, 4);
        g.fillRect(x + tw - 0.5, y + th / 2 - 2, 1.5, 4);
      };
      rows.forEach(([t, s, stt, col], r) => {
        const y = hy + 10 + r * rs;
        for (let i = 0; i < 5; i++) flap(x1 + i * st, y, t[i]);
        const story = s.padEnd(20, " ");
        for (let i = 0; i < 20; i++) flap(x2 + i * st, y, story[i]);
        glow(g, K, x3 + 6, y + th / 2, 12, `${col}88`);
        K.circle(x3 + 6, y + th / 2, 4, col);
        K.text(stt, x3 + 16, y + th / 2 + 4, F(700, 10, MONO), col);
      });
      // one flap mid-turn, in row 3: the top leaf swinging down
      const fx = x2 + 13 * st;
      const fy = hy + 10 + 2 * rs;
      poly(
        g,
        P(
          fx - 2,
          fy + th / 2 + 9,
          fx + tw + 2,
          fy + th / 2 + 9,
          fx + tw,
          fy + th / 2,
          fx,
          fy + th / 2,
        ),
        lg(K, 0, fy + th / 2, 0, fy + th / 2 + 9, "0 #4a4e4b|1 #2a2d2b"),
      );
      g.save();
      g.translate(fx + tw / 2, fy + th / 2 + 1);
      g.scale(1.1, 0.45);
      K.text(
        "N",
        0,
        4,
        F(600, 18, MONO),
        "rgba(241,237,224,0.8)",
        "center",
        "top",
      );
      g.restore();
      // the agent's LED strip, dots over amber text
      const ly = h - 54;
      const lw = w - 48;
      K.box(24, ly, lw, 34, 4, "#060504", "#2e302e", 2);
      g.shadowColor = "#ff9a1f";
      g.shadowBlur = 6;
      K.text(
        "FLAPWIRE: 2 STORIES CHANGED. READ ROW 2?",
        40,
        ly + 24,
        F(800, 18, MONO),
        "#ffad33",
      );
      g.shadowBlur = 0;
      g.fillStyle = "rgba(6,5,4,0.75)";
      for (let x = 24; x < 24 + lw; x += 3) g.fillRect(x, ly + 2, 1, 30);
      for (let y = ly + 2; y < ly + 32; y += 3) g.fillRect(24, y, lw, 1);
    },
  },

  // ── Education ──
  {
    id: "screen-lcd-tables",
    cat: "Education",
    /** A times-tables tutor in a pocket calculator's LCD, with its printed tape */
    draw(g, K) {
      const { w, h } = K;
      // a speckled school-desk laminate
      K.fill(lg(K, 0, 0, w, h, "0 #b9c7ad|1 #94a58c"));
      grain(g, K, 1800, "rgba(50,60,45,0.25)", 0, 0, w, h, 1.4);
      grain(g, K, 700, "rgba(255,255,255,0.35)", 0, 0, w, h, 1.2);
      // a pencil
      g.save();
      g.translate(w * 0.62, h * 0.9);
      g.rotate(-0.18);
      g.fillStyle = "#f2c230";
      g.fillRect(0, -6, 190, 12);
      g.fillStyle = "#d9a21c";
      g.fillRect(0, 2, 190, 4);
      g.fillStyle = "#b8b4a8";
      g.fillRect(190, -6, 14, 12);
      K.box(204, -6, 16, 12, 3, "#e68a8a");
      poly(g, P(0, -6, 0, 6, -22, 0), "#e8c99c");
      poly(g, P(-15, -2, -15, 2, -22, 0), "#333");
      g.restore();
      // the printed tape, curling off to the right
      const tx = w * 0.6;
      const ty = 18;
      const tw2 = 150;
      const tl = h * 0.66;
      g.save();
      g.translate(tx, ty);
      g.rotate(0.05);
      g.shadowColor = "rgba(0,0,0,0.25)";
      g.shadowBlur = 8;
      g.shadowOffsetY = 3;
      const zig = [];
      for (let i = 0; i <= 10; i++) zig.push([(i * tw2) / 10, i % 2 ? 4 : 0]);
      poly(g, [...zig, [tw2, tl], [0, tl]], "#fbf8ef");
      g.shadowColor = "transparent";
      const tf = F(600, 11, MONO);
      const tape = [
        ["SUMBUDDY  TABLES", "#555"],
        ["", ""],
        ["6 x 7 = 42     OK", "#2b2b2b"],
        ["7 x 7 = 49     OK", "#2b2b2b"],
        ["7 x 8 = 56     OK", "#2b2b2b"],
        ["9 x 7 = __", "#2b2b2b"],
        ["", ""],
        ["STREAK  3", "#c0392b"],
        ["TIP: 56 = 7 x 8", "#555"],
        ["     5, 6, 7, 8", "#555"],
      ];
      tape.forEach(([l, c], i) => {
        if (l) K.text(l, 12, 24 + i * ((tl - 30) / tape.length), tf, c);
      });
      g.restore();
      // the calculator
      const bw = Math.min(290, h * 0.78);
      const bh = h * 0.9;
      g.save();
      g.translate(w * 0.33, h * 0.5);
      g.rotate(-0.04);
      const x0 = -bw / 2;
      const y0 = -bh / 2;
      g.shadowColor = "rgba(20,30,15,0.45)";
      g.shadowBlur = 22;
      g.shadowOffsetY = 10;
      K.box(
        x0,
        y0,
        bw,
        bh,
        18,
        lg(K, x0, 0, x0 + bw, 0, "0 #2d2a27|0.5 #3d3934|1 #24221f"),
      );
      g.shadowColor = "transparent";
      K.box(
        x0 + 1.5,
        y0 + 1.5,
        bw - 3,
        bh - 3,
        17,
        null,
        "rgba(255,255,255,0.12)",
        1.5,
      );
      K.text("SUMBUDDY", x0 + 18, y0 + 26, F(700, 12), "#e8e2d4");
      K.text("TUTOR-8", x0 + 92, y0 + 26, F(600, 10), "#e8873a");
      // solar cell
      const sw2 = bw * 0.36;
      K.box(x0 + bw - sw2 - 16, y0 + 12, sw2, 20, 2, "#3b2017", "#1a0e09", 1);
      g.fillStyle = "rgba(255,180,140,0.25)";
      for (let i = 1; i < 4; i++)
        g.fillRect(x0 + bw - sw2 - 16 + (sw2 * i) / 4, y0 + 12, 1, 20);
      // the LCD
      const lx = x0 + 16;
      const ly = y0 + 42;
      const lw = bw - 32;
      const lh = bh * 0.25;
      K.box(lx - 4, ly - 4, lw + 8, lh + 8, 6, "#18171a");
      g.fillStyle = lg(
        K,
        0,
        ly,
        0,
        ly + lh,
        "0 #a9b293|0.12 #c4cbac|1 #b5bd9d",
      );
      g.fillRect(lx, ly, lw, lh);
      const segOn = "#262b20";
      K.text("7 x 8 =", lx + 8, ly + 15, F(700, 10, MONO), segOn);
      K.text(
        "NICE! 3 IN A ROW",
        lx + lw - 8,
        ly + 15,
        F(700, 9, MONO),
        segOn,
        "right",
      );
      const s = Math.min(22, (lh - 30) / 2.2);
      const digits = "   56";
      for (let i = 0; i < 5; i++) {
        const dx = lx + lw - 14 - (5 - i) * (s * 1.55);
        const dy = ly + lh - 8 - s * 2;
        seg7(g, digits[i], dx + 2, dy + 2, s, "rgba(40,50,30,0.18)", null);
        seg7(g, digits[i], dx, dy, s, segOn, "rgba(38,43,32,0.07)");
      }
      K.circle(lx + lw - 12, ly + lh - 9, 2.2, segOn);
      K.text("M", lx + 8, ly + lh - 10, F(700, 9, MONO), "rgba(38,43,32,0.18)");
      // keys
      const keys = [
        ["C", "/", "x", "-"],
        ["7", "8", "9", "+"],
        ["4", "5", "6", "%"],
        ["1", "2", "3", "="],
        ["0", ".", "?", "M+"],
      ];
      const ky0 = ly + lh + 18;
      const gap = 9;
      const kw = (bw - 32 - gap * 3) / 4;
      const kh = (y0 + bh - 16 - ky0 - gap * 4) / 5;
      keys.forEach((row, r) => {
        row.forEach((k, c) => {
          const kx = x0 + 16 + c * (kw + gap);
          const kyy = ky0 + r * (kh + gap);
          const op = c === 3 || r === 0;
          const eq = k === "=";
          const down = k === "8";
          const top = eq ? "#f08a3c" : op ? "#5a5650" : "#e7e1d3";
          const side = eq ? "#a8541c" : op ? "#2a2724" : "#a39c8c";
          K.box(kx, kyy + 3, kw, kh, 6, side);
          K.box(
            kx,
            kyy + (down ? 2.5 : 0),
            kw,
            kh - 1,
            6,
            K.lin(0, kyy, 0, kyy + kh, [
              [0, top],
              [1, down ? side : top],
            ]),
          );
          K.text(
            k,
            kx + kw / 2,
            kyy + kh / 2 + (down ? 3 : 1),
            `600 ${Math.min(15, kh * 0.5)}px ${INTER}`,
            op || eq ? "#fff8ee" : "#2a2724",
            "center",
            "middle",
          );
        });
      });
      g.restore();
    },
  },

  // ── Architecture ──
  {
    id: "screen-desk-plan",
    cat: "Architecture",
    /** A floor-plan agent as a 1990s desktop app: bevelled toolbar, a plan, a dialog suggesting a wall move */
    draw(g, K) {
      const { w, h } = K;
      K.fill("#24706b");
      g.fillStyle = "rgba(0,0,0,0.14)";
      for (let y = 4; y < h; y += 12)
        for (let x = (y / 12) % 2 ? 10 : 4; x < w; x += 12)
          g.fillRect(x, y, 2, 2);
      // desktop icons
      const icon = (y, label, draw) => {
        draw(30, y);
        K.text(label, 30, y + 30, F(500, 9), "#fff", "center");
      };
      icon(22, "Plans", (x, y) => {
        K.box(x - 13, y, 26, 18, 2, "#e9c35a", "#7a5a10");
        K.box(x - 13, y - 3, 11, 5, 1, "#e9c35a", "#7a5a10");
      });
      icon(72, "Site", (x, y) => {
        poly(g, P(x - 13, y + 8, x, y - 4, x + 13, y + 8), "#c0504a");
        K.box(x - 10, y + 8, 20, 12, 0, "#f3eee2", "#555");
      });
      icon(122, "Bin", (x, y) => {
        K.box(x - 9, y, 18, 20, 2, "#cfd6d8", "#4a5254");
        for (let i = -4; i <= 4; i += 4) g.fillRect(x + i, y + 4, 1, 12);
      });
      // the window
      const wx = 66;
      const wy = 14;
      const ww = w - 80;
      const wh = h - 54;
      g.fillStyle = "rgba(0,0,0,0.35)";
      g.fillRect(wx + 4, wy + 4, ww, wh);
      bevel(g, wx, wy, ww, wh);
      const title = (x, y, tw, label) => {
        g.fillStyle = lg(K, x, 0, x + tw, 0, "0 #4d2366|1 #c25d7e");
        g.fillRect(x, y, tw, 18);
        K.text(label, x + 6, y + 13, F(700, 10), "#fff");
        for (let i = 0; i < 3; i++) {
          const bx = x + tw - 18 - i * 17;
          bevel(g, bx, y + 2.5, 15, 13);
          K.text(
            ["x", "o", "_"][i],
            bx + 7.5,
            y + 12.5,
            F(700, 9, MONO),
            "#222",
            "center",
          );
        }
      };
      title(wx + 3, wy + 3, ww - 6, "Roomwright 2  -  flat_2B.plan");
      const menu = ["File", "Edit", "View", "Walls", "Furnish", "Help"];
      let mx = wx + 10;
      for (const m of menu) {
        K.text(m, mx, wy + 34, F(500, 10), "#222");
        g.fillStyle = "#222";
        g.fillRect(mx, wy + 36, g.measureText(m[0]).width, 1);
        mx += g.measureText(m).width + 14;
      }
      // toolbar
      const tby = wy + 42;
      for (let i = 0; i < 8; i++) {
        const bx = wx + 8 + i * 27;
        const down = i === 1;
        bevel(g, bx, tby, 24, 22, down, down ? "#c4bfb2" : "#d4cfc2");
        const cx = bx + 12;
        const cy = tby + 11 + (down ? 1 : 0);
        // wall, door, window, ruler, sofa, zoom, undo, clock
        const ic = [
          P(-7, 0, 7, 0),
          P(-6, 6, -6, -6, 0, -4, 5, 2, 6, 6),
          P(-7, -3, 7, -3, 7, 3, -7, 3, -7, -3, -7, 0, 7, 0),
          P(-7, 3, 7, 3, 7, 0, 4, 0, 4, 3, 1, 3, 1, -2, -2, -2, -2, 3),
          P(-7, 4, -7, -5, 7, -5, 7, 4, -7, 4, -7, -1, 7, -1),
          P(4, 4, 7, 7, 3, 3, 0, 4, -4, 2, -5, -2, -2, -5, 2, -4, 4, -1, 3, 3),
          P(-6, -3, -2, -6, -2, -4, 4, -4, 6, 0, 4, 4, -3, 4),
          P(0, -5, 0, 0, 4, 2),
        ][i].map(([x, y]) => [cx + x, cy + y]);
        K.path(ic, "#2a2a2a", i ? 1.5 : 4);
        if (i === 7) K.circle(cx, cy, 7, null, "#2a2a2a", 1.5);
      }
      // the plan, in a sunken well with a grid
      const px = wx + 8;
      const py = tby + 30;
      const pw = ww * 0.68;
      const ph = wy + wh - 26 - py;
      bevel(g, px, py, pw, ph, true, "#fbfcfe");
      g.fillStyle = "#e1e9f3";
      for (let x = px + 6; x < px + pw; x += 12)
        g.fillRect(x, py + 2, 1, ph - 4);
      for (let y = py + 6; y < py + ph; y += 12)
        g.fillRect(px + 2, y, pw - 4, 1);
      const L = px + 26;
      const T = py + 18;
      const W = pw - 52;
      const H = ph - 34;
      const wall = (pts, c = "#1e1e1e", lw = 5) => K.path(pts, c, lw);
      // furniture first, walls over
      K.box(L + W * 0.66, T + 8, W * 0.2, H * 0.38, 2, "#eef0f4", "#8a93a3");
      K.box(L + W * 0.68, T + 12, W * 0.07, 10, 2, "#fff", "#8a93a3");
      K.box(L + W * 0.77, T + 12, W * 0.07, 10, 2, "#fff", "#8a93a3");
      K.box(L + 10, T + H * 0.62, W * 0.3, 16, 4, "#eef0f4", "#8a93a3");
      K.circle(L + W * 0.24, T + H * 0.32, 14, "#eef0f4", "#8a93a3");
      K.box(L + W * 0.4 + 6, T + H - 22, W * 0.2, 14, 6, "#eef0f4", "#8a93a3");
      K.box(L + 8, T + 6, W * 0.32, 12, 0, "#eef0f4", "#8a93a3");
      K.circle(L + W * 0.13, T + 12, 4, "#fff", "#8a93a3");
      wall(P(L, T, L + W, T, L + W, T + H, L, T + H, L, T));
      wall(P(L + W * 0.4, T, L + W * 0.4, T + H * 0.42));
      wall(P(L + W * 0.4, T + H * 0.62, L + W * 0.4, T + H));
      wall(P(L + W * 0.4, T + H * 0.7, L + W, T + H * 0.7));
      // windows and a door
      for (const [x1, x2] of [
        [0.1, 0.3],
        [0.68, 0.88],
      ]) {
        g.fillStyle = "#fbfcfe";
        g.fillRect(L + W * x1, T - 3, W * (x2 - x1), 6);
        g.fillStyle = "#4a7fc4";
        g.fillRect(L + W * x1, T - 2, W * (x2 - x1), 1);
        g.fillRect(L + W * x1, T + 1, W * (x2 - x1), 1);
      }
      g.strokeStyle = "#555";
      g.lineWidth = 1;
      g.beginPath();
      g.arc(L + W * 0.4, T + H * 0.42, H * 0.2, 0, Math.PI / 2);
      g.stroke();
      // the selected wall, to move, with handles
      const sx = L + W * 0.62;
      K.path(P(sx, T + H * 0.7, sx, T + H), "#d43f8d", 5);
      for (const y of [T + H * 0.7, T + H])
        K.box(sx - 3.5, y - 3.5, 7, 7, 0, "#fff", "#d43f8d", 1.5);
      g.setLineDash([3, 3]);
      K.path(P(sx + 22, T + H * 0.7, sx + 22, T + H), "#d43f8d", 1.2);
      g.setLineDash([]);
      K.path(P(sx + 4, T + H * 0.85, sx + 18, T + H * 0.85), "#d43f8d", 1.2);
      K.text("+40 cm", sx + 26, T + H * 0.86, F(700, 9), "#d43f8d");
      const lab = F(600, 9);
      K.text("LIVING  18.4 m²", L + 10, T + H * 0.52, lab, "#5a6372");
      K.text("BED  11.2 m²", L + W * 0.46, T + H * 0.5, lab, "#5a6372");
      K.text("BATH", L + W * 0.44, T + H * 0.82, lab, "#5a6372");
      // properties panel
      const qx = px + pw + 8;
      const qw = wx + ww - 8 - qx;
      bevel(g, qx, py, qw, ph);
      K.text("Properties", qx + 8, py + 16, F(700, 10), "#222");
      const props = [
        ["Wall", "W-07"],
        ["Length", "3.60 m"],
        ["Height", "2.70 m"],
        ["Shift", "+0.40 m"],
      ];
      props.forEach(([k, v], i) => {
        const yy = py + 26 + i * 24;
        K.text(k, qx + 8, yy + 12, F(500, 9), "#444");
        bevel(g, qx + qw * 0.44, yy, qw * 0.5, 17, true, "#fff");
        K.text(v, qx + qw * 0.44 + 5, yy + 12, F(500, 9, MONO), "#111");
      });
      // status bar
      const sy = wy + wh - 22;
      for (const [x, ww2, t] of [
        [wx + 6, ww * 0.3, "Ready"],
        [wx + 10 + ww * 0.3, ww * 0.25, "Scale 1:50"],
        [wx + 14 + ww * 0.55, ww * 0.2, "Snap on"],
      ]) {
        bevel(g, x, sy, ww2, 16, true);
        K.text(t, x + 6, sy + 11.5, F(500, 9), "#333");
      }
      // the agent's dialog
      const dw = 250;
      const dh = 104;
      const dx = wx + ww - dw - 14;
      const dy = py + ph - dh - 12;
      g.fillStyle = "rgba(0,0,0,0.45)";
      g.fillRect(dx + 5, dy + 5, dw, dh);
      bevel(g, dx, dy, dw, dh);
      title(dx + 3, dy + 3, dw - 6, "Roomwright Assistant");
      K.circle(dx + 26, dy + 46, 12, "#ffd84a", "#8a6a00", 1.5);
      K.text("!", dx + 26, dy + 51, F(800, 14), "#5a4300", "center");
      K.text(
        "Move this wall 40 cm east?",
        dx + 48,
        dy + 42,
        F(700, 11),
        "#111",
      );
      K.text(
        "The bed still fits, and the hall",
        dx + 48,
        dy + 57,
        F(500, 10),
        "#333",
      );
      K.text("gets afternoon light.", dx + 48, dy + 70, F(500, 10), "#333");
      for (const [i, t] of [
        [0, "Move it"],
        [1, "Not now"],
      ]) {
        const bx = dx + dw - 150 + i * 74;
        const by = dy + dh - 24;
        if (!i) {
          g.fillStyle = "#111";
          g.fillRect(bx - 1, by - 1, 66, 20);
        }
        bevel(g, bx, by, 64, 18);
        K.text(t, bx + 32, by + 12.5, F(600, 10), "#111", "center");
      }
      // taskbar
      const ty = h - 30;
      bevel(g, 0, ty, w, 30);
      bevel(g, 4, ty + 4, 66, 22);
      poly(g, P(16, ty + 9, 22, ty + 15, 16, ty + 21, 10, ty + 15), "#c25d7e");
      K.text("Menu", 28, ty + 19, F(700, 10), "#111");
      bevel(g, 76, ty + 4, 130, 22, true, "#e4e0d6");
      K.text("flat_2B.plan", 86, ty + 19, F(600, 10), "#111");
      bevel(g, 210, ty + 4, 110, 22);
      K.text("Sun study", 220, ty + 19, F(500, 10), "#111");
      bevel(g, w - 76, ty + 4, 72, 22, true);
      K.text("4:05 PM", w - 40, ty + 19, F(500, 10), "#111", "center");
    },
  },

  // ── Health ──
  {
    id: "screen-watch-water",
    cat: "Health",
    /** A hydration coach on a round watch face, on a wrist beside a glass of water */
    draw(g, K) {
      const { w, h, R } = K;
      // light oak desk
      K.fill(lg(K, 0, 0, w, h, "0 #e2c9a2|1 #c9a77b"));
      g.strokeStyle = "rgba(120,80,40,0.18)";
      g.lineWidth = 1.2;
      for (let i = 0; i < 34; i++) {
        const y0 = R() * h;
        g.beginPath();
        g.moveTo(0, y0);
        g.bezierCurveTo(
          w * 0.35,
          y0 + 18 * R() - 9,
          w * 0.7,
          y0 + 18 * R() - 9,
          w,
          y0 + 12 * R() - 6,
        );
        g.stroke();
      }
      // a glass of water, from above
      const gx = w * 0.86;
      const gy = h * 0.14;
      K.circle(gx + 10, gy + 14, 56, "rgba(90,60,30,0.18)");
      K.circle(
        gx,
        gy,
        54,
        "rgba(220,240,250,0.35)",
        "rgba(255,255,255,0.8)",
        3,
      );
      K.circle(
        gx,
        gy,
        44,
        rg(
          K,
          gx - 12,
          gy - 12,
          4,
          44,
          "0 rgba(255,255,255,0.6)|1 rgba(150,200,225,0.35)",
        ),
      );
      g.strokeStyle = "rgba(255,255,255,0.9)";
      g.lineWidth = 2;
      g.beginPath();
      g.arc(gx, gy, 48, -2.6, -1.6);
      g.stroke();
      // the forearm, with a knit cuff
      const ay = h * 0.3;
      const ah = h * 0.42;
      g.fillStyle = "rgba(80,50,25,0.25)";
      g.beginPath();
      g.ellipse(w * 0.45, ay + ah + 8, w * 0.55, 18, 0, 0, TAU);
      g.fill();
      g.fillStyle = lg(
        K,
        0,
        ay,
        0,
        ay + ah,
        "0 #a8694a|0.25 #d79a76|0.6 #c98a66|1 #8f5538",
      );
      g.beginPath();
      g.moveTo(0, ay - 6);
      g.bezierCurveTo(w * 0.4, ay - 4, w * 0.62, ay + 10, w * 0.75, ay + 8);
      g.bezierCurveTo(w * 0.85, ay + 4, w * 0.95, ay - 8, w + 10, ay - 12);
      g.lineTo(w + 10, ay + ah + 14);
      g.bezierCurveTo(
        w * 0.95,
        ay + ah + 10,
        w * 0.85,
        ay + ah - 2,
        w * 0.75,
        ay + ah - 4,
      );
      g.bezierCurveTo(
        w * 0.6,
        ay + ah - 2,
        w * 0.4,
        ay + ah + 6,
        0,
        ay + ah + 6,
      );
      g.closePath();
      g.fill();
      const cuffW = 92;
      g.fillStyle = lg(
        K,
        0,
        ay - 14,
        0,
        ay + ah + 14,
        "0 #5a6a8a|0.5 #7385a8|1 #46536e",
      );
      K.rr(-10, ay - 16, cuffW + 10, ah + 32, 10);
      g.fill();
      g.strokeStyle = "rgba(30,40,60,0.35)";
      g.lineWidth = 2;
      for (let x = 4; x < cuffW; x += 7) {
        g.beginPath();
        g.moveTo(x, ay - 12);
        g.lineTo(x, ay + ah + 12);
        g.stroke();
      }
      // the strap, woven
      const cx = w * 0.5;
      const cy = ay + ah / 2;
      const sw = 70;
      g.fillStyle = "#6f8c7a";
      g.fillRect(cx - sw / 2, ay - 24, sw, ah + 48);
      g.fillStyle = "rgba(30,50,40,0.25)";
      for (let y = ay - 24; y < ay + ah + 24; y += 4)
        g.fillRect(cx - sw / 2, y, sw, 1.5);
      g.fillStyle = "rgba(255,255,255,0.1)";
      for (let x = cx - sw / 2 + 3; x < cx + sw / 2; x += 6)
        g.fillRect(x, ay - 24, 1, ah + 48);
      // the case and crown
      const r = Math.min(92, ah * 0.62);
      g.shadowColor = "rgba(40,20,10,0.45)";
      g.shadowBlur = 16;
      g.shadowOffsetY = 6;
      K.circle(
        cx,
        cy,
        r,
        lg(
          K,
          cx - r,
          cy - r,
          cx + r,
          cy + r,
          "0 #f4f4f2|0.45 #9a9ea2|0.7 #d7d9db|1 #6c7074",
        ),
      );
      g.shadowColor = "transparent";
      K.box(
        cx + r - 2,
        cy - 16,
        12,
        24,
        3,
        lg(K, 0, cy - 16, 0, cy + 8, "0 #e4e5e6|1 #7a7e82"),
      );
      g.fillStyle = "rgba(0,0,0,0.25)";
      for (let y = cy - 14; y < cy + 6; y += 3) g.fillRect(cx + r + 3, y, 7, 1);
      const sr = r - 10;
      K.circle(cx, cy, sr + 2, "#111");
      K.circle(cx, cy, sr, "#05080c");
      g.save();
      g.beginPath();
      g.arc(cx, cy, sr, 0, TAU);
      g.clip();
      // water filling the lower part of the face
      const lvl = cy + sr * 0.25;
      g.fillStyle = lg(K, 0, lvl, 0, cy + sr, "0 #2f9fe0|1 #0b3a78");
      g.beginPath();
      g.moveTo(cx - sr, lvl);
      for (let x = -sr; x <= sr; x += 4)
        g.lineTo(cx + x, lvl + Math.sin(x / 9) * 3);
      g.lineTo(cx + sr, cy + sr);
      g.lineTo(cx - sr, cy + sr);
      g.closePath();
      g.fill();
      g.fillStyle = "rgba(255,255,255,0.5)";
      for (let i = 0; i < 9; i++)
        K.circle(
          cx - sr * 0.5 + R() * sr,
          lvl + 8 + R() * sr * 0.5,
          0.8 + R() * 1.6,
          "rgba(255,255,255,0.45)",
        );
      g.restore();
      // the progress ring, one dot per glass
      g.lineCap = "round";
      g.lineWidth = 6;
      g.strokeStyle = "#16242e";
      g.beginPath();
      g.arc(cx, cy, sr - 7, 0, TAU);
      g.stroke();
      g.strokeStyle = "#5fd0ff";
      g.beginPath();
      g.arc(cx, cy, sr - 7, -Math.PI / 2, -Math.PI / 2 + TAU * 0.7);
      g.stroke();
      for (let i = 0; i < 8; i++) {
        const a = -Math.PI / 2 + (TAU * i) / 8;
        K.circle(
          cx + Math.cos(a) * (sr - 7),
          cy + Math.sin(a) * (sr - 7),
          1.3,
          i < 6 ? "#e8f8ff" : "#3a5566",
        );
      }
      K.circle(cx - 14, cy - sr * 0.52, 2.5, "#5fd0ff");
      K.text("Tide", cx - 8, cy - sr * 0.52 + 3.5, F(600, 9), "#bfe9ff");
      K.text("1.4 L", cx, cy + 2, F(650, 26, FLEX), "#fff", "center");
      K.text("of 2.0 today", cx, cy + 16, F(500, 8.5), "#cde7f5", "center");
      K.box(cx - 30, cy + sr * 0.48, 60, 15, 7.5, "rgba(255,255,255,0.92)");
      K.text(
        "sip in 15 min",
        cx,
        cy + sr * 0.48 + 10.5,
        F(600, 7.5),
        "#0b3a78",
        "center",
      );
      // glass sheen
      g.fillStyle = lg(
        K,
        cx - sr,
        cy - sr,
        cx,
        cy,
        "0 rgba(255,255,255,0.18)|1 rgba(255,255,255,0)",
      );
      g.beginPath();
      g.arc(cx, cy, sr, Math.PI * 0.95, Math.PI * 1.6);
      g.closePath();
      g.fill();
      // a buzz on the wrist
      g.strokeStyle = "rgba(255,255,255,0.75)";
      g.lineWidth = 2;
      for (const k of [1, 1.18, 1.36]) {
        g.beginPath();
        g.arc(cx, cy, r * k, -0.5, 0.5);
        g.stroke();
        g.beginPath();
        g.arc(cx, cy, r * k, Math.PI - 0.5, Math.PI + 0.5);
        g.stroke();
      }
      K.text("TIDE  .  6 of 8 glasses", 24, h - 18, F(600, 10), "#6b4a2a");
    },
  },

  // ── Culture and society ──
  {
    id: "screen-broadcast-lantern",
    cat: "Culture and society",
    /** A local broadcast monitor of a lantern walk: timecode, lower third, ticker, live captions from the agent */
    draw(g, K) {
      const { w, h, R } = K;
      const hz = h * 0.56;
      K.fill(lg(K, 0, 0, 0, hz, "0 #0e1636|1 #3a2552"));
      // rooftops with lit windows
      let x = -10;
      while (x < w) {
        const bw = 50 + R() * 60;
        const bh = h * (0.16 + R() * 0.2);
        g.fillStyle = "#140f22";
        g.fillRect(x, hz - bh, bw, bh + 10);
        for (let wy = hz - bh + 10; wy < hz - 8; wy += 16) {
          for (let wx = x + 8; wx < x + bw - 10; wx += 14) {
            if (R() < 0.45) {
              g.fillStyle = R() < 0.5 ? "#f0b45a" : "#c78a3a";
              g.fillRect(wx, wy, 6, 8);
            }
          }
        }
        x += bw + 4;
      }
      // the street
      g.fillStyle = lg(K, 0, hz, 0, h, "0 #2a1e30|1 #120c16");
      g.fillRect(0, hz, w, h - hz);
      // strings of bulbs across the street
      for (const [y0, sag] of [
        [h * 0.18, 40],
        [h * 0.3, 30],
      ]) {
        g.strokeStyle = "rgba(20,10,20,0.9)";
        g.lineWidth = 1;
        g.beginPath();
        g.moveTo(0, y0);
        g.quadraticCurveTo(w / 2, y0 + sag * 2, w, y0);
        g.stroke();
        for (let i = 1; i < 18; i++) {
          const t = i / 18;
          const bx = w * t;
          const by =
            (1 - t) ** 2 * y0 +
            2 * (1 - t) * t * (y0 + sag * 2) +
            t * t * y0 +
            5;
          glow(g, K, bx, by, 12, "rgba(255,200,110,0.55)");
          K.circle(bx, by, 2.4, "#fff1c8");
        }
      }
      // lanterns carried over the crowd
      for (let i = 0; i < 12; i++) {
        const lx = 20 + R() * (w - 40);
        const ly = hz - 10 + R() * h * 0.14;
        const s = 0.7 + R() * 0.6;
        K.path(P(lx, ly + 10 * s, lx + 4, ly + 40 * s), "#120c16", 1.5);
        glow(g, K, lx, ly, 30 * s, "rgba(255,140,60,0.45)");
        g.fillStyle = rg(K, lx - 3, ly - 3, 1, 12 * s, "0 #ffe2a0|1 #e06a2a");
        g.beginPath();
        g.ellipse(lx, ly, 10 * s, 12 * s, 0, 0, TAU);
        g.fill();
        g.strokeStyle = "rgba(150,50,20,0.5)";
        g.lineWidth = 0.8;
        for (const k of [-0.5, 0, 0.5]) {
          g.beginPath();
          g.ellipse(lx, ly, Math.abs(k) * 10 * s + 0.1, 12 * s, 0, 0, TAU);
          g.stroke();
        }
      }
      // the crowd, heads and shoulders
      for (let row = 0; row < 3; row++) {
        const y = hz + 34 + row * 26;
        g.fillStyle = ["#2a1a2e", "#1c1222", "#0f0a12"][row];
        for (let px = -10 + row * 9; px < w + 20; px += 22 + R() * 10) {
          const s = 1 + row * 0.25;
          K.circle(px, y - 12 * s, 7 * s, null);
          g.fill();
          K.rr(px - 13 * s, y - 5 * s, 26 * s, 40, 10 * s);
          g.fill();
        }
      }
      // foreground bokeh
      for (let i = 0; i < 10; i++) {
        g.globalAlpha = 0.12 + R() * 0.15;
        K.circle(
          R() * w,
          R() * h * 0.5,
          14 + R() * 26,
          R() < 0.5 ? "#ffcf80" : "#ff8a6a",
        );
      }
      g.globalAlpha = 1;
      // the monitor's overlay: safe area, timecode, REC, channel bug
      g.strokeStyle = "rgba(255,255,255,0.45)";
      g.lineWidth = 1;
      const m = 14;
      for (const [cx, cy, dx, dy] of [
        [m, m, 1, 1],
        [w - m, m, -1, 1],
        [m, h - m, 1, -1],
        [w - m, h - m, -1, -1],
      ]) {
        g.beginPath();
        g.moveTo(cx, cy + dy * 14);
        g.lineTo(cx, cy);
        g.lineTo(cx + dx * 14, cy);
        g.stroke();
      }
      K.box(26, 24, 128, 20, 3, "rgba(0,0,0,0.6)");
      K.circle(38, 34, 4, "#ff3b30");
      K.text("TC 19:42:08:12", 48, 38, F(600, 10, MONO), "#fff");
      K.text(
        "loop7",
        w - 54,
        40,
        F(800, 18),
        "rgba(255,255,255,0.75)",
        "right",
      );
      K.text("LOCAL", w - 26, 40, F(600, 8), "rgba(255,255,255,0.75)", "right");
      // the agent's live caption
      const cy0 = h * 0.5;
      g.font = F(600, 14);
      const cap = "“We started this walk with twelve lanterns.”";
      const cw = g.measureText(cap).width + 28;
      K.box(w / 2 - cw / 2, cy0, cw, 30, 3, "rgba(0,0,0,0.72)");
      K.text(cap, w / 2, cy0 + 20, F(600, 14), "#fff", "center");
      K.box(w / 2 - cw / 2, cy0 - 18, 132, 16, 2, "#ffd23f");
      K.text(
        "CC  RELAY  .  EN > ES",
        w / 2 - cw / 2 + 6,
        cy0 - 6.5,
        F(800, 8.5),
        "#1a1400",
      );
      // lower third
      const ly = h * 0.68;
      K.box(26, ly, 52, 30, 0, "#e3262f");
      K.text("LIVE", 52, ly + 20, F(800, 13), "#fff", "center");
      g.fillStyle = lg(K, 78, 0, 420, 0, "0 #ffffff|1 #e9ecf3");
      g.fillRect(78, ly, 340, 30);
      K.text("Harbour Lantern Walk", 90, ly + 21, F(800, 17), "#141a33");
      g.fillStyle = "#1b2550";
      g.fillRect(26, ly + 30, 392, 20);
      K.text(
        "Night 2  .  3,000 walking to the old pier",
        36,
        ly + 44,
        F(500, 10.5),
        "#e4e9ff",
      );
      // ticker
      const ty = h - 40;
      g.fillStyle = "rgba(8,10,24,0.92)";
      g.fillRect(0, ty, w, 26);
      K.box(10, ty + 4, 50, 18, 2, "#ffd23f");
      K.text("NEXT", 35, ty + 17, F(800, 10), "#1a1400", "center");
      K.text(
        "Choir at the harbour steps 20:30   •   Quay St closed to cars   •   Dry until midnight",
        70,
        ty + 17.5,
        F(600, 10.5),
        "#fff",
      );
      scan(g, 0, 0, w, h, 2, "rgba(0,0,0,0.08)");
    },
  },

  // ── Travel ──
  {
    id: "screen-hud-rain",
    cat: "Travel",
    /** A road-trip agent's HUD on a rainy windscreen at dusk: speed, the next turn, a suggested stop */
    draw(g, K) {
      const { w, h, R } = K;
      const hz = h * 0.48;
      K.fill(lg(K, 0, 0, 0, hz, "0 #2c3850|0.7 #7a6e7e|1 #c4917a"));
      // far hills and trees
      g.fillStyle = "#2a3242";
      g.beginPath();
      g.moveTo(0, hz);
      for (let x = 0; x <= w; x += 16)
        g.lineTo(x, hz - 18 - Math.sin(x / 50) * 8 - R() * 10);
      g.lineTo(w, hz);
      g.fill();
      // wet road
      g.fillStyle = lg(K, 0, hz, 0, h, "0 #3a3c48|1 #16171d");
      g.fillRect(0, hz, w, h - hz);
      const vx = w * 0.5;
      // lane lines in perspective
      g.fillStyle = "rgba(230,230,220,0.7)";
      for (let i = 0; i < 9; i++) {
        const t0 = (i / 9) ** 2;
        const t1 = ((i + 0.5) / 9) ** 2;
        const y0 = hz + (h - hz) * t0;
        const y1 = hz + (h - hz) * t1;
        poly(
          g,
          P(
            vx - 1 + t0 * -40,
            y0,
            vx + 1 + t0 * -40 + t0 * 4,
            y0,
            vx + t1 * -40 + t1 * 8,
            y1,
            vx + t1 * -40 - t1 * 2,
            y1,
          ),
          "rgba(230,230,220,0.6)",
        );
      }
      K.path(P(vx - 6, hz, -w * 0.2, h), "rgba(230,230,220,0.5)", 2);
      K.path(P(vx + 6, hz, w * 1.2, h), "rgba(230,230,220,0.5)", 2);
      // streetlights and tail lights, smeared on the wet road
      for (let i = 0; i < 6; i++) {
        const t = (i + 1) / 7;
        const sx = vx + 30 + t * t * w * 0.6;
        const sy = hz - 30 - t * 80;
        glow(g, K, sx, sy, 10 + t * 30, "rgba(255,170,80,0.6)");
        g.fillStyle = "rgba(255,170,80,0.18)";
        g.fillRect(sx - 2 - t * 3, hz + 4, 4 + t * 6, (h - hz) * t * 0.7);
      }
      for (const [tx, ty, s] of [
        [vx - 18, hz + 14, 1],
        [vx + 40, hz + 8, 0.7],
      ]) {
        for (const d of [-12, 12]) {
          glow(g, K, tx + d * s, ty, 16 * s, "rgba(255,40,40,0.75)");
          K.circle(tx + d * s, ty, 2.5 * s, "#ffd0c0");
          g.fillStyle = "rgba(255,50,50,0.22)";
          g.fillRect(tx + d * s - 2, ty + 4, 4, 60 * s);
        }
      }
      // rain on the glass: drops beaded outside the wiper's sweep
      const wcx = w * 0.32;
      const wcy = h * 1.15;
      const wr = h * 0.95;
      for (let i = 0; i < 260; i++) {
        const x = R() * w;
        const y = R() * h * 0.86;
        const inside = Math.hypot(x - wcx, y - wcy) < wr;
        if (inside && R() > 0.12) continue;
        const r = 1 + R() ** 2 * 4;
        K.circle(x, y, r, "rgba(20,25,35,0.35)");
        K.circle(x - r * 0.25, y - r * 0.3, r * 0.45, "rgba(255,255,255,0.55)");
      }
      // the dashboard and the wheel's rim
      const dy = h * 0.84;
      g.fillStyle = lg(K, 0, dy, 0, h, "0 #1c1d22|1 #0b0b0e");
      g.beginPath();
      g.moveTo(0, dy + 14);
      g.quadraticCurveTo(w / 2, dy - 14, w, dy + 14);
      g.lineTo(w, h);
      g.lineTo(0, h);
      g.fill();
      g.strokeStyle = "#08080a";
      g.lineWidth = 22;
      g.beginPath();
      g.arc(w * 0.3, h + 120, 190, -Math.PI * 0.82, -Math.PI * 0.18);
      g.stroke();
      g.strokeStyle = "rgba(255,255,255,0.08)";
      g.lineWidth = 2;
      g.beginPath();
      g.arc(w * 0.3, h + 120, 199, -Math.PI * 0.8, -Math.PI * 0.2);
      g.stroke();
      // the HUD, projected, with a faint double image
      const hud = "#8dffcf";
      const draw = (o, a) => {
        g.globalAlpha = a;
        const hx = w * 0.3 + o;
        const hy = h * 0.66 + o;
        K.text("62", hx, hy, F(600, 44, FLEX), hud, "right");
        K.text("km/h", hx + 6, hy - 4, F(600, 11), hud);
        K.circle(hx - 92, hy - 16, 13, null, hud, 2);
        K.text("70", hx - 92, hy - 12, F(700, 11), hud, "center");
        // the turn arrow and lane chevrons
        const ax = w * 0.5 + o;
        const ay = h * 0.68 + o;
        K.path(P(ax, ay, ax, ay - 34, ax + 22, ay - 50), hud, 4);
        K.path(P(ax + 12, ay - 52, ax + 24, ay - 51, ax + 22, ay - 39), hud, 4);
        K.text("300 m", ax + 32, ay - 26, F(700, 15), hud);
        K.text("Ferry Rd", ax + 32, ay - 12, F(500, 10), hud);
        for (let i = 0; i < 3; i++) {
          const cy = hz + 60 - i * 16 + o;
          const s = 1 - i * 0.25;
          K.path(
            P(
              vx + 20 - 14 * s,
              cy + 6 * s,
              vx + 20 + 2 * i,
              cy - 2 * s,
              vx + 20 + 14 * s,
              cy + 6 * s,
            ),
            hud,
            2.5 * s,
          );
        }
        // the agent's suggestion
        const px = w * 0.68 + o;
        const py = h * 0.56 + o;
        K.box(px, py, 168, 62, 6, "rgba(141,255,207,0.08)", hud, 1.2);
        K.text("WAYMARK", px + 10, py + 15, F(800, 8.5), hud);
        K.text("Cafe with parking, 4 km.", px + 10, py + 32, F(600, 11), hud);
        K.box(px + 10, py + 40, 44, 15, 3, null, hud, 1.2);
        K.text("Stop", px + 32, py + 51, F(700, 9), hud, "center");
        K.text("Later", px + 80, py + 51, F(600, 9), hud, "center");
        g.globalAlpha = 1;
      };
      g.shadowColor = "rgba(100,255,190,0.8)";
      g.shadowBlur = 8;
      draw(2, 0.18);
      draw(0, 0.92);
      g.shadowBlur = 0;
    },
  },
];
