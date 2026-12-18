// Exercise the real Portal endpoints with local model routes and a deterministic worker.
import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isRecord, readString } from "@5d-tech/agent-core";
import {
  AgentClient,
  fileResource,
  type JsonValue,
  parseJsonText,
} from "@portal-protocol/core/v1";
import { createAgent } from "../src/agent.ts";
import { EditError, reportFrame, type Studio } from "../src/blender.ts";

const model = "# MODEL\nimport bpy";
const edit = "# EDIT\nimport bpy";
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aOEAAAAASUVORK5CYII=",
  "base64",
);

/** Supply a different model from the recommendation, with optional specialist aliases. */
async function setup(
  replies: (string | Response)[],
  opts: {
    vision?: boolean;
    specialists?: boolean;
    route?: string;
    byo?: boolean;
    block?: boolean;
    noView?: boolean;
  } = {},
) {
  const root = await mkdtemp(join(tmpdir(), "studio-test-"));
  const requests: (JsonValue | undefined)[] = [];
  const routes: string[] = [];
  const bases: string[] = [];
  const renders: string[] = [];
  const worker: Studio = {
    async executePython(code, base, signal) {
      signal.throwIfAborted();
      bases.push(base ? new TextDecoder().decode(base) : "empty");
      if (code.includes("invalid")) throw new EditError("Unknown object");
      return {
        blend: Buffer.from(`project-${bases.length}`),
        inventory: '{"objects":["Frog"],"frames":72}',
        poses: [{ frame: 1, png }],
        viewport: opts.noView
          ? undefined
          : { bytes: Buffer.from("glTF"), frames: 72, camera: "Camera" },
      };
    },
    async renderFrames(base, frames, signal, publish) {
      renders.push(
        `${new TextDecoder().decode(base)}:frames:${frames.join(",")}`,
      );
      for (const frame of frames) {
        signal.throwIfAborted();
        await publish(frame, png);
      }
    },
    async renderAnimation(base, quality, signal, progress) {
      renders.push(`${new TextDecoder().decode(base)}:${quality}`);
      progress("Rendering");
      if (opts.block)
        await new Promise<void>((_, reject) =>
          signal.addEventListener("abort", () => reject(signal.reason), {
            once: true,
          }),
        );
      return Buffer.from("movie");
    },
  };
  const broker = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (req) => {
      const path = new URL(req.url).pathname;
      routes.push(path);
      const body = parseJsonText(await req.text());
      if (path === "/mcp") {
        const models = {
          default: {
            type: "llm",
            id: "openai/gpt-6.2-sol",
            capabilities: opts.vision === false ? [] : ["vision"],
          },
          router: {
            type: "systemone",
            available: !!opts.specialists,
            id: "router-test",
          },
          art: {
            type: "image",
            available: !!opts.specialists,
            id: "picture-test",
            requestSchemas: { "images/generations": {} },
          },
        };
        return Response.json({
          jsonrpc: "2.0",
          id: isRecord(body) ? body.id : null,
          result: {
            contents: [
              {
                uri: "pic://info/v3",
                text: JSON.stringify({
                  schemaVersion: 3,
                  runtimeVersion: "2026-12-11",
                  session: { id: "run-1" },
                  capabilities: {},
                  storage: { enabled: false },
                  requestable: {},
                  grants: { connectors: [], memory: { tier: "none" } },
                  models,
                }),
              },
            ],
          },
        });
      }
      if (path.endsWith("/systemone")) {
        if (!opts.route) return new Response(null, { status: 503 });
        return Response.json({
          answers: {
            stage: {
              type: "choice",
              choice: opts.route,
              probabilities: { [opts.route]: 0.99 },
            },
          },
        });
      }
      if (path.endsWith("/images/generations")) {
        if (
          !req.headers.get("Idempotency-Key") ||
          !isRecord(body) ||
          body.model !== "art"
        )
          return new Response(null, { status: 400 });
        return Response.json({ data: [{ b64_json: png.toString("base64") }] });
      }
      requests.push(body);
      const reply = replies.shift();
      if (reply instanceof Response) return reply;
      return Response.json({
        choices: [{ message: { content: reply } }],
        usage: { prompt_tokens: 3, completion_tokens: 5 },
      });
    },
  });
  const agent = createAgent(
    {
      TOKENS_URL: `${broker.url.href}v1`,
      AGRT_AUTH_TOKEN: "fake",
      PORTAL_BEARER_TOKEN: "local-session-token",
      FILES_ROOT: root,
      BUNDLE_URL: "file:///mnt/bundle/frame-foundry.axe",
      ...(opts.byo
        ? { TOKENS_MODEL: "custom-llm" }
        : { RT_URL: broker.url.origin }),
    },
    worker,
    new Blob([
      "// Portal fixture. The WebGPU test builds and loads the real viewer.",
    ]),
  );
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: agent.fetch,
    idleTimeout: 60,
  });
  const session = await new AgentClient({
    baseUrl: server.url.origin,
    bearerToken: "local-session-token",
  }).createSession();
  return {
    session,
    origin: server.url.origin,
    requests,
    routes,
    bases,
    renders,
    attachments: () =>
      session.log.flatMap(({ payload }) =>
        payload.type === "messageEnd"
          ? payload.content.filter((block) => block.type === "resource")
          : [],
      ),
    paths: () =>
      session.log.flatMap(({ payload }) =>
        payload.type === "fileAdded" && !payload.path.startsWith("scene-files/")
          ? [payload.path]
          : [],
      ),
    async close() {
      await session.close();
      server.stop(true);
      broker.stop(true);
      await rm(root, { recursive: true, force: true });
    },
  };
}

