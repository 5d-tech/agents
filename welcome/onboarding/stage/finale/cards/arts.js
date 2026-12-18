// The arts set for the wall: agents with scenes for games, film, stories,
// art and music. Each card is one frame of such an agent at work.
import { BEBAS, INTER, MONO, rng, SERIF } from "../cardkit.js";

const CAVEAT = "Caveat, cursive";
const CORM = '"Cormorant Garamond", Georgia, serif';
const TAU = Math.PI * 2;

// ── Local helpers ──

// Grain: n tiny marks over a rect, in one colour, random alpha.
function grain(g, K, n, color, x = 0, y = 0, w = K.w, h = K.h, size = 1.2) {
  const { R } = K;
  g.fillStyle = color;
  for (let i = 0; i < n; i++) {
    g.globalAlpha = R() * 0.5;
    g.fillRect(x + R() * w, y + R() * h, size, size);
  }
  g.globalAlpha = 1;
}

// A soft glow: radial gradient from colour to clear.
function glow(g, K, x, y, r, color, a = 1) {
  g.save();
  g.globalAlpha = a;
  g.globalCompositeOperation = "lighter";
  g.fillStyle = K.rad(x, y, 0, r, [
    [0, color],
    [1, "rgba(0,0,0,0)"],
  ]);
  g.fillRect(x - r, y - r, r * 2, r * 2);
  g.restore();
}

// A vignette darkening the edges.
function vignette(g, K, a = 0.55) {
  const { w, h } = K;
  g.fillStyle = K.rad(w / 2, h / 2, Math.min(w, h) * 0.35, w * 0.75, [
    [0, "rgba(0,0,0,0)"],
    [1, `rgba(0,0,0,${a})`],
  ]);
  g.fillRect(0, 0, w, h);
}

// A smooth curve through points (Catmull-Rom as béziers).
function curve(g, pts) {
  g.moveTo(pts[0][0], pts[0][1]);
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] || p2;
    g.bezierCurveTo(
      p1[0] + (p2[0] - p0[0]) / 6,
      p1[1] + (p2[1] - p0[1]) / 6,
      p2[0] - (p3[0] - p1[0]) / 6,
      p2[1] - (p3[1] - p1[1]) / 6,
      p2[0],
      p2[1],
    );
  }
}

