// The matrix kernel of the pen: weights are stored as int8 rows with one
// float scale per row, and a matrix-vector product is most of the cost of a
// token. The products run in a 37-line WebAssembly SIMD kernel
// (PenGPT's web/matvec.wat, Apache 2.0, kept here as base64), with the
// weights inside its memory; plain JavaScript is the fallback and the check.

/** PenGPT's web/matvec.wat, assembled: exports `memory` and
 * `matvec(q, s, x, out, rows, cols)`. It imports nothing. */
const MATVEC =
  "AGFzbQEAAAABCgFgBn9/f39/fwADAgEABQMBAAEHEwIGbWVtb3J5AgAGbWF0dmVjAAAKoQIBngIDBH8DewF9IAVBeHEhCAJAA0AgBiAETw0B/QwAAAAAAAAAAAAAAAAAAAAAIQr9DAAAAAAAAAAAAAAAAAAAAAAhC0EAIQcCQANAIAcgCE8NASAAIAdq/QEDACEMIAIgB0ECdGohCSAKIAz9pwH9+gEgCf0ABAD95gH95AEhCiALIAz9qAH9+gEgCf0ABBD95gH95AEhCyAHQQhqIQcMAAsLIAogC/3kASEKIAr9HwAgCv0fAZIgCv0fAiAK/R8DkpIhDQJAA0AgByAFTw0BIA0gACAHaiwAALIgAiAHQQJ0aioCAJSSIQ0gB0EBaiEHDAALCyADIAZBAnRqIA0gASAGQQJ0aioCAJQ4AgAgACAFaiEAIAZBAWohBgwACwsL";

const PAGE = 65536;
/** The most rows or columns of a matrix the WebAssembly kernel multiplies:
 * its input and output vectors each have one page. */
const MAX_SIDE = PAGE / 4;

/** A quantized matrix: `rows` x `cols` int8 values and a scale per row.
 * Its values are in `q`, or in the kernel's memory at `at`. */
export interface Matrix {
  rows: number;
  cols: number;
  scale: Float32Array;
  q: Int8Array | undefined;
  /** Offsets in the kernel's memory, when the matrix lives there. */
  at: number;
  scaleAt: number;
}

interface Simd {
  memory: WebAssembly.Memory;
  matvec: (
    q: number,
    s: number,
    x: number,
    out: number,
    rows: number,
    cols: number,
  ) => void;
  /** Where the input and output vectors go. */
  x: number;
  out: number;
  /** The next free byte. */
  next: number;
}

/** Starts the WebAssembly kernel, or says why it cannot run here. */
function startSimd(): Simd {
  const bytes = Uint8Array.from(atob(MATVEC), (c) => c.charCodeAt(0));
  const instance = new WebAssembly.Instance(new WebAssembly.Module(bytes));
  const { memory, matvec } = instance.exports;
  if (!(memory instanceof WebAssembly.Memory) || !(matvec instanceof Function))
    throw new Error("the matvec kernel has unexpected exports");
  const x = memory.buffer.byteLength;
  memory.grow(2);
  return {
    memory,
    matvec: (q, s, xAt, out, rows, cols) => {
      matvec(q, s, xAt, out, rows, cols);
    },
    x,
    out: x + PAGE,
    next: x + 2 * PAGE,
  };
}

/** Multiplies quantized matrices by vectors. */
export class Kernel {
  readonly #simd: Simd | undefined;

  /** `simd: false` keeps every matrix in JavaScript (the reference). */
  constructor(options: { simd?: boolean } = {}) {
    let simd: Simd | undefined;
    if (options.simd !== false) {
      try {
        simd = startSimd();
      } catch {
        simd = undefined;
      }
    }
    this.#simd = simd;
  }

  /** Whether products run in WebAssembly SIMD. */
  get fast(): boolean {
    return this.#simd !== undefined;
  }

  /** Makes room for `bytes` of matrices, so that memory grows once. */
  reserve(bytes: number): void {
    const simd = this.#simd;
    if (!simd) return;
    const missing = simd.next + bytes - simd.memory.buffer.byteLength;
    if (missing > 0) simd.memory.grow(Math.ceil(missing / PAGE));
  }

  /** The bytes `reserve` should be told for one matrix. */
  static bytesOf(rows: number, cols: number): number {
    return rows * cols + 4 * rows + 8;
  }

  /** Takes a matrix in; with the fast kernel its values move into the
   * kernel's memory and `q` is let go. */
  place(q: Int8Array, scale: Float32Array, rows: number, cols: number): Matrix {
    if (q.length !== rows * cols || scale.length !== rows)
      throw new Error("a weight matrix does not have the size it claims");
    const simd = this.#simd;
    if (!simd || rows > MAX_SIDE || cols > MAX_SIDE)
      return { rows, cols, scale, q, at: 0, scaleAt: 0 };
    this.reserve(Kernel.bytesOf(rows, cols));
    const at = simd.next;
    const scaleAt = (at + q.length + 3) & ~3;
    new Int8Array(simd.memory.buffer).set(q, at);
    new Float32Array(simd.memory.buffer).set(scale, scaleAt >> 2);
    simd.next = scaleAt + 4 * rows;
    return { rows, cols, scale, q: undefined, at, scaleAt };
  }

  /** `W x`: a new vector of `W.rows` numbers. */
  matvec(W: Matrix, x: Float32Array): Float32Array {
    const simd = this.#simd;
    if (W.q || !simd) return matvecJs(W, x);
    const floats = new Float32Array(simd.memory.buffer);
    floats.set(x.length > W.cols ? x.subarray(0, W.cols) : x, simd.x >> 2);
    simd.matvec(W.at, W.scaleAt, simd.x, simd.out, W.rows, W.cols);
    return floats.slice(simd.out >> 2, (simd.out >> 2) + W.rows);
  }

  /** Row `i` of `W` as floats (an embedding lookup). */
  row(W: Matrix, i: number): Float32Array {
    if (!Number.isInteger(i) || i < 0 || i >= W.rows)
      throw new Error(`row ${i} is outside a table of ${W.rows}`);
    const simd = this.#simd;
    const q =
      W.q ??
      (simd
        ? new Int8Array(simd.memory.buffer, W.at + i * W.cols, W.cols)
        : undefined);
    if (!q) throw new Error("a weight matrix has no values");
    const from = W.q ? i * W.cols : 0;
    const out = new Float32Array(W.cols);
    const s = W.scale[i];
    for (let j = 0; j < W.cols; j++) out[j] = q[from + j] * s;
    return out;
  }
}

/** The product in plain JavaScript, four sums at a time. */
function matvecJs(W: Matrix, x: Float32Array): Float32Array {
  const q = W.q;
  if (!q) throw new Error("a weight matrix has no values");
  const { rows, cols, scale } = W;
  const out = new Float32Array(rows);
  const c4 = cols & ~3;
  for (let i = 0, o = 0; i < rows; i++, o += cols) {
    let a = 0;
    let b = 0;
    let d = 0;
    let e = 0;
    let j = 0;
    for (; j < c4; j += 4) {
      a += q[o + j] * x[j];
      b += q[o + j + 1] * x[j + 1];
      d += q[o + j + 2] * x[j + 2];
      e += q[o + j + 3] * x[j + 3];
    }
    for (; j < cols; j++) a += q[o + j] * x[j];
    out[i] = (a + b + d + e) * scale[i];
  }
  return out;
}