test("the VM's Portal bearer protects session creation", async () => {
  const t = await setup([]);
  try {
    const res = await fetch(`${t.origin}/portal.v1/sessions`, {
      method: "POST",
      body: "{}",
      headers: { "content-type": "application/json" },
    });
    expect(res.status).toBe(401);
  } finally {
    await t.close();
  }
});

/** Wait for the live subscription, not just the custom-command acknowledgement. */
async function until(done: () => boolean) {
  for (let n = 0; n < 200; n++) {
    if (done()) return;
    await Bun.sleep(10);
  }
  expect(done()).toBe(true);
}

/** Collect current task state as a scene would. */
function tasks(t: Awaited<ReturnType<typeof setup>>) {
  const last = [...t.session.log]
    .reverse()
    .find(
      ({ payload }) =>
        payload.type === "custom" && payload.name === "loop.tasks",
    )?.payload;
  return last?.type === "custom" && Array.isArray(last.data)
    ? last.data.filter(isRecord)
    : [];
}

/** Fake a streaming completion, with or without the terminal frame. */
function stream(done: boolean) {
  const chunks = [model.slice(0, 4), model.slice(4)].map((content) =>
    JSON.stringify({ choices: [{ delta: { content } }] }),
  );
  if (done) chunks.push("[DONE]");
  return new Response(chunks.map((data) => `data: ${data}\n\n`).join(""), {
    headers: { "content-type": "text/event-stream" },
  });
}

