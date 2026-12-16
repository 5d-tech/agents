// Narrator: a chat agent that reads each of its answers aloud. Each turn the
// `default` llm alias writes a short answer; then the `voice` speech alias
// speaks it through the model broker's speech route (`POST $TOKENS_URL/
// audio/speech`, axe/specs/ModelBroker.md "The speech route"), and the WAV
// is published as a session file and attached to the answer.
//
// What a speech alias takes comes from `pic://info/v3`: `speechLimits` reads the
// alias's request schema (the input limit, the voices, speed), and
// `voiceFor` picks a voice that speaks the answer's language. A longer answer
// is cut at sentence ends (`splitSpeechInput`) and the clips are joined into
// one file (`joinWav`). The `voice` alias is optional in agent.json: when the
// launch could not pin a speech model, or a request fails, the answer is text
// only, with a line that says why.
//
// The answers are played in a scene (src/player.ts): before the first clip of
// a session the agent installs it, with read access to `speech/`, and the
// scene plays each new answer's clip from the log. The clip is also attached
// to the answer, so a client without scenes, or a person who declines the
// scene, still gets it. Build: `bun run build`.

import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  agrtPublish,
  type ChatMessage,
  FilesRootStore,
  filesRootFrom,
  firstChoice,
  isRecord,
  joinWav,
  modelAccessFrom,
  postChatCompletion,
  readNumber,
  readPicInfo,
  readString,
  requestSpeech,
  runtimeAccessFrom,
  type SpeechLimits,
  speechAccessFrom,
  speechLimits,
  splitSpeechInput,
  voiceFor,
  withModelAlias,
} from "@5d-tech/agent-core";
import {
  contentText,
  createAgentServer,
  eventsBeforeTurn,
  fileResource,
  type JsonObject,
  parseJsonText,
  type SessionFileStore,
  type TurnContext,
  transcriptFromEvents,
} from "@portal-protocol/core/v1";
import { DiskFileStore } from "@portal-protocol/core/v1/node";
import { PLAYER_HTML, PLAYER_TITLE, SPEECH_FOLDER } from "./player.ts";

/** The speech alias in agent.json. */
const VOICE_ALIAS = "voice";

/** The language every answer is written in, and the voice must speak. */
const LANGUAGE = "en";

/** The input limit when `pic://info/v3` cannot be read: the broker's own limit
 * for every speech alias is at least this (axe/specs/agency.md). */
const FALLBACK_MAX_INPUT_CHARS = 1000;

/** Our deadline for one answer's speech, every part and retry included. */
const SPEECH_TIMEOUT_MS = 120_000;

const SYSTEM = `You are Narrator. Your answers are read aloud, so write the way people speak: two to four plain sentences, in English, with no lists, headings, code, links or Markdown.`;

/** How the answer's speech went: a file to attach, or why there is none. */
type Spoken = { path: string } | { missing: string };

/**
 * The session file store: FILES_ROOT published to the host in a sandbox, a
 * folder in the temporary folder on a laptop.
 */
function sessionFileStore(
  env: Record<string, string | undefined>,
): SessionFileStore {
  const root = filesRootFrom(env);
  return root
    ? new FilesRootStore(root, { publish: agrtPublish })
    : new DiskFileStore(join(tmpdir(), "narrator-files"));
}

/**
 * The `voice` alias's limits from `pic://info/v3`, or why it cannot speak. With
 * no runtime (a laptop, `aex run --api-url`), the alias is used with the
 * fallback limit, and the broker's answer says whether it speaks.
 */
async function voiceLimits(
  signal: AbortSignal,
): Promise<SpeechLimits | { missing: string } | undefined> {
  const runtime = runtimeAccessFrom(process.env);
  if (!runtime) return undefined;
  const voice = (await readPicInfo(runtime, signal)).models[VOICE_ALIAS];
  if (!voice?.available)
    return { missing: "no speech model is available for this chat" };
  return (
    speechLimits(voice) ?? {
      missing: "the speech model's request schema cannot be read",
    }
  );
}

/**
 * Speaks `text` with the `voice` alias and publishes the WAV at `path`.
 * One deadline covers the whole answer: reading `pic://info/v3` and every part,
 * retries included. Never throws, except when the turn is cancelled: a fault
 * becomes the reason the answer has no audio.
 */
