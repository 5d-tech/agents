// Runs one shell command and bounds its lifetime, including descendant processes.
import { spawn } from "node:child_process";
import { open } from "node:fs/promises";

/** Executes bash with output on disk; cancellation and timeout kill the process group. */
export async function runShell(options: {
  command: string;
  cwd: string;
  env: Record<string, string | undefined>;
  timeoutMs: number;
  signal: AbortSignal;
  outputPath: string;
}): Promise<{ exitCode: number; timedOut: boolean }> {
  options.signal.throwIfAborted();
  const output = await open(options.outputPath, "w");
  try {
    const child = spawn("bash", ["-c", options.command], {
      cwd: options.cwd,
      env: options.env,
      detached: true,
      stdio: ["ignore", output.fd, output.fd],
    });
    let timedOut = false;
    /** Reaps the entire command group, including background children. */
    function kill(): void {
      if (child.pid) {
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch (error) {
          if (
            !(error instanceof Error) ||
            !("code" in error) ||
            error.code !== "ESRCH"
          )
            throw error;
        }
      }
    }
    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, options.timeoutMs);
    options.signal.addEventListener("abort", kill, { once: true });
    if (options.signal.aborted) kill();
    try {
      const exitCode = await new Promise<number>((resolve, reject) => {
        child.once("error", reject);
        child.once("close", (code) => resolve(code ?? 137));
      });
      return { exitCode, timedOut };
    } finally {
      clearTimeout(timer);
      options.signal.removeEventListener("abort", kill);
      kill();
    }
  } finally {
    await output.close();
  }
}