test("a non-recommended Sol model works, edits and visual correction reuse immutable checkpoints", async () => {
  const t = await setup([
    "# MODEL+MOTION\nimport bpy",
    "# MOTION\nimport bpy",
    edit,
    "APPROVE",
    edit,
    "APPROVE",
  ]);
  try {
    await t.session.promptAndWait("Make a dancing frog");
    expect(t.requests[0]).toMatchObject({ model: "default" });
    expect(t.bases).toEqual(["empty", "project-1", "project-2"]);
    expect(JSON.stringify(t.requests[2])).toContain("data:image/png;base64,");
    expect(t.paths().filter((p) => p.endsWith(".blend"))).toHaveLength(3);
    expect(t.paths().filter((p) => p.endsWith(".py"))).toHaveLength(3);
    expect(t.renders).toHaveLength(0);
    expect(t.paths().filter((p) => p.endsWith("/view.glb"))).toHaveLength(3);
    expect(
      t.session.log.find((e) => e.payload.type === "setScene")?.payload,
    ).toMatchObject({
      title: "Frame Foundry",
      entry: "index.html",
      fileAccess: ["renders/"],
      files: { "viewer.js": { file: expect.stringContaining("viewer.js") } },
    });
    expect(
      t.session.log.find(
        (e) => e.payload.type === "custom" && e.payload.name === "checkpoint",
      )?.payload,
    ).toMatchObject({ data: { frames: 72, camera: "Camera" } });
    for (const cmd of ["/draft", "/standard v2", "/final 1"]) {
      const before = t.renders.length;
      await t.session.promptAndWait(cmd);
      await until(
        () =>
          t.paths().filter((path) => path.endsWith(".mp4")).length ===
          before + 1,
      );
    }
    expect(t.renders).toEqual([
      "project-3:draft",
      "project-2:standard",
      "project-1:final",
    ]);
    expect(t.requests).toHaveLength(4);
    await t.session.promptAndWait("/restore 1");
    await t.session.promptAndWait("Change its color");
    expect(t.bases.at(-1)).toBe("project-1");
    expect(t.attachments()).toEqual([]);
    expect(JSON.stringify(t.requests[4])).toContain("Loaded V1");
    expect(
      t.session.log.filter((e) => e.payload.type === "setScene"),
    ).toHaveLength(1);
  } finally {
    await t.close();
  }
});

test("escaped, pinned reference without mimeType and prior instructions survive follow-ups", async () => {
  const t = await setup([
    "REPLY: Send an image",
    model,
    "APPROVE",
    edit,
    "APPROVE",
  ]);
  try {
    await t.session.promptAndWait("three second dance");
    const { file } = await t.session.uploadFile(new Uint8Array(png), {
      name: "frog portrait.png",
      mimeType: "image/png",
    });
    await t.session.promptAndWait([
      fileResource(file.path, { sha256: file.sha256 }),
    ]);
    await t.session.promptAndWait("Bigger crown");
    for (const i of [1, 3]) {
      expect(JSON.stringify(t.requests[i])).toContain("three second dance");
      expect(JSON.stringify(t.requests[i])).toContain(
        `data:image/png;base64,${png.toString("base64")}`,
      );
    }
  } finally {
    await t.close();
  }
});

test("text-only model skips pixel review and still builds, even if the router fails", async () => {
  const t = await setup([model], { vision: false, specialists: true });
  try {
    await t.session.promptAndWait("make me a dog");
    expect(t.routes).toContain("/v1/systemone");
    expect(t.requests).toHaveLength(1);
    expect(t.bases).toEqual(["empty"]);
  } finally {
    await t.close();
  }
});

test("SystemOne retrieves files without writing code or rendering", async () => {
  const t = await setup([model, "APPROVE"], {
    specialists: true,
    route: "files",
  });
  try {
    await t.session.promptAndWait("a dog");
    const result = await t.session.promptAndWait("send the project again");
    expect(result.text).toContain("Project and Python");
    expect(t.attachments()).toEqual([]);
    expect(t.requests).toHaveLength(2);
    expect(t.renders).toHaveLength(0);
    expect(t.routes).not.toContain("/v1/images/generations");
  } finally {
    await t.close();
  }
});

