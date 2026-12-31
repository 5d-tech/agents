// Scene 4 · "tells you stories," — the first bright scene: an open book on
// cream paper covers the waves completely. The left page is the story, set
// in a book face (Cormorant Garamond, with a drop cap), each word inking in
// as the agent tells it; the right page is a picture in ink and watercolour.
// The blob darkens and narrows into a drop of ink (one mesh, morphed),
// falls onto the page with a splash, and runs down the hills as the river,
// then dots the hero's path from Mo to the house; washes soak in after the
// ink; it writes a margin note in a hand, then lifts off, warming, and the
// page turns over into the next scene (the cut: the sheet curls away from
// its corner).
//
// The paper is one shader: fibre, mottling, the gutter, and three textures
// drawn once at the device's resolution: when each point inks (R: the pen,
// G: the washes), what is ink (R: black ink, G: the red pen, B: print), and
// the washes' colours. Ink arrives along its stroke, bleeds into the
// fibres (a coarser mip of itself, broken by the fibre), pools where the
// pen slows and dries lighter; washes soak outward from where they're laid,
// granulate, and darken at their edges (the wash's alpha against a coarse
// mip of it). The text is drawn from the real face with the canvas, and
// mirrored in the DOM for reading.
//
// World units: the page lies in z = 0, x right, y up; the gutter at x = 0.
import * as THREE from "three";
import {
  canvas2d,
  clamp,
  ease,
  esc,
  idle,
  k,
  lerp,
  rng,
  span,
  tall,
  tallFov,
} from "../kit.js";

// The faces the page is set in.
const FACES = [
  '500 40px "Cormorant Garamond"',
  '600 40px "Cormorant Garamond"',
  'italic 500 40px "Cormorant Garamond"',
  "600 40px Caveat",
];
// Seconds that the time texture's 0..1 covers.
const SPAN = 4.2;
// Where things are (world units). rect: the part of the page the texture
// covers; pic: the picture; text: the story's column; title, body: their
// baselines; note: where the margin note starts; gutter: the fold's x;
// corner, turn: where the page is turned from, and how far.
const SPREAD = {
  rect: { x0: -1.5, y0: -1.06, x1: 1.5, y1: 1.06 },
  pic: { x0: 0.24, x1: 1.34, y0: -0.6, y1: 0.84 }, // on the right-hand page
  text: { x0: -1.28, x1: -0.22 },
  title: 0.63,
  body: 0.37,
  note: { x: 0.66, y: -0.775 },
  gutter: 0,
  corner: [1.75, -1.15],
  turn: 4.6,
};
// On a phone, one page: the picture, and under it the title and the story's
// first paragraph, with no chapter line, folios or arrow.
const PAGE = {
  rect: { x0: -0.7, y0: -1.12, x1: 0.7, y1: 1.12 },
  pic: { x0: -0.43, x1: 0.43, y0: -0.12, y1: 0.66 },
  text: { x0: -0.44, x1: 0.44 },
  title: -0.225,
  body: -0.335,
  note: { x: -0.2, y: -0.905 },
  gutter: -0.585,
  corner: [0.75, -1.2],
  turn: 3.6,
};
let LAY = SPREAD;
let { rect: RECT, pic: PIC } = LAY;
const pic = (u, v) => [
  PIC.x0 + (PIC.x1 - PIC.x0) * u,
  PIC.y1 - (PIC.y1 - PIC.y0) * v,
];

// The moments (seconds into the scene).
const M = {
  sketch: 0.22, // the picture starts drawing itself
  drop: 0.5, // the drop lets go
  splash: 0.8, // and lands, on the beat
  river: [0.84, 2.05],
  hop: [2.05, 2.25], // to Mo
  path: [2.25, 2.95],
  note: [3.02, 3.5],
  arrow: [3.46, 3.66],
  lift: [3.55, 4.0],
};

// ─── The picture, in its own units (u across, v down, 0..1) ───
function spline(pts, n = 12) {
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[Math.max(0, i - 1)],
      b = pts[i],
      c = pts[i + 1],
      d = pts[Math.min(pts.length - 1, i + 2)];
    for (let j = 0; j < n; j++) {
      const t = j / n;
      const q = (A, B, C, D) =>
        0.5 *
        (2 * B +
          (-A + C) * t +
          (2 * A - 5 * B + 4 * C - D) * t * t +
          (-A + 3 * B - 3 * C + D) * t * t * t);
      out.push([q(a[0], b[0], c[0], d[0]), q(a[1], b[1], c[1], d[1])]);
    }
  }
  out.push(pts.at(-1));
  return out;
}
const RIDGE_A = spline([
  [0, 0.31],
  [0.1, 0.27],
  [0.22, 0.29],
  [0.36, 0.2],
  [0.47, 0.235],
  [0.58, 0.215],
  [0.74, 0.16],
  [0.88, 0.215],
  [1, 0.19],
]);
const RIDGE_B = spline([
  [0, 0.42],
  [0.16, 0.355],
  [0.3, 0.385],
  [0.42, 0.345],
  [0.5, 0.375],
  [0.62, 0.34],
  [0.76, 0.355],
  [0.9, 0.315],
  [1, 0.33],
]);
const RIVER = spline(
  [
    [0.475, 0.37],
    [0.53, 0.43],
    [0.45, 0.5],
    [0.5, 0.575],
    [0.555, 0.64],
    [0.43, 0.73],
    [0.5, 0.84],
    [0.455, 0.97],
  ],
  16,
);
// the river's width (u), from a trickle to the foreground
const riverW = (f) => lerp(0.004, 0.075, f ** 1.3);
const PATH = spline(
  [
    [0.27, 0.885],
    [0.33, 0.83],
    [0.37, 0.76],
    [0.4, 0.69],
    [0.47, 0.645],
    [0.54, 0.62],
    [0.62, 0.58],
    [0.68, 0.49],
    [0.73, 0.41],
    [0.775, 0.36],
  ],
  14,
);
const HOUSE = { u: 0.79, v: 0.335, s: 0.07 };
const MO = { u: 0.255, v: 0.9 };

