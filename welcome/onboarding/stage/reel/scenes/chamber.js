// The flurry's fifth flash, "argues.": an agent that takes the other side,
// so your case gets tested. The chamber is a Gothic Revival engraving, as
// the illustrated papers drew parliament: looking down the aisle between
// tiered benches, pointed windows and tracery, a ribbed vault, the
// Speaker's canopy at the far end. Black ink on cream paper, cross-hatched
// by the light from the windows on the left, with a wash of the benches'
// green and the red of the lines on the floor.
//
// No panel: the scene carries it. The blob stands at the dispatch box and
// argues the other side; with each of its three objections it lunges, and a
// part of the far bench rises to its feet, papers waving. Then everyone
// sits for the division.
//
// All 2D: the plate is engraved once, in code, into textures (the ink, the
// washes, the light; and the members of each part of the far bench on
// their feet, in a layer of their own so they can rise), and one shader
// prints it. The camera only pushes in, slowly.
import * as THREE from "three";
import { canvas2d, clamp, ease, idle, rng, span, tall } from "../kit.js";
import { flatStage, HEAD } from "./flat.js";

// when the agent tables each objection; then the division
// the choreography's length (s): it's stretched to the flash's
const LEN = 1.6;
const POINTS = [0.3, 0.54, 0.78];
const DIVIDE = 1.04;

// The chamber, in metres: the aisle's half width, the tiers, the benches'
// reach (depth in front of the camera), the walls and the vault.
const AISLE = 1.25,
  TIER = 0.75,
  STEP = 0.32,
  TIERS = 4;
const NEAR = 2.3,
  FAR = 15,
  END = 16.2;
const WALL = AISLE + TIERS * TIER + 0.35;
const VAULT = 10;
// which part of the far (right) bench a member belongs to, by depth
const PART = (D) => (D < 5.6 ? 0 : D < 9.6 ? 1 : 2);

const FRAG = /* glsl */ `${HEAD}
uniform sampler2D tA, tB, tL;
uniform vec3 uUp;
uniform float uPush;
void main() {
  vec2 q0 = gl_FragCoord.xy / uDpr;
  // a slow push in, toward the far end
  vec2 c = uRes * vec2(0.5, 0.62);
  vec2 q = (q0 - c) * (1.0 - uPush * 0.035) + c;
  vec2 uv = q / uRes;
  // the paper: cream, with a little tooth and foxing
  vec3 paper = vec3(0.95, 0.92, 0.84) * (0.95 + 0.06 * fbm(q * 0.015)) - vec3(0.02) * vnoise(q * 0.9);
  vec4 A = texture2D(tA, uv);
  float light = texture2D(tL, uv).r;
  vec3 col = paper;
  // the washes: the benches' green, mottled as watercolour is; the red lines
  float mott = 0.75 + 0.35 * vnoise(q * 0.025) + 0.1 * vnoise(q * 0.2);
  col = mix(col, vec3(0.36, 0.52, 0.4), A.g * 0.55 * mott);
  col = mix(col, vec3(0.68, 0.16, 0.12), A.b * 0.85);
  // the window light, warming the paper and thinning the ink it falls on
  col += vec3(1.0, 0.86, 0.6) * light * 0.07;
  vec3 inkc = vec3(0.12, 0.1, 0.09);
  col = mix(col, inkc, A.r * (1.0 - light * 0.2));
  // the far bench's members on their feet, each part as it rises
  for (int i = 0; i < 3; i++) {
    float up = i == 0 ? uUp.x : i == 1 ? uUp.y : uUp.z;
    if (up <= 0.0) continue;
    vec2 at = uv + vec2(0.0, (1.0 - up) * 10.0 / uRes.y);
    vec4 b = texture2D(tB, at);
    float m = i == 0 ? b.r : i == 1 ? b.g : b.b;
    float a = clamp(up * 2.0, 0.0, 1.0);
    col = mix(col, paper, smoothstep(0.3, 0.45, m) * a);
    col = mix(col, inkc, smoothstep(0.6, 0.95, m) * a);
  }
  vec2 v = q0 / uRes;
  col *= 0.86 + 0.16 * exp(-dot(v - 0.5, v - 0.5) * 2.4);
  gl_FragColor = vec4(col, 1.0);
}`;

