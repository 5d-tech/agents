// PenGPT's decoder: a small transformer that emits pen moves one token at a
// time, told what to write (the text's bytes) or what to draw (a vector).
// This is a TypeScript port of the `Pen` class of PenGPT's web/index.html
// (https://github.com/greydanus/pengpt, Apache 2.0, Sam Greydanus), which is
// inference/pen.py in JavaScript. It must give the tokens the numpy pen
// gives: tests/pen.test.ts checks it against PenGPT's own fixture.

import type { Kernel, Matrix } from "./kernel.ts";
import type { Npz } from "./npz.ts";
import { metaNumber, Weights } from "./weights.ts";

/** The eight grid moves, then pen down and pen up: the ten base tokens. */
const DIRECTIONS: readonly (readonly [number, number])[] = [
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
  [0, -1],
  [1, -1],
];
export const DOWN = 8;
export const UP = 9;
const N_BASE = 10;
const EPS = 1.1920929e-7;
/** The newest model file format this reader knows. */
const FORMAT = 2;

/** A layer's weights. */
interface Layer {
  q: Matrix;
  kv: Matrix;
  proj: Matrix;
  qNorm: Float32Array;
  kNorm: Float32Array;
  crossQ: Matrix;
  crossKv: Matrix;
  crossProj: Matrix;
  crossQNorm: Float32Array;
  crossKNorm: Float32Array;
  fc: Matrix;
  fcOut: Matrix;
}

/** What a layer's cross-attention reads: keys and values of `n` rows. */
interface Told {
  K: Float32Array;
  V: Float32Array;
  n: number;
}

/** How one sequence is sampled. */
export interface Sampling {
  /** What a handwriting model is told: the text to write. */
  text?: string;
  /** What a drawing model is told: the vector of a phrase (`Words`).
   * Without one it draws what it likes. */
  vector?: Float32Array;
  /** The writer's (or source's) style vector: `Pen.style(name)`. */
  style: Float32Array;
  /** Words already written, as tokens, for the model to carry on from. */
  prefix?: readonly (readonly number[])[];
  /** 0 takes the most likely token. */
  temperature?: number;
  topK?: number;
  /** Uniform numbers in [0, 1), for sampling. */
  rng?: () => number;
  /** How hard the output is pushed towards what it is told; 1 is not at
   * all. Default 2 for a model trained for it, else 1. */
  guidance?: number;
  /** A drawing model: how much ink to use, in lengths of the longer side. */
  ink?: number;
  /** A drawing model: how many strokes to use. */
  strokes?: number;
}

/** x / rms(x), over `n` numbers from `from`. */
function rms(x: Float32Array, from = 0, n = x.length - from): Float32Array {
  let ss = 0;
  for (let i = from; i < from + n; i++) ss += x[i] * x[i];
  const k = 1 / Math.sqrt(ss / n + EPS);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = x[from + i] * k;
  return out;
}

/** Normalizes each head of `x` and scales it by `weight`, in place. */
function headnorm(x: Float32Array, weight: Float32Array, H: number) {
  const hd = weight.length;
  for (let h = 0; h < H; h++) {
    let ss = 0;
    for (let d = 0; d < hd; d++) ss += x[h * hd + d] ** 2;
    const k = 1 / Math.sqrt(ss / hd + EPS);
    for (let d = 0; d < hd; d++) x[h * hd + d] *= k * weight[d];
  }
  return x;
}

/** Rotates each head of `x` by the position's angles, in place. */
function rotate(
  x: Float32Array,
  cos: Float32Array,
  sin: Float32Array,
  H: number,
) {
  const half = cos.length;
  for (let h = 0; h < H; h++) {
    for (let d = 0, o = 2 * h * half; d < half; d++) {
      const a = x[o + d];
      const b = x[o + d + half];
      x[o + d] = a * cos[d] + b * sin[d];
      x[o + d + half] = b * cos[d] - a * sin[d];
    }
  }
}

