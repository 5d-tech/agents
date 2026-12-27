// Real Portal session: an image Q publishes in a turn can be viewed in that same turn (a hosted chat: four just-written PNGs read as unavailable).

import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentClient, createAgentServer } from "@portal-protocol/core/v1";
import { z } from "zod";
import { SessionImages } from "../src/images";
import { SavedResults } from "../src/saved-results";
import { Workspace } from "../src/workspace";
import { FilesRootStore } from "../vendor/axe-kit/files-store.ts";
import { readWire } from "./wire-fixture.ts";

// A valid 1x1 PNG.
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

test("files.read views an image published earlier in the same turn", async () => {
  const dir = mkdtempSync(join(tmpdir(), "q-ws-images-"));
  const agent = createAgentServer({
    name: "Same-turn image",
    files: { store: new FilesRootStore(dir) },
    runTurn: async (ctx) => {
      const workspace = new Workspace(
        ctx,
        new SavedResults(ctx.history),
        new SessionImages(ctx),
      );
      const size = Buffer.from(PNG, "base64").length;
      let out: Awaited<ReturnType<Workspace["call"]>>;
      try {
        const written = readWire(
          await workspace.call("file_chunk", {
            name: "chart.png",
            mimeType: "image/png",
            id: "t1",
            size,
            offset: 0,
            data: PNG,
            final: true,
          }),
          z.looseObject({ path: z.string() }),
        );
        out = await workspace.call("file_read", { path: written.path });
      } catch (error) {
        out = { error: error instanceof Error ? error.message : String(error) };
      }
      ctx.message().text(JSON.stringify(out));
    },
  });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: agent.fetch,
  });
  const chat = await new AgentClient({
    baseUrl: `http://127.0.0.1:${server.port}`,
  }).createSession({ platform: "test" });
  try {
    const result = await chat.promptAndWait("draw");
    const out = JSON.parse(result.text);
    expect(out.error).toBeUndefined();
    expect(out.visualInput).toBe(true);
  } finally {
    await chat.close();
    server.stop(true);
    rmSync(dir, { recursive: true, force: true });
  }
});
