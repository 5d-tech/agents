// Cuts the grand piano's recordings out of the Salamander Grand Piano V3
// (Yamaha C5, Alexander Holm, CC BY 3.0), 44.1 kHz 16-bit download:
//   https://freepats.zenvoid.org/Piano/SalamanderGrandPiano/SalamanderGrandPianoV3+20161209_44khz16bit.tar.xz
//   bun samples/_src/make-grand-piano.ts <extracted SalamanderGrandPianoV3_44.1khz16bit folder>
// One recording every three semitones from C1 to C7, from one velocity layer
// (the engine darkens softer notes itself), mono, leading silence cut, then
// shortened with a fade (low notes ring longer than high ones), 6 dB up
// to sit near the drums' level. Writes
// samples/_instruments/grand-piano/<midi>.wav and the instrument's entry in
// samples/_instruments/index.json, with each recording's tuning (cents) from
// the set's own SalamanderGrandPianoV3Retuned.sfz.

import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { $ } from "bun";

const src = process.argv[2];
if (!src)
  throw new Error(
    "usage: bun samples/_src/make-grand-piano.ts <Salamander folder>",
  );
const out = join(import.meta.dir, "..", "_instruments");
const dir = join(out, "grand-piano");
const LAYER = 10; // of 16: about mezzo-forte
const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
/** A MIDI note's name as the Salamander files spell it (C4 = 60). */
const nameOf = (m: number) => `${NAMES[m % 12]}${Math.floor(m / 12) - 1}`;
/** How many seconds of a note to keep: low notes ring longer. */
const lengthOf = (m: number) =>
  m < 48 ? 3.5 : m < 72 ? 3 : m < 84 ? 2.5 : 1.8;

const sfz = readFileSync(
  join(src, "SalamanderGrandPianoV3Retuned.sfz"),
  "utf8",
);
/** The tuning, in cents, the Salamander SFZ gives a note's recording. */
const tuneOf = (name: string) => {
  const line = sfz
    .split("\n")
    .find((l) => l.includes(`\\${name}v${LAYER}.wav `));
  return Number(line?.match(/tune=(-?\d+)/)?.[1] ?? 0);
};

rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });
const zones = [];
for (let m = 24; m <= 96; m += 3) {
  const name = nameOf(m);
  const len = lengthOf(m);
  const file = `${m}.wav`;
  await $`ffmpeg -v error -y -i ${join(src, "44.1khz16bit", `${name}v${LAYER}.wav`)} -af ${`silenceremove=start_periods=1:start_threshold=-55dB,atrim=0:${len},afade=t=out:st=${len - 0.6}:d=0.6,volume=6dB`} -ac 1 -ar 44100 -c:a pcm_s16le ${join(dir, file)}`;
  zones.push({ root: m, file, tune: tuneOf(name) });
}
const index = {
  "piano/grand-piano": {
    description:
      "concert grand piano (Yamaha C5), recorded every few notes across the keyboard: real hammer, strings and room. Plays any note; softer velocities sound darker",
    release: 0.15,
    license: "CC-BY-3.0",
    credit: "Salamander Grand Piano V3 by Alexander Holm",
    source: "https://freepats.zenvoid.org/Piano/acoustic-grand-piano.html",
    zones,
  },
};
writeFileSync(join(out, "index.json"), `${JSON.stringify(index, null, 1)}\n`);
console.log(`grand piano: ${zones.length} recordings`);
