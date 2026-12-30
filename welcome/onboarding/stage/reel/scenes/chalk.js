import { clamp, ease, headline, idle, k, rng, tall } from "../kit.js";
import { flatStage, HEAD, inkCanvas } from "./flat.js";

const LEN = 1.6; // the choreography's seconds (the flash is 2 beats)
const WHITE = 0.2,
  YELLOW = 0.4,
  BLUE = 0.6,
  GHOST = 0.8;

const FRAG = /* glsl */ `${HEAD}
uniform sampler2D tInk;
uniform float uT, uPush;
vec3 chalkOf(float id) {
  if (id < 0.3) return vec3(0.93, 0.94, 0.9);
  if (id < 0.5) return vec3(1.0, 0.86, 0.36);
  if (id < 0.7) return vec3(0.55, 0.78, 1.0);
  return vec3(0.75, 0.8, 0.77);
}
void main() {
  vec2 q0 = gl_FragCoord.xy / uDpr;
  // a slow drift across the board
  vec2 q = (q0 - uRes * 0.5) * (1.0 - uPush * 0.03) + uRes * 0.5 + vec2(uPush * 10.0, 0.0);
  vec2 uv = q / uRes;
  // slate, rubbed: old chalk smudged in arcs
  vec3 col = vec3(0.07, 0.115, 0.095);
  float smear = fbm(q * 0.004 + vec2(0.0, sin(q.x * 0.004) * 0.6));
  float arcs = vnoise(vec2(length(q - uRes * vec2(0.3, 0.6)) * 0.02, 0.0)) * vnoise(q * 0.01);
  col += vec3(0.06, 0.075, 0.07) * (smear * 0.9 + arcs * 0.5);
  col += vec3(0.018) * vnoise(q * 0.8);
  // the marks, each as its time comes
  vec4 ink = texture2D(tInk, uv);
  float cov = ink.b;
  if (cov > 0.02) {
    float when = ink.r / cov;
    float id = ink.g / cov;
    float on = id > 0.7 ? 1.0 : clamp((uT - when) * 160.0, 0.0, 1.0);
    float grain = smoothstep(0.22, 0.78, vnoise(q0 * 1.6) * 0.6 + vnoise(q0 * 0.42) * 0.4);
    float a = cov * (0.45 + 0.55 * grain) * on * (id > 0.7 ? 0.08 : 0.95);
    // fresh chalk is brighter for a moment, with a little dust
    float fresh = exp(-max(uT - when, 0.0) * 28.0) * on;
    col = mix(col, chalkOf(id) * (1.0 + 0.35 * fresh), a);
  }
  // the frame: oak, along the edges, and the tray of dust at the foot
  float edge = min(min(q0.x, uRes.x - q0.x), min(q0.y, uRes.y - q0.y));
  float fr = 1.0 - smoothstep(20.0, 22.0, edge);
  vec3 oak = vec3(0.4, 0.27, 0.15) * (0.8 + 0.3 * vnoise(vec2(q0.x * 0.6, q0.y * 0.05)) * vnoise(vec2(q0.x * 0.05, q0.y * 0.6)));
  col = mix(col * (1.0 - 0.45 * smoothstep(40.0, 20.0, edge)), oak, fr);
  col += vec3(0.07) * smoothstep(56.0, 22.0, q0.y) * vnoise(q0 * 0.3) * (1.0 - fr);
  vec2 v = q0 / uRes;
  col *= 0.78 + 0.32 * exp(-dot(v - 0.42, v - 0.42) * 2.2);
  gl_FragColor = vec4(col, 1.0);
}`;

/** The board's marks, drawn once: each pixel's time (0..1 of the flash) in
 * red, its chalk in green, its coverage in blue, over black. */
