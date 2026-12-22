// Starts an onboarding agent: the real one (agents/welcome) or a test agent
// that starts later in the arc (agents/welcome-scene, welcome-reel, …).
// They're the same code; an agent only chooses its parts, the beat it starts
// at and the handoff it starts from. Nothing here knows which agent it is.
//
// The scene is a bundle (engine/harness/src/bundle.ts): its page, three.js
// and everything else inlined into dist/stage.html, published as a session
// file, and the scene's other files (dist/scene/) beside it.

import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import { isRecord, readString } from "@5d-tech/agent-core";
import { connectPiRuntime, type PiRuntime } from "@5d-tech/agent-core/pi";
import {
  createPiAgentServer,
  type PiAgentServer,
} from "@portal-protocol/core/pi";
import {
  type AgentEvent,
  type ContentBlock,
  type CustomCommand,
  parseJsonText,
  sceneInputText,
  type TurnContext,
  type TurnOutputContext,
} from "@portal-protocol/core/v1";
import { SceneBundle, sessionFileStore } from "../engine/harness/src/bundle.ts";
import { Stage } from "../engine/harness/src/stage.ts";
import { HELD_INPUT, heldQuestionsText } from "./aside.ts";
import {
  Director,
  isOnboardingInput,
  progressFrom,
  sceneFrom,
} from "./director.ts";
import type { Handoff } from "./handoff.ts";
import type { Part } from "./part.ts";
import { isPlayInput, Play, playNote, playTool } from "./play/play.ts";
import { recapFor } from "./recap.ts";
import { createChatSession } from "./session.ts";
import { Watching } from "./watching.ts";

export type OnboardingAgent = {
  /** The agent card's name. */
  name: string;
  description: string;
  /** The parts this agent runs, in order. */
  parts: readonly Part[];
  /** The handoff the first part starts from. */
  start: Handoff;
  /** The beat the first part starts at; its first, when unset. */
  startBeat?: string;
};

/** The bundle root: the folder holding agent.json, found upward from the
 * running script (dist/agent.js, or src/server.ts in development). */
function bundleRoot(from: string): string {
  let dir = dirname(from);
  for (let i = 0; i < 4; i++) {
    if (existsSync(join(dir, "agent.json"))) return dir;
    dir = dirname(dir);
  }
  throw new Error("could not find agent.json above the harness");
}

/** The scene's `fileAccess`: every folder the parts read. */
function sceneFileAccess(parts: readonly Part[]): string[] {
  return [...new Set(parts.flatMap((part) => part.fileAccess ?? []))];
}

