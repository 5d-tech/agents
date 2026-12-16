// The studio's Portal server: @portal-protocol/core/pi with the studio scene.
//
// - opening: a plain chat greeting, with no model call and no scene.
// - the model: anything the person types (session.ts). Its `open_studio`
//   tool publishes the sample kit and installs the scene, once the person
//   has named an artist (tools.ts).
// - own input: the scene's hand edits, and "Why?" on a caption (why.ts),
//   answered in code.

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { AgentSession } from "@earendil-works/pi-coding-agent";
import type { PiRuntime } from "@5d-tech/agent-core/pi";
import {
  createPiAgentServer,
  type PiAgentServer,
  type PiAgentServerOptions,
  type SceneSlot,
} from "@portal-protocol/core/pi";
import {
  type ContentBlock,
  type CustomCommand,
  type CustomTurnContext,
  isJsonObject,
  type JsonObject,
  type JsonValue,
  sceneInputText,
  type TurnOutputContext,
  textBlock,
} from "@portal-protocol/core/v1";
import { Type } from "typebox";
import { Value } from "typebox/value";
import type { WireOp } from "./beat.ts";
import { Design } from "./design.ts";
import { Models } from "./models.ts";
import { OpT } from "./ops.ts";
import { Research } from "./research.ts";
import { runtimeCaller } from "./runtime.ts";
import {
  publishAll,
  publishSamples,
  SAMPLES_FOLDER,
  uploaded,
} from "./samples.ts";
import { createSession } from "./session.ts";
import { Song } from "./song.ts";
import { SOUNDS_FOLDER, Sounds } from "./sounds.ts";
import { say, sendOps } from "./stage.ts";
import { beatNote } from "./tools.ts";
import { answerWhy, type WhyAsk } from "./why.ts";

/** The scene's hand edits: `{ ops }`, answered in code with no model turn. */
const EDIT_INPUT = "edit";

/** Starting points for the opening, one list per era. Each opening picks one
 * artist from six different eras, so people see the range. */
const STARTERS: readonly (readonly string[])[] = [
  ["Mozart (classical)", "Bach (baroque)"],
  ["Miles Davis (50s jazz)", "Nina Simone (jazz and soul)"],
  [
    "Stevie Wonder (70s soul and funk)",
    "James Brown (funk)",
    "Marvin Gaye (Motown)",
  ],
  [
    "Daft Punk (French house)",
    "Prince (80s funk and pop)",
    "Michael Jackson (80s pop)",
  ],
  [
    "J Dilla (90s soulful hip-hop)",
    "Dr. Dre (West Coast G-funk)",
    "Missy Elliott (late 90s)",
  ],
  [
    "Pharrell (2000s, The Neptunes)",
    "Timbaland (2000s R&B)",
    "Kanye West (soul-sample rap)",
  ],
  [
    "Metro Boomin (trap)",
    "Travis Scott (psychedelic trap)",
    "Kendrick Lamar (West Coast rap)",
  ],
  [
    "Billie Eilish and Finneas (bedroom pop)",
    "Burna Boy (Afrobeats)",
    "Bad Bunny (reggaeton)",
  ],
];

/** `list[i]`, for an index the caller keeps inside the list. */
function at<T>(list: readonly T[], i: number): T {
  const item = list[i];
  if (item === undefined)
    throw new Error(`index ${i} is outside a list of ${list.length}`);
  return item;
}

/** Six eras at random, then one artist from each, in era order. */
function starters(random = Math.random): string[] {
  const eras = STARTERS.map((_, i) => i);
  // Fisher-Yates, so every set of six eras is equally likely.
  for (let i = eras.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [eras[i], eras[j]] = [at(eras, j), at(eras, i)];
  }
  eras.splice(6);
  eras.sort((a, b) => a - b);
  return eras.map((i) => {
    const pick = at(STARTERS, i);
    return at(pick, Math.floor(random() * pick.length));
  });
}

/** The pause between the opening's two messages, so the ideas feel like a
 * follow-up rather than part of one block. */
const OPENING_PAUSE_MS = 1200;

