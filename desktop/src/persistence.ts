// Loads the desktop's state from STATE_ROOT (one chat's, or one owner's, as the
// host scopes it) and promptly synchronizes commits through the axe runtime.

import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import { picAccessFrom } from "@5d-tech/agent-core";
import { DiskFileStore } from "@portal-protocol/core/v1/node";
import { DesktopStore } from "./store.ts";

const exec = promisify(execFile);

/** Opens durable state; hosted runs pull once and sync commits without overlapping writes. */
export async function openDesktopStore(
  env: Record<string, string | undefined>,
  localDirectory: string,
): Promise<DesktopStore> {
  const directory =
    env.DESKTOP_STATE_DIR ??
    (env.STATE_ROOT ? join(env.STATE_ROOT, "desktop-97") : localDirectory);
  const hosted = Boolean(env.STATE_ROOT && picAccessFrom(env).bearer);
  if (hosted) await exec("agrt", ["files", "pull"], { timeout: 30_000 });
  let timer: ReturnType<typeof setTimeout> | undefined;
  let syncing = false;
  let dirty = false;
  /** Coalesces disk commits into one runtime sync while retaining changes made during it. */
  function sync(): void {
    dirty = true;
    if (!hosted || timer || syncing) return;
    timer = setTimeout(async () => {
      timer = undefined;
      syncing = true;
      dirty = false;
      try {
        await exec("agrt", ["files", "sync"], { timeout: 30_000 });
      } catch {
        console.error(
          "Desktop state is saved locally; runtime sync will retry.",
        );
        dirty = true;
      } finally {
        syncing = false;
        if (dirty) sync();
      }
    }, 1000);
    timer.unref();
  }
  return new DesktopStore(directory, sync);
}

/** Keeps immutable session-file bytes across process restarts alongside desktop state. */
export function desktopFileStore(
  env: Record<string, string | undefined>,
  localDirectory: string,
): DiskFileStore {
  const directory =
    env.DESKTOP_STATE_DIR ??
    (env.STATE_ROOT ? join(env.STATE_ROOT, "desktop-97") : localDirectory);
  return new DiskFileStore(join(directory, "session-files"));
}