/** The engraver: draws the chamber in perspective onto canvases, as tones
 * of hatching: the ink, the green and red washes, the light; and each part
 * of the far bench on its feet, in a layer of its own. */
function engrave(R) {
  const W = R.W,
    H = R.H,
    dpr = R.dpr;
  const S = H / 800;
  const make = () => {
    const [cv, g] = canvas2d(Math.round(W * dpr), Math.round(H * dpr));
    g.scale(dpr, dpr);
    g.fillStyle = "#000";
    g.fillRect(0, 0, W, H);
    g.lineCap = "round";
    g.lineJoin = "round";
    return { cv, g };
  };
  const ink = make(),
    green = make(),
    red = make(),
    parts = [make(), make(), make()];
  const [lcv, lg] = canvas2d(Math.round(W / 2), Math.round(H / 2));
  lg.scale(0.5, 0.5);

  // the camera: a little left of the aisle, at standing height
  const CX = -0.35,
    CH = 2.15,
    f = 0.95 * H,
    X0 = 0.5 * W,
    Y0 = (tall() ? 0.47 : 0.36) * H; // (on a phone, under the word)
  const P = (x, y, D) => [X0 + (f * (x - CX)) / D, Y0 - (f * (y - CH)) / D];
  const path = (pts) => {
    const p = new Path2D();
    for (const [i, [x, y]] of pts.entries())
      i ? p.lineTo(x, y) : p.moveTo(x, y);
    p.closePath();
    return p;
  };
  const r = rng(41);

  // What's being drawn into: the plate (null), or one part's layer, where
  // everything but that part's members on their feet is drawn blank, so
  // what's in front of them still hides them.
  let into = null;
  const gOf = () => (into == null ? ink.g : parts[into].g);

  /** Hatching inside a shape, at a tone (0 light .. 1 dark), its lines at
   * an angle, crossed when it's dark: thin engraved lines, a little uneven.
   * The shape is blanked first, so it hides what's behind it. */
  function hatch(p, pts, tone, a) {
    const g = gOf();
    g.fillStyle = "#000";
    g.fill(p);
    if (into != null || tone <= 0.04) return;
    // an engraving's darks are deep: push every tone a little darker
    tone = Math.min(1, tone * 1.22 + 0.06);
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity;
    for (const [x, y] of pts) {
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
    x0 = Math.max(x0, -20);
    y0 = Math.max(y0, -20);
    x1 = Math.min(x1, W + 20);
    y1 = Math.min(y1, H + 20);
    if (x1 <= x0 || y1 <= y0) return;
    g.save();
    g.clip(p);
    g.strokeStyle = "#fff";
    const sets = tone > 0.5 ? [a, a + 1.15] : [a];
    sets.forEach((ang, n) => {
      const tt = n ? (tone - 0.5) * 2 : Math.min(1, tone * 1.6);
      const sp = (7.5 - 5 * tt) * S;
      g.lineWidth = (0.6 + 0.65 * tt) * S;
      const cx = (x0 + x1) / 2,
        cy = (y0 + y1) / 2;
      const R2 = Math.hypot(x1 - x0, y1 - y0) / 2 + sp;
      const dx = Math.cos(ang),
        dy = Math.sin(ang);
      g.beginPath();
      for (let o = -R2; o <= R2; o += sp) {
        const ox = cx - dy * o,
          oy = cy + dx * o;
        const j = (r() - 0.5) * 0.6 * S;
        g.moveTo(ox - dx * R2 + j, oy - dy * R2);
        g.lineTo(ox + dx * R2 - j, oy + dy * R2 + j);
      }
      g.stroke();
    });
    g.restore();
  }
  /** A face: hatched at a tone, outlined; washed green by `wash`. */
  function face(pts, tone, a, wash = 0) {
    const p = path(pts);
    hatch(p, pts, tone, a);
    if (into != null) return;
    ink.g.strokeStyle = "#fff";
    ink.g.lineWidth = 1.4 * S;
    ink.g.stroke(p);
    const v = Math.round(255 * wash);
    green.g.fillStyle = `rgb(${v},${v},${v})`;
    green.g.fill(p);
  }
  /** A line of ink through points. */
  function line(pts, w = 1, color = "#fff") {
    if (into != null) return;
    const g = ink.g;
    g.strokeStyle = color;
    g.lineWidth = w * S;
    g.beginPath();
    for (const [i, [x, y]] of pts.entries())
      i ? g.lineTo(x, y) : g.moveTo(x, y);
    g.stroke();
  }
  /** A pointed (Gothic) arch over a span, its sides rising to `yt` and
   * meeting at `apex`, in a plane given by `to(u, y)`. */
  const arch = (u0, u1, yb, yt, apex, to, n = 10) => {
    const w = u1 - u0;
    const side = (t) => yt + (apex - yt) * Math.sin((t * Math.PI) / 2) ** 0.7;
    const pts = [to(u0, yb)];
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      pts.push(to(u0 + (w / 2) * Math.sin((t * Math.PI) / 2), side(t)));
    }
    for (let i = n; i >= 0; i--) {
      const t = i / n;
      pts.push(to(u1 - (w / 2) * Math.sin((t * Math.PI) / 2), side(t)));
    }
    pts.push(to(u1, yb));
    return pts;
  };

  /** A member: a bust in the engraver's manner, on a seat (world x, base
   * y, depth D), seated or on its feet (some with an arm up, a paper in
   * hand). Where it isn't drawn, it's blank, so it still hides. */
  function member(x, y, D, s, standing, seed) {
    const q = rng(seed);
    const sc = f / D;
    const [bx, by] = P(x, y + (standing ? 0.34 : 0), D);
    const hh = (standing ? 0.98 : 0.8) * sc,
      hw = (0.21 + q() * 0.03) * sc,
      hr = 0.105 * sc;
    const lean = standing ? -s * 0.06 * sc : 0;
    const top = by - hh;
    const bp = path([
      [bx - hw * 1.05, by + 2],
      [bx - hw * 1.1, top + hr * 2.6],
      [bx - hw * 0.75 + lean, top + hr * 2.05],
      [bx + hw * 0.75 + lean, top + hr * 2.05],
      [bx + hw * 1.1, top + hr * 2.6],
      [bx + hw * 1.05, by + 2],
    ]);
    const head = new Path2D();
    head.ellipse(bx + lean, top + hr, hr * 0.85, hr, 0, 0, Math.PI * 2);
    const g = gOf();
    const draw = into == null ? !standing : into === PART(D) && standing;
    // a figure is plain paper: no wash of the bench behind it
    if (into == null && !standing) {
      green.g.fillStyle = "#000";
      green.g.fill(bp);
      green.g.fill(head);
    }
    if (!draw) {
      if (into != null || !standing) {
        g.fillStyle = "#000";
        g.fill(bp);
        g.fill(head);
      }
      return;
    }
    // in a part's layer: fill is half, ink is full
    const fillV = into == null ? "#000" : "#808080";
    g.fillStyle = fillV;
    g.fill(bp);
    g.fill(head);
    g.strokeStyle = "#fff";
    // shade on the side away from the windows
    g.save();
    g.clip(bp);
    g.lineWidth = 0.6 * S;
    g.beginPath();
    for (let i = -8; i < 10; i++) {
      const xx = bx + hw * i * 0.12;
      g.moveTo(xx, top + hr * 2);
      g.lineTo(xx - hw * 0.15, by);
    }
    g.stroke();
    g.lineWidth = 0.8 * S;
    g.beginPath();
    for (let i = 0; i < 8; i++) {
      const yy = top + hr * 2.4 + i * hr * 0.55;
      g.moveTo(bx + hw * 0.2, yy);
      g.lineTo(bx + hw * 1.2, yy + hr * 0.3);
    }
    g.stroke();
    g.restore();
    g.lineWidth = 1.1 * S;
    g.stroke(bp);
    g.stroke(head);
    // a collar
    g.lineWidth = 0.8 * S;
    g.beginPath();
    g.moveTo(bx - hw * 0.35 + lean, top + hr * 2.1);
    g.lineTo(bx + lean, top + hr * 3.1);
    g.lineTo(bx + hw * 0.35 + lean, top + hr * 2.1);
    g.stroke();
    // hair, on most
    if (q() < 0.6) {
      g.save();
      g.clip(head);
      g.beginPath();
      for (let i = -4; i <= 4; i++) {
        g.moveTo(bx + lean + i * hr * 0.25, top - hr);
        g.lineTo(bx + lean + i * hr * 0.25 + hr * 0.4, top + hr * 0.75);
      }
      g.stroke();
      g.restore();
    }
    if (standing && q() < 0.7) {
      // an arm up, the order paper in its hand
      const ax = bx - s * hw * 0.9 + lean,
        ay = top + hr * 2.4;
      const hx = ax - s * hw * 0.4,
        hy = top - hr * 1.6;
      g.lineWidth = Math.max(1, 0.011 * sc);
      g.beginPath();
      g.moveTo(ax, ay);
      g.lineTo(hx, hy);
      g.stroke();
      g.fillStyle = fillV;
      g.fillRect(hx - hr * 0.7, hy - hr * 1.5, hr * 1.4, hr * 1.5);
      g.lineWidth = 0.9 * S;
      g.strokeRect(hx - hr * 0.7, hy - hr * 1.5, hr * 1.4, hr * 1.5);
      // a line or two of print on it
      g.beginPath();
      for (let i = 1; i < 4; i++) {
        g.moveTo(hx - hr * 0.5, hy - hr * 1.5 + i * hr * 0.35);
        g.lineTo(hx + hr * 0.5, hy - hr * 1.5 + i * hr * 0.35);
      }
      g.stroke();
    }
  }

  /** One side's benches, outer tier first, each with its members. */
  function side(s) {
    const rs = rng(s > 0 ? 71 : 37);
    for (let i = TIERS - 1; i >= 0; i--) {
      const h = i * STEP;
      const x0 = s * (AISLE + i * TIER);
      const xb = x0 + s * (TIER - 0.12);
      const lit = s > 0; // the far bench faces the windows
      // the step, the back, its rail
      face(
        [
          P(x0, h, NEAR),
          P(x0 + s * TIER, h, NEAR),
          P(x0 + s * TIER, h, FAR),
          P(x0, h, FAR),
        ],
        0.3,
        0.1,
      );
      face(
        [
          P(xb, h + 0.42, NEAR),
          P(xb, h + 1.02, NEAR),
          P(xb, h + 1.02, FAR),
          P(xb, h + 0.42, FAR),
        ],
        lit ? 0.35 : 0.6,
        lit ? 1.5 : 1.25,
        1,
      );
      line([P(xb, h + 1.04, NEAR), P(xb, h + 1.04, FAR)], 1.8);
      // its members, far to near
      for (let D = FAR - 0.5; D > NEAR + 0.2; D -= 0.6) {
        if (rs() < 0.12) continue;
        const d = D + (rs() - 0.5) * 0.12;
        const x = x0 + s * (0.36 + (rs() - 0.5) * 0.06);
        const seed = Math.floor(d * 100) + i * 7919 + (s > 0 ? 1 : 0);
        member(x, h + 0.42, d, s, false, seed);
        if (s > 0) member(x, h + 0.42, d, s, true, seed);
      }
      // the seat, and its front
      face(
        [
          P(x0 + s * 0.06, h + 0.42, NEAR),
          P(x0 + s * 0.5, h + 0.42, NEAR),
          P(x0 + s * 0.5, h + 0.42, FAR),
          P(x0 + s * 0.06, h + 0.42, FAR),
        ],
        0.2,
        0.05,
        0.8,
      );
      face(
        [
          P(x0 + s * 0.06, h, NEAR),
          P(x0 + s * 0.06, h + 0.42, NEAR),
          P(x0 + s * 0.06, h + 0.42, FAR),
          P(x0 + s * 0.06, h, FAR),
        ],
        lit ? 0.45 : 0.75,
        lit ? 1.55 : 1.3,
      );
      // the riser below it
      if (i > 0)
        face(
          [
            P(x0, h - STEP, NEAR),
            P(x0, h, NEAR),
            P(x0, h, FAR),
            P(x0, h - STEP, FAR),
          ],
          lit ? 0.5 : 0.8,
          1.4,
        );
    }
  }

  // ── the vault, its ribs catching the light ──
  face(
    [
      P(-WALL, VAULT, NEAR),
      P(WALL, VAULT, NEAR),
      P(WALL, VAULT, END),
      P(-WALL, VAULT, END),
    ],
    0.88,
    0.05,
  );
  for (let D = NEAR + 0.6; D < END; D += 2.4) {
    const pts = [];
    for (let i = 0; i <= 16; i++) {
      const t = i / 16;
      pts.push(
        P(
          -WALL + 2 * WALL * t,
          VAULT - 1.6 * (1 - Math.sin(Math.PI * t) ** 0.6),
          D,
        ),
      );
    }
    line(pts, 3.2 * (6 / D), "#000");
    line(pts, 0.9);
  }

  // ── the end wall: the great window, the Speaker's canopy ──
  const endPlane = (x, y) => P(x, y, END);
  face(
    [
      endPlane(-WALL, 0),
      endPlane(WALL, 0),
      endPlane(WALL, VAULT),
      endPlane(-WALL, VAULT),
    ],
    0.5,
    1.3,
  );
  face(arch(-1.7, 1.7, 4.2, 7.6, 9.4, endPlane, 14), 0.06, 0.2);
  for (const u of [-1.7, -0.57, 0.57]) {
    const l = arch(u + 0.08, u + 1.05, 4.4, 6.9, 7.7, endPlane, 8);
    line([...l, l[0]], 0.9);
  }
  {
    const rose = [];
    for (let i = 0; i <= 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      rose.push(endPlane(Math.cos(a) * 0.55, 8.35 + Math.sin(a) * 0.55));
    }
    line(rose, 0.9);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI;
      line(
        [
          endPlane(Math.cos(a) * 0.55, 8.35 + Math.sin(a) * 0.55),
          endPlane(-Math.cos(a) * 0.55, 8.35 - Math.sin(a) * 0.55),
        ],
        0.6,
      );
    }
  }
  face(
    [
      endPlane(-0.95, 0),
      endPlane(0.95, 0),
      endPlane(0.95, 3.3),
      endPlane(-0.95, 3.3),
    ],
    0.78,
    1.1,
  );
  for (const u of [-0.95, -0.32, 0.32, 0.95])
    face(
      [endPlane(u - 0.14, 3.3), endPlane(u + 0.14, 3.3), endPlane(u, 4.5)],
      0.6,
      0.9,
    );
  face(arch(-0.5, 0.5, 0.9, 2.2, 2.9, endPlane, 8), 0.3, 0.2);

  // ── the side walls: panelling, then stone and tall lancet windows ──
  for (const s of [-1, 1]) {
    const wp = (D, y) => P(s * WALL, y, D);
    // the light comes from the left: the left wall is in its own shadow
    face(
      [wp(NEAR, 0), wp(END, 0), wp(END, 3.1), wp(NEAR, 3.1)],
      s < 0 ? 0.7 : 0.55,
      s < 0 ? 1.45 : 1.7,
    );
    for (let D = NEAR; D < END; D += 0.9) line([wp(D, 0.3), wp(D, 2.9)], 0.7);
    line([wp(NEAR, 3.1), wp(END, 3.1)], 1.6);
    face(
      [wp(NEAR, 3.1), wp(END, 3.1), wp(END, VAULT), wp(NEAR, VAULT)],
      s < 0 ? 0.62 : 0.42,
      s < 0 ? 0.15 : -0.15,
    );
    for (let y = 3.7; y < VAULT; y += 0.62)
      line([wp(NEAR, y), wp(END, y)], 0.45);
    for (let D = NEAR + 1.2; D < END - 0.8; D += 2.4) {
      face(arch(D - 0.55, D + 0.55, 4.3, 7.0, 8.3, wp, 10), 0.05, 0.3);
      line([wp(D, 4.3), wp(D, 7.6)], 0.9);
      line([wp(D - 0.55, 6.0), wp(D + 0.55, 6.0)], 0.6);
      // the light the left windows let in, falling across the room
      if (s < 0) {
        const a0 = P(-WALL, 5.8, D),
          a1 = P(-WALL, 5.8, D + 0.3),
          b0 = P(0.6, 0, D + 1.4),
          b1 = P(1.6, 0, D + 1.9);
        lg.fillStyle = "rgba(255,255,255,0.4)";
        lg.fill(path([a0, a1, b1, b0]));
      }
    }
  }

  // ── the floor, and the aisle's two red lines ──
  face(
    [P(-WALL, 0, NEAR), P(WALL, 0, NEAR), P(WALL, 0, END), P(-WALL, 0, END)],
    0.32,
    0.02,
  );
  for (const x of [-0.95, 0.95]) {
    red.g.fillStyle = "#fff";
    red.g.fill(
      path([
        P(x - 0.03, 0, NEAR),
        P(x + 0.03, 0, NEAR),
        P(x + 0.03, 0, FAR),
        P(x - 0.03, 0, FAR),
      ]),
    );
  }

  // ── the table, its dispatch boxes, the mace ──
  {
    const T0 = 4.2,
      T1 = 8,
      hw = 0.62,
      th = 0.82;
    face(
      [P(-hw, th, T0), P(hw, th, T0), P(hw, th, T1), P(-hw, th, T1)],
      0.22,
      0.05,
    );
    face(
      [P(-hw, 0, T0), P(hw, 0, T0), P(hw, th, T0), P(-hw, th, T0)],
      0.72,
      1.2,
    );
    for (const s of [-1, 1]) {
      const x = s * 0.36;
      face(
        [
          P(x - 0.17, th, 5.3),
          P(x + 0.17, th, 5.3),
          P(x + 0.17, th + 0.17, 5.3),
          P(x - 0.17, th + 0.17, 5.3),
        ],
        0.62,
        0.9,
      );
      face(
        [
          P(x - 0.17, th + 0.17, 5.3),
          P(x + 0.17, th + 0.17, 5.3),
          P(x + 0.17, th + 0.17, 5.6),
          P(x - 0.17, th + 0.17, 5.6),
        ],
        0.25,
        0.1,
      );
    }
    line([P(0, th + 0.06, 6.0), P(0, th + 0.06, 7.4)], 2.4);
    const [mx, my] = P(0, th + 0.1, 7.5);
    ink.g.fillStyle = "#fff";
    ink.g.beginPath();
    ink.g.arc(mx, my, 7 * S * (6 / 7.5), 0, 7);
    ink.g.fill();
  }

  // ── the benches: the plate, then each part's layer, in the same order
  side(-1);
  side(1);
  for (const t of [0, 1, 2]) {
    into = t;
    side(1);
  }
  into = null;

  // the light: soft
  const [scv, sg] = canvas2d(lcv.width, lcv.height);
  sg.filter = "blur(10px)";
  sg.drawImage(lcv, 0, 0);

  // pack three grey layers into one texture's red, green and blue
  const pack = (cs) => {
    const out = make();
    out.g.setTransform(1, 0, 0, 1, 0, 0);
    const tint = ["#f00", "#0f0", "#00f"];
    cs.forEach((c, i) => {
      const t = make();
      t.g.setTransform(1, 0, 0, 1, 0, 0);
      t.g.drawImage(c.cv, 0, 0);
      t.g.globalCompositeOperation = "multiply";
      t.g.fillStyle = tint[i];
      t.g.fillRect(0, 0, t.cv.width, t.cv.height);
      out.g.globalCompositeOperation = "lighter";
      out.g.drawImage(t.cv, 0, 0);
    });
    return out.cv;
  };
  const tex = (cv) => {
    const t = new THREE.CanvasTexture(cv);
    t.minFilter = THREE.LinearFilter;
    t.generateMipmaps = false;
    return t;
  };
  return {
    A: tex(pack([ink, green, red])),
    B: tex(pack(parts)),
    L: tex(scv),
  };
}

