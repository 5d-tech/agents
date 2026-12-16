// Portal orchestration for an editable Blender project in a disposable AEX guest.
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  agrtPublish,
  FilesRootStore,
  filesRootFrom,
  isRecord,
  readString,
} from "@5d-tech/agent-core";
import {
  type AgentServer,
  type CustomTurnContext,
  contentText,
  createAgentServer,
  formatFileReference,
  type TurnContext,
  type TurnOutputContext,
} from "@portal-protocol/core/v1";
import { DiskFileStore } from "@portal-protocol/core/v1/node";
import manifest from "../agent.json";
import {
  blender,
  EditError,
  type Preview,
  type Progress,
  type Studio,
} from "./blender.ts";
import { createExports } from "./exports.ts";
import { classify, concept, modelFor } from "./models.ts";
import { type PlanContentPart, type PlanMessage, plan } from "./plan.ts";
import {
  history,
  image,
  messagesFor,
  projectFiles,
  required,
  save,
} from "./project.ts";
import { MOTION, REVIEW } from "./prompt.ts";

const html = readFileSync(join(import.meta.dir, "../scene.html"), "utf8");

type Usage = { inputTokens: number; outputTokens: number };

/** Reuse the same scene across turns, including after history hydration. */
async function studio(ctx: TurnOutputContext, viewer: Blob) {
  for (const { payload } of ctx.history)
    if (payload.type === "setScene") return payload.sceneId;
  const sceneId = ctx.newSceneId();
  const path = "scene-files/viewer.js";
  const { payload } = await ctx.publishFile(
    path,
    await viewer.bytes(),
    "text/javascript",
  );
  if (payload.type !== "fileAdded")
    throw new Error("Cannot publish the studio viewport");
  ctx.setScene({
    sceneId,
    title: manifest.displayName,
    entry: "index.html",
    files: {
      "index.html": { text: html },
      "viewer.js": { file: formatFileReference(path, payload.sha256) },
    },
    fileAccess: ["renders/"],
  });
  return sceneId;
}

/** Include the real preview pixels, not the model's expectation of its own work. */
function feedback(
  preview: Preview,
  instruction: string,
  vision: boolean,
): PlanMessage {
  const text = `Saved Blender scene: ${preview.inventory}\n${instruction}`;
  if (!vision) return { role: "user", content: text };
  const content: PlanContentPart[] = [{ type: "text", text }];
  for (const { frame, png } of preview.poses)
    content.push({ type: "text", text: `Blender frame ${frame}:` }, image(png));
  return { role: "user", content };
}

/** A short phase header routes raw Python; no shape vocabulary or scene DSL. */
function script(text: string, step: string) {
  const code = text.replace(/^```(?:python|py)?\s*|\s*```$/giu, "").trim();
  const kind = /^#\s*(MODEL\+MOTION|MODEL|MOTION|EDIT)\s*$/i
    .exec(code.split("\n", 1)[0] ?? "")?.[1]
    ?.toUpperCase();
  if (
    !kind ||
    !code.includes("\n") ||
    (step === "motion" && kind !== "MOTION") ||
    (step === "review" && kind !== "EDIT")
  )
    throw new EditError(
      `Missing or incorrect Python header for ${step}. Use the required first line and complete Python.`,
    );
  return { kind, code };
}