export function storyScene() {
  const S = {
    id: "story",
    cat: "Story",
    hue: 38,
    beats: 5,
    blob: "mesh",
    still: 3.62,
    scene: null,
    camera: null,
  };
  let sheet,
    sheetU,
    shade,
    texT,
    texI,
    texW,
    made = "",
    built = null;
  let from = null,
    fromR = 0.05,
    sr = null,
    lifted = new THREE.Vector3();
  const river = []; // the river's middle, world
  const path = []; // the hero's path, world
  let noteAt = null; // where the note is written: [x0, x1, y]

  // ─── Drawing the page ───
  // Everything is drawn into three canvases at the device's resolution.
  function draw(R, text) {
    LAY = tall() ? PAGE : SPREAD;
    ({ rect: RECT, pic: PIC } = LAY);
    const spread = LAY === SPREAD;
    sheetU.uRect.value.set(RECT.x0, RECT.y0, RECT.x1, RECT.y1);
    sheetU.uPic.value.set(PIC.x0, PIC.y0, PIC.x1, PIC.y1);
    sheetU.uGutter.value = LAY.gutter;
    const ppu = (R.H / 2) * R.dpr * 1.12; // texture px per world unit
    const W = Math.round((RECT.x1 - RECT.x0) * ppu),
      H = Math.round((RECT.y1 - RECT.y0) * ppu);
    const [cT, gT] = canvas2d(W, H); // time
    const [cI, gI] = canvas2d(W, H); // ink
    const [cW, gW] = canvas2d(Math.round(W / 2), Math.round(H / 2)); // wash colour (soft: half)
    gT.fillStyle = "#fff";
    gT.fillRect(0, 0, W, H);
    gI.fillStyle = "#000";
    gI.fillRect(0, 0, W, H);
    gI.globalCompositeOperation = "lighter";
    gT.globalCompositeOperation = "darken";
    const X = (x) => (x - RECT.x0) * ppu,
      Y = (y) => (RECT.y1 - y) * ppu;
    const P = (u, v) => {
      const [x, y] = pic(u, v);
      return [X(x), Y(y)];
    };
    const tc = (t) => Math.round(clamp(t / SPAN) * 254);
    const R0 = rng(7);

    // A pen stroke through picture points: it arrives along its length from
    // t0 to t1, with pressure (thin at the ends, a bulb where it starts and
    // stops, where ink pools); ch: 0 black ink, 1 the red pen.
    function stroke(pts, t0, t1, w, { ch = 0, pool = 1, wob = 0.25 } = {}) {
      const px = pts.map(([u, v]) => P(u, v));
      const L = [0];
      for (let i = 1; i < px.length; i++)
        L.push(
          L[i - 1] +
            Math.hypot(px[i][0] - px[i - 1][0], px[i][1] - px[i - 1][1]),
        );
      const tot = L.at(-1) || 1;
      const lw = w * ppu * 0.0016;
      const col = ch ? "rgb(0,255,0)" : "rgb(255,0,0)";
      gI.strokeStyle = col;
      gI.lineCap = "round";
      gT.lineCap = "round";
      const ph = R0() * 10;
      for (let i = 1; i < px.length; i++) {
        const f = L[i] / tot;
        const pr =
          Math.min(
            1,
            Math.sin(Math.PI * clamp(f * 0.94 + 0.03)) ** 0.35 * 1.05,
          ) *
          (1 + wob * Math.sin(f * 17 + ph) * 0.5);
        gI.lineWidth = Math.max(0.8, lw * pr);
        gI.globalAlpha = 0.95;
        gI.beginPath();
        gI.moveTo(...px[i - 1]);
        gI.lineTo(...px[i]);
        gI.stroke();
        const tt = tc(lerp(t0, t1, f));
        gT.strokeStyle = `rgb(${tt},255,255)`;
        gT.lineWidth = Math.max(2, lw * pr + 3);
        gT.beginPath();
        gT.moveTo(...px[i - 1]);
        gT.lineTo(...px[i]);
        gT.stroke();
      }
      gI.globalAlpha = 1;
      // pools at the ends
      if (pool) {
        gI.fillStyle = col;
        for (const [j, a] of [
          [0, 0.5],
          [px.length - 1, 0.65],
        ]) {
          gI.globalAlpha = a * pool;
          gI.beginPath();
          gI.arc(px[j][0], px[j][1], lw * 0.75, 0, Math.PI * 2);
          gI.fill();
        }
        gI.globalAlpha = 1;
      }
    }
    // A wash: a soft-edged shape of colour, soaking out from (su, sv) from
    // t0 at a speed (picture units a second).
    function wash(pts, rgb, a, t0, su, sv, speed = 0.9) {
      const sc = 0.5;
      const pp = pts.map(([u, v]) => {
        const [x, y] = P(u, v);
        return [x * sc, y * sc];
      });
      const R1 = rng(Math.round(t0 * 1000) + pts.length);
      for (let pass = 0; pass < 3; pass++) {
        gW.fillStyle = `rgba(${rgb}, ${a / 2})`;
        gW.beginPath();
        pp.forEach(([x, y], i) => {
          const j = (R1() - 0.5) * ppu * 0.006 * sc * (pass + 1);
          i ? gW.lineTo(x + j, y + j * 0.7) : gW.moveTo(x + j, y);
        });
        gW.closePath();
        gW.fill();
      }
      // when it arrives: a radial soak from its start
      const [cx, cy] = P(su, sv);
      const rad = ppu * (PIC.x1 - PIC.x0) * 1.4;
      const gr = gT.createRadialGradient(cx, cy, 0, cx, cy, rad);
      for (let i = 0; i <= 8; i++) {
        const tt = tc(t0 + ((i / 8) * 1.4 * (PIC.x1 - PIC.x0)) / speed);
        gr.addColorStop(i / 8, `rgb(255,${tt},255)`);
      }
      gT.fillStyle = gr;
      gT.beginPath();
      pts.forEach(([u, v], i) => {
        i ? gT.lineTo(...P(u, v)) : gT.moveTo(...P(u, v));
      });
      gT.closePath();
      gT.fill();
    }
    const below = (ridge, v1 = 1) => [...ridge, [1, v1], [0, v1]];

    // ── the washes (they soak in after the ink) ──
    wash(
      [[0, 0], [1, 0], ...[...RIDGE_A].reverse()],
      "246, 178, 120",
      0.42,
      1.55,
      0.78,
      0.08,
      0.7,
    );
    wash(
      [...RIDGE_A, ...[...RIDGE_B].reverse()],
      "112, 136, 170",
      0.46,
      1.5,
      0.5,
      0.3,
      0.8,
    );
    wash(below(RIDGE_B), "150, 176, 98", 0.48, 1.35, 0.45, 0.6, 0.8);
    // the river: blue, from its source down
    const bankL = [],
      bankR = [];
    RIVER.forEach(([u, v], i) => {
      const [u0, v0] = RIVER[Math.max(0, i - 1)],
        [u1, v1] = RIVER[Math.min(RIVER.length - 1, i + 1)];
      const dx = u1 - u0,
        dy = (v1 - v0) * 1.38,
        d = Math.hypot(dx, dy) || 1;
      const w = riverW(i / (RIVER.length - 1));
      bankL.push([u - (dy / d) * w, v + ((dx / d) * w) / 1.38]);
      bankR.push([u + (dy / d) * w, v - ((dx / d) * w) / 1.38]);
    });
    wash(
      [...bankL, ...[...bankR].reverse()],
      "70, 128, 196",
      0.6,
      1.25,
      0.475,
      0.38,
      0.55,
    );
    // the sun, a round wash
    {
      const pts = [];
      for (let i = 0; i < 40; i++)
        pts.push([
          0.8 + Math.cos((i / 40) * Math.PI * 2) * 0.05,
          0.1 + Math.sin((i / 40) * Math.PI * 2) * 0.034,
        ]);
      wash(pts, "244, 120, 70", 0.5, 1.6, 0.8, 0.1, 0.4);
    }
    // the house's roof, the round trees
    const H0 = HOUSE;
    wash(
      [
        [H0.u - H0.s * 0.62, H0.v - H0.s * 0.55],
        [H0.u, H0.v - H0.s * 1.15],
        [H0.u + H0.s * 0.62, H0.v - H0.s * 0.55],
      ],
      "190, 70, 50",
      0.75,
      1.7,
      H0.u,
      H0.v - 0.05,
      0.3,
    );
    const ROUND = [
      [0.64, 0.5, 0.035],
      [0.7, 0.53, 0.03],
      [0.6, 0.555, 0.026],
      [0.2, 0.62, 0.04],
      [0.26, 0.66, 0.03],
      [0.86, 0.66, 0.045],
    ];
    for (const [u, v, r] of ROUND) {
      const pts = [];
      for (let i = 0; i < 24; i++) {
        const a = (i / 24) * Math.PI * 2;
        const rr =
          r *
          (1 +
            0.07 * Math.sin(a * 7 + u * 40) +
            0.04 * Math.sin(a * 12 + v * 9));
        pts.push([u + Math.cos(a) * rr, v + Math.sin(a) * rr * 1.25 * 0.72]);
      }
      wash(pts, "70, 112, 64", 0.62, 1.6, u, v, 0.3);
    }

    // ── the ink: the picture drawing itself ──
    const sk = M.sketch;
    stroke(RIDGE_A, sk, sk + 0.7, 1.6, { pool: 0.4 });
    stroke(RIDGE_B, sk + 0.15, sk + 0.85, 2.0, { pool: 0.4 });
    // hatching on the near hills' shoulders
    for (let i = 0; i < 26; i++) {
      const f = 0.05 + (i / 26) * 0.9;
      const j = Math.floor(f * (RIDGE_B.length - 1));
      const [u, v] = RIDGE_B[j];
      if (Math.abs(u - 0.475) < 0.07) continue;
      const len = 0.018 + R0() * 0.02;
      stroke(
        [
          [u, v + 0.012],
          [u - len * 0.6, v + 0.012 + len],
        ],
        sk + 0.5 + f * 0.4,
        sk + 0.56 + f * 0.4,
        0.9,
        { pool: 0 },
      );
    }
    // conifers on the ridge
    for (const [u, s] of [
      [0.06, 0.05],
      [0.11, 0.065],
      [0.16, 0.045],
      [0.9, 0.06],
      [0.95, 0.05],
      [0.985, 0.04],
    ]) {
      const j = RIDGE_B.reduce(
        (b, p, i) => (Math.abs(p[0] - u) < Math.abs(RIDGE_B[b][0] - u) ? i : b),
        0,
      );
      const v = RIDGE_B[j][1] + 0.004;
      const t = sk + 0.5 + u * 0.4;
      stroke(
        [
          [u, v],
          [u, v - s * 1.6],
        ],
        t,
        t + 0.12,
        1.1,
        { pool: 0 },
      );
      const zig = [];
      for (let i = 0; i <= 7; i++) {
        const f = i / 7;
        zig.push([
          u + (i % 2 ? 1 : -1) * s * 0.42 * (1 - f * 0.85),
          v - s * 0.2 - f * s * 1.3,
        ]);
      }
      stroke(zig, t + 0.05, t + 0.25, 1.0, { pool: 0.3 });
    }
    // round trees: a scribbled crown on a trunk
    for (const [u, v, r] of ROUND) {
      const t = sk + 0.6 + u * 0.3;
      const pts = [];
      for (let i = 0; i <= 46; i++) {
        const a = (i / 46) * Math.PI * 2.3 + 1.2;
        const rr =
          r *
          (0.92 +
            0.09 * Math.sin(a * 8.3 + v * 30) +
            0.05 * Math.sin(a * 13.7) +
            (i / 46) * 0.05);
        pts.push([u + Math.cos(a) * rr, v + Math.sin(a) * rr * 0.9]);
      }
      stroke(pts, t, t + 0.3, 1.0, { pool: 0.4, wob: 0.6 });
      stroke(
        [
          [u, v + r * 0.85],
          [u + 0.002, v + r * 2.1],
        ],
        t + 0.25,
        t + 0.32,
        1.3,
        { pool: 0 },
      );
    }
    // the house, with smoke
    {
      const { u, v, s } = HOUSE;
      const t = sk + 0.75;
      stroke(
        [
          [u - s * 0.5, v],
          [u - s * 0.5, v - s * 0.55],
          [u + s * 0.5, v - s * 0.55],
          [u + s * 0.5, v],
        ],
        t,
        t + 0.18,
        1.3,
      );
      stroke(
        [
          [u - s * 0.66, v - s * 0.5],
          [u, v - s * 1.16],
          [u + s * 0.66, v - s * 0.5],
        ],
        t + 0.15,
        t + 0.3,
        1.4,
      );
      stroke(
        [
          [u - s * 0.12, v],
          [u - s * 0.12, v - s * 0.3],
          [u + s * 0.08, v - s * 0.3],
          [u + s * 0.08, v],
        ],
        t + 0.28,
        t + 0.36,
        1.0,
      );
      stroke(
        [
          [u + s * 0.22, v - s * 0.38],
          [u + s * 0.38, v - s * 0.38],
          [u + s * 0.38, v - s * 0.22],
          [u + s * 0.22, v - s * 0.22],
          [u + s * 0.22, v - s * 0.38],
        ],
        t + 0.32,
        t + 0.4,
        0.9,
        { pool: 0 },
      );
      stroke(
        [
          [u + s * 0.3, v - s * 0.8],
          [u + s * 0.3, v - s * 1.05],
          [u + s * 0.42, v - s * 1.05],
          [u + s * 0.42, v - s * 0.68],
        ],
        t + 0.36,
        t + 0.44,
        1.0,
        { pool: 0 },
      );
      const smoke = [];
      for (let i = 0; i <= 30; i++) {
        const f = i / 30;
        smoke.push([
          u + s * 0.36 + Math.sin(f * 9) * 0.012 * (0.4 + f) + f * 0.05,
          v - s * 1.1 - f * 0.11,
        ]);
      }
      stroke(smoke, t + 0.42, t + 0.7, 0.8, { pool: 0, wob: 0.8 });
    }
    // birds
    for (const [u, v, s] of [
      [0.28, 0.1, 0.018],
      [0.335, 0.125, 0.013],
      [0.62, 0.075, 0.011],
    ]) {
      stroke(
        [
          [u - s, v - s * 0.3],
          [u - s * 0.45, v - s * 0.55],
          [u, v],
          [u + s * 0.45, v - s * 0.6],
          [u + s, v - s * 0.35],
        ],
        sk + 0.9 + u * 0.2,
        sk + 1.0 + u * 0.2,
        0.9,
        { pool: 0 },
      );
    }
    // the bridge over the river
    {
      const t = M.river[0] + 0.62;
      stroke(
        spline([
          [0.47, 0.645],
          [0.505, 0.6],
          [0.555, 0.592],
          [0.6, 0.62],
        ]),
        t,
        t + 0.18,
        1.4,
      );
      stroke(
        spline([
          [0.465, 0.62],
          [0.51, 0.585],
          [0.56, 0.578],
          [0.61, 0.6],
        ]),
        t + 0.08,
        t + 0.24,
        1.2,
      );
      stroke(
        spline([
          [0.49, 0.645],
          [0.515, 0.618],
          [0.54, 0.615],
          [0.565, 0.636],
        ]),
        t + 0.14,
        t + 0.28,
        1.0,
      );
      for (const u of [0.48, 0.5, 0.52, 0.54, 0.56, 0.58, 0.6])
        stroke(
          [
            [u, 0.59 + Math.abs(u - 0.54) * 0.4],
            [u + 0.004, 0.605 + Math.abs(u - 0.54) * 0.4],
          ],
          t + 0.2,
          t + 0.24,
          0.7,
          { pool: 0 },
        );
    }
    // reeds, and grasses in the foreground
    for (let i = 0; i < 30; i++) {
      const left = i < 20;
      const u = left ? 0.08 + R0() * 0.26 : 0.62 + R0() * 0.3;
      const v = 0.93 + R0() * 0.07;
      const h = 0.022 + R0() * 0.035;
      const lean = (R0() - 0.5) * 0.03;
      const t = sk + 1.0 + R0() * 0.5;
      stroke(
        [
          [u, v],
          [u + lean * 0.4, v - h * 0.6],
          [u + lean, v - h],
        ],
        t,
        t + 0.12,
        0.9,
        { pool: 0 },
      );
      if (R0() < 0.35)
        stroke(
          [
            [u + lean, v - h + 0.004],
            [u + lean * 1.05, v - h - 0.018],
          ],
          t + 0.1,
          t + 0.14,
          2.6,
          { pool: 0.2 },
        );
    }

    // ── the drop: the splash where it lands, the river it runs into ──
    {
      const [u, v] = RIVER[0];
      const t = M.splash;
      const [cx, cy] = P(u, v);
      const R2 = rng(5);
      gI.fillStyle = "rgb(255,0,0)";
      for (let i = 0; i < 22; i++) {
        const a = R2() * Math.PI * 2,
          d = (0.012 + R2() ** 2 * 0.05) * ppu;
        const rr = (0.002 + R2() * 0.005) * ppu * (1 - d / (0.07 * ppu));
        const x = cx + Math.cos(a) * d,
          y = cy + Math.sin(a) * d * 0.8;
        gI.beginPath();
        gI.arc(x, y, Math.max(1, rr), 0, Math.PI * 2);
        gI.fill();
        gT.fillStyle = `rgb(${tc(t + 0.02 + d / ppu)},255,255)`;
        gT.beginPath();
        gT.arc(x, y, Math.max(2, rr + 2), 0, Math.PI * 2);
        gT.fill();
      }
      gI.beginPath();
      gI.ellipse(cx, cy, 0.011 * ppu, 0.009 * ppu, 0.3, 0, Math.PI * 2);
      gI.fill();
      gT.fillStyle = `rgb(${tc(t)},255,255)`;
      gT.beginPath();
      gT.ellipse(cx, cy, 0.013 * ppu, 0.011 * ppu, 0.3, 0, Math.PI * 2);
      gT.fill();
    }
    const [r0, r1] = M.river;
    stroke(bankL, r0, r1, 1.7, { pool: 0.6, wob: 0.3 });
    stroke(bankR, r0 + 0.02, r1 + 0.02, 1.7, { pool: 0.6, wob: 0.3 });
    // ripples on the water, as the river passes
    for (let i = 4; i < RIVER.length - 2; i += 3) {
      const f = i / (RIVER.length - 1);
      const [u, v] = RIVER[i];
      const w = riverW(f) * (0.5 + R0() * 0.4);
      const t = lerp(r0, r1, f) + 0.06;
      stroke(
        [
          [u - w, v + 0.002],
          [u - w * 0.2, v - 0.002],
          [u + w * 0.5, v + 0.001],
        ],
        t,
        t + 0.06,
        0.8,
        { pool: 0 },
      );
    }
    // the hero: Mo, with a stick and a bundle, at the river's foot
    {
      const { u, v } = MO;
      const t = M.hop[0] + 0.06;
      const s = 0.05;
      const head = [];
      for (let i = 0; i <= 16; i++)
        head.push([
          u + Math.cos((i / 16) * Math.PI * 2) * s * 0.11,
          v - s * 0.92 + Math.sin((i / 16) * Math.PI * 2) * s * 0.1,
        ]);
      stroke(head, t, t + 0.06, 1.1, { pool: 0 });
      stroke(
        [
          [u - s * 0.06, v - s * 0.8],
          [u - s * 0.22, v - s * 0.05],
          [u + s * 0.2, v - s * 0.05],
          [u + s * 0.06, v - s * 0.8],
        ],
        t + 0.04,
        t + 0.12,
        1.2,
      );
      stroke(
        [
          [u + s * 0.3, v + s * 0.05],
          [u + s * 0.5, v - s * 0.95],
        ],
        t + 0.1,
        t + 0.15,
        1.0,
      );
      stroke(
        [
          [u + s * 0.45, v - s * 0.85],
          [u + s * 0.62, v - s * 0.82],
          [u + s * 0.6, v - s * 0.98],
          [u + s * 0.46, v - s * 0.92],
        ],
        t + 0.13,
        t + 0.18,
        0.9,
      );
    }
    // the hero's path: dots along the bank to the bridge, and on to the house
    {
      const [p0, p1] = M.path;
      const n = 30;
      const L = [0];
      for (let i = 1; i < PATH.length; i++)
        L.push(
          L[i - 1] +
            Math.hypot(
              PATH[i][0] - PATH[i - 1][0],
              (PATH[i][1] - PATH[i - 1][1]) * 1.38,
            ),
        );
      const tot = L.at(-1);
      for (let d = 0; d < n; d++) {
        const target = ((d + 0.5) / n) * tot;
        const i = L.findIndex((x) => x >= target);
        const a = PATH[Math.max(0, i - 1)],
          b = PATH[i];
        const f =
          (target - L[Math.max(0, i - 1)]) /
          Math.max(1e-6, L[i] - L[Math.max(0, i - 1)]);
        const u = lerp(a[0], b[0], f),
          v = lerp(a[1], b[1], f);
        const dir = [b[0] - a[0], b[1] - a[1]];
        const dl = Math.hypot(dir[0], dir[1]) || 1;
        const t = lerp(p0, p1, (d + 0.5) / n);
        stroke(
          [
            [u - (dir[0] / dl) * 0.005, v - (dir[1] / dl) * 0.004],
            [u + (dir[0] / dl) * 0.005, v + (dir[1] / dl) * 0.004],
          ],
          t,
          t + 0.02,
          1.9,
          { pool: 0.3, wob: 0 },
        );
      }
      // a cross at the house: home
      const { u, v, s } = HOUSE;
      stroke(
        [
          [u - s * 0.75, v + 0.035],
          [u - s * 0.55, v + 0.055],
        ],
        p1,
        p1 + 0.04,
        1.4,
        { pool: 0.2 },
      );
      stroke(
        [
          [u - s * 0.55, v + 0.035],
          [u - s * 0.75, v + 0.055],
        ],
        p1 + 0.04,
        p1 + 0.08,
        1.4,
        { pool: 0.2 },
      );
    }

    // ── the margin note, in a hand, in red ink; and its arrow to the river ──
    {
      const size = 0.078 * ppu;
      gI.font = `600 ${size}px Caveat, "Cormorant Garamond", cursive`;
      gT.font = gI.font;
      const note = String(text.note ?? "");
      const nw = gI.measureText(note).width;
      const [nx, ny] = [X(LAY.note.x), Y(LAY.note.y)];
      const rot = -0.045;
      gI.save();
      gT.save();
      for (const g of [gI, gT]) {
        g.translate(nx, ny);
        g.rotate(rot);
        g.textBaseline = "alphabetic";
      }
      gI.fillStyle = "rgb(0,255,0)";
      gI.fillText(note, 0, 0);
      // its ink arrives left to right, as it's written
      const gr = gT.createLinearGradient(0, 0, nw, 0);
      gr.addColorStop(0, `rgb(${tc(M.note[0])},255,255)`);
      gr.addColorStop(1, `rgb(${tc(M.note[1])},255,255)`);
      gT.fillStyle = gr;
      gT.lineWidth = 3;
      gT.strokeStyle = gr;
      gT.fillText(note, 0, 0);
      gT.strokeText(note, 0, 0);
      gI.restore();
      gT.restore();
      noteAt = [
        LAY.note.x,
        LAY.note.x + (nw / ppu) * Math.cos(rot),
        LAY.note.y - 0.02,
        rot,
      ];
      // the arrow, from the note's start, up and round to the river
      if (spread) arrowToRiver();
    }
    function arrowToRiver() {
      const toPic = (x, y) => [
        (x - PIC.x0) / (PIC.x1 - PIC.x0),
        (PIC.y1 - y) / (PIC.y1 - PIC.y0),
      ];
      const a0 = toPic(0.62, -0.755);
      const arrow = spline(
        [a0, [a0[0] - 0.05, a0[1] - 0.05], [0.455, 0.985], [0.465, 0.94]],
        14,
      );
      stroke(arrow, M.arrow[0], M.arrow[1], 1.5, { ch: 1, pool: 0.3 });
      const [eu, ev] = arrow.at(-1);
      stroke(
        [
          [eu - 0.018, ev + 0.012],
          [eu, ev],
          [eu + 0.016, ev + 0.018],
        ],
        M.arrow[1] - 0.02,
        M.arrow[1] + 0.04,
        1.5,
        { ch: 1, pool: 0.3 },
      );
    }

    // ── the left page: the story, in print, each word inking in as it's told ──
    {
      const ink = "rgb(0,0,255)";
      gI.fillStyle = ink;
      gI.textBaseline = "alphabetic";
      const L = LAY.text;
      const cx = (L.x0 + L.x1) / 2;
      // the story: paragraphs (a string, or a list of them)
      const paras = (Array.isArray(text.body) ? text.body : [text.body ?? ""])
        .slice(0, spread ? undefined : 1)
        .map((p) => String(p).split(/\s+/).filter(Boolean));
      const nWords = paras.reduce((a, p) => a + p.length, 0);
      const t0 = 0.3,
        t1 = 2.55;
      const at = (i) => lerp(t0, t1, i / Math.max(1, nWords));
      const put = (s, x, y, font, t, align = "left", ls = 0) => {
        for (const g of [gI, gT]) {
          g.font = font;
          g.textAlign = align;
          try {
            g.letterSpacing = `${ls}px`;
          } catch {}
        }
        gI.fillText(s, X(x), Y(y));
        gT.fillStyle = `rgb(${tc(t)},255,255)`;
        gT.fillText(s, X(x), Y(y));
      };
      const u = ppu; // px per unit
      // the chapter's head and title
      put(
        spread ? String(text.head ?? "").toUpperCase() : "",
        cx,
        0.8,
        `600 ${0.03 * u}px "Cormorant Garamond", Georgia, serif`,
        0.1,
        "center",
        0.012 * u,
      );
      put(
        String(text.title ?? ""),
        cx,
        LAY.title,
        `italic 500 ${0.115 * u}px "Cormorant Garamond", Georgia, serif`,
        0.18,
        "center",
      );
      put(
        spread ? "❦" : "",
        cx,
        0.51,
        `400 ${0.05 * u}px "Cormorant Garamond", Georgia, serif`,
        0.24,
        "center",
      );
      // the body, justified, with a drop cap three lines deep; later
      // paragraphs indented
      const size = 0.058 * u,
        lead = 0.081,
        indent = 0.06;
      const font = `500 ${size}px "Cormorant Garamond", Georgia, serif`;
      const first = paras[0]?.[0] ?? "";
      const capCh = first[0] ?? "";
      const capFont = `600 ${0.262 * u}px "Cormorant Garamond", Georgia, serif`;
      gI.font = capFont;
      const capW = gI.measureText(capCh).width / u + 0.022;
      gI.font = font;
      const space = gI.measureText(" ").width / u;
      const lines = []; // { words, x0, lim, last }
      let n = 0;
      paras.forEach((p, pi) => {
        const ws = pi ? p : [first.slice(1), ...p.slice(1)];
        let cur = [],
          w = 0;
        const lineBox = () => {
          const li = lines.length;
          const x0 =
            L.x0 +
            (pi === 0 && li < 3 ? capW : 0) +
            (pi > 0 && !cur.started ? indent : 0);
          return { x0, lim: L.x1 - x0 };
        };
        let sh = lineBox();
        cur.started = false;
        for (const wd of ws) {
          const ww = gI.measureText(wd).width / u;
          if (cur.length && w + space + ww > sh.lim) {
            lines.push({ words: cur, ...sh, last: false });
            cur = [];
            cur.started = true;
            w = 0;
            sh = lineBox();
          }
          cur.push({ wd, ww, i: n++ });
          w += (cur.length > 1 ? space : 0) + ww;
        }
        if (cur.length) lines.push({ words: cur, ...sh, last: true });
      });
      const y0 = LAY.body;
      put(capCh, L.x0, y0 - lead * 2 + 0.006, capFont, at(0) - 0.05);
      lines.forEach((ln, li) => {
        const sum = ln.words.reduce((a, b) => a + b.ww, 0);
        const gap =
          !ln.last && ln.words.length > 1
            ? (ln.lim - sum) / (ln.words.length - 1)
            : space;
        let x = ln.x0;
        for (const { wd, ww, i } of ln.words) {
          put(wd, x, y0 - li * lead, font, at(i));
          x += ww + gap;
        }
      });
      // the folios
      const fol = spread ? (text.folios ?? []) : [];
      put(
        String(fol[0] ?? ""),
        cx,
        -0.9,
        `500 ${0.034 * u}px "Cormorant Garamond", Georgia, serif`,
        0.1,
        "center",
      );
      put(
        String(fol[1] ?? ""),
        (PIC.x0 + PIC.x1) / 2,
        -0.9,
        `500 ${0.034 * u}px "Cormorant Garamond", Georgia, serif`,
        0.1,
        "center",
      );
    }

    const tex = (cv, mip) => {
      const t = new THREE.CanvasTexture(cv);
      t.colorSpace = THREE.NoColorSpace;
      t.generateMipmaps = mip;
      t.minFilter = mip ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
      t.anisotropy = 8;
      return t;
    };
    texT?.dispose();
    texI?.dispose();
    texW?.dispose();
    texT = tex(cT, false);
    texI = tex(cI, true);
    texW = tex(cW, true);
    for (const t of [texT, texI, texW]) R.renderer.initTexture(t);
    sheetU.tTime.value = texT;
    sheetU.tInk.value = texI;
    sheetU.tWash.value = texW;
  }

  S.load = async (R) => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(30, R.W / R.H, 0.05, 50);
    S.scene = scene;
    S.camera = camera;
    sheetU = {
      tTime: { value: null },
      tInk: { value: null },
      tWash: { value: null },
      uRect: { value: new THREE.Vector4(RECT.x0, RECT.y0, RECT.x1, RECT.y1) },
      uPic: { value: new THREE.Vector4(PIC.x0, PIC.y0, PIC.x1, PIC.y1) },
      uGutter: { value: LAY.gutter },
      uNow: { value: 0 },
      uSpan: { value: SPAN },
      uFold: { value: new THREE.Vector2(9, -9) },
      uDir: { value: new THREE.Vector2(0.8, -0.6) },
      uCurl: { value: 0.12 },
      uLight: { value: new THREE.Vector3(-0.5, 0.6, 0.62).normalize() },
    };
    sheet = new THREE.Mesh(
      new THREE.PlaneGeometry(4.8, 3.2, 240, 160),
      new THREE.ShaderMaterial({
        uniforms: sheetU,
        vertexShader: SHEET_VERT,
        fragmentShader: SHEET_FRAG,
        side: THREE.DoubleSide,
      }),
    );
    sheet.position.y = 0.05;
    sheet.frustumCulled = false;
    // the curl's shadow on what's under the page
    shade = new THREE.Mesh(
      new THREE.PlaneGeometry(9, 7),
      new THREE.ShaderMaterial({
        uniforms: sheetU,
        vertexShader:
          "varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
        fragmentShader: `uniform vec2 uFold, uDir; uniform float uCurl; varying vec2 vP;
          void main(){ float s = dot(vP - uFold, uDir); float a = s > 0.0 ? 0.55 * exp(-s / (uCurl * 2.2)) : 0.0; gl_FragColor = vec4(0.0, 0.0, 0.0, a); }`,
        transparent: true,
        depthWrite: false,
      }),
    );
    shade.position.z = -0.02;
    shade.renderOrder = -1;
    scene.add(shade, sheet);
    await idle();
  };

  /** The words: the page is drawn with them, ahead of its scene. */
  S.prime = async (R, text) => {
    const key = JSON.stringify([text, R.W, R.H, R.dpr, tall()]);
    if (key === made || !sheetU) return;
    made = key;
    built = text;
    // its faces (loaded here, with the words, not when the page is idle)
    await Promise.all(
      FACES.map((f) => document.fonts.load(f).catch(() => null)),
    );
    await idle();
    draw(R, text ?? {});
  };

  S.resize = (w, h) => {
    if (!S.camera) return;
    S.camera.aspect = w / h;
    S.camera.fov = tall() ? tallFov(30, w / h) : 30;
    S.camera.updateProjectionMatrix();
  };

  // the camera over the book: a little from below the page's foot, so a
  // falling drop falls down the screen; drifting slowly
  const TILT = THREE.MathUtils.degToRad(17);
  function cameraAt(t) {
    const c = S.camera;
    const u = ease.inOut(span(t, 0, 4.8));
    const D = lerp(3.78, 3.62, u);
    c.position.set(
      lerp(0.05, -0.04, u),
      -D * Math.sin(TILT) + lerp(0.02, 0, u),
      D * Math.cos(TILT),
    );
    c.up.set(0, 1, 0);
    c.lookAt(lerp(0.05, -0.02, u), 0.02, 0);
    c.updateMatrixWorld();
  }
  const W = (u, v, z = 0) => {
    const [x, y] = pic(u, v);
    return new THREE.Vector3(x, y, z);
  };

  S.enter = (R, seg) => {
    if (built !== seg.text || !texT) {
      made = "";
      S.prime(R, seg.text);
      draw(R, seg.text ?? {});
    }
    cameraAt(0);
    S.scene.add(R.blob.group);
    const B = R.blob;
    from = R.blobAtScreen(S.camera, 2.6).clone();
    fromR = B.radius;
    B.form = "orb";
    B.sun = 0;
    B.ink = 0;
    B.drop = 0;
    B.glow = 0;
    B.ringOn = 0;
    B.key(new THREE.Vector3(-0.5, 0.6, 0.6), new THREE.Color(0.3, 0.26, 0.2));
    river.length = 0;
    for (const [u, v] of RIVER) river.push(W(u, v));
    path.length = 0;
    for (const [u, v] of PATH) path.push(W(u, v));
    sheetU.uFold.value.set(9, -9);
    window.Mood?.set({ energy: 0.45, hue: 38, ease: 0.8 });
    R.say(seg.words, {
      lead: seg.lead,
      ink: true,
      side: "right",
      y: R.H * 0.075,
      phone: { x: R.W / 2, y: 46 }, // over the picture, where the drop falls from
      hold: 3300,
    });
    // the story, for reading
    sr = document.createElement("div");
    sr.className = "reel-sr";
    const x = seg.text ?? {};
    sr.innerHTML = `<p>${esc(x.head)}: ${esc(x.title)}</p>${[]
      .concat(x.body ?? [])
      .map((p) => `<p>${esc(p)}</p>`)
      .join("")}<p>${esc(x.note)}</p>`;
    R.ui.append(sr);
  };

  const bp = new THREE.Vector3(),
    q = new THREE.Vector3(),
    up = new THREE.Vector3(0, 0, 1);
  const along = (pts, f, out) => {
    const n = pts.length - 1;
    const x = clamp(f) * n;
    const i = Math.min(n - 1, Math.floor(x));
    return out.lerpVectors(pts[i], pts[i + 1], x - i);
  };
  S.update = (t, _dt, R, seg) => {
    cameraAt(t);
    sheetU.uNow.value = t;
    const B = R.blob;
    const cam = S.camera;
    const src = river[0];
    const z0 = 0.012; // a bead of ink sits on the page
    let r = 0.016;
    if (t < M.drop) {
      // the blob darkens into a drop, over where the river starts
      const u = ease.inOut(span(t, 0.05, M.drop));
      q.set(src.x, src.y + 0.02, 0.55);
      bp.lerpVectors(from, q, u);
      bp.z += Math.sin(Math.PI * u) * 0.25;
      r = lerp(fromR, 0.03, u);
      B.ink = k(t, 0.08, 0.42);
      B.drop = k(t, 0.2, M.drop);
      B.hue = Math.round(lerp(262, 30, k(t, 0, 0.3)));
    } else if (t < M.splash) {
      // it falls: slowly, then fast, stretching
      const u = span(t, M.drop, M.splash);
      const e = u * u;
      bp.set(src.x, src.y + 0.02 * (1 - e), lerp(0.55, z0, e));
      r = lerp(0.03, 0.022, u);
      B.ink = 1;
      B.drop = 1;
    } else {
      B.drop = 1 - k(t, M.splash, M.splash + 0.12);
      B.ink = 1;
      if (!seg.splashed) {
        seg.splashed = true;
        B.squash(0.62, up);
        R.aberrate(0.0009);
      }
      if (t < M.river[1]) {
        // a bead running down the river, drawing it
        along(
          river,
          ease.inOut(span(t, M.river[0], M.river[1])) * 0.98 + 0.01,
          bp,
        );
        bp.z = z0;
        r = lerp(0.014, 0.019, span(t, M.river[0], M.river[1]));
      } else if (t < M.hop[1]) {
        const u = ease.inOut(span(t, ...M.hop));
        const a = river.at(-1),
          b = W(MO.u + 0.02, MO.v - 0.06);
        bp.lerpVectors(a, b, u);
        bp.z = z0 + Math.sin(Math.PI * u) * 0.12;
      } else if (t < M.path[1]) {
        along(path, span(t, ...M.path), bp);
        bp.z =
          z0 + Math.abs(Math.sin(span(t, ...M.path) * Math.PI * 15)) * 0.02;
        r = 0.016;
      } else if (t < M.note[1]) {
        // up to the note, and along it as it's written
        const [x0, x1, y, rot] = noteAt ?? [0.66, 1.2, -0.88, 0];
        if (t < M.note[0]) {
          const u = ease.inOut(span(t, M.path[1], M.note[0]));
          bp.lerpVectors(path.at(-1), q.set(x0, y + 0.04, z0), u);
          bp.z = z0 + Math.sin(Math.PI * u) * 0.2;
        } else {
          const f = span(t, ...M.note);
          const x = lerp(x0, x1, f);
          bp.set(
            x,
            y + 0.035 + (x - x0) * Math.tan(rot) + Math.sin(f * 40) * 0.012,
            z0 + 0.01,
          );
        }
        r = 0.015;
      } else {
        // it lifts off the page, warming, and is the blob again
        const [, x1, y] = noteAt ?? [0, 1.2, -0.88];
        const u = ease.inOut(span(t, M.note[1], 4.05));
        q.set(x1 + 0.12, y + 0.18, 0.5);
        lifted.set(x1, y + 0.035, z0);
        bp.lerpVectors(lifted, q, u);
        bp.z += Math.sin(Math.PI * u) * 0.1;
        r = lerp(0.015, 0.05, u);
        B.ink = 1 - k(t, M.lift[0], M.lift[1]);
        B.drop = 0;
        B.hue = 34;
        B.glow = 0.3 * k(t, M.lift[0] + 0.2, M.lift[1]);
      }
    }
    B.form = B.ink > 0.5 ? "orb" : "blob";
    B.group.position.copy(bp);
    B.radius = r;
    // the page turns over: the cut into the next scene curls it away from
    // its corner (the next scene is under it)
    const cut = R.cut;
    if (cut && cut.t0 >= seg.start + seg.dur - 1e-3 && cut.mode === "over") {
      const kk = ease.inOut(clamp((R.now - cut.t0) / cut.dur));
      const D = sheetU.uDir.value;
      // from just past the corner to past the opposite one
      const c0 = new THREE.Vector2(...LAY.corner),
        travel = LAY.turn;
      sheetU.uFold.value.set(
        c0.x - D.x * travel * kk,
        c0.y - D.y * travel * kk,
      );
      sheetU.uCurl.value = lerp(0.1, 0.26, kk);
      if (sr) {
        sr.remove();
        sr = null;
      }
    }
    void cam;
  };

  S.exit = () => {
    sr?.remove();
    sr = null;
    sheetU.uFold.value.set(9, -9);
  };
  return S;
}

