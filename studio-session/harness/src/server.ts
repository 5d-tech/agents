// Starts the studio's harness with Bun's HTTP server.

import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { FilesRootStore, filesRootFrom } from "@5d-tech/agent-core";
import { connectPiRuntime } from "@5d-tech/agent-core/pi";
import { parseJsonText } from "@portal-protocol/core/v1";
import { skillList } from "./knowledge.ts";
import { createStudioServer } from "./studio.ts";

/** The bundle root: the folder holding agent.json. Built, the harness runs
 * as dist/agent.js (one level down); in development as harness/src/server.ts. */
function bundleRoot(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 4; i++) {
    if (existsSync(join(dir, "agent.json"))) return dir;
    dir = dirname(dir);
  }
  throw new Error("could not find agent.json above the harness");
}

const root = bundleRoot();
/** Reads a bundle file as text. */
const read = (path: string) => readFile(join(root, path), "utf8");
const manifest = parseJsonText(await read("agent.json"));

// SOUL and SYSTEM apply on every turn, so they are the system prompt.
const [soul, system] = await Promise.all([read("SOUL.md"), read("SYSTEM.md")]);
const skills = await skillList(root);
const systemPrompt = [
  soul.trim(),
  system.trim(),
  `## Skills\n\nRead a skill with read_skill(name) when its description fits what you're doing.\n\n${skills}`,
].join("\n\n---\n\n");

// Session files (the sample kit): only when the host gives this process a
// files folder. Without one, the scene is installed as one HTML document and
// plays synth sounds only.
const filesRoot = filesRootFrom(process.env);
const files = filesRoot
  ? {
      store: new FilesRootStore(filesRoot, {
        // On Agency: hand the file to the host before its fileAdded.
        publish: async (path) => {
          const code = await Bun.spawn(["agrt", "files", "publish", path])
            .exited;
          if (code !== 0)
            throw new Error(`agrt files publish ${path} exited ${code}`);
        },
      }),
    }
  : undefined;
console.log(`session files: ${filesRoot ?? "none (FILES_ROOT unset)"}`);

const runtime = await connectPiRuntime(process.env, manifest);
// The broker adds one cache marker at the end of a request; a turn's first
// request then reuses nothing, since the end moves every turn. Anthropic
// markers from Pi on the system prompt, the tools and the last message keep
// the fixed start cached across turns (the broker adds none of its own then).
if (runtime.modelId?.startsWith("anthropic/"))
  runtime.model.compat = {
    ...runtime.model.compat,
    cacheControlFormat: "anthropic",
  };
const agent = createStudioServer({
  runtime,
  stageHtml: await read("dist/stage.html"),
  cwd: process.env.WORKSPACE_ROOT ?? process.cwd(),
  agentDir: join(tmpdir(), "the-studio-pi"),
  systemPrompt,
  files,
  filesRoot,
  root,
  manifest: manifest ?? null,
});

const server = Bun.serve({
  hostname: process.env.HOST ?? "0.0.0.0",
  port: Number.parseInt(process.env.PORT ?? "8082", 10),
  fetch: agent.fetch,
  idleTimeout: 255,
});

console.log(`the-studio listening on http://localhost:${server.port}`);