/** One query attending over `n` rows of keys and values, per head. */
function attend(
  q: Float32Array,
  K: Float32Array,
  V: Float32Array,
  n: number,
  H: number,
): Float32Array {
  const C = q.length;
  const hd = C / H;
  const out = new Float32Array(C);
  const p = new Float32Array(n);
  const scale = hd ** -0.5;
  for (let h = 0; h < H; h++) {
    const o = h * hd;
    let top = Number.NEGATIVE_INFINITY;
    let total = 0;
    for (let j = 0; j < n; j++) {
      let a = 0;
      for (let d = 0, at = j * C + o; d < hd; d++) a += K[at + d] * q[o + d];
      p[j] = a * scale;
      top = Math.max(top, p[j]);
    }
    for (let j = 0; j < n; j++) {
      p[j] = Math.exp(p[j] - top);
      total += p[j];
    }
    for (let j = 0; j < n; j++) {
      const w = p[j] / total;
      for (let d = 0, at = j * C + o; d < hd; d++) out[o + d] += w * V[at + d];
    }
  }
  return out;
}

/** x += y. */
function add(x: Float32Array, y: Float32Array): void {
  for (let i = 0; i < x.length; i++) x[i] += y[i];
}

/** A seeded generator of uniform numbers in [0, 1) (mulberry32). */
export function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The [from, to) point ranges of a decoded sequence where the pen is down:
 * its strokes. Points are (x, y, down) triples. */
export function spans(points: Float32Array): [number, number][] {
  const out: [number, number][] = [];
  const n = points.length / 3;
  for (let i = 0, a = -1; i <= n; i++) {
    const down = i < n && points[3 * i + 2] === 1;
    if (down && a < 0) a = i;
    if (!down && a >= 0) {
      out.push([a, i]);
      a = -1;
    }
  }
  return out;
}

/** One PenGPT model: the handwriting model or the drawing model. */
export class Pen {
  /** Writers of a handwriting model, sources of a drawing model. The first
   * is the empty name: no one in particular. */
  readonly writers: readonly string[];
  /** The length of the vector a drawing model is told; 0 for handwriting. */
  readonly vector: number;
  /** The most bytes of text a handwriting model is told at once. */
  readonly maxTextLength: number;
  /** Model units per grid step. */
  readonly grid: number;
  readonly PAD: number;
  readonly END: number;
  /** Ends a word of handwriting. */
  readonly WORD: number;
  readonly BOS: number;

  readonly #w: Weights;
  readonly #kernel: Kernel;
  readonly #layers: Layer[];
  readonly #nHead: number;
  readonly #C: number;
  readonly #hd: number;
  readonly #bands: number;
  readonly #blockSize: number;
  readonly #maxSeqLength: number;
  readonly #penRotary: boolean;
  readonly #textEnd: number;
  readonly #labelDrop: number;
  readonly #hint: number;
  /** For each token, the grid points its moves pass through. */
  readonly #paths: [number, number][][];
  /** For each token, where its moves end. */
  readonly #deltas: [number, number][];
  readonly #freq: Float32Array;
  readonly #inv: Float32Array;
  readonly #seqFreq: Float32Array;
  readonly #penFreq: Float32Array;