/** The Portal server for an onboarding agent. */
export function createOnboardingServer(
  agent: OnboardingAgent,
  env: {
    runtime: PiRuntime;
    /** The scene: the stage page, and whatever else it loads. */
    scene: SceneBundle;
    systemPrompt: string;
    cwd: string;
    agentDir: string;
    /** The packed public docs (dist/docs/), for the talk session's tools. */
    docsDir?: string;
    /** How fast paced lines go (`WELCOME_PACE`): 1 as written, 2 twice as fast. */
    pace?: number;
    /** Whether a page is there to see the opening. */
    watching?: Watching;
  },
): PiAgentServer {
  const stage = new Stage();
  const director = new Director({
    parts: agent.parts,
    start: agent.start,
    startBeat: agent.startBeat,
    scene: {
      title: "Welcome",
      fileAccess: sceneFileAccess(agent.parts),
      source: async (ctx) => {
        const { entry, files, published } = await env.scene.source(ctx);
        // How long the person waited on uploads before the scene was sent.
        if (published.files)
          console.error(
            `welcome: scene files published: ${published.files} (${(published.bytes / 1024).toFixed(0)} KiB) in ${published.ms} ms`,
          );
        return { entry, files };
      },
    },
    stage,
    pace: env.pace,
    line: (task, said, signal, timeoutMs) =>
      oneLine(env.runtime, env.systemPrompt, task, said, signal, timeoutMs),
    ask: (task, input, signal, timeoutMs) =>
      askModel(env.runtime, task, input, signal, timeoutMs),
  });
  // After the welcome: its moments, to play again (play/).
  const over = (history: readonly AgentEvent[]) =>
    progressFrom(history, agent.parts, agent.start).part >= agent.parts.length;
  const play = new Play({
    over,
    handoff: (history) =>
      progressFrom(history, agent.parts, agent.start).handoff,
    sceneOf: sceneFrom,
    io: (ctx, sceneId) => director.io(ctx, sceneId),
  });
  // Each session's running turn, for the prompt hook and the play tool,
  // which Pi calls without it (session.ts `takePrompt`).
  const turns = new Map<string, TurnOutputContext>();
  return createPiAgentServer({
    name: agent.name,
    description: agent.description,
    cwd: env.cwd,
    model: env.runtime.model,
    opening: async (ctx) => {
      await director.open(ctx, env.watching?.page(ctx.sessionId));
    },
    customInput: inputText,
    // Once, when the welcome is over: what the tour showed them (recap.ts).
    // After it, before every turn: what's open on their screen (play.ts).
    inputNotes: (history, turnId) => {
      const notes = [
        recapFor(history, turnId, agent.parts, agent.start),
        playNote(history, turnId),
      ].filter((n) => n !== undefined);
      return notes.length ? notes.join("\n\n") : undefined;
    },
    ownInput: {
      handles: (input) =>
        isOnboardingInput(input.name) || isPlayInput(input.name),
      run: (ctx, slot) => {
        const sceneId = slot.sceneId ?? ctx.input.sceneId;
        const input = {
          name: ctx.input.name,
          data: isRecord(ctx.input.data) ? ctx.input.data : {},
        };
        return isPlayInput(input.name)
          ? play.input(ctx, sceneId, input)
          : director.input(ctx, sceneId, input);
      },
    },
    // Session files carry the scene's big pieces (bundle.ts).
    files: { store: sessionFileStore(process.env, "welcome") },
    beforeTurn: async (ctx) => {
      turns.set(ctx.sessionId, ctx);
    },
    afterTurn: async (ctx) => {
      if (turns.get(ctx.sessionId) === ctx) turns.delete(ctx.sessionId);
    },
    createSession: (request) => {
      const sessionId = request.ctx.sessionId;
      return createChatSession(
        {
          runtime: env.runtime,
          systemPrompt: env.systemPrompt,
          cwd: env.cwd,
          agentDir: env.agentDir,
          docsDir: env.docsDir,
          // The welcome's moments, to play again once it's over.
          tools: [
            playTool(async (moment) => {
              const ctx = turns.get(sessionId);
              return ctx
                ? play.play(ctx, moment)
                : "Nothing was opened: no turn is running.";
            }),
          ],
          // What they typed goes to the current part when its beat takes
          // it; the words come from the turn's own prompt, not the text Pi
          // was given, which can carry notes on files.
          takePrompt: async () => {
            const ctx = turns.get(sessionId);
            if (
              !ctx ||
              !isPromptTurn(ctx) ||
              !director.takesPrompt(ctx.history)
            )
              return false;
            const words = textOf(ctx.prompt);
            const sceneId = request.slot.sceneId ?? sceneFrom(ctx.history);
            return director.prompt(ctx, sceneId, words);
          },
        },
        request,
      );
    },
  });
}

/** What a scene input reads as to the model: what they typed during the
 * welcome, to answer now (aside.ts), or the SDK's usual text. */
function inputText(input: CustomCommand): ContentBlock[] {
  if (input.name === HELD_INPUT && isRecord(input.data)) {
    const typed = Array.isArray(input.data.typed)
      ? input.data.typed.flatMap((t) => readString(t)?.trim() || [])
      : [];
    if (typed.length) return [{ type: "text", text: heldQuestionsText(typed) }];
  }
  return [
    {
      type: "text",
      text: sceneInputText(input.sceneId, input.name, input.data),
    },
  ];
}

/** Whether a turn was started by a prompt (its context carries the
 * prompt), not by a scene input or a command. */
function isPromptTurn(ctx: TurnOutputContext): ctx is TurnContext {
  return "prompt" in ctx;
}

/** The text blocks of a prompt, joined. */
function textOf(content: readonly ContentBlock[]): string {
  return content
    .map((b) => (b.type === "text" ? b.text : ""))
    .join("\n")
    .trim();
}

/** One short line from the model in Welcome's voice (PartIO.line):
 * Welcome's prompts, the task, and what the person typed. */