/** Save every successful pass. At most one code repair per step and one visual correction. */
async function author(
  ctx: TurnContext,
  scene: string,
  env: NodeJS.ProcessEnv,
  worker: Studio,
  signal: AbortSignal,
  progress: Progress,
  usage: Usage,
) {
  const { versions, active } = history(ctx);
  let current = active;
  let base: Uint8Array | undefined;
  const { access, vision, router, art } = await modelFor(env, signal);
  const request = contentText(ctx.prompt).trim();
  const wantsConcept = /^\/concept(?:\s|$)/i.test(request);
  const brief = wantsConcept ? request.slice(8).trim() : request;
  if (wantsConcept && !brief)
    throw new Error("Use /concept followed by a description.");
  const hint =
    router && brief && !wantsConcept
      ? await classify(env, brief, !!active, signal, usage)
      : undefined;
  if (
    hint === "files" &&
    active &&
    !ctx.prompt.some((block) => block.type === "resource")
  ) {
    ctx.message().end([{ type: "text", text: projectFiles(active) }]);
    progress("Project available in Files");
    return;
  }
  const messages = await messagesFor(ctx, current, vision, wantsConcept);
  if (!vision)
    ctx.message().end([
      {
        type: "text",
        text: "The selected model is text-only. I'll use Blender's object inventory and leave visual review to you.",
      },
    ]);
  if (hint && hint !== "files")
    messages.splice(1, 0, {
      role: "system",
      content:
        "Suggested stage: " +
        hint +
        ". The person's actual request takes priority.",
    });
  if (wantsConcept) {
    if (art && vision) {
      try {
        const reference = await concept(ctx, env, brief, signal, progress);
        messages.push({
          role: "user",
          content: [
            {
              type: "text",
              text:
                "Use this generated concept as a visual reference. Build the actual 3D project: " +
                brief,
            },
            reference,
          ],
        });
      } catch {
        signal.throwIfAborted();
        ctx.message().end([
          {
            type: "text",
            text: "Concept generation failed. I'll model directly from your description.",
          },
        ]);
      }
    } else
      ctx.message().end([
        {
          type: "text",
          text: "Concept art needs an image model and a vision-capable main model. I'll use your description instead.",
        },
      ]);
  }
  if (Array.isArray(messages.at(-1)?.content))
    progress("Studying the reference");
  let step: "create" | "motion" | "review" = "create";
  let corrections = 0;
  let count = versions.size;
  /** Summarize the completed request once, including after a motion or review pass. */
  const ready = () => {
    if (current && count > versions.size)
      ctx.message().end([
        {
          type: "text",
          text: `V${current.index} ready in ${manifest.displayName}. Project and renders are in Files.`,
        },
      ]);
  };
  let repairs = 0;
  for (let call = 0; call < 8; call++) {
    signal.throwIfAborted();
    const answer = await plan(access, messages, signal, progress, usage);
    if (Buffer.byteLength(answer) > 128000)
      throw new Error("The response was too large. Try a smaller edit.");
    if (step === "create" && /^PREVIEW:/i.test(answer))
      return answer.slice(8).trim();
    if ((step === "create" || step === "review") && /^REPLY:/i.test(answer)) {
      ctx.message().end([
        {
          type: "text",
          text: answer.slice(6).trim() || "What would you like to create?",
        },
      ]);
      progress("See chat");
      return;
    }
    if (step === "review" && /^APPROVE\b/i.test(answer)) {
      ready();
      progress("Preview checked · Choose a render or ask for an edit");
      return;
    }
    if (step === "review" && corrections > 0) {
      ready();
      progress("Inspect the refined preview before rendering");
      return;
    }
    messages.push({ role: "assistant", content: answer });
    try {
      const { kind, code } = script(answer, step);
      const fresh = kind.startsWith("MODEL");
      if (!fresh && !current)
        throw new EditError(
          "No project is loaded. Start with # MODEL or # MODEL+MOTION.",
        );
      if (!fresh && !base && current)
        base = await required(ctx, `project/${current.id}.blend`);
      const label = fresh
        ? "Model"
        : kind === "MOTION"
          ? "Motion"
          : step === "review"
            ? "Refinement"
            : "Edit";
      progress(`${label} · Running Blender and selecting poses`);
      const result = await worker.executePython(
        code,
        fresh ? undefined : base,
        signal,
      );
      signal.throwIfAborted();
      const version = { id: crypto.randomUUID(), label, index: ++count };
      await save(
        ctx,
        scene,
        version,
        fresh ? undefined : current,
        code,
        result,
      );
      current = version;
      base = result.blend;
      repairs = 0;
      if (kind === "MODEL+MOTION") {
        step = "motion";
        progress("Animating the saved model");
        messages.push(feedback(result, MOTION, vision));
      } else if (vision && corrections === 0) {
        if (step === "review") corrections++;
        step = "review";
        progress("Checking rendered poses against your request");
        messages.push(
          feedback(
            result,
            corrections
              ? "Final review: answer APPROVE or REPLY: followed by one remaining visual concern. No more code."
              : REVIEW,
            true,
          ),
        );
      } else {
        ready();
        progress("Preview ready · Choose a render or ask for an edit");
        return;
      }
    } catch (err) {
      signal.throwIfAborted();
      if (!(err instanceof EditError)) throw err;
      if (repairs++)
        throw new Error(
          `Blender could not apply the edit. ${err.message.split("\n").filter(Boolean).at(-1)?.slice(0, 220)}`,
        );
      progress("Repairing Python on the last good version");
      messages.push({
        role: "user",
        content: `The attempt failed. No changes applied. Correct the complete Python for this step, including its phase header. Blender diagnostic:\n${err.message.slice(-3000)}`,
      });
    }
  }
  ready();
  progress("Review limit reached · Inspect the saved version");
}

