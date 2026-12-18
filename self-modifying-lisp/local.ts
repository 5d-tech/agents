// Serves the model-backed Common Lisp image over Portal.
import { mkdir, mkdtemp, readdir, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AgentServerOptions,
  contentText,
  createAgentServer,
  parseJsonText,
  TurnFailedError,
  type TurnOutputContext,
} from "@portal-protocol/core/v1";
import manifest from "./agent.json";
import { bootLisp, journal, privateHeaders } from "./image.ts";
import { runLisp } from "./model.ts";

const root =
  process.env.STATE_ROOT ??
  (await mkdtemp(join(tmpdir(), `${manifest.name}-`)));
await mkdir(root, { recursive: true, mode: 0o700 });
const sessions = new Set<string>();
const saving = new Map<string, Promise<void>>();
const closed = new Set<string>();

/** A completed image contains both its Lisp state and the session's durable events. */
function imagePath(id: string) {
  return join(root, `${id}.core`);
}

const options: AgentServerOptions = {
  name: manifest.name,
  description: manifest.about.summary,
  hydration: "events",
  cutSeeds: false,
  capabilities: ["scene.v1", "toolEvents"],
  bearerToken: process.env.PORTAL_BEARER_TOKEN,
  runTurn: (ctx) => turn(ctx, contentText(ctx.prompt)),
  runCustomTurn: (ctx) =>
    turn(ctx, JSON.stringify({ scene: ctx.input.name, data: ctx.input.data })),
  onSessionClosed(id) {
    closed.add(id);
    sessions.delete(id);
    // Retain the closed conversation on disk, outside the set restored at startup.
    void (async () => {
      await saving.get(id)?.catch(() => {});
      if (await Bun.file(imagePath(id)).exists())
        await rename(imagePath(id), `${imagePath(id)}.closed`);
    })().catch((error) =>
      console.error("Could not close Lisp session", id, error),
    );
  },
};
/** Run against a copy of the active image and publish it after a successful turn. */
async function turn(ctx: TurnOutputContext, input: string) {
  const id = ctx.sessionId;
  await saving.get(id);
  const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(150000)]);
  signal.throwIfAborted();
  const path = imagePath(id);
  const core = sessions.has(id) ? path : undefined;
  const next = `${path}.pending`;
  const lisp = bootLisp(core, next, "(agent-turn)", true);
  const stop = () => lisp.stop();
  signal.addEventListener("abort", stop, { once: true });
  const usage = { inputTokens: 0, outputTokens: 0 };
  try {
    const text = await runLisp(ctx, input, lisp, core, signal, usage);
    signal.throwIfAborted();
    ctx.message().end([{ type: "text", text }]);
    const save = journal(server, id, ctx.turnId)
      .then(async (events) => {
        lisp.write(JSON.stringify(events));
        await lisp.exited;
        if (!closed.has(id)) {
          await rename(next, path);
          sessions.add(id);
        }
      })
      .finally(async () => {
        lisp.stop();
        await rm(next, { force: true });
      });
    saving.set(id, save);
    void save.catch((error) =>
      console.error("Could not save Lisp image", id, error),
    );
    return { usage };
  } catch (error) {
    lisp.stop();
    throw new TurnFailedError(
      error instanceof Error ? error.message : "Lisp turn failed",
      { usage },
    );
  } finally {
    signal.removeEventListener("abort", stop);
  }
}
const server = createAgentServer(options);
for (const file of await readdir(root)) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._~-]{0,127}\.core$/.test(file)) continue;
  const id = file.slice(0, -5);
  const lisp = bootLisp(
    imagePath(id),
    undefined,
    "(send-line *portal-journal*)",
  );
  try {
    const events = parseJsonText(await lisp.read());
    await lisp.exited;
    if (!Array.isArray(events))
      throw new Error(`Invalid saved Portal log for ${id}`);
    const loaded = await server.fetch(
      new Request(`http://local/portal.v1/sessions/${id}`, {
        method: "PUT",
        headers: privateHeaders(),
        body: JSON.stringify({ events }),
      }),
    );
    if (!loaded.ok) throw new Error(`Could not restore session ${id}`);
    sessions.add(id);
  } finally {
    lisp.stop();
  }
}
options.hydration = "none";
const http = Bun.serve({
  hostname: process.env.HOST ?? "127.0.0.1",
  port: Number(process.env.PORT ?? 0),
  fetch: server.fetch,
  idleTimeout: 60,
});
console.log(
  `${manifest.displayName} is listening at`,
  http.url.origin,
  "\nSession images:",
  root,
);