async function speak(
  text: string,
  path: string,
  publish: (path: string, bytes: Uint8Array) => Promise<void>,
  signal: AbortSignal,
): Promise<Spoken> {
  const endsAt = Date.now() + SPEECH_TIMEOUT_MS;
  const deadline = AbortSignal.timeout(SPEECH_TIMEOUT_MS);
  const within = AbortSignal.any([signal, deadline]);
  try {
    const limits = await voiceLimits(within);
    if (limits && "missing" in limits) return limits;
    const voice = limits ? voiceFor(limits, LANGUAGE) : undefined;
    const parts = splitSpeechInput(
      text,
      limits?.maxInputChars ?? FALLBACK_MAX_INPUT_CHARS,
    );
    const access = speechAccessFrom(process.env);
    const clips: Uint8Array[] = [];
    for (const input of parts) {
      const body: JsonObject = { model: VOICE_ALIAS, input };
      if (voice !== undefined) body.voice = voice;
      // What is left of the answer's deadline, for this part and its retries.
      const made = await requestSpeech(access, body, {
        signal: within,
        timeoutMs: Math.max(1, endsAt - Date.now()),
      });
      clips.push(made.wav);
    }
    await publish(
      path,
      clips.length === 1 ? (clips[0] ?? new Uint8Array()) : joinWav(clips),
    );
    return { path };
  } catch (error) {
    if (signal.aborted) throw error;
    if (deadline.aborted) {
      return {
        missing: `the speech took longer than ${SPEECH_TIMEOUT_MS / 1000} seconds`,
      };
    }
    return { missing: error instanceof Error ? error.message : String(error) };
  }
}

/** True when this session already has the player scene, declined or not. */
function hasPlayer(history: TurnContext["history"]): boolean {
  return history.some(
    ({ payload }) =>
      payload.type === "setScene" && payload.title === PLAYER_TITLE,
  );
}

/**
 * Installs the player scene, once a session, before the first clip is
 * published: the scene sees the clip's answer live and plays it. It is never
 * installed again: a person who declined it keeps the attached clips.
 */
function ensurePlayer(ctx: TurnContext): void {
  if (hasPlayer(ctx.history)) return;
  ctx.setScene({
    sceneId: ctx.newSceneId(),
    title: PLAYER_TITLE,
    html: PLAYER_HTML,
    fileAccess: [SPEECH_FOLDER],
  });
}

/** The conversation so far, for the model: text only, oldest first. */
function conversation(
  history: Parameters<typeof eventsBeforeTurn>[0],
  turnId: string,
  fileBase: Parameters<typeof transcriptFromEvents>[1],
): ChatMessage[] {
  const messages: ChatMessage[] = [];
  for (const turn of transcriptFromEvents(
    eventsBeforeTurn(history, turnId),
    fileBase,
  )) {
    if (turn.role === "tool") continue;
    const text = turn.blocks
      .map((block) => (block.type === "text" ? block.text : ""))
      .join("");
    if (text) messages.push({ role: turn.role, content: text });
  }
  return messages;
}

export const agent = createAgentServer({
  name: "narrator",
  description: "Answers in a few sentences, then reads the answer aloud.",
  // Rebuild the conversation from the log, not from memory.
  hydration: "events",
  // The player scene (src/player.ts).
  capabilities: ["scene.v1"],
  files: { store: sessionFileStore(process.env) },
  runTurn: async (ctx) => {
    // Through the broker the alias "default" is the model the launch pinned;
    // OpenRouter needs a real model id for it.
    const access = modelAccessFrom(process.env, "default", {
      default: "deepseek/deepseek-v4-flash",
    });
    if (!access)
      throw new Error("no model: set TOKENS_URL or OPENROUTER_API_KEY");
    const model =
      access.model === "default" ? withModelAlias(access, "default") : access;

    const messages: ChatMessage[] = [
      { role: "system", content: SYSTEM },
      ...conversation(ctx.history, ctx.turnId, ctx.fileBase),
      { role: "user", content: contentText(ctx.prompt) },
    ];
    const body = parseJsonText(
      await postChatCompletion(
        model,
        { messages },
        { signal: ctx.signal, timeoutMs: 120_000 },
      ),
    );
    const answer = (
      readString(firstChoice(body)?.message.content) ?? ""
    ).trim();

    const message = ctx.message();
    message.text(answer);
    const spoken = answer
      ? await speak(
          answer,
          `${SPEECH_FOLDER}${ctx.turnId}.wav`,
          async (path, bytes) => {
            ensurePlayer(ctx);
            await ctx.publishFile(path, bytes, "audio/wav");
          },
          ctx.signal,
        )
      : { missing: "the answer is empty" };
    if ("path" in spoken) {
      // The final content replaces what was streamed, so it has the text too.
      message.end([
        { type: "text", text: answer },
        fileResource(spoken.path, { mimeType: "audio/wav" }),
      ]);
    } else {
      message.text(`\n\n(Text only: ${spoken.missing}.)`);
      message.end();
    }

    const usage = isRecord(body) && isRecord(body.usage) ? body.usage : {};
    return {
      usage: {
        inputTokens: readNumber(usage.prompt_tokens) ?? 0,
        outputTokens: readNumber(usage.completion_tokens) ?? 0,
      },
    };
  },
});

if (import.meta.main)
  Bun.serve({
    hostname: process.env.HOST,
    port: Number(process.env.PORT ?? 8080),
    fetch: agent.fetch,
    // Above the SDK's 5-second heartbeat, so event streams stay open.
    idleTimeout: 255,
  });
