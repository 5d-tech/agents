// Agency vendor boundary: publish completed session files before emitting their Portal reference.
import { AsyncLocalStorage } from "node:async_hooks";
import { join } from "node:path";
import {
  parseJsonObjectText,
  type StoredBytes,
} from "@portal-protocol/core/v1";
import { FilesRootStore } from "../vendor/axe-kit/files-store.ts";
import { sharedScratch } from "./scratch.ts";

const publicationSignal = new AsyncLocalStorage<AbortSignal>();
/** Scope publication to its initiating turn, including concurrent sessions. */
export function withFilePublication<T>(
  signal: AbortSignal,
  run: () => Promise<T>,
): Promise<T> {
  return publicationSignal.run(signal, run);
}
/** Kill a cancelled or overdue publisher; never wait indefinitely for SIGTERM cooperation. */
export async function publishAgencyFile(
  path: string,
  signal?: AbortSignal,
  timeoutMs = 30000,
  expected?: StoredBytes,
) {
  signal?.throwIfAborted();
  const proc = Bun.spawn(["agrt", "files", "publish", path], {
    stdout: expected ? "pipe" : "ignore",
    stderr: "ignore",
  });
  let expired = false;
  const abort = () => proc.kill("SIGKILL");
  signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) abort();
  const timer = setTimeout(() => {
    expired = true;
    abort();
  }, timeoutMs);
  try {
    const [status, receipt] = await Promise.all([
      proc.exited,
      expected && proc.stdout ? readReceipt(proc.stdout) : undefined,
    ]);
    signal?.throwIfAborted();
    if (expired)
      throw Error(
        "Agency file publication timed out; no download reference was emitted",
      );
    if (status !== 0)
      throw Error(
        expected
          ? "Agency did not confirm this version. Check the file before retrying."
          : "Agency file publication failed; no download reference was emitted",
      );
    if (
      expected &&
      (!receipt ||
        receipt.path !== path ||
        receipt.sha256 !== expected.sha256 ||
        receipt.bytes !== expected.size)
    )
      throw Error(
        "Agency did not return a matching version receipt. Check the file before retrying.",
      );
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}
async function readReceipt(stdout: ReadableStream<Uint8Array>) {
  let size = 0,
    text = "";
  const decode = new TextDecoder();
  for await (const bytes of stdout) {
    size += bytes.byteLength;
    if (size <= 4096) text += decode.decode(bytes, { stream: true });
  }
  if (size > 4096) return undefined;
  return parseJsonObjectText(text + decode.decode());
}
export function agencyFileStore(root: string) {
  // Uploads wait in a staging folder until the agent's route claims them; by default the vendor store makes `files-root-staging-<uuid>` in /tmp, which nothing ever removes. A leased folder is swept with the root if Q dies. Held for the process: a staged upload must not be evicted.
  const lease = sharedScratch().shared(
    "files-staging",
    "q-files-staging",
    "chat",
  );
  const state = process.env.STATE_ROOT?.trim();
  return new FilesRootStore(root, {
    publish: (path, stored, verify) =>
      publishAgencyFile(
        path,
        publicationSignal.getStore(),
        30000,
        verify ? stored : undefined,
      ),
    staging: lease.dir,
    versionRoot: state ? join(state, "q-file-versions") : undefined,
  });
}
