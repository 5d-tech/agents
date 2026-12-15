// Packs samples/<group>/*.wav (or .flac) into a few audio files so a chat publishes a
// handful of files, not fifty (the host runs each publishFile one at a time,
// ~1.6 s each plus ~0.65 s per MB, from a local run's timestamps).
//   bun scripts/pack-kit.ts   ->   kit/kit-<n>.flac + kit/index.json
// Every sample is converted to 44.1 kHz 16-bit mono (the engine pans each
// track itself) and laid end to end with a gap of silence. Parts are FLAC:
// lossless, so every slice and loop point stays sample-exact (MP3 would
// shift them by its encoder delay), and 40% of the WAV's size. The script
// decodes each part back and checks it matches the PCM it packed. A part
// whose FLAC passes MAX_PART_BYTES is split in two.
// FLAC is not in the scene file-type table (Portal.md), so a host serves it
// as application/octet-stream; the engine reads it with decodeAudioData,
// which reads the bytes, not the type.
// index.json lists the parts (`audio`) and maps each sample's path
// (samples/kick/x.wav) to its description, part, start and dur (seconds) in
// that part; `instruments` maps each multi-sampled instrument to its
// recordings (root note, tuning in cents, an optional sustain loop, and the
// same part/start/dur).
// An instrument marked `late` (the orchestra) goes in parts of its own,
// kit/orch-<n>.flac, uploaded after the studio's own parts, into the same
// `samples/` folder (their `audio` URL is files/samples/orch-<n>.flac). The others' parts are kit/kit-<n>.flac,
// session files under `samples/` (URL files/samples/kit-<n>.flac). Both are
// uploaded before the studio opens (studio.ts startUpload).
// kit/ is output.

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { $ } from "bun";

const root = join(import.meta.dir, "..");
const samples = join(root, "samples");
const out = join(root, "kit");
const SR = 44100;
const FRAME = 2; // bytes per mono 16-bit frame
const GAP = Math.round(0.05 * SR);
/** The largest part, as FLAC. A 5.9 MB single WAV kit was once "not copied"
 * by Agency's scene file mirror (cause unconfirmed; the mirror's cap is now
 * 95 MiB), so parts stay under that size. */
const MAX_PART_BYTES = 4 * 1024 * 1024;
/** A first guess at how much PCM fills a part: FLAC is 35-55% of it (the orchestra compresses least). */
const PCM_PER_PART = Math.floor(MAX_PART_BYTES / 0.55);

const described: Record<string, string> = JSON.parse(
  readFileSync(join(samples, "index.json"), "utf8"),
);
// The recordings are kept as lossless FLAC, to keep the repository small; a
// sample's path keeps its .wav name (samples/kick/x.wav), which is the sound's
// id in a beat and in the tools. ffmpeg reads either, so a .wav written by
// samples/_src/ is packed as it is.
/** The file behind a recording's .wav name: the .wav, or else its .flac. */
const audioFile = (path: string) =>
  existsSync(path) ? path : path.replace(/\.wav$/, ".flac");
const groups = readdirSync(samples, { withFileTypes: true })
  .filter((d) => d.isDirectory() && !d.name.startsWith("_"))
  .map((d) => d.name)
  .sort();

/** Where a recording lands; filled in once the parts are final. */
type At = { part: number; start: number; dur: number };
/** One recording, in packing order. */
type Item = { pcm: Uint8Array; late: boolean; at: At };
const items: Item[] = [];
const entries: Record<string, { description: string } & At> = {};
/** Reads one audio file as mono 16-bit PCM and queues it; its place is
 * filled in when the parts are made. */
async function add(path: string, late = false): Promise<At> {
  const pcm = new Uint8Array(
    await $`ffmpeg -v error -i ${path} -f s16le -acodec pcm_s16le -ar ${SR} -ac 1 -`.arrayBuffer(),
  );
  const at: At = { part: -1, start: 0, dur: pcm.length / FRAME / SR };
  items.push({ pcm, late, at });
  return at;
}
for (const g of groups)
  for (const f of [
    ...new Set(
      readdirSync(join(samples, g))
        .filter((x) => /\.(wav|flac)$/.test(x))
        .map((x) => x.replace(/\.flac$/, ".wav")),
    ),
  ].sort()) {
    const key = `${g}/${f}`;
    const description = described[key];
    if (!description)
      throw new Error(`samples/index.json has no description for ${key}`);
    // The entry is `at` itself, so it sees the place filled in later.
    entries[`samples/${key}`] = Object.assign(
      await add(audioFile(join(samples, g, f))),
      { description },
    );
  }

// Multi-sampled instruments (samples/_instruments, see its index.json): each
// recording is packed like a sample, listed under the instrument's own path
// in `instruments` rather than in `files`.
type Loop = [number, number];
type Zone = {
  root: number;
  tune: number;
  loop?: Loop;
  part: number;
  start: number;
  dur: number;
};
const instruments: Record<
  string,
  { description: string; release: number; zones: Zone[] }
> = {};
const instDir = join(samples, "_instruments");
const instIndex: Record<
  string,
  {
    description: string;
    release: number;
    late?: boolean;
    zones: { root: number; file: string; tune: number; loop?: Loop }[];
  }