  /** Reads a model from its arrays and places its weights in `kernel`. */
  constructor(arrays: Npz, kernel: Kernel) {
    const w = new Weights(arrays, kernel, ["meta", "merges", "writers"]);
    this.#w = w;
    this.#kernel = kernel;
    const meta = w.record("meta");
    const format = metaNumber(meta, "format", 1);
    if (format > FORMAT)
      throw new Error(
        `this model is in format ${format} and this reader knows up to format ${FORMAT}`,
      );
    this.vector = metaNumber(meta, "vector", 0);
    this.maxTextLength = metaNumber(meta, "max_text_length");
    this.grid = metaNumber(meta, "grid");
    this.#nHead = metaNumber(meta, "n_head");
    this.#bands = metaNumber(meta, "bands");
    this.#blockSize = metaNumber(meta, "block_size");
    this.#maxSeqLength = metaNumber(meta, "max_seq_length");
    this.#penRotary = metaNumber(meta, "pen_rotary", 0) !== 0;
    this.#textEnd = metaNumber(meta, "text_end", 0) !== 0 ? 1 : 0;
    this.#labelDrop = metaNumber(meta, "label_drop", 0);
    this.#hint = metaNumber(meta, "hint", 0);
    this.writers = w.strings("writers");

    const merges = w.integers("merges");
    const n = N_BASE + merges.length / 3;
    this.PAD = n;
    this.END = n + 1;
    this.WORD = n + 2;
    this.BOS = n + 3;
    const moves: (readonly [number, number])[][] = Array.from(
      { length: n + 4 },
      (_, i) => (i < 8 ? [DIRECTIONS[i]] : []),
    );
    for (let i = 0; i < merges.length; i += 3)
      moves[merges[i + 2]] = moves[merges[i]].concat(moves[merges[i + 1]]);
    this.#paths = moves.map((path) => {
      let x = 0;
      let y = 0;
      return path.map(([dx, dy]): [number, number] => {
        x += dx;
        y += dy;
        return [x, y];
      });
    });
    this.#deltas = this.#paths.map((p) => p[p.length - 1] ?? [0, 0]);

    const C = w.matrix("tok_emb.weight").cols;
    const nLayer = metaNumber(meta, "n_layer");
    const hd = C / this.#nHead;
    const half = hd / 2;
    const nq = hd >> 2;
    const mq = (half - nq) >> 1;
    this.#C = C;
    this.#hd = hd;
    this.#freq = Float32Array.from(
      { length: this.#bands },
      (_, k) => Math.PI / 2 ** (k + 1),
    );
    this.#inv = Float32Array.from(
      { length: half },
      (_, d) => 10000 ** -((2 * d) / hd),
    );
    this.#seqFreq = Float32Array.from(
      { length: nq },
      (_, k) => 10000 ** -(k / nq),
    );
    this.#penFreq = Float32Array.from(
      { length: mq },
      (_, k) => (2 * Math.PI) / (4 * 128 ** (k / Math.max(mq - 1, 1))),
    );
    this.#layers = Array.from({ length: nLayer }, (_, i) => {
      const at = (k: string) => `blocks.${i}.${k}.weight`;
      return {
        q: w.matrix(at("attn.q")),
        kv: w.matrix(at("attn.kv")),
        proj: w.matrix(at("attn.proj")),
        qNorm: w.vector(at("attn.q_norm")),
        kNorm: w.vector(at("attn.k_norm")),
        crossQ: w.matrix(at("cross_attn.q")),
        crossKv: w.matrix(at("cross_attn.kv")),
        crossProj: w.matrix(at("cross_attn.proj")),
        crossQNorm: w.vector(at("cross_attn.q_norm")),
        crossKNorm: w.vector(at("cross_attn.k_norm")),
        fc: w.matrix(at("fc")),
        fcOut: w.matrix(at("fc_out")),
      };
    });
  }

  /** The style vector of a writer (or source) by name. */
  style(writer: string): Float32Array {
    const index = this.writers.indexOf(writer);
    if (index < 0) throw new Error(`the model knows no writer "${writer}"`);
    return this.#kernel.row(this.#w.matrix("writer_emb.weight"), index);
  }

  /** The angles of position `t` with the pen at (px, py). */
  #rotary(t: number, px: number, py: number): [Float32Array, Float32Array] {
    const half = this.#hd / 2;
    const cos = new Float32Array(half);
    const sin = new Float32Array(half);
    const nq = this.#seqFreq.length;
    const mq = this.#penFreq.length;
    for (let d = 0; d < half; d++) {
      const a = !this.#penRotary
        ? t * this.#inv[d]
        : d < nq
          ? t * this.#seqFreq[d]
          : d < nq + mq
            ? px * this.#penFreq[d - nq]
            : py * this.#penFreq[d - nq - mq];
      cos[d] = Math.cos(a);
      sin[d] = Math.sin(a);
    }
    return [cos, sin];
  }

  /** What every layer's cross-attention reads for one telling. */
  #context(
    told: Pick<Sampling, "text" | "vector">,
    style: Float32Array,
    hints: readonly (readonly [number, number])[],
  ): Told[] {
    const w = this.#w;
    const kernel = this.#kernel;
    const C = this.#C;
    const H = this.#nHead;
    const rows = [rms(style)];
    if (this.vector) {
      if (told.text) throw new Error("a drawing model is told a vector");
      const vector = told.vector;
      const flags = new Float32Array(40);
      for (const [, id] of hints) flags[id - 258] = 1;
      if (vector?.some((x) => x !== 0)) {
        if (vector.length !== this.vector)
          throw new Error(
            `a drawing is told ${this.vector} numbers, not ${vector.length}`,
          );
        const c = kernel.matvec(w.matrix("ctx_proj.weight"), vector);
        add(c, kernel.row(w.matrix("ctx_slot.weight"), 0));
        for (let k = 0; k < 4; k++)
          rows.push(rms(c, (k * c.length) / 4, c.length / 4));
      }
      if (flags.some((x) => x !== 0))
        rows.push(rms(kernel.matvec(w.matrix("hint_proj.weight"), flags)));
    } else {
      if (told.vector) throw new Error("a handwriting model is told text");
      const ids = Array.from(
        new TextEncoder().encode(told.text ?? ""),
        (b) => b + 1,
      ).slice(0, this.maxTextLength - (this.#hint ? 4 : 0));
      if (this.#textEnd) ids.push(257);
      const at = ids.map((_, i) => i).concat(hints.map((h) => h[0]));
      ids.push(...hints.map((h) => h[1]));
      ids.forEach((id, k) => {
        const e = kernel.row(w.matrix("ctx_emb.weight"), id);
        add(e, kernel.row(w.matrix("ctx_pos_emb.weight"), at[k]));
        rows.push(rms(e));
      });
    }
    return this.#layers.map((L) => {
      const K = new Float32Array(rows.length * C);
      const V = new Float32Array(rows.length * C);
      rows.forEach((c, j) => {
        const kv = kernel.matvec(L.crossKv, c);
        K.set(headnorm(kv.subarray(0, C), L.crossKNorm, H), j * C);
        V.set(kv.subarray(C), j * C);
      });
      return { K, V, n: rows.length };
    });
  }

  /** Samples tokens until the model ends the sequence or its room runs
   * out, one token per step. */
  *raw(sampling: Sampling): Generator<number, void, void> {
    const w = this.#w;
    const kernel = this.#kernel;
    const C = this.#C;
    const H = this.#nHead;
    const temperature = sampling.temperature ?? 0;
    const rng = sampling.rng ?? Math.random;
    const guidance = sampling.guidance ?? (this.#labelDrop ? 2 : 1);
    if (guidance !== 1 && !this.#labelDrop)
      throw new Error("this model was not trained for guidance");
    const clip = (n: number) => Math.min(99, Math.max(0, Math.round(n)));
    const want = this.#hint
      ? [
          sampling.ink === undefined ? undefined : clip(2 * sampling.ink),
          sampling.strokes === undefined ? undefined : clip(sampling.strokes),
        ]
      : [];
    const hints: [number, number][] = [];
    want
      .flatMap((n) =>
        n === undefined ? [undefined, undefined] : [Math.floor(n / 10), n % 10],
      )
      .forEach((digit, k) => {
        if (digit !== undefined)
          hints.push([
            this.maxTextLength + this.#textEnd - 4 + k,
            258 + 10 * k + digit,
          ]);
      });

    const seq = [this.BOS];
    for (const word of sampling.prefix ?? [])
      seq.push(...word, this.WORD, this.WORD);
    const given = seq.length;
    const n = Math.min(this.#maxSeqLength, this.#blockSize);
    const tellings = guidance !== 1 ? [sampling, {}] : [sampling];
    const S = tellings.length;
    const cross = tellings.map((t) => this.#context(t, sampling.style, hints));
    const K = this.#layers.map(() =>
      tellings.map(() => new Float32Array(n * C)),
    );
    const V = this.#layers.map(() =>
      tellings.map(() => new Float32Array(n * C)),
    );
    const tok = w.matrix("tok_emb.weight");
    const head = w.matrix("head.weight");
    const residScale = w.vector("resid_scale");
    const x0Scale = w.vector("x0_scale");
    const penPos = this.#bands ? w.matrix("pen_pos_proj.weight") : undefined;
    const feats = new Float32Array(4 * this.#bands);
    let px = 0;
    let py = 0;
    for (let t = 0; t < n - 1; t++) {
      px += this.#deltas[seq[t]][0];
      py += this.#deltas[seq[t]][1];
      const e = kernel.row(tok, seq[t]);
      if (penPos) {
        for (let k = 0, B = this.#bands; k < B; k++) {
          feats[k] = Math.sin(px * this.#freq[k]);
          feats[B + k] = Math.cos(px * this.#freq[k]);
          feats[2 * B + k] = Math.sin(py * this.#freq[k]);
          feats[3 * B + k] = Math.cos(py * this.#freq[k]);
        }
        add(e, kernel.matvec(penPos, feats));
      }
      const x0 = rms(e);
      const [cos, sin] = this.#rotary(t, px, py);
      const xs = tellings.map(() => x0.slice());
      this.#layers.forEach((L, i) => {
        const a0 = residScale[i];
        const b0 = x0Scale[i];
        xs.forEach((x, s) => {
          for (let d = 0; d < C; d++) x[d] = a0 * x[d] + b0 * x0[d];
          const a = rms(x);
          const kv = kernel.matvec(L.kv, a);
          const q = headnorm(kernel.matvec(L.q, a), L.qNorm, H);
          const k = headnorm(kv.subarray(0, C), L.kNorm, H);
          rotate(q, cos, sin, H);
          rotate(k, cos, sin, H);
          K[i][s].set(k, t * C);
          V[i][s].set(kv.subarray(C), t * C);
          add(x, kernel.matvec(L.proj, attend(q, K[i][s], V[i][s], t + 1, H)));
          const cq = headnorm(kernel.matvec(L.crossQ, rms(x)), L.crossQNorm, H);
          const told = cross[s][i];
          add(
            x,
            kernel.matvec(L.crossProj, attend(cq, told.K, told.V, told.n, H)),
          );
          const h = kernel.matvec(L.fc, rms(x));
          for (let d = 0; d < h.length; d++) h[d] = Math.max(h[d], 0) ** 2;
          add(x, kernel.matvec(L.fcOut, h));
        });
      });
      if (t < given - 1) continue;
      const logp = xs.map((x) => {
        const l = kernel.matvec(head, rms(x));
        let top = Number.NEGATIVE_INFINITY;
        let total = 0;
        for (let i = 0; i < l.length; i++) {
          l[i] = 15 * Math.tanh(l[i] / 15);
          top = Math.max(top, l[i]);
        }
        for (let i = 0; i < l.length; i++) total += Math.exp(l[i] - top);
        const log = Math.log(total);
        return l.map((u) => u - top - log);
      });
      const mixed =
        S === 1
          ? logp[0]
          : logp[1].map((u, i) => u + guidance * (logp[0][i] - u));
      let next = 0;
      if (temperature > 0) {
        const floor = sampling.topK
          ? Float32Array.from(mixed).sort()[mixed.length - sampling.topK]
          : Number.NEGATIVE_INFINITY;
        let top = Number.NEGATIVE_INFINITY;
        let total = 0;
        for (let i = 0; i < mixed.length; i++) {
          mixed[i] =
            mixed[i] < floor
              ? Number.NEGATIVE_INFINITY
              : mixed[i] / temperature;
          top = Math.max(top, mixed[i]);
        }
        for (let i = 0; i < mixed.length; i++) {
          mixed[i] = Math.exp(mixed[i] - top);
          total += mixed[i];
        }
        let u = rng() * total;
        while (next < mixed.length - 1) {
          u -= mixed[next];
          if (u < 0) break;
          next++;
        }
      } else {
        for (let i = 1; i < mixed.length; i++)
          if (mixed[i] > mixed[next]) next = i;
      }
      seq.push(next);
      yield next;
      if (next === this.END) return;
    }
  }

  /** Samples a whole sequence and splits it into words of tokens. A word
   * the model did not finish is left out. */
  words(sampling: Sampling): number[][] {
    const out = [...this.raw(sampling)];
    const done = out[out.length - 1] === this.END;
    const words: number[][] = [[]];
    for (const t of done ? out.slice(0, -1) : out)
      t === this.WORD ? words.push([]) : words[words.length - 1].push(t);
    const full = words.filter((u) => u.length);
    return done ? full : full.slice(0, -1);
  }

  /** Tokens as points: (x, y, down) triples in model units, with each
   * stroke smoothed over three points. */
  decode(tokens: readonly number[]): Float32Array {
    const p: number[] = [];
    let x = 0;
    let y = 0;
    let down = false;
    for (const t of tokens) {
      if (t === DOWN) {
        down = true;
        p.push(x, y, 1);
      } else if (t === UP) {
        if (down) p.push(x, y, 0);
        down = false;
      } else if (this.#paths[t]?.length) {
        if (down)
          for (const [dx, dy] of this.#paths[t]) p.push(x + dx, y + dy, 1);
        x += this.#deltas[t][0];
        y += this.#deltas[t][1];
      }
    }
    const raw = Float32Array.from(p, (u, i) =>
      i % 3 === 2 ? u : u * this.grid,
    );
    const out = raw.slice();
    for (const [a, b] of spans(raw)) {
      for (let i = a + 1; b - a >= 3 && i < b - 1; i++) {
        out[3 * i] = (raw[3 * i - 3] + raw[3 * i] + raw[3 * i + 3]) / 3;
        out[3 * i + 1] = (raw[3 * i - 2] + raw[3 * i + 1] + raw[3 * i + 4]) / 3;
      }
    }
    return out;
  }
}
