// Builds one agent's bundle: everything it ships goes in agents/<name>/dist/.
//   bun scripts/build.ts <name>      e.g. bun scripts/build.ts welcome
//
// agents/<name>/build.json says what to build:
//   stage: the scene's entry page, relative to the agent's folder
//   bundle: true when the agent installs it as a bundle's entry (a session
//          file, up to 32 MiB) rather than one document (up to 1 MiB)
//   copy:  { "<folder in dist/>": ["<folder from the repository root>", …] }:
//          the contents of each source folder are copied into dist/<folder>
//          ("" for dist/ itself). Later sources win on a clash.
//   samples: the audio engine's instruments the scene ships (ids in
//          engine/audio/samples/samples.json): their mp3s, packed into one
//          file (samples/pack.wasm: one upload, not one per note; .wasm is
//          only a name the bundle allows), and a samples.json listing only
//          them, with where each mp3 is in the pack, go in dist/scene/samples/. Everything in
//          dist/scene/ is a file of the scene's bundle (onboarding/server.ts).
// The harness is always agents/<name>/src/server.ts → dist/agent.js.
// dist/stage.html carries a build stamp (see stampOf), so a run's event log
// says which code it ran (scripts/runs.ts); dist/build.json is the same stamp,
// for a bundle, whose page isn't in the log.

import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { buildStage } from "../engine/build/build-stage.ts";

const ROOT = join(import.meta.dir, "..");

type BuildConfig = {
  stage: string;
  bundle?: boolean;
  copy?: Record<string, string[]>;
  samples?: string[];
};

const SAMPLES = join(ROOT, "engine", "audio", "samples");

/** What a build was made from. Stamped into stage.html, so it's in every setScene. */
export type BuildStamp = {
  agent: string;
  commit: string;
  branch: string;
  /** Uncommitted changes to the agent's inputs when it was built. */
  dirty: boolean;
  builtAt: string;
};

/** The repository paths an agent's build is made from. */
export async function agentInputs(name: string): Promise<string[]> {
  const server = await readFile(
    join(ROOT, "agents", name, "src", "server.ts"),
    "utf8",
  );
  return [
    "engine",
    ...(server.includes("/onboarding/") ? ["onboarding"] : []),
    `agents/${name}`,
    "scripts/build.ts",
    "package.json",
    "bun.lock",
  ];
}

function git(...args: string[]): string {
  const r = Bun.spawnSync(["git", ...args], { cwd: ROOT });
  return r.stdout.toString().trim();
}

export async function stampOf(name: string): Promise<BuildStamp> {
  const inputs = await agentInputs(name);
  return {
    agent: name,
    commit: git("rev-parse", "--short", "HEAD"),
    branch: git("branch", "--show-current"),
    dirty: git("status", "--porcelain", "--", ...inputs) !== "",
    builtAt: new Date().toISOString(),
  };
}

export const STAMP_META = "welcome-build";

export async function buildAgent(name: string): Promise<void> {
  const dir = join(ROOT, "agents", name);
  const config = JSON.parse(
    await readFile(join(dir, "build.json"), "utf8"),
  ) as BuildConfig;
  const dist = join(dir, "dist");
  await rm(dist, { recursive: true, force: true });
  await mkdir(dist, { recursive: true });

  const stagePath = join(dist, "stage.html");
  await buildStage(join(dir, config.stage), stagePath);
  const stamp = await stampOf(name);
  const meta = `<meta name="${STAMP_META}" content="${JSON.stringify(stamp).replaceAll('"', "&quot;")}">`;
  const html = (await readFile(stagePath, "utf8")).replace(
    "<head>",
    `<head>\n${meta}`,
  );
  await writeFile(stagePath, html);
  await writeFile(join(dist, "build.json"), `${JSON.stringify(stamp)}\n`);
  const bytes = Buffer.byteLength(html);
  // An agent that installs it as one document (the lab) is capped at 1 MiB;
  // as a bundle's entry (Welcome, engine/harness/src/bundle.ts), at 32 MiB.
  const cap = config.bundle ? 33_554_432 : 1_048_576;
  if (bytes > cap)
    throw new Error(
      `${name}: stage.html is ${bytes} bytes, over the ${config.bundle ? "32 MiB bundle entry" : "1 MiB scene"} cap`,
    );

  const built = await Bun.build({
    entrypoints: [join(dir, "src", "server.ts")],
    target: "bun",
    outdir: dist,
    naming: "agent.js",
  });
  if (!built.success) throw new Error(built.logs.join("\n"));
  // Bun writes a CommonJS package's folder on this machine into the bundle
  // (its __dirname). It isn't there where the agent runs, so leave it out.
  const agentPath = join(dist, "agent.js");
  const agentText = await readFile(agentPath, "utf8");
  await writeFile(agentPath, agentText.replaceAll(join(ROOT, ".."), "."));

  if (config.samples?.length) {
    const all = JSON.parse(
      await readFile(join(SAMPLES, "samples.json"), "utf8"),
    ) as {
      instruments: Record<string, unknown>;
    };
    const instruments: Record<string, unknown> = {};
    const parts: Uint8Array[] = [];
    const where: Record<string, [number, number]> = {};
    let at = 0;
    for (const id of config.samples) {
      if (!all.instruments[id])
        throw new Error(
          `${name}: no instrument "${id}" in engine/audio/samples/samples.json`,
        );
      instruments[id] = all.instruments[id];
      for (const file of (await readdir(join(SAMPLES, id))).sort()) {
        const bytes = new Uint8Array(await readFile(join(SAMPLES, id, file)));
        where[`${id}/${file}`] = [at, bytes.byteLength];
        parts.push(bytes);
        at += bytes.byteLength;
      }
    }
    await mkdir(join(dist, "scene", "samples"), { recursive: true });
    await writeFile(
      join(dist, "scene", "samples", "pack.wasm"),
      Buffer.concat(parts),
    );
    await writeFile(
      join(dist, "scene", "samples", "samples.json"),
      `${JSON.stringify({ ...all, instruments, pack: { file: "pack.wasm", files: where } })}\n`,
    );
  }

  for (const [to, sources] of Object.entries(config.copy ?? {})) {
    for (const from of sources)
      for (const entry of await readdir(join(ROOT, from)))
        await cp(join(ROOT, from, entry), join(dist, to, entry), {
          recursive: true,
        });
  }
  console.log(
    `${name}: dist/agent.js, dist/stage.html (${(bytes / 1024).toFixed(1)} KiB), ` +
      `built from ${stamp.branch}@${stamp.commit}${stamp.dirty ? " with uncommitted changes" : ""}`,
  );
}

if (import.meta.main) {
  const names = process.argv.slice(2);
  if (names.length === 0) {
    console.error(
      "usage: bun scripts/build.ts <agent>… (an agents/ folder name)",
    );
    process.exit(1);
  }
  for (const name of names) await buildAgent(name);
}