// ─── The sheet: the spread, and the page turning over ───
const SHEET_VERT = /* glsl */ `
uniform vec2 uFold, uDir;
uniform float uCurl;
varying vec2 vP;
varying vec3 vN;
varying float vLift;
void main() {
  vec2 p = position.xy;
  vP = p;
  vec3 pos = vec3(p, 0.0);
  vec3 n = vec3(0.0, 0.0, 1.0);
  float s = dot(p - uFold, uDir);
  vLift = 0.0;
  if (s > 0.0) {
    float r = uCurl;
    float th = s / r;
    vec2 base = p - uDir * s;
    if (th < 3.14159265) {
      pos.xy = base + uDir * r * sin(th);
      pos.z = r * (1.0 - cos(th));
      n = vec3(-uDir * sin(th), cos(th));
    } else {
      pos.xy = base - uDir * (s - 3.14159265 * r);
      pos.z = 2.0 * r;
      n = vec3(0.0, 0.0, -1.0);
    }
    vLift = clamp(th / 3.14159265, 0.0, 1.0);
  }
  vN = normalize(normalMatrix * n);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
}`;

const SHEET_FRAG = /* glsl */ `
uniform sampler2D tTime, tInk, tWash;
uniform vec4 uRect, uPic;
uniform float uNow, uSpan, uCurl, uGutter;
uniform vec2 uFold, uDir;
uniform vec3 uLight;
varying vec2 vP;
varying vec3 vN;
varying float vLift;
float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), u.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), u.x), u.y);
}
// paper fibre: long thin streaks at a few angles, and a fine tooth
float fibre(vec2 p) {
  float f = 0.0;
  f += vnoise(mat2(0.94, 0.34, -0.34, 0.94) * p * vec2(30.0, 340.0));
  f += vnoise(mat2(0.5, -0.87, 0.87, 0.5) * p * vec2(36.0, 400.0));
  f += vnoise(mat2(0.1, 0.99, -0.99, 0.1) * p * vec2(28.0, 300.0));
  return f / 3.0;
}
void main() {
  vec2 uv = (vP - uRect.xy) / (uRect.zw - uRect.xy);
  bool inTex = uv.x > 0.0 && uv.x < 1.0 && uv.y > 0.0 && uv.y < 1.0;
  float fb = fibre(vP);
  float tooth = vnoise(vP * 380.0);
  float mott = vnoise(vP * 3.0) * 0.6 + vnoise(vP * 9.0) * 0.4;
  // the paper: warm cream, a little mottled, darker toward the gutter
  vec3 paper = vec3(0.86, 0.79, 0.64) * (0.97 + 0.04 * mott) * (0.985 + 0.03 * fb) * (0.99 + 0.02 * tooth);
  float gx = abs(vP.x - uGutter);
  float gutter = 1.0 - 0.3 * exp(-gx / 0.035) - 0.12 * exp(-gx / 0.22);
  // the page's own curve: the light catching it, by the gutter
  paper *= gutter * (1.0 + 0.04 * smoothstep(0.05, 0.6, gx) * (1.0 - smoothstep(0.6, 1.6, gx)));
  vec3 col = paper;
  if (gl_FrontFacing && inTex) {
    vec4 T = texture2D(tTime, uv);
    vec4 I = texture2D(tInk, uv);
    // washes: soak out from where they're laid; granulate; darker edges
    float wa = uNow - T.g * uSpan;
    vec4 Wc = texture2D(tWash, uv);
    float Wb = textureLod(tWash, uv, 3.5).a;
    float soakN = vnoise(vP * 14.0) - 0.5;
    float soak = smoothstep(0.0, 0.55, wa + soakN * 0.35) * step(T.g, 0.995);
    float wetFront = exp(-pow((wa + soakN * 0.35 - 0.12) / 0.1, 2.0)) * soak;
    float gran = vnoise(vP * 260.0) * 0.6 + vnoise(vP * 80.0) * 0.4;
    float amt = Wc.a * soak * (0.72 + 0.42 * gran) * (0.9 + 0.2 * mott);
    // the picture has no frame: its washes fade out raggedly toward its edges
    vec2 e2 = min(vP - uPic.xy, uPic.zw - vP);
    float ed = min(e2.x, e2.y) + (vnoise(vP * 6.0) - 0.5) * 0.1 + (vnoise(vP * 21.0) - 0.5) * 0.035;
    float vig = smoothstep(0.0, 0.07, ed);
    float edge = (clamp(Wc.a - Wb, 0.0, 1.0) * 1.4 * vig + exp(-pow((ed - 0.012) / 0.012, 2.0)) * Wc.a * 0.7) * soak;
    amt *= vig;
    vec3 pig = Wc.a > 0.001 ? Wc.rgb : vec3(1.0);
    pig = pig * pig; // to linear-ish transmittance
    col *= mix(vec3(1.0), pig, clamp(amt + edge * 0.6 + wetFront * Wc.a * 0.3, 0.0, 1.0));
    // the pens: black ink (R) and the red pen (G)
    float age = uNow - T.r * uSpan + (fb - 0.5) * 0.04;
    float on = smoothstep(0.0, 0.035, age) * step(T.r, 0.995);
    float wet = exp(-max(age, 0.0) * 2.2);
    vec4 Ib = textureLod(tInk, uv, 1.4);
    float bleed = smoothstep(0.0, 0.5, age) * (0.4 + 0.9 * fb) * 0.55;
    float black = clamp(max(I.r, Ib.r * bleed) + Ib.r * 0.25 * smoothstep(0.5, 1.0, Ib.r), 0.0, 1.0) * on;
    float red = clamp(max(I.g, Ib.g * bleed * 0.8), 0.0, 1.0) * on;
    float dry = mix(1.0, 0.84, smoothstep(0.15, 1.2, age));
    col *= mix(vec3(1.0), vec3(0.075, 0.06, 0.055) * (1.0 - 0.4 * wet), black * dry);
    col *= mix(vec3(1.0), vec3(0.62, 0.16, 0.1), red * dry * 0.92);
    // print: crisp, a little uneven, as off a press
    float pr = I.b * smoothstep(0.0, 0.14, uNow - T.r * uSpan) * (0.86 + 0.14 * tooth);
    col *= mix(vec3(1.0), vec3(0.11, 0.09, 0.08), pr);
  }
  if (!gl_FrontFacing) {
    // the back of the page: the ink showing faintly through
    col = paper * 1.02;
    if (inTex) {
      vec4 I = texture2D(tInk, uv);
      col *= 1.0 - 0.1 * clamp(I.r + I.b, 0.0, 1.0);
    }
  }
  // light on the page as it turns
  vec3 n = normalize(vN) * (gl_FrontFacing ? 1.0 : -1.0);
  float lit = 0.82 + 0.18 * dot(n, normalize(uLight)) / 0.9;
  col *= mix(1.0, lit, smoothstep(0.0, 0.05, vLift));
  // the curl's shadow on the page under it
  float s = dot(vP - uFold, uDir);
  if (gl_FrontFacing && s < 0.0) col *= 1.0 - 0.28 * exp(s / (uCurl * 0.9)) * step(-6.0, s);
  gl_FragColor = vec4(col, 1.0);
}`;
