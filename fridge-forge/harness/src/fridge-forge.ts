// Fridge-Forge's Portal server: @portal-protocol/core/pi with two model lanes.
//
// - opening: installs the kitchen scene and says hello, with no model call,
//   so the first thing the person sees is instant.
// - main lane (session.ts, `default` model): every message, recipes, the
//   cookbook.
// - fast lane (gossip.ts, `fast` model): gossip pushed into the scene while
//   the main lane works, and the idle `gossip` input, answered without the
//   main model.
//
// Binary content goes as session files (Portal.md, "Files"): the kitchen
// picture and the Rive runtime are published when the scene is installed,
// and the scene may read `photos/`, where the dish photos are.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isRecord, readString } from "@5d-tech/agent-core";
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
  SCENE_BUNDLE_MAX_BYTES,
  sceneInputText,
  textBlock,
} from "@portal-protocol/core/v1";
import { sceneFilesFromDirectory } from "@portal-protocol/core/v1/node";
import type { DishPhotos } from "./dishPhoto.ts";
import type { GossipLane } from "./gossip.ts";
import { createSession } from "./session.ts";

const GREETINGS = [
  "Well hello there, honey! I’m Big Mama. Tell me what’s in your fridge and how much time you’ve got, and I’ll cook up something good.",
  "Come in, come in, boo! What have you got in that fridge, and how long do we have to get dinner on the table?",
  "Hi, babe! Big Mama’s kitchen is open. What ingredients are we working with, and how many minutes have you got?",
];

/** The scene text sent inline: all of it, up to the 1 MiB that a scene
 * bundle may carry (`SCENE_BUNDLE_MAX_BYTES`). */
const SCENE_INLINE_TEXT_BYTES = SCENE_BUNDLE_MAX_BYTES;

/** The session folder of the dish photos, which the scene may read. */
const PHOTO_FOLDER = "photos/";

/** Rive's runtime, gzipped: a host gzips a scene's text but not its wasm,
 * so the scene reads it from here and unpacks it (app riveRuntime.ts). */
const RIVE_RUNTIME = "kitchen/rive.wasm.gz";
const KITCHEN_FOLDER = "kitchen/";

/** The longest message the scene's chat box can send. */
const MAX_MESSAGE_CHARS = 2000;

/**
 * What the scene's input reads as to the main model. The chat box inside
 * the kitchen (`message`) is the person's own words, exactly as if they had
 * typed in the chat; anything else is described as scene input.
 */
export function kitchenInput(input: CustomCommand): ContentBlock[] {
  const said =
    input.name === "message" && isRecord(input.data)
      ? readString(input.data.text)
      : undefined;
  const text = said?.trim().slice(0, MAX_MESSAGE_CHARS) ?? "";
  return [
    textBlock(text || sceneInputText(input.sceneId, input.name, input.data)),
  ];
}

export type FridgeForgeOptions = {
  runtime: PiRuntime;
  root: string;
  cwd: string;
  agentDir: string;
  mainPrompt: string;
  gossip: GossipLane;
  photos?: DishPhotos;
} & Pick<
  PiAgentServerOptions,
  "bearerToken" | "files" | "filesRoot" | "localFile"
>;

export function createFridgeForgeServer(
  options: FridgeForgeOptions,
): PiAgentServer {
  const sceneDir = join(options.root, "scene", "kitchen");
  const riveRuntime = readFileSync(join(options.root, "scene", "rive.wasm.gz"));
  /** Each session's scene slot, for the gossip that runs alongside a turn. */
  const slots = new Map<string, SceneSlot>();
  /** Stops the gossip of each running turn. */
  const gossiping = new Map<string, () => void>();
  return createPiAgentServer({
    name: "Fridge-Forge",
    description:
      "Big Mama turns what's in your fridge into dinner, in her animated kitchen.",
    cwd: options.cwd,
    bearerToken: options.bearerToken,
    model: options.runtime.model,
    files: options.files,
    filesRoot: options.filesRoot,
    localFile: options.localFile,
    opening: async (ctx) => {
      options.gossip.warm();
      // The greeting first, so the chat answers at once while the kitchen
      // loads. The scene replays the log when it mounts, so she still says
      // it in her bubble.
      const hello = ctx.message();
      hello.text(GREETINGS[Math.floor(Math.random() * GREETINGS.length)]);
      hello.end();
      const t0 = performance.now();
      // Each session file costs the host a publish, one at a time, before
      // the setScene that names it, and the scene a fresh download on every
      // load. So the scene's JS and CSS are inside index.html (sent inline,
      // well under the 1 MiB limit), and only two binaries are published:
      // the Rive runtime, gzipped, and the kitchen picture.
      await ctx.publishFile(RIVE_RUNTIME, riveRuntime, "application/gzip");
      const files = await sceneFilesFromDirectory(sceneDir, {
        publishFile: (path, bytes) => ctx.publishFile(path, bytes),
        inlineTextMaxBytes: SCENE_INLINE_TEXT_BYTES,
        inlineTextBudgetBytes: SCENE_INLINE_TEXT_BYTES,
      });
      const sceneId = ctx.newSceneId();
      ctx.setScene({
        sceneId,
        title: "Fridge-Forge Kitchen",
        entry: "index.html",
        files,
        fileAccess: [PHOTO_FOLDER, KITCHEN_FOLDER],
      });
      console.error(
        `fridge-forge: kitchen scene sent in ${Math.round(performance.now() - t0)} ms`,
      );
      ctx.custom(sceneId, "order", {
        status: "gathering",
        ingredients: [],
        headline: "Oven’s warming up!",
      });
    },
    customInput: kitchenInput,
    ownInput: {
      handles: (input) => input.name === "gossip",
      run: (ctx, slot) => options.gossip.idle(ctx, slot),
    },
    // The fast lane gossips while the main lane works on a turn, and stops
    // as the turn ends (afterTurn runs before the turn closes).
    beforeTurn: async (ctx) => {
      const slot = slots.get(ctx.sessionId);
      if (slot) gossiping.set(ctx.turnId, options.gossip.alongside(ctx, slot));
    },
    afterTurn: async (ctx) => {
      gossiping.get(ctx.turnId)?.();
      gossiping.delete(ctx.turnId);
    },
    createSession: (request) => {
      slots.set(request.ctx.sessionId, request.slot);
      return createSession(
        {
          runtime: options.runtime,
          systemPrompt: options.mainPrompt,
          cwd: options.cwd,
          agentDir: options.agentDir,
          photos: options.photos,
        },
        request,
      );
    },
  });
}
