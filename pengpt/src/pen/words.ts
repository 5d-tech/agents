// The reader of typed words: turns a phrase into the vector PenGPT's drawing
// model is told. The drawing model was trained on SigLIP 2 vectors, whose
// text half is 375 MB; PenGPT's web demo reads words with a small stand-in
// (the text tower of TinyCLIP, MIT licence, with a linear layer tuned to
// give SigLIP 2's vector), and this is a TypeScript port of that `Words`
// class of PenGPT's web/index.html (Apache 2.0, Sam Greydanus).

import type { Kernel } from "./kernel.ts";
import type { Npz } from "./npz.ts";
import { metaNumber, stringList, Weights } from "./weights.ts";

/** CLIP's word splitter. */
const SPLIT = /'s|'t|'re|'ve|'m|'ll|'d|\p{L}+|\p{N}|[^\s\p{L}\p{N}]+/gu;

/** CLIP's printable stand-in for each byte. */
const BYTES = (() => {
  const seen = (b: number) =>
    (b >= 33 && b <= 126) || (b >= 161 && b <= 172) || b >= 174;
  let n = 0;
  return Array.from({ length: 256 }, (_, b) =>
    String.fromCharCode(seen(b) ? b : 256 + n++),
  );
})();

/** The error function (Abramowitz and Stegun 7.1.26), for GELU. */
function erf(x: number): number {
  const t = 1 / (1 + 0.3275911 * Math.abs(x));
  const y =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) *
      t +
      0.254829592) *
      t *
      Math.exp(-x * x);
  return x < 0 ? -y : y;
}

/** Layer normalization. */
function norm(
  x: Float32Array,
  weight: Float32Array,
  bias: Float32Array,
  eps: number,
): Float32Array {
  const n = x.length;
  const out = new Float32Array(n);
  let mean = 0;
  let v = 0;
  for (let i = 0; i < n; i++) mean += x[i] / n;
  for (let i = 0; i < n; i++) v += (x[i] - mean) ** 2 / n;
  const k = 1 / Math.sqrt(v + eps);
  for (let i = 0; i < n; i++) out[i] = (x[i] - mean) * k * weight[i] + bias[i];
  return out;
}

/** A small text tower: phrase in, unit vector out. */
export class Words {
  readonly #w: Weights;
  readonly #ids: Map<string, number>;
  readonly #ranks: Map<string, number>;
  readonly #bos: number;
  readonly #eos: number;
  readonly #positions: number;
  readonly #width: number;
  readonly #nHead: number;
  readonly #nLayer: number;
  readonly #eps: number;
  readonly #said = new Map<string, Float32Array>();