async function oneLine(
  runtime: PiRuntime,
  systemPrompt: string,
  task: string,
  said: string,
  signal: AbortSignal,
  timeoutMs: number,
): Promise<string | undefined> {
  const reply = await runtime.modelRuntime.completeSimple(
    runtime.model,
    {
      systemPrompt: `${systemPrompt}\n\n---\n\n# Right now\n\n${task}\n\nWrite only the line itself: no quotes, no preamble.`,
      messages: [{ role: "user", content: said, timestamp: Date.now() }],
    },
    { signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) },
  );
  if (reply.stopReason === "error" || reply.stopReason === "aborted")
    return undefined;
  const text = reply.content
    .map((b) => (b.type === "text" ? b.text : ""))
    .join("")
    .trim()
    .replace(/^["“]|["”]$/g, "");
  return text || undefined;
}

/** A whole answer from the model (PartIO.ask): the task as the whole system
 * prompt (not Welcome's voice), the input as the message. */
async function askModel(
  runtime: PiRuntime,
  task: string,
  input: string,
  signal: AbortSignal,
  timeoutMs: number,
): Promise<string | undefined> {
  const t0 = performance.now();
  const reply = await runtime.modelRuntime.completeSimple(
    runtime.model,
    {
      systemPrompt: task,
      messages: [{ role: "user", content: input, timestamp: Date.now() }],
    },
    { signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) },
  );
  console.error(
    `welcome: model asked: ${reply.stopReason} in ${Math.round(performance.now() - t0)} ms`,
  );
  if (reply.stopReason === "error" || reply.stopReason === "aborted")
    return undefined;
  return reply.content
    .map((b) => (b.type === "text" ? b.text : ""))
    .join("")
    .trim();
}

/** The scene as the build left it: the stage page (dist/stage.html) as a
 * session file, its build stamp (dist/build.json) inline, so an event log
 * says which code it ran (scripts/runs.ts), and the files in dist/scene/ at
 * their paths in the bundle. */
export async function readScene(root: string): Promise<SceneBundle> {
  const [page, stamp] = await Promise.all([
    readFile(join(root, "dist", "stage.html")),
    readFile(join(root, "dist", "build.json"), "utf8"),
  ]);
  const files = new Map<string, string | Uint8Array>([
    // as text: inline in the bundle, if it fits (bundle.ts)
    ["index.html", page.toString("utf8")],
    ["build.json", stamp],
  ]);
  const extra = join(root, "dist", "scene");
  const paths = await readdir(extra, { recursive: true }).catch(
    (): string[] => [],
  );
  for (const path of paths.sort()) {
    const bytes = await readFile(join(extra, path)).catch(() => null);
    if (!bytes) continue; // a folder
    files.set(
      path.split(sep).join("/"),
      path.endsWith(".json") ? bytes.toString("utf8") : new Uint8Array(bytes),
    );
  }
  return new SceneBundle("index.html", Object.fromEntries(files));
}

/** Reads the bundle, connects the runtime and serves. `entry` is the agent's
 * `import.meta.path`. */
export async function startOnboarding(
  agent: OnboardingAgent,
  entry: string,
): Promise<void> {
  const root = bundleRoot(entry);
  const read = (path: string) => readFile(join(root, path), "utf8");
  const manifest = parseJsonText(await read("agent.json"));
  // The prompts and icon are shared by every onboarding agent: onboarding/prompts
  // and onboarding/assets, copied into dist/ by the build.
  const [soul, system] = await Promise.all([
    read("dist/SOUL.md"),
    read("dist/SYSTEM.md"),
  ]);
  const runtime = await connectPiRuntime(process.env, manifest);
  const watching = Watching.at(root);
  const server = createOnboardingServer(agent, {
    runtime,
    scene: await readScene(root),
    systemPrompt: [soul.trim(), system.trim()].join("\n\n---\n\n"),
    cwd: process.env.WORKSPACE_ROOT ?? process.cwd(),
    agentDir: join(tmpdir(), "welcome-pi"),
    docsDir: join(root, "dist", "docs"),
    pace: Number(process.env.WELCOME_PACE) || 1,
    watching,
  });
  const bun = Bun.serve({
    hostname: process.env.HOST ?? "0.0.0.0",
    port: Number.parseInt(process.env.PORT ?? "8082", 10),
    fetch: (request) => {
      watching.saw(request);
      return server.fetch(request);
    },
    idleTimeout: 255,
  });
  console.log(`${agent.name} listening on http://localhost:${bun.port}`);
}
