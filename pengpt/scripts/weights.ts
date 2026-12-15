// Fetches PenGPT's weights into weights/pengpt.npz, where the build leaves
// them for `aex pack` to put in the agent file. They are not in git (82 MB).
// The file is pinned by its SHA-256: a different file is refused.
//
// Run: bun scripts/weights.ts

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync } from "node:fs";

/** PenGPT's models as its web demo ships them: the handwriting model, the
 * drawing model and the reader of typed words, in one archive. */
const RELEASE = "models-2026-11-16";
const URL_ = `https://github.com/greydanus/pengpt/releases/download/${RELEASE}/pengpt.npz`;
const SHA256 =
  "d678fc79c86344f17cfa1419e3ec76ee151dfd7f153026188ec445d101bfd288";

const dir = Bun.fileURLToPath(new URL("../weights/", import.meta.url));
const file = `${dir}pengpt.npz`;

/** The SHA-256 of a file, in hex. */
function digest(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

if (existsSync(file) && digest(file) === SHA256) {
  console.log("weights/pengpt.npz is in place");
} else {
  mkdirSync(dir, { recursive: true });
  console.log(`fetching ${URL_} (82 MB)`);
  const response = await fetch(URL_);
  if (!response.ok)
    throw new Error(`the release answered HTTP ${response.status}`);
  await Bun.write(`${file}.part`, response);
  const got = digest(`${file}.part`);
  if (got !== SHA256)
    throw new Error(
      `the download's SHA-256 is ${got}, not the pinned ${SHA256}: not using it`,
    );
  renameSync(`${file}.part`, file);
  console.log("weights/pengpt.npz fetched and checked");
}
