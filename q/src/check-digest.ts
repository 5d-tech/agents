/** Room for a failed check in the review's error. The error of a code execution is cut at 2000 characters (src/execute.ts), and the command and its prefix come first. */
export const CHECK_DIGEST_CHARS = 1500;
/** A parallel `bun test` whose worker was killed (the kernel's out-of-memory killer in a small guest) prints `✗ tests/x.test.ts (worker crashed: SIGKILL)` and no `(fail)` line: a hosted chat, Dec 7, 2026. */
const CRASH_LINE = /^\S?\s*(tests\/\S+) \(worker crashed: ([^)]*)\)/u;
/**
 * A failed check's output, failing tests first. The tail of a parallel `bun test` log is mostly passing tests: a review error cut from it named no failing test and
 * ended mid-name ("(fail) a child and gra", a hosted chat, Dec 3, 2026). Each `(fail)` line, each crashed test file (its worker was killed, so its tests have no
 * `(fail)` line), the summary counts, then the first failure's error; without any of them (install, typecheck, build), the tail as before.
 */
export function checkFailureDigest(
  log: string,
  max = CHECK_DIGEST_CHARS,
): string {
  const lines = log.split("\n");
  const failIndex = lines.findIndex((l) => l.startsWith("(fail) "));
  const crashes = [
    ...new Set(
      lines
        .map((l) => CRASH_LINE.exec(l))
        .filter((m): m is RegExpExecArray => m !== null)
        .map((m) => `(crashed) ${m[1]} (worker crashed: ${m[2]})`),
    ),
  ];
  if (failIndex < 0 && !crashes.length) return log.trimEnd().slice(-max);
  const fails = [
    ...new Set(
      lines
        .filter((l) => l.startsWith("(fail) "))
        .map((l) => l.replace(/ \[[\d.]+m?s\]$/, "").slice(0, 160)),
    ),
  ];
  const named = [...fails, ...crashes];
  const counts = lines
    .map((l) => l.trim())
    .filter((l) => /^\d+ (pass|fail|skip|todo)$|^Ran \d+ tests/.test(l));
  let error = "";
  if (failIndex >= 0) {
    let start = failIndex;
    while (
      start > 0 &&
      !/^\((pass|fail|skip|todo)\) /.test(lines[start - 1]) &&
      !/^tests\/.*:$/.test(lines[start - 1])
    )
      start--;
    error = lines.slice(start, failIndex).join("\n").trim();
  }
  const shown: string[] = [];
  let size = 0;
  for (const f of named) {
    if (size + f.length + 60 > max / 2) {
      shown.push(`… and ${named.length - shown.length} more failing tests`);
      break;
    }
    shown.push(f);
    size += f.length + 1;
  }
  const head = `${named.length} failing test${named.length === 1 ? "" : "s"}:\n${shown.join("\n")}${counts.length ? `\n${counts.join(", ")}` : ""}`;
  const room = max - head.length - 20;
  return room > 80 && error
    ? `${head}\nFirst failure:\n${error.length > room ? `${error.slice(0, room - 1)}…` : error}`
    : head.slice(0, max);
}
