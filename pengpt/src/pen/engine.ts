// PenGPT as the agent uses it: one weights file in, handwriting and drawings
// out, as strokes. Inference runs here, in the agent's process; nothing
// else is asked of a server. The handwriting model (6 MB) loads at once,
// the drawing model and its reader of words (76 MB) on the first drawing.

import { readFileSync } from "node:fs";
import { Kernel } from "./kernel.ts";
import { readNpz } from "./npz.ts";
import { mulberry, Pen, spans, UP } from "./pen.ts";
import { Words } from "./words.ts";

/** Wire units per model unit: strokes are integers, a thousandth each. */
export const UNITS = 1000;

/** One stroke: x0, y0, x1, y1, ... in wire units. */
export type Stroke = number[];

/** One written word. Its strokes start at x = 0 and sit on the baseline
 * y = 0 (up is negative). No strokes: the pen could not write the word. */
export interface WrittenWord {
  word: string;
  width: number;
  strokes: Stroke[];
}

export interface WriteOptions {
  /** A hand from `hands`. Default: the first. */
  hand?: string;
  /** 0 writes the most likely ink (neat); up to about 0.7 loosens it. */
  loose?: number;
  seed?: number;
  signal?: AbortSignal;
}

export interface DrawOptions {
  /** How hard the drawing is pushed towards its words: 1 not at all, 2 the
   * default, 4 very literal. */
  guidance?: number;
  /** How much ink to use, 1 (sparse) to 14 (dense). Default: the model's
   * choice. */
  ink?: number;
  seed?: number;
  signal?: AbortSignal;
}

/** What the agent needs of PenGPT; tests give a scripted one. */
export interface PenGPT {
  /** The hands the handwriting model knows; the first is the default. */
  readonly hands: readonly string[];
  /** Writes text by hand, one word at a time. */
  write(text: string, options?: WriteOptions): AsyncGenerator<WrittenWord>;
  /** Draws what a phrase describes, one stroke at a time, inside the square
   * from -620 to 620 on both axes. */
  draw(prompt: string, options?: DrawOptions): AsyncGenerator<Stroke>;
}

/** Lets the server answer other requests between steps of inference. */
function breath(): Promise<void> {
  return new Promise((resume) => setImmediate(resume));
}

/** Text as the handwriting model can be told it: ASCII, single spaces. */
export function plainText(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[\u{2018}\u{2019}\u{2032}]/gu, "'")
    .replace(/[\u{201c}\u{201d}\u{2033}]/gu, '"')
    .replace(/[\u{2010}-\u{2015}]/gu, "-")
    .replace(/\u{2026}/gu, "...")
    .replace(/[^\x20-\x7e\s]/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
}

/** One stroke of decoded points, moved left by `dx` model units. */
function strokeOf(
  points: Float32Array,
  [a, b]: [number, number],
  dx = 0,
): Stroke {
  const out: Stroke = [];
  for (let i = a; i < b; i++)
    out.push(
      Math.round((points[3 * i] - dx) * UNITS),
      Math.round(points[3 * i + 1] * UNITS),
    );
  return out;
}

/** PenGPT from its weights file (pengpt.npz of the PenGPT release). */
export class PenEngine implements PenGPT {
  readonly hands: readonly string[];
  readonly #kernel: Kernel;
  readonly #hand: Pen;
  #bytes: Uint8Array | undefined;
  #sketch: { pen: Pen; words: Words } | undefined;

  /** Reads the handwriting model now. `simd: false` runs in plain
   * JavaScript. */
  constructor(file: string, options: { simd?: boolean } = {}) {
    this.#bytes = new Uint8Array(readFileSync(file));
    this.#kernel = new Kernel(options);
    this.#hand = new Pen(readNpz(this.#bytes, "hand"), this.#kernel);
    const named = this.#hand.writers.filter((w) => w !== "");
    // "sam" is the hand the model's author wrote himself.
    this.hands = named.includes("sam")
      ? ["sam", ...named.filter((w) => w !== "sam")]
      : named;
  }