function inkTexture(R, x) {
  const W = R.W,
    H = R.H;
  if (tall()) return tallInk(R, x);
  const { g, write, draw, texture, marks } = inkCanvas(R, LEN);
  const S = H / 800; // sizes are for an 800 px tall board
  const student = (px) => `600 ${Math.round(px * S)}px "Caveat", cursive`;
  const teacher = (px) =>
    `500 ${Math.round(px * S)}px "Roboto Flex", "Inter Variable", sans-serif`;
  const r = rng(12);
  // old work, half wiped, behind everything
  for (const [s, gx, gy, rot] of [
    ["F = ma", 0.62, 0.16, -0.05],
    ["v = u + at", 0.78, 0.3, 0.04],
    ["E = ½mv²", 0.7, 0.88, -0.03],
    ["p = mv", 0.9, 0.12, 0.06],
    ["s = ut + ½at²", 0.72, 0.66, 0.02],
  ])
    write(s, gx * W, gy * H, 0, 0, GHOST, teacher(46), rot);

  // yours: the problem, and your working (on the board from the start)
  const L = 0.055 * W;
  write(String(x.problem ?? ""), L, 0.1 * H, 0, 0, WHITE, student(36), -0.01);
  const at = Array.isArray(x.attempt) ? x.attempt.map(String) : [];
  const rows = [0.23, 0.31, 0.39].map((v) => v * H);
  at.forEach((s, i) => {
    write(s, L + 14 * S, rows[i], 0, 0, WHITE, student(34), 0.005 * (i - 1));
  });

  // the agent: a ring round the 2 that doesn't belong
  g.font = student(34);
  const pre = g.measureText(at[0]?.split("2")[0] ?? "").width;
  const two = g.measureText("2").width;
  const cx = L + 14 * S + pre + two / 2,
    cy = rows[0] - 11 * S;
  const ring = [];
  for (let i = 0; i <= 40; i++) {
    const a = -2.2 + (i / 40) * Math.PI * 2.3;
    const rr = 1 + (r() - 0.5) * 0.06;
    ring.push([cx + Math.cos(a) * 19 * S * rr, cy + Math.sin(a) * 23 * S * rr]);
  }
  draw(ring, 0.22, 0.4, YELLOW, 3.2);
  // an arrow from the ring, over your line, to the right one
  const fx = 0.33 * W;
  const over = rows[0] - 52 * S;
  const bend = [];
  for (let i = 0; i <= 16; i++) {
    const v = i / 16;
    const px = cx + 8 * S + (fx - 18 * S - cx - 8 * S) * v;
    const py =
      (1 - v) ** 2 * (cy - 24 * S) +
      2 * v * (1 - v) * over +
      v * v * (rows[0] - 14 * S);
    bend.push([px, py]);
  }
  draw(bend, 0.4, 0.48, YELLOW, 2.8);
  draw(
    [
      [fx - 34 * S, rows[0] - 26 * S],
      [fx - 18 * S, rows[0] - 14 * S],
      [fx - 36 * S, rows[0] - 8 * S],
    ],
    0.48,
    0.5,
    YELLOW,
    2.8,
  );
  // the right working, in its own neat hand
  const fix = Array.isArray(x.fix) ? x.fix.map(String) : [];
  fix.forEach((s, i) => {
    write(s, fx, rows[i], 0.5 + i * 0.16, 0.64 + i * 0.16, YELLOW, teacher(30));
  });

  // the graph: axes in metres, the true path, yours dashed, the answer
  const ox = 0.07 * W,
    oy = 0.9 * H;
  const gx = (m) => ox + m * ((0.5 * W) / 90);
  const gy = (m) => oy - m * ((0.3 * H) / 22);
  draw(
    [
      [ox, gy(23)],
      [ox, oy],
      [gx(90), oy],
    ],
    0.8,
    0.92,
    YELLOW,
    3,
  );
  for (const m of [20, 40, 60, 80]) {
    draw(
      [
        [gx(m), oy - 6 * S],
        [gx(m), oy + 6 * S],
      ],
      0.9,
      0.92,
      YELLOW,
      2.4,
    );
    write(
      String(m),
      gx(m) - 10 * S,
      oy + 30 * S,
      0.9,
      0.94,
      YELLOW,
      teacher(20),
    );
  }
  const ax = Array.isArray(x.axes) ? x.axes.map(String) : [];
  write(
    ax[0] ?? "",
    gx(90) - 40 * S,
    oy - 14 * S,
    0.92,
    0.96,
    YELLOW,
    teacher(20),
  );
  write(
    ax[1] ?? "",
    ox + 10 * S,
    gy(23) + 6 * S,
    0.92,
    0.96,
    YELLOW,
    teacher(20),
  );
  // y = x − x²/R, its peak a quarter of its range
  const arc = (range, n = 140) =>
    Array.from({ length: n + 1 }, (_, i) => {
      const m = (i / n) * range;
      return [gx(m), gy(m - (m * m) / range)];
    });
  draw(arc(82), 1.04, 1.24, WHITE, 3, 14);
  draw(arc(41), 0.94, 1.12, BLUE, 3.6);
  // the answer, boxed, at its landing
  const ans = String(x.answer ?? "");
  g.font = teacher(30);
  const aw = g.measureText(ans).width;
  const bx = gx(41) - aw / 2,
    by = oy - 0.17 * H;
  write(ans, bx, by, 1.1, 1.2, YELLOW, teacher(30));
  const pad = 10 * S;
  draw(
    [
      [bx - pad, by - 32 * S],
      [bx + aw + pad, by - 34 * S],
      [bx + aw + pad + 2, by + 12 * S],
      [bx - pad - 2, by + 11 * S],
      [bx - pad + 1, by - 34 * S],
    ],
    1.18,
    1.28,
    YELLOW,
    2.8,
  );
  return { tex: texture(), marks };
}

