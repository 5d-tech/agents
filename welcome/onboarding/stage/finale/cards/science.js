// The wall's science cards: agents with scenes for Science, Technology,
// Engineering, Mathematics and Nature, each a frame of the agent at work.
import { BEBAS, INTER, MONO, SERIF } from "../cardkit.js";

const CAVEAT = "Caveat, cursive";
const CORM = '"Cormorant Garamond", Georgia, serif';
const FLEX = '"Roboto Flex", Inter, sans-serif';
const TAU = Math.PI * 2;

// Fine grain: n small dots of one colour over the frame (or a box).
function grain(g, K, n, color, x = 0, y = 0, ww = K.w, hh = K.h, s = 1.2) {
  g.fillStyle = color;
  for (let i = 0; i < n; i++) g.fillRect(x + K.R() * ww, y + K.R() * hh, s, s);
}

// Draws fn with a glow of colour c.
function glow(g, c, blur, fn) {
  g.save();
  g.shadowColor = c;
  g.shadowBlur = blur;
  fn();
  g.restore();
}

// A gear: n teeth around radius r, depth d.
function gearPath(g, x, y, r, n, d, rot = 0) {
  g.beginPath();
  for (let i = 0; i < n; i++) {
    const a = rot + (i / n) * TAU;
    const s = TAU / n;
    const pts = [
      [a - s * 0.5, r - d],
      [a - s * 0.3, r - d],
      [a - s * 0.18, r],
      [a + s * 0.18, r],
      [a + s * 0.3, r - d],
    ];
    for (const [aa, rr] of pts) {
      const px = x + Math.cos(aa) * rr;
      const py = y + Math.sin(aa) * rr;
      i === 0 && aa === pts[0][0] ? g.moveTo(px, py) : g.lineTo(px, py);
    }
  }
  g.closePath();
}

