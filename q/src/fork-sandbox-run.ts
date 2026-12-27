// Run one command of somebody else's agent (its `setup`, its test script) to completion inside the third-party sandbox, for the review of an edited copy.
// Same profile as the nested test: read-only system paths, only `dir` writable, no network (a review's checks never get the internet, whatever the agent's manifest says),
// minimal environment with no credential, a time limit that ends the whole process tree. Never Q's own checks; never outside the sandbox.
import { chmodSync, realpathSync } from "node:fs";
import { dirname } from "node:path";
import {
  detectThirdPartyForkIsolation,
  prepareThirdPartyControl,
  SYSTEM_PATHS,
  THIRD_PARTY_HOME,
  type ThirdPartyPlan,
  UNSHARE_UID,
  wrapThirdParty,
} from "./fork-isolation.ts";
import { stopChild } from "./fork-test.ts";
import { handOver } from "./hand-over.ts";
import { runBounded } from "./run-bounded.ts";
import { type Lease, type Scratch, sharedScratch } from "./scratch.ts";

export interface SandboxRun {
  /** False: the sandbox could not be set up, so nothing ran (`output` says why). */
  ran: boolean;
  code: number | null;
  timedOut: boolean;
  /** The last 2,000 characters of stdout and stderr. */
  output: string;
}

/** `signal`: a stop ends the command the same way its time limit does. */
export async function runInSandbox(opts: {
  dir: string;
  argv: string[];
  timeoutMs: number;
  plan?: () => Promise<ThirdPartyPlan>;
  scratch?: Scratch;
  signal?: AbortSignal;
}): Promise<SandboxRun> {
  const plan = await (opts.plan ?? detectThirdPartyForkIsolation)();
  if (plan.isolation !== "namespace")
    return {
      ran: false,
      code: null,
      timedOut: false,
      output: `The sandbox is unavailable: ${plan.reason}.`,
    };
  if (!plan.canCutNetwork)
    return {
      ran: false,
      code: null,
      timedOut: false,
      output:
        "The sandbox cannot cut the network here, so the checks of someone else's agent are not run.",
    };
  const bunPath = realpathSync(process.execPath);
  const underSystem = SYSTEM_PATHS.some(
    (p) => bunPath === p || bunPath.startsWith(`${p}/`),
  );
  const path = [
    ...(underSystem ? [] : [dirname(bunPath)]),
    "/usr/local/bin",
    "/usr/bin",
    "/bin",
  ].join(":");
  let ctlDir: string | undefined;
  let ctlLease: Lease | undefined;
  try {
    if (plan.tool === "unshare") {
      if (!(await handOver(UNSHARE_UID, opts.dir)))
        return {
          ran: false,
          code: null,
          timedOut: false,
          output: "Could not hand the directory to the sandbox user.",
        };
      ctlLease = await (opts.scratch ?? sharedScratch()).leaseOrRecover(
        "q-ctl",
        "job",
      );
      ctlDir = ctlLease.dir;
    }
    const spec = (() => {
      const record = {
        testDir: opts.dir,
        command: opts.argv,
        cutNetwork: true,
        extraReadOnly: underSystem ? [] : [bunPath],
      };
      if (ctlDir) return { ...record, ctlDir };
      return record;
    })();
    prepareThirdPartyControl(plan, spec);
    if (ctlDir) chmodSync(ctlDir, 0o755);
    const proc = Bun.spawn(wrapThirdParty(plan, spec), {
      cwd: opts.dir,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      env: { PATH: path, HOME: THIRD_PARTY_HOME },
    });
    // Every wait is bounded (run-bounded.ts), so a process that survives the stop cannot hold the review forever.
    const stop = () => stopChild(proc, false, undefined, 300);
    const onAbort = () => void stop().catch(() => {});
    opts.signal?.addEventListener("abort", onAbort, { once: true });
    if (opts.signal?.aborted) onAbort();
    const run = await runBounded(proc, {
      timeoutMs: opts.timeoutMs,
      stop,
    }).finally(() => opts.signal?.removeEventListener("abort", onAbort));
    return {
      ran: true,
      code: run.code,
      timedOut: run.timedOut,
      output: `${run.stdout}${run.stderr}`.slice(-2000),
    };
  } finally {
    await ctlLease?.release(); // after the run: the sandbox's group is gone (stopped or exited)
  }
}
