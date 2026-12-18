// Run logs: the event logs (.jsonl) of agent runs worth keeping, kept in
// runs/<agent>/ (a link to one folder shared by every checkout; scripts/setup.sh).
//   bun scripts/runs.ts             every run, newest first, and whether its agent's code changed since
//   bun scripts/runs.ts welcome     one agent's runs
//   bun scripts/runs.ts --archive   also move the runs whose code changed into runs/<agent>/archive/
//
// A run is judged by its build stamp (scripts/build.ts puts it in stage.html, so
// it's in the log's setScene): changed means commits to the agent's inputs after
// the stamped commit, or uncommitted edits to them saved after it was built. A
// log without a stamp (no scene yet, or built before stamps) is judged by when
// it ran instead.

import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, stat } from "node:fs/promises";
import { join } from "node:path";
import { agentInputs, type BuildStamp, STAMP_META } from "./build.ts";

const ROOT = join(import.meta.dir, "..");
const RUNS = join(ROOT, "runs");

export type Run = {
  sessionId: string;
  started: Date;
  ended: Date;
  /** Messages the person typed. */
  prompts: number;
  /** Inputs from the scene (chips, clicks). */
  sceneInputs: number;
  stamp?: BuildStamp;
};

type LogEvent = {
  sessionId?: string;
  createdAt?: string;
  sender?: { kind?: string };
  payload?: { type?: string; html?: string };
};

/** Reads a Portal event log: when it ran, how much happened, and the build stamp if a scene was set. */
export function readRun(text: string): Run | undefined {
  const events: LogEvent[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      events.push(JSON.parse(line) as LogEvent);
    } catch {
      // A truncated last line; the rest is still a run.
    }
  }
  const times = events.flatMap((e) =>
    e.createdAt ? [new Date(e.createdAt)] : [],
  );
  const first = times[0];
  const last = times.at(-1);
  if (!first || !last) return undefined;
  const echoes = events.filter((e) => e.payload?.type === "echoCommand");
  const scene = events.find((e) => e.payload?.type === "setScene");
  return {
    sessionId: events.find((e) => e.sessionId)?.sessionId ?? "",
    started: first,
    ended: last,
    prompts: echoes.filter((e) => e.sender?.kind === "user").length,
    sceneInputs: echoes.filter((e) => e.sender?.kind === "scene").length,
    stamp: scene?.payload?.html ? stampIn(scene.payload.html) : undefined,
  };
}

function stampIn(html: string): BuildStamp | undefined {
  const m = html.match(
    new RegExp(`<meta name="${STAMP_META}" content="([^"]*)">`),
  );
  if (!m?.[1]) return undefined;
  try {
    return JSON.parse(m[1].replaceAll("&quot;", '"')) as BuildStamp;
  } catch {
    return undefined;
  }
}

function git(...args: string[]): { ok: boolean; out: string } {
  const r = Bun.spawnSync(["git", ...args], { cwd: ROOT });
  return { ok: r.exitCode === 0, out: r.stdout.toString().trim() };
}

type Changes = { commits: string[]; edited: string[]; since: string };

/** What changed in an agent's inputs since a run's build (or, without a stamp, since it ran). */
async function changesSince(agent: string, run: Run): Promise<Changes> {
  const inputs = existsSync(join(ROOT, "agents", agent, "src", "server.ts"))
    ? await agentInputs(agent)
    : ["engine", "onboarding", `agents/${agent}`];
  const stamp = run.stamp;
  const from = stamp ? new Date(stamp.builtAt) : run.started;
  let commits: string[];
  let since: string;
  if (stamp && !stamp.dirty) {
    // Compare with this checkout's branch if the build is in its history, else with the branch it was built on.
    const ref = git("merge-base", "--is-ancestor", stamp.commit, "HEAD").ok
      ? "HEAD"
      : stamp.branch;
    commits = lines(
      git("log", "--format=%h %s", `${stamp.commit}..${ref}`, "--", ...inputs)
        .out,
    );
    since = `${stamp.branch}@${stamp.commit}${ref === "HEAD" ? "" : ` (compared with ${stamp.branch})`}`;
  } else {
    commits = lines(
      git(
        "log",
        "--format=%h %s",
        `--since=${from.toISOString()}`,
        "HEAD",
        "--",
        ...inputs,
      ).out,
    );
    since = stamp
      ? `a build with uncommitted changes, ${when(from)}`
      : `the run, ${when(from)}`;
  }
  const edited: string[] = [];
  for (const line of lines(git("status", "--porcelain", "--", ...inputs).out)) {
    const path = line.slice(3).split(" -> ").at(-1) ?? "";
    const file = join(ROOT, path);
    if (existsSync(file) && (await stat(file)).mtime > from) edited.push(path);
  }
  return { commits, edited, since };
}

const lines = (s: string) => (s ? s.split("\n") : []);

function when(d: Date): string {
  return d.toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

async function main() {
  const args = process.argv.slice(2);
  const archive = args.includes("--archive");
  const only = args.find((a) => !a.startsWith("--"));
  if (!existsSync(RUNS)) {
    console.error("no runs/ folder: run ./scripts/setup.sh");
    process.exit(1);
  }
  const agents = only
    ? [only]
    : (await readdir(RUNS, { withFileTypes: true }))
        .filter((e) => e.isDirectory())
        .map((e) => e.name);

  const found: { agent: string; file: string; run: Run }[] = [];
  for (const agent of agents) {
    const dir = join(RUNS, agent);
    if (!existsSync(dir)) continue;
    for (const file of await readdir(dir)) {
      if (!file.endsWith(".jsonl")) continue;
      const run = readRun(await readFile(join(dir, file), "utf8"));
      if (run) found.push({ agent, file, run });
    }
  }
  found.sort((a, b) => b.run.started.getTime() - a.run.started.getTime());
  if (found.length === 0) console.log(`no runs in runs/${only ?? "*"}/`);

  for (const { agent, file, run } of found) {
    const minutes = Math.round(
      (run.ended.getTime() - run.started.getTime()) / 60_000,
    );
    const changes = await changesSince(agent, run);
    const changed = changes.commits.length > 0 || changes.edited.length > 0;
    console.log(`${agent}/${file}`);
    console.log(
      `  ran      ${when(run.started)}, ${minutes} min, ${run.prompts} typed, ${run.sceneInputs} from the scene`,
    );
    console.log(
      run.stamp
        ? `  built    ${run.stamp.branch}@${run.stamp.commit}${run.stamp.dirty ? " with uncommitted changes" : ""}, ${when(new Date(run.stamp.builtAt))}`
        : "  built    no stamp (no scene in the log, or built before stamps): judged by when it ran",
    );
    if (!changed)
      console.log(
        `  current  nothing in its code changed since ${changes.since}`,
      );
    else {
      console.log(`  OUTDATED its code changed since ${changes.since}:`);
      for (const c of changes.commits) console.log(`             ${c}`);
      for (const e of changes.edited)
        console.log(`             uncommitted: ${e}`);
      if (archive) {
        await mkdir(join(RUNS, agent, "archive"), { recursive: true });
        await rename(
          join(RUNS, agent, file),
          join(RUNS, agent, "archive", file),
        );
        console.log(`  archived to runs/${agent}/archive/`);
      }
    }
  }
}

if (import.meta.main) await main();