/** The same on a phone's tall board, with less on it so each part has its
 * own room, one under another: the question on two lines, the first and
 * last line of your working, the fix under the mistake, the answer, and the
 * graph along the foot. */
function tallInk(R, x) {
  const W = R.W,
    H = R.H,
    q = W / 393; // sizes are for a 393 px wide board
  const { g, S, write, draw, texture, marks } = inkCanvas(R, LEN);
  const pen = (px) => (px * q) / S; // a line's width, in px
  const student = (px) => `600 ${Math.round(px * q)}px "Caveat", cursive`;
  const teacher = (px) =>
    `500 ${Math.round(px * q)}px "Roboto Flex", "Inter Variable", sans-serif`;
  const list = (v) => (Array.isArray(v) ? v.map(String) : []);
  const L = 0.1 * W;

  // the question, wrapped, under the blob's words
  const rows = [];
  g.font = student(27);
  for (const w of String(x.problem ?? "").split(" ")) {
    const t = rows.length ? `${rows.at(-1)} ${w}` : w;
    if (rows.length && g.measureText(t).width <= W * 0.81)
      rows[rows.length - 1] = t;
    else rows.push(w);
  }
  const y0 = Math.max(0.21 * H, 122 + 20 * q);
  rows.forEach((s, i) => {
    write(s, L, y0 + i * 30 * q, 0, 0, WHITE, student(27));
  });

  // your working: the mistake, and under it what it came to
  const at = list(x.attempt);
  const y1 = y0 + (rows.length * 30 + 28) * q,
    y2 = y1 + 40 * q;
  write(at[0] ?? "", L, y1, 0, 0, WHITE, student(30));
  g.font = student(30);
  const before = g.measureText(at[0]?.split("2")[0] ?? "").width;
  const cx = L + before + g.measureText("2").width / 2,
    cy = y1 - 9 * q;
  const col = cx + 30 * q; // what's under the mistake lines up here
  if (at.length > 1) write(at.at(-1), col, y2, 0, 0, WHITE, student(30));

  // the agent: a ring round the 2, an arrow down from it, the right line
  const r = rng(12);
  const ring = [];
  for (let i = 0; i <= 40; i++) {
    const a = -2.2 + (i / 40) * Math.PI * 2.3;
    const rr = 1 + (r() - 0.5) * 0.06;
    ring.push([cx + Math.cos(a) * 16 * q * rr, cy + Math.sin(a) * 19 * q * rr]);
  }
  draw(ring, 0.22, 0.4, YELLOW, pen(3));
  const y3 = y2 + 52 * q,
    tip = [col - 9 * q, y3 - 8 * q];
  const bend = [];
  for (let i = 0; i <= 20; i++) {
    const v = i / 20;
    bend.push([
      (1 - v) ** 2 * (cx - 2 * q) +
        2 * v * (1 - v) * (cx - 8 * q) +
        v * v * tip[0],
      (1 - v) ** 2 * (cy + 22 * q) +
        2 * v * (1 - v) * (tip[1] + 2 * q) +
        v * v * tip[1],
    ]);
  }
  draw(bend, 0.4, 0.48, YELLOW, pen(2.8));
  draw(
    [[tip[0] - 12 * q, tip[1] - 9 * q], tip, [tip[0] - 12 * q, tip[1] + 8 * q]],
    0.48,
    0.5,
    YELLOW,
    pen(2.8),
  );
  write(list(x.fix)[0] ?? "", col, y3, 0.5, 0.72, YELLOW, teacher(25));

  // the graph: the true path, yours dashed
  const ox = 0.13 * W,
    oy = 0.895 * H;
  const gx = (m) => ox + m * ((0.74 * W) / 90);
  const gy = (m) => oy - m * ((0.19 * H) / 22);
  draw(
    [
      [ox, gy(23)],
      [ox, oy],
      [gx(90), oy],
    ],
    0.8,
    0.92,
    YELLOW,
    pen(3),
  );
  for (const m of [40, 80]) {
    draw(
      [
        [gx(m), oy - 5 * q],
        [gx(m), oy + 5 * q],
      ],
      0.9,
      0.92,
      YELLOW,
      pen(2.4),
    );
    write(
      String(m),
      gx(m) - 9 * q,
      oy + 21 * q,
      0.9,
      0.94,
      YELLOW,
      teacher(15),
    );
  }
  const ax = list(x.axes);
  write(
    ax[0] ?? "",
    gx(60) - 16 * q,
    oy + 21 * q,
    0.92,
    0.96,
    YELLOW,
    teacher(15),
  );
  write(
    ax[1] ?? "",
    ox + 10 * q,
    gy(23) + 6 * q,
    0.92,
    0.96,
    YELLOW,
    teacher(15),
  );
  const arc = (range, n = 140) =>
    Array.from({ length: n + 1 }, (_, i) => {
      const m = (i / n) * range;
      return [gx(m), gy(m - (m * m) / range)];
    });
  draw(arc(82), 1.04, 1.24, WHITE, pen(2.8), 14);
  draw(arc(41), 0.94, 1.12, BLUE, pen(3.4));

  // the answer, boxed, on its own row over the graph
  const ans = String(x.answer ?? "");
  g.font = teacher(26);
  const aw = g.measureText(ans).width,
    bx = 0.87 * W - aw,
    by = gy(23) - 16 * q,
    pad = 10 * q;
  write(ans, bx, by, 1.1, 1.2, YELLOW, teacher(26));
  draw(
    [
      [bx - pad, by - 28 * q],
      [bx + aw + pad, by - 29 * q],
      [bx + aw + pad + 2, by + 11 * q],
      [bx - pad - 2, by + 10 * q],
      [bx - pad + 1, by - 29 * q],
    ],
    1.18,
    1.28,
    YELLOW,
    pen(2.8),
  );
  return { tex: texture(), marks };
}

