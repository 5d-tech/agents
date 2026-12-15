// The wall's "ideas" cards: agents for history, philosophy, literature,
// education, spirituality and culture, each a frame from its own scene.
import { BEBAS, INTER, MONO, SERIF } from "../cardkit.js";

const TAU = Math.PI * 2;
const CORM = '"Cormorant Garamond", Georgia, serif';
const CAVEAT = "Caveat, cursive";
const FLEX = '"Roboto Flex", Inter, sans-serif';

// grain: n tiny marks over a rectangle, in one colour
function grain(g, K, n, color, x = 0, y = 0, w = K.w, h = K.h, s = 1.2) {
  g.fillStyle = color;
  for (let i = 0; i < n; i++) {
    g.fillRect(x + K.R() * w, y + K.R() * h, s, s);
  }
}

// a soft glowing dot
function glow(g, K, x, y, r, color, core = "#fff") {
  g.fillStyle = K.rad(x, y, 0, r, [
    [0, color],
    [1, "rgba(0,0,0,0)"],
  ]);
  g.fillRect(x - r, y - r, r * 2, r * 2);
  if (core) K.circle(x, y, r * 0.12, core);
}

// stars on the current fill
function stars(g, K, n, y1, color = "#fff") {
  for (let i = 0; i < n; i++) {
    const r = K.R() ** 3 * 1.6 + 0.3;
    g.globalAlpha = 0.3 + K.R() * 0.7;
    K.circle(K.R() * K.w, K.R() * y1, r, color);
  }
  g.globalAlpha = 1;
}

