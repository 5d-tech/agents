// Converts shell presentation requests to SDK calls without exposing Portal event schemas.
import { randomUUID } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { basename } from "node:path";
import { isRecord, readString } from "@5d-tech/agent-core";
import {
  formatFileReference,
  htmlBlock,
  parseJsonText,
  type TurnOutputContext,
} from "@portal-protocol/core/v1";
import { sceneFilesFromDirectory } from "@portal-protocol/core/v1/node";
import { type RuntimeBridgeOptions, runtimeRequest } from "./runtime.ts";

/** Opens a turn-scoped loopback bridge, authenticated with an ephemeral credential. */
export function presentationBridge(
  ctx: TurnOutputContext,
  runtime?: RuntimeBridgeOptions,
) {
  const token = randomUUID();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    idleTimeout: 255,
    port: 0,
    async fetch(request) {
      if (
        request.method !== "POST" ||
        request.headers.get("authorization") !== `Bearer ${token}`
      )
        return new Response("Forbidden", { status: 403 });
      try {
        ctx.signal.throwIfAborted();
        const body = parseJsonText(await request.text());
        if (!isRecord(body)) throw new Error("Expected a path");
        if (body.action === "runtime-list" || body.action === "runtime-call") {
          if (!runtime)
            return Response.json(
              { error: "No runtime bridge" },
              { status: 503 },
            );
          return await runtimeRequest(ctx, body, {
            ...runtime,
            signal: AbortSignal.any([runtime.signal, request.signal]),
          });
        }
        const path = readString(body.path);
        if (!path) throw new Error("Expected a path");
        if (body.action === "publish") {
          const name = readString(body.name) ?? `outputs/${basename(path)}`;
          const bytes = await readFile(path);
          ctx.signal.throwIfAborted();
          await ctx.publishFile(name, bytes);
          return new Response(formatFileReference(name));
        }
        if (body.action !== "show") throw new Error("Expected publish or show");
        if ((await stat(path)).isDirectory()) {
          const files = await sceneFilesFromDirectory(path, {
            publishFile: ctx.publishFile,
          });
          ctx.signal.throwIfAborted();
          ctx.setScene({
            sceneId: ctx.newSceneId(),
            entry: "index.html",
            files,
          });
        } else {
          const html = await readFile(path, "utf8");
          ctx.signal.throwIfAborted();
          ctx.message().end([htmlBlock(html, { title: basename(path) })]);
        }
        return new Response(
          "Presentation sent to Portal; the client controls display and scene approval.",
        );
      } catch (error) {
        return new Response(
          error instanceof Error ? error.message : "Presentation failed",
          { status: 400 },
        );
      }
    },
  });
  return {
    env: {
      FREEHAND_OUTPUT_URL: `http://127.0.0.1:${server.port}`,
      FREEHAND_OUTPUT_TOKEN: token,
    },
    close: () => server.stop(true),
  };
}
