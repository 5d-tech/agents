// The sample kit as session files. The kit is packed into a few audio parts by
// scripts/pack-kit.ts (kit/kit-<n>.flac and kit/index.json), because the host
// runs publishFile one call at a time (2-3 s each on staging). A chat publishes
// `samples/index.json` and each `samples/kit-<n>.flac` before the studio
// opens (studio.ts startUpload); the scene reads them under its `samples/` fileAccess folder as
// files/samples/<name> (engine.js slices the decoded kit per sample). A chat riffed from another already has them at
// the same SHA-256, so they are not sent again (`fileInfo`).
// The orchestra (kit/orch-<n>.flac) follows, as `samples/orch-<n>.flac`;
// the studio opens once both are up, so every sound it offers is there.

import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { TurnOutputContext } from "@portal-protocol/core/v1";

/** What publishing needs from a turn. */
export type SamplePublisher = Pick<
  TurnOutputContext,
  "publishFile" | "fileInfo"
>;

/** The session folder the kit files go in. */
export const SAMPLES_FOLDER = "samples/";
/** The session folder of the late parts, the scene's `fileAccess`. */

type KitFile = {
  path: string;
  bytes: Uint8Array<ArrayBuffer>;
  sha256: string;
  late: boolean;
};

/** kit-2.flac before kit-10.flac. */
const partNo = (name: string) => Number(name.match(/(\d+)\.flac$/)?.[1]);

const cache = new Map<string, Promise<KitFile[]>>();

/** `kit/index.json` and the kit audio, as session paths. Bytes are read once. */
function readKit(dir: string): Promise<KitFile[]> {
  let kit = cache.get(dir);
  if (!kit) {
    kit = (async () => {
      const names = await readdir(dir);
      const parts = (re: RegExp) =>
        names.filter((n) => re.test(n)).sort((a, b) => partNo(a) - partNo(b));
      const audio = parts(/^kit-\d+\.flac$/);
      if (audio.length === 0 || !names.includes("index.json"))
        throw new Error(`no packed kit in ${dir}: run scripts/pack-kit.ts`);
      const late = parts(/^orch-\d+\.flac$/);
      return Promise.all(
        [
          ...["index.json", ...audio].map((n) => [n, false] as const),
          ...late.map((n) => [n, true] as const),
        ].map(async ([name, late]) => {
          const bytes = new Uint8Array(await readFile(join(dir, name)));
          return {
            path: SAMPLES_FOLDER + name,
            bytes,
            sha256: createHash("sha256").update(bytes).digest("hex"),
            late,
          };
        }),
      );
    })();
    kit.catch(() => cache.delete(dir));
    cache.set(dir, kit);
  }
  return kit;
}

/**
 * Publishes the packed kit as session files: the studio's (`samples/index.json`
 * first, then each `samples/kit-<n>.flac`), or with `late` the orchestra's
 * (`samples/orch-<n>.flac`). Files the session already has at the same
 * SHA-256 are skipped, so it is safe to call on every first turn, or whenever
 * the files may be missing. Returns how many files it published. `kitDir` is
 * the folder pack-kit.ts writes (`kit/`).
 */
export async function publishSamples(
  ctx: SamplePublisher,
  kitDir: string,
  late = false,
): Promise<number> {
  let published = 0;
  for (const f of (await readKit(kitDir)).filter((f) => f.late === late)) {
    if (ctx.fileInfo(f.path, f.sha256) !== undefined) continue;
    await withRetries(() => ctx.publishFile(f.path, f.bytes));
    published++;
  }
  return published;
}

/** Publishes the whole kit: the studio's files, then the orchestra's. */
export async function publishAll(
  ctx: SamplePublisher,
  kitDir: string,
): Promise<void> {
  await publishSamples(ctx, kitDir);
  await publishSamples(ctx, kitDir, true);
}

/** Waits for an upload, up to `ms`. True when it finished; false when it
 * failed or the wait ran out first (the upload itself keeps going). */
export async function uploaded(
  job: Promise<unknown>,
  ms: number,
): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const done = await Promise.race([
    job.then(
      () => true,
      () => false,
    ),
    new Promise<false>((r) => (timer = setTimeout(() => r(false), ms))),
  ]);
  clearTimeout(timer);
  return done;
}

/** Waits before each retry of a failed upload. */
const RETRY_DELAYS_MS = [1_000, 3_000, 8_000];

/** Runs `job`, trying again after a failure, as each delay passes. A probe
 * saw one kit part fail with "could not reach the runtime" during a brief
 * network outage, and the studio then had no drums until the next turn. */
export async function withRetries<T>(job: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await job();
    } catch (e) {
      const delay = RETRY_DELAYS_MS[i];
      if (delay === undefined) throw e;
      await Bun.sleep(delay);
    }
  }
}