/** The opening, as two messages in a row: the question, then the ideas. */
function opening(): [string, string] {
  const ideas = starters()
    .map((s) => `- ${s}`)
    .join("\n");
  return [
    "Who do you want to make a beat with today? Anyone, any era.",
    `A few ideas to get you going:\n\n${ideas}\n\nOr name anyone else, or just tell me a vibe and I'll suggest someone.`,
  ];
}

/** "Why?" on a caption: answered on the side (why.ts), never in the chat. */
const WHY_INPUT = "why";
/** Scene inputs answered in code, with no Pi turn: hand edits, the note that
 * an editor opened (kept in the log so its tips show once), and Why?. */
const QUIET_INPUTS = new Set([EDIT_INPUT, "editor.opened", WHY_INPUT]);

/** A scene-supplied string, cut short: the scene is not trusted. */
const field = (v: JsonValue | undefined, max = 200) =>
  String(v ?? "").slice(0, max);

/** What the scene sends with the inputs answered here. A tapped answer's text
 * is read only if it is a string; the Why? fields are read one by one in
 * `explain`. */
const ChoiceInput = Type.Object({ text: Type.Optional(Type.String()) });
const EditInput = Type.Object({ ops: Type.Array(Type.Unknown()) });

/** The ops of a scene's hand edit that are ops, and how many were not: the
 * scene applied those to its own copy too, so they count as rejected. */
export type SceneEdit = { ops: WireOp[]; rejected: number };
/** The scene's hand edit, decoded: its valid ops, and how many it sent that
 * failed the wire schema. */
export function sceneEdit(data: JsonValue | undefined): SceneEdit {
  const sent = Value.Check(EditInput, data) ? data.ops : [];
  const ops = sent.filter((op): op is WireOp => Value.Check(OpT, op));
  return { ops, rejected: sent.length - ops.length };
}

/** The input of a custom turn, as far as `beforeTurn` reads it. */
const OpenedInput = Type.Object({ name: Type.Literal("studio.opened") });

/** What a scene input reads as to the model. */
function sceneInput(input: CustomCommand): ContentBlock[] {
  if (input.name === "studio.opened")
    return [
      textBlock(
        "(The person just opened the studio. Welcome them in, in character, in one or two short lines, and ask what vibe they want with ask_choice.)",
      ),
    ];
  // A tapped answer button (the answer bar, scene.js) reads as if typed.
  if (input.name === "choice") {
    const text = Value.Check(ChoiceInput, input.data)
      ? input.data.text
      : undefined;
    return [textBlock(field(text))];
  }
  return [textBlock(sceneInputText(input.sceneId, input.name, input.data))];
}

/** What the server needs from its host process. */
export type StudioOptions = {
  runtime: PiRuntime;
  /** The built scene (dist/stage.html). */
  stageHtml: string;
  cwd: string;
  agentDir: string;
  systemPrompt: string;
  /** Session files (the sample kit); absent when the host gives none. */
  files?: PiAgentServerOptions["files"];
  filesRoot?: string | undefined;
  /** The bundle root (holds kit/ and .agents/skills/). */
  root: string;
  /** agent.json, for the model aliases. */
  manifest: JsonValue;
};

/** The longest open_studio waits for the kit and the orchestra to upload
 * (about 75 s from the top of the turn: one file at a time, 2-3 s each). */
const FILES_WAIT_MS = 120_000;

