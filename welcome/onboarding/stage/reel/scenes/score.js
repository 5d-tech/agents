// The flurry's fourth flash, "composes.": an agent that writes down what
// you hum and fills it out. What you brought runs along the foot of the
// page: your hum, a wavering line of pitch like a voice memo's. A playhead
// reads it, and as it passes, each note is set on an engraved staff above,
// at the pitch you hummed. Then a second staff fills in below, in gold: the
// left hand's harmony under your tune. Last, the page names itself,
// "Nocturne in E♭", and the tempo. A page of music that is your tune,
// written out and harmonised.
//
// The page is all 2D, one shader: deep navy stock with a gold rule, ink in
// warm white, gold leaf with a sheen across it. Every mark is drawn once
// into a texture with its time and its ink (flat.js, inkCanvas), and the
// notation is drawn, not set in a music font.
import * as THREE from "three";
import { clamp, ease, headline, idle, k, span, tall } from "../kit.js";
import { flatStage, HEAD, inkCanvas } from "./flat.js";

const LEN = 1.6;
const PLAY = [0.12, 1.0]; // the playhead's pass along your hum (s)
const HUM = 0.15,
  STAFF = 0.35,
  NOTE = 0.55,
  GOLD = 0.75;
// your tune, in steps up from the treble staff's bottom line (E, flat in
// this key), one a beat; the last two are half notes
const TUNE = [2, 4, 7, 6, 5, 4, 2, 3, 1, 0];
const BEAT = [0, 1, 2, 3, 4, 5, 6, 7, 8, 10];
// the left hand: a half-note chord every two beats, in steps up from the
// bass staff's bottom line (G)
const CHORDS = [
  [5, 7, 9],
  [1, 3, 5],
  [3, 5, 7],
  [1, 3, 5],
  [2, 4, 6],
  [5, 7, 9],
];

const FRAG = /* glsl */ `${HEAD}
uniform sampler2D tInk;
uniform float uT, uPush, uPlay;
uniform vec4 uHum; // the hum's band: x0, x1, y0, y1 (CSS px, from the top)
void main() {
  vec2 q0 = gl_FragCoord.xy / uDpr;
  vec2 q = (q0 - uRes * 0.5) * (1.0 - uPush * 0.025) + uRes * 0.5;
  vec2 uv = q / uRes;
  // the stock: deep navy, mottled, with laid lines
  vec3 col = vec3(0.03, 0.05, 0.11) * (0.85 + 0.3 * fbm(q * 0.006));
  col += vec3(0.008) * sin(q.y * 1.3) * vnoise(q * 0.05);
  // gold leaf: warm, uneven, a sheen passing across it
  float sheen = exp(-pow((uv.x + (1.0 - uv.y) * 0.4) - (uT * 1.6 - 0.2), 2.0) * 30.0);
  vec3 gold = vec3(0.86, 0.66, 0.3) * (0.78 + 0.35 * vnoise(q * 0.4)) + vec3(1.0, 0.9, 0.6) * sheen * 0.7;
  // the gold rule round the page
  float e = min(min(q0.x, uRes.x - q0.x), min(q0.y, uRes.y - q0.y));
  float rule = smoothstep(1.2, 0.0, abs(e - 26.0)) + smoothstep(0.8, 0.0, abs(e - 31.0)) * 0.7;
  col = mix(col, gold * 0.8, rule);
  // the marks, as their time comes
  vec4 ink = texture2D(tInk, uv);
  float cov = ink.b;
  float hy = uRes.y - q.y; // from the top
  if (cov > 0.02) {
    float when = ink.r / cov;
    float id = ink.g / cov;
    float on = clamp((uT - when) * 160.0, 0.0, 1.0);
    float fresh = exp(-max(uT - when, 0.0) * 22.0) * on;
    vec3 c;
    float a = 1.0;
    if (id < 0.25) {
      // your hum: there from the start, faint; bright once it's been read
      c = vec3(0.56, 0.72, 1.0);
      a = mix(0.35, 1.0, on);
      on = 1.0;
    } else if (id < 0.45) { c = vec3(0.86, 0.83, 0.76); a = 0.5; }
    else if (id < 0.65) c = vec3(0.98, 0.95, 0.88);
    else c = gold * 1.15;
    col = mix(col, c * (1.0 + 0.6 * fresh), cov * a * on);
  }
  // the playhead on your hum
  if (q.x > uHum.x && q.x < uHum.y && hy > uHum.z && hy < uHum.w) {
    float px = mix(uHum.x, uHum.y, uPlay);
    float on = step(0.001, uPlay) * step(uPlay, 0.999);
    col += vec3(0.6, 0.78, 1.0) * smoothstep(1.4, 0.0, abs(q.x - px)) * on * 0.9;
    col += vec3(0.3, 0.45, 0.9) * exp(-abs(q.x - px) * 0.05) * on * 0.12;
  }
  vec2 v = q0 / uRes;
  col *= 0.8 + 0.28 * exp(-dot(v - 0.45, v - 0.45) * 2.0);
  gl_FragColor = vec4(col, 1.0);
}`;