export default [
  // ── History ──
  {
    id: "idea-time-street",
    cat: "History",
    /** A time-travel guide rebuilding a ruined temple street in glowing lines at dusk */
    draw(g, K) {
      const { w, h, R } = K;
      const hz = h * 0.58;
      K.fill(
        K.lin(0, 0, 0, hz, [
          [0, "#2a1640"],
          [0.55, "#b8475a"],
          [1, "#ffb36b"],
        ]),
      );
      glow(g, K, w * 0.5, hz, 260, "rgba(255,210,140,0.75)", null);
      // the street, in perspective
      g.fillStyle = K.lin(0, hz, 0, h, [
        [0, "#8a4a3a"],
        [1, "#2c1418"],
      ]);
      g.fillRect(0, hz, w, h - hz);
      g.strokeStyle = "rgba(40,14,20,0.55)";
      g.lineWidth = 1.2;
      for (let i = -12; i <= 12; i++) {
        g.beginPath();
        g.moveTo(w / 2 + i * 6, hz);
        g.lineTo(w / 2 + i * 90, h + 40);
        g.stroke();
      }
      for (let j = 1; j < 12; j++) {
        const y = hz + (h - hz) * (j / 11) ** 2;
        g.beginPath();
        g.moveTo(0, y);
        g.lineTo(w, y);
        g.stroke();
      }
      // columns on both sides: ruined (stone) on the left, rebuilt (light) on the right
      const tops = [];
      for (let i = 0; i < 6; i++) {
        const t = 1 - i / 6;
        const s = 0.25 + t * 0.95;
        for (const side of [-1, 1]) {
          const x = w / 2 + side * (60 + 260 * t * t + 30 * t);
          const top = hz - 230 * s;
          const cw = 26 * s;
          const ruined = side < 0 || i === 0;
          const ch = ruined ? 230 * s * (0.35 + R() * 0.45) : 230 * s;
          if (side < 0) {
            g.fillStyle = K.lin(x - cw, 0, x + cw, 0, [
              [0, "#4a2430"],
              [0.6, "#d79a7a"],
              [1, "#6a3440"],
            ]);
            g.fillRect(x - cw / 2, hz + 4 * s - ch, cw, ch);
            g.fillStyle = "#3a1a26";
            g.fillRect(x - cw * 0.7, hz - 4 * s, cw * 1.4, 10 * s);
          } else {
            tops.push([x, top]);
            g.save();
            g.shadowColor = "#7ff3ff";
            g.shadowBlur = 14;
            g.strokeStyle = "rgba(150,250,255,0.95)";
            g.lineWidth = 1.5;
            g.fillStyle = "rgba(120,240,255,0.22)";
            g.fillRect(x - cw / 2, top + 14 * s, cw, 230 * s - 14 * s);
            g.strokeRect(x - cw / 2, top + 14 * s, cw, 230 * s - 14 * s);
            g.strokeRect(x - cw * 0.75, top, cw * 1.5, 14 * s);
            g.strokeRect(x - cw * 0.7, hz - 6 * s, cw * 1.4, 8 * s);
            for (let f = 1; f < 4; f++) {
              g.beginPath();
              g.moveTo(x - cw / 2 + (cw * f) / 4, top + 14 * s);
              g.lineTo(x - cw / 2 + (cw * f) / 4, hz - 6 * s);
              g.stroke();
            }
            g.restore();
          }
        }
      }
      // the rebuilt pediment over the right colonnade
      g.save();
      g.shadowColor = "#7ff3ff";
      g.shadowBlur = 18;
      tops.sort((a, b) => a[0] - b[0]);
      K.path(
        tops.map(([x, y]) => [x, y - 2]),
        "rgba(170,250,255,0.9)",
        3,
      );
      K.path(
        tops.map(([x, y]) => [x, y - 20]),
        "rgba(170,250,255,0.5)",
        1.5,
      );
      g.restore();
      // the guide: a figure with a lantern of light
      const gx = w * 0.43;
      const gy = h * 0.86;
      glow(g, K, gx + 18, gy - 70, 70, "rgba(140,245,255,0.55)");
      g.fillStyle = "#1a0a12";
      g.beginPath();
      g.ellipse(gx, gy - 92, 11, 12, 0, 0, TAU);
      g.fill();
      g.beginPath();
      g.moveTo(gx - 20, gy);
      g.quadraticCurveTo(gx - 22, gy - 70, gx, gy - 78);
      g.quadraticCurveTo(gx + 22, gy - 70, gx + 18, gy);
      g.fill();
      // a beam from the lantern to the colonnade
      g.globalCompositeOperation = "lighter";
      g.fillStyle = K.lin(gx, 0, w, 0, [
        [0, "rgba(120,240,255,0.4)"],
        [1, "rgba(120,240,255,0)"],
      ]);
      g.beginPath();
      g.moveTo(gx + 18, gy - 70);
      g.lineTo(w * 0.95, hz - 220);
      g.lineTo(w * 0.95, hz + 10);
      g.fill();
      g.globalCompositeOperation = "source-over";
      grain(g, K, 900, "rgba(255,230,200,0.12)");
      K.text(
        "ROME · 80 AD",
        w - 24,
        h - 22,
        `400 22px ${BEBAS}`,
        "#bff8ff",
        "right",
      );
      K.text(
        "rebuilding as you walk",
        w - 24,
        h - 48,
        `italic 13px ${SERIF}`,
        "#ffe2c8",
        "right",
      );
    },
  },
  {
    id: "idea-map-restorer",
    cat: "History",
    /** An archive agent re-inking the torn half of an old sea chart with a glowing pen */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill("#1b1410");
      // the parchment
      const px = 34;
      const py = 26;
      const pw = w - 68;
      const ph = h - 52;
      g.save();
      g.shadowColor = "rgba(0,0,0,0.6)";
      g.shadowBlur = 30;
      g.fillStyle = "#e9d3a4";
      g.fillRect(px, py, pw, ph);
      g.restore();
      g.fillStyle = K.rad(w / 2, h / 2, 60, w * 0.6, [
        [0, "rgba(255,240,200,0)"],
        [1, "rgba(120,70,20,0.55)"],
      ]);
      g.fillRect(px, py, pw, ph);
      grain(g, K, 1600, "rgba(110,70,30,0.22)", px, py, pw, ph, 1.6);
      const split = w * 0.52;
      // land masses: a coast that runs through both halves
      const coast = [];
      for (let i = 0; i <= 40; i++) {
        const y = py + (ph * i) / 40;
        coast.push([
          w * 0.36 +
            Math.sin(i * 0.5) * 40 +
            Math.sin(i * 1.7) * 14 +
            (R() - 0.5) * 8 +
            (i > 22 ? (i - 22) * 9 : 0),
          y,
        ]);
      }
      g.beginPath();
      g.moveTo(px, py);
      for (const [x, y] of coast) g.lineTo(x, y);
      g.lineTo(px, py + ph);
      g.closePath();
      g.fillStyle = "rgba(160,110,60,0.35)";
      g.fill();
      // faded side: worn coastline; restored side: crisp teal ink
      g.save();
      g.beginPath();
      g.rect(px, py, split - px, ph);
      g.clip();
      K.path(coast, "rgba(90,60,30,0.45)", 2);
      g.restore();
      // islands
      const isles = [
        [w * 0.68, h * 0.3, 34],
        [w * 0.8, h * 0.62, 22],
        [w * 0.6, h * 0.72, 14],
        [w * 0.24, h * 0.5, 0],
      ];
      // the restored half
      g.save();
      g.beginPath();
      g.rect(split, py, px + pw - split, ph);
      g.clip();
      g.fillStyle = "#f6e6c2";
      g.fillRect(split, py, pw, ph);
      // sea hatching
      g.strokeStyle = "rgba(20,110,120,0.25)";
      g.lineWidth = 1;
      for (let y = py + 6; y < py + ph; y += 7) {
        g.beginPath();
        for (let x = split; x < px + pw; x += 8)
          g.lineTo(x, y + Math.sin(x * 0.08 + y) * 1.5);
        g.stroke();
      }
      g.beginPath();
      g.moveTo(split, py);
      for (const [x, y] of coast) g.lineTo(x, y);
      g.lineTo(split, py + ph);
      g.fillStyle = "#e7c98f";
      g.fill();
      K.path(coast, "#0f6a72", 3);
      for (const [x, y, r] of isles) {
        if (!r) continue;
        g.beginPath();
        for (let a = 0; a <= 24; a++) {
          const rr =
            r *
            (0.85 + 0.12 * Math.sin(a * 0.9 + x) + 0.06 * Math.sin(a * 2.1));
          g.lineTo(
            x + Math.cos((a / 24) * TAU) * rr * 1.3,
            y + Math.sin((a / 24) * TAU) * rr,
          );
        }
        g.closePath();
        g.fillStyle = "#e7c98f";
        g.fill();
        g.strokeStyle = "#0f6a72";
        g.lineWidth = 2.5;
        g.stroke();
      }
      // rhumb lines from a compass rose
      const cx = w * 0.74;
      const cy = h * 0.46;
      g.strokeStyle = "rgba(170,40,40,0.5)";
      g.lineWidth = 0.8;
      for (let a = 0; a < 16; a++) {
        g.beginPath();
        g.moveTo(cx, cy);
        g.lineTo(
          cx + Math.cos((a / 16) * TAU) * 400,
          cy + Math.sin((a / 16) * TAU) * 400,
        );
        g.stroke();
      }
      for (let a = 0; a < 8; a++) {
        const an = (a / 8) * TAU - Math.PI / 2;
        const L = a % 2 ? 26 : 46;
        g.beginPath();
        g.moveTo(cx + Math.cos(an) * L, cy + Math.sin(an) * L);
        g.lineTo(cx + Math.cos(an + 0.35) * 9, cy + Math.sin(an + 0.35) * 9);
        g.lineTo(cx, cy);
        g.closePath();
        g.fillStyle = a % 2 ? "#0f6a72" : "#a82a2a";
        g.fill();
      }
      K.circle(cx, cy, 5, "#f6e6c2", "#0f6a72", 2);
      g.restore();
      // the torn edge between
      g.beginPath();
      g.moveTo(split, py);
      for (let y = py; y <= py + ph; y += 6)
        g.lineTo(split + (R() - 0.5) * 7, y);
      g.strokeStyle = "rgba(90,50,20,0.6)";
      g.lineWidth = 2;
      g.stroke();
      // the glowing pen, mid-stroke on the coast
      const [tx, ty] = coast[17];
      glow(g, K, tx + 4, ty, 60, "rgba(80,255,230,0.7)");
      g.save();
      g.translate(tx + 4, ty);
      g.rotate(-0.9);
      g.fillStyle = K.lin(0, -6, 0, 6, [
        [0, "#fff"],
        [1, "#7ff"],
      ]);
      g.beginPath();
      g.moveTo(0, 0);
      g.lineTo(18, -5);
      g.lineTo(150, -7);
      g.lineTo(150, 7);
      g.lineTo(18, 5);
      g.closePath();
      g.shadowColor = "#4ff";
      g.shadowBlur = 20;
      g.fill();
      g.restore();
      // labels
      K.text(
        "Mare Incognitum",
        w * 0.66,
        h * 0.86,
        `italic 600 18px ${SERIF}`,
        "#0f4a52",
      );
      K.text(
        "Mare Inc",
        w * 0.12,
        h * 0.86,
        `italic 600 18px ${SERIF}`,
        "rgba(90,60,30,0.35)",
      );
      K.box(w * 0.53, py + 12, 168, 24, 12, "rgba(15,106,114,0.92)");
      K.text(
        "restoring · 1592 chart · 63%",
        w * 0.53 + 84,
        py + 28,
        `600 10px ${INTER}`,
        "#e8fffb",
        "center",
      );
    },
  },
  {
    id: "idea-family-tree",
    cat: "History",
    /** A family-history agent growing a golden tree of ancestors, one medallion at a time */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.rad(w / 2, h * 0.45, 20, w * 0.75, [
          [0, "#1f5a46"],
          [1, "#061611"],
        ]),
      );
      grain(g, K, 600, "rgba(200,255,220,0.07)");
      // branches, drawn recursively
      const nodes = [];
      function branch(x, y, ang, len, wd, depth) {
        const x2 = x + Math.cos(ang) * len;
        const y2 = y + Math.sin(ang) * len;
        g.strokeStyle = K.lin(x, y, x2, y2, [
          [0, "#c99a3c"],
          [1, "#f5d27a"],
        ]);
        g.lineWidth = wd;
        g.lineCap = "round";
        g.beginPath();
        g.moveTo(x, y);
        g.quadraticCurveTo(
          x + Math.cos(ang + 0.3) * len * 0.5,
          y + Math.sin(ang + 0.3) * len * 0.5,
          x2,
          y2,
        );
        g.stroke();
        if (depth === 0) {
          nodes.push([x2, y2]);
          return;
        }
        branch(
          x2,
          y2,
          ang - 0.5 - R() * 0.12,
          len * 0.77,
          wd * 0.62,
          depth - 1,
        );
        branch(
          x2,
          y2,
          ang + 0.5 + R() * 0.12,
          len * 0.77,
          wd * 0.62,
          depth - 1,
        );
        if (depth >= 2) nodes.push([x2, y2, depth]);
      }
      g.save();
      g.shadowColor = "rgba(255,200,90,0.6)";
      g.shadowBlur = 12;
      branch(w / 2, h + 10, -Math.PI / 2, h * 0.3, 30, 4);
      g.restore();
      // roots
      g.strokeStyle = "rgba(201,154,60,0.5)";
      g.lineWidth = 3;
      // medallions
      nodes.forEach(([x, y, d], i) => {
        const r = d ? 7 + d * 2 : 11;
        const lit = i % 7 !== 3;
        if (lit) glow(g, K, x, y, r * 3.2, "rgba(255,210,110,0.45)", null);
        K.circle(x, y, r + 2.5, lit ? "#f5d27a" : "rgba(245,210,122,0.25)");
        K.circle(x, y, r, lit ? "#2a1a10" : "#0c2219");
        if (lit) {
          // a silhouette bust
          g.fillStyle = "#e9c27a";
          g.beginPath();
          g.arc(x, y - r * 0.2, r * 0.34, 0, TAU);
          g.fill();
          g.beginPath();
          g.ellipse(x, y + r * 0.62, r * 0.6, r * 0.42, 0, Math.PI, 0);
          g.fill();
        } else {
          K.text(
            "?",
            x,
            y + 4,
            `700 ${r}px ${SERIF}`,
            "rgba(245,210,122,0.6)",
            "center",
          );
        }
      });
      // the newly found one, with the agent's spark
      const [nx, ny] = nodes[5];
      g.strokeStyle = "#fff6d0";
      g.lineWidth = 1.5;
      g.setLineDash([3, 4]);
      K.circle(nx, ny, 26, null, "#fff6d0", 1.5);
      g.setLineDash([]);
      K.box(
        nx + 30,
        ny - 30,
        150,
        46,
        6,
        "rgba(10,30,22,0.88)",
        "rgba(245,210,122,0.7)",
      );
      K.text(
        "Agnes Marlow",
        nx + 40,
        ny - 12,
        `italic 600 15px ${SERIF}`,
        "#ffe7a8",
      );
      K.text(
        "b. 1871 · found in a ship list",
        nx + 40,
        ny + 5,
        `500 9px ${INTER}`,
        "#bfd8c8",
      );
      K.text("Rootwise", 24, h - 22, `italic 600 20px ${SERIF}`, "#f5d27a");
    },
  },
  {
    id: "idea-wreck-sonar",
    cat: "History",
    /** An underwater-archaeology agent sweeping sonar over a sunken ship and tagging finds */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill("#010d0b");
      const cx = w / 2;
      const cy = h * 0.52;
      // sonar return field: amber speckle, denser on the wreck
      g.save();
      g.translate(cx, cy);
      g.rotate(-0.25);
      // hull silhouette
      const hull = new Path2D();
      hull.moveTo(-210, 0);
      hull.quadraticCurveTo(-170, -62, 0, -66);
      hull.quadraticCurveTo(190, -62, 230, -6);
      hull.quadraticCurveTo(200, 58, 0, 62);
      hull.quadraticCurveTo(-180, 58, -210, 0);
      g.fillStyle = K.rad(0, 0, 10, 240, [
        [0, "rgba(255,190,80,0.85)"],
        [0.7, "rgba(255,130,40,0.5)"],
        [1, "rgba(255,90,20,0.1)"],
      ]);
      g.fill(hull);
      // ribs
      g.strokeStyle = "rgba(255,230,160,0.8)";
      g.lineWidth = 2;
      for (let x = -170; x <= 190; x += 22) {
        g.beginPath();
        g.moveTo(x, -56 + Math.abs(x) * 0.04);
        g.lineTo(x + 4, 56 - Math.abs(x) * 0.04);
        g.stroke();
      }
      g.lineWidth = 4;
      g.beginPath();
      g.moveTo(-200, 0);
      g.lineTo(225, -4);
      g.stroke();
      // the mast, fallen
      g.lineWidth = 6;
      g.strokeStyle = "rgba(255,240,190,0.9)";
      g.beginPath();
      g.moveTo(-20, -10);
      g.lineTo(80, -150);
      g.stroke();
      // acoustic shadow
      g.fillStyle = "rgba(0,0,0,0.75)";
      g.beginPath();
      g.moveTo(-200, 40);
      g.quadraticCurveTo(0, 150, 230, 30);
      g.lineTo(230, 60);
      g.quadraticCurveTo(0, 190, -200, 60);
      g.fill();
      g.restore();
      // speckle everywhere
      for (let i = 0; i < 2200; i++) {
        const x = R() * w;
        const y = R() * h;
        g.fillStyle = `rgba(255,${150 + R() * 80},60,${R() * 0.35})`;
        g.fillRect(x, y, 1.6, 1.6);
      }
      // sweep
      const ang = -0.7;
      g.globalCompositeOperation = "lighter";
      for (let i = 0; i < 30; i++) {
        g.fillStyle = `rgba(60,255,190,${0.02 * (1 - i / 30)})`;
        g.beginPath();
        g.moveTo(cx, cy);
        g.arc(cx, cy, 520, ang - i * 0.03, ang);
        g.fill();
      }
      g.globalCompositeOperation = "source-over";
      g.strokeStyle = "#5fffc8";
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(cx, cy);
      g.lineTo(cx + Math.cos(ang) * 600, cy + Math.sin(ang) * 600);
      g.stroke();
      // range rings
      g.strokeStyle = "rgba(95,255,200,0.25)";
      g.lineWidth = 1;
      for (let r = 60; r < 600; r += 70)
        K.circle(cx, cy, r, null, "rgba(95,255,200,0.22)", 1);
      // tags
      const tags = [
        [cx - 120, cy + 30, "amphorae ×14"],
        [cx + 150, cy - 70, "bronze bell?"],
        [cx + 40, cy - 120, "mast step"],
      ];
      for (const [x, y, t] of tags) {
        K.circle(x, y, 7, null, "#5fffc8", 2);
        K.path(
          [
            [x + 6, y - 6],
            [x + 26, y - 26],
            [x + 34 + t.length * 6, y - 26],
          ],
          "#5fffc8",
          1.2,
        );
        K.text(t, x + 30, y - 31, `500 11px ${MONO}`, "#c8ffe9");
      }
      K.text(
        "DEPTH 41 M  ·  SWEEP 3/12",
        22,
        30,
        `400 18px ${BEBAS}`,
        "#5fffc8",
      );
      K.text(
        "Fathom",
        w - 22,
        h - 20,
        `italic 600 18px ${SERIF}`,
        "#ffcf80",
        "right",
      );
    },
  },
  // ── Philosophy ──
  {
    id: "idea-socratic-lights",
    cat: "Philosophy",
    /** A Socratic dialogue agent: two voices as lights whose words braid and meet in the dark */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill("#05040a");
      const ly = h * 0.5;
      const A = [w * 0.16, ly];
      const B = [w * 0.84, ly];
      g.globalCompositeOperation = "lighter";
      // braided ribbons of speech
      for (let k = 0; k < 26; k++) {
        const from = k % 2 ? A : B;
        const to = k % 2 ? B : A;
        const col = k % 2 ? "255,170,70" : "90,170,255";
        const amp = 30 + k * 4;
        const ph = R() * TAU;
        g.strokeStyle = `rgba(${col},${0.08 + R() * 0.12})`;
        g.lineWidth = 1 + R() * 2.5;
        g.beginPath();
        for (let i = 0; i <= 80; i++) {
          const t = i / 80;
          const x = from[0] + (to[0] - from[0]) * t;
          const env = Math.sin(t * Math.PI);
          const y =
            ly + Math.sin(t * 9 + ph) * amp * env * (k % 2 ? 1 : -1) * 0.6;
          i ? g.lineTo(x, y) : g.moveTo(x, y);
        }
        g.stroke();
      }
      glow(g, K, A[0], A[1], 150, "rgba(255,150,50,0.6)", null);
      glow(g, K, B[0], B[1], 150, "rgba(70,150,255,0.6)", null);
      glow(g, K, w / 2, ly, 90, "rgba(255,255,255,0.35)", null);
      g.globalCompositeOperation = "source-over";
      K.circle(
        A[0],
        A[1],
        28,
        K.rad(A[0] - 8, A[1] - 8, 2, 30, [
          [0, "#fff8e8"],
          [1, "#ffa040"],
        ]),
      );
      K.circle(
        B[0],
        B[1],
        28,
        K.rad(B[0] - 8, B[1] - 8, 2, 30, [
          [0, "#eef6ff"],
          [1, "#4a8cff"],
        ]),
      );
      // the words, as light on the ribbons
      g.save();
      g.shadowBlur = 12;
      g.shadowColor = "#ffb060";
      K.text(
        "But what is justice, really?",
        w * 0.24,
        ly - 92,
        `italic 400 22px ${CORM}`,
        "#ffd3a0",
      );
      g.shadowColor = "#6aa8ff";
      K.text(
        "Then is it only what the strong say?",
        w * 0.78,
        ly + 108,
        `italic 400 22px ${CORM}`,
        "#bcd8ff",
        "right",
      );
      g.restore();
      K.text(
        "ROUND 4 OF THE QUESTION",
        w / 2,
        h - 26,
        `500 10px ${INTER}`,
        "rgba(255,255,255,0.45)",
        "center",
      );
      g.letterSpacing = "0px";
    },
  },
  {
    id: "idea-trolley-diorama",
    cat: "Philosophy",
    /** A thought-experiment sandbox: a tabletop diorama of a forked track, with a lever and votes */
    draw(g, K) {
      const { w, h } = K;
      K.fill(
        K.lin(0, 0, 0, h, [
          [0, "#fbe7d6"],
          [1, "#f2c3b0"],
        ]),
      );
      const iso = (x, y, z = 0) => [
        w * 0.44 + (x - y) * 0.87,
        h * 0.56 + (x + y) * 0.5 - z,
      ];
      const poly = (pts, fill, stroke) => {
        K.path(
          pts.map((p) => iso(...p)),
          stroke || null,
          1.5,
          true,
          fill,
        );
      };
      // the slab
      const S = 175;
      const T = 26;
      poly(
        [
          [-S, -S, 0],
          [S, -S, 0],
          [S, S, 0],
          [-S, S, 0],
        ],
        "#9fd7a6",
      );
      poly(
        [
          [-S, S, 0],
          [S, S, 0],
          [S, S, -T],
          [-S, S, -T],
        ],
        "#6aa874",
      );
      poly(
        [
          [S, -S, 0],
          [S, S, 0],
          [S, S, -T],
          [S, -S, -T],
        ],
        "#4e8c5a",
      );
      // shadow under the slab
      g.fillStyle = "rgba(120,50,40,0.18)";
      g.beginPath();
      g.ellipse(w / 2 + 20, iso(S, S)[1] + 40, 300, 30, 0, 0, TAU);
      g.fill();
      // tracks: trunk then fork
      const track = (pts, col) => {
        for (const off of [-9, 9]) {
          K.path(
            pts.map(([x, y]) => iso(x + off * 0.7, y - off * 0.7, 1)),
            col,
            3,
          );
        }
        for (let i = 0; i < pts.length - 1; i++) {
          const [x0, y0] = pts[i];
          const [x1, y1] = pts[i + 1];
          for (let t = 0; t < 1; t += 0.14) {
            const x = x0 + (x1 - x0) * t;
            const y = y0 + (y1 - y0) * t;
            K.path(
              [iso(x - 14, y + 14, 0.5), iso(x + 14, y - 14, 0.5)],
              "#8a5a3a",
              4,
            );
          }
        }
        for (const off of [-9, 9]) {
          K.path(
            pts.map(([x, y]) => iso(x + off * 0.7, y - off * 0.7, 1)),
            col,
            3,
          );
        }
      };
      track(
        [
          [-S, 30],
          [-30, 30],
        ],
        "#5a5f6a",
      );
      track(
        [
          [-30, 30],
          [60, -40],
          [S, -60],
        ],
        "#ef5b5b",
      );
      track(
        [
          [-30, 30],
          [60, 110],
          [S, 140],
        ],
        "#5a5f6a",
      );
      // the cart
      const box3 = (x, y, z, a, b, c, top, left, right) => {
        poly(
          [
            [x, y, z + c],
            [x + a, y, z + c],
            [x + a, y + b, z + c],
            [x, y + b, z + c],
          ],
          top,
        );
        poly(
          [
            [x, y + b, z],
            [x + a, y + b, z],
            [x + a, y + b, z + c],
            [x, y + b, z + c],
          ],
          left,
        );
        poly(
          [
            [x + a, y, z],
            [x + a, y + b, z],
            [x + a, y + b, z + c],
            [x + a, y, z + c],
          ],
          right,
        );
      };
      box3(-150, 14, 4, 60, 34, 34, "#ffd66b", "#e6a93a", "#c9861f");
      // little blocks waiting on both branches
      box3(150, -86, 0, 22, 22, 24, "#b9a6ff", "#8c78e0", "#6f5bc4");
      for (let i = 0; i < 5; i++)
        box3(
          110 + i * 22,
          110 + i * 10,
          0,
          18,
          18,
          18,
          "#7fd0ff",
          "#4aa6dd",
          "#2f86bd",
        );
      // trees
      for (const [x, y] of [
        [-160, -150],
        [-100, -170],
        [150, -170],
        [-170, 160],
      ]) {
        const [tx, ty] = iso(x, y, 0);
        K.path(
          [
            [tx, ty],
            [tx, ty - 14],
          ],
          "#7a5030",
          4,
        );
        K.circle(tx, ty - 28, 16, "#4e9a5e");
        K.circle(tx - 4, ty - 32, 8, "#7cc488");
      }
      // the lever
      const [lx, ly] = iso(-50, 80, 0);
      K.box(lx - 9, ly - 6, 18, 10, 3, "#3a3f4a");
      K.path(
        [
          [lx, ly - 2],
          [lx + 22, ly - 44],
        ],
        "#3a3f4a",
        4,
      );
      K.circle(lx + 22, ly - 44, 7, "#ef5b5b");
      // the agent's question, as a hanging card with a string
      const qx = w - 140;
      const qy = 214;
      g.save();
      g.shadowColor = "rgba(100,40,30,0.25)";
      g.shadowBlur = 16;
      g.shadowOffsetY = 6;
      K.box(qx - 118, qy - 200, 236, 80, 12, "#fffdf8");
      g.restore();
      K.text(
        "Pull the lever?",
        qx,
        qy - 168,
        `700 22px ${SERIF}`,
        "#2a1f2a",
        "center",
      );
      // the votes bar
      K.box(qx - 96, qy - 150, 192, 12, 6, "#e9e1ea");
      K.box(qx - 96, qy - 150, 192 * 0.62, 12, 6, "#ef5b5b");
      K.text(
        "62% yes · now: what if you had to push?",
        qx,
        qy - 126,
        `500 9.5px ${INTER}`,
        "#7a6a74",
        "center",
      );
      K.text("Gedanken", 24, h - 22, `800 15px ${INTER}`, "#7a3a3a");
    },
  },
  {
    id: "idea-cave-shadows",
    cat: "Philosophy",
    /** A philosophy guide casting shapes on a firelit cave wall, then turning you toward the light */
    draw(g, K) {
      const { w, h, R } = K;
      // the wall: deep orange, flickering
      K.fill(
        K.rad(w * 0.45, h * 0.7, 30, w * 0.8, [
          [0, "#ffb04a"],
          [0.45, "#d0561e"],
          [1, "#3a0e08"],
        ]),
      );
      // rock texture
      for (let i = 0; i < 70; i++) {
        g.fillStyle = `rgba(60,10,0,${0.05 + R() * 0.1})`;
        g.beginPath();
        g.ellipse(
          R() * w,
          R() * h,
          20 + R() * 60,
          8 + R() * 20,
          R() * 3,
          0,
          TAU,
        );
        g.fill();
      }
      // the shadows on the wall: a horse, a tree, a bird, as cut shapes
      g.fillStyle = "rgba(40,6,0,0.82)";
      // horse-ish
      g.save();
      g.translate(w * 0.3, h * 0.42);
      g.beginPath();
      g.moveTo(-70, 10);
      g.quadraticCurveTo(-40, -30, 20, -20);
      g.lineTo(40, -60);
      g.quadraticCurveTo(62, -66, 70, -48);
      g.lineTo(52, -36);
      g.quadraticCurveTo(46, 0, 40, 20);
      g.lineTo(44, 70);
      g.lineTo(34, 70);
      g.lineTo(26, 26);
      g.lineTo(-40, 28);
      g.lineTo(-46, 70);
      g.lineTo(-56, 70);
      g.lineTo(-58, 24);
      g.quadraticCurveTo(-90, 30, -96, 60);
      g.quadraticCurveTo(-96, 20, -70, 10);
      g.fill();
      g.restore();
      // tree
      g.save();
      g.translate(w * 0.62, h * 0.48);
      g.fillRect(-6, -10, 12, 80);
      for (let i = 0; i < 7; i++) {
        g.beginPath();
        g.arc(-30 + R() * 60, -40 - R() * 60, 26 + R() * 16, 0, TAU);
        g.fill();
      }
      g.restore();
      // bird
      g.save();
      g.translate(w * 0.82, h * 0.22);
      g.beginPath();
      g.moveTo(-40, 0);
      g.quadraticCurveTo(-18, -24, 0, 4);
      g.quadraticCurveTo(18, -24, 40, 0);
      g.quadraticCurveTo(14, -6, 0, 14);
      g.quadraticCurveTo(-14, -6, -40, 0);
      g.fill();
      g.restore();
      // the floor and the seated person, foreground silhouette
      g.fillStyle = "#120402";
      g.beginPath();
      g.moveTo(0, h * 0.86);
      g.quadraticCurveTo(w * 0.5, h * 0.8, w, h * 0.88);
      g.lineTo(w, h);
      g.lineTo(0, h);
      g.fill();
      g.beginPath();
      g.arc(w * 0.18, h * 0.66, 20, 0, TAU);
      g.fill();
      g.beginPath();
      g.moveTo(w * 0.1, h);
      g.quadraticCurveTo(w * 0.1, h * 0.72, w * 0.18, h * 0.72);
      g.quadraticCurveTo(w * 0.27, h * 0.72, w * 0.27, h);
      g.fill();
      // the guide's hands of light making the shapes
      g.globalCompositeOperation = "lighter";
      glow(g, K, w * 0.92, h * 0.9, 160, "rgba(255,240,180,0.6)", null);
      g.globalCompositeOperation = "source-over";
      // a turn-around hint, in chalk on the wall
      g.strokeStyle = "#fff1d6";
      g.lineWidth = 2.5;
      g.lineCap = "round";
      g.beginPath();
      g.moveTo(w * 0.42, h * 0.78);
      g.quadraticCurveTo(w * 0.7, h * 0.66, w * 0.86, h * 0.8);
      g.stroke();
      K.path(
        [
          [w * 0.86, h * 0.8],
          [w * 0.84, h * 0.72],
        ],
        "#fff1d6",
        2.5,
      );
      K.path(
        [
          [w * 0.86, h * 0.8],
          [w * 0.78, h * 0.8],
        ],
        "#fff1d6",
        2.5,
      );
      K.text(
        "now turn around",
        w * 0.5,
        h * 0.7,
        `600 24px ${CAVEAT}`,
        "#fff1d6",
      );
      K.text(
        "THE CAVE · a walk-through",
        24,
        32,
        `400 18px ${BEBAS}`,
        "rgba(255,240,210,0.85)",
      );
    },
  },
  {
    id: "idea-argument-blueprint",
    cat: "Philosophy",
    /** An argument-mapping agent drafting claims and objections as a blueprint */
    draw(g, K) {
      const { w, h } = K;
      K.fill("#0d3b8a");
      g.fillStyle = K.rad(w / 2, h / 2, 50, w * 0.7, [
        [0, "rgba(40,110,210,0.6)"],
        [1, "rgba(0,10,50,0.5)"],
      ]);
      g.fillRect(0, 0, w, h);
      g.strokeStyle = "rgba(180,220,255,0.12)";
      g.lineWidth = 1;
      for (let x = 0; x < w; x += 16)
        K.path(
          [
            [x, 0],
            [x, h],
          ],
          "rgba(180,220,255,0.1)",
          1,
        );
      for (let y = 0; y < h; y += 16)
        K.path(
          [
            [0, y],
            [w, y],
          ],
          "rgba(180,220,255,0.1)",
          1,
        );
      for (let x = 0; x < w; x += 80)
        K.path(
          [
            [x, 0],
            [x, h],
          ],
          "rgba(180,220,255,0.2)",
          1,
        );
      for (let y = 0; y < h; y += 80)
        K.path(
          [
            [0, y],
            [w, y],
          ],
          "rgba(180,220,255,0.2)",
          1,
        );
      const ink = "#eaf4ff";
      const N = {
        c: [w * 0.5, h * 0.2, 150, "CLAIM", "Free will is real"],
        a: [w * 0.2, h * 0.55, 116, "SUPPORT", "We feel choice"],
        b: [w * 0.5, h * 0.6, 116, "OBJECTION", "Brains are causal"],
        d: [w * 0.8, h * 0.55, 116, "SUPPORT", "Praise needs it"],
        e: [w * 0.5, h * 0.88, 130, "REPLY", "Causes can be ours"],
      };
      const link = (p, q, col, dash) => {
        g.setLineDash(dash ? [6, 5] : []);
        K.path(
          [
            [N[p][0], N[p][1]],
            [N[q][0], N[q][1]],
          ],
          col,
          2.5,
        );
        g.setLineDash([]);
      };
      link("a", "c", "#7dffb0");
      link("d", "c", "#7dffb0");
      link("b", "c", "#ff7a6a");
      link("e", "b", "#ffd36a", true);
      for (const [k, [x, y, bw, tag, txt]] of Object.entries(N)) {
        const col =
          tag === "OBJECTION"
            ? "#ff7a6a"
            : tag === "CLAIM"
              ? ink
              : tag === "REPLY"
                ? "#ffd36a"
                : "#7dffb0";
        const bh = k === "c" ? 56 : 44;
        K.box(x - bw / 2, y - bh / 2, bw, bh, 2, "#0d3b8a", col, 2);
        K.path(
          [
            [x - bw / 2 + 4, y - bh / 2 + 4],
            [x - bw / 2 + 12, y - bh / 2 + 4],
          ],
          col,
          1,
        );
        K.text(tag, x, y - bh / 2 + 14, `500 8px ${MONO}`, col, "center");
        K.text(
          txt,
          x,
          y + (k === "c" ? 14 : 10),
          `${k === "c" ? 22 : 15}px ${CAVEAT}`,
          ink,
          "center",
        );
      }
      // dimension marks and a drafting compass arc
      g.strokeStyle = "rgba(234,244,255,0.6)";
      g.lineWidth = 1;
      g.beginPath();
      g.arc(N.c[0], N.c[1], 150, 0.45, 2.7);
      g.setLineDash([2, 4]);
      g.stroke();
      g.setLineDash([]);
      // the agent's pencil cursor, drafting the reply
      const [ex, ey] = [N.e[0] + 70, N.e[1] - 18];
      glow(g, K, ex, ey, 40, "rgba(255,220,120,0.6)", null);
      g.save();
      g.translate(ex, ey);
      g.rotate(-0.7);
      K.box(0, -5, 70, 10, 2, "#ffd36a");
      g.fillStyle = "#f6e0b8";
      g.beginPath();
      g.moveTo(0, -5);
      g.lineTo(-14, 0);
      g.lineTo(0, 5);
      g.fill();
      g.restore();
      // title block
      K.box(w - 170, h - 54, 158, 42, 0, null, "rgba(234,244,255,0.7)", 1);
      K.text("DIALECTIC WORKS", w - 162, h - 37, `500 9px ${MONO}`, ink);
      K.text(
        "SHEET 2 / ARG-07",
        w - 162,
        h - 22,
        `500 9px ${MONO}`,
        "rgba(234,244,255,0.6)",
      );
    },
  },
  // ── Literature ──
  {
    id: "idea-poem-wall",
    cat: "Literature",
    /** A poetry agent projecting a poem onto a brick wall at night, letters still flying into place */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill("#160f2a");
      // bricks
      const bh = 22;
      for (let row = 0; row * bh < h + bh; row++) {
        const off = row % 2 ? 0 : 24;
        for (let x = -off; x < w; x += 48) {
          const v = 30 + R() * 22;
          g.fillStyle = `rgb(${v + 14},${v * 0.6},${v + 26})`;
          g.fillRect(x + 2, row * bh + 2, 44, bh - 4);
        }
      }
      // the projector's cone of light from the bottom right
      const px = w + 20;
      const py = h + 30;
      g.globalCompositeOperation = "lighter";
      g.fillStyle = K.rad(px, py, 40, w * 1.05, [
        [0, "rgba(255,190,230,0.5)"],
        [0.7, "rgba(255,150,200,0.12)"],
        [1, "rgba(255,150,200,0)"],
      ]);
      g.beginPath();
      g.moveTo(px, py);
      g.lineTo(-40, h * 0.06);
      g.lineTo(-40, h * 0.84);
      g.closePath();
      g.fill();
      g.globalCompositeOperation = "source-over";
      // the poem, set big
      g.save();
      g.shadowColor = "rgba(255,120,190,0.9)";
      g.shadowBlur = 18;
      K.text(
        "the sea keeps",
        40,
        h * 0.3,
        `italic 500 64px ${CORM}`,
        "#fff2f8",
      );
      K.text("every name", 96, h * 0.5, `italic 500 64px ${CORM}`, "#fff2f8");
      K.text("we give it", 40, h * 0.7, `italic 500 64px ${CORM}`, "#fff2f8");
      g.restore();
      // letters still flying in, with trails
      const fly = [
        ["—", 330, h * 0.7, 0],
        ["a", 400, h * 0.62, 1],
        ["n", 470, h * 0.5, 2],
        ["d", 540, h * 0.36, 3],
      ];
      for (const [ch, x, y, i] of fly) {
        g.strokeStyle = `rgba(255,190,225,${0.5 - i * 0.08})`;
        g.lineWidth = 2;
        g.beginPath();
        g.moveTo(x, y);
        g.quadraticCurveTo(x + 60, y + 40, w - 40, h - 30);
        g.stroke();
        g.save();
        g.translate(x, y);
        g.rotate(-0.3 + i * 0.25);
        g.shadowColor = "#ff8ad0";
        g.shadowBlur = 14;
        K.text(
          ch,
          0,
          0,
          `italic 500 ${54 - i * 6}px ${CORM}`,
          "#ffd4ec",
          "center",
        );
        g.restore();
      }
      // a typesetting guide line
      g.setLineDash([4, 6]);
      K.path(
        [
          [30, h * 0.5 + 8],
          [w * 0.6, h * 0.5 + 8],
        ],
        "rgba(140,240,255,0.6)",
        1,
      );
      g.setLineDash([]);
      K.text(
        "kern +12  ·  stanza 1",
        40,
        h * 0.5 + 24,
        `500 10px ${MONO}`,
        "#9feeff",
      );
      K.text("WALLVERSE", w - 24, 34, `400 20px ${BEBAS}`, "#ff9ad6", "right");
    },
  },
  {
    id: "idea-book-burst",
    cat: "Literature",
    /** A book-club agent opening a pop-up book whose chapters rise as paper scenes */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.lin(0, 0, 0, h, [
          [0, "#ffd6b8"],
          [0.6, "#ff9fae"],
          [1, "#c46a9a"],
        ]),
      );
      const paper = (pts, col, sh = 10) => {
        g.save();
        g.shadowColor = "rgba(80,20,50,0.35)";
        g.shadowBlur = sh;
        g.shadowOffsetY = 4;
        K.path(pts, null, 1, true, col);
        g.restore();
      };
      // the moon and stars behind
      K.circle(w * 0.78, h * 0.2, 34, "#fff6e0");
      K.circle(w * 0.8, h * 0.18, 30, "#ffd6b8");
      for (let i = 0; i < 18; i++) {
        const x = w * 0.15 + R() * w * 0.7;
        const y = 20 + R() * h * 0.3;
        K.circle(x, y, 1.5 + R() * 2, "#fffaf0");
      }
      const by = h * 0.8;
      // layers, back to front
      paper(
        [
          [w * 0.12, by],
          [w * 0.28, h * 0.3],
          [w * 0.4, h * 0.46],
          [w * 0.52, h * 0.2],
          [w * 0.7, h * 0.5],
          [w * 0.88, by],
        ],
        "#7c5ab8",
      );
      // a castle
      const cx = w * 0.52;
      paper(
        [
          [cx - 60, by],
          [cx - 60, h * 0.4],
          [cx - 48, h * 0.4],
          [cx - 48, h * 0.34],
          [cx - 36, h * 0.34],
          [cx - 36, h * 0.4],
          [cx - 20, h * 0.4],
          [cx - 20, h * 0.22],
          [cx - 6, h * 0.12],
          [cx + 8, h * 0.22],
          [cx + 8, h * 0.4],
          [cx + 30, h * 0.4],
          [cx + 30, h * 0.3],
          [cx + 44, h * 0.3],
          [cx + 44, by],
        ],
        "#f4e3ff",
      );
      for (const [x, y] of [
        [cx - 12, h * 0.3],
        [cx - 44, h * 0.48],
        [cx + 34, h * 0.4],
      ])
        K.box(x, y, 8, 12, 4, "#ffcf5a");
      paper(
        [
          [w * 0.14, by],
          [w * 0.22, h * 0.52],
          [w * 0.36, h * 0.62],
          [w * 0.42, by],
        ],
        "#3f8f86",
      );
      paper(
        [
          [w * 0.6, by],
          [w * 0.7, h * 0.58],
          [w * 0.8, h * 0.5],
          [w * 0.88, by],
        ],
        "#2f6f8f",
      );
      // waves with a tiny ship
      const waves = [];
      for (let x = w * 0.1; x <= w * 0.9; x += 10)
        waves.push([x, h * 0.7 + Math.sin(x * 0.06) * 6]);
      waves.push([w * 0.9, by], [w * 0.1, by]);
      paper(waves, "#3aa6d8");
      const sx = w * 0.3;
      const sy = h * 0.68;
      paper(
        [
          [sx - 30, sy],
          [sx + 30, sy],
          [sx + 20, sy + 12],
          [sx - 20, sy + 12],
        ],
        "#8a4a2a",
        6,
      );
      paper(
        [
          [sx, sy - 2],
          [sx, sy - 52],
          [sx + 28, sy - 8],
        ],
        "#fffaf0",
        6,
      );
      paper(
        [
          [sx - 3, sy - 2],
          [sx - 3, sy - 42],
          [sx - 26, sy - 6],
        ],
        "#ffe8c8",
        6,
      );
      // birds
      for (const [x, y] of [
        [w * 0.2, h * 0.24],
        [w * 0.26, h * 0.18],
        [w * 0.66, h * 0.32],
      ]) {
        K.path(
          [
            [x - 8, y],
            [x, y + 4],
            [x + 8, y],
          ],
          "#5a2a5a",
          2,
        );
      }
      // the book
      g.save();
      g.shadowColor = "rgba(60,10,40,0.5)";
      g.shadowBlur = 20;
      g.fillStyle = "#6a1f3f";
      g.beginPath();
      g.moveTo(w * 0.04, by + 10);
      g.lineTo(w * 0.5, by + 30);
      g.lineTo(w * 0.96, by + 10);
      g.lineTo(w * 0.98, h + 10);
      g.lineTo(w * 0.02, h + 10);
      g.fill();
      g.restore();
      g.fillStyle = "#fff8ee";
      g.beginPath();
      g.moveTo(w * 0.06, by);
      g.quadraticCurveTo(w * 0.3, by - 10, w * 0.5, by + 18);
      g.quadraticCurveTo(w * 0.7, by - 10, w * 0.94, by);
      g.lineTo(w * 0.95, h + 10);
      g.lineTo(w * 0.05, h + 10);
      g.fill();
      K.path(
        [
          [w * 0.5, by + 18],
          [w * 0.5, h + 10],
        ],
        "rgba(120,60,80,0.4)",
        2,
      );
      K.lines(w * 0.1, by + 22, w * 0.34, 4, 9, "rgba(90,50,70,0.3)", 2.5);
      K.lines(w * 0.56, by + 22, w * 0.34, 4, 9, "rgba(90,50,70,0.3)", 2.5);
      // the club's next-question card
      K.box(18, 18, 200, 44, 22, "rgba(255,255,255,0.88)");
      K.circle(40, 40, 12, "#c43a7a");
      K.text(
        "Ch. 7 · Why did she sail?",
        60,
        37,
        `700 12px ${INTER}`,
        "#3a1030",
      );
      K.text("4 readers answering", 60, 52, `500 10px ${INTER}`, "#8a5a7a");
    },
  },
  {
    id: "idea-manuscript-margins",
    cat: "Literature",
    /** A writing coach marking up a manuscript page with violet handwriting and arrows */
    draw(g, K) {
      const { w, h } = K;
      K.fill("#2b2622");
      // the desk light
      g.fillStyle = K.rad(w * 0.3, h * 0.2, 40, w, [
        [0, "rgba(255,230,190,0.35)"],
        [1, "rgba(0,0,0,0)"],
      ]);
      g.fillRect(0, 0, w, h);
      // the page, tilted
      g.save();
      g.translate(w * 0.5, h * 0.52);
      g.rotate(-0.06);
      g.shadowColor = "rgba(0,0,0,0.55)";
      g.shadowBlur = 30;
      g.shadowOffsetY = 10;
      g.fillStyle = "#fbf7ee";
      g.fillRect(-250, -240, 430, 520);
      g.shadowColor = "transparent";
      // typed lines
      for (let i = 0; i < 22; i++) {
        const y = -200 + i * 19;
        g.fillStyle = "rgba(40,30,30,0.6)";
        let x = -210;
        while (x < 130) {
          const ww = 12 + K.R() * 36;
          g.fillRect(x, y, Math.min(ww, 140 - x), 4);
          x += ww + 6;
        }
      }
      // highlight sweep
      g.fillStyle = "rgba(190,120,255,0.38)";
      g.fillRect(-214, -127, 300, 14);
      g.fillRect(-214, -108, 200, 14);
      // a strike and a caret
      K.path(
        [
          [-150, -51],
          [-40, -51],
        ],
        "#7a2cff",
        3.5,
      );
      K.path(
        [
          [-90, -28],
          [-82, -42],
          [-74, -28],
        ],
        "#7a2cff",
        3,
      );
      K.text("softer?", -110, -60, `700 20px ${CAVEAT}`, "#7a2cff");
      // a circled word and the note in the margin
      g.strokeStyle = "#7a2cff";
      g.lineWidth = 3;
      g.beginPath();
      g.ellipse(-10, 54, 56, 18, -0.05, 0, TAU);
      g.stroke();
      g.beginPath();
      g.moveTo(46, 50);
      g.bezierCurveTo(120, 30, 150, 40, 190, 10);
      g.stroke();
      K.path(
        [
          [190, 10],
          [176, 12],
          [184, 22],
        ],
        "#7a2cff",
        3,
      );
      g.restore();
      // the margin note, off the page
      g.save();
      g.translate(w * 0.86, h * 0.36);
      g.rotate(0.06);
      g.shadowColor = "rgba(0,0,0,0.4)";
      g.shadowBlur = 14;
      K.box(-70, -60, 140, 120, 2, "#d9c6ff");
      g.restore();
      K.text(
        "this is the",
        w * 0.86,
        h * 0.3,
        `700 24px ${CAVEAT}`,
        "#3a1180",
        "center",
      );
      K.text(
        "heart of it.",
        w * 0.86,
        h * 0.38,
        `700 24px ${CAVEAT}`,
        "#3a1180",
        "center",
      );
      K.text(
        "open with it",
        w * 0.86,
        h * 0.46,
        `600 19px ${CAVEAT}`,
        "#5a2ab0",
        "center",
      );
      // coffee ring
      g.strokeStyle = "rgba(120,70,30,0.35)";
      g.lineWidth = 5;
      g.beginPath();
      g.arc(w * 0.12, h * 0.88, 42, 0.2, 5.6);
      g.stroke();
      K.text(
        "draft 3 · 14 notes",
        w - 22,
        h - 20,
        `500 11px ${MONO}`,
        "rgba(255,240,220,0.6)",
        "right",
      );
    },
  },
  {
    id: "idea-plot-threads",
    cat: "Literature",
    /** A story-structure agent weaving each character's path through the chapters as coloured threads */
    draw(g, K) {
      const { w, h } = K;
      K.fill(
        K.lin(0, 0, w, h, [
          [0, "#0c1030"],
          [1, "#1c0a2a"],
        ]),
      );
      // chapter columns
      const cols = 9;
      for (let c = 0; c < cols; c++) {
        const x = 40 + (c * (w - 80)) / (cols - 1);
        g.fillStyle =
          c % 2 ? "rgba(255,255,255,0.03)" : "rgba(255,255,255,0.06)";
        g.fillRect(x - 30, 0, 60, h);
        K.text(
          `${c + 1}`,
          x,
          h - 16,
          `400 16px ${BEBAS}`,
          "rgba(255,255,255,0.4)",
          "center",
        );
      }
      const colours = [
        "#ff5a7a",
        "#ffb84a",
        "#4ae0c0",
        "#6a9cff",
        "#c47aff",
        "#f0f0ff",
      ];
      // lanes per chapter: characters meet when they share a lane
      const lanes = [
        [1, 1, 2, 2, 3, 3, 3, 2, 2],
        [2, 2, 2, 3, 3, 3, 4, 4, 2],
        [3, 4, 4, 4, 3, 1, 1, 1, 2],
        [4, 5, 5, 5, 5, 4, 4, 3, 3],
        [5, 6, 6, 6, 6, 5, 5, 5, 4],
        [6, 7, 7, 1, 1, 1, 2, 3, 3],
      ];
      const ly = (l) => 40 + l * ((h - 90) / 7);
      g.lineCap = "round";
      lanes.forEach((ls, k) => {
        const hi = k === 2;
        const pts = ls.map((l, c) => [
          40 + (c * (w - 80)) / (cols - 1),
          ly(l) + (k - 2.5) * 4,
        ]);
        const draw = (lw, col) => {
          g.strokeStyle = col;
          g.lineWidth = lw;
          g.beginPath();
          g.moveTo(pts[0][0] - 40, pts[0][1]);
          g.lineTo(...pts[0]);
          for (let i = 1; i < pts.length; i++) {
            const [x0, y0] = pts[i - 1];
            const [x1, y1] = pts[i];
            g.bezierCurveTo((x0 + x1) / 2, y0, (x0 + x1) / 2, y1, x1, y1);
          }
          g.lineTo(pts[pts.length - 1][0] + 40, pts[pts.length - 1][1]);
          g.stroke();
        };
        if (hi) {
          g.save();
          g.shadowColor = colours[k];
          g.shadowBlur = 24;
          draw(9, colours[k]);
          g.restore();
        } else {
          draw(5, colours[k]);
        }
      });
      // a meeting knot, annotated
      const kx = 40 + (5 * (w - 80)) / (cols - 1);
      const ky = ly(1);
      K.circle(kx, ky, 22, null, "#fff", 2);
      glow(g, K, kx, ky, 50, "rgba(255,255,255,0.35)", null);
      K.box(kx + 30, ky - 36, 168, 40, 8, "rgba(255,255,255,0.95)");
      K.text(
        "Ch. 6: they meet too late?",
        kx + 40,
        ky - 20,
        `700 11px ${INTER}`,
        "#1c0a2a",
      );
      K.text(
        "move it to ch. 4 → see threads",
        kx + 40,
        ky - 6,
        `500 9.5px ${INTER}`,
        "#6a5a7a",
      );
      K.text("THREADBARE", 22, 28, `400 20px ${BEBAS}`, "#4ae0c0");
    },
  },
  // ── Education ──
  {
    id: "idea-maths-island",
    cat: "Education",
    /** A kids' maths tutor on a floating island, stacking number blocks to bridge a sum */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.lin(0, 0, 0, h, [
          [0, "#4ec3ff"],
          [1, "#bff0ff"],
        ]),
      );
      // clouds
      for (const [x, y, s] of [
        [80, 70, 1],
        [520, 50, 0.8],
        [600, 220, 0.6],
      ]) {
        for (let i = 0; i < 4; i++)
          K.circle(x + i * 22 * s, y + (i % 2) * -10 * s, 22 * s, "#ffffff");
      }
      // two islands
      const island = (x, y, ww) => {
        g.fillStyle = "#a0623a";
        g.beginPath();
        g.moveTo(x - ww / 2, y);
        g.quadraticCurveTo(x - ww * 0.2, y + ww * 0.6, x, y + ww * 0.75);
        g.quadraticCurveTo(x + ww * 0.25, y + ww * 0.5, x + ww / 2, y);
        g.fill();
        g.fillStyle = "#7a4428";
        g.beginPath();
        g.moveTo(x, y + ww * 0.75);
        g.quadraticCurveTo(x + ww * 0.25, y + ww * 0.5, x + ww / 2, y);
        g.lineTo(x + ww * 0.2, y);
        g.fill();
        K.box(x - ww / 2 - 6, y - 14, ww + 12, 24, 12, "#5cd65c");
        K.box(x - ww / 2, y - 14, ww, 8, 4, "#8af08a");
      };
      island(w * 0.18, h * 0.62, 200);
      island(w * 0.84, h * 0.62, 180);
      // number blocks (unit cubes stacked)
      const block = (x, y, n, col, dark) => {
        for (let i = 0; i < n; i++) {
          K.box(x, y - (i + 1) * 26, 26, 26, 4, col, dark, 2);
          K.circle(x + 9, y - (i + 1) * 26 + 11, 2, dark);
          K.circle(x + 17, y - (i + 1) * 26 + 11, 2, dark);
        }
        K.text(
          `${n}`,
          x + 13,
          y - n * 26 - 8,
          `400 24px ${BEBAS}`,
          dark,
          "center",
        );
      };
      block(w * 0.08, h * 0.62 - 14, 3, "#ffcc33", "#a87400");
      block(w * 0.24, h * 0.62 - 14, 4, "#ff6a8a", "#a8243e");
      // the bridge, made of 7 unit blocks, last one being placed
      for (let i = 0; i < 7; i++) {
        const x = w * 0.34 + i * 40;
        const y = h * 0.6 + Math.sin((i / 6) * Math.PI) * 18;
        const col = i < 3 ? "#ffcc33" : "#ff6a8a";
        const dark = i < 3 ? "#a87400" : "#a8243e";
        if (i === 6) {
          g.save();
          g.translate(x + 10, y - 60);
          g.rotate(0.3);
          glow(g, K, 13, 13, 50, "rgba(255,255,200,0.9)", null);
          K.box(0, 0, 38, 30, 6, col, dark, 2.5);
          g.restore();
          g.setLineDash([4, 4]);
          K.box(x, y, 38, 30, 6, null, "rgba(255,255,255,0.9)", 2);
          g.setLineDash([]);
        } else {
          K.box(x, y, 38, 30, 6, col, dark, 2.5);
        }
      }
      // the sum bubble
      g.save();
      g.shadowColor = "rgba(0,60,120,0.3)";
      g.shadowBlur = 14;
      K.box(w * 0.38, 26, 200, 70, 35, "#ffffff");
      g.restore();
      K.text(
        "3 + 4 = 7",
        w * 0.38 + 100,
        76,
        `400 46px ${BEBAS}`,
        "#2a3a8a",
        "center",
      );
      // the tutor: a round helper with a star
      const hx = w * 0.86;
      const hy = h * 0.42;
      K.circle(
        hx,
        hy,
        34,
        K.rad(hx - 10, hy - 10, 4, 40, [
          [0, "#c6a8ff"],
          [1, "#7a4ae0"],
        ]),
      );
      K.circle(hx - 10, hy - 4, 5, "#fff");
      K.circle(hx + 10, hy - 4, 5, "#fff");
      K.circle(hx - 9, hy - 3, 2.5, "#221144");
      K.circle(hx + 11, hy - 3, 2.5, "#221144");
      g.strokeStyle = "#fff";
      g.lineWidth = 3;
      g.beginPath();
      g.arc(hx, hy + 6, 10, 0.2, Math.PI - 0.2);
      g.stroke();
      // sparkles
      for (let i = 0; i < 14; i++) {
        const x = w * 0.3 + R() * w * 0.5;
        const y = h * 0.25 + R() * h * 0.3;
        K.path(
          [
            [x - 4, y],
            [x + 4, y],
          ],
          "#fff",
          2,
        );
        K.path(
          [
            [x, y - 4],
            [x, y + 4],
          ],
          "#fff",
          2,
        );
      }
      // the sea far below
      g.fillStyle = "rgba(255,255,255,0.4)";
      g.fillRect(0, h * 0.95, w, h);
      K.text("Numbly · level 3", 20, h - 16, `800 13px ${INTER}`, "#1a5aa0");
    },
  },
  {
    id: "idea-language-cafe",
    cat: "Education",
    /** A language-exchange café agent: a warm window at night with greetings floating between tables */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill("#0d0f1f");
      // wet street
      g.fillStyle = K.lin(0, h * 0.82, 0, h, [
        [0, "#1a1530"],
        [1, "#06060e"],
      ]);
      g.fillRect(0, h * 0.82, w, h);
      // the wall around the window
      g.fillStyle = "#24203a";
      g.fillRect(0, 0, w, h * 0.82);
      // the window
      const wx = 70;
      const wy = 70;
      const ww = w - 140;
      const wh = h * 0.82 - 90;
      g.fillStyle = K.rad(w / 2, wy + wh * 0.7, 20, ww * 0.8, [
        [0, "#ffcf8a"],
        [0.6, "#e0803a"],
        [1, "#6a2a1a"],
      ]);
      g.fillRect(wx, wy, ww, wh);
      K.path(
        [
          [w / 2, wy],
          [w / 2, wy + wh],
        ],
        "#0d0b18",
        6,
      );
      // pendant lamps
      for (const x of [wx + ww * 0.2, wx + ww * 0.5, wx + ww * 0.8]) {
        K.path(
          [
            [x, wy],
            [x, wy + 40],
          ],
          "#3a1a10",
          2,
        );
        g.fillStyle = "#3a1a10";
        g.beginPath();
        g.moveTo(x - 18, wy + 58);
        g.lineTo(x - 6, wy + 40);
        g.lineTo(x + 6, wy + 40);
        g.lineTo(x + 18, wy + 58);
        g.fill();
        glow(g, K, x, wy + 64, 60, "rgba(255,240,180,0.8)", "#fff8e0");
      }
      // people at tables, silhouettes
      const sil = (x, y, s) => {
        g.fillStyle = "#3a1a14";
        g.beginPath();
        g.arc(x, y - 52 * s, 14 * s, 0, TAU);
        g.fill();
        g.beginPath();
        g.moveTo(x - 22 * s, y);
        g.quadraticCurveTo(x - 24 * s, y - 36 * s, x, y - 38 * s);
        g.quadraticCurveTo(x + 24 * s, y - 36 * s, x + 22 * s, y);
        g.fill();
      };
      const ty = wy + wh;
      sil(wx + 80, ty - 10, 1.2);
      sil(wx + 180, ty - 10, 1.2);
      sil(wx + ww - 170, ty - 10, 1.1);
      sil(wx + ww - 80, ty - 10, 1.1);
      for (const x of [wx + 130, wx + ww - 125]) {
        K.box(x - 50, ty - 40, 100, 8, 3, "#2a120c");
        K.box(x - 6, ty - 34, 12, 34, 0, "#2a120c");
        K.box(x - 14, ty - 54, 12, 14, 3, "#fff2e0");
      }
      // speech bubbles floating up
      const words = [
        ["Hola!", wx + 70, wy + 120, "#ff6a8a"],
        ["Ciao", wx + 200, wy + 96, "#4ac0ff"],
        ["Merhaba", wx + ww / 2, wy + 150, "#9a6aff"],
        ["Olá", wx + ww - 190, wy + 110, "#3ad69a"],
        ["Salut!", wx + ww - 70, wy + 140, "#ffb83a"],
      ];
      for (const [t, x, y, col] of words) {
        g.font = `700 18px ${INTER}`;
        const tw = g.measureText(t).width + 26;
        g.save();
        g.shadowColor = "rgba(60,20,10,0.4)";
        g.shadowBlur = 10;
        K.box(x - tw / 2, y - 18, tw, 34, 17, col);
        g.restore();
        g.fillStyle = col;
        g.beginPath();
        g.moveTo(x - 6, y + 14);
        g.lineTo(x, y + 26);
        g.lineTo(x + 6, y + 14);
        g.fill();
        K.text(t, x, y + 6, `700 18px ${INTER}`, "#fff", "center");
      }
      // the agent: a small translation chip between two speakers
      K.box(wx + ww / 2 - 70, wy + 196, 140, 26, 13, "rgba(20,10,30,0.85)");
      K.text(
        "“hello” · 5 ways",
        wx + ww / 2,
        wy + 213,
        `600 11px ${INTER}`,
        "#ffe0b0",
        "center",
      );
      // window frame and the neon sign above
      g.strokeStyle = "#0d0b18";
      g.lineWidth = 8;
      g.strokeRect(wx, wy, ww, wh);
      g.save();
      g.shadowColor = "#ff5ac8";
      g.shadowBlur = 20;
      K.text(
        "Café Palabra",
        w / 2,
        50,
        `italic 600 32px ${SERIF}`,
        "#ffc0ec",
        "center",
      );
      g.restore();
      // reflection on the street
      g.globalAlpha = 0.25;
      g.fillStyle = K.lin(0, h * 0.82, 0, h, [
        [0, "#ffb060"],
        [1, "rgba(255,176,96,0)"],
      ]);
      g.fillRect(wx, h * 0.84, ww, h * 0.16);
      g.globalAlpha = 1;
      for (let i = 0; i < 60; i++) {
        g.fillStyle = "rgba(255,200,140,0.2)";
        g.fillRect(wx + R() * ww, h * 0.85 + R() * h * 0.15, 6 + R() * 20, 1.5);
      }
    },
  },
  {
    id: "idea-pixel-spelling",
    cat: "Education",
    /** A spelling-quest agent in pixel art: letter blocks form a bridge as the child spells */
    draw(g, K) {
      const { w, h } = K;
      const P = 10;
      const px = (x, y, c, ww = 1, hh = 1) => {
        g.fillStyle = c;
        g.fillRect(x * P, y * P, ww * P, hh * P);
      };
      const cols = Math.ceil(w / P);
      const rows = Math.ceil(h / P);
      // banded sky
      const sky = [
        "#2a1b5a",
        "#3a2a7a",
        "#5a3a9a",
        "#8a4aa8",
        "#c45a9a",
        "#f07a7a",
        "#ffb07a",
      ];
      for (let y = 0; y < rows; y++)
        px(
          0,
          y,
          sky[
            Math.min(sky.length - 1, Math.floor((y / rows) * 1.6 * sky.length))
          ],
          cols,
          1,
        );
      // pixel stars
      for (let i = 0; i < 30; i++)
        px(
          Math.floor(K.R() * cols),
          Math.floor(K.R() * rows * 0.35),
          "#fff6c0",
        );
      // a sun
      for (let y = -4; y <= 4; y++)
        for (let x = -4; x <= 4; x++)
          if (x * x + y * y <= 17) px(50 + x, 14 + y, "#ffe07a");
      // cliffs
      const gy = Math.floor(rows * 0.62);
      px(0, gy, "#3ad66a", 16, 1);
      px(0, gy + 1, "#7a4a2a", 16, rows);
      px(cols - 14, gy, "#3ad66a", 14, 1);
      px(cols - 14, gy + 1, "#7a4a2a", 14, rows);
      for (let i = 0; i < 40; i++) {
        const x = Math.floor(K.R() * cols);
        if (x < 16 || x >= cols - 14)
          px(x, gy + 2 + Math.floor(K.R() * 12), "#5a3418");
      }
      // water in the gap
      for (let y = gy + 6; y < rows; y++)
        px(16, y, y % 2 ? "#2a6ad0" : "#3a8ae0", cols - 30, 1);
      for (let i = 0; i < 12; i++)
        px(
          17 + Math.floor(K.R() * (cols - 32)),
          gy + 6 + Math.floor(K.R() * 6),
          "#9ad0ff",
          2,
          1,
        );
      // letter blocks, a bridge: B R I D G E, last one falling into place
      const word = "BRIDGE";
      for (let i = 0; i < word.length; i++) {
        const bx = 16 + i * 6;
        const by = i === 5 ? gy - 9 : gy;
        px(bx, by, "#ffd23a", 5, 5);
        px(bx, by + 4, "#c48a10", 5, 1);
        px(bx + 4, by, "#c48a10", 1, 5);
        px(bx, by, "#fff2a0", 4, 1);
        K.text(
          word[i],
          (bx + 2) * P,
          (by + 3.8) * P,
          `400 34px ${BEBAS}`,
          "#5a2a00",
          "center",
        );
      }
      // the hero, a small pixel kid on the bridge
      const hx = 26;
      const hy = gy - 7;
      px(hx + 1, hy, "#3a2010", 3, 1);
      px(hx + 1, hy + 1, "#ffcc99", 3, 2);
      px(hx, hy + 3, "#ff4a6a", 5, 2);
      px(hx + 1, hy + 5, "#2a3a8a", 1, 2);
      px(hx + 3, hy + 5, "#2a3a8a", 1, 2);
      // the agent: a pixel fairy-light with a sparkle trail
      for (let i = 0; i < 6; i++)
        px(36 + i * 3, gy - 19 - (i % 2) - i, i % 2 ? "#ffffff" : "#9af0ff");
      px(54, gy - 26, "#9af0ff", 3, 3);
      px(55, gy - 27, "#ffffff", 1, 5);
      px(53, gy - 25, "#ffffff", 5, 1);
      // the HUD
      px(2, 2, "#120a2a", 24, 5);
      px(2, 2, "#fff", 24, 0.3);
      K.text(
        "SPELL IT: BRIDGE",
        3 * P,
        5.6 * P,
        `400 22px ${BEBAS}`,
        "#ffd23a",
      );
      for (let i = 0; i < 3; i++) {
        px(cols - 10 + i * 3, 3, "#ff3a5a", 2, 2);
      }
    },
  },
  // ── Religion and spirituality ──
  {
    id: "idea-breath-wave",
    cat: "Religion and spirituality",
    /** A meditation guide whose breath is a slow wave over still water under a ring of dawn light */
    draw(g, K) {
      const { w, h } = K;
      const hz = h * 0.6;
      K.fill(
        K.lin(0, 0, 0, hz, [
          [0, "#b9b2f0"],
          [0.6, "#f6c6d8"],
          [1, "#ffe2c4"],
        ]),
      );
      // the breathing ring
      const cx = w / 2;
      const cy = hz - 40;
      glow(g, K, cx, cy, 220, "rgba(255,248,230,0.8)", null);
      for (let i = 0; i < 4; i++) {
        K.circle(
          cx,
          cy,
          70 + i * 26,
          null,
          `rgba(255,255,255,${0.7 - i * 0.16})`,
          2.5 - i * 0.4,
        );
      }
      K.circle(
        cx,
        cy,
        64,
        K.rad(cx, cy - 20, 4, 70, [
          [0, "#fffaf2"],
          [1, "#ffd0c0"],
        ]),
      );
      // the water
      g.fillStyle = K.lin(0, hz, 0, h, [
        [0, "#e8c8e0"],
        [1, "#6a6ab8"],
      ]);
      g.fillRect(0, hz, w, h - hz);
      // the reflection of the sun
      g.fillStyle = K.lin(0, hz, 0, h, [
        [0, "rgba(255,248,230,0.8)"],
        [1, "rgba(255,248,230,0)"],
      ]);
      for (let i = 0; i < 18; i++) {
        const y = hz + 6 + i * 9;
        const ww = (70 - i * 2.5) * (1 + (i % 3) * 0.2);
        g.fillRect(cx - ww, y, ww * 2, 2.5);
      }
      // the breath wave: a long swell, drawn in layers
      for (let k = 0; k < 5; k++) {
        g.strokeStyle = `rgba(255,255,255,${0.85 - k * 0.15})`;
        g.lineWidth = 3 - k * 0.4;
        g.beginPath();
        for (let x = 0; x <= w; x += 6) {
          const y =
            hz +
            34 +
            k * 16 -
            Math.sin((x / w) * Math.PI) *
              (60 - k * 10) *
              Math.sin((x / w) * Math.PI * 1.0);
          x ? g.lineTo(x, y) : g.moveTo(x, y);
        }
        g.stroke();
      }
      // the person, small, on a jetty
      g.fillStyle = "#4a3a7a";
      g.fillRect(w * 0.08, h * 0.86, w * 0.2, 6);
      for (const x of [w * 0.1, w * 0.18, w * 0.26])
        g.fillRect(x, h * 0.86, 4, 40);
      g.beginPath();
      g.arc(w * 0.18, h * 0.86 - 30, 8, 0, TAU);
      g.fill();
      g.beginPath();
      g.moveTo(w * 0.18 - 16, h * 0.86);
      g.quadraticCurveTo(w * 0.18, h * 0.86 - 34, w * 0.18 + 16, h * 0.86);
      g.fill();
      K.text(
        "breathe in",
        cx,
        hz - 140 - 30,
        `italic 500 30px ${CORM}`,
        "#5a4a9a",
        "center",
      );
      K.text("4 · 3 · 2", cx, cy + 8, `400 22px ${CORM}`, "#8a5a7a", "center");
      K.text(
        "Stillwater · 6 of 10 minutes",
        w - 20,
        h - 18,
        `500 10px ${INTER}`,
        "rgba(255,255,255,0.8)",
        "right",
      );
    },
  },
  {
    id: "idea-lantern-calendar",
    cat: "Religion and spirituality",
    /** A festival-calendar agent lighting lanterns of many traditions as the year turns */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.lin(0, 0, 0, h, [
          [0, "#060a24"],
          [0.7, "#1a1650"],
          [1, "#2a1a40"],
        ]),
      );
      stars(g, K, 90, h * 0.6);
      // the year as an arc of twelve marks
      const cx = w / 2;
      const cy = h * 1.25;
      const rr = h * 1.05;
      for (let m = 0; m < 12; m++) {
        const a = Math.PI + 0.35 + (m / 11) * (Math.PI - 0.7);
        const x = cx + Math.cos(a) * rr;
        const y = cy + Math.sin(a) * rr;
        const on = m === 9;
        K.circle(x, y, on ? 7 : 3.5, on ? "#ffd27a" : "rgba(255,220,160,0.45)");
        if (on) glow(g, K, x, y, 30, "rgba(255,200,100,0.6)", null);
      }
      g.strokeStyle = "rgba(255,220,160,0.25)";
      g.lineWidth = 1;
      g.beginPath();
      g.arc(cx, cy, rr, Math.PI + 0.3, TAU - 0.3);
      g.stroke();
      // water
      const wy = h * 0.78;
      g.fillStyle = "#0a0c2a";
      g.fillRect(0, wy, w, h);
      // lanterns: round, tall, star and box, all glowing
      const lantern = (x, y, s, kind, hue, lit) => {
        if (lit) glow(g, K, x, y, 60 * s, `hsla(${hue},100%,60%,0.45)`, null);
        const body = K.rad(x, y, 2, 30 * s, [
          [0, lit ? "#fff4d0" : `hsl(${hue},40%,30%)`],
          [1, lit ? `hsl(${hue},95%,55%)` : `hsl(${hue},40%,18%)`],
        ]);
        g.fillStyle = body;
        g.beginPath();
        if (kind === 0) g.ellipse(x, y, 20 * s, 24 * s, 0, 0, TAU);
        else if (kind === 1)
          g.roundRect(x - 12 * s, y - 26 * s, 24 * s, 52 * s, 10 * s);
        else if (kind === 2) {
          for (let i = 0; i < 10; i++) {
            const a = (i / 10) * TAU - Math.PI / 2;
            const r = (i % 2 ? 11 : 26) * s;
            g.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
          }
          g.closePath();
        } else {
          g.moveTo(x - 16 * s, y - 20 * s);
          g.lineTo(x + 16 * s, y - 20 * s);
          g.lineTo(x + 12 * s, y + 20 * s);
          g.lineTo(x - 12 * s, y + 20 * s);
          g.closePath();
        }
        g.fill();
        if (kind !== 2) {
          g.fillStyle = "rgba(60,20,10,0.6)";
          g.fillRect(x - 10 * s, y - (kind === 1 ? 30 : 26) * s, 20 * s, 4 * s);
        }
      };
      const items = [
        [w * 0.12, h * 0.34, 1.1, 0, 10],
        [w * 0.27, h * 0.22, 0.8, 1, 0],
        [w * 0.4, h * 0.42, 1.3, 3, 30],
        [w * 0.56, h * 0.2, 0.9, 2, 48],
        [w * 0.68, h * 0.4, 1.2, 0, 330],
        [w * 0.84, h * 0.26, 1, 1, 18],
        [w * 0.92, h * 0.5, 0.7, 2, 200],
        [w * 0.2, h * 0.55, 0.7, 2, 280],
      ];
      for (const [i, [x, y, s, k, hue]] of items.entries()) {
        lantern(x, y, s * 1.45, k, hue, i !== 4);
      }
      // small floating lamps on the water, each with a flame and a reflection
      for (let i = 0; i < 9; i++) {
        const x = 40 + i * 70 + R() * 20;
        const y = wy + 18 + (i % 3) * 14;
        g.fillStyle = "rgba(255,190,90,0.25)";
        g.fillRect(x - 2, y + 6, 4, 26);
        K.box(x - 10, y, 20, 8, 4, "#a8502a");
        g.fillStyle = "#ffe08a";
        g.beginPath();
        g.ellipse(x, y - 6, 3.5, 7, 0, 0, TAU);
        g.fill();
        glow(g, K, x, y - 6, 22, "rgba(255,180,80,0.6)", null);
      }
      // the agent lighting the unlit lantern: a trail of sparks
      const [ux, uy] = items[4];
      for (let i = 0; i < 16; i++) {
        const t = i / 15;
        const x = ux - 120 + t * 110;
        const y = uy + 90 - Math.sin(t * Math.PI) * 60 - t * 80;
        K.circle(x, y, 1 + t * 2.5, `rgba(255,230,160,${0.3 + t * 0.7})`);
      }
      glow(g, K, ux - 12, uy + 8, 26, "rgba(255,240,200,0.9)");
      K.box(
        w * 0.5 - 120,
        h * 0.06,
        240,
        30,
        15,
        "rgba(255,230,180,0.12)",
        "rgba(255,220,160,0.4)",
      );
      K.text(
        "October · 4 festivals this month",
        w * 0.5,
        h * 0.06 + 20,
        `600 11px ${INTER}`,
        "#ffe2b0",
        "center",
      );
    },
  },
  {
    id: "idea-pilgrim-path",
    cat: "Religion and spirituality",
    /** A reflective walking guide marking quiet stops along a mountain path, in watercolour */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill("#fbf3e6");
      // a wash: many soft translucent blobs
      const wash = (y, amp, col) => {
        g.fillStyle = col;
        for (let k = 0; k < 3; k++) {
          g.beginPath();
          g.moveTo(-10, h + 10);
          for (let x = -10; x <= w + 10; x += 20) {
            g.lineTo(
              x,
              y +
                Math.sin(x * 0.012 + k + y) * amp +
                Math.sin(x * 0.05) * amp * 0.25 +
                (R() - 0.5) * 6,
            );
          }
          g.lineTo(w + 10, h + 10);
          g.fill();
        }
      };
      // sky wash
      g.fillStyle = K.lin(0, 0, 0, h * 0.6, [
        [0, "rgba(255,170,140,0.35)"],
        [1, "rgba(255,230,180,0.1)"],
      ]);
      g.fillRect(0, 0, w, h);
      K.circle(w * 0.72, h * 0.28, 40, "rgba(255,140,90,0.45)");
      K.circle(w * 0.72, h * 0.28, 30, "rgba(255,120,80,0.35)");
      // mountains, peaked
      const peaks = (base, pts, col) => {
        g.fillStyle = col;
        for (let k = 0; k < 3; k++) {
          g.beginPath();
          g.moveTo(-10, h);
          g.lineTo(-10, base);
          for (const [x, y] of pts)
            g.lineTo(x + (R() - 0.5) * 10, y + (R() - 0.5) * 10);
          g.lineTo(w + 10, base);
          g.lineTo(w + 10, h);
          g.fill();
        }
      };
      peaks(
        h * 0.5,
        [
          [w * 0.15, h * 0.22],
          [w * 0.3, h * 0.4],
          [w * 0.48, h * 0.14],
          [w * 0.62, h * 0.36],
          [w * 0.85, h * 0.2],
        ],
        "rgba(110,120,200,0.22)",
      );
      peaks(
        h * 0.62,
        [
          [w * 0.1, h * 0.42],
          [w * 0.36, h * 0.3],
          [w * 0.55, h * 0.5],
          [w * 0.78, h * 0.34],
        ],
        "rgba(70,110,170,0.25)",
      );
      wash(h * 0.66, 18, "rgba(80,140,120,0.25)");
      wash(h * 0.8, 14, "rgba(50,110,90,0.3)");
      // the path, winding up
      const path = [
        [w * 0.5, h + 20],
        [w * 0.38, h * 0.88],
        [w * 0.56, h * 0.76],
        [w * 0.42, h * 0.64],
        [w * 0.52, h * 0.54],
        [w * 0.46, h * 0.44],
      ];
      g.strokeStyle = "rgba(255,240,215,0.95)";
      g.lineCap = "round";
      g.lineJoin = "round";
      for (const [lw, col] of [
        [22, "rgba(200,150,110,0.35)"],
        [10, "rgba(255,245,225,0.95)"],
      ]) {
        g.strokeStyle = col;
        g.lineWidth = lw;
        g.beginPath();
        g.moveTo(...path[0]);
        for (let i = 1; i < path.length; i++) {
          const [x0, y0] = path[i - 1];
          const [x1, y1] = path[i];
          g.quadraticCurveTo(x0, (y0 + y1) / 2, x1, y1);
        }
        g.stroke();
      }
      // the guide's dotted trail beyond the path, to the summit
      g.setLineDash([2, 8]);
      g.strokeStyle = "#d0502a";
      g.lineWidth = 3;
      g.beginPath();
      g.moveTo(...path[5]);
      g.quadraticCurveTo(w * 0.42, h * 0.3, w * 0.48, h * 0.17);
      g.stroke();
      g.setLineDash([]);
      // cairns: stops
      const cairn = (x, y, s) => {
        for (let i = 0; i < 4; i++) {
          g.fillStyle = ["#6a6a7a", "#8a8a9a", "#7a7a8a", "#9a9aaa"][i];
          g.beginPath();
          g.ellipse(x, y - i * 8 * s, (12 - i * 2.4) * s, 4.5 * s, 0, 0, TAU);
          g.fill();
        }
      };
      cairn(path[1][0] + 30, path[1][1] + 6, 1.3);
      cairn(path[3][0] - 26, path[3][1] + 4, 1);
      cairn(w * 0.48, h * 0.17, 0.8);
      // the walker
      g.fillStyle = "#3a2a4a";
      const [mx, my] = path[2];
      g.beginPath();
      g.arc(mx - 6, my - 28, 5, 0, TAU);
      g.fill();
      g.fillRect(mx - 10, my - 22, 8, 18);
      K.path(
        [
          [mx - 8, my - 6],
          [mx - 12, my + 4],
        ],
        "#3a2a4a",
        3,
      );
      K.path(
        [
          [mx - 4, my - 6],
          [mx, my + 4],
        ],
        "#3a2a4a",
        3,
      );
      // the stop's note, hand-written on a card
      g.save();
      g.translate(w * 0.8, h * 0.66);
      g.rotate(-0.05);
      g.shadowColor = "rgba(80,50,30,0.25)";
      g.shadowBlur = 10;
      K.box(-80, -44, 160, 88, 4, "#fffaf0");
      g.restore();
      K.text(
        "stop 3 of 5",
        w * 0.8,
        h * 0.66 - 20,
        `600 10px ${INTER}`,
        "#d0502a",
        "center",
      );
      K.text(
        "sit. listen to",
        w * 0.8,
        h * 0.66 + 6,
        `600 22px ${CAVEAT}`,
        "#3a2a4a",
        "center",
      );
      K.text(
        "the water a while",
        w * 0.8,
        h * 0.66 + 28,
        `600 22px ${CAVEAT}`,
        "#3a2a4a",
        "center",
      );
      grain(g, K, 900, "rgba(120,80,40,0.1)", 0, 0, w, h, 2);
    },
  },
  // ── Culture and society ──
  {
    id: "idea-recipe-table",
    cat: "Culture and society",
    /** A family-recipe archivist: a shared table seen from above, each dish tagged with whose it is */
    draw(g, K) {
      const { w, h, R } = K;
      // the tablecloth: woven check
      K.fill("#e04a3a");
      for (let x = 0; x < w; x += 40) {
        g.fillStyle = "rgba(255,240,220,0.35)";
        g.fillRect(x, 0, 20, h);
      }
      for (let y = 0; y < h; y += 40) {
        g.fillStyle = "rgba(255,240,220,0.35)";
        g.fillRect(0, y, w, 20);
      }
      const plate = (x, y, r, rim, fill, bits) => {
        g.save();
        g.shadowColor = "rgba(60,10,0,0.45)";
        g.shadowBlur = 16;
        g.shadowOffsetY = 6;
        K.circle(x, y, r, rim);
        g.restore();
        K.circle(x, y, r * 0.78, fill);
        for (let i = 0; i < bits.n; i++) {
          const a = R() * TAU;
          const d = R() * r * 0.6;
          g.fillStyle = bits.cols[i % bits.cols.length];
          g.beginPath();
          g.ellipse(
            x + Math.cos(a) * d,
            y + Math.sin(a) * d,
            bits.s * (0.7 + R() * 0.6),
            bits.s * (0.5 + R() * 0.4),
            R() * 3,
            0,
            TAU,
          );
          g.fill();
        }
      };
      // dumplings in a steamer
      plate(w * 0.2, h * 0.32, 70, "#c49a5a", "#e8d0a0", {
        n: 7,
        cols: ["#fff6e6"],
        s: 16,
      });
      // a stew
      plate(w * 0.5, h * 0.5, 90, "#2a5ab8", "#b8401a", {
        n: 30,
        cols: ["#ffb03a", "#3a8a3a", "#f0e0c0"],
        s: 7,
      });
      // flatbreads
      plate(w * 0.82, h * 0.3, 64, "#f6f0e6", "#e8b870", {
        n: 18,
        cols: ["#c47a30", "#8a4a20"],
        s: 4,
      });
      // salad
      plate(w * 0.24, h * 0.8, 58, "#f6f0e6", "#5ab84a", {
        n: 20,
        cols: ["#e03a3a", "#ffe06a", "#2a8a3a"],
        s: 6,
      });
      // sweets
      plate(w * 0.8, h * 0.78, 56, "#2aa890", "#fbe6c8", {
        n: 9,
        cols: ["#ff7aa8", "#ffd23a", "#7ad0ff"],
        s: 9,
      });
      // tags with strings: the agent's labels
      const tag = (x, y, tx, ty, t1, t2, col) => {
        K.path(
          [
            [x, y],
            [tx, ty],
          ],
          "#2a1a10",
          1.5,
        );
        K.circle(x, y, 4, "#2a1a10");
        g.font = `700 12px ${INTER}`;
        const tw = Math.max(g.measureText(t1).width, 80) + 20;
        K.box(tx - 4, ty - 16, tw, 34, 6, "#fffaf0", col, 2);
        K.text(t1, tx + 6, ty - 1, `700 12px ${INTER}`, "#2a1a10");
        K.text(t2, tx + 6, ty + 12, `500 9px ${INTER}`, "#7a5a4a");
      };
      tag(
        w * 0.26,
        h * 0.28,
        w * 0.3,
        h * 0.08,
        "Nana's dumplings",
        "from a voice note, 1998",
        "#c49a5a",
      );
      tag(
        w * 0.56,
        h * 0.5,
        w * 0.64,
        h * 0.56,
        "Uncle's stew",
        "3 versions merged",
        "#2a5ab8",
      );
      tag(
        w * 0.8,
        h * 0.82,
        w * 0.56,
        h * 0.9,
        "Aunt Ro's sweets",
        "needs: how much rose?",
        "#2aa890",
      );
      // the agent's question glow on the missing detail
      glow(g, K, w * 0.8, h * 0.78, 80, "rgba(255,255,200,0.55)", null);
      K.text("FAMILY TABLE", 20, h - 16, `400 22px ${BEBAS}`, "#fffaf0");
    },
  },
  {
    id: "idea-neighbourhood-census",
    cat: "Culture and society",
    /** A civic-data agent raising a neighbourhood into an isometric model where each block's height is its story */
    draw(_g, K) {
      const { w, h } = K;
      K.fill(
        K.lin(0, 0, 0, h, [
          [0, "#f5fbf8"],
          [1, "#d6efe6"],
        ]),
      );
      const iso = (x, y, z = 0) => [
        w * 0.44 + (x - y) * 0.87 * 0.68,
        h * 0.6 + ((x + y) * 0.5 - z) * 0.68,
      ];
      const poly = (pts, fill, stroke) =>
        K.path(
          pts.map((p) => iso(...p)),
          stroke || null,
          1,
          true,
          fill,
        );
      const box3 = (x, y, a, b, c, top, left, right) => {
        poly(
          [
            [x, y + b, 0],
            [x + a, y + b, 0],
            [x + a, y + b, c],
            [x, y + b, c],
          ],
          left,
        );
        poly(
          [
            [x + a, y, 0],
            [x + a, y + b, 0],
            [x + a, y + b, c],
            [x + a, y, c],
          ],
          right,
        );
        poly(
          [
            [x, y, c],
            [x + a, y, c],
            [x + a, y + b, c],
            [x, y + b, c],
          ],
          top,
        );
      };
      // ground plate
      poly(
        [
          [-200, -200, 0],
          [200, -200, 0],
          [200, 200, 0],
          [-200, 200, 0],
        ],
        "#ffffff",
        "#bfe0d2",
      );
      // streets
      for (const v of [-70, 60]) {
        poly(
          [
            [v, -200, 0],
            [v + 20, -200, 0],
            [v + 20, 200, 0],
            [v, 200, 0],
          ],
          "#e6f2ec",
        );
        poly(
          [
            [-200, v, 0],
            [200, v, 0],
            [200, v + 20, 0],
            [-200, v + 20, 0],
          ],
          "#e6f2ec",
        );
      }
      // blocks, back to front; heights from a smooth field
      const cells = [];
      for (const bx of [-190, -125, -40, 10, 90, 145]) {
        for (const by of [-190, -125, -40, 10, 90, 145]) cells.push([bx, by]);
      }
      cells.sort((p, q) => p[0] + p[1] - (q[0] + q[1]));
      for (const [bx, by] of cells) {
        const v =
          0.5 + 0.5 * Math.sin(bx * 0.012 + 1) * Math.cos(by * 0.015 - 0.5);
        const hgt = 16 + v * 130;
        const hot = v > 0.75;
        const top = hot ? "#ff7a5a" : v > 0.45 ? "#ffc06a" : "#7ad6b8";
        const left = hot ? "#e0563a" : v > 0.45 ? "#e89a3a" : "#4ab890";
        const right = hot ? "#c0402a" : v > 0.45 ? "#c8802a" : "#2a9a74";
        box3(bx, by, 44, 44, hgt, top, left, right);
      }
      // the agent's probe: a pin and a reading
      const [px, py] = iso(10 + 22, -40 + 22, 150);
      K.path(
        [
          [px, py],
          [px, py - 50],
        ],
        "#1a2a3a",
        2,
      );
      K.circle(px, py - 56, 8, "#1a2a3a");
      K.circle(px, py - 56, 3.5, "#fff");
      K.box(px + 16, py - 92, 186, 56, 10, "#1a2a3a");
      K.text(
        "Block 14 · 62% under 30",
        px + 28,
        py - 70,
        `700 12px ${INTER}`,
        "#ffffff",
      );
      K.text(
        "asked: more spaces to meet",
        px + 28,
        py - 52,
        `500 10px ${INTER}`,
        "#a8e6d0",
      );
      // legend
      const lg = [
        ["#7ad6b8", "low"],
        ["#ffc06a", "mid"],
        ["#ff7a5a", "high"],
      ];
      lg.forEach(([c, t], i) => {
        K.box(22, h - 72 + i * 18, 12, 12, 3, c);
        K.text(t, 40, h - 62 + i * 18, `500 10px ${INTER}`, "#3a5a50");
      });
      K.text("Commons", 22, 34, `800 18px ${INTER}`, "#1a2a3a");
    },
  },
  {
    id: "idea-dance-steps",
    cat: "Culture and society",
    /** A folk-dance teacher drawing a dancer's turn as a gold ribbon, with numbered steps on the floor */
    draw(g, K) {
      const { w, h } = K;
      K.fill("#c8102e");
      g.fillStyle = K.rad(w * 0.42, h * 0.5, 20, w * 0.7, [
        [0, "rgba(255,120,80,0.5)"],
        [1, "rgba(60,0,10,0.6)"],
      ]);
      g.fillRect(0, 0, w, h);
      // floor ellipse and numbered steps
      const fx = w * 0.42;
      const fy = h * 0.84;
      g.strokeStyle = "rgba(255,230,200,0.4)";
      g.lineWidth = 2;
      g.beginPath();
      g.ellipse(fx, fy, 210, 44, 0, 0, TAU);
      g.stroke();
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * TAU + 0.3;
        const x = fx + Math.cos(a) * 210;
        const y = fy + Math.sin(a) * 44;
        g.fillStyle = i < 5 ? "#ffd23a" : "rgba(255,230,200,0.35)";
        g.beginPath();
        g.ellipse(x, y, 13, 6, a, 0, TAU);
        g.fill();
        K.text(
          `${i + 1}`,
          x,
          y - 12,
          `400 20px ${BEBAS}`,
          i < 5 ? "#ffd23a" : "rgba(255,230,200,0.5)",
          "center",
        );
      }
      // the ribbon: a spiral of gold around the dancer
      g.save();
      g.shadowColor = "rgba(255,200,60,0.8)";
      g.shadowBlur = 18;
      for (let k = 0; k < 2; k++) {
        g.strokeStyle = k ? "#fff2a0" : "#ffb81a";
        g.lineWidth = k ? 3 : 14;
        g.beginPath();
        for (let i = 0; i <= 140; i++) {
          const t = i / 140;
          const a = t * TAU * 1.6 + 0.4;
          const x = fx + Math.cos(a) * (60 + t * 150);
          const y = h * 0.78 - t * h * 0.6 + Math.sin(a) * 30;
          i ? g.lineTo(x, y) : g.moveTo(x, y);
        }
        g.stroke();
      }
      g.restore();
      // the dancer, a black silhouette mid-turn with a flared skirt
      g.fillStyle = "#14040a";
      g.beginPath();
      g.arc(fx + 6, h * 0.24, 16, 0, TAU);
      g.fill();
      g.beginPath();
      g.moveTo(fx - 4, h * 0.3);
      g.lineTo(fx + 16, h * 0.3);
      g.lineTo(fx + 20, h * 0.5);
      g.quadraticCurveTo(fx + 110, h * 0.62, fx + 90, h * 0.7);
      g.quadraticCurveTo(fx, h * 0.64, fx - 80, h * 0.68);
      g.quadraticCurveTo(fx - 70, h * 0.58, fx - 6, h * 0.5);
      g.closePath();
      g.fill();
      // arms up, one out
      g.strokeStyle = "#14040a";
      g.lineWidth = 9;
      g.lineCap = "round";
      K.path(
        [
          [fx, h * 0.33],
          [fx - 34, h * 0.2],
          [fx - 26, h * 0.1],
        ],
        "#14040a",
        9,
      );
      K.path(
        [
          [fx + 14, h * 0.33],
          [fx + 70, h * 0.36],
          [fx + 104, h * 0.3],
        ],
        "#14040a",
        9,
      );
      // legs
      K.path(
        [
          [fx - 8, h * 0.68],
          [fx - 14, h * 0.82],
        ],
        "#14040a",
        9,
      );
      K.path(
        [
          [fx + 18, h * 0.68],
          [fx + 34, h * 0.8],
        ],
        "#14040a",
        9,
      );
      // the poster type
      K.text("TURN", w - 24, 96, `900 92px ${FLEX}`, "#ffd23a", "right");
      K.text(
        "on 5, then clap",
        w - 26,
        128,
        `600 26px ${CAVEAT}`,
        "#fff2e0",
        "right",
      );
      K.text(
        "Step 5 of 8 · slower ×0.75",
        w - 26,
        h - 22,
        `600 11px ${INTER}`,
        "rgba(255,240,220,0.8)",
        "right",
      );
    },
  },
  {
    id: "idea-mural-street",
    cat: "Culture and society",
    /** A community-mural agent projecting the design square by square while neighbours paint it in */
    draw(g, K) {
      const { w, h, R } = K;
      // sky and street
      K.fill("#8ad8ff");
      g.fillStyle = "#c8c0b0";
      g.fillRect(0, h * 0.86, w, h);
      // the wall
      const wx = 20;
      const wy = 30;
      const ww = w - 40;
      const wh = h * 0.86 - 30;
      g.fillStyle = "#f2ebe0";
      g.fillRect(wx, wy, ww, wh);
      // the mural: painted part on the left two thirds
      const done = wx + ww * 0.64;
      g.save();
      g.beginPath();
      g.rect(wx, wy, done - wx, wh);
      g.clip();
      g.fillStyle = "#ffcf3a";
      g.fillRect(wx, wy, ww, wh);
      K.circle(wx + 150, wy + 120, 90, "#ff6a3a");
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * TAU;
        K.path(
          [
            [wx + 150 + Math.cos(a) * 100, wy + 120 + Math.sin(a) * 100],
            [wx + 150 + Math.cos(a) * 140, wy + 120 + Math.sin(a) * 140],
          ],
          "#ff6a3a",
          10,
        );
      }
      // waves of hands / people as bold shapes
      for (let k = 0; k < 3; k++) {
        g.fillStyle = ["#2a6ad0", "#1aa88a", "#6a2ab8"][k];
        g.beginPath();
        g.moveTo(wx, wy + wh);
        for (let x = wx; x <= wx + ww; x += 12) {
          g.lineTo(
            x,
            wy + wh * (0.55 + k * 0.14) + Math.sin(x * 0.03 + k * 2) * 18,
          );
        }
        g.lineTo(wx + ww, wy + wh);
        g.fill();
      }
      g.restore();
      // the unpainted part: the agent's projected outline and a grid
      g.save();
      g.beginPath();
      g.rect(done, wy, wx + ww - done, wh);
      g.clip();
      g.strokeStyle = "rgba(120,60,200,0.25)";
      g.lineWidth = 1;
      for (let x = done; x < wx + ww; x += 24)
        K.path(
          [
            [x, wy],
            [x, wy + wh],
          ],
          "rgba(120,60,200,0.2)",
          1,
        );
      for (let y = wy; y < wy + wh; y += 24)
        K.path(
          [
            [done, y],
            [wx + ww, y],
          ],
          "rgba(120,60,200,0.2)",
          1,
        );
      g.setLineDash([6, 5]);
      for (let k = 0; k < 3; k++) {
        g.strokeStyle = "#8a3aff";
        g.lineWidth = 2.5;
        g.beginPath();
        for (let x = done - 10; x <= wx + ww; x += 12) {
          const y =
            wy + wh * (0.55 + k * 0.14) + Math.sin(x * 0.03 + k * 2) * 18;
          x > done ? g.lineTo(x, y) : g.moveTo(x, y);
        }
        g.stroke();
      }
      g.setLineDash([]);
      // a square being filled right now, glowing
      K.box(
        done + 24,
        wy + 96,
        48,
        48,
        0,
        "rgba(255,207,58,0.85)",
        "#8a3aff",
        2.5,
      );
      glow(g, K, done + 48, wy + 120, 60, "rgba(180,120,255,0.45)", null);
      K.text(
        "B4",
        done + 48,
        wy + 126,
        `700 14px ${MONO}`,
        "#3a1a7a",
        "center",
      );
      g.restore();
      // the painted edge, drippy
      for (let i = 0; i < 9; i++) {
        const y = wy + R() * wh;
        K.box(
          done - 3,
          y,
          6,
          14 + R() * 30,
          3,
          ["#ffcf3a", "#2a6ad0", "#1aa88a"][i % 3],
        );
      }
      // a ladder and painters
      const lx = done + 10;
      K.path(
        [
          [lx, h * 0.88],
          [lx + 30, wy + 140],
        ],
        "#5a3a20",
        5,
      );
      K.path(
        [
          [lx + 30, h * 0.88],
          [lx + 60, wy + 140],
        ],
        "#5a3a20",
        5,
      );
      for (let i = 1; i < 8; i++) {
        const t = i / 8;
        K.path(
          [
            [lx + 30 * t, h * 0.88 - (h * 0.88 - wy - 140) * t],
            [lx + 30 + 30 * t, h * 0.88 - (h * 0.88 - wy - 140) * t],
          ],
          "#5a3a20",
          3,
        );
      }
      const painter = (x, y, col) => {
        K.circle(x, y - 46, 9, "#3a2a2a");
        K.box(x - 11, y - 36, 22, 30, 8, col);
        K.path(
          [
            [x - 6, y - 6],
            [x - 8, y + 16],
          ],
          "#2a2a4a",
          6,
        );
        K.path(
          [
            [x + 6, y - 6],
            [x + 8, y + 16],
          ],
          "#2a2a4a",
          6,
        );
      };
      painter(lx + 30, wy + 230, "#ff4a8a");
      painter(w * 0.2, h * 0.86, "#1a1a1a");
      painter(w * 0.32, h * 0.86, "#ffffff");
      // the brief, a projected chip
      K.box(wx + ww - 186, wy + wh - 50, 172, 38, 19, "#8a3aff");
      K.text(
        "63 squares left · 11 painting",
        wx + ww - 100,
        wy + wh - 26,
        `600 10.5px ${INTER}`,
        "#fff",
        "center",
      );
    },
  },
];