/** The studio's Portal server: the opening, then a Pi session. */
export function createStudioServer(options: StudioOptions): PiAgentServer {
  const song = new Song();
  const samplesDir = join(options.root, "kit");
  const stocked = new Set<string>();
  // The other models (models.ts) and their jobs, for every chat.
  const models = new Models(process.env, options.manifest);
  const skillDir = join(options.root, ".agents", "skills", "research-artist");
  const research = new Research(
    models,
    options.runtime.runtimeAccess,
    options.cwd,
    async () =>
      [
        await readFile(join(skillDir, "SKILL.md"), "utf8"),
        await readFile(join(skillDir, "profile-template.md"), "utf8"),
        "You are the research step only: search, then call `profile`. Don't write in the artist's voice; write the profile.",
      ].join("\n\n---\n\n"),
  );
  const helpers = {
    research,
    design: new Design(models),
    sounds: new Sounds(runtimeCaller(options.runtime.runtimeAccess)),
  };
  // Each chat's Pi session and scene slot, to switch its model per turn and
  // to apply finished background work.
  const live = new Map<
    string,
    { session: Promise<AgentSession>; slot: SceneSlot }
  >();
  /** Each chat's kit upload, started at the top of a turn before the
   * studio exists, so it runs while the model thinks and open_studio only
   * waits for what's left. */
  const early = new Map<string, Promise<void>>();
  /** Before each turn: the kit, then finished background work, then the
   * model this turn runs on. */
  const beforeTurn = async (ctx: TurnOutputContext) => {
    await stock(ctx);
    const held = live.get(ctx.sessionId);
    if (options.files && !held?.slot.sceneId && !early.has(ctx.sessionId))
      startUpload(ctx);
    // The first turn that builds the beat waits a while for the profile; the
    // welcome and quick answers go at once (settle waits once per job).
    const opened = "input" in ctx && Value.Check(OpenedInput, ctx.input);
    if (!opened) await research.settle(ctx.sessionId);
    if (held?.slot.sceneId) {
      const look = helpers.design.take(ctx.sessionId, song.beat(ctx).theme);
      if (look) song.change(ctx, held.slot.sceneId, [{ op: "setLook", look }]);
    }
  };
  /** Answers a Why? tap in the caption's bubble only: the scene matches the
   * answer to its bubble by the `id` it sent. */
  const explain = async (ctx: CustomTurnContext, slot: SceneSlot) => {
    // Each field is read on its own: one that is not a string still counts.
    const d: JsonObject = isJsonObject(ctx.input.data) ? ctx.input.data : {};
    const beat = song.beat(ctx);
    const ask: WhyAsk = {
      artist: beat.persona?.name ?? "",
      caption: field(d.text),
      track: field(d.track, 60),
      beat: beatNote(beat),
      profile: research.note(ctx.sessionId),
    };
    if (d.lever) ask.lever = field(d.lever, 20);
    const text = await answerWhy(models, ask);
    sendOps(ctx, slot.sceneId ?? ctx.input.sceneId, [
      { op: "why", id: field(d.id, 40), text },
    ]);
  };
  /** Makes sure this chat holds the sample kit: a riffed chat skips the
   * opening, and an older chat may predate the kit. Once per session. */
  const stock = async (ctx: TurnOutputContext) => {
    if (!options.files || stocked.has(ctx.sessionId)) return;
    // Before the studio opens there is no scene to serve files to.
    if (!ctx.history.some((e) => e.payload.type === "setScene")) return;
    stocked.add(ctx.sessionId);
    // publishSamples skips each file the session already has at its SHA.
    await publishSamples(ctx, samplesDir).catch((e) => {
      stocked.delete(ctx.sessionId);
      console.error("the-studio: publishing the sample kit failed:", e);
    });
    sendOrchestra(ctx);
  };
  /** Sends the orchestra's parts in the background (they outlast the turn,
   * ~1 s each); after a failure, the next turn's `stock` tries again. */
  const sendOrchestra = (ctx: TurnOutputContext) => {
    publishSamples(ctx, samplesDir, true).catch((e) => {
      stocked.delete(ctx.sessionId);
      console.error("the-studio: publishing the orchestra failed:", e);
    });
  };
  /** Uploads the kit, then the orchestra, before the studio exists: the
   * scene reads both through its `samples/` folder. Started at the top of
   * the turn, so it runs while the model thinks and the research runs. */
  const startUpload = (ctx: TurnOutputContext): Promise<void> => {
    const job = publishAll(ctx, samplesDir);
    job.catch((e) => {
      early.delete(ctx.sessionId);
      console.error("the-studio: publishing the sample kit failed:", e);
    });
    early.set(ctx.sessionId, job);
    return job;
  };
  /** Opens the studio once its sounds are uploaded. False when it was
   * already installed. */
  const openStudio = async (ctx: TurnOutputContext, slot: SceneSlot) => {
    if (slot.sceneId) return false;
    // The studio is offered only once every sound it can play is uploaded,
    // so "the studio is ready" is true when the person reads it (decided
    // 2026-11-16): the bluegrass instruments are in the last orchestra parts,
    // which used to land a minute after the studio opened. A stuck upload
    // stops the wait at FILES_WAIT_MS; the engine still waits for late files.
    if (options.files) {
      const files = early.get(ctx.sessionId) ?? startUpload(ctx);
      const started = Date.now();
      const done = await uploaded(files, FILES_WAIT_MS);
      console.log(
        `the-studio: the studio waited ${((Date.now() - started) / 1000).toFixed(1)}s for its sounds${done ? "" : " and opens without some"}`,
      );
    }
    if (slot.sceneId) return false;
    const sceneId = ctx.newSceneId();
    // The kit and the orchestra are session files the scene reads under its
    // `fileAccess` folder (files/samples/<name>; the orchestra's parts are
    // there too, since it uploads before the studio opens like the kit),
    // uploaded from the top of the turn (startUpload), so they upload
    // while the research runs.
    ctx.setScene({
      sceneId,
      title: "Studio Session",
      ...(options.files
        ? {
            entry: "index.html",
            fileAccess: [SAMPLES_FOLDER, SOUNDS_FOLDER],
            files: { "index.html": { text: options.stageHtml } },
          }
        : { html: options.stageHtml }),
      initialState: {},
    });
    slot.sceneId = sceneId;
    // The beat so far (a persona set before the studio opened) goes first.
    song.snapshot(ctx, sceneId);
    if (options.files) {
      stocked.add(ctx.sessionId);
      // A failed or unfinished upload: `stock` on the next turn sends what is missing.
      (early.get(ctx.sessionId) ?? Promise.resolve()).catch(() =>
        stocked.delete(ctx.sessionId),
      );
    }
    return true;
  };
  const serverOptions: PiAgentServerOptions = {
    name: "Studio Session",
    description:
      "Make a beat with any artist in history, one instrument at a time.",
    cwd: options.cwd,
    model: options.runtime.model,
    beforeTurn,
    customInput: sceneInput,
    opening: async (ctx) => {
      const [question, ideas] = opening();
      say(ctx, question);
      await Bun.sleep(OPENING_PAUSE_MS);
      say(ctx, ideas);
    },
    ownInput: {
      handles: (input) => QUIET_INPUTS.has(input.name),
      async run(ctx, slot) {
        await stock(ctx);
        if (ctx.input.name === WHY_INPUT) return explain(ctx, slot);
        if (ctx.input.name !== EDIT_INPUT) return;
        // An op that isn't one is dropped; the scene applied it, so the
        // scene gets a snapshot.
        const { ops, rejected } = sceneEdit(ctx.input.data);
        song.change(ctx, slot.sceneId ?? ctx.input.sceneId, ops, {
          resync: true,
          rejected,
        });
      },
    },
    createSession: (request) => {
      const session = createSession(
        {
          runtime: options.runtime,
          systemPrompt: options.systemPrompt,
          cwd: options.cwd,
          agentDir: options.agentDir,
          song,
          root: options.root,
          openStudio,
          helpers,
        },
        request,
      );
      live.set(request.ctx.sessionId, { session, slot: request.slot });
      return session;
    },
  };
  if (options.files) serverOptions.files = options.files;
  if (options.filesRoot) serverOptions.filesRoot = options.filesRoot;
  const server = createPiAgentServer(serverOptions);
  // A closed chat's state goes with it; one process can serve many chats.
  return {
    ...server,
    async fetch(request) {
      const response = await server.fetch(request);
      if (request.method === "DELETE") {
        const open = new Set(server.sessionIds());
        song.keepOnly(open);
        research.keepOnly(open);
        helpers.design.keepOnly(open);
        for (const id of stocked) if (!open.has(id)) stocked.delete(id);
        for (const id of live.keys()) if (!open.has(id)) live.delete(id);
        for (const id of early.keys()) if (!open.has(id)) early.delete(id);
      }
      return response;
    },
  };
}