export function chalkScene({ id, cat, beats, hue, face, flash }) {
  const S = {
    id,
    cat,
    hue,
    beats,
    flash,
    blob: "mesh",
    // its result, in the choreography's seconds, at the flash's length
    still: (1.3 * beats * 0.8) / LEN, // (a beat is 0.8 s)
    scene: null,
    camera: null,
  };
  let st = null;

  S.load = async (R) => {
    st = flatStage(R, FRAG, {
      tInk: { value: null },
      uT: { value: 0 },
      uPush: { value: 0 },
    });
    S.scene = st.scene;
    S.camera = st.camera;
    await idle();
  };

  // the board's marks, drawn at the frame's size, on the GPU before the cut
  S.prime = async (R, text) => {
    await Promise.all([
      document.fonts.load('600 34px "Caveat"').catch(() => null),
      document.fonts.load('500 30px "Roboto Flex"').catch(() => null),
    ]);
    st.U.tInk.value?.dispose();
    const { tex, marks } = inkTexture(R, text ?? {});
    st.U.tInk.value = tex;
    S.marks = marks;
    R.renderer.initTexture(st.U.tInk.value);
  };

  S.resize = (w, h, R) => st?.resize(w, h, R);

  S.enter = (R, seg) => {
    if (!st.U.tInk.value) S.prime(R, seg.text);
    window.Mood?.set({ energy: 0.8, hue, ease: 0.3 });
    R.say(seg.words, {
      lead: seg.lead,
      cls: face,
      hold: beats * 800,
      side: "right",
      ...headline(R),
    });
  };

  S.update = (t, _dt, R, seg) => {
    const u = clamp(t / seg.dur);
    const T = (t * LEN) / seg.dur;
    st.U.uTime.value = t;
    st.U.uT.value = T / LEN;
    // (barely, on a phone: the writing goes nearly to the frame)
    st.U.uPush.value = (tall() ? 0.2 : 1) * ease.inOut(u);
    // the blob warms to the chalk's yellow as it marks the work
    if (R.cur === seg) window.Pr.hue = hue + (48 - hue) * k(T, 0.2, 0.5);
  };

  S.exit = () => {};

  return S;
}