export default [
  // ── Gaming ──
  {
    id: "arts-dungeon-master",
    cat: "Gaming",
    /** A dungeon-master agent narrating over a tabletop map: a lit room, minis, dice */
    draw(g, K) {
      const { w, h, R } = K;
      // the wooden table
      K.fill(
        K.lin(0, 0, w, h, [
          [0, "#3a2214"],
          [1, "#1e110a"],
        ]),
      );
      g.strokeStyle = "rgba(0,0,0,0.25)";
      g.lineWidth = 1;
      for (let i = 0; i < 60; i++) {
        const y = R() * h;
        g.beginPath();
        g.moveTo(0, y);
        g.bezierCurveTo(w * 0.3, y + R() * 8 - 4, w * 0.6, y - R() * 8, w, y);
        g.stroke();
      }
      // the map: a parchment sheet, slightly turned
      g.save();
      g.translate(w * 0.47, h * 0.52);
      g.rotate(-0.06);
      const mw = 470;
      const mh = 300;
      g.shadowColor = "rgba(0,0,0,0.6)";
      g.shadowBlur = 24;
      g.shadowOffsetY = 8;
      K.box(-mw / 2, -mh / 2, mw, mh, 4, "#d9c49a");
      g.shadowColor = "transparent";
      // dungeon rooms: dark stone floors on the parchment
      const rooms = [
        [-200, -120, 150, 110],
        [-30, -130, 120, 90],
        [110, -90, 110, 150],
        [-190, 20, 110, 100],
        [-60, 0, 150, 120],
      ];
      g.fillStyle = "#4a3b2c";
      for (const [x, y, ww, hh] of rooms) g.fillRect(x, y, ww, hh);
      // corridors
      g.fillRect(-50, -90, 30, 20);
      g.fillRect(90, -70, 30, 20);
      g.fillRect(-150, -10, 20, 40);
      g.fillRect(-80, 50, 30, 20);
      g.fillRect(90, 30, 30, 20);
      // grid on floors
      g.strokeStyle = "rgba(217,196,154,0.18)";
      for (const [x, y, ww, hh] of rooms) {
        for (let gx = x; gx <= x + ww; gx += 20) {
          g.beginPath();
          g.moveTo(gx, y);
          g.lineTo(gx, y + hh);
          g.stroke();
        }
        for (let gy = y; gy <= y + hh; gy += 20) {
          g.beginPath();
          g.moveTo(x, gy);
          g.lineTo(x + ww, gy);
          g.stroke();
        }
      }
      grain(g, K, 900, "#6b4f2a", -mw / 2, -mh / 2, mw, mh, 1.5);
      g.restore();
      // the narrator's spotlight on the big room: everything else dims
      g.save();
      g.fillStyle = "rgba(10,5,0,0.7)";
      g.beginPath();
      g.rect(0, 0, w, h);
      g.arc(w * 0.47, h * 0.6, 115, 0, TAU, true);
      g.fill("evenodd");
      g.restore();
      glow(g, K, w * 0.47, h * 0.6, 140, "rgba(255,170,70,0.75)");
      // the minis: heroes (blue, green) and a red beast
      const mini = (x, y, r, c, hi) => {
        K.circle(x + 3, y + 5, r + 2, "rgba(0,0,0,0.5)");
        K.circle(x, y, r + 2, "#222");
        g.fillStyle = K.rad(x - r * 0.4, y - r * 0.5, 1, r * 1.3, [
          [0, hi],
          [1, c],
        ]);
        g.beginPath();
        g.arc(x, y, r, 0, TAU);
        g.fill();
        // head
        K.circle(x, y - r * 0.15, r * 0.42, hi);
      };
      mini(w * 0.4, h * 0.66, 11, "#2f5fd0", "#9cc2ff");
      mini(w * 0.46, h * 0.72, 11, "#2c9a55", "#a6f0b8");
      mini(w * 0.53, h * 0.53, 22, "#9c1f1f", "#ff8a6a");
      // the agent's ghost arrow: where the beast moves
      g.strokeStyle = "rgba(255,220,150,0.9)";
      g.setLineDash([6, 6]);
      g.lineWidth = 2.5;
      g.beginPath();
      g.moveTo(w * 0.53, h * 0.53 + 24);
      g.quadraticCurveTo(w * 0.52, h * 0.66, w * 0.43, h * 0.66);
      g.stroke();
      g.setLineDash([]);
      // dice, close to the camera
      const die = (x, y, s, rot, c, pips) => {
        g.save();
        g.translate(x, y);
        g.rotate(rot);
        g.shadowColor = "rgba(0,0,0,0.6)";
        g.shadowBlur = 10;
        g.shadowOffsetY = 5;
        K.box(-s / 2, -s / 2, s, s, s * 0.2, c);
        g.shadowColor = "transparent";
        K.box(-s / 2, -s / 2, s, s * 0.35, s * 0.2, "rgba(255,255,255,0.18)");
        for (const [px, py] of pips)
          K.circle(px * s * 0.28, py * s * 0.28, s * 0.08, "#fff");
        g.restore();
      };
      die(w * 0.86, h * 0.8, 44, 0.3, "#b0203a", [
        [-1, -1],
        [0, 0],
        [1, 1],
        [-1, 1],
        [1, -1],
      ]);
      die(w * 0.94, h * 0.62, 34, -0.4, "#6a2bb0", [
        [-1, -1],
        [1, 1],
      ]);
      // the narration, as a scroll caption
      K.box(
        24,
        h - 62,
        250,
        40,
        6,
        "rgba(20,10,4,0.82)",
        "rgba(255,190,110,0.6)",
        1.5,
      );
      K.text(
        "The door groans open…",
        38,
        h - 37,
        `italic 500 16px ${SERIF}`,
        "#ffd9a0",
      );
      K.text("WARDEN OF TALES", 24, 30, `15px ${BEBAS}`, "#ffbf70");
      vignette(g, K, 0.5);
    },
  },
  {
    id: "arts-speedrun-ghost",
    cat: "Gaming",
    /** A speedrun coach drawing a ghost route over a pixel-art platformer level */
    draw(g, K) {
      const { w, h } = K;
      const P = 16;
      K.fill(
        K.lin(0, 0, 0, h, [
          [0, "#2b9be0"],
          [0.7, "#8fd6ff"],
          [1, "#c6f0ff"],
        ]),
      );
      // pixel clouds
      const cloud = (x, y) => {
        g.fillStyle = "#fff";
        for (const [cx, cy, cw] of [
          [0, 1, 5],
          [1, 0, 3],
          [-1, 2, 7],
        ])
          g.fillRect(x + cx * P, y + cy * P, cw * P, P);
      };
      cloud(60, 40);
      cloud(380, 70);
      // far pixel hills
      g.fillStyle = "#3fb070";
      for (let x = 0; x < w; x += P) {
        const hh = Math.round((Math.sin(x * 0.012) * 3 + 6) | 0) * P;
        g.fillRect(x, h * 0.7 - hh, P, hh + 200);
      }
      // ground
      const gy = Math.round((h * 0.78) / P) * P;
      const pit = [10, 14];
      for (let i = 0; i < w / P; i++) {
        if (i >= pit[0] && i < pit[1]) continue;
        g.fillStyle = "#9b5a2a";
        g.fillRect(i * P, gy, P, h - gy);
        g.fillStyle = "#6e3a16";
        g.fillRect(i * P + 2, gy + 20, 4, 4);
        g.fillRect(i * P + 9, gy + 36, 4, 4);
        g.fillStyle = "#57d14a";
        g.fillRect(i * P, gy, P, 6);
      }
      // platforms and blocks
      const brick = (bx, by) => {
        g.fillStyle = "#d8732e";
        g.fillRect(bx, by, P, P);
        g.fillStyle = "#8a3d10";
        g.fillRect(bx, by + P - 3, P, 3);
        g.fillRect(bx + P - 3, by, 3, P);
        g.fillStyle = "#ffb37a";
        g.fillRect(bx, by, P - 3, 3);
      };
      for (let i = 0; i < 5; i++) brick(240 + i * P, gy - 5 * P);
      for (let i = 0; i < 4; i++) brick(400 + i * P, gy - 9 * P);
      // a crystal tower
      for (let j = 0; j < 5; j++) {
        g.fillStyle = j % 2 ? "#a24ad8" : "#c77aff";
        g.fillRect(544, gy - (j + 1) * P, 2 * P, P);
      }
      g.fillStyle = "#ffe6ff";
      g.fillRect(548, gy - 5 * P, 5, 5 * P);
      g.fillStyle = "#ffd23f";
      g.fillRect(552 - 4, gy - 6 * P - 4, P + 8, P);
      // the hero, pixel by pixel, mid jump
      const hero = (x, y, a) => {
        g.globalAlpha = a;
        const px = 4;
        const map = [
          "..rrrr..",
          ".rrrrrr.",
          ".sseses.",
          "..ssss..",
          ".bbrrbb.",
          "bbbbbbbb",
          ".bb..bb.",
          "kk....kk",
        ];
        const col = {
          r: "#2fd08a",
          s: "#ffd9b0",
          e: "#222",
          b: "#ff8a1e",
          k: "#3a2a6a",
        };
        map.forEach((row, j) => {
          [...row].forEach((ch, i) => {
            if (col[ch]) {
              g.fillStyle = col[ch];
              g.fillRect(x + i * px, y + j * px, px, px);
            }
          });
        });
        g.globalAlpha = 1;
      };
      // the ghost route: the coach's ideal line, a glowing arc of afterimages
      const route = [
        [40, gy - 32],
        [130, gy - 32],
        [200, gy - 130],
        [260, gy - 5 * P - 32],
        [330, gy - 5 * P - 32],
        [390, gy - 9 * P - 60],
        [440, gy - 9 * P - 32],
        [500, gy - 9 * P - 40],
        [560, gy - 5 * P - 60],
        [620, gy - 5 * P - 50],
      ];
      g.save();
      g.shadowColor = "#00fff0";
      g.shadowBlur = 14;
      g.strokeStyle = "rgba(0,255,240,0.95)";
      g.lineWidth = 4;
      g.setLineDash([2, 10]);
      g.lineCap = "round";
      g.beginPath();
      curve(g, route);
      g.stroke();
      g.restore();
      // ghost frames along the line
      for (const [i, a] of [
        [2, 0.25],
        [4, 0.35],
        [6, 0.45],
      ]) {
        const [x, y] = route[i];
        g.save();
        g.globalCompositeOperation = "lighter";
        hero(x - 16, y - 16, a);
        g.restore();
      }
      hero(route[8][0] - 16, route[8][1] - 16, 1);
      // splits panel in the corner, pixel font feel
      K.box(w - 176, 16, 160, 74, 4, "rgba(10,10,40,0.85)", "#00fff0", 2);
      K.text("SPLIT 3", w - 164, 38, `16px ${BEBAS}`, "#9ff");
      K.text("-0.42", w - 30, 38, `16px ${BEBAS}`, "#5aff7a", "right");
      K.text("1:07.38", w - 96, 76, `34px ${BEBAS}`, "#fff", "center");
      // pace bar
      K.box(16, 16, 200, 14, 2, "rgba(10,10,40,0.7)");
      K.box(18, 18, 150, 10, 1, "#ffd23f");
      K.text("GHOSTLINE", 16, 50, `18px ${BEBAS}`, "#0a2a5a");
      grain(g, K, 300, "#fff", 0, 0, w, h * 0.6, 2);
    },
  },
  {
    id: "arts-level-forge",
    cat: "Gaming",
    /** A level-building agent raising an isometric floating island, block by block */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.lin(0, 0, 0, h, [
          [0, "#ffd6e8"],
          [0.5, "#c9b8ff"],
          [1, "#8a7bf0"],
        ]),
      );
      // soft far clouds
      for (let i = 0; i < 12; i++)
        K.circle(
          R() * w,
          h * 0.8 + R() * 60,
          40 + R() * 50,
          "rgba(255,255,255,0.35)",
        );
      const s = 26; // tile half-width
      const ox = w / 2;
      const oy = h * 0.36;
      const iso = (i, j, k) => [
        ox + (i - j) * s,
        oy + (i + j) * s * 0.5 - k * s * 0.9,
      ];
      const cube = (i, j, k, top, left, right, a = 1) => {
        const [x, y] = iso(i, j, k);
        const z = s * 0.9;
        g.globalAlpha = a;
        g.fillStyle = top;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x + s, y + s * 0.5);
        g.lineTo(x, y + s);
        g.lineTo(x - s, y + s * 0.5);
        g.closePath();
        g.fill();
        g.fillStyle = left;
        g.beginPath();
        g.moveTo(x - s, y + s * 0.5);
        g.lineTo(x, y + s);
        g.lineTo(x, y + s + z);
        g.lineTo(x - s, y + s * 0.5 + z);
        g.closePath();
        g.fill();
        g.fillStyle = right;
        g.beginPath();
        g.moveTo(x + s, y + s * 0.5);
        g.lineTo(x, y + s);
        g.lineTo(x, y + s + z);
        g.lineTo(x + s, y + s * 0.5 + z);
        g.closePath();
        g.fill();
        g.globalAlpha = 1;
      };
      const N = 6;
      // island underside: a hanging rock cone
      const [cx, cy] = iso(N / 2 - 0.5, N / 2 - 0.5, -1);
      g.fillStyle = K.lin(cx, cy, cx, cy + 180, [
        [0, "#6b4a8a"],
        [1, "#2a1a4a"],
      ]);
      g.beginPath();
      g.moveTo(cx - N * s, cy - 20);
      g.lineTo(cx + N * s, cy - 20);
      g.lineTo(cx + 40, cy + 120);
      g.lineTo(cx, cy + 190);
      g.lineTo(cx - 50, cy + 110);
      g.closePath();
      g.fill();
      // ground layer
      const water = new Set(["4,0", "5,0", "5,1", "4,1", "5,2"]);
      for (let k = 0; k < 2; k++)
        for (let i = 0; i < N; i++)
          for (let j = 0; j < N; j++) {
            if (k === 1) {
              if (water.has(`${i},${j}`))
                cube(i, j, 1, "#5ee0ff", "#2a9ad0", "#1d7ab0");
              else cube(i, j, 1, "#7ee06a", "#8a5a34", "#6a4024");
            } else cube(i, j, 0, "#8a5a34", "#7a4a28", "#5a3418");
          }
      // trees and a little tower
      const tree = (i, j) => {
        const [x, y] = iso(i, j, 2);
        g.fillStyle = "#6a3f1f";
        g.fillRect(x - 3, y + s * 0.2, 6, 16);
        K.circle(x, y + s * 0.1, 14, "#2fae5a");
        K.circle(x - 5, y - 2, 7, "#6ff08a");
      };
      for (let k = 2; k < 5; k++)
        cube(1, 1, k, "#f2e6d6", "#c9b49a", "#a8927a");
      cube(1, 1, 5, "#ff6a8a", "#d03a6a", "#a82a52");
      tree(3, 1);
      tree(0, 4);
      tree(2, 4);
      tree(4, 4);
      // the block the agent is placing: glowing ghost cube with a beam
      const [bx, by] = iso(3, 3, 4);
      g.save();
      g.globalCompositeOperation = "lighter";
      g.fillStyle = K.lin(bx, 0, bx, by, [
        [0, "rgba(255,255,255,0)"],
        [1, "rgba(255,240,170,0.65)"],
      ]);
      g.beginPath();
      g.moveTo(bx - 6, 0);
      g.lineTo(bx + 6, 0);
      g.lineTo(bx + s, by + s * 0.5);
      g.lineTo(bx - s, by + s * 0.5);
      g.fill();
      g.restore();
      cube(3, 3, 4, "#fff6b0", "#ffd24a", "#f0a820", 0.95);
      glow(g, K, bx, by + s * 0.8, 70, "rgba(255,220,120,0.6)");
      // its landing outline on the ground
      const [lx, ly] = iso(3, 3, 2);
      g.strokeStyle = "#fff";
      g.setLineDash([4, 4]);
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(lx, ly);
      g.lineTo(lx + s, ly + s * 0.5);
      g.lineTo(lx, ly + s);
      g.lineTo(lx - s, ly + s * 0.5);
      g.closePath();
      g.stroke();
      g.setLineDash([]);
      // the toolbar: chunky pastel block palette, bottom
      const cols = ["#7ee06a", "#5ee0ff", "#f2e6d6", "#ff6a8a", "#ffd24a"];
      K.box(w / 2 - 130, h - 54, 260, 42, 14, "rgba(255,255,255,0.75)");
      cols.forEach((c, i) => {
        K.box(w / 2 - 116 + i * 50, h - 46, 30, 26, 7, c);
        if (i === 4)
          K.box(w / 2 - 120 + i * 50, h - 50, 38, 34, 9, null, "#5a3ad0", 3);
      });
      K.brand("Islewright", "#3a2a7a", {
        dot: "#ffd24a",
        font: `700 13px ${INTER}`,
      });
    },
  },
  {
    id: "arts-racing-line",
    cat: "Gaming",
    /** A racing coach painting the ideal line onto a neon night track, from the cockpit */
    draw(g, K) {
      const { w, h, R } = K;
      const hz = h * 0.42;
      K.fill(
        K.lin(0, 0, 0, hz, [
          [0, "#05021a"],
          [0.7, "#2a0a4a"],
          [1, "#ff2a8a"],
        ]),
      );
      // a striped sun
      g.save();
      g.beginPath();
      g.arc(w * 0.5, hz, 90, Math.PI, 0);
      g.clip();
      g.fillStyle = K.lin(0, hz - 90, 0, hz, [
        [0, "#ffe44a"],
        [1, "#ff3a7a"],
      ]);
      g.fillRect(w * 0.5 - 90, hz - 90, 180, 90);
      g.fillStyle = "#2a0a4a";
      for (let i = 0; i < 6; i++)
        g.fillRect(w * 0.5 - 90, hz - 40 + i * 7, 180, 1 + i * 0.8);
      g.restore();
      // mountains
      g.fillStyle = "#12052e";
      g.beginPath();
      g.moveTo(0, hz);
      for (let x = 0; x <= w; x += 30)
        g.lineTo(x, hz - 20 - R() * 40 * Math.abs(Math.sin(x * 0.01)));
      g.lineTo(w, hz);
      g.fill();
      // ground
      g.fillStyle = "#0a0218";
      g.fillRect(0, hz, w, h);
      // the grid
      g.strokeStyle = "rgba(160,60,255,0.55)";
      g.lineWidth = 1;
      for (let i = -20; i <= 20; i++) {
        g.beginPath();
        g.moveTo(w / 2 + i * 8, hz);
        g.lineTo(w / 2 + i * 120, h);
        g.stroke();
      }
      for (let i = 1; i < 14; i++) {
        const y = hz + (h - hz) * (i / 14) ** 2;
        g.beginPath();
        g.moveTo(0, y);
        g.lineTo(w, y);
        g.stroke();
      }
      // the road, curving right
      const road = (t, side) => {
        const y = hz + (h - hz) * t;
        const cx = w / 2 + (1 - t) ** 2 * 160 - t * 20;
        const half = 6 + t * 300;
        return [cx + side * half, y];
      };
      g.fillStyle = "#16062a";
      g.beginPath();
      for (let t = 0; t <= 1.001; t += 0.05) g.lineTo(...road(t, -1));
      for (let t = 1; t >= 0; t -= 0.05) g.lineTo(...road(t, 1));
      g.fill();
      // road edges in neon
      for (const [side, c] of [
        [-1, "#00e5ff"],
        [1, "#ff2ad0"],
      ]) {
        g.save();
        g.shadowColor = c;
        g.shadowBlur = 12;
        g.strokeStyle = c;
        g.lineWidth = 3;
        g.beginPath();
        for (let t = 0; t <= 1.001; t += 0.05) g.lineTo(...road(t, side));
        g.stroke();
        g.restore();
      }
      // the coach's ideal line: a ribbon from braking (red) to throttle (green)
      g.save();
      g.shadowColor = "rgba(120,255,160,0.8)";
      g.shadowBlur = 14;
      for (let t = 0.02; t < 1; t += 0.02) {
        const s = Math.sin(t * Math.PI * 1.2) * 0.55;
        const [x0, y0] = road(t, s);
        const [x1, y1] = road(
          t + 0.02,
          Math.sin((t + 0.02) * Math.PI * 1.2) * 0.55,
        );
        const brake = t > 0.35 && t < 0.6;
        g.strokeStyle = brake ? "rgba(255,60,60,0.95)" : "rgba(90,255,140,0.9)";
        g.lineWidth = 4 + t * 40;
        g.lineCap = "round";
        g.beginPath();
        g.moveTo(x0, y0);
        g.lineTo(x1, y1);
        g.stroke();
      }
      g.restore();
      // cockpit: dash silhouette and the wheel
      g.fillStyle = "#020008";
      g.beginPath();
      g.moveTo(0, h);
      g.lineTo(0, h - 40);
      g.quadraticCurveTo(w / 2, h - 90, w, h - 40);
      g.lineTo(w, h);
      g.fill();
      g.strokeStyle = "#1a0a30";
      g.lineWidth = 18;
      g.beginPath();
      g.arc(w / 2, h + 40, 120, Math.PI * 1.1, Math.PI * 1.9);
      g.stroke();
      // the call
      K.text("BRAKE · 120", 24, hz + 60, `34px ${BEBAS}`, "#ff5a5a");
      K.text("APEX IN 3", 24, hz + 86, `22px ${BEBAS}`, "#9cffc0");
      K.text("LINECALLER", 20, 30, `18px ${BEBAS}`, "#00e5ff");
      // speed
      K.text("212", w / 2, h - 30, `40px ${BEBAS}`, "#ff2ad0", "center");
    },
  },
  {
    id: "arts-bullet-garden",
    cat: "Gaming",
    /** A boss-fight designer growing a bullet pattern: spirals of glowing shots around a boss */
    draw(g, K) {
      const { w, h } = K;
      K.fill("#05060f");
      // starfield
      grain(g, K, 400, "#fff", 0, 0, w, h, 1.5);
      const cx = w * 0.55;
      const cy = h * 0.42;
      // the pattern: three spirals of bullets in different colours
      g.save();
      g.globalCompositeOperation = "lighter";
      const arms = [
        ["#ff3a8a", 0, 1],
        ["#3ad0ff", 0.7, 1],
        ["#ffe04a", 1.4, 1],
      ];
      for (const [c, a0] of arms) {
        for (let i = 0; i < 70; i++) {
          const r = 30 + i * 5.5;
          const a = a0 + i * 0.09;
          if (i % 2) continue;
          g.globalAlpha = Math.max(0.15, 1 - i / 80);
          for (let k = 0; k < 3; k++) {
            const aa = a + (k * TAU) / 3;
            const x = cx + Math.cos(aa) * r;
            const y = cy + Math.sin(aa) * r;
            const sz = 2 + i * 0.06;
            K.circle(x, y, sz * 2.2, `${c}33`);
            K.circle(x, y, sz, c);
            K.circle(x, y, sz * 0.45, "#fff");
          }
        }
      }
      g.restore();
      g.globalAlpha = 1;
      // the boss: a crystalline eye
      glow(g, K, cx, cy, 150, "rgba(255,80,180,0.7)");
      g.save();
      g.translate(cx, cy);
      g.scale(1.6, 1.6);
      g.fillStyle = K.lin(-40, -40, 40, 40, [
        [0, "#ffb0e0"],
        [0.5, "#a0206a"],
        [1, "#2a0420"],
      ]);
      g.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * TAU;
        const r = i % 2 ? 26 : 44;
        g.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      g.closePath();
      g.fill();
      K.circle(0, 0, 15, "#fff");
      K.circle(0, 0, 8, "#1a0010");
      K.circle(-3, -3, 3, "#fff");
      g.restore();
      // the player's ship, threading the gap, with the agent's safe path
      const sx = w * 0.3;
      const sy = h * 0.82;
      g.strokeStyle = "rgba(140,255,170,0.9)";
      g.lineWidth = 2;
      g.setLineDash([3, 6]);
      g.beginPath();
      g.moveTo(sx, sy);
      g.bezierCurveTo(sx + 40, sy - 60, sx - 30, sy - 110, sx + 30, sy - 160);
      g.stroke();
      g.setLineDash([]);
      g.save();
      g.translate(sx, sy);
      glow(g, K, 0, 0, 30, "rgba(140,255,170,0.7)");
      g.fillStyle = "#e8fff0";
      g.beginPath();
      g.moveTo(0, -16);
      g.lineTo(11, 12);
      g.lineTo(0, 6);
      g.lineTo(-11, 12);
      g.closePath();
      g.fill();
      g.restore();
      // the designer's knobs: a slim strip at the side, in the game's style
      const kx = w - 70;
      K.box(w - 120, 30, 104, 240, 14, "rgba(8,10,24,0.88)", "#3a4070", 1.5);
      for (const [i, lab, v] of [
        [0, "ARMS", 0.6],
        [1, "SPIN", 0.35],
        [2, "RATE", 0.8],
      ]) {
        const y = 70 + i * 74;
        K.circle(kx, y, 22, "#11142a", "#3a4070", 2);
        g.strokeStyle = "#ffe04a";
        g.lineWidth = 4;
        g.beginPath();
        g.arc(kx, y, 22, Math.PI * 0.75, Math.PI * 0.75 + Math.PI * 1.5 * v);
        g.stroke();
        K.text(lab, kx, y + 40, `14px ${BEBAS}`, "#8a90c0", "center");
      }
      K.text("PATTERNSMITH", 20, 32, `22px ${BEBAS}`, "#ff3a8a");
      K.text("wave 7 · 312 shots", 20, 52, `11px ${MONO}`, "#8a90c0");
    },
  },
  // ── Film ──
  {
    id: "arts-cutting-room",
    cat: "Film",
    /** A film-editing agent marking a cut: a lit desert frame above, the timeline below */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill("#0b0b0e");
      // the frame, letterboxed
      const fx = 40;
      const fy = 26;
      const fw = w - 80;
      const fh = h * 0.56;
      g.save();
      g.beginPath();
      g.rect(fx, fy, fw, fh);
      g.clip();
      g.fillStyle = K.lin(0, fy, 0, fy + fh, [
        [0, "#2a1640"],
        [0.45, "#e0603a"],
        [0.7, "#ffc070"],
        [1, "#ffd9a0"],
      ]);
      g.fillRect(fx, fy, fw, fh);
      // two moons
      K.circle(fx + fw * 0.72, fy + fh * 0.3, 34, "#fff0d0");
      K.circle(fx + fw * 0.8, fy + fh * 0.18, 12, "#ffe0c0");
      glow(g, K, fx + fw * 0.72, fy + fh * 0.3, 110, "rgba(255,220,170,0.6)");
      // dunes in layers
      const dune = (base, amp, c, ph) => {
        g.fillStyle = c;
        g.beginPath();
        g.moveTo(fx, fy + fh);
        for (let x = 0; x <= fw; x += 8)
          g.lineTo(
            fx + x,
            fy +
              fh * base -
              Math.sin(x * 0.008 + ph) * amp -
              Math.sin(x * 0.021 + ph) * amp * 0.3,
          );
        g.lineTo(fx + fw, fy + fh);
        g.fill();
      };
      dune(0.68, 14, "#b0503a", 1);
      dune(0.8, 18, "#6a2a2a", 3);
      dune(0.92, 10, "#2a0e18", 5);
      // the lone walker and their long shadow
      const wx = fx + fw * 0.36;
      const wy = fy + fh * 0.79;
      g.fillStyle = "#1a0810";
      g.beginPath();
      g.ellipse(wx - 40, wy + 2, 46, 3, 0, 0, TAU);
      g.fill();
      g.fillRect(wx - 3, wy - 26, 6, 26);
      K.circle(wx, wy - 30, 5, "#1a0810");
      g.beginPath();
      g.moveTo(wx - 5, wy - 22);
      g.lineTo(wx - 14, wy - 4);
      g.lineTo(wx + 3, wy - 10);
      g.fill();
      grain(g, K, 1400, "#000", fx, fy, fw, fh, 1.5);
      g.restore();
      // letterbox bars and a safe-frame corner
      g.fillStyle = "#000";
      g.fillRect(fx, fy, fw, 18);
      g.fillRect(fx, fy + fh - 18, fw, 18);
      K.text("SC 14 · TK 3", fx + 10, fy + 13, `10px ${MONO}`, "#ffb070");
      K.text(
        "01:12:44:09",
        fx + fw - 10,
        fy + 13,
        `10px ${MONO}`,
        "#ffb070",
        "right",
      );
      // the timeline
      const ty = fy + fh + 22;
      const tracks = [
        ["#3a7bd5", [0, 90, 96, 210, 216, 330, 336, 470, 476, 560]],
        ["#8a4ad5", [40, 170, 250, 400, 420, 520]],
        ["#2fae7a", [0, 560]],
      ];
      tracks.forEach(([c, cuts], ti) => {
        const y = ty + ti * 30;
        for (let i = 0; i < cuts.length; i += 2) {
          K.box(fx + cuts[i], y, cuts[i + 1] - cuts[i], 24, 4, c);
          K.box(
            fx + cuts[i],
            y,
            cuts[i + 1] - cuts[i],
            6,
            3,
            "rgba(255,255,255,0.25)",
          );
        }
      });
      // the audio track as a waveform
      const ay = ty + 60 + 12;
      g.fillStyle = "#c8ffe0";
      for (let x = 0; x < fw; x += 3) {
        const a = (Math.sin(x * 0.05) * 0.5 + 0.6) * (3 + R() * 8);
        g.fillRect(fx + x, ay - a, 2, a * 2);
      }
      // the playhead
      const px = fx + 300;
      g.fillStyle = "#ff3a3a";
      g.fillRect(px - 1, ty - 14, 3, h - ty + 14);
      g.beginPath();
      g.moveTo(px - 8, ty - 16);
      g.lineTo(px + 9, ty - 16);
      g.lineTo(px + 0.5, ty - 6);
      g.fill();
      // the agent's suggested cut: a glowing marker and a note
      const cx = fx + 400;
      g.save();
      g.shadowColor = "#ffd23f";
      g.shadowBlur = 16;
      g.strokeStyle = "#ffd23f";
      g.lineWidth = 3;
      g.setLineDash([5, 4]);
      g.beginPath();
      g.moveTo(cx, ty - 6);
      g.lineTo(cx, ty + 90);
      g.stroke();
      g.restore();
      K.text(
        "cut on the breath",
        cx + 10,
        ty - 2,
        `600 20px ${CAVEAT}`,
        "#ffd23f",
      );
      vignette(g, K, 0.4);
    },
  },
  {
    id: "arts-storyboard",
    cat: "Film",
    /** A storyboard agent sketching shots on paper, one panel still being drawn */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill("#f3ecdc");
      grain(g, K, 1600, "#8a7a5a", 0, 0, w, h, 1.2);
      const cols = 3;
      const pw = 180;
      const ph = 112;
      const gx = (w - cols * pw - 2 * 20) / 2;
      const gy = h / 2 - ph - 22;
      const ink = "#1c1a22";
      const hatch = (x, y, ww, hh, step, ang = 1) => {
        g.save();
        g.beginPath();
        g.rect(x, y, ww, hh);
        g.clip();
        g.strokeStyle = "rgba(28,26,34,0.55)";
        g.lineWidth = 1;
        for (let i = -hh; i < ww; i += step) {
          g.beginPath();
          g.moveTo(x + i, y + hh);
          g.lineTo(x + i + hh * ang, y);
          g.stroke();
        }
        g.restore();
      };
      const panels = [];
      for (let r = 0; r < 2; r++)
        for (let c = 0; c < cols; c++)
          panels.push([gx + c * (pw + 20), gy + r * (ph + 44)]);
      // each panel: a different shot, in bold ink
      const shots = [
        (x, y) => {
          // wide: a lighthouse on a cliff, night
          g.fillStyle = ink;
          g.fillRect(x, y, pw, ph);
          g.fillStyle = "#f3ecdc";
          g.beginPath();
          g.moveTo(x + 110, y + 30);
          g.lineTo(x + pw, y + 10);
          g.lineTo(x + pw, y + 50);
          g.closePath();
          g.fill();
          g.fillStyle = "#4a4650";
          g.beginPath();
          g.moveTo(x, y + ph);
          g.lineTo(x, y + 80);
          g.lineTo(x + 120, y + 70);
          g.lineTo(x + 140, y + ph);
          g.fill();
          g.fillStyle = "#f3ecdc";
          g.fillRect(x + 104, y + 30, 10, 42);
        },
        (x, y) => {
          // medium: a figure in a doorway of light
          hatch(x, y, pw, ph, 5);
          g.fillStyle = "#f3ecdc";
          g.fillRect(x + 70, y + 14, 46, ph - 14);
          g.fillStyle = ink;
          K.circle(x + 93, y + 42, 9, ink);
          g.fillRect(x + 84, y + 52, 18, 60);
        },
        (x, y) => {
          // extreme close-up: an eye
          g.strokeStyle = ink;
          g.lineWidth = 4;
          g.beginPath();
          g.moveTo(x + 14, y + ph / 2);
          g.quadraticCurveTo(x + pw / 2, y - 6, x + pw - 14, y + ph / 2);
          g.quadraticCurveTo(x + pw / 2, y + ph + 6, x + 14, y + ph / 2);
          g.stroke();
          K.circle(x + pw / 2, y + ph / 2, 26, ink);
          K.circle(x + pw / 2 - 8, y + ph / 2 - 8, 6, "#f3ecdc");
        },
        (x, y) => {
          // over the shoulder: two heads at a table
          hatch(x, y, pw, ph, 9, -1);
          g.fillStyle = ink;
          g.beginPath();
          g.ellipse(x + 40, y + ph, 50, 60, 0, Math.PI, 0);
          g.fill();
          K.circle(x + 40, y + 46, 24, ink);
          K.circle(x + 128, y + 54, 14, "#f3ecdc", ink, 3);
          g.fillStyle = ink;
          g.fillRect(x + 110, y + 70, 36, 40);
        },
        (x, y) => {
          // a car's headlights on a wet road
          g.fillStyle = ink;
          g.fillRect(x, y, pw, ph);
          g.fillStyle = "#f3ecdc";
          for (const dx of [-28, 28]) {
            g.beginPath();
            g.moveTo(x + pw / 2 + dx, y + 50);
            g.lineTo(x + pw / 2 + dx * 3.2, y + ph);
            g.lineTo(x + pw / 2 + dx * 1.4, y + ph);
            g.fill();
            K.circle(x + pw / 2 + dx, y + 50, 7, "#f3ecdc");
          }
        },
      ];
      panels.forEach(([x, y], i) => {
        g.save();
        g.translate(x + pw / 2, y + ph / 2);
        g.rotate((R() - 0.5) * 0.03);
        g.translate(-x - pw / 2, -y - ph / 2);
        g.shadowColor = "rgba(60,40,10,0.25)";
        g.shadowBlur = 6;
        g.shadowOffsetY = 3;
        g.fillStyle = "#fbf7ee";
        g.fillRect(x - 4, y - 4, pw + 8, ph + 8);
        g.shadowColor = "transparent";
        if (shots[i]) shots[i](x, y);
        g.strokeStyle = ink;
        g.lineWidth = 2.5;
        g.strokeRect(x, y, pw, ph);
        g.restore();
        K.text(
          `${i + 1}${"ABCDEF"[i]}`,
          x,
          y + ph + 20,
          `700 16px ${CAVEAT}`,
          ink,
        );
        K.lines(x + 30, y + ph + 12, pw - 40, 1, 6, "rgba(28,26,34,0.35)", 2.5);
      });
      // the panel being drawn: a few strokes, and the agent's glowing pencil
      const [x6, y6] = panels[5];
      g.strokeStyle = "#2a5bd8";
      g.lineWidth = 3;
      g.lineCap = "round";
      g.beginPath();
      g.moveTo(x6 + 10, y6 + 90);
      g.bezierCurveTo(x6 + 60, y6 + 60, x6 + 100, y6 + 100, x6 + 150, y6 + 70);
      g.stroke();
      g.beginPath();
      g.arc(x6 + 120, y6 + 40, 22, Math.PI * 0.9, Math.PI * 2.2);
      g.stroke();
      const tipX = x6 + 120 + Math.cos(Math.PI * 2.2) * 22;
      const tipY = y6 + 40 + Math.sin(Math.PI * 2.2) * 22;
      glow(g, K, tipX, tipY, 26, "rgba(60,120,255,0.8)");
      g.save();
      g.translate(tipX, tipY);
      g.rotate(-0.8);
      g.fillStyle = "#ffcf4a";
      g.fillRect(4, -5, 70, 10);
      g.fillStyle = "#f0c8a0";
      g.beginPath();
      g.moveTo(0, 0);
      g.lineTo(6, -5);
      g.lineTo(6, 5);
      g.fill();
      g.fillStyle = "#ff8aa0";
      g.fillRect(70, -5, 10, 10);
      g.restore();
      // camera moves in red
      const red = "#e0302a";
      g.strokeStyle = red;
      g.lineWidth = 3;
      const [x2, y2] = panels[1];
      g.beginPath();
      g.moveTo(x2 + 30, y2 + ph - 20);
      g.lineTo(x2 + 150, y2 + ph - 20);
      g.stroke();
      g.fillStyle = red;
      g.beginPath();
      g.moveTo(x2 + 160, y2 + ph - 20);
      g.lineTo(x2 + 146, y2 + ph - 28);
      g.lineTo(x2 + 146, y2 + ph - 12);
      g.fill();
      const [x3, y3] = panels[2];
      K.text("PUSH IN", x3 + pw - 10, y3 + 22, `20px ${BEBAS}`, red, "right");
      // sticky note
      g.save();
      g.translate(w - 110, h - 70);
      g.rotate(0.08);
      g.shadowColor = "rgba(0,0,0,0.2)";
      g.shadowBlur = 8;
      K.box(0, 0, 100, 74, 2, "#ffe36a");
      g.shadowColor = "transparent";
      K.text("6F: she sees", 10, 26, `600 17px ${CAVEAT}`, "#3a2a10");
      K.text("the boat →", 10, 48, `600 17px ${CAVEAT}`, "#3a2a10");
      g.restore();
      K.text("Panelist", 22, 32, `italic 600 18px ${SERIF}`, ink);
    },
  },
  {
    id: "arts-light-plot",
    cat: "Film",
    /** A lighting agent placing lamps on a dark set: coloured beams cross over a seated actor */
    draw(g, K) {
      const { w, h } = K;
      K.fill("#06060a");
      const ax = w * 0.5;
      const ay = h * 0.6;
      // floor
      g.fillStyle = K.rad(ax, ay + 60, 10, 320, [
        [0, "#24202c"],
        [1, "#06060a"],
      ]);
      g.fillRect(0, h * 0.62, w, h);
      // beams: volumetric cones, additive
      const beam = (lx, ly, c, spread) => {
        g.save();
        g.globalCompositeOperation = "lighter";
        const dx = ax - lx;
        const dy = ay - ly;
        const len = Math.hypot(dx, dy) * 1.25;
        const ang = Math.atan2(dy, dx);
        g.translate(lx, ly);
        g.rotate(ang);
        g.fillStyle = K.lin(0, 0, len, 0, [
          [0, `${c}cc`],
          [1, `${c}00`],
        ]);
        g.beginPath();
        g.moveTo(0, -6);
        g.lineTo(len, -len * spread);
        g.lineTo(len, len * spread);
        g.lineTo(0, 6);
        g.fill();
        g.restore();
        // pool on the floor
        g.save();
        g.globalCompositeOperation = "lighter";
        g.fillStyle = K.rad(ax + dx * 0.15, ay + 50, 0, 120, [
          [0, `${c}88`],
          [1, `${c}00`],
        ]);
        g.beginPath();
        g.ellipse(ax + dx * 0.15, ay + 50, 140, 34, 0, 0, TAU);
        g.fill();
        g.restore();
      };
      const lamp = (lx, ly, c, ghost) => {
        // stand
        g.strokeStyle = ghost ? "rgba(255,255,255,0.5)" : "#3a3a48";
        g.lineWidth = 3;
        if (ghost) g.setLineDash([4, 4]);
        g.beginPath();
        g.moveTo(lx, ly);
        g.lineTo(lx, h * 0.92);
        g.moveTo(lx - 22, h * 0.98);
        g.lineTo(lx, h * 0.92);
        g.lineTo(lx + 22, h * 0.98);
        g.stroke();
        g.setLineDash([]);
        g.save();
        g.translate(lx, ly);
        g.rotate(Math.atan2(ay - ly, ax - lx));
        K.box(
          -22,
          -15,
          30,
          30,
          5,
          ghost ? "rgba(255,255,255,0.12)" : "#2a2a34",
          ghost ? "#fff" : "#4a4a58",
          2,
        );
        K.box(6, -13, 6, 26, 2, c);
        g.restore();
        glow(g, K, lx, ly, 34, c);
      };
      beam(w * 0.12, h * 0.22, "#ff2a9a", 0.22);
      beam(w * 0.9, h * 0.14, "#2ad8ff", 0.16);
      beam(w * 0.78, h * 0.5, "#ffb04a", 0.3);
      // the actor on a stool, a silhouette with coloured rim light
      g.fillStyle = "#0a0a10";
      g.fillRect(ax - 3, ay + 6, 6, 50);
      g.fillRect(ax - 22, ay + 52, 44, 4);
      g.beginPath();
      g.ellipse(ax, ay - 20, 26, 34, 0, 0, TAU);
      g.fill();
      K.circle(ax, ay - 70, 18, "#0a0a10");
      g.lineWidth = 3;
      g.strokeStyle = "#ff5ab8";
      g.beginPath();
      g.arc(ax, ay - 70, 18, Math.PI * 0.8, Math.PI * 1.4);
      g.stroke();
      g.beginPath();
      g.ellipse(ax, ay - 20, 26, 34, 0, Math.PI * 0.75, Math.PI * 1.3);
      g.stroke();
      g.strokeStyle = "#6ae8ff";
      g.beginPath();
      g.arc(ax, ay - 70, 18, Math.PI * 1.6, Math.PI * 2.1);
      g.stroke();
      g.beginPath();
      g.ellipse(ax, ay - 20, 26, 34, 0, Math.PI * 1.6, Math.PI * 2.2);
      g.stroke();
      lamp(w * 0.12, h * 0.22, "#ff2a9a");
      lamp(w * 0.9, h * 0.14, "#2ad8ff");
      lamp(w * 0.78, h * 0.5, "#ffb04a", true);
      // the agent's note on the ghost lamp
      K.text(
        "fill · 3200K · 40%",
        w * 0.78 - 50,
        h * 0.5 - 34,
        `11px ${MONO}`,
        "#ffd9a0",
      );
      K.text("Gaffer", 22, 34, `italic 300 22px ${SERIF}`, "#fff");
      K.text(
        "look 2 · “neon confession”",
        22,
        54,
        `11px ${MONO}`,
        "rgba(255,255,255,0.6)",
      );
    },
  },
  {
    id: "arts-color-grade",
    cat: "Film",
    /** A colourist agent wiping a grade across a rainy street at night: flat on the left, graded on the right */
    draw(g, K) {
      const { w, h } = K;
      // the street, drawn twice from one seed: flat, then graded
      const street = (pal) => {
        const R = rng(42);
        g.fillStyle = K.lin(0, 0, 0, h, [
          [0, pal.sky0],
          [0.55, pal.sky1],
          [1, pal.road],
        ]);
        g.fillRect(0, 0, w, h);
        // buildings, two rows
        for (let row = 0; row < 2; row++) {
          let x = -10;
          while (x < w) {
            const bw = 50 + R() * 70;
            const bh = (row ? 120 : 200) + R() * 80;
            g.fillStyle = row ? pal.b1 : pal.b0;
            g.fillRect(x, h * 0.62 - bh, bw - 4, bh);
            // windows
            for (let wy = h * 0.62 - bh + 12; wy < h * 0.6 - 10; wy += 16)
              for (let wx = x + 8; wx < x + bw - 14; wx += 12)
                if (R() < 0.35) {
                  g.fillStyle = R() < 0.5 ? pal.win0 : pal.win1;
                  g.fillRect(wx, wy, 6, 8);
                }
            x += bw;
          }
        }
        // the wet road with reflections
        g.fillStyle = pal.road;
        g.fillRect(0, h * 0.62, w, h);
        for (let i = 0; i < 40; i++) {
          g.fillStyle = R() < 0.5 ? pal.win0 : pal.win1;
          g.globalAlpha = 0.5;
          g.fillRect(R() * w, h * 0.64 + R() * h * 0.36, 3, 10 + R() * 40);
        }
        g.globalAlpha = 1;
        // a neon sign
        K.box(w * 0.18, h * 0.3, 90, 30, 6, null, pal.neon, 4);
        // a figure with an umbrella
        g.fillStyle = "#050508";
        g.fillRect(w * 0.6 - 5, h * 0.55, 10, 60);
        g.beginPath();
        g.arc(w * 0.6, h * 0.55, 30, Math.PI, 0);
        g.fill();
        // rain
        g.strokeStyle = pal.rain;
        g.lineWidth = 1;
        for (let i = 0; i < 120; i++) {
          const x = R() * w;
          const y = R() * h;
          g.beginPath();
          g.moveTo(x, y);
          g.lineTo(x - 3, y + 14);
          g.stroke();
        }
      };
      const flat = {
        sky0: "#4a4e52",
        sky1: "#6a6c6e",
        road: "#3e4042",
        b0: "#55585a",
        b1: "#46494b",
        win0: "#8a8a80",
        win1: "#9a9890",
        neon: "#9a9a9a",
        rain: "rgba(200,200,200,0.3)",
      };
      const graded = {
        sky0: "#021a2a",
        sky1: "#0a4a5a",
        road: "#02121a",
        b0: "#06283a",
        b1: "#031822",
        win0: "#ffa040",
        win1: "#ff6a2a",
        neon: "#ff3a6a",
        rain: "rgba(140,230,255,0.45)",
      };
      const wipe = w * 0.4;
      g.save();
      g.beginPath();
      g.rect(0, 0, wipe, h);
      g.clip();
      street(flat);
      g.restore();
      g.save();
      g.beginPath();
      g.rect(wipe, 0, w - wipe, h);
      g.clip();
      street(graded);
      glow(g, K, w * 0.18 + 45, h * 0.3 + 15, 80, "rgba(255,60,110,0.6)");
      g.restore();
      // the wipe line and its handle
      g.fillStyle = "#fff";
      g.fillRect(wipe - 1.5, 0, 3, h);
      K.circle(wipe, h / 2, 18, "#fff");
      K.text("‹ ›", wipe, h / 2 + 6, `700 16px ${INTER}`, "#111", "center");
      // the wheels: lift, gamma, gain
      const wy = h - 58;
      [
        ["LIFT", -0.3, 0.6, "#2ad0ff"],
        ["GAMMA", 0.1, 0.2, "#fff"],
        ["GAIN", 0.5, -0.4, "#ffa040"],
      ].forEach(([lab, dx, dy, c], i) => {
        const cx = w - 210 + i * 76;
        g.fillStyle = "rgba(0,0,0,0.6)";
        K.circle(cx, wy, 32, "rgba(0,0,0,0.6)");
        for (let a = 0; a < TAU; a += 0.15) {
          g.strokeStyle = `hsl(${(a / TAU) * 360},90%,60%)`;
          g.lineWidth = 4;
          g.beginPath();
          g.arc(cx, wy, 28, a, a + 0.16);
          g.stroke();
        }
        K.circle(cx + dx * 18, wy + dy * 18, 6, c, "#000", 2);
        K.text(lab, cx, wy + 46, `13px ${BEBAS}`, "#fff", "center");
      });
      K.text("LOG", 18, 30, `22px ${BEBAS}`, "#ddd");
      K.text("GRADE · teal night", wipe + 16, 30, `22px ${BEBAS}`, "#ffb070");
    },
  },
  {
    id: "arts-shot-blueprint",
    cat: "Film",
    /** A shot-planning agent drawing a camera move on a set blueprint: dolly track, frustums, marks */
    draw(g, K) {
      const { w, h } = K;
      K.fill(
        K.rad(w / 2, h / 2, 40, w * 0.7, [
          [0, "#1d5bb8"],
          [1, "#0b2e6a"],
        ]),
      );
      const line = "rgba(220,235,255,0.95)";
      // fine and coarse grid
      g.lineWidth = 1;
      for (let x = 0; x < w; x += 16) {
        g.strokeStyle =
          x % 80 ? "rgba(255,255,255,0.07)" : "rgba(255,255,255,0.16)";
        g.beginPath();
        g.moveTo(x, 0);
        g.lineTo(x, h);
        g.stroke();
      }
      for (let y = 0; y < h; y += 16) {
        g.strokeStyle =
          y % 80 ? "rgba(255,255,255,0.07)" : "rgba(255,255,255,0.16)";
        g.beginPath();
        g.moveTo(0, y);
        g.lineTo(w, y);
        g.stroke();
      }
      // the set: a diner, in plan
      g.strokeStyle = line;
      g.lineWidth = 5;
      g.beginPath();
      g.moveTo(120, 60);
      g.lineTo(560, 60);
      g.lineTo(560, h - 60);
      g.lineTo(380, h - 60);
      g.moveTo(320, h - 60);
      g.lineTo(120, h - 60);
      g.lineTo(120, 60);
      g.stroke();
      // the counter and stools
      g.lineWidth = 2;
      K.box(400, 90, 130, 30, 4, null, line, 2);
      for (let i = 0; i < 4; i++) K.circle(420 + i * 32, 136, 8, null, line, 2);
      // a booth: table and two benches
      K.box(170, 170, 70, 50, 3, "rgba(255,255,255,0.12)", line, 2);
      K.box(160, 140, 90, 18, 3, null, line, 2);
      K.box(160, 232, 90, 18, 3, null, line, 2);
      // the actors' marks: crosses
      for (const [x, y, n] of [
        [205, 150, "A"],
        [205, 242, "B"],
      ]) {
        g.strokeStyle = "#ffd23f";
        g.lineWidth = 3;
        g.beginPath();
        g.moveTo(x - 7, y - 7);
        g.lineTo(x + 7, y + 7);
        g.moveTo(x + 7, y - 7);
        g.lineTo(x - 7, y + 7);
        g.stroke();
        K.text(n, x + 12, y - 6, `700 13px ${MONO}`, "#ffd23f");
      }
      // the dolly track: a curve of rails
      const track = [
        [520, h - 90],
        [440, h - 120],
        [360, h - 110],
        [300, 230],
      ];
      for (const off of [-6, 6]) {
        g.strokeStyle = line;
        g.lineWidth = 2;
        g.beginPath();
        curve(
          g,
          track.map(([x, y]) => [x, y + off]),
        );
        g.stroke();
      }
      // frustums at three keyframes, the last one glowing (the agent's)
      const cam = (x, y, a, hot) => {
        g.save();
        g.translate(x, y);
        g.rotate(a);
        g.fillStyle = hot ? "rgba(255,210,63,0.28)" : "rgba(255,255,255,0.1)";
        g.strokeStyle = hot ? "#ffd23f" : line;
        g.lineWidth = 2;
        g.beginPath();
        g.moveTo(0, 0);
        g.lineTo(150, -55);
        g.lineTo(150, 55);
        g.closePath();
        g.fill();
        g.stroke();
        K.box(
          -16,
          -11,
          22,
          22,
          3,
          hot ? "#ffd23f" : "#0b2e6a",
          hot ? "#ffd23f" : line,
          2,
        );
        g.restore();
      };
      cam(520, h - 90, -2.4, false);
      cam(400, h - 118, -2.0, false);
      cam(300, 230, -2.6, true);
      glow(g, K, 300, 230, 60, "rgba(255,210,63,0.6)");
      // a dimension line
      g.strokeStyle = line;
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(120, 40);
      g.lineTo(560, 40);
      g.stroke();
      K.text("8.40 m", 340, 34, `11px ${MONO}`, line, "center");
      // title block
      K.box(w - 150, h - 54, 134, 42, 0, "#0b2e6a", line, 1.5);
      K.text("SHOT 22 · DOLLY", w - 140, h - 36, `10px ${MONO}`, line);
      K.text("35mm · 4.2s", w - 140, h - 20, `10px ${MONO}`, "#ffd23f");
      K.text("BLOCKWISE", 18, 30, `22px ${BEBAS}`, "#fff");
    },
  },
  // ── Story ──
  {
    id: "arts-forking-woods",
    cat: "Story",
    /** A choose-your-path story agent: glowing trails fork into a night forest, each with a lantern choice */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.lin(0, 0, 0, h, [
          [0, "#0a1830"],
          [0.5, "#123a4a"],
          [1, "#05101a"],
        ]),
      );
      // moon haze
      glow(g, K, w * 0.5, h * 0.22, 220, "rgba(160,220,255,0.35)");
      K.circle(w * 0.5, h * 0.2, 26, "#eaf6ff");
      // tree rows, far to near
      const trees = (n, y0, hh, c, wmin, sides = false) => {
        g.fillStyle = c;
        for (let i = 0; i < n; i++) {
          const x = sides
            ? i % 2
              ? R() * w * 0.16
              : w - R() * w * 0.16
            : R() * w;
          const tw = wmin + R() * wmin;
          const th = hh * (0.7 + R() * 0.5);
          g.beginPath();
          g.moveTo(x, y0 - th);
          g.lineTo(x + tw / 2, y0);
          g.lineTo(x - tw / 2, y0);
          g.fill();
        }
        g.fillRect(0, y0, w, h);
      };
      trees(40, h * 0.5, 90, "#1a4a5a", 30);
      trees(30, h * 0.6, 140, "#0f3040", 44);
      // the paths: from the bottom centre, forking three ways
      const root = [w * 0.5, h + 10];
      const fork = [w * 0.5, h * 0.68];
      const ends = [
        [w * 0.18, h * 0.5, "#ffcf5a"],
        [w * 0.52, h * 0.44, "#7affd8"],
        [w * 0.84, h * 0.52, "#ff8ad0"],
      ];
      g.save();
      g.globalCompositeOperation = "lighter";
      const stroke = (pts, c, lw) => {
        g.strokeStyle = c;
        g.lineWidth = lw;
        g.lineCap = "round";
        g.beginPath();
        g.moveTo(...pts[0]);
        g.bezierCurveTo(...pts[1], ...pts[2], ...pts[3]);
        g.stroke();
      };
      for (const [lw, a] of [
        [26, 0.12],
        [12, 0.3],
        [4, 1],
      ]) {
        stroke(
          [root, [w * 0.5, h * 0.9], [w * 0.5, h * 0.75], fork],
          `rgba(255,240,200,${a})`,
          lw * 1.4,
        );
        for (const [x, y, c] of ends) {
          const hex = Math.round(a * 255)
            .toString(16)
            .padStart(2, "0");
          stroke(
            [fork, [fork[0], fork[1] - 30], [x, y + 50], [x, y]],
            `${c}${hex}`,
            lw,
          );
        }
      }
      g.restore();
      // near trees frame the view
      trees(10, h * 1.2, 380, "#03080e", 90, true);
      // lanterns at each choice
      for (const [x, y, c] of ends) {
        glow(g, K, x, y - 14, 60, c);
        g.fillStyle = "#1a1208";
        g.fillRect(x - 1, y - 30, 2, 8);
        K.box(x - 8, y - 22, 16, 20, 4, c, "#1a1208", 2);
        K.circle(x, y - 12, 3, "#fff");
      }
      // fireflies
      for (let i = 0; i < 60; i++) {
        const x = R() * w;
        const y = h * 0.3 + R() * h * 0.6;
        K.circle(x, y, 1.6, "rgba(255,240,150,0.9)");
        glow(g, K, x, y, 6, "rgba(255,240,150,0.5)");
      }
      // the choices, handwritten as if glowing
      K.text(
        "the river",
        ends[0][0],
        ends[0][1] - 40,
        `700 22px ${CAVEAT}`,
        "#ffcf5a",
        "center",
      );
      K.text(
        "the old wall",
        ends[1][0],
        ends[1][1] - 40,
        `700 22px ${CAVEAT}`,
        "#7affd8",
        "center",
      );
      K.text(
        "follow the fox",
        ends[2][0],
        ends[2][1] - 40,
        `700 22px ${CAVEAT}`,
        "#ff8ad0",
        "center",
      );
      K.text("Thornwick", 22, 34, `italic 500 20px ${CORM}`, "#cfe8ff");
    },
  },
  {
    id: "arts-map-inker",
    cat: "Story",
    /** A worldbuilding agent inking a fantasy coastline with a glowing quill, as the story names places */
    draw(g, K) {
      const { w, h, R } = K;
      // the sea, a watercolour wash
      K.fill(
        K.rad(w * 0.4, h * 0.5, 30, w * 0.8, [
          [0, "#8ad0c8"],
          [1, "#3a7f8a"],
        ]),
      );
      for (let i = 0; i < 30; i++)
        K.circle(
          R() * w,
          R() * h,
          30 + R() * 80,
          `rgba(${R() < 0.5 ? "40,110,120" : "160,220,210"},0.08)`,
        );
      // the land: a blobby continent, parchment
      const cx = w * 0.46;
      const cy = h * 0.5;
      const pts = [];
      for (let i = 0; i < 26; i++) {
        const a = (i / 26) * TAU;
        const r =
          130 + Math.sin(a * 3) * 30 + Math.sin(a * 7 + 1) * 14 + R() * 12;
        pts.push([cx + Math.cos(a) * r * 1.5, cy + Math.sin(a) * r * 0.85]);
      }
      // the inked part is drawn up to the quill; the rest is pencil
      const inked = 19;
      g.fillStyle = "#efe0b8";
      g.beginPath();
      curve(g, [...pts, pts[0], pts[1]]);
      g.fill();
      grain(g, K, 1200, "#a8875a", cx - 260, cy - 140, 520, 280, 1.5);
      // coast ripples
      g.strokeStyle = "rgba(30,80,90,0.35)";
      g.lineWidth = 1.5;
      for (const s of [1.06, 1.12]) {
        g.beginPath();
        curve(
          g,
          [...pts, pts[0], pts[1]].map(([x, y]) => [
            cx + (x - cx) * s,
            cy + (y - cy) * s,
          ]),
        );
        g.stroke();
      }
      // pencil outline for the whole coast
      g.strokeStyle = "rgba(90,70,50,0.45)";
      g.setLineDash([3, 4]);
      g.beginPath();
      curve(g, [...pts, pts[0], pts[1]]);
      g.stroke();
      g.setLineDash([]);
      // ink, up to the quill
      g.strokeStyle = "#2a1a10";
      g.lineWidth = 4;
      g.beginPath();
      curve(g, pts.slice(0, inked + 1));
      g.stroke();
      // mountains, a forest, a river
      for (let i = 0; i < 9; i++) {
        const x = cx - 120 + i * 22 + (i % 2) * 6;
        const y = cy - 40 + (i % 3) * 10;
        g.fillStyle = "#efe0b8";
        g.strokeStyle = "#2a1a10";
        g.lineWidth = 2;
        g.beginPath();
        g.moveTo(x - 14, y + 12);
        g.lineTo(x, y - 14);
        g.lineTo(x + 14, y + 12);
        g.fill();
        g.stroke();
        g.fillStyle = "rgba(42,26,16,0.35)";
        g.beginPath();
        g.moveTo(x, y - 14);
        g.lineTo(x + 14, y + 12);
        g.lineTo(x + 4, y + 12);
        g.fill();
      }
      for (let i = 0; i < 18; i++)
        K.circle(
          cx + 60 + (i % 6) * 14,
          cy + 30 + Math.floor(i / 6) * 13,
          7,
          "#4a7a3a",
          "#2a1a10",
          1.5,
        );
      g.strokeStyle = "#2a6a8a";
      g.lineWidth = 3;
      g.beginPath();
      g.moveTo(cx - 60, cy - 10);
      g.bezierCurveTo(cx - 40, cy + 40, cx - 110, cy + 60, cx - 150, cy + 110);
      g.stroke();
      // a town and its name
      K.circle(cx - 20, cy + 60, 7, "#c0302a", "#2a1a10", 2);
      K.text("Vellmoor", cx - 8, cy + 66, `italic 600 18px ${CORM}`, "#2a1a10");
      K.text(
        "THE SALT REACHES",
        cx + 20,
        cy - 70,
        `600 12px ${CORM}`,
        "#2a1a10",
      );
      // a sea serpent doodle
      g.strokeStyle = "#1f4a52";
      g.lineWidth = 4;
      g.beginPath();
      g.moveTo(w * 0.78, h * 0.8);
      g.bezierCurveTo(w * 0.8, h * 0.7, w * 0.83, h * 0.7, w * 0.84, h * 0.8);
      g.bezierCurveTo(
        w * 0.86,
        h * 0.88,
        w * 0.89,
        h * 0.7,
        w * 0.92,
        h * 0.78,
      );
      g.stroke();
      // compass rose
      g.save();
      g.translate(w * 0.86, h * 0.2);
      for (let i = 0; i < 8; i++) {
        g.rotate(TAU / 8);
        g.fillStyle = i % 2 ? "#efe0b8" : "#2a1a10";
        g.beginPath();
        g.moveTo(0, i % 2 ? -22 : -38);
        g.lineTo(6, 0);
        g.lineTo(-6, 0);
        g.fill();
      }
      g.restore();
      // the quill, glowing at the nib where the ink stops
      const [qx, qy] = pts[inked];
      glow(g, K, qx, qy, 40, "rgba(255,210,90,0.9)");
      g.save();
      g.translate(qx, qy);
      g.rotate(-0.9);
      g.fillStyle = "#fff8ea";
      g.beginPath();
      g.moveTo(0, 0);
      g.quadraticCurveTo(40, -16, 120, -10);
      g.quadraticCurveTo(50, 8, 0, 0);
      g.fill();
      g.strokeStyle = "#8a7a6a";
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(0, 0);
      g.lineTo(118, -8);
      g.stroke();
      g.restore();
    },
  },
  {
    id: "arts-tension-ridge",
    cat: "Story",
    /** A plotting agent drawing a novel's tension as a mountain range, chapter flags on the peaks */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.lin(0, 0, 0, h, [
          [0, "#ffd2b8"],
          [0.55, "#ffb3c4"],
          [1, "#c9a0e0"],
        ]),
      );
      K.circle(w * 0.78, h * 0.28, 50, "#fff4e0");
      // back ridges, pastel
      const ridge = (y0, amp, c, seed) => {
        g.fillStyle = c;
        g.beginPath();
        g.moveTo(0, h);
        for (let x = 0; x <= w; x += 10)
          g.lineTo(
            x,
            y0 -
              Math.abs(Math.sin(x * 0.012 + seed)) * amp -
              Math.sin(x * 0.04 + seed) * amp * 0.15,
          );
        g.lineTo(w, h);
        g.fill();
      };
      ridge(h * 0.62, 50, "#e8a0c0", 1);
      ridge(h * 0.7, 40, "#c584c0", 3);
      // the story's tension: the main ridge, a real curve that climbs to a climax
      const T = [0.15, 0.3, 0.22, 0.45, 0.35, 0.62, 0.5, 0.9, 0.3];
      const pts = T.map((t, i) => [
        (i / (T.length - 1)) * w,
        h * 0.86 - t * h * 0.62,
      ]);
      g.fillStyle = K.lin(0, h * 0.2, 0, h, [
        [0, "#5a3a8a"],
        [1, "#2a1a4a"],
      ]);
      g.beginPath();
      g.moveTo(0, h);
      g.lineTo(...pts[0]);
      for (let i = 1; i < pts.length; i++) {
        // jagged edges between the points, like a real ridge
        const [x0, y0] = pts[i - 1];
        const [x1, y1] = pts[i];
        for (let k = 1; k <= 6; k++) {
          const t = k / 6;
          g.lineTo(
            x0 + (x1 - x0) * t,
            y0 + (y1 - y0) * t + (k < 6 ? (R() - 0.5) * 10 : 0),
          );
        }
      }
      g.lineTo(w, h);
      g.fill();
      // snow on the climax
      const [px, py] = pts[7];
      g.fillStyle = "#fff";
      g.beginPath();
      g.moveTo(px, py);
      g.lineTo(px + 22, py + 30);
      g.lineTo(px + 8, py + 24);
      g.lineTo(px - 4, py + 34);
      g.lineTo(px - 16, py + 22);
      g.closePath();
      g.fill();
      // the light side of each slope
      g.fillStyle = "rgba(255,200,220,0.18)";
      for (let i = 1; i < pts.length; i++) {
        const [x0, y0] = pts[i - 1];
        const [x1, y1] = pts[i];
        if (y1 < y0) {
          g.beginPath();
          g.moveTo(x0, y0);
          g.lineTo(x1, y1);
          g.lineTo(x1, h);
          g.lineTo(x0, h);
          g.fill();
        }
      }
      // flags on the peaks: chapters
      [1, 3, 5, 7].forEach((i, n) => {
        const [x, y] = pts[i];
        g.strokeStyle = "#fff";
        g.lineWidth = 2;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x, y - 34);
        g.stroke();
        g.fillStyle = n === 3 ? "#ff3a5a" : "#ffd23f";
        g.beginPath();
        g.moveTo(x, y - 34);
        g.lineTo(x + 22, y - 28);
        g.lineTo(x, y - 22);
        g.fill();
        K.text(
          `ch ${[3, 7, 12, 19][n]}`,
          x + 4,
          y - 40,
          `700 15px ${CAVEAT}`,
          "#fff",
        );
      });
      // the trail of the story so far, and the walker: "you are here"
      g.strokeStyle = "#fff";
      g.setLineDash([2, 6]);
      g.lineWidth = 3;
      g.lineCap = "round";
      g.beginPath();
      g.moveTo(...pts[0]);
      for (let i = 1; i <= 5; i++) g.lineTo(...pts[i]);
      const [x5, y5] = pts[5];
      const [x6, y6] = pts[6];
      g.lineTo(x5 + (x6 - x5) * 0.5, y5 + (y6 - y5) * 0.5);
      g.stroke();
      g.setLineDash([]);
      const wx = x5 + (x6 - x5) * 0.5;
      const wy = y5 + (y6 - y5) * 0.5;
      glow(g, K, wx, wy, 40, "rgba(255,255,255,0.9)");
      K.circle(wx, wy, 7, "#fff", "#5a3a8a", 3);
      // the agent's whisper
      K.box(wx - 70, wy + 22, 150, 30, 15, "rgba(255,255,255,0.9)");
      K.text(
        "lower before the climb",
        wx + 5,
        wy + 42,
        `italic 500 13px ${SERIF}`,
        "#5a3a8a",
        "center",
      );
      K.text("Arcsmith", 22, 34, `italic 700 22px ${SERIF}`, "#5a3a8a");
    },
  },
  {
    id: "arts-comic-letterer",
    cat: "Story",
    /** A comic-making agent laying out panels and placing balloons on a pop-art page */
    draw(g, K) {
      const { w, h } = K;
      K.fill("#fff8e0");
      const ink = "#111";
      const halftone = (x, y, ww, hh, c, step, maxR, cx, cy) => {
        g.save();
        g.beginPath();
        g.rect(x, y, ww, hh);
        g.clip();
        g.fillStyle = c;
        for (let yy = y; yy < y + hh + step; yy += step)
          for (
            let xx = x + ((yy / step) % 2) * (step / 2);
            xx < x + ww + step;
            xx += step
          ) {
            const d = Math.hypot(xx - cx, yy - cy) / Math.max(ww, hh);
            const r = maxR * Math.max(0.15, 1 - d);
            g.beginPath();
            g.arc(xx, yy, r, 0, TAU);
            g.fill();
          }
        g.restore();
      };
      const m = 14;
      const P = [
        [m, m, w * 0.58 - m * 1.5, h * 0.55 - m * 1.5],
        [w * 0.58 + m * 0.5, m, w * 0.42 - m * 1.5, h * 0.55 - m * 1.5],
        [m, h * 0.55 + m * 0.5, w - m * 2, h * 0.45 - m * 1.5],
      ];
      // panel 1: a hero leaping, sunburst
      {
        const [x, y, ww, hh] = P[0];
        g.fillStyle = "#ffd21a";
        g.fillRect(x, y, ww, hh);
        g.save();
        g.beginPath();
        g.rect(x, y, ww, hh);
        g.clip();
        g.fillStyle = "#ff7a1a";
        for (let i = 0; i < 18; i++) {
          const a0 = (i / 18) * TAU;
          g.beginPath();
          g.moveTo(x + ww * 0.55, y + hh * 0.5);
          g.lineTo(
            x + ww * 0.55 + Math.cos(a0) * 500,
            y + hh * 0.5 + Math.sin(a0) * 500,
          );
          g.lineTo(
            x + ww * 0.55 + Math.cos(a0 + 0.17) * 500,
            y + hh * 0.5 + Math.sin(a0 + 0.17) * 500,
          );
          g.fill();
        }
        g.restore();
        halftone(x, y, ww, hh, "rgba(220,40,20,0.5)", 9, 3.5, x, y + hh);
        // the hero: a bold silhouette with a cape
        g.save();
        g.translate(x + ww * 0.55, y + hh * 0.52);
        g.rotate(-0.4);
        g.fillStyle = "#e0202a";
        g.beginPath();
        g.moveTo(-10, -20);
        g.quadraticCurveTo(-70, 0, -90, 40);
        g.quadraticCurveTo(-40, 20, 0, 10);
        g.fill();
        g.fillStyle = "#1a4ad0";
        K.rr(-14, -30, 28, 56, 10);
        g.fill();
        g.lineWidth = 3;
        g.strokeStyle = ink;
        g.stroke();
        K.circle(0, -42, 13, "#ffcf9a", ink, 3);
        g.fillStyle = "#1a4ad0";
        g.fillRect(-26, -20, 12, 36);
        g.fillRect(14, -50, 12, 36);
        g.restore();
      }
      // panel 2: a city at night in cyan
      {
        const [x, y, ww, hh] = P[1];
        g.fillStyle = "#1ab0e0";
        g.fillRect(x, y, ww, hh);
        halftone(x, y, ww, hh, "rgba(10,40,120,0.6)", 8, 3.6, x + ww, y);
        g.fillStyle = ink;
        let bx = x;
        let i = 0;
        while (bx < x + ww) {
          const bw = 22 + ((i * 37) % 20);
          const bh = 40 + ((i * 53) % 70);
          g.fillRect(bx, y + hh - bh, bw - 3, bh);
          bx += bw;
          i++;
        }
        K.circle(x + ww * 0.7, y + hh * 0.3, 18, "#fff8e0");
      }
      // panel 3: a big sound effect
      {
        const [x, y, ww, hh] = P[2];
        g.fillStyle = "#ff3a7a";
        g.fillRect(x, y, ww, hh);
        halftone(
          x,
          y,
          ww,
          hh,
          "rgba(255,240,100,0.55)",
          10,
          4,
          x + ww / 2,
          y + hh / 2,
        );
        g.save();
        g.translate(x + ww * 0.36, y + hh * 0.58);
        g.rotate(-0.08);
        g.font = `86px ${BEBAS}`;
        g.textAlign = "center";
        g.textBaseline = "middle";
        g.lineWidth = 10;
        g.strokeStyle = ink;
        g.lineJoin = "round";
        g.strokeText("KRA-KOOM!", 0, 0);
        g.fillStyle = "#ffe21a";
        g.fillText("KRA-KOOM!", 0, 0);
        g.restore();
      }
      // gutters: ink borders
      g.strokeStyle = ink;
      g.lineWidth = 4;
      for (const [x, y, ww, hh] of P) g.strokeRect(x, y, ww, hh);
      // a placed balloon
      const balloon = (x, y, rw, rh, tx, ty, dashed) => {
        g.fillStyle = "#fff";
        g.strokeStyle = dashed ? "#00c8a0" : ink;
        g.lineWidth = 3;
        if (dashed) g.setLineDash([7, 5]);
        g.beginPath();
        g.ellipse(x, y, rw, rh, 0, 0, TAU);
        g.fill();
        g.stroke();
        g.beginPath();
        g.moveTo(x - 10, y + rh - 2);
        g.lineTo(tx, ty);
        g.lineTo(x + 10, y + rh - 2);
        g.fill();
        g.stroke();
        g.setLineDash([]);
      };
      balloon(110, 66, 72, 34, 150, 120, false);
      K.text("NOT TODAY,", 110, 62, `800 13px ${INTER}`, ink, "center");
      K.text("THUNDERHEAD!", 110, 78, `800 13px ${INTER}`, ink, "center");
      // the agent's balloon, still being placed, with handles
      const bx = P[1][0] + P[1][2] * 0.42;
      const by = P[1][1] + 56;
      glow(g, K, bx, by, 80, "rgba(0,220,170,0.5)");
      balloon(bx, by, 66, 30, bx + 30, by + 60, true);
      K.lines(bx - 40, by - 8, 80, 2, 10, "#00a080", 4);
      for (const [dx, dy] of [
        [-66, -30],
        [66, -30],
        [-66, 30],
        [66, 30],
      ])
        K.box(bx + dx - 5, by + dy - 5, 10, 10, 2, "#fff", "#00c8a0", 2);
    },
  },
  // ── Art ──
  {
    id: "arts-gallery-loupe",
    cat: "Art",
    /** A gallery-guide agent holding a loupe over a painting's brushwork, under a spotlight */
    draw(g, K) {
      const { w, h } = K;
      K.fill(
        K.lin(0, 0, 0, h, [
          [0, "#2a2622"],
          [0.85, "#4a423a"],
          [0.86, "#1c1814"],
          [1, "#14100c"],
        ]),
      );
      // the spotlight cone on the wall
      g.save();
      g.globalCompositeOperation = "lighter";
      g.fillStyle = K.lin(0, 0, 0, h * 0.85, [
        [0, "rgba(255,230,180,0.05)"],
        [1, "rgba(255,220,170,0.28)"],
      ]);
      g.beginPath();
      g.moveTo(w * 0.42, 0);
      g.lineTo(w * 0.52, 0);
      g.lineTo(w * 0.86, h * 0.85);
      g.lineTo(w * 0.1, h * 0.85);
      g.fill();
      g.restore();
      // the painting: a red boat on a heaving green sea, in thick strokes
      const px = w * 0.2;
      const py = h * 0.14;
      const pw = w * 0.52;
      const ph = h * 0.56;
      g.shadowColor = "rgba(0,0,0,0.7)";
      g.shadowBlur = 24;
      g.shadowOffsetY = 10;
      K.box(px - 16, py - 16, pw + 32, ph + 32, 2, "#b08a3a");
      g.shadowColor = "transparent";
      K.box(px - 8, py - 8, pw + 16, ph + 16, 1, "#6a4a1a");
      const painting = (scale, ox, oy) => {
        // scale > 1 is the magnified view; the same strokes drawn bigger
        const r2 = rng(9);
        g.save();
        g.translate(ox, oy);
        g.scale(scale, scale);
        g.fillStyle = "#e8b04a";
        g.fillRect(0, 0, pw, ph);
        // sky strokes
        for (let i = 0; i < 160; i++) {
          const x = r2() * pw;
          const y = r2() * ph * 0.45;
          g.strokeStyle = ["#f6d27a", "#e89a3a", "#fff0b0", "#d8803a"][i % 4];
          g.lineWidth = 4 + r2() * 5;
          g.lineCap = "round";
          g.beginPath();
          g.moveTo(x, y);
          g.quadraticCurveTo(x + 10, y - 4, x + 18 + r2() * 14, y + r2() * 4);
          g.stroke();
        }
        // sea strokes, curling
        for (let i = 0; i < 220; i++) {
          const x = r2() * pw;
          const y = ph * 0.45 + r2() * ph * 0.55;
          g.strokeStyle = ["#1a6a5a", "#2a9a7a", "#0e3a3a", "#7ad0b0"][i % 4];
          g.lineWidth = 4 + r2() * 6;
          g.beginPath();
          g.arc(x, y, 6 + r2() * 10, Math.PI, Math.PI * (1.6 + r2() * 0.5));
          g.stroke();
        }
        // the boat
        g.fillStyle = "#c8201a";
        g.beginPath();
        g.moveTo(pw * 0.36, ph * 0.56);
        g.lineTo(pw * 0.64, ph * 0.54);
        g.lineTo(pw * 0.58, ph * 0.64);
        g.lineTo(pw * 0.42, ph * 0.65);
        g.fill();
        g.fillStyle = "#fff4dc";
        g.beginPath();
        g.moveTo(pw * 0.5, ph * 0.22);
        g.lineTo(pw * 0.5, ph * 0.54);
        g.lineTo(pw * 0.36, ph * 0.52);
        g.fill();
        g.strokeStyle = "#2a1a10";
        g.lineWidth = 3;
        g.beginPath();
        g.moveTo(pw * 0.5, ph * 0.2);
        g.lineTo(pw * 0.5, ph * 0.56);
        g.stroke();
        // sun
        g.fillStyle = "#fff8e0";
        g.beginPath();
        g.arc(pw * 0.8, ph * 0.18, 18, 0, TAU);
        g.fill();
        g.restore();
      };
      g.save();
      g.beginPath();
      g.rect(px, py, pw, ph);
      g.clip();
      painting(1, px, py);
      g.restore();
      // the loupe: the same painting, three times bigger, inside a lens
      const lx = px + pw * 0.8;
      const ly = py + ph * 0.8;
      const lr = 70;
      g.save();
      g.beginPath();
      g.arc(lx, ly, lr, 0, TAU);
      g.clip();
      const s = 3;
      painting(s, lx - (lx - px) * s, ly - (ly - py) * s);
      // a gloss on the glass
      g.fillStyle = K.lin(lx - lr, ly - lr, lx + lr, ly + lr, [
        [0, "rgba(255,255,255,0.35)"],
        [0.4, "rgba(255,255,255,0)"],
      ]);
      g.fillRect(lx - lr, ly - lr, lr * 2, lr * 2);
      g.restore();
      g.lineWidth = 8;
      g.strokeStyle = "#1a1a1a";
      g.beginPath();
      g.arc(lx, ly, lr, 0, TAU);
      g.stroke();
      g.lineWidth = 2;
      g.strokeStyle = "#d8c8a0";
      g.beginPath();
      g.arc(lx, ly, lr + 4, 0, TAU);
      g.stroke();
      // handle
      g.save();
      g.translate(lx, ly);
      g.rotate(0.7);
      K.box(lr + 2, -9, 90, 18, 9, "#1a1a1a");
      g.restore();
      // the guide's annotation: a line to a placard
      g.strokeStyle = "#fff";
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(lx + lr * 0.7, ly - lr * 0.7);
      g.lineTo(w * 0.86, py + 20);
      g.stroke();
      K.circle(lx + lr * 0.7, ly - lr * 0.7, 4, "#fff");
      K.box(w * 0.78, py + 20, 128, 66, 4, "rgba(250,245,235,0.95)");
      K.text(
        "palette knife,",
        w * 0.78 + 10,
        py + 42,
        `italic 600 15px ${CORM}`,
        "#2a1a10",
      );
      K.text(
        "wet into wet",
        w * 0.78 + 10,
        py + 60,
        `italic 600 15px ${CORM}`,
        "#2a1a10",
      );
      K.text("— Docent", w * 0.78 + 10, py + 78, `10px ${INTER}`, "#8a6a4a");
      // the bench and the visitor's shadow on the floor
      g.fillStyle = "rgba(0,0,0,0.5)";
      g.beginPath();
      g.ellipse(w * 0.3, h * 0.94, 120, 10, 0, 0, TAU);
      g.fill();
      grain(g, K, 500, "#000", 0, 0, w, h, 1.4);
    },
  },
  {
    id: "arts-clay-wheel",
    cat: "Art",
    /** A pottery agent tracing the vase's ideal profile in light as it turns on the wheel */
    draw(g, K) {
      const { w, h } = K;
      K.fill(
        K.rad(w * 0.5, h * 0.4, 20, w * 0.7, [
          [0, "#3a4a52"],
          [1, "#0e1418"],
        ]),
      );
      const cx = w * 0.46;
      const base = h * 0.78;
      // the wheel head: an ellipse with a rim
      g.fillStyle = "#1a1e22";
      g.beginPath();
      g.ellipse(cx, base + 14, 210, 40, 0, 0, TAU);
      g.fill();
      g.fillStyle = K.lin(cx - 170, 0, cx + 170, 0, [
        [0, "#4a5056"],
        [0.4, "#9aa2a8"],
        [1, "#3a4046"],
      ]);
      g.beginPath();
      g.ellipse(cx, base, 170, 30, 0, 0, TAU);
      g.fill();
      // spin streaks
      g.strokeStyle = "rgba(255,255,255,0.25)";
      g.lineWidth = 1.5;
      for (const r of [60, 110, 150]) {
        g.beginPath();
        g.ellipse(cx, base, r, r * 0.18, 0, 0.3, 1.4);
        g.stroke();
      }
      // the vase profile: radius by height
      const prof = (t) =>
        34 +
        Math.sin(t * Math.PI * 1.05) * 52 -
        t * 18 +
        (t > 0.85 ? (t - 0.85) * 120 : 0);
      const vh = h * 0.5;
      const top = base - vh;
      // body: terracotta shaded as a cylinder, horizontal gradient
      g.fillStyle = K.lin(cx - 90, 0, cx + 90, 0, [
        [0, "#5a2410"],
        [0.3, "#d8743a"],
        [0.42, "#ffb07a"],
        [0.6, "#b8542a"],
        [1, "#3a1408"],
      ]);
      g.beginPath();
      for (let i = 0; i <= 40; i++) {
        const t = i / 40;
        g.lineTo(cx - prof(t), base - t * vh);
      }
      for (let i = 40; i >= 0; i--) {
        const t = i / 40;
        g.lineTo(cx + prof(t), base - t * vh);
      }
      g.closePath();
      g.fill();
      // throwing rings
      g.strokeStyle = "rgba(60,20,5,0.35)";
      g.lineWidth = 1.5;
      for (let i = 2; i < 38; i += 3) {
        const t = i / 40;
        const r = prof(t);
        g.beginPath();
        g.ellipse(cx, base - t * vh, r, r * 0.12, 0, 0.1, Math.PI - 0.1);
        g.stroke();
      }
      // the mouth
      const rt = prof(1);
      g.fillStyle = "#2a0e04";
      g.beginPath();
      g.ellipse(cx, top, rt, rt * 0.2, 0, 0, TAU);
      g.fill();
      g.strokeStyle = "#ffb07a";
      g.lineWidth = 3;
      g.beginPath();
      g.ellipse(cx, top, rt, rt * 0.2, 0, 0, Math.PI);
      g.stroke();
      // wet shine
      g.fillStyle = "rgba(255,240,220,0.35)";
      g.beginPath();
      g.ellipse(cx - 18, base - vh * 0.45, 7, 50, -0.05, 0, TAU);
      g.fill();
      // the agent's guide: the ideal right-hand profile in light
      const ideal = (t) =>
        30 +
        Math.sin(t * Math.PI) * 70 -
        t * 22 +
        (t > 0.85 ? (t - 0.85) * 160 : 0);
      g.save();
      g.shadowColor = "#4af0ff";
      g.shadowBlur = 12;
      g.strokeStyle = "#7af6ff";
      g.lineWidth = 3;
      g.setLineDash([8, 6]);
      g.beginPath();
      for (let i = 0; i <= 40; i++) {
        const t = i / 40;
        g.lineTo(cx + ideal(t), base - t * vh);
      }
      g.stroke();
      g.setLineDash([]);
      g.restore();
      // arrows: where to push out
      for (const t of [0.35, 0.55]) {
        const y = base - t * vh;
        const x0 = cx + prof(t) + 6;
        const x1 = cx + ideal(t) - 4;
        g.strokeStyle = "#7af6ff";
        g.lineWidth = 2.5;
        g.beginPath();
        g.moveTo(x0, y);
        g.lineTo(x1, y);
        g.lineTo(x1 - 6, y - 5);
        g.moveTo(x1, y);
        g.lineTo(x1 - 6, y + 5);
        g.stroke();
      }
      glow(g, K, cx + ideal(0.5), base - 0.5 * vh, 50, "rgba(74,240,255,0.4)");
      // readout
      K.text(
        "belly +14 mm",
        cx + 130,
        base - vh * 0.5 + 5,
        `600 13px ${MONO}`,
        "#7af6ff",
      );
      K.text(
        "142 rpm",
        cx + 130,
        base - vh * 0.5 + 24,
        `11px ${MONO}`,
        "rgba(122,246,255,0.6)",
      );
      K.text("Kiln & Hand", 22, 34, `italic 400 22px ${CORM}`, "#e8d8c8");
    },
  },
  {
    id: "arts-live-visuals",
    cat: "Art",
    /** A live-coding visuals agent: a few lines of code on the left grow a glowing rose of light */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill("#07040c");
      // the visual: a rose curve drawn many times, rotating, additive
      const cx = w * 0.64;
      const cy = h * 0.5;
      g.save();
      g.globalCompositeOperation = "lighter";
      for (let k = 0; k < 24; k++) {
        const hue = 280 + k * 6;
        g.strokeStyle = `hsla(${hue % 360},100%,62%,0.35)`;
        g.lineWidth = 1.6;
        g.beginPath();
        const rot = k * 0.045;
        const sc = 150 - k * 2.5;
        for (let i = 0; i <= 400; i++) {
          const a = (i / 400) * TAU;
          const r = Math.cos(5 * a) * sc + Math.sin(3 * a + k * 0.2) * 12;
          g.lineTo(cx + Math.cos(a + rot) * r, cy + Math.sin(a + rot) * r);
        }
        g.stroke();
      }
      g.restore();
      glow(g, K, cx, cy, 120, "rgba(255,120,220,0.5)");
      K.circle(cx, cy, 6, "#fff");
      // scanlines over the visual
      g.fillStyle = "rgba(0,0,0,0.18)";
      for (let y = 0; y < h; y += 3) g.fillRect(w * 0.34, y, w, 1);
      // the code: a dark glass panel, syntax colours
      K.box(
        16,
        16,
        w * 0.34,
        h - 32,
        10,
        "rgba(18,12,30,0.88)",
        "rgba(255,255,255,0.1)",
        1,
      );
      const code = [
        [
          ["#ff7ab8", "rose"],
          ["#ddd", "(5)"],
        ],
        [
          ["#7ad8ff", "  .spin"],
          ["#ffd27a", "(0.04)"],
        ],
        [
          ["#7ad8ff", "  .echo"],
          ["#ffd27a", "(24)"],
        ],
        [
          ["#7ad8ff", "  .hue"],
          ["#ddd", "(t => "],
          ["#ffd27a", "280"],
          ["#ddd", "+t*6)"],
        ],
        [
          ["#7ad8ff", "  .wobble"],
          ["#ffd27a", "(sin 3)"],
        ],
        [["#666", ""]],
        [["#888", "// on the kick:"]],
        [
          ["#ff7ab8", "pulse"],
          ["#ddd", "("],
          ["#9aff9a", "kick"],
          ["#ddd", ")"],
        ],
        [
          ["#7ad8ff", "  .scale"],
          ["#ffd27a", "(1.2)"],
        ],
      ];
      code.forEach((parts, i) => {
        let x = 32;
        const y = 54 + i * 22;
        g.font = `600 13px ${MONO}`;
        for (const [c, t] of parts) {
          K.text(t, x, y, `600 13px ${MONO}`, c);
          x += g.measureText(t).width;
        }
      });
      // the agent's live edit: a highlighted line and a cursor
      K.box(
        26,
        54 + 4 * 22 - 15,
        w * 0.34 - 20,
        20,
        4,
        "rgba(255,122,184,0.18)",
      );
      g.fillStyle = "#ff7ab8";
      g.fillRect(150, 54 + 4 * 22 - 13, 2, 16);
      K.text(
        "suggest: wobble → sin 3",
        32,
        h - 46,
        `600 11px ${MONO}`,
        "#9aff9a",
      );
      // a level meter at the bottom of the panel
      for (let i = 0; i < 18; i++) {
        const v = 0.3 + R() * 0.7;
        g.fillStyle = i > 13 ? "#ff7ab8" : "#7ad8ff";
        g.fillRect(32 + i * 10, h - 32 - v * 24, 6, v * 24);
      }
      K.text("BLOOM.live", w - 22, 34, `22px ${BEBAS}`, "#ff7ab8", "right");
    },
  },
  {
    id: "arts-watercolour-coach",
    cat: "Art",
    /** A watercolour coach: a lake landscape in washes on paper, with the agent's guide on where to lift */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill("#fbf8f1");
      grain(g, K, 1600, "#c8bca8", 0, 0, w, h, 1.3);
      // a wash: many soft translucent blobs, edges bleeding
      const wash = (x, y, ww, hh, rgb, n, a) => {
        for (let i = 0; i < n; i++) {
          const bx = x + R() * ww;
          const by = y + R() * hh;
          const r = 30 + R() * 50;
          g.fillStyle = K.rad(bx, by, 0, r, [
            [0, `rgba(${rgb},${a})`],
            [0.6, `rgba(${rgb},${a * 0.7})`],
            [1, `rgba(${rgb},0)`],
          ]);
          g.beginPath();
          g.arc(bx, by, r, 0, TAU);
          g.fill();
        }
      };
      // painting area
      const x0 = 50;
      const y0 = 40;
      const pw = w - 100;
      const ph = h - 110;
      g.save();
      g.beginPath();
      g.rect(x0, y0, pw, ph);
      g.clip();
      wash(x0, y0, pw, ph * 0.5, "250,170,120", 40, 0.18);
      wash(x0, y0, pw, ph * 0.3, "120,150,220", 40, 0.2);
      // mountains
      g.fillStyle = "rgba(90,90,170,0.55)";
      g.beginPath();
      g.moveTo(x0, y0 + ph * 0.55);
      g.lineTo(x0 + pw * 0.22, y0 + ph * 0.2);
      g.lineTo(x0 + pw * 0.38, y0 + ph * 0.4);
      g.lineTo(x0 + pw * 0.58, y0 + ph * 0.12);
      g.lineTo(x0 + pw * 0.8, y0 + ph * 0.42);
      g.lineTo(x0 + pw, y0 + ph * 0.3);
      g.lineTo(x0 + pw, y0 + ph * 0.55);
      g.fill();
      wash(x0, y0 + ph * 0.3, pw, ph * 0.22, "70,70,150", 30, 0.15);
      // the lake, mirroring
      wash(x0, y0 + ph * 0.55, pw, ph * 0.45, "60,140,180", 60, 0.2);
      g.fillStyle = "rgba(90,90,170,0.25)";
      g.beginPath();
      g.moveTo(x0, y0 + ph * 0.55);
      g.lineTo(x0 + pw * 0.22, y0 + ph * 0.86);
      g.lineTo(x0 + pw * 0.38, y0 + ph * 0.7);
      g.lineTo(x0 + pw * 0.58, y0 + ph * 0.95);
      g.lineTo(x0 + pw * 0.8, y0 + ph * 0.68);
      g.lineTo(x0 + pw, y0 + ph * 0.78);
      g.lineTo(x0 + pw, y0 + ph * 0.55);
      g.fill();
      // a dark pine shore, dry brush
      g.fillStyle = "rgba(20,60,50,0.8)";
      for (let i = 0; i < 26; i++) {
        const tx = x0 + pw * 0.05 + i * 9 + R() * 6;
        const th = 20 + R() * 40;
        g.beginPath();
        g.moveTo(tx, y0 + ph * 0.56 - th);
        g.lineTo(tx + 6, y0 + ph * 0.57);
        g.lineTo(tx - 6, y0 + ph * 0.57);
        g.fill();
      }
      g.restore();
      // the paper's untouched edge: deckle, with masking-tape corners
      for (const [tx, ty, r] of [
        [x0 - 10, y0 - 6, -0.6],
        [x0 + pw - 30, y0 - 6, 0.6],
      ]) {
        g.save();
        g.translate(tx, ty);
        g.rotate(r);
        K.box(0, 0, 50, 16, 1, "rgba(230,215,170,0.85)");
        g.restore();
      }
      // the coach's mark: a pencil circle where to lift the paint, the sun's glint
      const gx = x0 + pw * 0.66;
      const gy = y0 + ph * 0.75;
      g.strokeStyle = "#e0402a";
      g.lineWidth = 2.5;
      g.beginPath();
      g.ellipse(gx, gy, 46, 16, -0.05, 0.2, TAU + 0.1);
      g.stroke();
      K.text(
        "lift here — tissue, one dab",
        gx + 54,
        gy + 30,
        `700 18px ${CAVEAT}`,
        "#e0402a",
      );
      // the palette: wells at the bottom
      const cols = [
        "#f6a878",
        "#7a96dc",
        "#5a5aa8",
        "#3c8cb4",
        "#1e4a3a",
        "#e0402a",
      ];
      cols.forEach((c, i) => {
        const x = 60 + i * 52;
        const y = h - 34;
        K.box(x, y - 14, 42, 30, 8, "#fff", "#d8d0c0", 1.5);
        g.fillStyle = c;
        g.globalAlpha = 0.8;
        g.beginPath();
        g.ellipse(x + 21, y + 1, 15, 9, 0, 0, TAU);
        g.fill();
        g.globalAlpha = 1;
      });
      // the brush, lying across
      g.save();
      g.translate(w - 150, h - 28);
      g.rotate(-0.12);
      K.box(0, -4, 110, 8, 4, "#1a3a6a");
      K.box(110, -5, 18, 10, 2, "#c0c4c8");
      g.fillStyle = "#3a2a1a";
      g.beginPath();
      g.moveTo(128, -5);
      g.quadraticCurveTo(150, 0, 128, 5);
      g.fill();
      g.restore();
      K.text(
        "Bleed",
        w - 52,
        30,
        `italic 600 20px ${SERIF}`,
        "#3c8cb4",
        "right",
      );
    },
  },
  {
    id: "arts-glass-window",
    cat: "Art",
    /** A stained-glass designer agent: an arched window of coloured cells, light pooling on the floor */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill("#120e14");
      // stone wall texture
      for (let i = 0; i < 40; i++) {
        g.fillStyle = `rgba(255,255,255,${0.02 + R() * 0.03})`;
        g.fillRect(R() * w, R() * h, 40 + R() * 60, 20 + R() * 10);
      }
      const cx = w * 0.36;
      const top = h * 0.08;
      const ww = 200;
      const wh = h * 0.72;
      const arch = () => {
        g.beginPath();
        g.moveTo(cx - ww / 2, top + wh);
        g.lineTo(cx - ww / 2, top + ww / 2);
        g.arc(cx, top + ww / 2, ww / 2, Math.PI, 0);
        g.lineTo(cx + ww / 2, top + wh);
        g.closePath();
      };
      // light pouring through onto the floor
      g.save();
      g.globalCompositeOperation = "lighter";
      const pal = [
        "#ff3a5a",
        "#ffb02a",
        "#3a8aff",
        "#2ad08a",
        "#b04aff",
        "#ffe04a",
      ];
      for (let i = 0; i < 6; i++) {
        const sx = cx - ww / 2 + (i + 0.5) * (ww / 6);
        g.fillStyle = K.lin(sx, top + wh * 0.5, sx + 240, h, [
          [0, `${pal[i]}44`],
          [1, `${pal[i]}00`],
        ]);
        g.beginPath();
        g.moveTo(sx - 14, top + wh * 0.4);
        g.lineTo(sx + 14, top + wh * 0.4);
        g.lineTo(sx + 280, h);
        g.lineTo(sx + 200, h);
        g.fill();
      }
      g.restore();
      // floor pools, in colour
      for (let i = 0; i < 6; i++)
        glow(
          g,
          K,
          cx + 180 + i * 34,
          h * 0.92 + (i % 2) * 8,
          46,
          `${pal[i]}aa`,
        );
      // the window: jittered triangle cells, clipped to the arch
      g.save();
      arch();
      g.clip();
      const step = 34;
      const pts = [];
      for (let y = top - step; y < top + wh + step; y += step) {
        const row = [];
        for (let x = cx - ww / 2 - step; x < cx + ww / 2 + step * 2; x += step)
          row.push([x + (R() - 0.5) * 18, y + (R() - 0.5) * 18]);
        pts.push(row);
      }
      let hot = null;
      for (let j = 0; j < pts.length - 1; j++)
        for (let i = 0; i < pts[j].length - 1; i++) {
          const a = pts[j][i];
          const b = pts[j][i + 1];
          const c = pts[j + 1][i];
          const d = pts[j + 1][i + 1];
          for (const tri of [
            [a, b, c],
            [b, d, c],
          ]) {
            const col = pal[Math.floor(R() * pal.length)];
            const tx = (tri[0][0] + tri[1][0] + tri[2][0]) / 3;
            const ty = (tri[0][1] + tri[1][1] + tri[2][1]) / 3;
            g.fillStyle = K.rad(tx - 4, ty - 4, 1, 30, [
              [0, "#fff"],
              [0.25, col],
              [1, `${col}88`],
            ]);
            g.beginPath();
            g.moveTo(...tri[0]);
            g.lineTo(...tri[1]);
            g.lineTo(...tri[2]);
            g.closePath();
            g.fill();
            g.strokeStyle = "#141014";
            g.lineWidth = 4;
            g.lineJoin = "round";
            g.stroke();
            if (j === 5 && i === 3 && !hot) hot = tri;
          }
        }
      g.restore();
      // frame
      arch();
      g.strokeStyle = "#3a3236";
      g.lineWidth = 10;
      g.stroke();
      // the agent's next piece: an empty cell, outlined in light, and the piece floating out
      if (hot) {
        g.save();
        g.fillStyle = "#141014";
        g.beginPath();
        g.moveTo(...hot[0]);
        g.lineTo(...hot[1]);
        g.lineTo(...hot[2]);
        g.closePath();
        g.fill();
        g.shadowColor = "#fff";
        g.shadowBlur = 14;
        g.strokeStyle = "#fff";
        g.lineWidth = 2;
        g.setLineDash([4, 3]);
        g.stroke();
        g.restore();
        g.save();
        g.translate(w * 0.72 - hot[0][0], h * 0.3 - hot[0][1]);
        g.fillStyle = "#3ad0ff";
        g.shadowColor = "#3ad0ff";
        g.shadowBlur = 30;
        g.beginPath();
        g.moveTo(...hot[0]);
        g.lineTo(...hot[1]);
        g.lineTo(...hot[2]);
        g.closePath();
        g.fill();
        g.restore();
        g.strokeStyle = "rgba(255,255,255,0.6)";
        g.setLineDash([3, 5]);
        g.lineWidth = 1.5;
        g.beginPath();
        g.moveTo(w * 0.7, h * 0.32);
        g.quadraticCurveTo(w * 0.6, h * 0.2, hot[1][0] + 4, hot[1][1]);
        g.stroke();
        g.setLineDash([]);
      }
      K.text(
        "cerulean, cathedral grade",
        w * 0.66,
        h * 0.46,
        `italic 500 15px ${CORM}`,
        "#cfe8ff",
      );
      K.text("LEADLIGHT", w - 22, 34, `22px ${BEBAS}`, "#ffb02a", "right");
    },
  },
  // ── Music ──
  {
    id: "arts-jam-circle",
    cat: "Music",
    /** A jam-session agent seen from above: players in a ring, their sound as coloured rings, the agent keeping time in the middle */
    draw(g, K) {
      const { w, h } = K;
      // a rug on a wooden floor
      K.fill("#2a1a12");
      g.strokeStyle = "rgba(0,0,0,0.3)";
      for (let x = 0; x < w; x += 40) {
        g.beginPath();
        g.moveTo(x, 0);
        g.lineTo(x, h);
        g.stroke();
      }
      const cx = w / 2;
      const cy = h / 2;
      g.fillStyle = "#6a1a2a";
      g.beginPath();
      g.ellipse(cx, cy, 280, 175, 0, 0, TAU);
      g.fill();
      g.strokeStyle = "#e0b04a";
      g.lineWidth = 3;
      for (const s of [0.92, 0.8]) {
        g.beginPath();
        g.ellipse(cx, cy, 280 * s, 175 * s, 0, 0, TAU);
        g.stroke();
      }
      // players: drums, bass, keys, voice; each with sound rings
      const players = [
        [cx - 190, cy - 70, "#ffcf3a", "drums"],
        [cx + 190, cy - 60, "#3ad0ff", "bass"],
        [cx - 150, cy + 95, "#ff5aa0", "keys"],
        [cx + 160, cy + 95, "#7aff8a", "voice"],
      ];
      g.save();
      g.globalCompositeOperation = "lighter";
      for (const [x, y, c] of players)
        for (let i = 1; i <= 4; i++) {
          g.strokeStyle = c;
          g.globalAlpha = 0.55 - i * 0.11;
          g.lineWidth = 3;
          g.beginPath();
          g.arc(x, y, 22 + i * 22, 0, TAU);
          g.stroke();
        }
      g.restore();
      // the instruments, top down
      const [dx, dy] = players[0];
      for (const [ox, oy, r] of [
        [0, 0, 22],
        [-30, -18, 14],
        [30, -20, 14],
        [-22, 26, 12],
        [28, 24, 16],
      ]) {
        K.circle(dx + ox, dy + oy, r, "#f2ead8", "#8a8070", 2);
        K.circle(dx + ox, dy + oy, r * 0.3, "#d8ccb0");
      }
      // bass: a body and neck
      g.save();
      g.translate(...players[1].slice(0, 2));
      g.rotate(-0.6);
      g.fillStyle = "#c8601a";
      g.beginPath();
      g.ellipse(0, 10, 18, 24, 0, 0, TAU);
      g.fill();
      g.fillStyle = "#3a2010";
      g.fillRect(-3, -50, 6, 50);
      g.restore();
      // keys
      const [kx, ky] = players[2];
      K.box(kx - 46, ky - 14, 92, 28, 3, "#111");
      for (let i = 0; i < 13; i++) g.fillRect(kx - 43 + i * 7, ky - 10, 5, 20);
      g.fillStyle = "#f8f8f8";
      for (let i = 0; i < 13; i++)
        g.fillRect(kx - 43 + i * 7, ky - 10, 5.5, 20);
      g.fillStyle = "#111";
      for (let i = 0; i < 12; i++)
        if (i % 7 !== 2 && i % 7 !== 6)
          g.fillRect(kx - 39 + i * 7, ky - 10, 3.5, 12);
      // mic
      const [mx, my] = players[3];
      K.circle(mx, my, 10, "#444", "#999", 3);
      g.strokeStyle = "#666";
      g.lineWidth = 3;
      g.beginPath();
      g.moveTo(mx, my);
      g.lineTo(mx + 40, my + 30);
      g.stroke();
      // players' heads, seen from above
      for (const [x, y, c] of players) {
        const px = x + (cx - x) * 0.25;
        const py = y + (cy - y) * 0.25;
        K.circle(px, py, 15, "#1a0e08");
        K.circle(px - 3, py - 3, 15, "#3a2418");
        K.circle(px + 6, py, 4, c);
      }
      // the agent in the middle: a pulsing metronome star and the beat dots around it
      glow(g, K, cx, cy, 90, "rgba(255,255,255,0.55)");
      K.circle(cx, cy, 20, "#fff");
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * TAU - Math.PI / 2;
        K.circle(
          cx + Math.cos(a) * 42,
          cy + Math.sin(a) * 42,
          i === 2 ? 7 : 4,
          i === 2 ? "#fff" : "rgba(255,255,255,0.45)",
        );
      }
      K.text("96", cx, cy + 6, `800 15px ${INTER}`, "#6a1a2a", "center");
      K.text(
        "bridge in 2 bars",
        cx,
        cy + 74,
        `700 20px ${CAVEAT}`,
        "#fff",
        "center",
      );
      K.text("THE BACK ROOM", 20, 32, `20px ${BEBAS}`, "#e0b04a");
      grain(g, K, 600, "#000", 0, 0, w, h, 1.5);
    },
  },
  {
    id: "arts-choir-ribbons",
    cat: "Music",
    /** A choir-conducting agent: four voices as silk ribbons rising from the stage, the baton shaping them */
    draw(g, K) {
      const { w, h } = K;
      K.fill(
        K.lin(0, 0, 0, h, [
          [0, "#0a0418"],
          [1, "#2a0a2a"],
        ]),
      );
      glow(g, K, w * 0.6, h * 0.4, 280, "rgba(120,40,160,0.4)");
      // the ribbons: each a band between two curves, shaded along its length
      const ribbon = (y0, amp, ph, c0, c1, width) => {
        const top = [];
        const bot = [];
        for (let i = 0; i <= 40; i++) {
          const t = i / 40;
          const x = -20 + t * (w + 40);
          const y = y0 + Math.sin(t * 5 + ph) * amp - t * 40;
          const tw = width * (0.4 + Math.abs(Math.cos(t * 5 + ph)) * 0.8);
          top.push([x, y - tw / 2]);
          bot.push([x, y + tw / 2]);
        }
        g.fillStyle = K.lin(0, 0, w, 0, [
          [0, c0],
          [0.5, c1],
          [1, c0],
        ]);
        g.beginPath();
        curve(g, top);
        const rb = bot.slice().reverse();
        g.lineTo(...rb[0]);
        for (let i = 0; i < rb.length - 1; i++) g.lineTo(...rb[i + 1]);
        g.closePath();
        g.fill();
        // sheen
        g.strokeStyle = "rgba(255,255,255,0.45)";
        g.lineWidth = 1.5;
        g.beginPath();
        curve(g, top);
        g.stroke();
      };
      g.save();
      g.globalCompositeOperation = "lighter";
      ribbon(
        h * 0.3,
        30,
        0,
        "rgba(255,90,140,0.5)",
        "rgba(255,200,220,0.95)",
        34,
      );
      ribbon(
        h * 0.45,
        36,
        1.2,
        "rgba(255,170,60,0.5)",
        "rgba(255,230,150,0.95)",
        30,
      );
      ribbon(
        h * 0.6,
        28,
        2.4,
        "rgba(60,200,255,0.5)",
        "rgba(180,240,255,0.95)",
        36,
      );
      ribbon(
        h * 0.75,
        22,
        3.4,
        "rgba(140,90,255,0.5)",
        "rgba(210,190,255,0.95)",
        40,
      );
      g.restore();
      // labels on the ribbons
      for (const [lab, y, c] of [
        ["SOPRANO", h * 0.3 - 30, "#ffb0c8"],
        ["ALTO", h * 0.45 - 34, "#ffd890"],
        ["TENOR", h * 0.6 - 34, "#a8e8ff"],
        ["BASS", h * 0.75 - 30, "#c8b8ff"],
      ])
        K.text(lab, 24, y, `14px ${BEBAS}`, c);
      // the conductor's hand and baton, rising from the bottom right
      g.save();
      g.translate(w * 0.8, h * 0.95);
      g.rotate(-0.5);
      g.fillStyle = "#0a0410";
      g.beginPath();
      g.ellipse(0, 40, 40, 70, 0, 0, TAU);
      g.fill();
      g.beginPath();
      g.ellipse(0, -22, 22, 18, 0, 0, TAU);
      g.fill();
      g.strokeStyle = "#f8f0ff";
      g.lineWidth = 3;
      g.beginPath();
      g.moveTo(0, -30);
      g.lineTo(-10, -150);
      g.stroke();
      g.restore();
      // the baton's trail: a figure in light
      const tipX = w * 0.8 - Math.sin(0.5) * 150 - 10 * Math.cos(0.5);
      const tipY = h * 0.95 - Math.cos(0.5) * 150;
      glow(g, K, tipX, tipY, 40, "rgba(255,255,255,0.9)");
      g.strokeStyle = "rgba(255,255,255,0.7)";
      g.lineWidth = 2;
      g.setLineDash([2, 5]);
      g.beginPath();
      g.moveTo(tipX, tipY);
      g.bezierCurveTo(
        tipX - 80,
        tipY - 60,
        tipX - 10,
        tipY - 120,
        tipX + 50,
        tipY - 50,
      );
      g.stroke();
      g.setLineDash([]);
      K.text(
        "crescendo · hold the alto",
        w - 24,
        34,
        `italic 500 16px ${CORM}`,
        "#f0e0ff",
        "right",
      );
      K.text("Cantor", 24, 34, `italic 700 22px ${CORM}`, "#fff");
    },
  },
  {
    id: "arts-mix-deck",
    cat: "Music",
    /** A DJ agent beat-matching two records: one big glossy platter, the next track's waveform lining up */
    draw(g, K) {
      const { w, h } = K;
      K.fill(
        K.lin(0, 0, w, h, [
          [0, "#1a1c22"],
          [1, "#08090c"],
        ]),
      );
      // brushed metal deck
      g.strokeStyle = "rgba(255,255,255,0.03)";
      for (let y = 0; y < h; y += 2) {
        g.beginPath();
        g.moveTo(0, y);
        g.lineTo(w, y);
        g.stroke();
      }
      const cx = w * 0.38;
      const cy = h * 0.52;
      const R0 = Math.min(150, h * 0.4);
      // platter shadow and rim
      K.circle(cx + 6, cy + 10, R0 + 14, "rgba(0,0,0,0.6)");
      K.circle(cx, cy, R0 + 12, "#3a3c44");
      // strobe dots on the rim
      for (let i = 0; i < 90; i++) {
        const a = (i / 90) * TAU;
        K.circle(
          cx + Math.cos(a) * (R0 + 6),
          cy + Math.sin(a) * (R0 + 6),
          1.6,
          "#8a8c94",
        );
      }
      // the record: grooves and a conic sheen
      K.circle(cx, cy, R0, "#0c0c10");
      g.strokeStyle = "rgba(255,255,255,0.05)";
      g.lineWidth = 1;
      for (let r = R0 * 0.38; r < R0; r += 3) {
        g.beginPath();
        g.arc(cx, cy, r, 0, TAU);
        g.stroke();
      }
      g.save();
      g.beginPath();
      g.arc(cx, cy, R0, 0, TAU);
      g.clip();
      const cg = g.createConicGradient(-0.6, cx, cy);
      cg.addColorStop(0, "rgba(255,255,255,0)");
      cg.addColorStop(0.08, "rgba(255,255,255,0.22)");
      cg.addColorStop(0.16, "rgba(255,255,255,0)");
      cg.addColorStop(0.5, "rgba(255,255,255,0)");
      cg.addColorStop(0.58, "rgba(255,255,255,0.16)");
      cg.addColorStop(0.66, "rgba(255,255,255,0)");
      g.fillStyle = cg;
      g.fillRect(cx - R0, cy - R0, R0 * 2, R0 * 2);
      g.restore();
      // label
      g.fillStyle = K.rad(cx, cy, 0, R0 * 0.34, [
        [0, "#ffd23f"],
        [1, "#ff6a2a"],
      ]);
      g.beginPath();
      g.arc(cx, cy, R0 * 0.34, 0, TAU);
      g.fill();
      K.text("SIDE B", cx, cy - 14, `16px ${BEBAS}`, "#3a1000", "center");
      K.circle(cx, cy, 5, "#ddd");
      // the cue ring: where the agent says to drop in
      g.save();
      g.shadowColor = "#3af0ff";
      g.shadowBlur = 16;
      g.strokeStyle = "#3af0ff";
      g.lineWidth = 5;
      g.beginPath();
      g.arc(cx, cy, R0 * 0.72, -1.2, -0.3);
      g.stroke();
      g.restore();
      K.circle(
        cx + Math.cos(-0.3) * R0 * 0.72,
        cy + Math.sin(-0.3) * R0 * 0.72,
        7,
        "#fff",
      );
      // the tonearm
      g.save();
      g.strokeStyle = "#c8ccd4";
      g.lineWidth = 7;
      g.lineCap = "round";
      g.beginPath();
      g.moveTo(cx + R0 + 40, cy - R0 + 10);
      g.lineTo(cx + R0 + 20, cy + 40);
      g.lineTo(cx + R0 * 0.6, cy + R0 * 0.55);
      g.stroke();
      g.restore();
      K.circle(cx + R0 + 40, cy - R0 + 10, 16, "#5a5c64", "#c8ccd4", 3);
      K.box(cx + R0 * 0.6 - 12, cy + R0 * 0.55 - 6, 24, 12, 3, "#e0e2e8");
      // two waveforms on the right, lining up on the grid
      const wx = w * 0.7;
      const ww = w - wx - 20;
      for (const [y, c, sh] of [
        [h * 0.3, "#ff6a2a", 0],
        [h * 0.48, "#3af0ff", 6],
      ]) {
        K.box(wx, y - 34, ww, 68, 6, "rgba(255,255,255,0.04)");
        for (let x = 0; x < ww; x += 3) {
          const beat =
            (x + sh) % 24 < 4 ? 1 : 0.35 + 0.25 * Math.sin(x * 0.3 + sh);
          const a = beat * 28;
          g.fillStyle = c;
          g.fillRect(wx + x, y - a, 2, a * 2);
        }
      }
      // beat grid lines
      g.strokeStyle = "rgba(255,255,255,0.25)";
      g.lineWidth = 1;
      for (let x = 0; x < ww; x += 24) {
        g.beginPath();
        g.moveTo(wx + x, h * 0.3 - 40);
        g.lineTo(wx + x, h * 0.48 + 40);
        g.stroke();
      }
      K.text("+0.6 BPM", wx, h * 0.66, `30px ${BEBAS}`, "#3af0ff");
      K.text(
        "nudge, then drop at the cue",
        wx,
        h * 0.66 + 20,
        `11px ${MONO}`,
        "#9aa0aa",
      );
      // pitch fader
      K.box(wx + 4, h * 0.76, ww - 8, 8, 4, "#2a2c34");
      K.box(wx + ww * 0.55, h * 0.76 - 10, 14, 28, 3, "#e0e2e8");
      K.text("SELECTA", 20, 32, `22px ${BEBAS}`, "#ffd23f");
    },
  },
  {
    id: "arts-lyric-notebook",
    cat: "Music",
    /** A songwriting agent marking rhymes and chords in a lyric notebook, a guitar capo on the page */
    draw(g, K) {
      const { w, h } = K;
      K.fill("#3a5a6a");
      // the notebook, slightly turned
      g.save();
      g.translate(w / 2, h / 2);
      g.rotate(-0.04);
      const nw = 520;
      const nh = Math.max(h, 400) + 20;
      g.shadowColor = "rgba(0,0,0,0.5)";
      g.shadowBlur = 20;
      g.shadowOffsetY = 8;
      K.box(-nw / 2, -nh / 2, nw, nh, 4, "#fffdf4");
      g.shadowColor = "transparent";
      // rules and margin
      g.strokeStyle = "#a8c8e8";
      g.lineWidth = 1;
      for (let y = -nh / 2 + 40; y < nh / 2; y += 30) {
        g.beginPath();
        g.moveTo(-nw / 2, y);
        g.lineTo(nw / 2, y);
        g.stroke();
      }
      g.strokeStyle = "#f0909a";
      g.beginPath();
      g.moveTo(-nw / 2 + 60, -nh / 2);
      g.lineTo(-nw / 2 + 60, nh / 2);
      g.stroke();
      // a coffee ring
      g.strokeStyle = "rgba(140,90,40,0.35)";
      g.lineWidth = 5;
      g.beginPath();
      g.arc(nw / 2 - 70, nh / 2 - 90, 42, 0.3, TAU - 0.4);
      g.stroke();
      // lyrics, chords above, highlighter on the rhymes
      const L = [
        ["Am", "the city hums a song", "song", "#ffe94a"],
        ["F", "the night is running long", "long", "#ffe94a"],
        ["C", "I left the porch light on", "on", "#7affb0"],
        ["G", "in case you find the way", "way", "#ff9ad0"],
        ["Am", "and if you come back home", "home", "#7affb0"],
      ];
      const lx = -nw / 2 + 76;
      L.forEach(([ch, line, rhyme, hc], i) => {
        const y = -nh / 2 + 70 + i * 60 + (h - 400) / 4;
        g.font = `600 26px ${CAVEAT}`;
        const pre = line.slice(0, line.lastIndexOf(rhyme));
        const x0 = lx + g.measureText(pre).width;
        const rw = g.measureText(rhyme).width;
        g.fillStyle = `${hc}bb`;
        g.beginPath();
        g.roundRect(x0 - 4, y - 18, rw + 8, 22, 4);
        g.fill();
        K.text(line, lx, y, `600 26px ${CAVEAT}`, "#1a2a5a");
        K.text(ch, lx + (i % 2) * 40, y - 24, `700 13px ${MONO}`, "#d02a2a");
      });
      // the agent's margin note, in a different hand and colour
      g.save();
      g.rotate(0.04);
      K.text(
        "“way” → “gone”?",
        nw / 2 - 160,
        -nh / 2 + 70 + 3 * 60 + (h - 400) / 4 + 4,
        `700 22px ${CAVEAT}`,
        "#8a2ad0",
      );
      g.restore();
      g.strokeStyle = "#8a2ad0";
      g.lineWidth = 2.5;
      g.beginPath();
      const ay = -nh / 2 + 70 + 2 * 60 + (h - 400) / 4 - 6;
      g.moveTo(nw / 2 - 150, ay + 50);
      g.quadraticCurveTo(nw / 2 - 170, ay + 20, nw / 2 - 200, ay + 6);
      g.stroke();
      g.restore();
      // a capo and a pencil on the page
      g.save();
      g.translate(w * 0.82, h * 0.86);
      g.rotate(0.5);
      K.box(-50, -10, 100, 20, 8, "#222");
      K.box(-50, -10, 100, 6, 4, "#555");
      K.circle(54, 0, 12, "#c02a2a");
      g.restore();
      g.save();
      g.translate(w * 0.1, h * 0.8);
      g.rotate(-0.9);
      K.box(0, -6, 150, 12, 2, "#2a8a5a");
      g.fillStyle = "#e8c89a";
      g.beginPath();
      g.moveTo(0, -6);
      g.lineTo(-20, 0);
      g.lineTo(0, 6);
      g.fill();
      g.restore();
      K.text(
        "Verse & Hook",
        w - 70,
        44,
        `italic 600 16px ${SERIF}`,
        "#8a2ad0",
        "right",
      );
    },
  },
  {
    id: "arts-ear-garden",
    cat: "Music",
    /** An ear-training agent where each interval sung blooms as a flower in a dusk garden of notes */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.lin(0, 0, 0, h, [
          [0, "#2a1a5a"],
          [0.6, "#7a3a8a"],
          [1, "#ff9a7a"],
        ]),
      );
      // stave lines across the sky, as if strung wires
      g.strokeStyle = "rgba(255,255,255,0.25)";
      g.lineWidth = 1.2;
      for (let i = 0; i < 5; i++) {
        g.beginPath();
        g.moveTo(0, h * 0.2 + i * 14);
        g.quadraticCurveTo(w / 2, h * 0.28 + i * 14, w, h * 0.18 + i * 14);
        g.stroke();
      }
      // ground
      g.fillStyle = "#1a0e2a";
      g.beginPath();
      g.moveTo(0, h);
      g.lineTo(0, h * 0.82);
      g.quadraticCurveTo(w / 2, h * 0.74, w, h * 0.84);
      g.lineTo(w, h);
      g.fill();
      // flowers: stems whose height is the interval, heads that are the note
      const flowers = [
        [90, 0.3, "#ffd23f", "3rd"],
        [190, 0.5, "#ff6a9a", "5th"],
        [300, 0.22, "#6af0ff", "2nd"],
        [410, 0.62, "#b07aff", "oct"],
        [520, 0.42, "#7aff9a", "4th"],
      ];
      for (const [x, t, c, lab] of flowers) {
        const by = h * 0.8;
        const ty = by - t * h * 0.7 - 30;
        g.strokeStyle = "#2a6a4a";
        g.lineWidth = 4;
        g.beginPath();
        g.moveTo(x, by);
        g.quadraticCurveTo(x - 20, (by + ty) / 2, x, ty);
        g.stroke();
        // leaf
        g.fillStyle = "#3a9a5a";
        g.beginPath();
        g.ellipse(x - 12, (by + ty) / 2 + 10, 14, 5, -0.6, 0, TAU);
        g.fill();
        glow(g, K, x, ty, 60, `${c}aa`);
        for (let p = 0; p < 6; p++) {
          const a = (p / 6) * TAU + R() * 0.3;
          g.fillStyle = c;
          g.beginPath();
          g.ellipse(
            x + Math.cos(a) * 14,
            ty + Math.sin(a) * 14,
            14,
            7,
            a,
            0,
            TAU,
          );
          g.fill();
        }
        K.circle(x, ty, 9, "#fff8e0");
        K.text(lab, x, ty + 4, `700 9px ${INTER}`, "#3a1a4a", "center");
      }
      // the one being sung now: a sprouting bud, pitch line climbing to its target
      const sx = 600;
      const target = h * 0.8 - 0.55 * h * 0.7 - 30;
      g.strokeStyle = "rgba(255,255,255,0.8)";
      g.setLineDash([4, 5]);
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(sx - 40, target);
      g.lineTo(w, target);
      g.stroke();
      g.setLineDash([]);
      g.strokeStyle = "#fff";
      g.lineWidth = 3;
      g.beginPath();
      for (let i = 0; i <= 30; i++) {
        const t = i / 30;
        g.lineTo(
          sx - 60 + t * 60,
          h * 0.78 - t * (h * 0.78 - target - 14) + Math.sin(t * 20) * 4,
        );
      }
      g.stroke();
      glow(g, K, sx, target + 14, 30, "rgba(255,255,255,0.9)");
      K.text(
        "almost — a hair sharp",
        w - 18,
        target - 12,
        `700 20px ${CAVEAT}`,
        "#fff",
        "right",
      );
      K.text(
        "Perfect Pitch Garden",
        20,
        34,
        `italic 500 20px ${SERIF}`,
        "#fff",
      );
      // fireflies of notes
      for (let i = 0; i < 18; i++)
        K.text(
          "♪",
          R() * w,
          h * 0.4 + R() * h * 0.3,
          `${10 + R() * 8}px ${INTER}`,
          "rgba(255,240,200,0.6)",
        );
    },
  },
];
