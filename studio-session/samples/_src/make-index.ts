// Writes samples/index.json. manifest.json (from the download step) lists the
// third-party files. samples/LICENSES.md is kept by hand: it has sections
// (orchestra, saxophones, bluegrass) that came after this script. The
// recordings are stored as FLAC; a sample keeps its .wav name, which is its
// id in a beat (scripts/pack-kit.ts reads either).
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
type Third = {
  group: string;
  file: string;
  description: string;
  source: string;
};
const man: Third[] = JSON.parse(
  readFileSync(join(import.meta.dir, "third-party.json"), "utf8"),
);
const synthDesc = {
  "kick-808-short.wav":
    "tight 808-style kick, short sub with a click, for trap and hip-hop",
  "kick-808-boom.wav": "long round 808-style boom kick with a slow decay",
  "kick-trap-punch.wav":
    "hard, punchy electronic kick with a strong beater click",
  "snare-trap-1.wav":
    "snappy electronic trap snare, bright noise with a short body",
  "snare-trap-tight.wav": "short, tight electronic snare, high and cracking",
  "snare-electro-fat.wav": "fat, long electronic snare with a big noise tail",
  "clap-808.wav": "classic 808-style layered clap, medium room",
  "clap-808-tight.wav": "short, tight 808-style clap",
  "clap-808-long.wav": "big electronic clap with a long reverb-like tail",
  "hat-808-closed-1.wav": "metallic 808-style closed hat, crisp",
  "hat-808-closed-2.wav":
    "very short, bright 808-style closed hat for fast rolls",
  "openhat-808-1.wav": "808-style open hat, medium sizzle",
  "openhat-808-2.wav": "808-style open hat, long and washy",
  "rim-808.wav": "short electronic rim click, woody-metallic",
  "crash-noise.wav": "synthesized noise crash, bright and dense, 3.5 seconds",
  "perc-tom-808.wav": "electronic tom with a pitch drop, mid pitch",
  "perc-blip.wav": "short FM blip percussion, bell-like",
  "fx-riser-4s.wav": "four-second noise-and-sine riser, build into a drop",
  "fx-downsweep-noise.wav":
    "two-second falling noise sweep, for a drop or transition",
  "fx-vinyl-crackle.wav":
    "six seconds of quiet vinyl crackle, loop-friendly texture",
} satisfies Record<string, string>;
const synthLookup = new Map<string, string>(Object.entries(synthDesc));
const index: Record<string, string> = {};
for (const g of readdirSync(root)
  .filter((d) => !d.startsWith("_") && !d.includes("."))
  .sort())
  for (const f of readdirSync(join(root, g))
    .filter((x) => /\.(wav|flac)$/.test(x))
    .map((x) => x.replace(/\.flac$/, ".wav"))
    .sort()) {
    const m = man.find((x) => x.group === g && x.file === f);
    index[`${g}/${f}`] = m ? m.description : (synthLookup.get(f) ?? "");
    if (!index[`${g}/${f}`]) throw new Error(`no description ${g}/${f}`);
  }
writeFileSync(join(root, "index.json"), `${JSON.stringify(index, null, 2)}\n`);