/** The page's marks: staves, clefs, your tune, the harmony, the hum. */
function scoreInk(R, x) {
  const W = R.W,
    H = R.H;
  const { S, write, draw, fill, texture, marks, mark } = inkCanvas(R, LEN);
  // On a phone, the first eight beats, four to a row, so the notes have
  // their room: two rows of the two staves, under the title.
  const up2 = tall();
  const titleAt = up2 ? Math.max(0.212 * H, 120 + 30 * S) : 0.12 * H;
  const beats = up2 ? 8 : 12, // the whole page's
    per = up2 ? 4 : 12; // a row's
  const tune = up2 ? TUNE.slice(0, 8) : TUNE,
    chords = up2 ? CHORDS.slice(0, 4) : CHORDS;
  const sp = (up2 ? 10.5 : 13) * S; // between staff lines
  const X0 = (up2 ? 0.115 : 0.07) * W,
    X1 = (up2 ? 0.885 : 0.93) * W;
  const treble0 = up2 ? titleAt + 0.123 * H : 0.27 * H, // its bottom line
    bass0 = up2 ? treble0 + 9.5 * sp : 0.47 * H;
  const rowAt = (beat) => Math.floor(beat / per) * 21 * sp;
  const xs = X0 + (up2 ? 0.2 : 0.13) * W;
  const bw = (X1 - 0.03 * W - xs) / per;
  const atBeat = (b) => xs + ((b % per) + 0.5) * bw;
  const playAt = (px) =>
    PLAY[0] + ((px - X0) / (X1 - X0)) * (PLAY[1] - PLAY[0]);
  // where a beat is on the hum: under its note, or on a phone, where the
  // notes are on two rows, spread over the width
  const humX = (b) => (up2 ? X0 + ((b + 0.5) / beats) * (X1 - X0) : atBeat(b));
  const serif = (px, w = 500, it = "italic") =>
    `${it} ${w} ${Math.round(px * S)}px "Cormorant Garamond", Georgia, serif`;

  for (let b = 0; b < beats; b += per)
    row(treble0 + rowAt(b), bass0 + rowAt(b), b + per === beats);
  /** A row's two staves, bars, clefs and key. */
  function row(tb, bb, ends) {
    // the staves, ruled left to right
    for (const base of [tb, bb])
      for (let i = 0; i < 5; i++)
        draw(
          [
            [X0, base - i * sp],
            [X1, base - i * sp],
          ],
          0.02 + i * 0.01,
          0.14 + i * 0.01,
          STAFF,
          1.1,
        );
    // bar lines, and the double bar at the end
    for (let b = 4; b <= per; b += 4) {
      const last = b === per,
        close = last && ends;
      const bx = last ? X1 : xs + b * bw;
      draw(
        [
          [bx, tb - 4 * sp],
          [bx, bb],
        ],
        0.16,
        0.2,
        STAFF,
        close ? 3 : 1.2,
      );
      if (close)
        draw(
          [
            [bx - 6 * S, tb - 4 * sp],
            [bx - 6 * S, bb],
          ],
          0.16,
          0.2,
          STAFF,
          1.2,
        );
    }
    draw(
      [
        [X0, tb - 4 * sp],
        [X0, bb],
      ],
      0.02,
      0.06,
      STAFF,
      1.6,
    );

    // the clefs, drawn as lines
    const cx = X0 + 0.025 * W;
    const treble = [];
    for (let i = 0; i <= 30; i++) {
      const a = (i / 30) * Math.PI * 1.7 + Math.PI * 0.5;
      const r = sp * (0.25 + (i / 30) * 0.85);
      treble.push([cx + Math.cos(a) * r, tb - sp + Math.sin(a) * r]);
    }
    const last = treble[treble.length - 1];
    for (let i = 1; i <= 16; i++) {
      const v = i / 16;
      // up and over the top of the staff, and down through it
      const px =
        (1 - v) ** 3 * last[0] +
        3 * v * (1 - v) ** 2 * (cx + 1.4 * sp) +
        3 * v * v * (1 - v) * (cx + 0.6 * sp) +
        v ** 3 * (cx + 0.1 * sp);
      const py =
        (1 - v) ** 3 * last[1] +
        3 * v * (1 - v) ** 2 * (tb - 4 * sp) +
        3 * v * v * (1 - v) * (tb - 6.4 * sp) +
        v ** 3 * (tb - 5.2 * sp);
      treble.push([px, py]);
    }
    treble.push([cx - 0.1 * sp, tb + 1.4 * sp], [cx - 0.6 * sp, tb + 1.7 * sp]);
    draw(treble, 0.05, 0.16, NOTE, 2.4);
    const bass = [];
    for (let i = 0; i <= 18; i++) {
      const a = Math.PI * 1.1 - (i / 18) * Math.PI * 1.45;
      bass.push([
        cx + 0.5 * sp + Math.cos(a) * sp * 0.95,
        bb - 3 * sp + Math.sin(a) * -sp * 0.95,
      ]);
    }
    bass.push([cx - 0.2 * sp, bb - 0.4 * sp]);
    draw(bass, 0.07, 0.16, NOTE, 2.6);
    for (const dy of [-3.5, -2.5]) {
      const p = new Path2D();
      p.arc(cx + 1.9 * sp, bb + dy * sp, 1.8 * S, 0, 7);
      fill(p, 0.16, NOTE);
    }

    // the key: three flats on each staff
    const flat = (fx, y, t) =>
      draw(
        [
          [fx, y - 1.7 * sp],
          [fx, y + 0.35 * sp],
          [fx + 0.6 * sp, y - 0.25 * sp],
          [fx + 0.15 * sp, y - 0.5 * sp],
          [fx, y - 0.2 * sp],
        ],
        t,
        t + 0.03,
        NOTE,
        1.6,
      );
    [4, 7, 3].forEach((s, i) => {
      flat(X0 + 0.07 * W + i * 0.9 * sp, tb - (s * sp) / 2, 0.12 + i * 0.01);
    });
    [2, 5, 1].forEach((s, i) => {
      flat(X0 + 0.07 * W + i * 0.9 * sp, bb - (s * sp) / 2, 0.13 + i * 0.01);
    });
  }

  /** A note head (filled, or hollow for a half note), its stem, at t. */
  const note = (nx, base, step, t, id, hollow, stem = true) => {
    const ny = base - (step * sp) / 2;
    mark("note", nx - sp * 0.6, ny - sp * 0.45, nx + sp * 0.6, ny + sp * 0.45);
    const p = new Path2D();
    p.ellipse(nx, ny, sp * 0.62, sp * 0.44, -0.35, 0, Math.PI * 2);
    if (hollow) {
      const ring = [];
      for (let i = 0; i <= 24; i++) {
        const a = (i / 24) * Math.PI * 2;
        const c = Math.cos(-0.35),
          s = Math.sin(-0.35);
        const ex = Math.cos(a) * sp * 0.56,
          ey = Math.sin(a) * sp * 0.38;
        ring.push([nx + ex * c - ey * s, ny + ex * s + ey * c]);
      }
      draw(ring, t, t, id, 2.2);
    } else fill(p, t, id);
    if (!stem) return;
    const up = step < 4;
    const sx = nx + (up ? sp * 0.56 : -sp * 0.56);
    draw(
      [
        [sx, ny],
        [sx, ny + (up ? -3.4 : 3.4) * sp],
      ],
      t,
      t + 0.02,
      id,
      1.5,
    );
  };

  // your tune, set as the playhead reads each note
  tune.forEach((s, i) => {
    const b = BEAT[i];
    const t = playAt(humX(b)) + 0.05;
    note(atBeat(b), treble0 + rowAt(b), s, t, NOTE, i >= 8);
  });
  // the harmony under it, in gold
  chords.forEach((c, i) => {
    const nx = atBeat(i * 2) + bw * 0.25;
    const t = 1.0 + i * 0.04;
    c.forEach((s, j) => {
      note(nx, bass0 + rowAt(i * 2), s, t, GOLD, true, j === 1);
    });
  });

  // your hum: a line of pitch, wavering, along the foot of the page
  const hy0 = (up2 ? 0.8 : 0.73) * H,
    hy1 = (up2 ? 0.93 : 0.89) * H;
  const hum = [];
  for (let i = 0; i <= 360; i++) {
    const px = X0 + ((X1 - X0) * i) / 360;
    const b = up2
      ? ((px - X0) / (X1 - X0)) * beats - 0.5
      : (px - xs) / bw - 0.5;
    const n = clamp(
      BEAT.findLastIndex((v) => v <= b),
      0,
      tune.length - 1,
    );
    const next = Math.min(n + 1, tune.length - 1);
    const into = clamp(
      (b - BEAT[n]) / Math.max(1, (BEAT[next] ?? BEAT[n]) - BEAT[n]),
    );
    const glide = ease.inOut(span(into, 0.72, 1));
    const step = TUNE[n] + (TUNE[next] - TUNE[n]) * glide;
    const vib = Math.sin(i * 0.9) * 0.18 + Math.sin(i * 0.23) * 0.12;
    const fade = !up2 && px < xs ? span(px, X0, xs) : 1;
    hum.push([
      px,
      hy1 - 18 * S - (step + vib) * 0.011 * H * fade - (1 - fade) * 4 * S,
    ]);
  }
  for (let i = 1; i < hum.length; i++) {
    const t = playAt(hum[i][0]);
    draw([hum[i - 1], hum[i]], t, t, HUM, 2.4);
  }
  draw(
    [
      [X0, hy1],
      [X1, hy1],
    ],
    0,
    0,
    HUM,
    0.8,
  );
  write(String(x.hum ?? ""), X0, hy0 - 4 * S, 0, 0, HUM, serif(18));

  // its name, last, in gold
  write(
    String(x.title ?? ""),
    X0,
    titleAt,
    1.02,
    1.18,
    GOLD,
    serif(up2 ? 40 : 46, 600),
  );
  write(
    String(x.tempo ?? ""),
    xs,
    treble0 - 4 * sp - (up2 ? 26 : 22) * S,
    1.14,
    1.22,
    GOLD,
    serif(22, 600),
  );
  return { tex: texture(), hum: [X0, X1, hy0, hy1], marks };
}

