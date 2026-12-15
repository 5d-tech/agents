// Cuts the recorded acoustic instruments out of CC0 sample libraries (SOURCES):
// the orchestra from the VSCO-2 Community Edition, the tenor sax from the
// Versilian Community Sample Library, the alto sax from Karoryfer Weresax, and
// the sung "aah" from sfzinstruments' legato vocal set, and the bluegrass
// banjo (ganjo) and steel-string guitar (Discord SFZ GM Bank).
//   bun samples/_src/make-orchestra.ts vsco=<folder> vcsl=<folder> weresax=<folder> vocal=<folder>
// Give any of the four: only the instruments of the sources given are rebuilt.
// Each folder is a checkout (or a copy with only the subfolders listed in
// INSTRUMENTS) of the source's repository.
//
// For each instrument: one take per recorded pitch, from its loudest
// velocity layer that has that pitch (the engine darkens softer notes
// itself), mono, leading
// silence cut. Each recording's real pitch is measured: the files' note
// names use different octave conventions per instrument, and the timpani have
// none. Most are measured by YIN; the struck metal and drums (glockenspiel,
// timpani), whose overtones fool it, by the lowest strong spectral peak; the
// voice, whose pitch wavers, by the median YIN reading over the part that
// plays, refined by its harmonics (a take that slides is dropped). A name
// and a measurement a semitone apart keep the measurement (players and
// singers land off the name); further apart, the name. Sustained instruments (bowed strings, horn, trumpet, flute, saxes, the held voice) keep
// their attack and a short stretch of the held note; the stretch is made to
// loop seamlessly (the end crossfades into the material before the loop
// start, cut where the two line up best), and the engine loops it for as
// long as the note lasts. Plucked and struck ones are shortened with a fade.
// Every instrument is set to the same loudness (median RMS), plus its own
// `level`. Each entry is marked `late`: pack-kit.ts packs it into the parts
// a chat sends after the studio opens. Writes
// samples/_instruments/<name>/<midi>.wav and the instruments' entries in
// samples/_instruments/index.json (the piano's entry is kept).

