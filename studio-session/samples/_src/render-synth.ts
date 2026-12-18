// Renders the synthesized (electronic) one-shots into samples/. Own work, CC0.
// Run: bun samples/_src/render-synth.ts
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const SR = 44100;
const root = join(import.meta.dir, "..");
let seed = 12345;
/** A seeded noise sample in [-1, 1), so a render is the same every run. */
const rnd = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return (seed / 4294967296) * 2 - 1;
};

/** The sample at `i`, NaN past the end (an out-of-range read poisons the
 * arithmetic, as an unchecked read of `undefined` always did). */
const sample = (x: ArrayLike<number>, i: number): number => x[i] ?? Number.NaN;

/** A silent buffer `sec` seconds long. */
const buf = (sec: number) => new Float32Array(Math.floor(sec * SR));
const tanh = Math.tanh;

/** Normalises `d` to `peak`, fades its end and writes it as a 16-bit WAV
 * in samples/<group>/. */
function write(group: string, name: string, d: Float32Array, peak = 0.92) {
  let m = 0;
  for (const v of d) m = Math.max(m, Math.abs(v));
  const g = m > 0 ? peak / m : 1;
  const fadeN = Math.min(d.length, Math.floor(0.01 * SR));
  const out = Buffer.alloc(44 + d.length * 2);
  out.write("RIFF", 0);
  out.writeUInt32LE(36 + d.length * 2, 4);
  out.write("WAVEfmt ", 8);
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(1, 22);
  out.writeUInt32LE(SR, 24);
  out.writeUInt32LE(SR * 2, 28);
  out.writeUInt16LE(2, 32);
  out.writeUInt16LE(16, 34);
  out.write("data", 36);
  out.writeUInt32LE(d.length * 2, 40);
  for (let i = 0; i < d.length; i++) {
    const f = i > d.length - fadeN ? (d.length - i) / fadeN : 1;
    out.writeInt16LE(
      Math.round(Math.max(-1, Math.min(1, sample(d, i) * g * f)) * 32767),
      44 + i * 2,
    );
  }
  mkdirSync(join(root, group), { recursive: true });
  writeFileSync(join(root, group, name), out);
}

/** One-pole filters over a buffer. */
const lp = (d: Float32Array, fc: number) => {
  const a = 1 - Math.exp((-2 * Math.PI * fc) / SR);
  let y = 0;
  for (let i = 0; i < d.length; i++) d[i] = y += a * (sample(d, i) - y);
  return d;
};
/** A one-pole high-pass at `fc` Hz, in place. */
const hp = (d: Float32Array, fc: number) => {
  const a = Math.exp((-2 * Math.PI * fc) / SR);
  let y = 0,
    x1 = 0;
  for (let i = 0; i < d.length; i++) {
    const x = sample(d, i);
    y = a * (y + x - x1);
    x1 = x;
    d[i] = y;
  }
  return d;
};

/** 808 kick: sine with fast pitch drop, long body, soft clip. */
function kick808(
  len: number,
  f0: number,
  f1: number,
  drop: number,
  click: number,
  sat: number,
) {
  const d = buf(len);
  let ph = 0;
  for (let i = 0; i < d.length; i++) {
    const t = i / SR;
    const f = f1 + (f0 - f1) * Math.exp(-t / drop);
    ph += (2 * Math.PI * f) / SR;
    const amp = Math.exp(-t / (len * 0.28)) * Math.min(1, t / 0.002);
    d[i] =
      tanh(Math.sin(ph) * amp * sat) +
      (i < 300 ? rnd() * click * (1 - i / 300) : 0);
  }
  return d;
}

/** A snare: a pitched body under filtered noise. */
function snare(
  len: number,
  tone: number,
  noiseAmt: number,
  hpf: number,
  decay: number,
) {
  const d = buf(len),
    n = buf(len);
  let ph = 0;
  for (let i = 0; i < n.length; i++) n[i] = rnd();
  hp(n, hpf);
  for (let i = 0; i < d.length; i++) {
    const t = i / SR;
    ph += (2 * Math.PI * (tone + 120 * Math.exp(-t / 0.02))) / SR;
    d[i] =
      Math.sin(ph) * Math.exp(-t / 0.07) * 0.7 +
      sample(n, i) * noiseAmt * Math.exp(-t / decay);
  }
  return d;
}

/** A clap: filtered noise in a few quick bursts, then a room tail. */
function clap(len: number, room: number) {
  const n = buf(len);
  for (let i = 0; i < n.length; i++) n[i] = rnd();
  hp(n, 700);
  lp(n, 6500);
  const d = buf(len);
  const bursts = [0, 0.011, 0.022];
  const lastBurst = 0.034;
  for (let i = 0; i < d.length; i++) {
    const t = i / SR;
    let e = 0;
    for (const b of bursts) if (t >= b) e += Math.exp(-(t - b) / 0.004) * 0.6;
    if (t >= lastBurst) e += Math.exp(-(t - lastBurst) / room);
    d[i] = sample(n, i) * e;
  }
  return d;
}