export function chamberScene({ id, cat, beats, hue, face, flash }) {
  const S = {
    id,
    cat,
    hue,
    beats,
    flash,
    blob: "mesh",
    // its result, in the choreography's seconds, at the flash's length
    still: (1.36 * beats * 0.8) / LEN, // (a beat is 0.8 s)
    scene: null,
    camera: null,
  };
  let st = null,
    drawn = "";

  /** The plate, engraved at the frame's size (again if that changes). */
  function plate(R) {
    const key = `${R.W}x${R.H}@${R.dpr}${tall()}`;
    if (drawn === key) return;
    drawn = key;
    for (const n of ["tA", "tB", "tL"]) st.U[n].value?.dispose();
    const { A, B, L } = engrave(R);
    st.U.tA.value = A;
    st.U.tB.value = B;
    st.U.tL.value = L;
    for (const t of [A, B, L]) R.renderer.initTexture(t);
  }

  S.load = async (R) => {
    st = flatStage(R, FRAG, {
      tA: { value: null },
      tB: { value: null },
      tL: { value: null },
      uUp: { value: new THREE.Vector3() },
      uPush: { value: 0 },
    });
    S.scene = st.scene;
    S.camera = st.camera;
    await idle();
    plate(R);
  };

  S.resize = (w, h, R) => st?.resize(w, h, R);

  S.enter = (R, seg) => {
    plate(R);
    window.Mood?.set({ energy: 0.75, hue, ease: 0.3 });
    R.say(seg.words, {
      lead: seg.lead,
      cls: face,
      ink: tall(), // (on the pale stone)
      // still, over the blob's lunges, which are too quick to follow
      phone: { x: R.W * 0.52, y: R.H * 0.53 - 112 },
      hold: beats * 800,
      side: "right",
    });
  };

  S.update = (t, _dt, _R, seg) => {
    const u = clamp(t / seg.dur);
    const T = (t * LEN) / seg.dur; // the choreography's own seconds
    st.U.uTime.value = t;
    st.U.uPush.value = ease.inOut(u);
    // each part of the far bench on its feet as its objection is tabled,
    // all sitting for the division
    const sit = 1 - ease.inOut(span(T, DIVIDE - 0.04, DIVIDE + 0.2));
    st.U.uUp.value.set(
      ...POINTS.map((p) => ease.pop(span(T, p + 0.04, p + 0.2)) * sit),
    );
  };

  S.exit = () => {};

  return S;
}