test("concept art is saved quietly and remains a reference for follow-ups", async () => {
  const t = await setup([model, "APPROVE", edit, "APPROVE"], {
    specialists: true,
  });
  try {
    await t.session.promptAndWait("/concept ceramic frog");
    expect(
      t.routes.filter((p) => p.endsWith("/images/generations")),
    ).toHaveLength(1);
    expect(t.paths()[0]).toStartWith("concepts/");
    expect(JSON.stringify(t.requests[0])).toContain(
      `data:image/png;base64,${png.toString("base64")}`,
    );
    expect(t.bases).toEqual(["empty"]);
    await t.session.promptAndWait("Give it a crown");
    expect(JSON.stringify(t.requests[2])).toContain("data:image/png;base64,");
    expect(t.attachments()).toEqual([]);
  } finally {
    await t.close();
  }
});

test("checkpoints without a GLB keep poses and files without chat attachments", async () => {
  const t = await setup([model, "APPROVE"], { noView: true });
  try {
    await t.session.promptAndWait("frog");
    expect(t.paths().some((path) => path.endsWith("pose-1.png"))).toBe(true);
    expect(t.paths().some((path) => path.endsWith(".glb"))).toBe(false);
    expect((await t.session.promptAndWait("/files")).text).toContain(
      "project/",
    );
    expect(t.attachments()).toEqual([]);
  } finally {
    await t.close();
  }
});

test("BYO model ID and a missing optional art alias do not prevent modeling", async () => {
  const t = await setup([model, "APPROVE"], { byo: true });
  try {
    await t.session.promptAndWait("/concept red rocket");
    expect(t.routes).toEqual(["/v1/chat/completions", "/v1/chat/completions"]);
    expect(t.requests[0]).toMatchObject({ model: "custom-llm" });
  } finally {
    await t.close();
  }
});

test("one Python repair per pass; failure does not replace a good project", async () => {
  const bad = "# EDIT\ninvalid";
  const t = await setup([model, "APPROVE", bad, bad, bad, edit, "APPROVE"]);
  try {
    await t.session.promptAndWait("frog");
    const result = await t.session.promptAndWait("paint it");
    expect(result.text).toContain("Unknown object");
    expect(JSON.stringify(t.requests[3])).toContain("Unknown object");
    expect(t.paths().filter((p) => p.endsWith(".blend"))).toHaveLength(1);
    await t.session.promptAndWait("try again");
    expect(t.bases.slice(1)).toEqual(Array(4).fill("project-1"));
  } finally {
    await t.close();
  }
});

test("retry a 524 once, then use the complete streamed script", async () => {
  const t = await setup([
    new Response(null, { status: 524 }),
    stream(true),
    "APPROVE",
  ]);
  try {
    await t.session.promptAndWait("dog");
    expect(t.requests).toHaveLength(3);
    expect(t.bases).toEqual(["empty"]);
  } finally {
    await t.close();
  }
});

test("a truncated stream cannot become executable Python", async () => {
  const t = await setup([stream(false)]);
  try {
    expect((await t.session.promptAndWait("frog")).text).toContain(
      "disconnected",
    );
    expect(t.bases).toHaveLength(0);
  } finally {
    await t.close();
  }
});

test("a scene render releases chat; targeted Stop cancels queued and running jobs independently", async () => {
  const t = await setup([model, "APPROVE", edit, "APPROVE"], { block: true });
  try {
    await t.session.promptAndWait("frog");
    const scene =
      t.session.log.flatMap(({ payload }) =>
        payload.type === "setScene" ? [payload.sceneId] : [],
      )[0] ?? "";
    const id = t.paths()[0]?.split("/")[1]?.split(".")[0] ?? "";
    await t.session.custom(scene, "standard", { id });
    await until(
      () =>
        t.renders.length === 1 &&
        tasks(t)[0]?.progress === "Rendering" &&
        t.session.log.filter((e) => e.payload.type === "turnEnd").length === 2,
    );
    const first = readString(tasks(t)[0]?.id) ?? "";
    const reply = await t.session.promptAndWait("make the lighting dramatic");
    expect(reply.text).toContain("V2");
    expect((await t.session.promptAndWait("/draft")).text).toContain("queued");
    await until(() => tasks(t)[1]?.progress === "Queued");
    const second = readString(tasks(t)[1]?.id) ?? "";
    await t.session.custom(scene, "stopRender", { id: second });
    await until(() => tasks(t)[1]?.status === "cancelled");
    expect(tasks(t)[0]?.status).toBe("running");
    await t.session.custom(scene, "stopRender", { id: first });
    await until(() => tasks(t)[0]?.status === "cancelled");
    expect(t.renders).toEqual(["project-1:standard"]);
    expect(t.paths().filter((p) => p.endsWith(".blend"))).toHaveLength(2);
    expect(t.paths().some((p) => p.endsWith(".mp4"))).toBe(false);
  } finally {
    await t.close();
  }
});