/** Metallic hat: six detuned square oscillators, high-passed noise. */
function hat(len: number, decay: number, bright: number) {
  const d = buf(len);
  const fr = [205.3, 304.4, 369.6, 522.7, 540, 800].map((f) => f * bright);
  for (let i = 0; i < d.length; i++) {
    const t = i / SR;
    let s = 0;
    for (const f of fr) s += Math.sign(Math.sin(2 * Math.PI * f * t));
    d[i] =
      ((s / 6) * 0.6 + rnd() * 0.4) *
      Math.exp(-t / decay) *
      Math.min(1, t / 0.0005);
  }
  hp(d, 7000);
  hp(d, 5000);
  return d;
}

// kick
write("kick", "kick-808-short.wav", kick808(0.6, 150, 50, 0.025, 0.2, 1.8));
write("kick", "kick-808-boom.wav", kick808(1.6, 120, 42, 0.05, 0.1, 1.5));
write("kick", "kick-trap-punch.wav", kick808(0.45, 220, 58, 0.018, 0.5, 2.5));
// snare
write("snare", "snare-trap-1.wav", lp(snare(0.45, 190, 0.9, 1500, 0.09), 9000));
write("snare", "snare-trap-tight.wav", snare(0.25, 230, 0.7, 2500, 0.05));
write("snare", "snare-electro-fat.wav", snare(0.6, 160, 1.0, 900, 0.16));
// clap
write("clap", "clap-808.wav", clap(0.5, 0.09));
write("clap", "clap-808-tight.wav", clap(0.3, 0.04));
write("clap", "clap-808-long.wav", clap(0.8, 0.2));
// hats
write("hat", "hat-808-closed-1.wav", hat(0.12, 0.018, 1));
write("hat", "hat-808-closed-2.wav", hat(0.1, 0.012, 1.15));
write("openhat", "openhat-808-1.wav", hat(0.9, 0.2, 1));
write("openhat", "openhat-808-2.wav", hat(1.4, 0.38, 0.9));
// rim
{
  const d = buf(0.15);
  for (let i = 0; i < d.length; i++) {
    const t = i / SR;
    d[i] =
      (Math.sin(2 * Math.PI * 1700 * t) * 0.5 +
        Math.sin(2 * Math.PI * 455 * t) * 0.6 +
        rnd() * 0.2) *
      Math.exp(-t / 0.012);
  }
  write("rim", "rim-808.wav", d);
}
// crash (synth noise)
{
  const d = buf(3.5);
  for (let i = 0; i < d.length; i++)
    d[i] = rnd() * Math.exp(-(i / SR) / 0.9) * Math.min(1, i / (SR * 0.002));
  hp(d, 4500);
  write("crash", "crash-noise.wav", d);
}
// perc
{
  const d = buf(0.5);
  let ph = 0;
  for (let i = 0; i < d.length; i++) {
    const t = i / SR;
    ph += (2 * Math.PI * (210 + 400 * Math.exp(-t / 0.03))) / SR;
    d[i] = Math.sin(ph) * Math.exp(-t / 0.12);
  }
  write("perc", "perc-tom-808.wav", d);
  const e = buf(0.35);
  ph = 0;
  for (let i = 0; i < e.length; i++) {
    const t = i / SR;
    ph += (2 * Math.PI * (880 * Math.exp(-t / 0.4))) / SR;
    e[i] =
      Math.sin(ph + Math.sin(ph * 1.5) * 2 * Math.exp(-t / 0.05)) *
      Math.exp(-t / 0.08);
  }
  write("perc", "perc-blip.wav", e);
}
// fx: riser, downlifter, vinyl
{
  const d = buf(4);
  let ph = 0;
  for (let i = 0; i < d.length; i++) {
    const t = i / SR,
      u = t / 4;
    ph += (2 * Math.PI * (200 + 3000 * u * u)) / SR;
    d[i] = (rnd() * 0.6 + Math.sin(ph) * 0.4) * u * u;
  }
  hp(d, 300);
  write("fx", "fx-riser-4s.wav", d);
  const r = buf(2);
  for (let i = 0; i < r.length; i++) {
    const u = 1 - i / r.length;
    r[i] = rnd() * u * u * u;
  }
  lp(r, 2500);
  write("fx", "fx-downsweep-noise.wav", r);
  const v = buf(6);
  for (let i = 0; i < v.length; i++)
    v[i] = rnd() * 0.05 + (Math.random() < 0.0008 ? rnd() * 0.9 : 0);
  hp(v, 400);
  lp(v, 7000);
  write("fx", "fx-vinyl-crackle.wav", v, 0.5);
}
console.log("synth samples rendered");
