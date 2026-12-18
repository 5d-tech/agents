// Reads a NumPy .npz archive: a zip of .npy arrays. PenGPT's weights file is
// one archive that holds three models, each under a folder of its own
// (`hand/`, `sketch/`, `words/`); `readNpz` reads one folder at a time.

import { inflateRawSync } from "node:zlib";

/** The numeric arrays a model file holds. */
export type Numbers =
  | Int8Array
  | Uint8Array
  | Int16Array
  | Int32Array
  | Float32Array
  | Float64Array;

/** One array: numbers, or strings for an array of text. */
export interface NpyArray {
  dims: number[];
  numbers?: Numbers;
  strings?: string[];
}

/** One folder of an archive: array name (without the folder) to array. */
export type Npz = Map<string, NpyArray>;

interface Entry {
  name: string;
  /** 0: stored. 8: deflate. */
  method: number;
  /** Compressed size. */
  size: number;
  /** Offset of the local header. */
  at: number;
}

const END_OF_DIRECTORY = 0x06054b50;
const DIRECTORY_ENTRY = 0x02014b50;

/** The archive's central directory. */
function entries(bytes: Uint8Array): Entry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== END_OF_DIRECTORY) end--;
  if (end < 0) throw new Error("not a zip archive: it has no directory");
  const count = view.getUint16(end + 10, true);
  const decoder = new TextDecoder();
  const out: Entry[] = [];
  let p = view.getUint32(end + 16, true);
  for (let k = 0; k < count; k++) {
    if (view.getUint32(p, true) !== DIRECTORY_ENTRY)
      throw new Error("the zip directory is damaged");
    const nameLength = view.getUint16(p + 28, true);
    out.push({
      name: decoder.decode(bytes.subarray(p + 46, p + 46 + nameLength)),
      method: view.getUint16(p + 10, true),
      size: view.getUint32(p + 20, true),
      at: view.getUint32(p + 42, true),
    });
    p +=
      46 +
      nameLength +
      view.getUint16(p + 30, true) +
      view.getUint16(p + 32, true);
  }
  return out;
}

/** The uncompressed bytes of one entry. */
function body(bytes: Uint8Array, entry: Entry): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const from =
    entry.at +
    30 +
    view.getUint16(entry.at + 26, true) +
    view.getUint16(entry.at + 28, true);
  const packed = bytes.subarray(from, from + entry.size);
  if (entry.method === 0) return packed;
  if (entry.method === 8) return inflateRawSync(packed);
  throw new Error(`${entry.name} uses zip method ${entry.method}`);
}

/** Parses one .npy file. */
function npy(file: Uint8Array, name: string): NpyArray {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  if (file[0] !== 0x93 || file[1] !== 0x4e)
    throw new Error(`${name} is not a .npy array`);
  const v1 = file[6] === 1;
  const start = v1 ? 10 : 12;
  const length = v1 ? view.getUint16(8, true) : view.getUint32(8, true);
  const head = new TextDecoder().decode(file.subarray(start, start + length));
  const descr = /'descr': '([^']+)'/.exec(head)?.[1];
  const sizes = /'shape': \(([^)]*)\)/.exec(head)?.[1];
  if (descr === undefined || sizes === undefined)
    throw new Error(`${name} has an unreadable .npy header`);
  const dims = sizes
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map(Number);
  // A copy, so that the array is aligned whatever the entry's offset was.
  // (Not `slice`: on a Node Buffer that is a view of the same memory.)
  const raw = new Uint8Array(file.subarray(start + length)).buffer;
  if (descr.startsWith("<U")) {
    const width = Number(descr.slice(2));
    const points = new Uint32Array(raw);
    const count = dims.reduce((a, b) => a * b, 1);
    const strings: string[] = [];
    for (let k = 0; k < count; k++) {
      const chars = points.subarray(k * width, (k + 1) * width);
      strings.push(String.fromCodePoint(...Array.from(chars).filter((c) => c)));
    }
    return { dims, strings };
  }
  switch (descr) {
    case "|i1":
      return { dims, numbers: new Int8Array(raw) };
    case "|u1":
      return { dims, numbers: new Uint8Array(raw) };
    case "<i2":
      return { dims, numbers: new Int16Array(raw) };
    case "<i4":
      return { dims, numbers: new Int32Array(raw) };
    case "<i8":
      return {
        dims,
        numbers: Int32Array.from(Array.from(new BigInt64Array(raw), Number)),
      };
    case "<f4":
      return { dims, numbers: new Float32Array(raw) };
    case "<f8":
      return { dims, numbers: new Float64Array(raw) };
    default:
      throw new Error(`${name} has the unsupported type ${descr}`);
  }
}

/**
 * Reads the arrays of one folder of an archive (`hand` reads `hand/*.npy`),
 * or of the whole archive when `folder` is empty. Throws when the folder
 * has no arrays.
 */
export function readNpz(bytes: Uint8Array, folder = ""): Npz {
  const prefix = folder ? `${folder}/` : "";
  const out: Npz = new Map();
  for (const entry of entries(bytes)) {
    if (!entry.name.startsWith(prefix)) continue;
    const name = entry.name.slice(prefix.length).replace(/\.npy$/u, "");
    out.set(name, npy(body(bytes, entry), entry.name));
  }
  if (out.size === 0)
    throw new Error(`the weights file has no ${folder || "arrays"}`);
  return out;
}