export default [
  // ── Science ──
  {
    id: "sci-deep-trench",
    cat: "Science",
    /** A deep-sea survey agent: a submersible sweeps sonar over a glowing trench. */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.lin(0, 0, 0, h, [
          [0, "#0b4a70"],
          [0.45, "#06233f"],
          [1, "#010812"],
        ]),
      );
      // light shafts from the surface
      g.globalCompositeOperation = "lighter";
      for (let i = 0; i < 5; i++) {
        const x = 60 + i * 130 + R() * 40;
        K.path(
          [
            [x, 0],
            [x + 40, 0],
            [x + 120, h * 0.7],
            [x + 40, h * 0.7],
          ],
          null,
          0,
          true,
          K.lin(0, 0, 0, h * 0.7, [
            [0, "rgba(120,200,255,0.12)"],
            [1, "rgba(120,200,255,0)"],
          ]),
        );
      }
      g.globalCompositeOperation = "source-over";
      // the trench's glow, deep down
      const bx = w * 0.42;
      const by = h * 0.98;
      K.fill(
        K.rad(bx, by, 0, h * 0.7, [
          [0, "rgba(60,255,200,0.85)"],
          [0.25, "rgba(30,180,190,0.35)"],
          [1, "rgba(0,40,80,0)"],
        ]),
      );
      // the walls
      const wall = (pts, rim) => {
        K.path(pts, null, 0, true, "#020b16");
        g.save();
        glow(g, rim, 14, () => {
          K.path(pts.slice(1, -1), rim, 2.5);
        });
        g.restore();
      };
      const left = [[0, h]];
      for (let i = 0; i <= 12; i++) {
        const t = i / 12;
        left.push([
          t * (bx - 30) + Math.sin(i * 1.7) * 10,
          h * 0.42 + t * t * h * 0.5 + (R() - 0.5) * 14,
        ]);
      }
      left.push([bx - 20, h]);
      const right = [[w, h]];
      for (let i = 0; i <= 12; i++) {
        const t = i / 12;
        right.push([
          w - t * (w - bx - 30) + Math.sin(i * 2.1) * 8,
          h * 0.35 + t * t * h * 0.58 + (R() - 0.5) * 14,
        ]);
      }
      right.push([bx + 20, h]);
      wall(left, "#3df0d0");
      wall(right, "#3dc8f0");
      // the sonar fan
      const sx = w * 0.66;
      const sy = h * 0.26;
      g.save();
      g.beginPath();
      g.moveTo(sx, sy);
      g.arc(sx, sy, h * 0.9, Math.PI * 0.55, Math.PI * 0.86);
      g.closePath();
      g.fillStyle = K.rad(sx, sy, 0, h * 0.9, [
        [0, "rgba(120,255,230,0.35)"],
        [1, "rgba(120,255,230,0.02)"],
      ]);
      g.fill();
      g.clip();
      g.strokeStyle = "rgba(160,255,235,0.45)";
      for (let i = 1; i < 9; i++) {
        g.lineWidth = i === 6 ? 3 : 1;
        g.beginPath();
        g.arc(sx, sy, i * h * 0.1, 0, TAU);
        g.stroke();
      }
      g.restore();
      // pings on the walls inside the fan
      for (const pts of [left, right])
        for (const [x, y] of pts.slice(1, -1)) {
          const a = Math.atan2(y - sy, x - sx);
          if (a > Math.PI * 0.55 && a < Math.PI * 0.86)
            glow(g, "#9fffe8", 10, () => K.circle(x, y, 3, "#d8fff6"));
        }
      // marine snow
      for (let i = 0; i < 160; i++)
        K.circle(
          R() * w,
          R() * h,
          R() * 1.3 + 0.2,
          `rgba(200,240,255,${R() * 0.5})`,
        );
      // the submersible and its lamp
      g.save();
      g.globalCompositeOperation = "lighter";
      K.path(
        [
          [sx + 34, sy + 4],
          [sx + 200, sy + 70],
          [sx + 180, sy + 120],
        ],
        null,
        0,
        true,
        K.lin(sx, sy, sx + 200, sy + 100, [
          [0, "rgba(255,240,180,0.55)"],
          [1, "rgba(255,240,180,0)"],
        ]),
      );
      g.restore();
      g.save();
      g.translate(sx, sy);
      K.box(
        -46,
        -20,
        84,
        40,
        20,
        K.lin(0, -20, 0, 20, [
          [0, "#ffd34a"],
          [0.6, "#f29a1a"],
          [1, "#a8540c"],
        ]),
      );
      K.box(-20, -32, 30, 16, 6, "#e88a14");
      K.circle(14, -2, 9, "#0d2c44", "#ffe9a6", 2.5);
      K.circle(11, -5, 3, "rgba(255,255,255,0.7)");
      K.box(-62, -6, 18, 12, 4, "#6b3a0a");
      glow(g, "#fff2b0", 16, () => K.circle(38, 2, 4, "#fffbe0"));
      g.restore();
      // the readout
      K.text("DEPTH 6,412 m", 24, h - 26, `600 12px ${MONO}`, "#8ff5e0");
      K.text(
        "survey 14 · wall slope 38°",
        24,
        h - 10,
        `11px ${MONO}`,
        "rgba(143,245,224,0.6)",
      );
      K.text("FATHOM", 24, 34, `22px ${BEBAS}`, "#ffd34a");
    },
  },
  {
    id: "sci-titration",
    cat: "Science",
    /** A lab partner agent: a titration turns pink at its endpoint, plotted beside the flask. */
    draw(g, K) {
      const { w, h } = K;
      K.fill(
        K.lin(0, 0, w, h, [
          [0, "#fbf7f1"],
          [1, "#e9e2d8"],
        ]),
      );
      // bench
      g.fillStyle = "#d6cdbf";
      g.fillRect(0, h * 0.84, w, h);
      g.fillStyle = "rgba(0,0,0,0.08)";
      g.fillRect(0, h * 0.84, w, 3);
      const cx = w * 0.32;
      const base = h * 0.84;
      // shadow
      g.fillStyle = "rgba(80,40,60,0.18)";
      g.beginPath();
      g.ellipse(cx + 14, base, 120, 12, 0, 0, TAU);
      g.fill();
      // the burette
      g.fillStyle = "rgba(200,220,235,0.6)";
      g.fillRect(cx - 9, -10, 18, h * 0.3);
      g.strokeStyle = "rgba(60,80,100,0.6)";
      g.lineWidth = 1.5;
      g.strokeRect(cx - 9, -10, 18, h * 0.3);
      for (let i = 0; i < 10; i++) {
        g.fillStyle = "rgba(60,80,100,0.6)";
        g.fillRect(cx - 9, 6 + i * 10, i % 5 ? 6 : 12, 1.2);
      }
      g.fillStyle = "#555e6b";
      g.fillRect(cx - 3, h * 0.3 - 10, 6, 20);
      // a falling drop
      g.fillStyle = "#e1338a";
      g.beginPath();
      g.ellipse(cx, h * 0.38, 4, 6, 0, 0, TAU);
      g.fill();
      // the flask
      const neckTop = h * 0.32;
      const neckBot = h * 0.47;
      const flask = () => {
        g.beginPath();
        g.moveTo(cx - 16, neckTop);
        g.lineTo(cx - 16, neckBot);
        g.lineTo(cx - 110, base - 12);
        g.quadraticCurveTo(cx - 116, base, cx - 98, base);
        g.lineTo(cx + 98, base);
        g.quadraticCurveTo(cx + 116, base, cx + 110, base - 12);
        g.lineTo(cx + 16, neckBot);
        g.lineTo(cx + 16, neckTop);
      };
      // liquid
      g.save();
      flask();
      g.closePath();
      g.clip();
      const ly = h * 0.62;
      g.fillStyle = K.lin(0, ly, 0, base, [
        [0, "#ff4fa3"],
        [1, "#b5106a"],
      ]);
      g.fillRect(cx - 130, ly, 260, base - ly);
      g.fillStyle = K.rad(cx, ly + 10, 0, 90, [
        [0, "rgba(255,210,235,0.9)"],
        [1, "rgba(255,120,190,0)"],
      ]);
      g.fillRect(cx - 130, ly, 260, base - ly);
      // swirl
      g.strokeStyle = "rgba(255,255,255,0.45)";
      g.lineWidth = 2;
      g.beginPath();
      g.ellipse(cx, ly + 30, 55, 10, 0, 0.3, Math.PI * 1.6);
      g.stroke();
      g.fillStyle = "rgba(255,255,255,0.5)";
      g.fillRect(cx - 130, ly, 260, 2);
      g.restore();
      // glass
      g.fillStyle = "rgba(220,235,245,0.25)";
      flask();
      g.fill();
      g.strokeStyle = "rgba(40,60,80,0.75)";
      g.lineWidth = 3;
      flask();
      g.stroke();
      g.strokeStyle = "rgba(255,255,255,0.9)";
      g.lineWidth = 5;
      g.beginPath();
      g.moveTo(cx - 70, base - 40);
      g.lineTo(cx - 24, neckBot + 30);
      g.stroke();
      // the curve
      const px = w * 0.6;
      const pw = w * 0.34;
      const py = h * 0.2;
      const ph = h * 0.5;
      g.strokeStyle = "#3a3340";
      g.lineWidth = 2;
      K.path(
        [
          [px, py],
          [px, py + ph],
          [px + pw, py + ph],
        ],
        "#3a3340",
        2,
      );
      const curve = [];
      for (let i = 0; i <= 40; i++) {
        const t = i / 40;
        const s = 1 / (1 + Math.exp(-(t - 0.7) * 22));
        curve.push([px + t * pw, py + ph - (0.12 + s * 0.78 + t * 0.06) * ph]);
      }
      K.path(curve, "#e1338a", 4);
      const ex = px + pw * 0.7;
      const ey = py + ph * 0.5;
      K.circle(ex, ey, 9, "#fff", "#e1338a", 3);
      g.setLineDash([4, 4]);
      K.path(
        [
          [ex, ey],
          [ex, py + ph],
        ],
        "#e1338a",
        1.5,
      );
      g.setLineDash([]);
      K.text("endpoint!", ex - 90, ey - 30, `700 30px ${CAVEAT}`, "#e1338a");
      K.text("24.6 mL", ex - 6, py + ph + 24, `600 22px ${CAVEAT}`, "#3a3340");
      K.text("pH", px - 8, py - 8, `600 13px ${INTER}`, "#3a3340");
      K.text("Titra", 24, 34, `italic 600 20px ${SERIF}`, "#3a3340");
    },
  },
  {
    id: "sci-microscope",
    cat: "Science",
    /** A microscopy tutor: cells through the eyepiece, a dividing one circled and named. */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill("#07060a");
      const cx = w * 0.37;
      const cy = h * 0.5;
      const r = h * 0.46;
      g.save();
      g.beginPath();
      g.arc(cx, cy, r, 0, TAU);
      g.clip();
      K.fill(
        K.rad(cx - 30, cy - 30, 0, r, [
          [0, "#fff3f8"],
          [0.7, "#f0c6dd"],
          [1, "#b77fa8"],
        ]),
      );
      const cell = (x, y, rx, ry, rot, nuc = true) => {
        g.save();
        g.translate(x, y);
        g.rotate(rot);
        g.beginPath();
        g.ellipse(0, 0, rx, ry, 0, 0, TAU);
        g.fillStyle = "rgba(232,120,180,0.55)";
        g.fill();
        g.strokeStyle = "rgba(150,40,110,0.7)";
        g.lineWidth = 2;
        g.stroke();
        if (nuc) {
          g.beginPath();
          g.ellipse(rx * 0.1, 0, rx * 0.38, ry * 0.42, 0.4, 0, TAU);
          g.fillStyle = "#5a1f78";
          g.fill();
          K.circle(rx * 0.18, -ry * 0.08, rx * 0.08, "#c58ae6");
        }
        g.restore();
      };
      for (let i = 0; i < 26; i++) {
        const a = R() * TAU;
        const d = Math.sqrt(R()) * r;
        const x = cx + Math.cos(a) * d;
        const y = cy + Math.sin(a) * d;
        if (Math.hypot(x - (cx + 40), y - (cy - 20)) < 80) continue;
        cell(x, y, 24 + R() * 14, 18 + R() * 10, R() * 3);
      }
      // the dividing cell
      const dx = cx + 40;
      const dy = cy - 20;
      g.save();
      g.translate(dx, dy);
      g.rotate(-0.4);
      g.beginPath();
      g.ellipse(-24, 0, 30, 28, 0, 0, TAU);
      g.ellipse(24, 0, 30, 28, 0, 0, TAU);
      g.fillStyle = "rgba(232,120,180,0.7)";
      g.fill();
      g.strokeStyle = "rgba(150,40,110,0.9)";
      g.lineWidth = 2.5;
      g.stroke();
      for (const s of [-1, 1]) {
        g.strokeStyle = "#4a136a";
        g.lineWidth = 4;
        for (let k = -2; k <= 2; k++) {
          g.beginPath();
          g.moveTo(s * 30, k * 6);
          g.lineTo(s * 40, k * 7);
          g.stroke();
        }
      }
      g.restore();
      g.restore();
      // the vignette and rim
      g.fillStyle = K.rad(cx, cy, r * 0.75, r, [
        [0, "rgba(0,0,0,0)"],
        [1, "rgba(10,0,10,0.75)"],
      ]);
      g.beginPath();
      g.arc(cx, cy, r, 0, TAU);
      g.fill();
      K.circle(cx, cy, r + 4, null, "#2a2530", 8);
      // the agent's ring and label
      glow(g, "#34f5c5", 12, () => {
        g.setLineDash([8, 6]);
        K.circle(dx, dy, 78, null, "#34f5c5", 3);
        g.setLineDash([]);
        K.path(
          [
            [dx + 70, dy - 30],
            [w * 0.78, h * 0.24],
            [w - 20, h * 0.24],
          ],
          "#34f5c5",
          2,
        );
      });
      K.text(
        "telophase",
        w - 20,
        h * 0.24 - 10,
        `700 24px ${SERIF}`,
        "#34f5c5",
        "right",
      );
      K.text(
        "two nuclei forming",
        w - 20,
        h * 0.24 + 18,
        `12px ${INTER}`,
        "rgba(220,255,245,0.7)",
        "right",
      );
      K.text("×400", w * 0.84, h * 0.8, `20px ${BEBAS}`, "#8a7f99");
      K.lines(w * 0.84, h * 0.84, 80, 3, 8, "rgba(160,150,180,0.4)", 3);
      K.text("Cellula", 24, 32, `600 13px ${INTER}`, "#34f5c5");
    },
  },
  {
    id: "sci-spectrum",
    cat: "Science",
    /** A spectroscopy guide: starlight through a prism, absorption lines named on the band. */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.lin(0, 0, 0, h, [
          [0, "#0d0c1d"],
          [1, "#1b1530"],
        ]),
      );
      for (let i = 0; i < 120; i++)
        K.circle(
          R() * w,
          R() * h * 0.5,
          R() * 1.1 + 0.2,
          `rgba(255,255,255,${R() * 0.6})`,
        );
      // the star
      glow(g, "#fff", 30, () => K.circle(70, h * 0.18, 8, "#fff"));
      K.fill(
        K.rad(70, h * 0.18, 0, 80, [
          [0, "rgba(255,240,220,0.35)"],
          [1, "rgba(255,240,220,0)"],
        ]),
      );
      // the beam
      const px = w * 0.36;
      const py = h * 0.4;
      glow(g, "#fff", 12, () =>
        K.path(
          [
            [70, h * 0.18],
            [px - 20, py],
          ],
          "rgba(255,255,255,0.95)",
          4,
        ),
      );
      // the fan
      const cols = [
        "#ff2a3a",
        "#ff8a1a",
        "#ffe41a",
        "#3aea5a",
        "#1ab0ff",
        "#5a4aff",
        "#b03aff",
      ];
      g.globalCompositeOperation = "lighter";
      const sx = w * 0.62;
      for (let i = 0; i < cols.length; i++) {
        const t0 = i / cols.length;
        const t1 = (i + 1) / cols.length;
        const y0 = h * 0.5 + t0 * h * 0.26;
        const y1 = h * 0.5 + t1 * h * 0.26;
        K.path(
          [
            [px + 14, py + 8],
            [px + 18, py + 12],
            [sx, y1],
            [sx, y0],
          ],
          null,
          0,
          true,
          K.lin(px, 0, sx, 0, [
            [0, "rgba(255,255,255,0.1)"],
            [1, `${cols[i]}cc`],
          ]),
        );
      }
      g.globalCompositeOperation = "source-over";
      // the prism
      const tri = [
        [px, py - 80],
        [px - 64, py + 46],
        [px + 64, py + 46],
      ];
      K.path(
        tri,
        null,
        0,
        true,
        K.lin(px - 64, py - 80, px + 64, py + 46, [
          [0, "rgba(200,230,255,0.45)"],
          [1, "rgba(120,160,220,0.15)"],
        ]),
      );
      glow(g, "#bfe3ff", 10, () =>
        K.path(tri, "rgba(230,245,255,0.9)", 2.5, true),
      );
      K.path(
        [
          [px - 10, py - 60],
          [px - 46, py + 20],
        ],
        "rgba(255,255,255,0.7)",
        3,
      );
      // the spectrum band
      const bx = sx + 6;
      const by = h * 0.5;
      const bw = w - bx - 22;
      const bh = h * 0.26;
      g.fillStyle = K.lin(0, by, 0, by + bh, [
        [0, "#ff2a3a"],
        [0.17, "#ff8a1a"],
        [0.33, "#ffe41a"],
        [0.5, "#3aea5a"],
        [0.67, "#1ab0ff"],
        [0.83, "#5a4aff"],
        [1, "#b03aff"],
      ]);
      g.fillRect(bx, by, bw, bh);
      const lines = [
        [0.08, 4, "Hα"],
        [0.31, 3, "Na D"],
        [0.62, 2, ""],
        [0.78, 3, "Hβ"],
        [0.92, 2, ""],
      ];
      for (const [t, lw, name] of lines) {
        g.fillStyle = "#0d0c1d";
        g.fillRect(bx, by + t * bh, bw, lw);
        if (name) {
          K.path(
            [
              [bx + bw, by + t * bh + 1],
              [bx + bw + 10, by + t * bh + 1],
            ],
            "#fff",
            1,
          );
        }
      }
      K.text("Hα", bx + bw / 2, by - 30, `700 26px ${SERIF}`, "#fff", "center");
      K.text(
        "hydrogen, glowing",
        bx + bw / 2,
        by - 12,
        `11px ${INTER}`,
        "rgba(255,255,255,0.65)",
        "center",
      );
      K.path(
        [
          [bx + bw / 2, by - 6],
          [bx + bw / 2, by + 0.08 * bh],
        ],
        "#fff",
        1.5,
      );
      K.text(
        "Na D",
        bx - 8,
        by + 0.31 * bh + 4,
        `600 11px ${MONO}`,
        "#fff",
        "right",
      );
      K.text(
        "PRISMA · reading Vega-like A0 star",
        24,
        h - 18,
        `11px ${MONO}`,
        "rgba(220,210,255,0.6)",
      );
    },
  },
  {
    id: "sci-orbital",
    cat: "Science",
    /** An orbital-mechanics tutor: a transfer burn plotted around a planet and its moon. */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.lin(0, 0, w, h, [
          [0, "#1a0b2e"],
          [1, "#2a0f3a"],
        ]),
      );
      for (let i = 0; i < 180; i++)
        K.circle(
          R() * w,
          R() * h,
          R() * 1 + 0.2,
          `rgba(255,230,255,${R() * 0.7})`,
        );
      const cx = w * 0.3;
      const cy = h * 0.62;
      const pr = h * 0.22;
      // orbits
      g.strokeStyle = "rgba(200,170,255,0.35)";
      g.lineWidth = 1.5;
      g.setLineDash([3, 6]);
      g.beginPath();
      g.ellipse(cx, cy, pr * 1.6, pr * 1.3, -0.2, 0, TAU);
      g.stroke();
      g.setLineDash([]);
      // the transfer
      glow(g, "#ff9a3a", 16, () => {
        g.strokeStyle = "#ffae4a";
        g.lineWidth = 4;
        g.beginPath();
        g.ellipse(
          cx + pr * 1.9,
          cy - pr * 0.5,
          pr * 3.5,
          pr * 1.55,
          -0.2,
          Math.PI * 0.82,
          Math.PI * 1.95,
        );
        g.stroke();
      });
      // the planet
      K.circle(
        cx,
        cy,
        pr + 14,
        K.rad(cx, cy, pr, pr + 14, [
          [0, "rgba(120,200,255,0.6)"],
          [1, "rgba(120,200,255,0)"],
        ]),
      );
      g.save();
      g.beginPath();
      g.arc(cx, cy, pr, 0, TAU);
      g.clip();
      K.fill(
        K.lin(cx - pr, cy - pr, cx + pr, cy + pr, [
          [0, "#57c4ff"],
          [0.5, "#2a6ad6"],
          [1, "#160a40"],
        ]),
      );
      for (let i = 0; i < 6; i++) {
        g.fillStyle = `rgba(255,255,255,${0.18 + R() * 0.15})`;
        g.beginPath();
        g.ellipse(
          cx - pr + R() * pr * 2,
          cy - pr + i * pr * 0.35,
          pr * (0.3 + R() * 0.5),
          4 + R() * 4,
          -0.2,
          0,
          TAU,
        );
        g.fill();
      }
      g.restore();
      // the moon
      const mx = w * 0.84;
      const my = h * 0.2;
      K.circle(
        mx,
        my,
        26,
        K.rad(mx - 8, my - 8, 2, 30, [
          [0, "#f4e6d4"],
          [1, "#7a6a7a"],
        ]),
      );
      K.circle(mx + 6, my + 5, 5, "rgba(80,60,80,0.4)");
      K.circle(mx - 9, my - 2, 3, "rgba(80,60,80,0.4)");
      // the craft and its burn
      const kx = cx + pr * 1.5;
      const ky = cy + pr * 0.55;
      glow(g, "#fff", 12, () => K.circle(kx, ky, 6, "#fff"));
      g.strokeStyle = "#ff5ad6";
      g.fillStyle = "#ff5ad6";
      g.lineWidth = 3.5;
      K.path(
        [
          [kx, ky],
          [kx + 52, ky - 30],
        ],
        "#ff5ad6",
        4,
      );
      K.path(
        [
          [kx + 52, ky - 30],
          [kx + 38, ky - 30],
          [kx + 46, ky - 18],
        ],
        null,
        0,
        true,
        "#ff5ad6",
      );
      K.text("Δv 312 m/s", kx + 60, ky - 28, `700 18px ${INTER}`, "#ff5ad6");
      K.text(
        "burn in 00:42",
        kx + 60,
        ky - 10,
        `12px ${MONO}`,
        "rgba(255,210,240,0.75)",
      );
      K.text(
        "arrive · day 3",
        mx - 40,
        my + 50,
        `600 12px ${MONO}`,
        "#ffae4a",
        "right",
      );
      K.text("PERIAPSIS", 24, 34, `22px ${BEBAS}`, "#e9d8ff");
    },
  },

  // ── Technology ──
  {
    id: "sci-circuit",
    cat: "Technology",
    /** A circuit-design agent: traces light up as it routes a board around a chip. */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.rad(w / 2, h / 2, 0, w * 0.7, [
          [0, "#0e5a3c"],
          [1, "#03261a"],
        ]),
      );
      // copper pour texture
      g.strokeStyle = "rgba(120,220,160,0.06)";
      g.lineWidth = 1;
      for (let x = -h; x < w; x += 8) {
        g.beginPath();
        g.moveTo(x, 0);
        g.lineTo(x + h, h);
        g.stroke();
      }
      const cx = w * 0.5;
      const cy = h * 0.5;
      // traces
      const traces = [];
      for (let i = 0; i < 26; i++) {
        const side = i % 4;
        const k = Math.floor(i / 4);
        const off = (k - 3) * 18;
        let p;
        if (side === 0)
          p = [
            [cx - 70, cy + off],
            [cx - 140, cy + off],
            [cx - 140 - 40, cy + off - 40],
            [40 + R() * 40, cy + off - 40],
          ];
        else if (side === 1)
          p = [
            [cx + 70, cy + off],
            [cx + 150, cy + off],
            [cx + 190, cy + off + 40],
            [w - 40 - R() * 40, cy + off + 40],
          ];
        else if (side === 2)
          p = [
            [cx + off, cy - 70],
            [cx + off, cy - 120],
            [cx + off + 50, cy - 170],
            [cx + off + 50, 20],
          ];
        else
          p = [
            [cx + off, cy + 70],
            [cx + off, cy + 120],
            [cx + off - 50, cy + 170],
            [cx + off - 50, h + 10],
          ];
        traces.push(p);
      }
      for (const p of traces) K.path(p, "#c9a227", 4);
      for (const p of traces) {
        const e = p[p.length - 1];
        K.circle(e[0], e[1], 7, "#e8c24a", "#7a5a10", 2);
        K.circle(e[0], e[1], 2.5, "#03261a");
      }
      // the lit route
      const lit = [traces[1], traces[6], traces[11]];
      for (const p of lit)
        glow(g, "#6ff8ff", 20, () => {
          K.path(p, "#9ffcff", 5);
          K.path(p, "#ffffff", 1.8);
        });
      // the chip
      g.fillStyle = "rgba(0,0,0,0.4)";
      g.fillRect(cx - 74, cy - 66, 156, 156);
      for (let i = 0; i < 7; i++) {
        const o = -54 + i * 18;
        g.fillStyle = "#d8d8d8";
        g.fillRect(cx - 82, cy + o - 3, 12, 6);
        g.fillRect(cx + 70, cy + o - 3, 12, 6);
        g.fillRect(cx + o - 3, cy - 82, 6, 12);
        g.fillRect(cx + o - 3, cy + 70, 6, 12);
      }
      K.box(
        cx - 70,
        cy - 70,
        140,
        140,
        6,
        K.lin(cx - 70, cy - 70, cx + 70, cy + 70, [
          [0, "#2c2c34"],
          [1, "#0c0c10"],
        ]),
      );
      K.box(cx - 70, cy - 70, 140, 140, 6, null, "rgba(255,255,255,0.15)", 1.5);
      K.circle(cx - 54, cy - 54, 5, "#1a1a20");
      K.text(
        "NX-7",
        cx,
        cy + 6,
        `26px ${BEBAS}`,
        "rgba(255,255,255,0.55)",
        "center",
      );
      K.text(
        "RISC CORE",
        cx,
        cy + 24,
        `9px ${MONO}`,
        "rgba(255,255,255,0.35)",
        "center",
      );
      // the routing cursor
      const t = traces[11];
      const e = t[2];
      glow(g, "#6ff8ff", 14, () => K.circle(e[0], e[1], 10, null, "#fff", 2));
      K.box(
        e[0] + 16,
        e[1] - 12,
        116,
        24,
        12,
        "rgba(3,38,26,0.85)",
        "#6ff8ff",
        1.5,
      );
      K.text(
        "routing 3 nets",
        e[0] + 74,
        e[1] + 4,
        `600 11px ${INTER}`,
        "#bffcff",
        "center",
      );
      K.text("TRACE/", 24, 32, `700 14px ${MONO}`, "#e8c24a");
    },
  },
  {
    id: "sci-robot-arm",
    cat: "Technology",
    /** A robot-arm trainer: ghost poses from a demonstration, the arm lifting a cube. */
    draw(g, K) {
      const { w, h } = K;
      K.fill(
        K.lin(0, 0, 0, h, [
          [0, "#eef1f5"],
          [0.62, "#dfe5ec"],
          [0.62, "#c9d1db"],
          [1, "#b4bdc9"],
        ]),
      );
      // floor grid in perspective
      g.strokeStyle = "rgba(80,100,130,0.2)";
      g.lineWidth = 1;
      const hz = h * 0.62;
      for (let i = -10; i <= 10; i++) {
        g.beginPath();
        g.moveTo(w / 2 + i * 30, hz);
        g.lineTo(w / 2 + i * 140, h);
        g.stroke();
      }
      for (let i = 1; i < 6; i++) {
        const y = hz + (h - hz) * (i / 6) ** 1.5;
        g.beginPath();
        g.moveTo(0, y);
        g.lineTo(w, y);
        g.stroke();
      }
      const bx = w * 0.42;
      const by = h * 0.8;
      const arm = (a1, a2, a3, alpha, main) => {
        g.save();
        g.globalAlpha = alpha;
        const L1 = h * 0.34;
        const L2 = h * 0.28;
        const x1 = bx + Math.cos(a1) * L1;
        const y1 = by - 30 + Math.sin(a1) * L1;
        const x2 = x1 + Math.cos(a2) * L2;
        const y2 = y1 + Math.sin(a2) * L2;
        const seg = (ax, ay, bbx, bby, wd) => {
          g.lineCap = "round";
          g.strokeStyle = main ? "#c8560f" : "#5a8cff";
          g.lineWidth = wd;
          g.beginPath();
          g.moveTo(ax, ay);
          g.lineTo(bbx, bby);
          g.stroke();
          if (main) {
            g.strokeStyle = "#ff8a2a";
            g.lineWidth = wd * 0.7;
            g.beginPath();
            g.moveTo(ax, ay - wd * 0.1);
            g.lineTo(bbx, bby - wd * 0.1);
            g.stroke();
            g.strokeStyle = "rgba(255,230,200,0.7)";
            g.lineWidth = wd * 0.15;
            g.beginPath();
            g.moveTo(ax, ay - wd * 0.28);
            g.lineTo(bbx, bby - wd * 0.28);
            g.stroke();
          }
        };
        seg(bx, by - 30, x1, y1, 34);
        seg(x1, y1, x2, y2, 26);
        const joint = (x, y, r) => {
          K.circle(x, y, r, main ? "#2b2f38" : "#5a8cff");
          if (main) K.circle(x - r * 0.25, y - r * 0.25, r * 0.4, "#6a7080");
        };
        joint(bx, by - 30, 22);
        joint(x1, y1, 18);
        joint(x2, y2, 13);
        // gripper
        const gx = x2 + Math.cos(a3) * 26;
        const gy = y2 + Math.sin(a3) * 26;
        K.path(
          [
            [x2, y2],
            [gx, gy],
          ],
          main ? "#2b2f38" : "#5a8cff",
          10,
        );
        const nx = -Math.sin(a3);
        const ny = Math.cos(a3);
        for (const s of [-1, 1])
          K.path(
            [
              [gx + nx * 16 * s, gy + ny * 16 * s],
              [
                gx + nx * 16 * s + Math.cos(a3) * 22,
                gy + ny * 16 * s + Math.sin(a3) * 22,
              ],
            ],
            main ? "#2b2f38" : "#5a8cff",
            7,
          );
        K.path(
          [
            [gx + nx * 16, gy + ny * 16],
            [gx - nx * 16, gy - ny * 16],
          ],
          main ? "#2b2f38" : "#5a8cff",
          7,
        );
        g.restore();
        return [gx + Math.cos(a3) * 18, gy + Math.sin(a3) * 18];
      };
      arm(-1.9, -0.3, 0.6, 0.18, false);
      arm(-1.5, 0.1, 1.1, 0.22, false);
      // the trajectory
      g.setLineDash([2, 8]);
      g.lineCap = "round";
      g.strokeStyle = "#3a6cff";
      g.lineWidth = 3;
      g.beginPath();
      g.moveTo(w * 0.22, h * 0.36);
      g.bezierCurveTo(
        w * 0.4,
        h * 0.05,
        w * 0.72,
        h * 0.08,
        w * 0.76,
        h * 0.42,
      );
      g.stroke();
      g.setLineDash([]);
      // the base
      g.fillStyle = "rgba(30,40,60,0.2)";
      g.beginPath();
      g.ellipse(bx, by + 8, 70, 14, 0, 0, TAU);
      g.fill();
      K.box(
        bx - 50,
        by - 34,
        100,
        40,
        8,
        K.lin(0, by - 34, 0, by + 6, [
          [0, "#3a404c"],
          [1, "#1a1d24"],
        ]),
      );
      const tip = arm(-1.05, 0.25, 1.35, 1, true);
      // the cube
      const cs = 36;
      K.box(
        tip[0] - cs / 2,
        tip[1] - 6,
        cs,
        cs,
        4,
        K.lin(0, tip[1], 0, tip[1] + cs, [
          [0, "#3aa0ff"],
          [1, "#1a5ad6"],
        ]),
      );
      K.box(tip[0] - cs / 2, tip[1] - 6, cs, 8, 3, "rgba(255,255,255,0.35)");
      // target
      g.fillStyle = "rgba(58,108,255,0.15)";
      g.strokeStyle = "#3a6cff";
      g.lineWidth = 2;
      g.beginPath();
      g.ellipse(w * 0.84, h * 0.86, 40, 10, 0, 0, TAU);
      g.fill();
      g.stroke();
      K.text(
        "place here",
        w * 0.84,
        h * 0.86 + 30,
        `600 12px ${INTER}`,
        "#3a6cff",
        "center",
      );
      K.box(24, 18, 118, 26, 13, "#1a1d24");
      K.text("Mimic · demo 3/5", 83, 35, `600 11px ${INTER}`, "#fff", "center");
    },
  },
  {
    id: "sci-drone-survey",
    cat: "Technology",
    /** A farm-survey drone agent: from above, it scans fields and paints crop health on one. */
    draw(g, K) {
      const { h, R } = K;
      K.fill("#7a9a3a");
      // fields: a skewed patchwork
      const cols = [
        "#a8c24a",
        "#d9c25a",
        "#6a8f2a",
        "#c9a85a",
        "#8fb23a",
        "#e0d07a",
        "#587a28",
      ];
      const xs = [-40, 120, 250, 410, 540, 700];
      const ys = [-30, h * 0.3, h * 0.62, h + 30];
      for (let i = 0; i < xs.length - 1; i++)
        for (let j = 0; j < ys.length - 1; j++) {
          const sk = (j - 1) * 30;
          const pts = [
            [xs[i] + sk, ys[j]],
            [xs[i + 1] + sk, ys[j]],
            [xs[i + 1] + sk + 30, ys[j + 1]],
            [xs[i] + sk + 30, ys[j + 1]],
          ];
          K.path(pts, "#4a5a20", 6, true, cols[(i * 3 + j * 2) % cols.length]);
          // rows
          g.save();
          g.beginPath();
          g.moveTo(...pts[0]);
          for (const p of pts) g.lineTo(...p);
          g.clip();
          g.strokeStyle = "rgba(60,70,20,0.25)";
          g.lineWidth = 2;
          for (let k = -200; k < 200; k += 9) {
            g.beginPath();
            g.moveTo(xs[i] + k, ys[j]);
            g.lineTo(xs[i] + k + ((i + j) % 2 ? 60 : -60), ys[j + 1]);
            g.stroke();
          }
          g.restore();
        }
      // a river
      g.strokeStyle = "#3a8ad6";
      g.lineWidth = 14;
      g.lineCap = "round";
      g.beginPath();
      g.moveTo(-10, h * 0.85);
      g.bezierCurveTo(120, h * 0.7, 200, h * 1.0, 330, h * 0.92);
      g.stroke();
      // health map on one field
      const fx = 250;
      const fy = h * 0.3;
      const fw = 160;
      const fh = h * 0.32;
      const c = 12;
      for (let x = 0; x < fw; x += c)
        for (let y = 0; y < fh; y += c) {
          const v =
            0.5 +
            0.5 * Math.sin(x * 0.03 + 1) * Math.cos(y * 0.04) +
            (R() - 0.5) * 0.3 -
            (Math.hypot(x - 110, y - 40) < 40 ? 0.7 : 0);
          const hue = Math.max(0, Math.min(120, v * 120));
          g.fillStyle = `hsla(${hue},85%,50%,0.85)`;
          g.fillRect(fx + x + (y / fh) * 30, fy + y, c - 1, c - 1);
        }
      // scan lanes
      g.setLineDash([6, 6]);
      K.path(
        [
          [fx + 175, fy - 10],
          [fx + 175, fy + fh + 6],
        ],
        "rgba(255,255,255,0.8)",
        2,
      );
      g.setLineDash([]);
      // the drone and its shadow
      const dx = fx + 210;
      const dy = fy + fh * 0.4;
      const drone = (x, y, col, s) => {
        for (const [ox, oy] of [
          [-1, -1],
          [1, -1],
          [-1, 1],
          [1, 1],
        ]) {
          K.path(
            [
              [x, y],
              [x + ox * 26 * s, y + oy * 26 * s],
            ],
            col,
            6 * s,
          );
          K.circle(
            x + ox * 26 * s,
            y + oy * 26 * s,
            16 * s,
            col === "#fff" ? "rgba(255,255,255,0.35)" : col,
          );
        }
        K.box(x - 12 * s, y - 12 * s, 24 * s, 24 * s, 6 * s, col);
      };
      drone(dx + 30, dy + 34, "rgba(30,40,10,0.35)", 1);
      drone(dx, dy, "#fff", 1);
      K.circle(dx, dy, 5, "#ff3a5a");
      // the agent's callout
      K.box(fx + 60, fy + fh + 18, 160, 46, 10, "rgba(255,255,255,0.95)");
      K.circle(fx + 80, fy + fh + 41, 8, "#ff4a2a");
      K.text("dry patch", fx + 96, fy + fh + 38, `700 14px ${INTER}`, "#222");
      K.text(
        "0.8 ha · irrigate",
        fx + 96,
        fy + fh + 54,
        `11px ${INTER}`,
        "#666",
      );
      K.text("SKYROW", 24, 34, `24px ${BEBAS}`, "#fff");
    },
  },
  {
    id: "sci-radio-dish",
    cat: "Technology",
    /** A radio-astronomy agent: a dish at dusk catches a signal it traces across the sky. */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.lin(0, 0, 0, h, [
          [0, "#1a1240"],
          [0.5, "#6a3a8f"],
          [0.8, "#ff7a6a"],
          [1, "#ffc27a"],
        ]),
      );
      for (let i = 0; i < 70; i++)
        K.circle(
          R() * w,
          R() * h * 0.45,
          R() + 0.2,
          `rgba(255,255,255,${R() * 0.8})`,
        );
      // the signal from the sky
      const dx = w * 0.32;
      const dy = h * 0.6;
      const sx = w * 0.82;
      const sy = h * 0.12;
      g.globalCompositeOperation = "lighter";
      K.path(
        [
          [dx, dy - 40],
          [sx - 40, sy],
          [sx + 40, sy],
        ],
        null,
        0,
        true,
        K.lin(dx, dy, sx, sy, [
          [0, "rgba(120,255,240,0.5)"],
          [1, "rgba(120,255,240,0.05)"],
        ]),
      );
      g.globalCompositeOperation = "source-over";
      glow(g, "#7affef", 18, () => K.circle(sx, sy, 7, "#dffffb"));
      K.circle(sx, sy, 20, null, "rgba(122,255,239,0.6)", 1.5);
      K.circle(sx, sy, 32, null, "rgba(122,255,239,0.3)", 1.5);
      // waveform
      const wave = [];
      for (let i = 0; i <= 120; i++) {
        const x = w * 0.48 + i * 2.4;
        const t = i / 120;
        const env = Math.exp(-((t - 0.55) ** 2) * 30);
        wave.push([
          x,
          h * 0.4 + Math.sin(i * 0.7) * 26 * env + (R() - 0.5) * 6,
        ]);
      }
      glow(g, "#7affef", 10, () => K.path(wave, "#c8fff8", 2.5));
      K.text(
        "FRB-like pulse · 1.4 GHz",
        w * 0.48,
        h * 0.4 + 48,
        `600 11px ${MONO}`,
        "#dffffb",
      );
      // hills
      K.path(
        [
          [0, h * 0.82],
          [w * 0.25, h * 0.76],
          [w * 0.6, h * 0.84],
          [w, h * 0.78],
          [w, h],
          [0, h],
        ],
        null,
        0,
        true,
        "#2a1530",
      );
      // the dish
      g.save();
      g.translate(dx, dy);
      g.rotate(-0.55);
      g.fillStyle = "#1a0f22";
      g.beginPath();
      g.ellipse(0, 0, 110, 36, 0, Math.PI, TAU);
      g.quadraticCurveTo(0, 70, -110, 0);
      g.fill();
      g.strokeStyle = "rgba(255,180,160,0.6)";
      g.lineWidth = 2;
      g.beginPath();
      g.ellipse(0, 0, 110, 36, 0, Math.PI, TAU);
      g.stroke();
      K.path(
        [
          [-60, -6],
          [0, -80],
          [60, -6],
        ],
        "#1a0f22",
        4,
      );
      K.circle(0, -80, 6, "#1a0f22");
      g.restore();
      K.path(
        [
          [dx, dy + 10],
          [dx - 30, h * 0.84],
          [dx + 30, h * 0.84],
          [dx, dy + 10],
        ],
        null,
        0,
        true,
        "#1a0f22",
      );
      K.text("Listening Post", 24, 32, `italic 600 18px ${SERIF}`, "#ffd9c8");
    },
  },
  {
    id: "sci-3d-print",
    cat: "Technology",
    /** A fabrication agent: a vase prints layer by layer, the rest of it sliced in wireframe above. */
    draw(g, K) {
      const { w, h } = K;
      K.fill(
        K.rad(w * 0.5, h * 0.6, 0, w * 0.6, [
          [0, "#2a2a30"],
          [1, "#0c0c10"],
        ]),
      );
      // the frame
      g.fillStyle = "#3a3a44";
      g.fillRect(w * 0.18, 0, 14, h);
      g.fillRect(w * 0.82 - 14, 0, 14, h);
      g.fillStyle = "#4a4a56";
      g.fillRect(w * 0.18, h * 0.06, w * 0.64, 12);
      // the bed
      const cx = w * 0.5;
      const bed = h * 0.86;
      K.box(
        w * 0.22,
        bed,
        w * 0.56,
        14,
        3,
        K.lin(0, bed, 0, bed + 14, [
          [0, "#6a6a78"],
          [1, "#2a2a32"],
        ]),
      );
      // the vase profile
      const prof = (t) => 50 + Math.sin(t * Math.PI * 1.2 + 0.4) * 34 + t * 10;
      const top = h * 0.12;
      const vh = bed - top;
      const done = 0.55;
      const N = 60;
      for (let i = 0; i < N; i++) {
        const t = i / N;
        const y = bed - t * vh;
        const r = prof(t);
        if (t < done) {
          const hot = Math.max(0, (t - done + 0.12) / 0.12);
          const c =
            hot > 0
              ? `rgb(${255},${Math.round(120 + 100 * (1 - hot))},${Math.round(60 * (1 - hot))})`
              : `hsl(${190 + t * 40},70%,${40 + (i % 2) * 6}%)`;
          g.fillStyle = c;
          K.rr(cx - r, y - vh / N, r * 2, vh / N - 0.5, 2);
          g.fill();
          if (hot > 0.5) glow(g, "#ff9a3a", 14, () => g.fill());
        } else {
          g.strokeStyle = "rgba(90,220,255,0.35)";
          g.lineWidth = 1;
          g.beginPath();
          g.ellipse(cx, y, r, 4, 0, 0, TAU);
          g.stroke();
        }
      }
      // side shading on printed part
      g.fillStyle = K.lin(cx - 100, 0, cx + 100, 0, [
        [0, "rgba(0,0,0,0.45)"],
        [0.4, "rgba(255,255,255,0.12)"],
        [1, "rgba(0,0,0,0.5)"],
      ]);
      g.beginPath();
      for (let i = 0; i <= 30; i++) {
        const t = (i / 30) * done;
        g.lineTo(cx - prof(t), bed - t * vh);
      }
      for (let i = 30; i >= 0; i--) {
        const t = (i / 30) * done;
        g.lineTo(cx + prof(t), bed - t * vh);
      }
      g.fill();
      // the head
      const hy = bed - done * vh - 6;
      const hx = cx + prof(done) - 10;
      g.fillStyle = "#4a4a56";
      g.fillRect(w * 0.18, hy - 70, w * 0.64, 10);
      K.box(
        hx - 26,
        hy - 64,
        52,
        46,
        6,
        K.lin(hx - 26, 0, hx + 26, 0, [
          [0, "#e8e8f0"],
          [1, "#9a9aaa"],
        ]),
      );
      K.path(
        [
          [hx - 8, hy - 18],
          [hx + 8, hy - 18],
          [hx, hy],
        ],
        null,
        0,
        true,
        "#c8a040",
      );
      glow(g, "#ffb84a", 18, () => K.circle(hx, hy + 2, 4, "#fff2c0"));
      // a readout
      K.box(
        w - 150,
        h * 0.5,
        130,
        54,
        8,
        "rgba(20,20,26,0.85)",
        "rgba(90,220,255,0.4)",
      );
      K.text(
        "LAYER 212 / 386",
        w - 140,
        h * 0.5 + 20,
        `600 11px ${MONO}`,
        "#5adcff",
      );
      K.box(w - 140, h * 0.5 + 30, 110, 6, 3, "#2a2a34");
      K.box(w - 140, h * 0.5 + 30, 60, 6, 3, "#ff9a3a");
      K.text("Strata", 24, 32, `800 16px ${FLEX}`, "#ff9a3a");
    },
  },

  // ── Engineering ──
  {
    id: "sci-bridge-stress",
    cat: "Engineering",
    /** A structural agent: a truss bridge under a truck, each member coloured by its stress. */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.lin(0, 0, 0, h, [
          [0, "#cfe8f5"],
          [0.7, "#f4f1e8"],
          [0.7, "#5a9ab8"],
          [1, "#2a5a78"],
        ]),
      );
      // water glints
      for (let i = 0; i < 60; i++) {
        g.fillStyle = `rgba(255,255,255,${0.2 + R() * 0.4})`;
        g.fillRect(R() * w, h * 0.72 + R() * h * 0.28, 8 + R() * 20, 1.5);
      }
      // banks
      K.path(
        [
          [0, h * 0.5],
          [70, h * 0.5],
          [110, h],
          [0, h],
        ],
        null,
        0,
        true,
        "#8a7a5a",
      );
      K.path(
        [
          [w, h * 0.5],
          [w - 70, h * 0.5],
          [w - 110, h],
          [w, h],
        ],
        null,
        0,
        true,
        "#8a7a5a",
      );
      const x0 = 60;
      const x1 = w - 60;
      const deck = h * 0.5;
      const top = h * 0.24;
      const n = 8;
      const dx = (x1 - x0) / n;
      // stress colour: -1 compression (red) .. 1 tension (blue)
      const sc = (v) => {
        const t = (v + 1) / 2;
        const hue = 0 + t * 220;
        return `hsl(${hue},85%,${50 + Math.abs(v) * -6}%)`;
      };
      const load = 0.62;
      const mem = (ax, ay, bx, by, v) => {
        g.lineCap = "round";
        g.strokeStyle = "rgba(0,0,0,0.25)";
        g.lineWidth = 12;
        g.beginPath();
        g.moveTo(ax, ay + 3);
        g.lineTo(bx, by + 3);
        g.stroke();
        g.strokeStyle = sc(v);
        g.lineWidth = 9;
        g.beginPath();
        g.moveTo(ax, ay);
        g.lineTo(bx, by);
        g.stroke();
      };
      const f = (x) => Math.exp(-(((x - load) / 0.28) ** 2));
      for (let i = 0; i < n; i++) {
        const xa = x0 + i * dx;
        const xb = xa + dx;
        const t = (i + 0.5) / n;
        const yt = (x) => top + ((x - x0) / (x1 - x0) - 0.5) ** 2 * (h * 0.4);
        mem(xa, deck, xb, deck, 0.2 + f(t) * 0.8);
        if (i > 0 && i < n - 1) mem(xa, yt(xa), xb, yt(xb), -0.3 - f(t) * 0.7);
        else
          mem(
            i === 0 ? xa : xb,
            deck,
            i === 0 ? xb : xa,
            yt(i === 0 ? xb : xa),
            -0.5 - f(t) * 0.5,
          );
        if (i > 0 && i < n - 1)
          mem(xa, deck, xb, yt(xb), (i < n / 2 ? 1 : -1) * f(t));
        if (i > 0) mem(xa, deck, xa, yt(xa), 0.1);
      }
      // joints
      for (let i = 0; i <= n; i++)
        K.circle(x0 + i * dx, deck, 5, "#fff", "#333", 2);
      // piers
      K.box(x0 - 14, deck, 28, h * 0.5, 2, "#6a6a6a");
      K.box(x1 - 14, deck, 28, h * 0.5, 2, "#6a6a6a");
      // the truck
      const tx = x0 + (x1 - x0) * load;
      K.box(tx - 60, deck - 40, 80, 36, 4, "#ffd23a", "#222", 2);
      K.box(tx + 20, deck - 30, 30, 26, 5, "#ff6a2a", "#222", 2);
      for (const ox of [-44, -10, 36]) K.circle(tx + ox, deck - 4, 7, "#222");
      // load arrow
      K.path(
        [
          [tx - 10, deck - 110],
          [tx - 10, deck - 52],
        ],
        "#111",
        4,
      );
      K.path(
        [
          [tx - 22, deck - 62],
          [tx - 10, deck - 44],
          [tx + 2, deck - 62],
        ],
        null,
        0,
        true,
        "#111",
      );
      K.text("38 t", tx - 4, deck - 116, `800 20px ${FLEX}`, "#111");
      // legend
      const lx = w - 190;
      const ly = h * 0.08;
      g.fillStyle = K.lin(lx, 0, lx + 150, 0, [
        [0, sc(-1)],
        [0.5, sc(0)],
        [1, sc(1)],
      ]);
      K.rr(lx, ly, 150, 10, 5);
      g.fill();
      K.text("compression", lx, ly + 24, `600 10px ${INTER}`, "#a02a2a");
      K.text(
        "tension",
        lx + 150,
        ly + 24,
        `600 10px ${INTER}`,
        "#2a4aa0",
        "right",
      );
      // agent note
      K.box(x0 + 70, deck + 20, 186, 38, 8, "rgba(255,255,255,0.92)");
      K.circle(x0 + 88, deck + 39, 7, "#e0302a");
      K.text(
        "top chord at 91%",
        x0 + 102,
        deck + 44,
        `700 13px ${INTER}`,
        "#222",
      );
      K.text("Truss & Co", 24, 32, `700 14px ${FLEX}`, "#1a3a5a");
    },
  },
  {
    id: "sci-blueprint-engine",
    cat: "Engineering",
    /** A propulsion-design agent: a rocket nozzle blueprint, marked up in red pen. */
    draw(g, K) {
      const { w, h } = K;
      K.fill(
        K.rad(w / 2, h / 2, 0, w * 0.7, [
          [0, "#1d5aa8"],
          [1, "#0a2a60"],
        ]),
      );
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
      grain(g, K, 600, "rgba(255,255,255,0.08)");
      const cx = w * 0.42;
      const cy = h * 0.52;
      // the engine: chamber + bell, symmetrical about cy (side view, horizontal)
      const prof = [];
      for (let i = 0; i <= 50; i++) {
        const t = i / 50;
        const x = cx - 190 + t * 400;
        let r;
        if (t < 0.3) r = 60;
        else if (t < 0.42) r = 60 - ((t - 0.3) / 0.12) * 34;
        else r = 26 + ((t - 0.42) / 0.58) ** 0.7 * 110;
        prof.push([x, r]);
      }
      const ink = "rgba(235,245,255,0.95)";
      g.fillStyle = "rgba(255,255,255,0.06)";
      g.beginPath();
      for (const [x, r] of prof) g.lineTo(x, cy - r);
      for (let i = prof.length - 1; i >= 0; i--)
        g.lineTo(prof[i][0], cy + prof[i][1]);
      g.closePath();
      g.fill();
      K.path(
        prof.map(([x, r]) => [x, cy - r]),
        ink,
        2.5,
      );
      K.path(
        prof.map(([x, r]) => [x, cy + r]),
        ink,
        2.5,
      );
      K.path(
        prof.map(([x, r]) => [x, cy - r + 8]),
        "rgba(235,245,255,0.5)",
        1,
      );
      K.path(
        prof.map(([x, r]) => [x, cy + r - 8]),
        "rgba(235,245,255,0.5)",
        1,
      );
      K.path(
        [
          [cx - 190, cy - 60],
          [cx - 190, cy + 60],
        ],
        ink,
        2.5,
      );
      // cooling channels hatching
      g.strokeStyle = "rgba(235,245,255,0.35)";
      for (let i = 0; i < 50; i += 2) {
        const [x, r] = prof[i];
        g.beginPath();
        g.moveTo(x, cy - r);
        g.lineTo(x + 6, cy - r + 8);
        g.stroke();
      }
      // centre line
      g.setLineDash([14, 4, 3, 4]);
      K.path(
        [
          [cx - 220, cy],
          [cx + 240, cy],
        ],
        "rgba(235,245,255,0.6)",
        1,
      );
      g.setLineDash([]);
      // dimensions
      const dim = (x, y0, y1, label) => {
        K.path(
          [
            [x, y0],
            [x, y1],
          ],
          ink,
          1,
        );
        K.path(
          [
            [x - 4, y0 + 8],
            [x, y0],
            [x + 4, y0 + 8],
          ],
          ink,
          1,
        );
        K.path(
          [
            [x - 4, y1 - 8],
            [x, y1],
            [x + 4, y1 - 8],
          ],
          ink,
          1,
        );
        g.save();
        g.translate(x - 6, (y0 + y1) / 2);
        g.rotate(-Math.PI / 2);
        K.text(label, 0, 0, `11px ${MONO}`, ink, "center");
        g.restore();
      };
      dim(cx + 230, cy - 136, cy + 136, "Ø 272");
      dim(cx - 210, cy - 60, cy + 60, "Ø 120");
      // red pen
      g.strokeStyle = "#ff3a3a";
      g.lineWidth = 3.5;
      g.lineCap = "round";
      g.beginPath();
      for (let i = 0; i <= 40; i++) {
        const a = (i / 40) * TAU * 1.08;
        const rr = 40 + Math.sin(a * 3) * 3;
        g.lineTo(
          cx - 190 + 0.36 * 400 + Math.cos(a) * rr * 1.2,
          cy - 30 + Math.sin(a) * rr,
        );
      }
      g.stroke();
      K.path(
        [
          [cx - 20, cy - 70],
          [cx + 30, h * 0.12],
        ],
        "#ff3a3a",
        3,
      );
      K.text(
        "throat too tight —",
        cx + 36,
        h * 0.12,
        `700 26px ${CAVEAT}`,
        "#ff5a4a",
      );
      K.text(
        "try Ø 58, +4% thrust",
        cx + 36,
        h * 0.12 + 26,
        `700 22px ${CAVEAT}`,
        "#ff8a7a",
      );
      // title block
      K.box(w - 170, h - 64, 150, 48, 0, null, ink, 1.5);
      K.path(
        [
          [w - 170, h - 44],
          [w - 20, h - 44],
        ],
        ink,
        1,
      );
      K.text("NOZZLE · REV C", w - 160, h - 50, `600 10px ${MONO}`, ink);
      K.text("DRAFTSMAN", w - 160, h - 24, `18px ${BEBAS}`, "#fff");
    },
  },
  {
    id: "sci-wind-tunnel",
    cat: "Engineering",
    /** An aerodynamics agent: smoke streamlines bend over a car in a dark wind tunnel. */
    draw(g, K) {
      const { w, h } = K;
      K.fill(
        K.lin(0, 0, 0, h, [
          [0, "#05070c"],
          [1, "#11141c"],
        ]),
      );
      const cx = w * 0.5;
      const ground = h * 0.74;
      // car profile (as a height function)
      const cl = cx - 170;
      const cr = cx + 170;
      const roof = (x) => {
        const t = (x - cl) / (cr - cl);
        if (t < 0 || t > 1) return 0;
        const body = Math.sin(t * Math.PI) ** 0.5 * 46;
        const cab = Math.exp(-(((t - 0.48) / 0.2) ** 2)) * 52;
        return body + cab;
      };
      // streamlines
      g.globalCompositeOperation = "lighter";
      for (let k = 0; k < 22; k++) {
        const y0 = ground - 8 - k * 13;
        const pts = [];
        for (let x = -10; x <= w + 10; x += 6) {
          const r = roof(x) + roof(x - 16) * 0.5;
          const lift =
            Math.max(0, r - (ground - y0) + 14) * Math.exp(-k * 0.05);
          const near = Math.exp(-k * 0.16) * r * 0.6;
          const wake =
            x > cr
              ? Math.sin((x - cr) * 0.06 + k) *
                Math.exp(-(x - cr) * 0.006) *
                (k < 6 ? 8 : 0)
              : 0;
          pts.push([x, y0 - Math.max(lift, near) + wake]);
        }
        const hue = 190 - Math.max(0, 8 - k) * 22;
        const c = `hsla(${hue},100%,60%,0.75)`;
        glow(g, c, 6, () => K.path(pts, c, 1.6));
      }
      g.globalCompositeOperation = "source-over";
      // the car
      g.beginPath();
      g.moveTo(cl, ground - 10);
      for (let x = cl; x <= cr; x += 4) g.lineTo(x, ground - 10 - roof(x));
      g.lineTo(cr, ground - 10);
      g.closePath();
      g.fillStyle = K.lin(0, ground - 110, 0, ground, [
        [0, "#3a3f4c"],
        [1, "#0c0e14"],
      ]);
      g.fill();
      g.strokeStyle = "rgba(200,230,255,0.6)";
      g.lineWidth = 1.5;
      g.stroke();
      // window
      g.beginPath();
      for (let x = cx - 70; x <= cx + 60; x += 4)
        g.lineTo(x, ground - 10 - roof(x) + 10);
      g.lineTo(cx + 40, ground - 66);
      g.lineTo(cx - 60, ground - 66);
      g.closePath();
      g.fillStyle = "rgba(120,180,255,0.25)";
      g.fill();
      for (const wx of [cl + 70, cr - 70]) {
        K.circle(wx, ground - 10, 24, "#05070c");
        K.circle(wx, ground - 10, 16, "#2a2e38", "#8a90a0", 2);
      }
      // floor
      g.fillStyle = "#0a0c12";
      g.fillRect(0, ground + 14, w, h);
      K.path(
        [
          [0, ground + 14],
          [w, ground + 14],
        ],
        "rgba(120,200,255,0.4)",
        1,
      );
      // annotations
      K.box(
        cr + 30,
        ground - 150,
        130,
        50,
        8,
        "rgba(10,14,22,0.85)",
        "rgba(80,220,255,0.6)",
      );
      K.text("Cd 0.27", cr + 44, ground - 120, `700 20px ${INTER}`, "#bff4ff");
      K.text(
        "−0.02 with spoiler",
        cr + 44,
        ground - 106,
        `10px ${INTER}`,
        "#7ad8ff",
      );
      K.text("SLIPSTREAM", 24, 34, `24px ${BEBAS}`, "#7ad8ff");
    },
  },
  {
    id: "sci-iso-build",
    cat: "Engineering",
    /** A construction-planning agent: an isometric tower going up, the next floor ghosted in. */
    draw(g, K) {
      const { w, h } = K;
      K.fill(
        K.lin(0, 0, 0, h, [
          [0, "#ffe7d6"],
          [1, "#ffc9b0"],
        ]),
      );
      const ox = w * 0.5;
      const oy = h * 0.78;
      const S = 26;
      const iso = (x, y, z) => [
        ox + (x - y) * S * 0.87,
        oy + (x + y) * S * 0.5 - z * S,
      ];
      const cube = (x, y, z, sx, sy, sz, top, left, right, ghost) => {
        const p = (a, b, c) => iso(x + a, y + b, z + c);
        const faces = [
          [[p(0, sy, 0), p(sx, sy, 0), p(sx, sy, sz), p(0, sy, sz)], left],
          [[p(sx, 0, 0), p(sx, sy, 0), p(sx, sy, sz), p(sx, 0, sz)], right],
          [[p(0, 0, sz), p(sx, 0, sz), p(sx, sy, sz), p(0, sy, sz)], top],
        ];
        for (const [pts, c] of faces) {
          if (ghost) {
            g.setLineDash([5, 4]);
            K.path(pts, c, 2, true, "rgba(40,160,255,0.12)");
            g.setLineDash([]);
          } else K.path(pts, "rgba(60,30,40,0.25)", 1, true, c);
        }
      };
      // the plot
      cube(-5, -5, -0.4, 10, 10, 0.4, "#b8e0a0", "#7ab060", "#8ac070");
      cube(-4, -4, 0, 8, 8, 0.05, "#c8c0b8", "#a8a098", "#b0a8a0");
      // floors
      const floors = 6;
      for (let f = 0; f < floors; f++) {
        cube(-3, -3, f * 1.2, 6, 6, 1.0, "#e8e2f0", "#9a8ab8", "#b8a8d8");
        // windows
        for (let i = 0; i < 5; i++) {
          const a = iso(-3 + 0.6 + i * 1.1, 3, f * 1.2 + 0.3);
          const b = iso(3, -3 + 0.6 + i * 1.1, f * 1.2 + 0.3);
          g.fillStyle = "#5a6aa8";
          g.beginPath();
          g.moveTo(a[0], a[1]);
          g.lineTo(a[0] + 0.7 * S * 0.87, a[1] + 0.7 * S * 0.5);
          g.lineTo(a[0] + 0.7 * S * 0.87, a[1] + 0.7 * S * 0.5 - 0.5 * S);
          g.lineTo(a[0], a[1] - 0.5 * S);
          g.fill();
          g.fillStyle = "#6a7ac8";
          g.beginPath();
          g.moveTo(b[0], b[1]);
          g.lineTo(b[0] - 0.7 * S * 0.87, b[1] + 0.7 * S * 0.5);
          g.lineTo(b[0] - 0.7 * S * 0.87, b[1] + 0.7 * S * 0.5 - 0.5 * S);
          g.lineTo(b[0], b[1] - 0.5 * S);
          g.fill();
        }
        cube(
          -3.1,
          -3.1,
          f * 1.2 + 1.0,
          6.2,
          6.2,
          0.2,
          "#d8d0e0",
          "#8a7aa0",
          "#a090c0",
        );
      }
      // ghost next floor
      cube(
        -3,
        -3,
        floors * 1.2,
        6,
        6,
        1.0,
        "#28a0ff",
        "#28a0ff",
        "#28a0ff",
        true,
      );
      // the crane
      const cb = iso(4, -4, 0);
      const ct = iso(4, -4, 11);
      g.strokeStyle = "#ffb000";
      g.lineWidth = 7;
      g.beginPath();
      g.moveTo(cb[0], cb[1]);
      g.lineTo(ct[0], ct[1]);
      g.stroke();
      g.lineWidth = 1.5;
      for (let i = 0; i < 22; i++) {
        const y = cb[1] - (i / 22) * (cb[1] - ct[1]);
        g.beginPath();
        g.moveTo(cb[0] - 4, y);
        g.lineTo(cb[0] + 4, y - 10);
        g.stroke();
      }
      const jib = iso(-6, -4, 11);
      K.path([ct, jib], "#ffb000", 6);
      K.path([ct, iso(7, -4, 11)], "#ffb000", 6);
      K.box(
        iso(7, -4, 11)[0] - 10,
        iso(7, -4, 11)[1] - 4,
        22,
        16,
        2,
        "#5a5a6a",
      );
      // the hanging beam
      const hk = iso(-2, -4, 11);
      const bm = iso(-2, -4, 8.6);
      K.path([hk, bm], "#333", 1.5);
      K.path([iso(-3, -4, 8.5), iso(1, -4, 8.5)], "#e05a2a", 8);
      // agent bubble
      K.box(w * 0.06, h * 0.3, 168, 58, 12, "#fff");
      K.path(
        [
          [w * 0.06 + 140, h * 0.3 + 58],
          [w * 0.06 + 160, h * 0.3 + 76],
          [w * 0.06 + 156, h * 0.3 + 58],
        ],
        null,
        0,
        true,
        "#fff",
      );
      K.text(
        "Floor 7 ready",
        w * 0.06 + 14,
        h * 0.3 + 24,
        `700 15px ${INTER}`,
        "#2a1a3a",
      );
      K.text(
        "steel arrives Thu 7:00",
        w * 0.06 + 14,
        h * 0.3 + 44,
        `12px ${INTER}`,
        "#7a6a8a",
      );
      K.text("Plumbline", 24, 32, `italic 700 18px ${SERIF}`, "#7a3a5a");
    },
  },
  {
    id: "sci-gear-train",
    cat: "Engineering",
    /** A mechanism tutor: brass gears in close-up, the ratio worked out in chalky arrows. */
    draw(g, K) {
      const { w, h } = K;
      K.fill(
        K.rad(w * 0.4, h * 0.4, 0, w * 0.8, [
          [0, "#3a2418"],
          [1, "#120a06"],
        ]),
      );
      // wood grain
      g.strokeStyle = "rgba(255,200,150,0.05)";
      g.lineWidth = 2;
      for (let i = 0; i < 40; i++) {
        g.beginPath();
        const y = i * 12;
        g.moveTo(0, y);
        g.bezierCurveTo(w * 0.3, y + 10, w * 0.6, y - 12, w, y + 6);
        g.stroke();
      }
      const gear = (x, y, r, n, rot, hub) => {
        g.save();
        g.shadowColor = "rgba(0,0,0,0.6)";
        g.shadowBlur = 20;
        g.shadowOffsetY = 10;
        gearPath(g, x, y, r, n, r * 0.14 + 4, rot);
        g.fillStyle = K.lin(x - r, y - r, x + r, y + r, [
          [0, "#ffe08a"],
          [0.45, "#c8902a"],
          [1, "#6a4210"],
        ]);
        g.fill();
        g.restore();
        gearPath(g, x, y, r, n, r * 0.14 + 4, rot);
        g.strokeStyle = "rgba(60,30,0,0.6)";
        g.lineWidth = 1.5;
        g.stroke();
        // recess and spokes
        K.circle(
          x,
          y,
          r * 0.72,
          K.lin(x - r, y - r, x + r, y + r, [
            [0, "#8a5a18"],
            [1, "#e0b050"],
          ]),
        );
        for (let i = 0; i < 5; i++) {
          const a = rot + (i / 5) * TAU;
          g.save();
          g.translate(x, y);
          g.rotate(a);
          g.fillStyle = K.lin(0, -r * 0.1, 0, r * 0.1, [
            [0, "#ffe08a"],
            [1, "#a8701a"],
          ]);
          g.fillRect(0, -r * 0.08, r * 0.7, r * 0.16);
          g.restore();
        }
        K.circle(
          x,
          y,
          hub,
          K.rad(x - 3, y - 3, 1, hub, [
            [0, "#fff4c8"],
            [1, "#8a5a18"],
          ]),
          "rgba(60,30,0,0.6)",
          1.5,
        );
        K.circle(x, y, hub * 0.35, "#1a0f08");
      };
      const ax = w * 0.34;
      const ay = h * 0.55;
      const ar = h * 0.36;
      const br = ar / 3;
      const bx = ax + ar + br - 6;
      const by = ay - 30;
      gear(ax, ay, ar, 36, 0.05, 20);
      gear(bx, by, br, 12, 0.2, 10);
      gear(bx + br + 50 - 4, by + 54, 56, 18, 0.1, 12);
      // chalk arrows
      const chalk = (fn, c) => {
        g.save();
        g.strokeStyle = c;
        g.lineCap = "round";
        for (let k = 0; k < 3; k++) {
          g.lineWidth = 3 - k;
          g.globalAlpha = 0.8 - k * 0.2;
          g.translate(k * 0.8, k * 0.6);
          fn();
        }
        g.restore();
      };
      chalk(() => {
        g.beginPath();
        g.arc(ax, ay, ar + 30, -2.6, -1.6);
        g.stroke();
        K.path(
          [
            [ax + 10, ay - ar - 42],
            [ax, ay - ar - 30],
            [ax + 12, ay - ar - 20],
          ],
          "#fff",
          3,
        );
      }, "#ffffff");
      chalk(() => {
        g.beginPath();
        g.arc(bx, by, br + 28, -1.2, 0.2);
        g.stroke();
      }, "#7affc8");
      K.text("3 : 1", bx + 10, h * 0.16, `700 46px ${CAVEAT}`, "#fff");
      K.text(
        "small one spins 3× faster",
        bx - 30,
        h * 0.16 + 28,
        `600 20px ${CAVEAT}`,
        "#7affc8",
      );
      K.text("COG", 24, 34, `26px ${BEBAS}`, "#ffd27a");
    },
  },

  // ── Mathematics ──
  {
    id: "sci-dragon-curve",
    cat: "Mathematics",
    /** A fractal explorer: a neon dragon curve unfolding, with a zoom frame on its edge. */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.rad(w * 0.5, h * 0.5, 0, w * 0.7, [
          [0, "#1a0630"],
          [1, "#05010a"],
        ]),
      );
      // build the dragon turns
      let turns = [1];
      for (let i = 0; i < 9; i++) {
        const rev = turns
          .slice()
          .reverse()
          .map((t) => -t);
        turns = [...turns, 1, ...rev];
      }
      const pts = [[0, 0]];
      let dir = 0;
      let x = 0;
      let y = 0;
      const steps = [
        [1, 0],
        [0, 1],
        [-1, 0],
        [0, -1],
      ];
      for (let i = 0; i <= turns.length; i++) {
        x += steps[dir][0];
        y += steps[dir][1];
        pts.push([x, y]);
        if (i < turns.length) dir = (dir + turns[i] + 4) % 4;
      }
      let mnx = 1e9;
      let mxx = -1e9;
      let mny = 1e9;
      let mxy = -1e9;
      for (const [a, b] of pts) {
        mnx = Math.min(mnx, a);
        mxx = Math.max(mxx, a);
        mny = Math.min(mny, b);
        mxy = Math.max(mxy, b);
      }
      const s = Math.min((w * 0.86) / (mxx - mnx), (h * 0.86) / (mxy - mny));
      const offx = (w - (mxx - mnx) * s) / 2 - mnx * s;
      const offy = (h - (mxy - mny) * s) / 2 - mny * s;
      g.lineCap = "round";
      g.lineJoin = "round";
      g.globalCompositeOperation = "lighter";
      const seg = 16;
      for (let i = 0; i < pts.length - 1; i += seg) {
        const t = i / pts.length;
        g.strokeStyle = `hsl(${290 - t * 140},100%,60%)`;
        g.lineWidth = 4;
        g.shadowColor = g.strokeStyle;
        g.shadowBlur = 10;
        g.beginPath();
        g.moveTo(pts[i][0] * s + offx, pts[i][1] * s + offy);
        for (let j = i + 1; j <= Math.min(i + seg, pts.length - 1); j++)
          g.lineTo(pts[j][0] * s + offx, pts[j][1] * s + offy);
        g.stroke();
      }
      g.shadowBlur = 0;
      g.globalCompositeOperation = "source-over";
      for (let i = 0; i < 40; i++)
        K.circle(R() * w, R() * h, R() * 1.2, `rgba(255,220,255,${R() * 0.5})`);
      // zoom frame
      const zx = w * 0.6;
      const zy = h * 0.34;
      g.strokeStyle = "#fff";
      g.lineWidth = 2;
      g.strokeRect(zx, zy, 70, 50);
      for (const [a, b] of [
        [zx, zy],
        [zx + 70, zy],
        [zx, zy + 50],
        [zx + 70, zy + 50],
      ])
        K.circle(a, b, 3, "#fff");
      K.text("zoom ×4096", zx + 76, zy + 14, `600 12px ${MONO}`, "#fff");
      K.text(
        "it never stops folding",
        zx + 76,
        zy + 32,
        `italic 14px ${SERIF}`,
        "#ffb0f0",
      );
      K.text("Infinite Fold", 24, 34, `italic 600 20px ${CORM}`, "#ffd0ff");
    },
  },
  {
    id: "sci-chalk-proof",
    cat: "Mathematics",
    /** A geometry tutor: an inscribed-angle proof built in chalk on a blackboard, step by step. */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.lin(0, 0, w, h, [
          [0, "#26443a"],
          [1, "#16302a"],
        ]),
      );
      // chalk dust smudges
      for (let i = 0; i < 14; i++) {
        g.fillStyle = K.rad(0, 0, 0, 1, [
          [0, "rgba(255,255,255,0.05)"],
          [1, "rgba(255,255,255,0)"],
        ]);
        const x = R() * w;
        const y = R() * h;
        const r = 40 + R() * 80;
        g.fillStyle = K.rad(x, y, 0, r, [
          [0, "rgba(255,255,255,0.06)"],
          [1, "rgba(255,255,255,0)"],
        ]);
        g.fillRect(x - r, y - r, r * 2, r * 2);
      }
      grain(g, K, 900, "rgba(255,255,255,0.05)");
      const chalkLine = (pts, c, lw = 3) => {
        for (let k = 0; k < 3; k++) {
          g.save();
          g.globalAlpha = 0.55;
          g.translate((R() - 0.5) * 1.6, (R() - 0.5) * 1.6);
          K.path(pts, c, lw - k * 0.6);
          g.restore();
        }
      };
      const cx = w * 0.34;
      const cy = h * 0.54;
      const r = h * 0.36;
      const circ = [];
      for (let i = 0; i <= 80; i++)
        circ.push([
          cx + Math.cos((i / 80) * TAU) * r,
          cy + Math.sin((i / 80) * TAU) * r,
        ]);
      chalkLine(circ, "#f4f4ee", 3.5);
      const pt = (a) => [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
      const A = pt(-Math.PI * 0.55);
      const B = pt(Math.PI * 0.85);
      const C = pt(Math.PI * 0.18);
      const O = [cx, cy];
      chalkLine([B, A, C], "#f4f4ee", 3);
      chalkLine([B, O, C], "#ffd84a", 3);
      chalkLine([A, O], "rgba(255,255,255,0.5)", 2);
      // angle arcs
      const arcAt = (P, Q1, Q2, rr, c) => {
        const a1 = Math.atan2(Q1[1] - P[1], Q1[0] - P[0]);
        const a2 = Math.atan2(Q2[1] - P[1], Q2[0] - P[0]);
        g.save();
        g.strokeStyle = c;
        g.lineWidth = 3;
        g.beginPath();
        g.arc(P[0], P[1], rr, Math.min(a1, a2), Math.max(a1, a2));
        g.stroke();
        g.restore();
      };
      arcAt(A, B, C, 30, "#7ad8ff");
      arcAt(O, B, C, 30, "#ffd84a");
      for (const [P, l, dx, dy] of [
        [A, "A", -6, -14],
        [B, "B", -22, 8],
        [C, "C", 12, 10],
        [O, "O", 8, 20],
      ]) {
        K.circle(P[0], P[1], 4, "#fff");
        K.text(l, P[0] + dx, P[1] + dy, `700 24px ${CAVEAT}`, "#f4f4ee");
      }
      K.text("θ", A[0] + 4, A[1] + 50, `700 28px ${CAVEAT}`, "#7ad8ff");
      K.text("2θ", O[0] - 4, O[1] + 46, `700 28px ${CAVEAT}`, "#ffd84a");
      // compass
      g.save();
      g.translate(cx + r * 0.6, cy - r * 0.9);
      g.rotate(0.5);
      g.shadowColor = "rgba(0,0,0,0.5)";
      g.shadowBlur = 10;
      g.shadowOffsetY = 6;
      K.path(
        [
          [0, 0],
          [-18, 90],
        ],
        "#c8c8d0",
        6,
      );
      K.path(
        [
          [0, 0],
          [22, 88],
        ],
        "#c8c8d0",
        6,
      );
      K.circle(0, -2, 9, "#8a8a98");
      K.path(
        [
          [22, 88],
          [24, 100],
        ],
        "#ffe",
        3,
      );
      g.restore();
      // the steps
      const tx = w * 0.66;
      K.text("Why is it double?", tx, h * 0.22, `700 30px ${CAVEAT}`, "#fff");
      K.text(
        "1. OA = OB = OC  (radii)",
        tx,
        h * 0.34,
        `600 22px ${CAVEAT}`,
        "rgba(255,255,255,0.8)",
      );
      K.text(
        "2. two isosceles △s",
        tx,
        h * 0.44,
        `600 22px ${CAVEAT}`,
        "rgba(255,255,255,0.8)",
      );
      K.text(
        "3. ∠BOC = 2∠BAC ✓",
        tx,
        h * 0.56,
        `700 24px ${CAVEAT}`,
        "#ffd84a",
      );
      K.box(tx - 4, h * 0.62, 150, 3, 1, "rgba(255,216,74,0.6)");
      K.text(
        "Euclid's Apprentice",
        24,
        h - 18,
        `600 12px ${INTER}`,
        "rgba(255,255,255,0.5)",
      );
    },
  },
  {
    id: "sci-golden-spiral",
    cat: "Mathematics",
    /** A number-pattern agent: Fibonacci squares as a bold poster, the spiral traced in pencil. */
    draw(g, K) {
      const { w, h } = K;
      K.fill("#f3ead8");
      grain(g, K, 1500, "rgba(80,60,30,0.08)");
      const fib = [1, 1, 2, 3, 5, 8, 13, 21];
      let unit = 1;
      // squares laid out by the classic spiral
      const cols = [
        "#e8452c",
        "#1f4fa8",
        "#f5b82e",
        "#2a2a2a",
        "#e8452c",
        "#f5b82e",
        "#1f4fa8",
        "#e8452c",
      ];
      let x = 0;
      let y = 0;
      const sq = [];
      // positions computed with bounding box growth
      let bx0 = 0;
      let by0 = 0;
      let bx1 = 1;
      let by1 = 1;
      sq.push([0, 0, 1]);
      for (let i = 1; i < fib.length; i++) {
        const s = fib[i];
        const d = i % 4;
        if (d === 1) {
          x = bx1;
          y = by0;
        } else if (d === 2) {
          x = bx1 - s;
          y = by1;
        } else if (d === 3) {
          x = bx0 - s;
          y = by1 - s;
        } else {
          x = bx0;
          y = by0 - s;
        }
        sq.push([x, y, s]);
        bx0 = Math.min(bx0, x);
        by0 = Math.min(by0, y);
        bx1 = Math.max(bx1, x + s);
        by1 = Math.max(by1, y + s);
      }
      unit = Math.min((h * 0.9) / (by1 - by0), (w * 0.62) / (bx1 - bx0));
      const ox = w - 20 - bx1 * unit;
      const oy = h * 0.5 - ((by0 + by1) / 2) * unit;
      sq.forEach(([sx, sy, s], i) => {
        g.fillStyle = cols[i];
        g.fillRect(ox + sx * unit, oy + sy * unit, s * unit, s * unit);
        g.strokeStyle = "#1a1a1a";
        g.lineWidth = 4;
        g.strokeRect(ox + sx * unit, oy + sy * unit, s * unit, s * unit);
      });
      // spiral: quarter arcs
      g.strokeStyle = "#1a1a1a";
      g.lineWidth = 5;
      g.lineCap = "round";
      const corner = [
        [1, 1, Math.PI, Math.PI * 1.5],
        [0, 1, Math.PI * 1.5, TAU],
        [0, 0, 0, Math.PI * 0.5],
        [1, 0, Math.PI * 0.5, Math.PI],
      ];
      sq.forEach(([sx, sy, s], i) => {
        if (i === 0) return;
        const [cxk, cyk, a0, a1] = corner[i % 4];
        g.beginPath();
        g.arc(
          ox + (sx + cxk * s) * unit,
          oy + (sy + cyk * s) * unit,
          s * unit,
          a0,
          a1,
        );
        g.stroke();
      });
      // pencil
      g.save();
      const last = sq[sq.length - 1];
      const px = ox + (last[0] + 0.1) * unit;
      const py = oy + (last[1] + last[2]) * unit - 6;
      g.translate(px, py);
      g.rotate(-0.9);
      g.shadowColor = "rgba(0,0,0,0.3)";
      g.shadowBlur = 8;
      g.shadowOffsetY = 6;
      K.box(10, -8, 130, 16, 2, "#ffc83a");
      g.shadowColor = "transparent";
      K.path(
        [
          [10, -8],
          [-12, 0],
          [10, 8],
        ],
        null,
        0,
        true,
        "#f0d0a0",
      );
      K.path(
        [
          [-4, -3],
          [-12, 0],
          [-4, 3],
        ],
        null,
        0,
        true,
        "#333",
      );
      K.box(130, -8, 18, 16, 2, "#e88aa0");
      g.restore();
      // numbers
      sq.forEach(([sx, sy, s], i) => {
        if (s < 3) return;
        K.text(
          String(s),
          ox + sx * unit + 8,
          oy + sy * unit + 8 + Math.min(30, s * 2.6),
          `${Math.min(30, s * 2.6)}px ${BEBAS}`,
          i === 2 || i === 5 ? "#1a1a1a" : "#fff",
        );
      });
      K.text(
        "1, 1, 2, 3, 5, 8, 13…",
        24,
        h * 0.5,
        `italic 600 22px ${SERIF}`,
        "#1a1a1a",
      );
      K.text(
        "each one, the two before",
        24,
        h * 0.5 + 24,
        `14px ${SERIF}`,
        "#6a5a40",
      );
      K.text("φ = 1.618", 24, h * 0.5 + 60, `700 30px ${CAVEAT}`, "#e8452c");
      K.text("Phi", 24, 34, `800 20px ${FLEX}`, "#1a1a1a");
    },
  },
  {
    id: "sci-surface-plot",
    cat: "Mathematics",
    /** A calculus tutor: a ripple surface in 3D, a tangent plane and gradient arrow at one point. */
    draw(g, K) {
      const { w, h } = K;
      K.fill(
        K.lin(0, 0, 0, h, [
          [0, "#06142a"],
          [1, "#0e2a4a"],
        ]),
      );
      const f = (x, y) => {
        const r = Math.hypot(x, y) + 0.001;
        return (Math.sin(r * 2.2) / r) * 1.6;
      };
      const N = 34;
      const span = 6;
      const proj = (x, y, z) => {
        const ca = Math.cos(0.7);
        const sa = Math.sin(0.7);
        const rx = x * ca - y * sa;
        const ry = x * sa + y * ca;
        return [w * 0.5 + rx * 42, h * 0.6 + ry * 18 - z * 46];
      };
      // draw quads back to front
      const cells = [];
      for (let i = 0; i < N; i++)
        for (let j = 0; j < N; j++) {
          const x = -span + (i / N) * 2 * span;
          const y = -span + (j / N) * 2 * span;
          const d = (2 * span) / N;
          const ca = Math.cos(0.7);
          const sa = Math.sin(0.7);
          cells.push([x * sa + y * ca, x, y, d]);
        }
      cells.sort((a, b) => a[0] - b[0]);
      for (const [, x, y, d] of cells) {
        const z = f(x + d / 2, y + d / 2);
        const pts = [
          proj(x, y, f(x, y)),
          proj(x + d, y, f(x + d, y)),
          proj(x + d, y + d, f(x + d, y + d)),
          proj(x, y + d, f(x, y + d)),
        ];
        const t = Math.max(0, Math.min(1, (z + 0.6) / 2.6));
        K.path(
          pts,
          `hsla(${200 - t * 170},90%,${30 + t * 35}%,0.9)`,
          0.8,
          true,
          `hsla(${220 - t * 190},85%,${18 + t * 42}%,0.95)`,
        );
      }
      // tangent plane at a point
      const px = 1.6;
      const py = -0.4;
      const pz = f(px, py);
      const e = 0.01;
      const fx = (f(px + e, py) - f(px - e, py)) / (2 * e);
      const fy = (f(px, py + e) - f(px, py - e)) / (2 * e);
      const pl = (dx, dy) => proj(px + dx, py + dy, pz + fx * dx + fy * dy);
      const q = 1.3;
      K.path(
        [pl(-q, -q), pl(q, -q), pl(q, q), pl(-q, q)],
        "#fff",
        2,
        true,
        "rgba(255,255,255,0.25)",
      );
      const P = proj(px, py, pz);
      const G = pl(fx * 0.9, fy * 0.9);
      glow(g, "#ffde3a", 12, () => {
        K.path([P, G], "#ffde3a", 4);
        K.circle(G[0], G[1], 6, "#ffde3a");
      });
      K.circle(P[0], P[1], 6, "#fff", "#06142a", 2);
      K.text(
        "∇f points uphill",
        G[0] + 12,
        G[1] - 6,
        `700 15px ${INTER}`,
        "#ffde3a",
      );
      K.text(
        "z = sin(2.2r) / r",
        24,
        h - 22,
        `italic 18px ${SERIF}`,
        "#bfe0ff",
      );
      K.text("GRADIENT", 24, 34, `24px ${BEBAS}`, "#ffde3a");
    },
  },
  {
    id: "sci-galton-board",
    cat: "Mathematics",
    /** A probability coach: a wooden Galton board, beads piling into a bell curve it overlays. */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.lin(0, 0, 0, h, [
          [0, "#1c6b6a"],
          [1, "#0e3a40"],
        ]),
      );
      const bx = w * 0.18;
      const bw = w * 0.64;
      // board
      K.box(
        bx,
        -10,
        bw,
        h + 20,
        0,
        K.lin(bx, 0, bx + bw, 0, [
          [0, "#c88a4a"],
          [0.5, "#e8b070"],
          [1, "#b8783a"],
        ]),
      );
      g.strokeStyle = "rgba(120,60,20,0.15)";
      for (let i = 0; i < 30; i++) {
        g.lineWidth = 1 + R() * 2;
        g.beginPath();
        const x = bx + R() * bw;
        g.moveTo(x, 0);
        g.bezierCurveTo(x + 10, h * 0.3, x - 10, h * 0.6, x + 4, h);
        g.stroke();
      }
      // funnel
      const cx = w * 0.5;
      K.path(
        [
          [bx + 20, 10],
          [cx - 10, h * 0.12],
          [cx - 10, h * 0.15],
        ],
        "#5a3010",
        5,
      );
      K.path(
        [
          [bx + bw - 20, 10],
          [cx + 10, h * 0.12],
          [cx + 10, h * 0.15],
        ],
        "#5a3010",
        5,
      );
      // pegs
      const rows = 9;
      const gap = 30;
      const top = h * 0.2;
      for (let r = 0; r < rows; r++)
        for (let k = 0; k <= r; k++) {
          const x = cx + (k - r / 2) * gap;
          const y = top + r * 16;
          K.circle(x + 1, y + 2, 4, "rgba(60,30,0,0.4)");
          K.circle(
            x,
            y,
            4,
            K.rad(x - 1, y - 1, 0, 4, [
              [0, "#fff"],
              [1, "#9aa0a8"],
            ]),
          );
        }
      // bins
      const bins = 11;
      const binW = bw / bins;
      const binTop = top + rows * 16 + 10;
      const floor = h - 10;
      const ball = 5.2;
      for (let i = 0; i <= bins; i++)
        K.path(
          [
            [bx + i * binW, binTop + 10],
            [bx + i * binW, floor],
          ],
          "#5a3010",
          3,
        );
      for (let i = 0; i < bins; i++) {
        const z = (i - (bins - 1) / 2) / 2.2;
        const count = Math.round(
          Math.exp((-z * z) / 2) * ((floor - binTop - 20) / (ball * 2)) * 1,
        );
        for (let k = 0; k < count; k++)
          for (let c = 0; c < 3; c++) {
            const x = bx + i * binW + 6 + (c * (binW - 12)) / 2;
            const y = floor - ball - k * ball * 1.9 - (c % 2) * ball * 0.9;
            K.circle(
              x,
              y,
              ball,
              K.rad(x - 2, y - 2, 0, ball, [
                [0, "#ffd0e0"],
                [1, "#d63a6a"],
              ]),
            );
          }
      }
      // falling beads
      let x = cx;
      for (let r = 0; r < 7; r++) {
        x += (R() < 0.5 ? -1 : 1) * gap * 0.5;
        if (r % 2 === 1) K.circle(x, top + r * 16 + 8, ball, "#ff5a8a");
      }
      for (let i = 0; i < 5; i++)
        K.circle(cx + (R() - 0.5) * 10, h * 0.04 + i * 10, ball, "#ff5a8a");
      // the agent's bell
      const bell = [];
      for (let i = 0; i <= 60; i++) {
        const t = i / 60;
        const z = (t - 0.5) * 5;
        bell.push([
          bx + t * bw,
          floor - Math.exp((-z * z) / 2) * (floor - binTop - 6) - 8,
        ]);
      }
      glow(g, "#fff", 10, () => K.path(bell, "#ffffff", 4));
      K.text(
        "normal!",
        bx + bw * 0.66,
        binTop + 34,
        `700 30px ${CAVEAT}`,
        "#fff",
      );
      // side
      K.text("1,024", w * 0.91, h * 0.4, `40px ${BEBAS}`, "#ffe2a8", "center");
      K.text(
        "beads",
        w * 0.91,
        h * 0.4 + 18,
        `12px ${INTER}`,
        "rgba(255,226,168,0.7)",
        "center",
      );
      K.text(
        "Chance",
        w * 0.09,
        h * 0.4,
        `italic 600 20px ${SERIF}`,
        "#ffe2a8",
        "center",
      );
    },
  },

  // ── Nature ──
  {
    id: "sci-dawn-chorus",
    cat: "Nature",
    /** A birdsong identifier: a dawn forest in mist, the song drawn as a glowing sonogram. */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.lin(0, 0, 0, h, [
          [0, "#5a6ab8"],
          [0.45, "#f0a0a0"],
          [0.75, "#ffd59a"],
          [1, "#ffe8c0"],
        ]),
      );
      K.fill(
        K.rad(w * 0.7, h * 0.7, 0, h * 0.6, [
          [0, "rgba(255,250,220,0.9)"],
          [1, "rgba(255,250,220,0)"],
        ]),
      );
      // tree layers
      const layer = (base, col, n, hgt, seed) => {
        g.fillStyle = col;
        g.beginPath();
        g.moveTo(0, h);
        for (let i = 0; i <= n; i++) {
          const x = (i / n) * w;
          const tall = hgt * (0.6 + Math.abs(Math.sin(i * 1.7 + seed)) * 0.6);
          g.lineTo(x - w / n / 2, base);
          g.lineTo(x, base - tall);
          g.lineTo(x + w / n / 2, base);
        }
        g.lineTo(w, h);
        g.fill();
        g.fillRect(0, base, w, h - base);
      };
      layer(h * 0.68, "rgba(170,110,150,0.55)", 22, 80, 1);
      layer(h * 0.78, "rgba(110,70,120,0.7)", 16, 110, 2);
      layer(h * 0.92, "#3a2448", 11, 150, 3);
      // mist
      for (let i = 0; i < 4; i++) {
        g.fillStyle = K.lin(0, h * (0.6 + i * 0.08), 0, h * (0.7 + i * 0.08), [
          [0, "rgba(255,230,230,0)"],
          [0.5, "rgba(255,230,230,0.35)"],
          [1, "rgba(255,230,230,0)"],
        ]);
        g.fillRect(0, h * (0.6 + i * 0.08), w, h * 0.1);
      }
      // foreground branch and bird
      g.strokeStyle = "#1a0e1e";
      g.lineCap = "round";
      g.lineWidth = 12;
      g.beginPath();
      g.moveTo(-10, h * 0.42);
      g.quadraticCurveTo(w * 0.15, h * 0.5, w * 0.34, h * 0.52);
      g.stroke();
      g.lineWidth = 4;
      for (const [x, y, dx, dy] of [
        [w * 0.1, h * 0.46, 30, -40],
        [w * 0.22, h * 0.5, 40, 30],
        [w * 0.28, h * 0.515, 30, -30],
      ]) {
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x + dx, y + dy);
        g.stroke();
        g.fillStyle = "#1a0e1e";
        g.beginPath();
        g.ellipse(x + dx, y + dy, 9, 4, Math.atan2(dy, dx), 0, TAU);
        g.fill();
      }
      const bx = w * 0.24;
      const by = h * 0.43;
      g.fillStyle = "#1a0e1e";
      g.beginPath();
      g.ellipse(bx, by, 26, 18, -0.2, 0, TAU);
      g.fill();
      K.circle(bx + 20, by - 18, 13, "#1a0e1e");
      K.path(
        [
          [bx + 30, by - 22],
          [bx + 46, by - 26],
          [bx + 30, by - 16],
        ],
        null,
        0,
        true,
        "#1a0e1e",
      );
      K.path(
        [
          [bx - 20, by + 4],
          [bx - 52, by + 20],
          [bx - 44, by + 8],
        ],
        null,
        0,
        true,
        "#1a0e1e",
      );
      K.path(
        [
          [bx, by + 16],
          [bx, by + 30],
        ],
        "#1a0e1e",
        2,
      );
      // the sonogram ribbon
      const sx = w * 0.4;
      const sy = h * 0.08;
      const sw = w * 0.54;
      const sh = h * 0.42;
      K.box(sx, sy, sw, sh, 14, "rgba(30,20,50,0.6)");
      K.text(
        "Song thrush",
        sx + 16,
        sy + 32,
        `italic 700 24px ${SERIF}`,
        "#fff",
      );
      K.text(
        "97% · repeats each phrase",
        sx + 16,
        sy + 50,
        `600 11px ${INTER}`,
        "#ffd0e0",
      );
      g.globalCompositeOperation = "lighter";
      const syl = (x0, f0, f1, len) => {
        for (const [k, a, lw] of [
          [1, 1, 5],
          [1.5, 0.45, 3],
        ]) {
          const pts = [];
          for (let i = 0; i < 12; i++) {
            const t = i / 11;
            const f =
              (f0 + (f1 - f0) * t + Math.sin(t * Math.PI) * 0.12) * k * 0.62;
            pts.push([sx + 14 + x0 + t * len, sy + sh - 12 - f * (sh - 76)]);
          }
          glow(g, "#7affe0", 10, () =>
            K.path(pts, `rgba(200,255,240,${a})`, lw),
          );
        }
      };
      for (let k = 0; k < 6; k++)
        syl(k * 52, 0.25 + R() * 0.2, 0.7 + R() * 0.25, 26);
      syl(318, 0.9, 0.3, 30);
      g.globalCompositeOperation = "source-over";
      K.path(
        [
          [sx + sw * 0.15, sy + sh],
          [bx + 46, by - 30],
        ],
        "rgba(255,255,255,0.5)",
        1.5,
      );
      K.text("dawn·chorus", 24, 32, `600 16px ${CAVEAT}`, "#fff");
    },
  },
  {
    id: "sci-reef-count",
    cat: "Nature",
    /** A reef-health agent: a sunlit coral reef with each fish tagged and counted. */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.lin(0, 0, 0, h, [
          [0, "#4ad8e8"],
          [0.5, "#1a9ac8"],
          [1, "#0a4a7a"],
        ]),
      );
      // caustics
      g.strokeStyle = "rgba(255,255,255,0.18)";
      g.lineWidth = 2;
      for (let i = 0; i < 40; i++) {
        const x = R() * w;
        const y = R() * h * 0.5;
        g.beginPath();
        g.moveTo(x, y);
        g.quadraticCurveTo(x + 20, y - 10, x + 40, y + 4);
        g.stroke();
      }
      // corals
      const base = h * 0.78;
      K.path(
        [
          [0, h],
          [0, base],
          [w * 0.3, base - 20],
          [w * 0.6, base + 10],
          [w, base - 16],
          [w, h],
        ],
        null,
        0,
        true,
        "#e8c890",
      );
      const branch = (x, y, len, a, wd, col, d) => {
        if (d === 0) return;
        const x2 = x + Math.cos(a) * len;
        const y2 = y + Math.sin(a) * len;
        K.path(
          [
            [x, y],
            [x2, y2],
          ],
          col,
          wd,
        );
        K.circle(x2, y2, wd / 2, col);
        branch(x2, y2, len * 0.78, a - 0.45, wd * 0.75, col, d - 1);
        branch(x2, y2, len * 0.78, a + 0.4, wd * 0.75, col, d - 1);
      };
      branch(w * 0.1, base, 50, -Math.PI / 2, 14, "#ff6a8a", 5);
      branch(w * 0.82, base - 10, 44, -Math.PI / 2 - 0.2, 12, "#ffa03a", 5);
      branch(w * 0.55, base + 4, 30, -Math.PI / 2 + 0.1, 10, "#b05aff", 4);
      // brain coral and anemone
      g.fillStyle = "#e8d05a";
      g.beginPath();
      g.ellipse(w * 0.34, base, 56, 34, 0, Math.PI, TAU);
      g.fill();
      g.strokeStyle = "rgba(140,110,20,0.6)";
      g.lineWidth = 2;
      for (let i = 0; i < 5; i++) {
        g.beginPath();
        g.ellipse(w * 0.34, base, 50 - i * 9, 30 - i * 5, 0, Math.PI, TAU);
        g.stroke();
      }
      for (let i = 0; i < 18; i++) {
        const a = Math.PI + (i / 17) * Math.PI;
        K.path(
          [
            [w * 0.66, base],
            [w * 0.66 + Math.cos(a) * 34, base + Math.sin(a) * 40 - 6],
          ],
          "#ff8ac8",
          4,
        );
      }
      // fish
      const fish = (x, y, s, c1, c2, flip, tag) => {
        g.save();
        g.translate(x, y);
        g.scale(flip ? -s : s, s);
        g.fillStyle = c1;
        g.beginPath();
        g.ellipse(0, 0, 22, 13, 0, 0, TAU);
        g.fill();
        K.path(
          [
            [-18, 0],
            [-34, -12],
            [-34, 12],
          ],
          null,
          0,
          true,
          c1,
        );
        g.fillStyle = c2;
        g.fillRect(-6, -12, 5, 24);
        g.fillRect(6, -11, 4, 22);
        K.circle(12, -3, 3, "#111");
        g.restore();
        if (tag) {
          K.box(x - 30, y - 42, 60, 18, 9, "rgba(255,255,255,0.92)");
          K.text(tag, x, y - 29, `700 10px ${INTER}`, "#0a4a7a", "center");
          g.setLineDash([2, 3]);
          K.circle(x, y, 30 * s, null, "#fff", 1.5);
          g.setLineDash([]);
        }
      };
      fish(w * 0.3, h * 0.42, 1.3, "#ff8a1a", "#fff", false, "clown ×4");
      fish(w * 0.22, h * 0.56, 0.8, "#ff8a1a", "#fff", false, null);
      fish(w * 0.6, h * 0.3, 1.1, "#2a5aff", "#ffe03a", true, "tang ×2");
      fish(w * 0.72, h * 0.5, 0.9, "#ffe03a", "#2a2a2a", true, "butterfly");
      for (let i = 0; i < 14; i++)
        fish(
          w * 0.45 + R() * 120,
          h * 0.14 + R() * 60,
          0.35,
          "#c8f0ff",
          "#8ac8e8",
          false,
          null,
        );
      // bubbles
      for (let i = 0; i < 20; i++)
        K.circle(
          w * 0.88 + R() * 20,
          R() * h * 0.7,
          2 + R() * 4,
          null,
          "rgba(255,255,255,0.6)",
          1,
        );
      // panel
      K.box(w - 150, 16, 134, 66, 12, "rgba(4,40,70,0.75)");
      K.text("REEF HEALTH", w - 136, 36, `600 10px ${INTER}`, "#9ae8ff");
      K.text("B+", w - 136, 70, `38px ${BEBAS}`, "#7affb0");
      K.text("23 fish · 7 spp", w - 92, 66, `10px ${INTER}`, "#cfefff");
      K.text("Shoal", 24, 34, `italic 700 22px ${SERIF}`, "#fff");
    },
  },
  {
    id: "sci-mushroom-forage",
    cat: "Nature",
    /** A foraging guide: mushrooms on a mossy forest floor, each with a handwritten tag. */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.lin(0, 0, 0, h, [
          [0, "#1a2a14"],
          [0.6, "#2a3a18"],
          [1, "#4a3a1a"],
        ]),
      );
      // bokeh
      for (let i = 0; i < 26; i++) {
        const x = R() * w;
        const y = R() * h * 0.5;
        const r = 10 + R() * 30;
        K.circle(
          x,
          y,
          r,
          `rgba(${200 + R() * 55},${220 + R() * 35},150,${0.05 + R() * 0.12})`,
        );
      }
      // moss mound
      const ground = h * 0.72;
      g.fillStyle = "#3a5a1a";
      g.beginPath();
      g.moveTo(0, h);
      g.lineTo(0, ground);
      g.bezierCurveTo(
        w * 0.3,
        ground - 50,
        w * 0.6,
        ground - 20,
        w,
        ground - 40,
      );
      g.lineTo(w, h);
      g.fill();
      for (let i = 0; i < 1400; i++) {
        const x = R() * w;
        const y = ground - 40 + R() * (h - ground + 40);
        g.fillStyle = `hsla(${80 + R() * 40},${50 + R() * 30}%,${20 + R() * 30}%,0.9)`;
        g.fillRect(x, y, 2, 3 + R() * 3);
      }
      // a fallen leaf
      g.save();
      g.translate(w * 0.82, ground + 30);
      g.rotate(-0.5);
      g.fillStyle = "#d8782a";
      g.beginPath();
      g.ellipse(0, 0, 40, 18, 0, 0, TAU);
      g.fill();
      K.path(
        [
          [-40, 0],
          [40, 0],
        ],
        "#8a4a10",
        2,
      );
      g.restore();
      // mushrooms
      const shroom = (x, y, s, cap, dots, stemC) => {
        g.save();
        g.translate(x, y);
        g.scale(s, s);
        g.fillStyle = "rgba(0,0,0,0.35)";
        g.beginPath();
        g.ellipse(6, 4, 40, 8, 0, 0, TAU);
        g.fill();
        g.fillStyle = K.lin(-12, 0, 12, 0, [
          [0, stemC],
          [0.5, "#fffaf0"],
          [1, stemC],
        ]);
        g.beginPath();
        g.moveTo(-12, 0);
        g.quadraticCurveTo(-8, -50, -10, -90);
        g.lineTo(10, -90);
        g.quadraticCurveTo(8, -50, 14, 0);
        g.fill();
        g.fillStyle = K.rad(-14, -116, 4, 60, [
          [0, "#fff"],
          [0.15, cap[0]],
          [1, cap[1]],
        ]);
        g.beginPath();
        g.moveTo(-54, -84);
        g.bezierCurveTo(-50, -140, 50, -140, 54, -84);
        g.quadraticCurveTo(0, -74, -54, -84);
        g.fill();
        if (dots)
          for (const [dx, dy, r] of [
            [-26, -104, 6],
            [0, -118, 7],
            [24, -102, 5],
            [-6, -96, 4],
            [38, -92, 4],
          ])
            K.circle(dx, dy, r, "#fff8e8");
        g.restore();
      };
      shroom(
        w * 0.32,
        ground + 10,
        1.25,
        ["#ff4a2a", "#a8180a"],
        true,
        "#e8dcc8",
      );
      shroom(
        w * 0.2,
        ground + 30,
        0.7,
        ["#ff4a2a", "#a8180a"],
        true,
        "#e8dcc8",
      );
      shroom(
        w * 0.6,
        ground - 4,
        1.0,
        ["#d8a050", "#7a4a18"],
        false,
        "#e8d8b8",
      );
      shroom(
        w * 0.7,
        ground + 14,
        0.6,
        ["#d8a050", "#7a4a18"],
        false,
        "#e8d8b8",
      );
      // tags
      const tag = (x, y, tx, ty, l1, l2, col, rot) => {
        K.path(
          [
            [x, y],
            [tx, ty],
          ],
          "#f0e8d0",
          1.2,
        );
        g.save();
        g.translate(tx, ty);
        g.rotate(rot);
        g.shadowColor = "rgba(0,0,0,0.4)";
        g.shadowBlur = 8;
        g.shadowOffsetY = 4;
        K.path(
          [
            [0, 0],
            [14, -14],
            [130, -14],
            [130, 34],
            [14, 34],
            [0, 20],
          ],
          null,
          0,
          true,
          "#f6efd8",
        );
        g.shadowColor = "transparent";
        K.circle(10, 10, 3, "#7a6a50");
        K.text(l1, 22, 8, `700 22px ${CAVEAT}`, col);
        K.text(l2, 22, 26, `600 15px ${CAVEAT}`, "#5a4a30");
        g.restore();
      };
      tag(
        w * 0.32 + 40,
        ground - 140,
        w * 0.04,
        h * 0.14,
        "fly agaric",
        "do NOT eat ✕",
        "#c8180a",
        -0.08,
      );
      tag(
        w * 0.6 + 40,
        ground - 110,
        w * 0.68,
        h * 0.12,
        "chanterelle?",
        "check gills",
        "#3a6a1a",
        0.06,
      );
      K.text(
        "Mycel",
        w - 22,
        h - 18,
        `italic 600 16px ${SERIF}`,
        "#f6efd8",
        "right",
      );
    },
  },
  {
    id: "sci-tree-rings",
    cat: "Nature",
    /** A dendrology agent: a tree's cross-section, a drought year and its birth year marked. */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.lin(0, 0, w, h, [
          [0, "#3a4a2a"],
          [1, "#1a2414"],
        ]),
      );
      for (let i = 0; i < 300; i++)
        K.circle(R() * w, R() * h, R() * 2, `rgba(120,160,80,${R() * 0.25})`);
      const cx = w * 0.42;
      const cy = h * 0.52;
      const r = h * 0.46;
      // shadow
      g.fillStyle = "rgba(0,0,0,0.45)";
      g.beginPath();
      g.ellipse(cx + 10, cy + 14, r * 1.1, r, 0, 0, TAU);
      g.fill();
      // bark
      const wob = (a, rr, amp) =>
        rr + Math.sin(a * 3 + 1) * amp + Math.sin(a * 7) * amp * 0.4;
      const blob = (rr, amp, c) => {
        g.beginPath();
        for (let i = 0; i <= 90; i++) {
          const a = (i / 90) * TAU;
          const q = wob(a, rr, amp);
          g.lineTo(cx + Math.cos(a) * q * 1.1, cy + Math.sin(a) * q);
        }
        g.closePath();
        g.fillStyle = c;
        g.fill();
      };
      blob(r, 5, "#4a2a14");
      blob(
        r - 12,
        4.5,
        K.rad(cx, cy, 0, r, [
          [0, "#f6d8a0"],
          [0.7, "#e8b878"],
          [1, "#c88a4a"],
        ]),
      );
      // rings
      let rr = r - 14;
      let year = 2026;
      const rings = [];
      while (rr > 6) {
        const thick = 3 + R() * 6 * (rr / r) + (year === 1976 ? -2 : 0);
        rings.push([rr, year]);
        g.beginPath();
        for (let i = 0; i <= 90; i++) {
          const a = (i / 90) * TAU;
          const q = wob(a, rr, 4.5 * (rr / r));
          g.lineTo(cx + Math.cos(a) * q * 1.1, cy + Math.sin(a) * q);
        }
        g.closePath();
        g.strokeStyle = "rgba(140,80,30,0.55)";
        g.lineWidth = 1.4;
        g.stroke();
        rr -= thick;
        year -= 1;
      }
      // cracks
      K.path(
        [
          [cx + 4, cy],
          [cx + 40, cy - 30],
          [cx + 70, cy - 36],
        ],
        "rgba(90,40,10,0.6)",
        2,
      );
      // highlight a drought ring
      const hl = rings[Math.floor(rings.length * 0.45)];
      g.beginPath();
      for (let i = 0; i <= 90; i++) {
        const a = (i / 90) * TAU;
        const q = wob(a, hl[0], 4.5 * (hl[0] / r));
        g.lineTo(cx + Math.cos(a) * q * 1.1, cy + Math.sin(a) * q);
      }
      g.closePath();
      glow(g, "#ff5a2a", 10, () => {
        g.strokeStyle = "#ff5a2a";
        g.lineWidth = 3.5;
        g.stroke();
      });
      K.circle(cx, cy, 6, "#3a7aff", "#fff", 2);
      // labels
      const ax = cx + hl[0] * 1.1 * Math.cos(-0.5);
      const ay = cy + hl[0] * Math.sin(-0.5);
      K.path(
        [
          [ax, ay],
          [w * 0.76, h * 0.22],
        ],
        "#fff",
        1.5,
      );
      K.text(
        `${hl[1]}`,
        w * 0.76 + 4,
        h * 0.22 - 6,
        `40px ${BEBAS}`,
        "#ff8a5a",
      );
      K.text(
        "a dry summer: thin ring",
        w * 0.76 + 4,
        h * 0.22 + 14,
        `12px ${INTER}`,
        "#f6e8d0",
      );
      K.path(
        [
          [cx, cy],
          [w * 0.76, h * 0.72],
        ],
        "#fff",
        1.5,
      );
      K.text(
        `${year + 1}`,
        w * 0.76 + 4,
        h * 0.72 - 6,
        `40px ${BEBAS}`,
        "#8ab8ff",
      );
      K.text(
        "the year it sprouted",
        w * 0.76 + 4,
        h * 0.72 + 14,
        `12px ${INTER}`,
        "#f6e8d0",
      );
      K.text("Ringwise", 24, 34, `italic 600 20px ${CORM}`, "#f6e8d0");
    },
  },
  {
    id: "sci-storm-radar",
    cat: "Nature",
    /** A storm-watch agent: a supercell over open plains, its radar echo overlaid and tracked. */
    draw(g, K) {
      const { w, h, R } = K;
      K.fill(
        K.lin(0, 0, 0, h, [
          [0, "#1a2028"],
          [0.55, "#4a5a5a"],
          [0.7, "#c8b878"],
          [1, "#6a6a3a"],
        ]),
      );
      // the supercell
      const cx = w * 0.46;
      const cy = h * 0.34;
      for (let i = 0; i < 70; i++) {
        const a = R() * TAU;
        const d = R();
        const x = cx + Math.cos(a) * d * w * 0.42;
        const y = cy + Math.sin(a) * d * h * 0.16 - (1 - d) * 30;
        const r = 30 + R() * 50;
        g.fillStyle = K.rad(x, y - r * 0.3, 0, r, [
          [
            0,
            `rgba(${140 + R() * 40},${150 + R() * 40},${160 + R() * 30},0.5)`,
          ],
          [1, "rgba(60,70,80,0)"],
        ]);
        g.fillRect(x - r, y - r, r * 2, r * 2);
      }
      // shelf base and wall cloud
      K.path(
        [
          [0, h * 0.5],
          [w * 0.2, h * 0.46],
          [w * 0.7, h * 0.47],
          [w, h * 0.52],
          [w, h * 0.56],
          [0, h * 0.56],
        ],
        null,
        0,
        true,
        "#2a3238",
      );
      K.path(
        [
          [cx - 40, h * 0.5],
          [cx + 50, h * 0.5],
          [cx + 30, h * 0.6],
          [cx - 20, h * 0.6],
        ],
        null,
        0,
        true,
        "#262c30",
      );
      // rain shaft
      g.strokeStyle = "rgba(120,140,150,0.35)";
      g.lineWidth = 1.2;
      for (let i = 0; i < 80; i++) {
        const x = w * 0.66 + R() * 120;
        g.beginPath();
        g.moveTo(x, h * 0.55);
        g.lineTo(x - 14, h * 0.74);
        g.stroke();
      }
      // lightning
      glow(g, "#c8d8ff", 20, () =>
        K.path(
          [
            [w * 0.74, h * 0.54],
            [w * 0.72, h * 0.62],
            [w * 0.75, h * 0.64],
            [w * 0.72, h * 0.73],
          ],
          "#f4f8ff",
          2.5,
        ),
      );
      // plains
      K.path(
        [
          [0, h * 0.72],
          [w, h * 0.7],
          [w, h],
          [0, h],
        ],
        null,
        0,
        true,
        K.lin(0, h * 0.7, 0, h, [
          [0, "#a8a050"],
          [1, "#4a4a20"],
        ]),
      );
      g.strokeStyle = "rgba(60,60,20,0.35)";
      for (let i = 0; i < 10; i++) {
        g.beginPath();
        g.moveTo(w / 2, h * 0.71);
        g.lineTo(-w + i * (w * 0.33), h);
        g.stroke();
      }
      K.path(
        [
          [w * 0.1, h * 0.72],
          [w * 0.1, h * 0.66],
        ],
        "#2a2a20",
        2,
      );
      K.path(
        [
          [w * 0.14, h * 0.72],
          [w * 0.14, h * 0.67],
        ],
        "#2a2a20",
        2,
      );
      // radar echo overlay
      const ex = cx + 30;
      const ey = h * 0.42;
      const echo = (s, c) => {
        g.beginPath();
        for (let i = 0; i <= 40; i++) {
          const a = (i / 40) * TAU;
          const q =
            (1 + Math.sin(a * 3) * 0.15 + (a > 4 && a < 5 ? 0.35 : 0)) * s;
          g.lineTo(ex + Math.cos(a) * q * 1.6, ey + Math.sin(a) * q);
        }
        g.closePath();
        g.fillStyle = c;
        g.fill();
      };
      echo(64, "rgba(60,220,80,0.28)");
      echo(42, "rgba(255,230,40,0.4)");
      echo(24, "rgba(255,60,40,0.55)");
      echo(10, "rgba(255,60,220,0.7)");
      g.strokeStyle = "rgba(160,255,200,0.35)";
      g.lineWidth = 1;
      for (let i = 1; i < 6; i++) {
        g.beginPath();
        g.ellipse(ex, ey, i * 40, i * 25, 0, 0, TAU);
        g.stroke();
      }
      g.save();
      g.globalCompositeOperation = "lighter";
      g.beginPath();
      g.moveTo(ex, ey);
      g.ellipse(ex, ey, 200, 125, 0, -1.2, -0.6);
      g.closePath();
      g.fillStyle = K.rad(ex, ey, 0, 200, [
        [0, "rgba(120,255,170,0)"],
        [1, "rgba(120,255,170,0.3)"],
      ]);
      g.fill();
      g.restore();
      // track arrow
      g.setLineDash([6, 5]);
      K.path(
        [
          [ex, ey],
          [ex + 150, ey + 10],
        ],
        "#fff",
        2.5,
      );
      g.setLineDash([]);
      K.path(
        [
          [ex + 150, ey + 2],
          [ex + 166, ey + 11],
          [ex + 150, ey + 20],
        ],
        null,
        0,
        true,
        "#fff",
      );
      K.box(ex + 100, ey + 28, 148, 44, 8, "rgba(10,14,20,0.8)");
      K.text("NE · 42 km/h", ex + 112, ey + 47, `700 13px ${INTER}`, "#fff");
      K.text(
        "hook echo · watch issued",
        ex + 112,
        ey + 63,
        `10px ${INTER}`,
        "#ffb0f0",
      );
      K.text("CELLWATCH", 24, 34, `24px ${BEBAS}`, "#ffe040");
    },
  },
];