export function scoreScene({ id, cat, beats, hue, face, flash }) {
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
      uPlay: { value: 0 },
      uHum: { value: new THREE.Vector4() },
    });
    S.scene = st.scene;
    S.camera = st.camera;
    await idle();
  };

  // the page's marks, drawn at the frame's size, on the GPU before the cut
  S.prime = async (R, text) => {
    await Promise.all([
      document.fonts
        .load('italic 600 46px "Cormorant Garamond"')
        .catch(() => null),
      document.fonts
        .load('italic 500 18px "Cormorant Garamond"')
        .catch(() => null),
    ]);
    st.U.tInk.value?.dispose();
    const { tex, hum, marks } = scoreInk(R, text ?? {});
    S.marks = marks;
    st.U.tInk.value = tex;
    st.U.uHum.value.set(...hum);
    R.renderer.initTexture(tex);
  };

  S.resize = (w, h, R) => st?.resize(w, h, R);

  S.enter = (R, seg) => {
    if (!st.U.tInk.value) S.prime(R, seg.text);
    window.Mood?.set({ energy: 0.75, hue, ease: 0.3 });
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
    st.U.uPush.value = ease.inOut(u);
    st.U.uPlay.value = span(T, PLAY[0], PLAY[1]);
    // the blob goes gold with the harmony
    if (R.cur === seg) window.Pr.hue = hue + (42 - hue) * k(T, 0.9, 1.2);
  };

  S.exit = () => {};

  return S;
}