test("add those frames remembers the suggestion, extends one version and skips existing poses", async () => {
  const t = await setup([
    model,
    "APPROVE",
    "REPLY: Try frames 10, 19, 28, 54, 63 and 72.",
    "PREVIEW: 10, 19, 28, 54, 63, 72",
  ]);
  try {
    await t.session.promptAndWait("Model a dancing frog");
    await t.session.promptAndWait("Can you show more frames?");
    const result = await t.session.promptAndWait("Add those frames.");
    expect(result.text).toContain(
      "Queued preview frames 10, 19, 28, 54, 63, 72",
    );
    expect(JSON.stringify(t.requests[3])).toContain(
      "Try frames 10, 19, 28, 54, 63 and 72.",
    );
    await until(() => tasks(t)[0]?.status === "done");
    const poses = t.paths().filter((path) => path.endsWith(".png"));
    expect(poses.map((path) => path.split("/").pop())).toEqual(
      [1, 10, 19, 28, 54, 63, 72].map((n) => `pose-${n}.png`),
    );
    expect(new Set(poses.map((path) => path.split("/")[1])).size).toBe(1);
    expect(t.bases).toEqual(["empty"]);
    expect(t.renders).toEqual(["project-1:frames:10,19,28,54,63,72"]);
    expect(t.attachments()).toEqual([]);
    expect((await t.session.promptAndWait("/frames 1 10 19")).text).toContain(
      "already",
    );
    expect(t.requests).toHaveLength(4);
  } finally {
    await t.close();
  }
});

test("explicit frames validate the saved timeline and target the selected version", async () => {
  const t = await setup([model, "APPROVE", edit, "APPROVE"]);
  try {
    await t.session.promptAndWait("frog");
    await t.session.promptAndWait("change light");
    for (const spec of [
      "0",
      "73",
      "1.5",
      "1, bad",
      "1 2 3 4 5 6 7 8 9 10 11 12 13",
    ])
      expect((await t.session.promptAndWait(`/frames ${spec}`)).text).toContain(
        "1 to 72",
      );
    await t.session.promptAndWait("/frames v1 44, 3, 1, 3");
    await until(() => tasks(t)[0]?.status === "done");
    expect(t.renders).toEqual(["project-1:frames:3,44"]);
    const scene =
      t.session.log.flatMap(({ payload }) =>
        payload.type === "setScene" ? [payload.sceneId] : [],
      )[0] ?? "";
    const id = t.paths()[0]?.split("/")[1]?.split(".")[0] ?? "";
    await t.session.custom(scene, "frames", { id, frames: "3, 16, 50" });
    await until(() => tasks(t)[1]?.status === "done");
    expect(t.renders.at(-1)).toBe("project-1:frames:16,50");
    expect(t.requests).toHaveLength(4);
  } finally {
    await t.close();
  }
});

test("ETA uses encoded frame count", () => {
  const updates: string[] = [];
  reportFrame("FRAME 4 24", "draft", 8000, (s) => updates.push(s));
  expect(updates).toEqual(["Rendering draft · 4/24 · ~0:40 left"]);
});
