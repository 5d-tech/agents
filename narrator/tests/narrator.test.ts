// Narrator over real HTTP, with a fake model broker (chat completions and
// the speech route) and a fake runtime that serves `rt://info`. Each case
// changes what the runtime says of the `voice` alias, or how the speech
// route answers, and reads the answer, its attached file and the requests.

import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AgentClient,
  type AgentSession,
  type ContentBlock,
  type JsonObject,
  type JsonValue,
} from "@portal-protocol/core/v1";
import { PLAYER_HTML } from "../src/player.ts";

const ANSWER = "Owls hunt at night. Their soft feathers make no sound.";

/** A WAV file of `frames` mono 16-bit samples at 24 kHz, all silence. */
function silentWav(frames: number): Uint8Array<ArrayBuffer> {
  const wav = new Uint8Array(44 + frames * 2);
  const view = new DataView(wav.buffer);
  const ascii = (at: number, text: string) => {
    for (let i = 0; i < text.length; i++)
      view.setUint8(at + i, text.charCodeAt(i));
  };
  ascii(0, "RIFF");
  view.setUint32(4, 36 + frames * 2, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 24_000, true);
  view.setUint32(28, 48_000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, "data");
  view.setUint32(40, frames * 2, true);
  return wav;
}

/** What the fakes do, set by each test. */
interface Fakes {
  /** The `voice` entry of `rt://info`'s models. */
  voice: JsonObject;
  /** The speech route's HTTP status. */
  speechStatus: number;
  /** The bodies the speech route was sent. */
  speechRequests: JsonValue[];
}

const fakes: Fakes = { voice: {}, speechStatus: 200, speechRequests: [] };

/** The `voice` alias as a host describes it: two voices, a 40-character limit. */
const AVAILABLE_VOICE: JsonObject = {
  type: "speech",
  available: true,
  id: "deepgram/aura-2",
  languages: ["en"],
  voices: [
    { id: "aura-2-cesare-it", languages: ["it"] },
    { id: "aura-2-thalia-en", languages: ["en"] },
  ],
  requestSchemas: {
    "audio/speech": {
      type: "object",
      additionalProperties: false,
      required: ["model", "input"],
      properties: {
        model: { type: "string", const: "voice" },
        input: { type: "string", minLength: 1, maxLength: 40 },
        voice: {
          type: "string",
          enum: ["aura-2-cesare-it", "aura-2-thalia-en"],
        },
      },
    },
  },
};

const broker = Bun.serve({
  port: 0,
  fetch: async (request) => {
    const path = new URL(request.url).pathname;
    const body = await request.json();
    if (path === "/v1/audio/speech") {
      fakes.speechRequests.push(body);
      if (fakes.speechStatus !== 200)
        return Response.json(
          {
            error: {
              message: "the model's provider failed",
              type: "upstream_error",
            },
          },
          { status: fakes.speechStatus },
        );
      return new Response(new Blob([silentWav(2400)]), {
        headers: { "content-type": "audio/wav" },
      });
    }
    return Response.json({
      choices: [{ index: 0, message: { role: "assistant", content: ANSWER } }],
      usage: { prompt_tokens: 20, completion_tokens: 12 },
    });
  },
});

/** A runtime that answers every MCP call with `rt://info`. */
const runtime = Bun.serve({
  port: 0,
  fetch: async (request) => {
    const body = await request.json();
    const info = {
      schemaVersion: 3,
      runtimeVersion: "2026-12-11",
      session: { id: "run-1" },
      capabilities: {},
      storage: { enabled: false },
      requestable: {},
      grants: { connectors: [], memory: { tier: "none" } },
      models: {
        default: { type: "llm", available: true, id: "acme/text" },
        voice: fakes.voice,
      },
    };
    return Response.json({
      jsonrpc: "2.0",
      id: body.id,
      result: {
        resultType: "complete",
        contents: [
          {
            uri: "pic://info/v3",
            mimeType: "application/json",
            text: JSON.stringify(info),
          },
        ],
      },
    });
  },
});

const saved = { ...process.env };
let filesRoot = "";
let agent: { fetch: (request: Request) => Response | Promise<Response> };

beforeAll(async () => {
  filesRoot = await mkdtemp(join(tmpdir(), "narrator-test-"));
  Object.assign(process.env, {
    TOKENS_URL: `http://localhost:${broker.port}/v1`,
    AGRT_AUTH_TOKEN: "test-token",
    RT_URL: `http://localhost:${runtime.port}`,
  });
  // The store is chosen when the module loads: no files folder (FILES_ROOT,
  // or its older name ARTIFACTS_ROOT), so a folder in the temporary folder,
  // and no `agrt` to publish through.
  delete process.env.FILES_ROOT;
  delete process.env.ARTIFACTS_ROOT;
  agent = (await import("../src/agent.ts")).agent;
});

afterAll(async () => {
  process.env = saved;
  broker.stop(true);
  runtime.stop(true);
  await rm(filesRoot, { recursive: true, force: true });
});

beforeEach(() => {
  fakes.voice = AVAILABLE_VOICE;
  fakes.speechStatus = 200;
  fakes.speechRequests = [];
});