  /** Whether matrix products run in WebAssembly SIMD. */
  get fast(): boolean {
    return this.#kernel.fast;
  }

  /** Reads the drawing model and its reader of words, once. */
  loadSketch(): { pen: Pen; words: Words } {
    if (this.#sketch) return this.#sketch;
    const bytes = this.#bytes;
    if (!bytes)
      throw new Error("the weights were let go before they were read");
    this.#sketch = {
      pen: new Pen(readNpz(bytes, "sketch"), this.#kernel),
      words: new Words(readNpz(bytes, "words"), this.#kernel),
    };
    this.#bytes = undefined;
    return this.#sketch;
  }

  async *write(
    text: string,
    options: WriteOptions = {},
  ): AsyncGenerator<WrittenWord> {
    const pen = this.#hand;
    const style = pen.style(options.hand ?? this.hands[0] ?? "");
    const temperature = Math.min(1, Math.max(0, options.loose ?? 0));
    const rng = mulberry(options.seed ?? 0);
    const texts = plainText(text).split(" ").filter(Boolean);
    const bytes = (s: string) => new TextEncoder().encode(s).length;
    let prior: string[] = [];
    let priorTokens: number[][] = [];
    // Two words at a time, each pair told the word before it, so that the
    // hand and the baseline carry over.
    for (let i = 0; i < texts.length; i += 2) {
      options.signal?.throwIfAborted();
      const chunk = texts.slice(i, i + 2);
      if (bytes([...prior, ...chunk].join(" ")) > pen.maxTextLength) {
        prior = [];
        priorTokens = [];
      }
      let tokens = pen.words({
        text: [...prior, ...chunk].join(" "),
        style,
        prefix: priorTokens,
        temperature,
        rng,
      });
      for (const word of chunk.slice(tokens.length))
        tokens.push(
          pen.words({ text: word, style, temperature, rng })[0] ?? [],
        );
      tokens = tokens.slice(0, chunk.length);
      for (const [k, word] of chunk.entries()) {
        const points = pen.decode(tokens[k]);
        let lo = Number.POSITIVE_INFINITY;
        let hi = Number.NEGATIVE_INFINITY;
        for (let j = 0; j < points.length; j += 3) {
          lo = Math.min(lo, points[j]);
          hi = Math.max(hi, points[j]);
        }
        const strokes = spans(points).map((span) => strokeOf(points, span, lo));
        yield {
          word,
          width: strokes.length ? Math.round((hi - lo) * UNITS) : 0,
          strokes,
        };
      }
      await breath();
      const whole = tokens.every((t) => t.length);
      prior = whole ? chunk.slice(-1) : [];
      priorTokens = whole ? tokens.slice(-1) : [];
    }
  }

  async *draw(
    prompt: string,
    options: DrawOptions = {},
  ): AsyncGenerator<Stroke> {
    const { pen, words } = this.loadSketch();
    const vector = words.encode(prompt.toLowerCase().trim());
    await breath();
    const tokens: number[] = [];
    let sent = 0;
    let rested = performance.now();
    /** The strokes that are finished and not yet given. */
    const finished = (): Stroke[] => {
      const points = pen.decode(tokens);
      const found = spans(points);
      const out: Stroke[] = [];
      while (sent < found.length) out.push(strokeOf(points, found[sent++]));
      return out;
    };
    for (const token of pen.raw({
      vector,
      style: pen.style(""),
      temperature: 0.6,
      rng: mulberry(options.seed ?? 0),
      guidance: options.guidance,
      ink: options.ink,
    })) {
      if (token < pen.PAD) tokens.push(token);
      // A stroke is finished when the pen lifts.
      if (token === UP) yield* finished();
      if (performance.now() - rested > 12) {
        await breath();
        options.signal?.throwIfAborted();
        rested = performance.now();
      }
    }
    yield* finished();
  }
}
