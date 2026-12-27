// Give a folder to the sandbox user without blocking Q's event loop. `chown -R` over a fork folder with `node_modules` walks tens of thousands of files;
// run with `Bun.spawnSync` it froze Q's timers (so the 180 s execution deadline could not fire) and every other request for as long as it took.
import { runTool } from "./run-bounded.ts";

export const HAND_OVER_MS = 60_000;

/** True when `chown -R uid:uid dir` succeeded. A chown that does not finish in `ms` is killed and counts as failed, so the caller refuses to run instead of waiting. */
export function handOver(
  uid: number | string,
  dir: string,
  ms = HAND_OVER_MS,
  argv: string[] = ["chown", "-R", `${uid}:${uid}`, dir],
): Promise<boolean> {
  return runTool(argv, ms);
}
