// The main lane: one Pi session per conversation, on the `default` model.
// It does the real work (the order, the recipe, the cookbook page) with a
// deliberately small tool set: the scene's update tools and the runtime's
// own tools (web_search, memory). Pi's coding tools are switched off.

import { Type } from "@earendil-works/pi-ai";
import {
  type AgentSession,
  createAgentSession,
  DefaultResourceLoader,
  defineTool,
  type ExtensionAPI,
  SettingsManager,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { isRecord, readString } from "@5d-tech/agent-core";
import {
  brokerStreamRetry,
  type PiRuntime,
  runtimeMcpExtensions,
} from "@5d-tech/agent-core/pi";
import type { PiSessionRequest, SceneSlot } from "@portal-protocol/core/pi";
import {
  type JsonValue,
  parseJsonText,
  sceneFileUrlPath,
} from "@portal-protocol/core/v1";
import type { DishPhotos } from "./dishPhoto.ts";

/** The generic scene tools she keeps. The harness installs the kitchen
 * itself, so show_scene (which would replace it) and show_html are left
 * out, and update_scene is replaced by the stricter one below. */
const KEPT_SCENE_TOOLS = new Set(["scene_view"]);

/** The events the kitchen understands; anything else would be ignored. */
const SCENE_EVENTS = ["order", "dish"] as const;
/** Under the protocol's 64 KiB per event, with room for the envelope. */
const MAX_EVENT_BYTES = 60_000;

/**
 * update_scene for the kitchen: `name` is one of the kitchen's events, and
 * `data` may arrive as an object or (as some models send it) a JSON string.
 * Either way the scene receives an object. A `dish` gets a real photo of
 * the dish (dishPhoto.ts) before it goes out: the photo is published as a
 * session file under `photos/` first, and the event carries only the URL
 * the scene reads it at (`files/photos/<id>.jpg`), with `photoMatch`
 * (`exact`, or `close` for the closest photo of something similar). An
 * `image`, `photoCredit` or `photoMatch` from the model is dropped; only the
 * harness sets them.
 */
function kitchenUpdateTool(
  slot: SceneSlot,
  photos?: DishPhotos,
): ToolDefinition {
  return defineTool({
    name: "update_scene",
    label: "Update the kitchen",
    description:
      "Send the kitchen an update: `order` (what the person asked for) or `dish` (a finished recipe for the cookbook). `data` is a JSON object as described in the Kitchen Scene section.",
    parameters: Type.Object({
      name: Type.Union(SCENE_EVENTS.map((n) => Type.Literal(n))),
      data: Type.Unknown({ description: "A JSON object." }),
    }),
    async execute(_id, params, signal) {
      let data: JsonValue | undefined = parseJsonText(
        JSON.stringify(params.data ?? null),
      );
      const asText = readString(data);
      if (asText !== undefined) data = parseJsonText(asText);
      if (!isRecord(data))
        throw new Error(
          "`data` must be a JSON object, as described in the Kitchen Scene section",
        );
      if (params.name === "dish") {
        const {
          image: _image,
          photoCredit: _credit,
          photoMatch: _match,
          ...dish
        } = data;
        data = dish;
        const query = readString(data.photoQuery) ?? "";
        const name = readString(data.name) ?? "";
        const photo = await photos?.find(query, name, signal);
        if (photo) {
          try {
            // Published before the event that names it, so the scene can load it.
            await slot
              .activeTurn()
              .publishFile(photo.path, photo.jpeg, "image/jpeg");
            data = {
              ...data,
              image: sceneFileUrlPath(photo.path),
              photoCredit: photo.credit,
              photoMatch: photo.match,
            };
          } catch (error) {
            // No photo then: the scene shows one of its own.
            console.error(
              `fridge-forge: the dish photo was not published: ${error instanceof Error ? error.message : String(error)}`,
            );
          }
        }
      }
      const bytes = Buffer.byteLength(JSON.stringify(data), "utf8");
      if (bytes > MAX_EVENT_BYTES)
        throw new Error(
          `the update is ${bytes} bytes; keep it under ${MAX_EVENT_BYTES}`,
        );
      slot.activeTurn().custom(slot.activeScene(), params.name, data);
      return {
        content: [
          { type: "text", text: `The kitchen has the ${params.name}.` },
        ],
        details: undefined,
      };
    },
  });
}

/** Recipes for a home cook don't need a long think; this keeps turns quick. */
const REASONING_EFFORT = "low";

function reasoningEffort(): (pi: ExtensionAPI) => void {
  return (pi) => {
    pi.on("before_provider_request", (event) =>
      event.payload instanceof Object && !Array.isArray(event.payload)
        ? { ...event.payload, reasoning_effort: REASONING_EFFORT }
        : undefined,
    );
  };
}

export type SessionOptions = {
  runtime: PiRuntime;
  /** The main lane's instructions (SOUL + SYSTEM + scene skill). */
  systemPrompt: string;
  cwd: string;
  /** Pi's private config folder, so the host's ~/.pi stays out. */
  agentDir: string;
  /** Finds real photos for finished dishes. */
  photos?: DishPhotos;
};

export async function createSession(
  options: SessionOptions,
  request: PiSessionRequest,
): Promise<AgentSession> {
  const { runtime, cwd, agentDir } = options;
  const resourceLoader = new DefaultResourceLoader({
    cwd,
    agentDir,
    appendSystemPrompt: [options.systemPrompt],
    // Only what Fridge-Forge ships: no discovery in the home folder or cwd.
    noSkills: true,
    noExtensions: true,
    noContextFiles: true,
    noPromptTemplates: true,
    noThemes: true,
    extensionFactories: [
      ...runtimeMcpExtensions(runtime),
      { name: "broker-stream-retry", factory: brokerStreamRetry() },
      { name: "reasoning-effort", factory: reasoningEffort() },
    ],
  });
  await resourceLoader.reload();

  const { session } = await createAgentSession({
    cwd,
    agentDir,
    model: runtime.model,
    thinkingLevel: "off",
    modelRuntime: runtime.modelRuntime,
    resourceLoader,
    sessionManager: request.sessionManager,
    noTools: "builtin",
    customTools: [
      ...request.tools.filter((tool) => KEPT_SCENE_TOOLS.has(tool.name)),
      kitchenUpdateTool(request.slot, options.photos),
    ],
    // Pi's defaults (compaction included), without reading or writing files.
    settingsManager: SettingsManager.inMemory(),
  });
  await session.bindExtensions({});
  return session;
}
