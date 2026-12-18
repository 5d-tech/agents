// Optional broker specialists. Neither a routing decision nor a picture can authorize a render.
import {
  decide,
  IMAGE_ROUTES,
  imageAccessFrom,
  isRecord,
  modelAccessFrom,
  type RuntimeModels,
  readNumber,
  readPicInfo,
  requestImages,
  runtimeAccessFrom,
  systemOneAccessFrom,
  withModelAlias,
} from "@5d-tech/agent-core";
import type { TurnContext } from "@portal-protocol/core/v1";
import manifest from "../agent.json";
import type { Progress } from "./blender.ts";
import { image } from "./project.ts";

/** Resolve the host's current aliases each turn. Recommendations are direct-mode defaults only. */
export async function modelFor(env: NodeJS.ProcessEnv, signal: AbortSignal) {
  const recommended = manifest.runtime.model.default.recommended[0] ?? "";
  const access = modelAccessFrom(env, "default", { default: recommended });
  if (!access) throw new Error("Configure model access before editing.");
  const rt = runtimeAccessFrom(env);
  const models: RuntimeModels = rt
    ? (await readPicInfo(rt, signal)).models
    : {};
  return {
    access:
      rt || access.model === "default"
        ? withModelAlias(access, "default")
        : access,
    vision: rt
      ? (models.default?.capabilities.includes("vision") ?? false)
      : env.BLENDER_VISION !== "0",
    router: models.router?.available && models.router.type === "systemone",
    art:
      models.art?.available &&
      models.art.type === "image" &&
      !!models.art.requestSchemas[IMAGE_ROUTES.generations],
  };
}

/** Route unambiguous requests for files without a completion; give other steps a nonbinding hint. */
export async function classify(
  env: NodeJS.ProcessEnv,
  text: string,
  hasProject: boolean,
  signal: AbortSignal,
  usage: { inputTokens: number; outputTokens: number },
) {
  try {
    const { answers, raw } = await decide(
      systemOneAccessFrom(env),
      {
        alias: "router",
        state: { request: text.slice(0, 4000), hasProject },
        questions: {
          stage: {
            type: "choice",
            instructions:
              "Identify the Blender task. If multiple tasks are requested select other.",
            criteria: {
              files:
                "Only resending the existing active .blend or Python file, no changes, no movie, no other version",
              motion: "Animate an existing model or change ONLY its motion",
              edit: "Modify existing geometry, materials, camera or lighting",
              animate: "New animated scene, model first then add motion",
              model: "New static model or scene",
              other: "Question, ambiguous request or another task",
            },
          },
        },
      },
      { signal, timeoutMs: 2000 },
    );
    if (isRecord(raw.usage)) {
      usage.inputTokens += readNumber(raw.usage.input_tokens) ?? 0;
      usage.outputTokens += readNumber(raw.usage.output_tokens) ?? 0;
    }
    const answer = answers.stage;
    if (
      answer?.type !== "choice" ||
      (answer.probabilities[answer.choice] ?? 0) < 0.85
    )
      return;
    if (["files", "motion", "edit", "animate", "model"].includes(answer.choice))
      return answer.choice;
  } catch {
    signal.throwIfAborted();
  }
}

/** Generate one explicit, idempotent concept, saved alongside the conversation before modeling. */
export async function concept(
  ctx: TurnContext,
  env: NodeJS.ProcessEnv,
  prompt: string,
  signal: AbortSignal,
  progress: Progress,
) {
  progress("Generating concept art");
  const result = await requestImages(
    imageAccessFrom(env),
    {
      route: IMAGE_ROUTES.generations,
      body: {
        model: "art",
        prompt: `Single clear design reference for a 3D artist. Show the entire subject unobstructed, neutral background, no lettering. ${prompt}`,
      },
      idempotencyKey: `blender-${new Bun.CryptoHasher("sha256").update(JSON.stringify([ctx.sessionId, ctx.turnId, prompt])).digest("hex")}`,
    },
    { signal, timeoutMs: 240000 },
  );
  const picture = result.images[0];
  if (
    !picture ||
    !["image/png", "image/jpeg", "image/webp"].includes(picture.mediaType) ||
    picture.bytes.length > 4 * 1024 * 1024
  )
    throw new Error("The concept was not a supported image under 4 MiB.");
  const path = `concepts/${crypto.randomUUID()}.${picture.mediaType.slice(6)}`;
  await ctx.publishFile(path, picture.bytes, picture.mediaType);
  return image(picture.bytes, picture.mediaType);
}