  /** Reads the tower from its arrays and places its weights in the kernel. */
  constructor(arrays: Npz, kernel: Kernel) {
    const w = new Weights(arrays, kernel, ["meta", "tokenizer"]);
    this.#w = w;
    const meta = w.record("meta");
    this.#bos = metaNumber(meta, "bos");
    this.#eos = metaNumber(meta, "eos");
    this.#positions = metaNumber(meta, "positions");
    this.#width = metaNumber(meta, "width");
    this.#nHead = metaNumber(meta, "n_head");
    this.#nLayer = metaNumber(meta, "n_layer");
    this.#eps = metaNumber(meta, "eps");
    const tokenizer = w.record("tokenizer");
    this.#ids = new Map(stringList(tokenizer, "vocab").map((t, i) => [t, i]));
    this.#ranks = new Map(
      stringList(tokenizer, "merges").map((p, i) => [p, i]),
    );
  }

  /** The phrase as CLIP token ids, between its start and end tokens. */
  tokens(text: string): number[] {
    const out = [this.#bos];
    const words =
      text.normalize("NFC").replace(/\s+/gu, " ").toLowerCase().match(SPLIT) ??
      [];
    for (const word of words) {
      const s = Array.from(new TextEncoder().encode(word), (b) => BYTES[b]);
      s[s.length - 1] += "</w>";
      for (;;) {
        let best = Number.POSITIVE_INFINITY;
        let at = -1;
        for (let i = 0; i < s.length - 1; i++) {
          const r = this.#ranks.get(`${s[i]} ${s[i + 1]}`);
          if (r !== undefined && r < best) {
            best = r;
            at = i;
          }
        }
        if (at < 0) break;
        const a = s[at];
        const b = s[at + 1];
        for (let i = 0; i < s.length - 1; i++)
          if (s[i] === a && s[i + 1] === b) s.splice(i, 2, a + b);
      }
      for (const piece of s) out.push(this.#ids.get(piece) ?? this.#eos);
    }
    return [...out.slice(0, this.#positions - 1), this.#eos];
  }

  /** `W x + b` for the layer `name`. */
  #linear(name: string, x: Float32Array): Float32Array {
    const out = this.#w.kernel.matvec(this.#w.matrix(`${name}.weight`), x);
    const b = this.#w.vector(`${name}.bias`);
    for (let i = 0; i < out.length; i++) out[i] += b[i];
    return out;
  }

  /** The vector for a phrase, of unit length. Remembered per phrase. */
  encode(text: string): Float32Array {
    const known = this.#said.get(text);
    if (known) return known;
    const w = this.#w;
    const C = this.#width;
    const H = this.#nHead;
    const hd = C / H;
    const eps = this.#eps;
    const tokenTable = w.matrix("embeddings.token_embedding.weight");
    const positionTable = w.matrix("embeddings.position_embedding.weight");
    let x = this.tokens(text).map((id, t) => {
      const e = w.kernel.row(tokenTable, id);
      const p = w.kernel.row(positionTable, t);
      for (let d = 0; d < C; d++) e[d] += p[d];
      return e;
    });
    for (let l = 0; l < this.#nLayer; l++) {
      const p = `encoder.layers.${l}.`;
      const n1w = w.vector(`${p}layer_norm1.weight`);
      const n1b = w.vector(`${p}layer_norm1.bias`);
      const n2w = w.vector(`${p}layer_norm2.weight`);
      const n2b = w.vector(`${p}layer_norm2.bias`);
      const h = x.map((u) => norm(u, n1w, n1b, eps));
      const q = h.map((u) => this.#linear(`${p}self_attn.q_proj`, u));
      const k = h.map((u) => this.#linear(`${p}self_attn.k_proj`, u));
      const v = h.map((u) => this.#linear(`${p}self_attn.v_proj`, u));
      x = x.map((u, t) => {
        const a = new Float32Array(C);
        for (let j = 0; j < H; j++) {
          // Causal: position t reads positions 0 to t.
          const s = new Float32Array(t + 1);
          let top = Number.NEGATIVE_INFINITY;
          for (let i = 0; i <= t; i++) {
            let dot = 0;
            for (let d = j * hd; d < (j + 1) * hd; d++)
              dot += q[t][d] * k[i][d];
            s[i] = dot * hd ** -0.5;
            top = Math.max(top, s[i]);
          }
          let total = 0;
          for (let i = 0; i <= t; i++) {
            s[i] = Math.exp(s[i] - top);
            total += s[i];
          }
          for (let i = 0; i <= t; i++)
            for (let d = j * hd; d < (j + 1) * hd; d++)
              a[d] += (s[i] / total) * v[i][d];
        }
        const y = this.#linear(`${p}self_attn.out_proj`, a);
        for (let d = 0; d < C; d++) y[d] += u[d];
        const m = this.#linear(`${p}mlp.fc1`, norm(y, n2w, n2b, eps));
        for (let d = 0; d < m.length; d++)
          m[d] *= 0.5 * (1 + erf(m[d] / Math.SQRT2));
        const out = this.#linear(`${p}mlp.fc2`, m);
        for (let d = 0; d < C; d++) out[d] += y[d];
        return out;
      });
    }
    const last = norm(
      x[x.length - 1],
      w.vector("final_layer_norm.weight"),
      w.vector("final_layer_norm.bias"),
      eps,
    );
    const out = this.#linear("head", last);
    let ss = 0;
    for (let d = 0; d < out.length; d++) ss += out[d] * out[d];
    const length = Math.sqrt(ss);
    for (let d = 0; d < out.length; d++) out[d] /= length;
    this.#said.set(text, out);
    return out;
  }
}