/** Sends one prompt; returns the answer's text, its last message and the session. */
async function ask(prompt: string) {
  const server = Bun.serve({ port: 0, fetch: agent.fetch, idleTimeout: 60 });
  const session = await new AgentClient({
    baseUrl: `http://localhost:${server.port}`,
  }).createSession();
  const outcome = await session.promptAndWait(prompt);
  // The answer's final content: its last messageEnd.
  let content: ContentBlock[] = [];
  for (const event of session.log) {
    if (event.payload.type === "messageEnd") content = event.payload.content;
  }
  return {
    text: outcome.text,
    content,
    session,
    stop: async () => {
      await session.close();
      server.stop(true);
    },
  };
}

test("an answer comes with its speech, in the voice that speaks English, cut to the input limit", async () => {
  const answer = await ask("Why are owls quiet?");
  try {
    expect(answer.text).toBe(ANSWER);
    // Two sentences of 19 and 34 characters: one request each, under 40.
    expect(fakes.speechRequests).toEqual([
      {
        model: "voice",
        input: "Owls hunt at night. ",
        voice: "aura-2-thalia-en",
      },
      {
        model: "voice",
        input: "Their soft feathers make no sound.",
        voice: "aura-2-thalia-en",
      },
    ]);
    const attached = answer.content.find((block) => block.type === "resource");
    expect(attached).toMatchObject({ mimeType: "audio/wav" });
    const uri = attached?.type === "resource" ? attached.uri : "";
    expect(uri).toStartWith("files:speech/");
    // The two clips are one file: one header, both clips' samples.
    const file = await answer.session.readFile(uri.slice("files:".length));
    expect((await file.arrayBuffer()).byteLength).toBe(44 + 2 * 2400 * 2);
  } finally {
    await answer.stop();
  }
});

test("with no speech model for the chat, the answer is text only and says why", async () => {
  fakes.voice = { type: "speech", available: false };
  const answer = await ask("Why are owls quiet?");
  try {
    expect(answer.text).toBe(
      `${ANSWER}\n\n(Text only: no speech model is available for this chat.)`,
    );
    expect(fakes.speechRequests).toEqual([]);
    expect(answer.content.some((block) => block.type === "resource")).toBe(
      false,
    );
    // Nothing to play, so no player.
    expect(scenesIn(answer.session.log)).toEqual([]);
  } finally {
    await answer.stop();
  }
});

test("when the speech route fails, the answer is text only and says why", async () => {
  fakes.speechStatus = 502;
  const answer = await ask("Why are owls quiet?");
  try {
    expect(answer.text).toStartWith(`${ANSWER}\n\n(Text only: `);
    expect(answer.content.some((block) => block.type === "resource")).toBe(
      false,
    );
  } finally {
    await answer.stop();
  }
});

/** The player scenes the agent installed, in log order. */
function scenesIn(log: AgentSession["log"]) {
  return log.flatMap(({ payload }) =>
    payload.type === "setScene"
      ? [
          {
            sceneId: payload.sceneId,
            title: payload.title,
            fileAccess: payload.fileAccess,
          },
        ]
      : [],
  );
}

/** The position in the log of the first event that matches. */
function positionOf(
  log: AgentSession["log"],
  matches: (payload: AgentSession["log"][number]["payload"]) => boolean,
): number {
  return log.findIndex(({ payload }) => matches(payload));
}

test("the player scene is installed once, before the first clip, with read access to speech/", async () => {
  const answer = await ask("Why are owls quiet?");
  try {
    const log = answer.session.log;
    const scenes = scenesIn(log);
    expect(scenes).toEqual([
      {
        sceneId: expect.any(String),
        title: "Narrator",
        fileAccess: ["speech/"],
      },
    ]);
    // Installed before the clip's fileAdded, so the scene sees it live.
    const installed = positionOf(log, (p) => p.type === "setScene");
    const added = positionOf(log, (p) => p.type === "fileAdded");
    expect(installed).toBeGreaterThanOrEqual(0);
    expect(installed).toBeLessThan(added);

    // A second answer in the same chat uses the same player.
    await answer.session.promptAndWait("And bats?");
    expect(scenesIn(answer.session.log)).toEqual(scenes);
  } finally {
    await answer.stop();
  }
});

test("a declined player is not installed again, and the clip is still attached", async () => {
  const answer = await ask("Why are owls quiet?");
  try {
    const [player] = scenesIn(answer.session.log);
    if (!player) throw new Error("no player was installed");
    await answer.session.rejectScene(player.sceneId);
    await answer.session.promptAndWait("And bats?");
    expect(scenesIn(answer.session.log)).toEqual([player]);
    let last: ContentBlock[] = [];
    for (const { payload } of answer.session.log)
      if (payload.type === "messageEnd") last = payload.content;
    expect(last.some((block) => block.type === "resource")).toBe(true);
  } finally {
    await answer.stop();
  }
});

test("the player's script parses", () => {
  const script = PLAYER_HTML.match(/<script>([\s\S]*)<\/script>/)?.[1];
  if (script === undefined) throw new Error("the player has no script");
  // Compiles the script without running it: a syntax error throws here.
  expect(() => new Function(script)).not.toThrow();
});
