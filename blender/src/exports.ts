// Scene Loop owns export tasks. Portal still owns the multimodal authoring turns.

import { isRecord, readNumber } from "@5d-tech/agent-core";
import { BUILT_IN, envModels, LoopEngine, sceneApp } from "@5d-tech/scene-loop";
import {
  type AgentServer,
  formatFileReference,
  parseJsonText,
  type SessionFileStore,
  type TurnOutputContext,
} from "@portal-protocol/core/v1";
import { Type } from "typebox";
import manifest from "../agent.json";
import type { Quality, Studio } from "./blender.ts";
import { required, type Version } from "./project.ts";

/** Validate the entire request before queuing work. Never clamp to a different frame. */
async function missingFrames(
  ctx: TurnOutputContext,
  version: Version,
  request: string,
) {
  const data = parseJsonText(
    new TextDecoder().decode(await required(ctx, `project/${version.id}.json`)),
  );
  const end = isRecord(data) ? readNumber(data.frames) : undefined;
  if (!end || !Number.isInteger(end) || end > 192)
    throw new Error("Missing project frame count.");
  const tokens = request.trim().split(/[\s,]+/);
  const frames = [...new Set(tokens.map(Number))].sort((a, b) => a - b);
  if (
    !tokens.every((token) => /^\d+$/.test(token)) ||
    frames.length > 12 ||
    frames.some((n) => n < 1 || n > end)
  )
    throw new Error(
      `Choose up to 12 frame numbers from 1 to ${end}, e.g. /frames 1, ${end}.`,
    );
  return frames.filter(
    (n) => !ctx.fileInfo(`renders/${version.id}/pose-${n}.png`),
  );
}

/** A single CPU render slot for this VM. A cancelled waiter never occupies the slot. */
function renderSlot() {
  let tail = Promise.resolve();
  return async (signal: AbortSignal, work: () => Promise<void>) => {
    const before = tail;
    const release = Promise.withResolvers<void>();
    tail = before.then(() => release.promise);
    const stopped = Promise.withResolvers<void>();
    const cancel = () => stopped.resolve();
    signal.addEventListener("abort", cancel, { once: true });
    try {
      signal.throwIfAborted();
      await Promise.race([before, stopped.promise]);
      signal.throwIfAborted();
      await work();
    } finally {
      signal.removeEventListener("abort", cancel);
      release.resolve();
    }
  };
}

/** Keep render progress and output in the studio and session files. */
export function createExports(
  server: AgentServer,
  store: SessionFileStore,
  worker: Studio,
  html: string,
) {
  const scenes = new Map<string, string>();
  const running = new Map<
    string,
    { session: string; publishing: boolean; key: string }
  >();
  const slot = renderSlot();
  const app = sceneApp({
    title: manifest.displayName,
    html,
    state: { app: { load: () => ({}) } },
    turns: { model: "default", system: "" },
    events: (on) => ({
      exportVersion: on({
        internal: true,
        args: Type.Object({
          id: Type.String(),
          index: Type.Integer(),
          sha256: Type.String(),
          frames: Type.Array(Type.Integer({ minimum: 1, maximum: 192 }), {
            maxItems: 12,
          }),
          quality: Type.Union([
            Type.Literal("frames"),
            Type.Literal("draft"),
            Type.Literal("standard"),
            Type.Literal("final"),
          ]),
        }),
        run: ({ args }, loop) => {
          const session = loop.sessionId;
          if (!session) throw new Error("No render session");
          const { id, index, quality, sha256, frames } = args;
          const key = `${id}:${quality}`;
          const pending = [...running.values()].filter(
            (job) => job.session === session,
          );
          if (pending.some((job) => job.key === key))
            throw new Error(
              "That version is already rendering at this quality.",
            );
          if (pending.length >= 4)
            throw new Error(
              "The render queue is full. Stop a render or wait for one to finish.",
            );
          const label = `V${index} · ${quality === "frames" ? "Previews" : quality}`;
          const job = { session, publishing: false, key };
          const taskId = loop.task(label, async (task) => {
            const { signal } = task;
            try {
              task.progress("Queued");
              await slot(signal, async () => {
                task.progress("Starting Blender");
                // Resolve the pinned snapshot only when its slot opens, not from a closed TurnContext.
                const stream = await store.read(session, sha256);
                if (!stream)
                  throw new Error("Project version no longer available");
                const base = new Uint8Array(
                  await new Response(stream).arrayBuffer(),
                );
                signal.throwIfAborted();
                if (quality === "frames") {
                  let completed = 0;
                  await worker.renderFrames(
                    base,
                    frames,
                    signal,
                    async (frame, png) => {
                      signal.throwIfAborted();
                      const path = `renders/${id}/pose-${frame}.png`;
                      await task.file(path, png, "image/png");
                      task.progress(
                        `Frame ${frame} · ${++completed}/${frames.length}`,
                      );
                    },
                  );
                  signal.throwIfAborted();
                  return;
                }
                const bytes = await worker.renderAnimation(
                  base,
                  quality,
                  signal,
                  task.progress,
                );
                signal.throwIfAborted();
                job.publishing = true;
                task.progress("Publishing");
                const path = `renders/${id}/${quality}-${task.id}.mp4`;
                await task.file(path, bytes, "video/mp4");
              });
            } finally {
              running.delete(task.id);
            }
          });
          running.set(taskId, job);
          return taskId;
        },
      }),
    }),
  });
  const engine = new LoopEngine(app, envModels({}));
  // Adapt only the render loop to the existing scene. Authoring needs native Portal file blocks.
  const started = engine.start({
    sessions: () => [...scenes.keys()],
    slot(session, name, value) {
      const scene = scenes.get(session);
      if (scene && name === BUILT_IN.tasks)
        server.custom(session, scene, name, value);
    },
    async file(session, path, bytes, mime) {
      await server.publishFile(session, path, bytes, mime);
      return formatFileReference(path);
    },
    note: () => {},
    cue: () => {},
    request: async () => {
      throw new Error("No UI requests in render tasks");
    },
    startTurn: () => undefined,
    block: () => false,
    unblock: () => {},
    waitForRecheck: async () => false,
  });
  return {
    async enqueue(
      ctx: TurnOutputContext,
      scene: string,
      version: Version,
      quality: Quality | "frames",
      request = "",
    ) {
      const frames =
        quality === "frames" ? await missingFrames(ctx, version, request) : [];
      if (quality === "frames" && !frames.length) return frames;
      const info = ctx.fileInfo(`project/${version.id}.blend`);
      if (!info) throw new Error("Missing Blender project");
      await started;
      ctx.signal.throwIfAborted();
      scenes.set(ctx.sessionId, scene);
      await engine.dispatch(
        "exportVersion",
        {
          id: version.id,
          index: version.index,
          quality,
          frames,
          sha256: info.sha256,
        },
        "emit",
        ctx.sessionId,
      );
      return frames;
    },
    async stop(session: string, id?: string) {
      const target =
        id ?? [...running].find(([, job]) => job.session === session)?.[0];
      if (!target) return false;
      const job = running.get(target);
      if (!job || job.session !== session || job.publishing) return false;
      await engine.dispatch(BUILT_IN.cancel, { id: target }, "scene", session);
      return true;
    },
    close(session: string) {
      scenes.delete(session);
      engine.closeSession(session);
    },
  };
}