/** The same actions work from chat when a client declines or lacks scenes. */
function action(ctx: TurnContext | CustomTurnContext) {
  if ("input" in ctx)
    return {
      name: ctx.input.name,
      frames: isRecord(ctx.input.data)
        ? readString(ctx.input.data.frames)
        : undefined,
      id: isRecord(ctx.input.data) ? readString(ctx.input.data.id) : undefined,
    };
  const preview = /^\/frames\b(?:\s+v(\d+)\b)?\s*(.*)$/is.exec(
    contentText(ctx.prompt).trim(),
  );
  if (preview)
    return {
      name: "frames",
      index: preview[1] ? Number(preview[1]) : undefined,
      frames: preview[2] ?? "",
    };
  const match =
    /^\/(draft|standard|final|restore|files|stop)\s*(?:v?(\d+))?$/i.exec(
      contentText(ctx.prompt).trim(),
    );
  return match
    ? {
        name: match[1]?.toLowerCase(),
        index: match[2] ? Number(match[2]) : undefined,
      }
    : undefined;
}

/** Keep the foreground edit controller independent of session-scoped movie tasks. */
export function createAgent(
  env: NodeJS.ProcessEnv,
  worker: Studio = blender,
  viewer: Blob = Bun.file(join(import.meta.dir, "../dist/viewer.js")),
) {
  const root = filesRootFrom(env);
  const local = env.BUNDLE_URL?.startsWith("file:");
  const store = root
    ? new FilesRootStore(root, local ? {} : { publish: agrtPublish })
    : new DiskFileStore(join(tmpdir(), "blender-files"));
  const jobs = new Map<string, AbortController>();
  /** Scene buttons and chat commands share the same checked versions and turn lifecycle. */
  async function turn(ctx: TurnContext | CustomTurnContext) {
    const scene = await studio(ctx, viewer);
    const controller = new AbortController();
    jobs.set(ctx.sessionId, controller);
    const signal = AbortSignal.any([controller.signal, ctx.signal]);
    const progress = (label: string) => ctx.custom(scene, "progress", label);
    const usage = { inputTokens: 0, outputTokens: 0 };
    try {
      let request = action(ctx);
      if (!request && "prompt" in ctx) {
        progress("Reading your request");
        const frames = await author(
          ctx,
          scene,
          env,
          worker,
          signal,
          progress,
          usage,
        );
        if (frames !== undefined)
          request = { name: "frames", frames, index: undefined };
      }
      if (request?.name === "stop") {
        const stopped = await exports.stop(ctx.sessionId);
        ctx.message().end([
          {
            type: "text",
            text: stopped ? "Stopping render…" : "No cancellable render.",
          },
        ]);
      } else if (request) {
        const { versions, active } = history(ctx);
        const version =
          "input" in ctx
            ? versions.get(request.id ?? "")
            : request.index !== undefined
              ? [...versions.values()].find((v) => v.index === request.index)
              : active;
        if (!version)
          throw new Error(
            "No such version. Create a model or select a saved version first.",
          );
        const name = request.name;
        if (name === "frames") {
          const frames = await exports.enqueue(
            ctx,
            scene,
            version,
            "frames",
            request.frames,
          );
          const status = frames.length
            ? `Queued preview frames ${frames.join(", ")}`
            : "Those frames are already in the preview strip.";
          const text = `V${version.index} · ${status}`;
          if ("prompt" in ctx) ctx.message().end([{ type: "text", text }]);
          progress(text);
        } else if (
          name === "draft" ||
          name === "standard" ||
          name === "final"
        ) {
          await exports.enqueue(ctx, scene, version, name);
          if ("prompt" in ctx)
            ctx.message().end([
              {
                type: "text",
                text: `V${version.index} · ${name} queued. You can keep editing.`,
              },
            ]);
          progress("Ready for edits");
        } else if (name === "restore" || name === "files") {
          if (name === "restore")
            ctx.custom(scene, "active", { id: version.id });
          const text =
            name === "restore"
              ? `V${version.index} · Restored for future edits`
              : projectFiles(version);
          if ("prompt" in ctx) ctx.message().end([{ type: "text", text }]);
          progress(text);
        } else throw new Error("Unknown studio action.");
      }
    } catch (error) {
      ctx.signal.throwIfAborted();
      const reason = controller.signal.aborted
        ? "Stopped by request."
        : error instanceof Error
          ? error.message
          : "Blender job failed.";
      progress("Stopped · See chat");
      ctx.message().end([
        {
          type: "text",
          text: `${reason} Saved versions are unchanged and remain available.`,
        },
      ]);
    } finally {
      jobs.delete(ctx.sessionId);
    }
    return { usage };
  }
  const server: AgentServer = createAgentServer({
    name: manifest.name,
    description: manifest.about.summary,
    bearerToken: env.PORTAL_BEARER_TOKEN ?? env.AGENTRPC_BEARER_TOKEN,
    hydration: "events",
    cutSeeds: false,
    capabilities: ["scene.v1"],
    files: { store },
    runTurn: turn,
    runCustomTurn: turn,
    onSessionClosed: (session) => exports.close(session),
    onSessionLoaded(session, history) {
      const previous = [...history]
        .reverse()
        .find(
          ({ payload }) =>
            payload.type === "custom" && payload.name === "loop.tasks",
        )?.payload;
      if (
        previous?.type === "custom" &&
        Array.isArray(previous.data) &&
        previous.data.some(
          (task) => isRecord(task) && task.status === "running",
        )
      ) {
        server.custom(session, previous.sceneId, "loop.tasks", []);
        server.custom(
          session,
          previous.sceneId,
          "progress",
          "Render interrupted by restart · Render again from the saved version",
        );
      }
    },
    sceneCalls: {
      handles: (input) => input.name === "stop" || input.name === "stopRender",
      async run(ctx) {
        if (ctx.input.name === "stopRender") {
          const id = isRecord(ctx.input.data)
            ? readString(ctx.input.data.id)
            : undefined;
          if (!id || !(await exports.stop(ctx.sessionId, id)))
            ctx.custom(
              ctx.input.sceneId,
              "progress",
              "That render has already finished or is publishing.",
            );
        } else {
          const edit = jobs.get(ctx.sessionId);
          if (edit) edit.abort();
          else await exports.stop(ctx.sessionId);
        }
      },
    },
  });
  const exports = createExports(server, store, worker, html);
  return server;
}

if (import.meta.main) {
  if (!process.env.BUNDLE_URL && process.env.BLENDER_DISPOSABLE_VM !== "1")
    throw new Error(
      "Run with aex inside a disposable guest. Generated Python is executable code.",
    );
  Bun.serve({
    hostname: process.env.HOST ?? "127.0.0.1",
    port: Number(process.env.PORT ?? 8080),
    fetch: createAgent(process.env).fetch,
    idleTimeout: 255,
  });
}
