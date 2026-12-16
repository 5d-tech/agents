// A model file's arrays as the pen uses them: quantized matrices placed in
// the kernel, float vectors, lists of names, and the `meta` record.

import { isRecord, readNumber, readString } from "@5d-tech/agent-core";
import { type JsonObject, parseJsonText } from "@portal-protocol/core/v1";
import { Kernel, type Matrix } from "./kernel.ts";
import type { Npz } from "./npz.ts";

/** The arrays of one model. */
export class Weights {
  readonly kernel: Kernel;
  readonly #matrices = new Map<string, Matrix>();
  readonly #vectors = new Map<string, Float32Array>();
  readonly #arrays: Npz;

  /** Places every matrix of `arrays` in `kernel`; `skip` names the arrays
   * that are not weights. */
  constructor(arrays: Npz, kernel: Kernel, skip: readonly string[]) {
    this.kernel = kernel;
    this.#arrays = arrays;
    const matrices: [string, Int8Array, Float32Array, number, number][] = [];
    for (const [name, array] of arrays) {
      if (skip.includes(name) || name.endsWith(".scale")) continue;
      const values = array.numbers;
      if (!values) continue;
      const [rows, cols] = array.dims;
      if (array.dims.length === 2 && rows !== undefined && cols !== undefined) {
        const scale = arrays.get(`${name}.scale`)?.numbers;
        if (!(values instanceof Int8Array) || !(scale instanceof Float32Array))
          throw new Error(`${name} is not a quantized matrix`);
        matrices.push([name, values, scale, rows, cols]);
      } else {
        this.#vectors.set(name, Float32Array.from(values));
      }
    }
    kernel.reserve(
      matrices.reduce((n, m) => n + Kernel.bytesOf(m[3], m[4]), 0),
    );
    for (const [name, q, scale, rows, cols] of matrices)
      this.#matrices.set(name, kernel.place(q, scale, rows, cols));
  }

  /** The matrix `name`; throws when the model has none. */
  matrix(name: string): Matrix {
    const found = this.#matrices.get(name);
    if (!found) throw new Error(`the model has no matrix ${name}`);
    return found;
  }

  /** The vector `name`; throws when the model has none. */
  vector(name: string): Float32Array {
    const found = this.#vectors.get(name);
    if (!found) throw new Error(`the model has no vector ${name}`);
    return found;
  }

  /** The integers of the array `name`. */
  integers(name: string): number[] {
    const found = this.#arrays.get(name)?.numbers;
    if (!found) throw new Error(`the model has no array ${name}`);
    return Array.from(found);
  }

  /** The strings of the array `name`. */
  strings(name: string): string[] {
    const found = this.#arrays.get(name)?.strings;
    if (!found) throw new Error(`the model has no names ${name}`);
    return found;
  }

  /** The JSON object kept as text in the array `name`: one string, or
   * UTF-8 bytes. */
  record(name: string): JsonObject {
    const array = this.#arrays.get(name);
    const text =
      array?.strings?.[0] ??
      (array?.numbers instanceof Uint8Array
        ? new TextDecoder().decode(array.numbers)
        : undefined);
    const value = text === undefined ? undefined : parseJsonText(text);
    if (!isRecord(value)) throw new Error(`the model's ${name} is unreadable`);
    return value;
  }
}

/** The number `key` of a model's meta record, or `fallback`. */
export function metaNumber(
  meta: JsonObject,
  key: string,
  fallback?: number,
): number {
  const value = meta[key];
  const number = value === true ? 1 : value === false ? 0 : readNumber(value);
  if (number !== undefined) return number;
  if (fallback !== undefined) return fallback;
  throw new Error(`the model's meta has no ${key}`);
}

/** The strings of the array `key` of a JSON record. */
export function stringList(record: JsonObject, key: string): string[] {
  const value = record[key];
  if (!Array.isArray(value)) throw new Error(`${key} is not a list`);
  return value.map((item) => {
    const text = readString(item);
    if (text === undefined) throw new Error(`${key} holds a non-string`);
    return text;
  });
}