import {
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { $ } from "bun";

/** The libraries, each CC0 1.0: its credit and its repository's file URL base. */
const SOURCES = {
  vsco: {
    credit: "VSCO-2 Community Edition (Versilian Studios)",
    url: "https://github.com/sgossner/VSCO-2-CE/tree/master/",
  },
  vcsl: {
    credit: "Versilian Community Sample Library (Versilian Studios)",
    url: "https://github.com/sgossner/VCSL/tree/master/",
  },
  weresax: {
    credit: "Weresax (Karoryfer Samples)",
    url: "https://github.com/sfzinstruments/karoryfer.weresax/tree/master/",
  },
  vocal: {
    credit: "Legato vocal (sfzinstruments)",
    url: "https://github.com/sfzinstruments/legato_vocal_tutorial/tree/main/",
  },
  ganjo: {
    credit: "ganjo (itsclipping)",
    url: "https://github.com/sfzinstruments/ganjo/tree/master/",
  },
  discord: {
    credit: "Martin HD28 acoustic guitar by Jeff Learman, Discord SFZ GM Bank",
    url: "https://github.com/sfzinstruments/Discord-SFZ-GM-Bank/tree/master/",
  },
};
type Source = keyof typeof SOURCES;
/** True when `key` names one of SOURCES. */
const isSource = (key: string): key is Source => Object.hasOwn(SOURCES, key);

/** The sample at `i`, NaN past the end: callers rely on an out-of-range read
 * poisoning the arithmetic (a too-short recording then finds no pitch) rather
 * than throwing. */
const sample = (x: ArrayLike<number>, i: number): number => x[i] ?? Number.NaN;

/** The last path segment of an instrument's name; throws if there is none. */
function leafName(name: string): string {
  const leaf = name.split("/").pop();
  if (!leaf) throw new Error(`instrument name "${name}" has no directory`);
  return leaf;
}

const folders: Partial<Record<Source, string>> = {};
/** `only=<name>,<name>`: rebuild just these instruments (their sources'
 * folders need only their own subfolders). */
let only: string[] | undefined;
for (const arg of process.argv.slice(2)) {
  const [key, dir] = arg.split(/=(.*)/);
  if (key === "only" && dir) {
    only = dir.split(",");
    continue;
  }
  if (key === undefined || !isSource(key) || !dir)
    throw new Error(
      `unknown argument ${arg}; expected ${Object.keys(SOURCES).join("|")}=<folder>`,
    );
  folders[key] = dir;
}
if (!Object.keys(folders).length)
  throw new Error(
    "usage: bun samples/_src/make-orchestra.ts vsco=<folder> vcsl=<folder> weresax=<folder> vocal=<folder> ganjo=<folder> discord=<folder> [only=<name>,…]",
  );
const out = join(import.meta.dir, "..", "_instruments");
const SR = 44100;
/** Every instrument's median RMS after gain: the grand piano's level. */
const TARGET_DB = -17;

type Spec = {
  /** The sound's path under samples/, its group first. */
  name: string;
  /** The library its recordings come from. */
  from: Source;
  /** Folders in that library, low register first: a later folder's
   * recordings replace the earlier one's only above its highest note. */
  dirs: string[];
  description: string;
  /** Sustained: seconds kept (attack + hold) and the loop's length at its end. */
  hold?: { keep: number; loop: number };
  /** Plucked or struck: seconds kept, the last 40% faded out. */
  decay?: number;
  release: number;
  /** Keep a recording only when it is at least this many semitones above the
   * last one kept (to keep the kit small where a set is dense). */
  spacing: number;
  /** dB on top of the common loudness (high, bright sounds read louder). */
  level?: number;
  /** Measure pitch from the spectrum (struck metal and drums), not YIN. */
  spectral?: true;
  /** A voice: its pitch wavers (vibrato, drift, slides), so it is measured
   * over the part that plays and refined by its harmonics (`wavering`). */
  wavers?: true;
};

const INSTRUMENTS: Spec[] = [
  {
    name: "strings/violin-section",
    from: "vsco",
    dirs: ["Strings/Violin Section/susVib"],
    description:
      "violin section, bowed and held with vibrato: a real orchestral string section from G3 up. Sustains as long as the note; lush chords, soaring lines, swells",
    hold: { keep: 2.6, loop: 1.2 },
    release: 0.35,
    spacing: 3,
  },
  {
    name: "strings/cello-section",
    from: "vsco",
    dirs: ["Strings/Cello Section/susvib"],
    description:
      "cello section, bowed and held with vibrato: warm, dark, singing low strings from C2 up. Sustains as long as the note; bass lines, low pads, melodies under the violins",
    hold: { keep: 2.6, loop: 1.2 },
    release: 0.35,
    spacing: 3,
  },
  {
    name: "strings/contrabass",
    from: "vsco",
    dirs: ["Strings/Solo Contrabass/SusVib"],
    description:
      "double bass, bowed and held: the deepest orchestral string, from E1 up. Sustains as long as the note; a dark, woody low end under strings",
    hold: { keep: 2.6, loop: 1.2 },
    release: 0.3,
    spacing: 3,
  },
  {
    name: "strings/pizzicato",
    from: "vsco",
    dirs: ["Strings/Cello Section/pizzT", "Strings/Violin Section/Pizz"],
    description:
      "string section pizzicato: plucked cellos below, plucked violins above, short and bouncy. The classic plucked-strings loop of film, trap and boom-bap",
    decay: 0.9,
    release: 0.08,
    spacing: 3,
  },
  {
    name: "strings/contrabass-pizz",
    from: "vsco",
    dirs: ["Strings/Solo Contrabass/Pizz"],
    description:
      "double bass plucked (pizzicato): the round, thumpy upright bass of jazz and soul, from E1 up. Short notes",
    decay: 1.2,
    release: 0.1,
    spacing: 3,
  },
  {
    name: "strings/harp",
    from: "vsco",
    dirs: ["Strings/Harp"],
    description:
      "concert harp, plucked: shimmering, bell-like strings across seven octaves. Arpeggios, glissando-like runs, dreamy intros",
    decay: 2.4,
    release: 0.3,
    spacing: 4,
  },
  {
    name: "brass/french-horn",
    from: "vsco",
    dirs: ["Brass/F Horn/sus"],
    description:
      "French horn, held: a round, noble, heroic brass tone. Sustains as long as the note; film-score swells, big chords with strings",
    hold: { keep: 2.4, loop: 1 },
    release: 0.25,
    spacing: 3,
  },
  {
    name: "brass/trumpet",
    from: "vsco",
    dirs: ["Brass/Trumpet/sus"],
    description:
      "trumpet, held: a bright, brassy, cutting tone from F#3 up. Sustains as long as the note; fanfares, stabs (short notes), soul horn lines",
    hold: { keep: 2.4, loop: 1 },
    release: 0.2,
    spacing: 3,
  },
  {
    name: "woodwinds/flute",
    from: "vsco",
    dirs: ["Woodwinds/Flute/susvib"],
    description:
      "concert flute with vibrato: airy, sweet and breathy, from C4 up. Sustains as long as the note; the flute loops of trap and soul samples",
    hold: { keep: 2.4, loop: 1 },
    release: 0.2,
    spacing: 3,
  },
  {
    name: "percussion/timpani",
    from: "vsco",
    dirs: ["Percussion/Timpani"],
    description:
      "orchestral timpani (kettle drums), struck: a deep, tuned boom with a long ring. Epic hits on the one, rolls (fast repeated notes), film-trailer drama; plays any low note",
    decay: 2.8,
    release: 0.4,
    spacing: 1,
    spectral: true,
  },
  {
    name: "percussion/glockenspiel",
    from: "vsco",
    dirs: ["Percussion/Glock"],
    description:
      "glockenspiel: small, bright metal bars struck with hard mallets, sparkling and bell-like, high register. Music-box melodies, twinkly hooks",
    decay: 1.8,
    release: 0.5,
    spacing: 1,
    level: -8,
    spectral: true,
  },
  {
    name: "woodwinds/alto-sax",
    from: "weresax",
    dirs: ["Samples/alto"],
    description:
      "alto saxophone, played loud and held: a bright, singing, slightly raspy reed tone from D♭3 up. Sustains as long as the note; jazz and soul leads, R&B and boom-bap sax hooks, smooth solos",
    hold: { keep: 2.4, loop: 1 },
    release: 0.2,
    spacing: 3,
  },
  {
    name: "woodwinds/tenor-sax",
    from: "vcsl",
    dirs: ["Aerophones/Reed Aerophones/Tenor Saxophone/Non-Vibrato"],
    description:
      "tenor saxophone, held without vibrato: a warm, husky, breathy reed tone, lower and darker than the alto, from A♭2 up. Sustains as long as the note; soulful jazz lines, late-night R&B, horn sections",
    hold: { keep: 2.4, loop: 1 },
    release: 0.2,
    spacing: 3,
  },
  {
    name: "vocals/aah",
    from: "vocal",
    dirs: ["Samples/vowel_sustain/a"],
    description:
      'a low male voice singing a held "aah", no words, from D2 to A♭3 (deep, warm, a little vibrato). Sustains as long as the note; stack it into choir-like pads, a wordless hook or melody, soul and gospel backing',
    hold: { keep: 2.6, loop: 1.2 },
    release: 0.35,
    spacing: 3,
    wavers: true,
  },
  {
    name: "vocals/ah-chops",
    from: "vocal",
    dirs: ["Samples/vowel_short/a"],
    description:
      'short sung "ah" stabs from a low male voice, no words, from D♭2 to B♭3: rhythmic vocal chops (play them an octave or two up for a brighter, pitched-up chop). Off-beats or fast patterns, for the chopped-vocal hooks of house, future bass, trap and pop',
    decay: 0.3,
    release: 0.05,
    spacing: 2,
    wavers: true,
  },
  // Bluegrass: fiddle, banjo, flat-top guitar and harmonica (the upright bass
  // is strings/contrabass-pizz). No CC0 mandolin or dobro was found.
  {
    name: "strings/fiddle",
    from: "vsco",
    dirs: ["Strings/Solo Violin/Arco Vib"],
    description:
      "solo fiddle (one violin, bowed, with vibrato) from G3 up: a single bright, singing, slightly gritty bowed string, not a section. Sustains as long as the note; bluegrass and old-time fiddle tunes, country lead lines, folk melodies, double stops (two notes at once)",
    hold: { keep: 2.4, loop: 1 },
    release: 0.25,
    spacing: 3,
  },
  {
    name: "strings/banjo",
    from: "ganjo",
    dirs: ["Common"],
    description:
      "banjo, plucked: bright, twangy, metallic and short, from E2 up. Fast picking rolls (repeating three-note patterns in steady 16ths), bluegrass and country, folk, Americana; quick notes ring better than long ones",
    decay: 1.4,
    release: 0.08,
    spacing: 2,
  },
  {
    name: "guitars/acoustic-guitar",
    from: "discord",
    dirs: ["Discord GM/Melodic/026-Acoustic Guitar (steel)"],
    description:
      "steel-string acoustic guitar (Martin dreadnought), plucked: warm, full, ringing, from E2 up. Bluegrass rhythm (bass note on the beat, chord on the off-beat), strummed chords (stack notes a step apart), flatpicked runs, folk, country and singer-songwriter",
    decay: 2.6,
    release: 0.2,
    spacing: 3,
  },
  {
    name: "woodwinds/harmonica",
    from: "vcsl",
    dirs: [
      "Aerophones/Free Aerophones/Harmonica-Hohner-Special20-C/Sustains/Normal",
    ],
    description:
      "harmonica (a diatonic blues harp in C), held: a reedy, breathy, slightly buzzy tone from middle C (C4) up. Sustains as long as the note; bluegrass and country fills, blues bends (slide between two notes), folk and Americana melodies, train-rhythm chugs (short repeated notes)",
    hold: { keep: 2.2, loop: 0.9 },
    release: 0.15,
    spacing: 1,
  },
];

/** The seconds an instrument without a hold keeps; every one has it. */
function decayOf(spec: Spec): number {
  if (spec.decay === undefined)
    throw new Error(`${spec.name} has neither a hold nor a decay`);
  return spec.decay;
}

/** The folder given on the command line for the instrument's source. */
function folderOf(spec: Spec): string {
  const folder = folders[spec.from];
  if (!folder) throw new Error(`no folder given for ${spec.from}`);
  return folder;
}

const NOTE = new Map([
  ["C", 0],
  ["D", 2],
  ["E", 4],
  ["F", 5],
  ["G", 7],
  ["A", 9],
  ["B", 11],
]);
/** The note a file's name gives, in its own octave numbering (C4 = 60):
 * `_C#4_` (VSCO, VCSL), `c4_` / `_bb3.` (Karoryfer, sfzinstruments: lowercase,
 * `b` for flat), `- A#4_2.` (ganjo). */
function namedMidi(file: string): number | undefined {
  const m = file.match(/(?:^|[_ ])([A-Ga-g])(#|b)?(-?\d)(?=_|\.)/);
  if (!m) return undefined;
  const accidental = m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0;
  const letter = (m[1] ?? "").toUpperCase();
  const semitone = NOTE.get(letter);
  if (semitone === undefined)
    throw new Error(`${file}: "${letter}" is not a note letter`);
  return 12 * (Number(m[3]) + 1) + semitone + accidental;
}
const LAYER = /_(vl?\d+|p+|mp|mf|f+)(?=_|\.)/;
/** The velocity layer a file's name gives (v1, mf, ...). */
const layerOf = (file: string) => file.match(LAYER)?.[1] ?? "";
/** The file's name without its layer: the same pitch (or drum) in every layer. */
const pitchKey = (file: string) => file.replace(LAYER, "");

/** An audio file as mono float samples at SR, decoded by ffmpeg. */
async function decode(path: string): Promise<Float32Array> {
  const bytes =
    await $`ffmpeg -v error -i ${path} -f f32le -ac 1 -ar ${SR} -`.arrayBuffer();
  return new Float32Array(bytes);
}

/** The pitch (Hz) of `x` from `at` seconds, by YIN, or undefined. */
function pitch(x: Float32Array, at: number): number | undefined {
  const W = 4096;
  const minLag = Math.floor(SR / 2500);
  const maxLag = Math.floor(SR / 28);
  const s = Math.min(
    Math.floor(at * SR),
    Math.max(0, x.length - W - maxLag - 1),
  );
  const d = new Float64Array(maxLag + 1);
  for (let lag = minLag; lag <= maxLag; lag++) {
    let sum = 0;
    for (let i = 0; i < W; i++) {
      const v = sample(x, s + i) - sample(x, s + i + lag);
      sum += v * v;
    }
    d[lag] = sum;
  }
  // Cumulative mean normalised difference, then the first dip under 0.15.
  const cm = new Float64Array(maxLag + 1);
  let run = 0;
  for (let lag = minLag; lag <= maxLag; lag++) {
    run += sample(d, lag);
    cm[lag] = (sample(d, lag) * (lag - minLag + 1)) / (run || 1);
  }
  let best = -1;
  for (let lag = minLag + 1; lag < maxLag; lag++)
    if (sample(cm, lag) < 0.15 && sample(cm, lag) <= sample(cm, lag + 1)) {
      best = lag;
      break;
    }
  if (best < 0) {
    let min = Infinity;
    for (let lag = minLag + 1; lag < maxLag; lag++)
      if (sample(cm, lag) < min) {
        min = sample(cm, lag);
        best = lag;
      }
    if (min > 0.35) return undefined;
  }
  const a = sample(cm, best - 1),
    b = sample(cm, best),
    c = sample(cm, best + 1);
  const shift = (a - c) / (2 * (a - 2 * b + c) || 1);
  return SR / (best + shift);
}

/** Within 1.5 semitones of `seed`, the pitch (Hz) whose first eight harmonics
 * hold the most energy in `seg` (Hann-windowed DFT). */
function harmonicPitch(seg: Float32Array, seed: number): number {
  const at = (hz: number) => {
    const w = (2 * Math.PI * hz) / SR;
    let re = 0,
      im = 0;
    for (let n = 0; n < seg.length; n++) {
      const v =
        sample(seg, n) * (0.5 - 0.5 * Math.cos((2 * Math.PI * n) / seg.length));
      re += v * Math.cos(w * n);
      im += v * Math.sin(w * n);
    }
    return Math.hypot(re, im);
  };
  let best = seed,
    bestScore = -1;
  for (let c = -150; c <= 150; c += 2) {
    const hz = seed * 2 ** (c / 1200);
    let score = 0;
    for (let k = 1; k <= 8 && k * hz < SR / 2; k++) score += at(k * hz);
    if (score > bestScore) {
      bestScore = score;
      best = hz;
    }
  }
  return best;
}

/** How far (cents) a voice may slide within the part that plays: further, and
 * no one tuning fits the take. */
const MAX_SLIDE = 40;

/** The pitch (Hz) of a wavering voice over the part heard longest (a held
 * note's loop, a short note's body; a singer can slide within a note), or
 * undefined when YIN finds none in half of its readings, or null (already
 * reported) when the pitch slides more than MAX_SLIDE between the part's
 * halves. */
function wavering(
  x: Float32Array,
  spec: Spec,
  file: string,
): number | undefined | null {
  const [from, to] = spec.hold
    ? [spec.hold.keep - spec.hold.loop, spec.hold.keep]
    : [0.04, Math.min(decayOf(spec), x.length / SR) - 0.12];
  const all: (number | undefined)[] = [];
  for (let t = from; t <= to; t += 0.02) all.push(pitch(x, t));
  const found = all
    .filter((v): v is number => v !== undefined)
    .sort((a, b) => a - b);
  if (!found.length || found.length * 2 < all.length) return undefined;
  // A sung vowel's strong upper harmonics can pull YIN up to a semitone off,
  // so the median reading only seeds the harmonic search. Its window is the
  // whole part (YIN's readings stop a window short of its end); on a 0.3 s
  // chop the longer window is what lands it.
  const end = spec.hold ? to : Math.min(decayOf(spec), x.length / SR) - 0.02;
  const seed = found[Math.floor(found.length / 2)];
  if (seed === undefined) throw new Error("no pitch readings to seed from");
  const a = Math.floor(from * SR);
  const m = Math.floor(((from + end) / 2) * SR);
  const b = Math.floor(end * SR);
  const hz = harmonicPitch(x.subarray(a, b), seed);
  const slide =
    1200 *
    Math.log2(
      harmonicPitch(x.subarray(m, b), hz) / harmonicPitch(x.subarray(a, m), hz),
    );
  if (Math.abs(slide) > MAX_SLIDE) {
    console.warn(`  ${file}: slides ${Math.round(slide)} cents, skipped`);
    return null;
  }
  return hz;
}

/**
 * The pitch (Hz) of a struck note: the lowest spectral peak at least 40% as
 * strong as the strongest, over one second from `at` (a timpani's pitch is
 * its lowest strong mode; a glockenspiel bar's is its strongest).
 */
function spectralPitch(x: Float32Array, at: number): number | undefined {
  const s = x.subarray(Math.floor(at * SR), Math.floor(at * SR) + SR);
  const bins: [number, number][] = [];
  for (let c = 0; c < 1200 * Math.log2(5000 / 30); c += 5) {
    const w = (2 * Math.PI * 30 * 2 ** (c / 1200)) / SR;
    let re = 0,
      im = 0;
    for (let n = 0; n < s.length; n++) {
      const v =
        sample(s, n) * (0.5 - 0.5 * Math.cos((2 * Math.PI * n) / s.length));
      re += v * Math.cos(w * n);
      im += v * Math.sin(w * n);
    }
    bins.push([30 * 2 ** (c / 1200), Math.hypot(re, im)]);
  }
  const peaks = bins.filter((b, k) => {
    const prev = bins[k - 1];
    const next = bins[k + 1];
    return (
      prev !== undefined &&
      next !== undefined &&
      b[1] > prev[1] &&
      b[1] >= next[1]
    );
  });
  const top = Math.max(...peaks.map((p) => p[1]));
  return peaks.find((p) => p[1] >= 0.4 * top)?.[0];
}

/** The RMS level of `x` between `from` and `to`. */
const rms = (x: Float32Array, from = 0, to = x.length) => {
  let s = 0;
  for (let i = from; i < to; i++) s += sample(x, i) * sample(x, i);
  return Math.sqrt(s / Math.max(1, to - from));
};

/** `x` from the first sample louder than -50 dBFS (minus 5 ms). */
function trimStart(x: Float32Array): Float32Array {
  const th = 10 ** (-50 / 20);
  let i = 0;
  while (i < x.length && Math.abs(sample(x, i)) < th) i++;
  return x.subarray(Math.max(0, i - Math.floor(0.005 * SR)));
}

/** A held note's cut and the loop's start and end in seconds. */
/** One recording's place in an instrument's index.json. */
type ZoneEntry = {
  root: number;
  file: string;
  tune: number;
  loop?: number[];
};

type LoopedCut = { y: Float32Array; loop: [number, number] };

/**
 * A held note cut to `keep` seconds whose last `loop` seconds loop
 * seamlessly. The loop end is moved (within one period of the pitch) to where
 * the waveform best matches the loop start, then its last 0.25 s crossfades
 * (equal power) into the 0.25 s before the loop start. Returns the cut and
 * the loop's start and end in seconds.
 */
function looped(
  x: Float32Array,
  keep: number,
  loop: number,
  hz: number,
): LoopedCut {
  const period = Math.round(SR / hz);
  let end = Math.floor(keep * SR);
  const start0 = end - Math.floor(loop * SR);
  const N = Math.floor(0.02 * SR);
  if (x.length < end + period + N)
    throw new Error(`a held recording is shorter than ${keep} s`);
  let bestEnd = end;
  let bestScore = -Infinity;
  for (let e = end - period; e <= end + period; e++) {
    let s = 0;
    for (let i = 0; i < N; i++) s += sample(x, start0 + i) * sample(x, e + i);
    if (s > bestScore) {
      bestScore = s;
      bestEnd = e;
    }
  }
  end = bestEnd;
  const X = Math.floor(0.25 * SR);
  const y = Float32Array.from(x.subarray(0, end));
  for (let i = 0; i < X; i++) {
    const a = i / X;
    const k = end - X + i;
    y[k] =
      sample(x, k) * Math.cos((a * Math.PI) / 2) +
      sample(x, start0 - X + i) * Math.sin((a * Math.PI) / 2);
  }
  return { y, loop: [start0 / SR, end / SR] };
}

/** A plucked or struck note cut to `keep` seconds, its last 40% faded out. */
function decayed(x: Float32Array, keep: number): Float32Array {
  const n = Math.min(x.length, Math.floor(keep * SR));
  const y = Float32Array.from(x.subarray(0, n));
  const f = Math.floor(n * 0.4);
  for (let i = 0; i < f; i++)
    y[n - f + i] =
      sample(y, n - f + i) * Math.cos(((i / f) * Math.PI) / 2) ** 2;
  return y;
}

/** Writes `y` times `gain`, clipped, as a 16-bit mono WAV at SR. */
async function writeWav(path: string, y: Float32Array, gain: number) {
  const pcm = Buffer.alloc(y.length * 2);
  for (let i = 0; i < y.length; i++)
    pcm.writeInt16LE(
      Math.round(Math.max(-1, Math.min(1, sample(y, i) * gain)) * 32767),
      i * 2,
    );
  const h = Buffer.alloc(44);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write("WAVEfmt ", 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(SR, 24);
  h.writeUInt32LE(SR * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(pcm.length, 40);
  writeFileSync(path, Buffer.concat([h, pcm]));
}

type Take = {
  file: string;
  x: Float32Array;
  midi: number;
  tune: number;
  hz: number;
};

/** One take per pitch from a folder, from the loudest layer that has that
 * pitch, its pitch measured. */
async function takes(dir: string, spec: Spec): Promise<Take[]> {
  const files = readdirSync(join(folderOf(spec), dir))
    .filter((f) => f.endsWith(".wav"))
    .sort();
  const decoded = await Promise.all(
    files.map(async (f) => ({
      file: f,
      x: trimStart(await decode(join(folderOf(spec), dir, f))),
    })),
  );
  // Layers by loudness (median RMS of their files); each pitch from the
  // loudest layer that has it.
  const layers = new Map<string, number[]>();
  for (const d of decoded)
    layers.set(layerOf(d.file), [
      ...(layers.get(layerOf(d.file)) ?? []),
      rms(d.x, 0, SR),
    ]);
  const median = (v: number[]) =>
    sample(
      [...v].sort((a, b) => a - b),
      Math.floor(v.length / 2),
    );
  const rank = [...layers]
    .sort((a, b) => median(b[1]) - median(a[1]))
    .map(([l]) => l);
  const best = new Map<string, (typeof decoded)[number]>();
  for (const d of decoded) {
    const had = best.get(pitchKey(d.file));
    if (!had || rank.indexOf(layerOf(d.file)) < rank.indexOf(layerOf(had.file)))
      best.set(pitchKey(d.file), d);
  }
  const at = spec.hold ? 0.6 : spec.spectral ? 0.05 : 0.12;
  const found: (Take & { named?: number })[] = [];
  for (const d of best.values()) {
    const hz = spec.spectral
      ? spectralPitch(d.x, at)
      : spec.wavers
        ? wavering(d.x, spec, d.file)
        : pitch(d.x, at);
    if (!hz) {
      if (hz === undefined)
        console.warn(`  ${d.file}: no clear pitch, skipped`);
      continue;
    }
    const sung = 69 + 12 * Math.log2(hz / 440);
    found.push({
      file: d.file,
      x: d.x,
      hz,
      midi: Math.round(sung),
      tune: Math.round((Math.round(sung) - sung) * 100),
      named: spec.spectral ? undefined : namedMidi(d.file),
    });
  }
  // The names' octave convention, by majority; a measured octave that
  // disagrees with it is an octave error of the detector, so the name's octave
  // wins. Within a semitone of the name, the measured note stands (a player
  // or singer can land a semitone off the file's name; `tune` is measured
  // against it). Further off, the detector locked onto an overtone, so the
  // name wins.
  const shifts = found.flatMap((t) =>
    t.named === undefined ? [] : [Math.round((t.midi - t.named) / 12)],
  );
  const shift = shifts.length ? median(shifts) : 0;
  for (const t of found) {
    if (t.named === undefined) continue;
    const want = t.named + 12 * shift;
    const off = t.midi - want;
    const semis = ((((off + 6) % 12) + 12) % 12) - 6;
    if (Math.abs(semis) <= 1) {
      const octaves = (off - semis) / 12;
      t.hz /= 2 ** octaves;
      t.midi -= 12 * octaves;
    } else {
      console.warn(
        `  ${t.file}: measured ${t.midi}, named ${want}; using the name`,
      );
      t.hz *= 2 ** ((want - t.midi) / 12);
      t.midi = want;
    }
  }
  // Of several takes of one note (round robins), the one closest in tune first:
  // the thinning below keeps the first of each note.
  return found.sort(
    (a, b) => a.midi - b.midi || Math.abs(a.tune) - Math.abs(b.tune),
  );
}

const index = JSON.parse(readFileSync(join(out, "index.json"), "utf8"));
for (const spec of INSTRUMENTS.filter(
  (s) => folders[s.from] && (!only || only.includes(s.name)),
)) {
  console.log(spec.name);
  let all: Take[] = [];
  for (const dir of spec.dirs) {
    const t = await takes(dir, spec);
    const top = all.at(-1)?.midi ?? -Infinity;
    all = [...all, ...t.filter((x) => x.midi > top)];
  }
  // Unique pitches, thinned to `spacing`.
  const kept: Take[] = [];
  for (const t of all) {
    const last = kept.at(-1);
    if (!last || t.midi - last.midi >= spec.spacing) kept.push(t);
  }
  const cut = kept.map((t) => {
    if (spec.hold) {
      const { y, loop } = looped(t.x, spec.hold.keep, spec.hold.loop, t.hz);
      return { t, y, loop };
    }
    return { t, y: decayed(t.x, decayOf(spec)), loop: undefined };
  });
  const levels = cut.map((c) => rms(c.y)).sort((a, b) => a - b);
  const gain =
    10 ** ((TARGET_DB + (spec.level ?? 0)) / 20) /
    sample(levels, Math.floor(levels.length / 2));
  let peak = 0;
  for (const c of cut)
    for (const v of c.y) peak = Math.max(peak, Math.abs(v * gain));
  const g = peak > 0.97 ? (gain * 0.97) / peak : gain;
  const dir = join(out, leafName(spec.name));
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const zones = [];
  for (const c of cut) {
    const file = `${c.t.midi}.wav`;
    await writeWav(join(dir, file), c.y, g);
    const zone: ZoneEntry = { root: c.t.midi, file, tune: c.t.tune };
    if (c.loop) zone.loop = c.loop.map((s) => Number(s.toFixed(5)));
    zones.push(zone);
    console.log(
      `  ${c.t.file} -> ${file} (${c.t.hz.toFixed(1)} Hz, ${c.t.tune} cents${c.loop ? `, loop ${c.loop[0].toFixed(2)}-${c.loop[1].toFixed(2)} s` : ""})`,
    );
  }
  console.log(
    `  ${zones.length} recordings, ${(20 * Math.log10(g)).toFixed(1)} dB`,
  );
  index[spec.name] = {
    description: spec.description,
    release: spec.release,
    late: true,
    license: "CC0-1.0",
    credit: SOURCES[spec.from].credit,
    source: `${SOURCES[spec.from].url}${spec.dirs.map(encodeURI).join(" + ")}`,
    zones,
  };
}
writeFileSync(join(out, "index.json"), `${JSON.stringify(index, null, 1)}\n`);