> = JSON.parse(readFileSync(join(instDir, "index.json"), "utf8"));
// The studio's own instruments first, then the late ones in parts of their own.
const byLate = Object.entries(instIndex).sort(
  ([, a], [, b]) => Number(!!a.late) - Number(!!b.late),
);
/** The last path segment of an instrument name; throws if there is none. */
function instDirName(name: string): string {
  const last = name.split("/").pop();
  if (!last) throw new Error(`instrument name "${name}" has no directory`);
  return last;
}
for (const [name, inst] of byLate) {
  const zones: Zone[] = [];
  for (const z of inst.zones) {
    const at = await add(
      audioFile(join(instDir, instDirName(name), z.file)),
      !!inst.late,
    );
    // The zone is `at` itself, so it sees the place filled in later.
    zones.push(
      Object.assign(at, {
        root: z.root,
        tune: z.tune,
        ...(z.loop ? { loop: z.loop } : {}),
      }) as Zone,
    );
  }
  instruments[`samples/${name}`] = {
    description: inst.description,
    release: inst.release,
    zones,
  };
}

/** Groups the items into parts: in order, never mixing late and early,
 * each about PCM_PER_PART of PCM. */
function group(list: Item[]): Item[][] {
  const out: Item[][] = [];
  let cur: Item[] = [];
  let bytes = 0;
  for (const it of list) {
    const size = it.pcm.length + GAP * FRAME;
    const first = cur[0];
    if (first && (first.late !== it.late || bytes + size > PCM_PER_PART)) {
      out.push(cur);
      cur = [];
      bytes = 0;
    }
    cur.push(it);
    bytes += size;
  }
  if (cur.length) out.push(cur);
  return out;
}

/** The items' PCM end to end, each followed by the gap. */
function pcmOf(part: Item[]): Uint8Array {
  return Buffer.concat(
    part.flatMap((it) => [it.pcm, new Uint8Array(GAP * FRAME)]),
  );
}

/** Encodes PCM as FLAC, and checks it decodes back to the same samples. */
async function flacOf(pcm: Uint8Array): Promise<Uint8Array> {
  const raw = join(out, ".part.raw");
  writeFileSync(raw, pcm);
  const flac = new Uint8Array(
    await $`ffmpeg -v error -f s16le -ar ${SR} -ac 1 -i ${raw} -c:a flac -compression_level 8 -f flac -`.arrayBuffer(),
  );
  writeFileSync(raw, flac);
  const back = new Uint8Array(
    await $`ffmpeg -v error -i ${raw} -f s16le -acodec pcm_s16le -`.arrayBuffer(),
  );
  rmSync(raw);
  if (Buffer.compare(Buffer.from(back), Buffer.from(pcm)) !== 0)
    throw new Error(
      `a FLAC part does not decode to the PCM it was made from (${back.length} vs ${pcm.length} bytes)`,
    );
  return flac;
}

/** Encodes a part, splitting it in two while its FLAC is over the cap. */
async function encode(
  part: Item[],
): Promise<{ items: Item[]; flac: Uint8Array }[]> {
  const flac = await flacOf(pcmOf(part));
  if (flac.length <= MAX_PART_BYTES || part.length === 1)
    return [{ items: part, flac }];
  const half = Math.ceil(part.length / 2);
  return [
    ...(await encode(part.slice(0, half))),
    ...(await encode(part.slice(half))),
  ];
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const parts: { items: Item[]; flac: Uint8Array }[] = [];
for (const g of group(items)) parts.push(...(await encode(g)));
let early = 0;
let late = 0;
let seconds = 0;
const audio = parts.map((p, n) => {
  let frames = 0;
  for (const it of p.items) {
    Object.assign(it.at, { part: n, start: frames / SR });
    frames += it.pcm.length / FRAME + GAP;
  }
  seconds += frames / SR;
  const firstItem = p.items[0];
  if (!firstItem) throw new Error(`part ${n} has no items`);
  const lateOne = firstItem.late;
  const name = lateOne ? `orch-${late++}.flac` : `kit-${early++}.flac`;
  writeFileSync(join(out, name), p.flac);
  return `files/samples/${name}`;
});
// Every recording must have a place (a regression: entries once copied
// their place before the parts were laid out, so all read part -1).
const placed = [
  ...Object.values(entries),
  ...Object.values(instruments).flatMap((i) => i.zones),
];
if (placed.some((e) => e.part < 0 || e.part >= audio.length))
  throw new Error("a recording has no part");
writeFileSync(
  join(out, "index.json"),
  `${JSON.stringify({ audio, files: entries, instruments }, null, 2)}\n`,
);
const mb = parts.reduce((t, p) => t + p.flac.length, 0) / 1048576;
console.log(
  `kit: ${early} parts + ${late} late, ${mb.toFixed(1)} MB of FLAC (at most ${(MAX_PART_BYTES / 1048576).toFixed(1)} MB each), ${Object.keys(entries).length} samples, ${Object.keys(instruments).length} instruments, ${seconds.toFixed(1)} s`,
);
