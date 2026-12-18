// morphy on @5d-tech/scene-loop: the entry point. It reads the same files as
// the Pi morphy (dist/canvas.html, SYSTEM.md, DESIGN.md) from morphy's
// folder, and serves Portal on HOST:PORT.
//
//   bun src/loop/main.ts            (after `bun run build:canvas`)
//
// Without a sandbox's STATE_ROOT, saved screens go to a temporary folder.

import { existsSync, mkdtempSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  aliasModelsFromManifest,
  modelAccessFrom,
  withModelAlias,
} from "@5d-tech/agent-core";
import { serveApp } from "@5d-tech/scene-loop";
import { parseJsonText } from "@portal-protocol/core/v1";
import { brokerDesignAsk, Designer } from "../designer.ts";
import { createMorphy } from "./app.ts";
import { DESIGN_DATA } from "./data-guide.ts";

/** morphy's folder: the nearest one up with an agent.json, from src/loop/
 * or from a bundle in dist/. */
function morphyRoot(): string {
  let folder = dirname(fileURLToPath(import.meta.url));
  while (!existsSync(join(folder, "agent.json"))) {
    const parent = dirname(folder);
    if (parent === folder) throw new Error("morphy's agent.json is not found");
    folder = parent;
  }
  return folder;
}

/** The app and its server, from the environment. */
export async function startMorphy(
  env: Record<string, string | undefined> = process.env,
  options: {
    /** Outside the broker: the conversation's model, on OpenRouter. */
    model?: string;
    /** Whether the canvas reads published images. The SDK's local demo
     * host cannot run a scene that reads files. Default true. */
    images?: boolean;
  } = {},
) {
  const root = morphyRoot();
  const manifestPath = join(root, "agent.json");
  const read = (name: string) => readFile(join(root, name), "utf8");
  const access = modelAccessFrom(
    env,
    "default",
    aliasModelsFromManifest(parseJsonText(await read("agent.json"))),
  );
  const designer = access
    ? new Designer(
        (await read("DESIGN.md")) + DESIGN_DATA,
        brokerDesignAsk(withModelAlias(access, "design")),
      )
    : undefined;
  const app = createMorphy({
    html: await read("dist/canvas.html"),
    system: await read("SYSTEM.md"),
    designer,
    stateRoot: env.STATE_ROOT || mkdtempSync(join(tmpdir(), "morphy-loop-")),
  });
  const serve: Parameters<typeof serveApp>[1] = {
    env,
    manifestPath,
  };
  // The canvas reads the images morphy publishes as session files.
  if (options.images !== false) serve.scene = { fileAccess: ["images/"] };
  if (options.model) serve.modelAliases = { default: options.model };
  const agent = await serveApp(app, serve);
  return { app, agent };
}

if (import.meta.main) {
  const { agent } = await startMorphy();
  Bun.serve({
    hostname: process.env.HOST,
    port: Number(process.env.PORT ?? 8080),
    fetch: agent.fetch,
    idleTimeout: 255,
  });
  console.log(
    `morphy (scene-loop): serving on ${process.env.HOST ?? "localhost"}:${process.env.PORT ?? 8080}`,
  );
}
