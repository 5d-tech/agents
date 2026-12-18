// Exercises background desktop jobs through HTTP while ordinary scene commands remain available.
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isRecord, readString } from "@5d-tech/agent-core";
import {
  AgentClient,
  type AgentSession,
  type JsonObject,
  OPENING_TURN_ID,
  parseJsonText,
  type SessionFileStore,
} from "@portal-protocol/core/v1";
import { DiskFileStore } from "@portal-protocol/core/v1/node";
import { createDesktopAgent } from "../src/agent.ts";
import type { Completion } from "../src/builder.ts";
import { DesktopStore } from "../src/store.ts";
import { call, ready, requests, respond, sceneId, view } from "./scene.ts";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

/** Waits for an observable effect and fails with the missing condition's name. */
async function until(
  condition: () => boolean,
  description: string,
): Promise<void> {
  const deadline = Date.now() + 4000;
  while (!condition()) {
    if (Date.now() > deadline)
      throw new Error(`Timed out waiting for ${description}`);
    await Bun.sleep(5);
  }
}

/** Waits for the accepted command's short Portal turn to end. */
async function settled(session: AgentSession, turnId: string): Promise<void> {
  await session.connect();
  await until(
    () =>
      session.log.some(
        ({ payload }) =>
          payload.type === "turnEnd" && payload.turnId === turnId,
      ),
    `turn ${turnId}`,
  );
}

/** Sends one call as the scene does, and waits for its reply. */
async function send(session: AgentSession, name: string, data: JsonObject) {
  return call(session, name, data);
}

/** Starts a real agent HTTP server with a deterministic model and browser-validation fake. */
async function launch(
  complete: Completion,
  options: {
    store?: DesktopStore;
    files?: SessionFileStore;
    browserValidation?: boolean;
    validate?: (
      html: string,
      signal: AbortSignal,
    ) => Promise<{ ok: boolean; errors: string[] }>;
  } = {},
) {
  const agent = createDesktopAgent({
    html: "<!doctype html><html><body>Desktop</body></html>",
    complete,
    validate: options.browserValidation
      ? undefined
      : (options.validate ?? (async () => ({ ok: true, errors: [] }))),
    store: options.store,
    files: options.files,
  });
  const server = Bun.serve({ port: 0, fetch: agent.fetch });
  cleanups.push(() => server.stop(true));
  const client = new AgentClient({
    baseUrl: `http://localhost:${server.port}`,
  });
  /** Creates another user session connected to the same desktop process. */
  async function open() {
    const session = await client.createSession();
    cleanups.push(() => session.dispose());
    await settled(session, OPENING_TURN_ID);
    return session;
  }
  return { session: await open(), open, client };
}

/** Creates a complete small app the fake validator accepts. */
function appHtml(id: string): string {
  return `<!doctype html><html><body><button type="button">${id}</button></body></html>`;
}

/** Reads one model input object without asserting a JSON shape. */
function objectInput(input: string): JsonObject {
  const value = parseJsonText(input);
  if (!isRecord(value)) throw new Error("Expected structured model input");
  return value;
}

/** Supplies immediate plans and individually releasable, cancellable app builders. */
function controlledModel() {
  const pending = new Map<
    string,
    { resolve: (value: string) => void; signal: AbortSignal }
  >();
  const started: string[] = [];
  const complete: Completion = async (role, _system, input, signal) => {
    const data = objectInput(input);
    if (role === "default") {
      const id =
        (readString(data.request) ?? "unknown")
          .split("Change requested: ")
          .at(-1)
          ?.trim() ?? "unknown";
      return JSON.stringify({
        id,
        title: id,
        icon: "▧",
        plan: `Build the ${id} app with a button.`,
      });
    }
    const design = isRecord(data.design) ? data.design : {};
    const id = readString(design.id) ?? "unknown";
    started.push(id);
    return new Promise<string>((resolve, reject) => {
      pending.set(id, { resolve, signal });
      signal.addEventListener(
        "abort",
        () => reject(new Error("Builder cancelled")),
        { once: true },
      );
    });
  };
  /** Lets one blocked model request finish with valid app source. */
  function release(id: string) {
    const builder = pending.get(id);
    if (!builder) throw new Error(`No builder for ${id}`);
    builder.resolve(appHtml(id));
  }
  return { complete, pending, started, release };
}

test("build acceptance ends before implementation and the completed app arrives later", async () => {
  const model = controlledModel();
  const { session } = await launch(model.complete);
  await send(session, "desktop.build", { request: "alpha" });
  await until(() => model.pending.has("alpha"), "background builder");
  expect(view(session, "app")).toHaveLength(0);
  model.release("alpha");
  await until(() => view(session, "app").length === 1, "background install");
  expect(view(session, "app")[0]?.id).toBe("alpha");
});

test("at most two builders run concurrently and the queue continues when one finishes", async () => {
  const model = controlledModel();
  const { session } = await launch(model.complete);
  for (const request of ["alpha", "beta", "gamma"])
    await send(session, "desktop.build", { request });
  await until(() => model.started.length === 2, "two active builders");
  expect(model.started).toEqual(["alpha", "beta"]);
  expect(model.pending.has("gamma")).toBe(false);
  model.release("alpha");
  await until(() => model.pending.has("gamma"), "queued builder");
  model.release("beta");
  model.release("gamma");
  await until(() => view(session, "app").length === 3, "three installed apps");
});

/** Finds the background job created for a known request. */
function jobId(session: AgentSession, request: string): string {
  const job = view(session, "job").find((value) => value.request === request);
  const id = readString(job?.id);
  if (!id) throw new Error(`No job for ${request}`);
  return id;
}

/** Waits for a job's terminal event rather than an unrelated accepted command turn. */
async function jobStatus(
  session: AgentSession,
  id: string,
  status: string,
): Promise<void> {
  await until(
    () =>
      view(session, "job").some(
        (job) => job.id === id && job.status === status,
      ),
    `job ${id} ${status}`,
  );
}

test("cancelling a background job aborts its builder without installing an app", async () => {
  const model = controlledModel();
  const { session } = await launch(model.complete);
  await send(session, "desktop.build", { request: "alpha" });
  await until(() => model.pending.has("alpha"), "builder start");
  const id = jobId(session, "alpha");
  await send(session, "desktop.cancel", { id });
  await jobStatus(session, id, "cancelled");
  expect(model.pending.get("alpha")?.signal.aborted).toBe(true);
  model.release("alpha");
  expect(view(session, "app")).toHaveLength(0);
});

test("steering cancels stale implementation and starts the revised request", async () => {
  const model = controlledModel();
  const { session } = await launch(model.complete);
  await send(session, "desktop.build", { request: "alpha" });
  await until(() => model.pending.has("alpha"), "first builder");
  await send(session, "desktop.steer", {
    id: jobId(session, "alpha"),
    request: "beta",
  });
  await until(() => model.pending.has("beta"), "revised builder");
  expect(model.pending.get("alpha")?.signal.aborted).toBe(true);
  model.release("alpha");
  model.release("beta");
  await until(() => view(session, "app").length > 0, "revised install");
  expect(view(session, "app").map((app) => app.id)).toEqual(["beta"]);
});

test("template apps save while a builder is running and appear in another session", async () => {
  const model = controlledModel();
  const { session, open } = await launch(model.complete);
  await send(session, "desktop.template", {
    template: "timer",
    title: "My Timer",
  });
  const app = view(session, "app").at(-1);
  const id = readString(app?.id);
  if (!id) throw new Error("Template did not install");
  expect(model.started).toEqual([]);
  await send(session, "desktop.build", { request: "alpha" });
  await until(() => model.pending.has("alpha"), "builder");
  await send(session, "desktop.save", { id, value: { duration: 240 } });
  expect(view(session, "data").at(-1)?.value).toEqual({
    duration: 240,
  });
  const second = await open();
  expect(view(second, "app").some((installed) => installed.id === id)).toBe(
    true,
  );
  expect(view(second, "data").find((data) => data.id === id)?.value).toEqual({
    duration: 240,
  });
  model.release("alpha");
  await jobStatus(session, jobId(session, "alpha"), "ready");
});

test("a rejected validation never installs its candidate", async () => {
  const model = controlledModel();
  const { session } = await launch(model.complete, {
    validate: async () => ({ ok: false, errors: ["App raised an exception"] }),
  });
  await send(session, "desktop.build", { request: "alpha" });
  await until(() => model.pending.has("alpha"), "builder");
  model.release("alpha");
  await until(() => model.started.length === 2, "one repair attempt");
  model.release("alpha");
  await jobStatus(session, jobId(session, "alpha"), "failed");
  expect(view(session, "app")).toHaveLength(0);
});

test("disk state restores installed apps and data into a new server and session", async () => {
  const directory = mkdtempSync(join(tmpdir(), "desktop-persistence-"));
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  const model = controlledModel();
  const first = await launch(model.complete, {
    store: new DesktopStore(directory),
  });
  await send(first.session, "desktop.template", {
    template: "list",
    title: "Packing list",
  });
  const app = view(first.session, "app").at(-1);
  const id = readString(app?.id);
  if (!id) throw new Error("Template did not install");
  await send(first.session, "desktop.save", { id, value: { items: ["Tent"] } });
  const restored = await launch(model.complete, {
    store: new DesktopStore(directory),
  });
  expect(
    view(restored.session, "app").some(
      (installed) => installed.id === id && installed.title === "Packing list",
    ),
  ).toBe(true);
  expect(
    view(restored.session, "data").find((data) => data.id === id)?.value,
  ).toEqual({ items: ["Tent"] });
  const restoredFile = readString(
    view(restored.session, "app").find((item) => item.id === id)?.htmlFile,
  );
  expect(restoredFile).toBe(readString(app?.htmlFile));
  expect(
    await (
      await restored.session.readFile(restoredFile?.slice(6) ?? "")
    ).text(),
  ).toContain("Packing list");
  expect(model.started).toEqual([]);
});

test("template configuration, duplication, trash, and restore require no model calls", async () => {
  let modelCalls = 0;
  const { session, open } = await launch(async () => {
    modelCalls += 1;
    throw new Error("Unexpected model call");
  });
  await send(session, "desktop.template", {
    template: "tracker",
    title: "Daily steps",
  });
  const id = readString(view(session, "app").at(-1)?.id);
  if (!id) throw new Error("Template did not install");
  await send(session, "desktop.configure", {
    id,
    title: "Walking log",
    accent: "#008080",
  });
  expect(view(session, "app").at(-1)?.title).toBe("Walking log");
  await send(session, "desktop.duplicate", { id });
  const duplicateId = readString(view(session, "app").at(-1)?.id);
  expect(duplicateId).toBeTruthy();
  expect(duplicateId).not.toBe(id);
  await send(session, "desktop.delete", { id });
  const afterDelete = await open();
  expect(view(afterDelete, "app").some((app) => app.id === id)).toBe(false);
  const trashed = view(afterDelete, "trash").at(-1)?.apps;
  expect(
    Array.isArray(trashed) &&
      trashed.some((app) => isRecord(app) && app.id === id),
  ).toBe(true);
  await send(session, "desktop.restore", { id });
  const restored = await open();
  expect(view(restored, "app").some((app) => app.id === id)).toBe(true);
  expect(view(restored, "app").some((app) => app.id === duplicateId)).toBe(
    true,
  );
  expect(modelCalls).toBe(0);
});

test("undo restores the preceding installed version without rebuilding", async () => {
  const model = controlledModel();
  const { session } = await launch(model.complete);
  await send(session, "desktop.build", { request: "alpha" });
  await until(() => model.pending.has("alpha"), "initial implementation");
  model.release("alpha");
  await until(() => view(session, "app").length === 1, "initial install");
  const first = view(session, "app").at(-1);
  await send(session, "desktop.build", { request: "alpha", appId: "alpha" });
  await until(() => model.started.length === 2, "revision implementation");
  model.pending.get("alpha")?.resolve(appHtml("revised"));
  await until(() => view(session, "app").length === 2, "revision install");
  expect(view(session, "app").at(-1)?.htmlFile).not.toBe(first?.htmlFile);
  await send(session, "desktop.undo", { id: "alpha" });
  expect(view(session, "app").at(-1)?.htmlFile).toBe(first?.htmlFile);
  expect(model.started).toHaveLength(2);
});

test("a restarted server resumes an unfinished persisted job when a session opens", async () => {
  const directory = mkdtempSync(join(tmpdir(), "desktop-resume-job-"));
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  const before = controlledModel();
  const first = await launch(before.complete, {
    store: new DesktopStore(directory),
  });
  await send(first.session, "desktop.build", { request: "alpha" });
  await until(() => before.pending.has("alpha"), "original pending builder");
  const id = jobId(first.session, "alpha");
  const after = controlledModel();
  const restored = await launch(after.complete, {
    store: new DesktopStore(directory),
  });
  await until(() => after.pending.has("alpha"), "restarted pending builder");
  after.release("alpha");
  await jobStatus(restored.session, id, "ready");
  expect(view(restored.session, "app").map((app) => app.id)).toEqual(["alpha"]);
});

test("stale saved data cannot overwrite a newer revision from another window", async () => {
  const { session } = await launch(async () => {
    throw new Error("Unexpected model call");
  });
  await send(session, "desktop.template", { template: "list" });
  const app = view(session, "app").at(-1);
  const id = readString(app?.id);
  if (!id) throw new Error("Template did not install");
  const initial = view(session, "data").at(-1);
  await send(session, "desktop.save", {
    id,
    version: app?.version ?? 1,
    baseRevision: initial?.revision ?? 0,
    value: { items: ["Newer item"] },
  });
  const stale = await send(session, "desktop.save", {
    id,
    version: app?.version ?? 1,
    baseRevision: initial?.revision ?? 0,
    value: { items: ["Stale item"] },
  });
  // The reply says the save lost, with the data that won.
  expect(stale.value).toMatchObject({
    value: { items: ["Newer item"] },
    conflict: true,
  });
  expect(view(session, "data").at(-1)).toMatchObject({
    value: { items: ["Newer item"] },
  });
});

test("one focused repair installs only after its browser validation succeeds", async () => {
  const model = controlledModel();
  let checks = 0;
  const { session } = await launch(model.complete, {
    validate: async () => {
      checks += 1;
      return checks === 1
        ? { ok: false, errors: ["Button throws"] }
        : { ok: true, errors: [] };
    },
  });
  await send(session, "desktop.build", { request: "alpha" });
  await until(() => model.pending.has("alpha"), "first implementation");
  model.release("alpha");
  await until(() => model.started.length === 2, "repair implementation");
  expect(view(session, "app")).toHaveLength(0);
  model.release("alpha");
  await jobStatus(session, jobId(session, "alpha"), "ready");
  expect(view(session, "app")).toHaveLength(1);
  expect(checks).toBe(2);
});

test("browser candidate reports require the current token and install only the repaired candidate", async () => {
  const model = controlledModel();
  const { session } = await launch(model.complete, { browserValidation: true });
  await ready(session);
  await send(session, "desktop.build", { request: "alpha" });
  await until(() => model.pending.has("alpha"), "implementation");
  model.release("alpha");
  await until(
    () => requests(session, "check").length === 1,
    "first browser candidate",
  );
  const id = jobId(session, "alpha");
  await jobStatus(session, id, "checking");
  const candidate = requests(session, "check")[0]?.app;
  expect(isRecord(candidate) ? candidate.html : undefined).toBeUndefined();
  const candidateFile = isRecord(candidate)
    ? readString(candidate.htmlFile)
    : undefined;
  expect(
    await (await session.readFile(candidateFile?.slice(6) ?? "")).text(),
  ).toContain("alpha");
  const firstToken = readString(requests(session, "check")[0]?.token);
  if (!firstToken) throw new Error("Candidate has no validation token");
  expect(view(session, "app")).toHaveLength(0);
  await respond(session, "wrong-token", { ok: true, errors: [] });
  expect(view(session, "app")).toHaveLength(0);
  expect(model.started).toHaveLength(1);
  await respond(session, firstToken, {
    ok: false,
    errors: ["Start button raises an exception"],
  });
  await until(() => model.started.length === 2, "focused repair");
  model.pending.get("alpha")?.resolve(appHtml("repaired-alpha"));
  await until(
    () => requests(session, "check").length === 2,
    "repaired candidate",
  );
  const secondToken = readString(requests(session, "check")[1]?.token);
  if (!secondToken) throw new Error("Repair has no validation token");
  expect(secondToken).not.toBe(firstToken);
  await respond(session, firstToken, { ok: true, errors: [] });
  expect(view(session, "app")).toHaveLength(0);
  await respond(session, secondToken, { ok: true, errors: [] });
  await jobStatus(session, id, "ready");
  expect(view(session, "app")).toHaveLength(1);
  expect(
    await (
      await session.readFile(
        readString(view(session, "app")[0]?.htmlFile)?.slice(6) ?? "",
      )
    ).text(),
  ).toContain("repaired-alpha");
  await respond(session, secondToken, { ok: true, errors: [] });
  await respond(session, secondToken, {
    ok: false,
    errors: ["Duplicate report"],
  });
  expect(view(session, "app")).toHaveLength(1);
  expect(model.started).toHaveLength(2);
  expect(view(session, "job").at(-1)?.status).toBe("ready");
});

test("session files remain readable after server restart and stay scoped to their session", async () => {
  const directory = mkdtempSync(join(tmpdir(), "desktop-file-restart-"));
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  const complete: Completion = async () => {
    throw new Error("No model needed");
  };
  const first = await launch(complete, { files: new DiskFileStore(directory) });
  const other = await first.open();
  await send(first.session, "desktop.template", { template: "list" });
  // The app's view follows the reply, once its file is published.
  const htmlFile = () =>
    readString(view(first.session, "app").at(-1)?.htmlFile);
  await until(() => htmlFile() !== undefined, "the app's html file");
  const reference = htmlFile();
  const path = reference?.slice(6) ?? "";
  const original = await (await first.session.readFile(path)).text();
  const resumedServer = await launch(complete, {
    files: new DiskFileStore(directory),
  });
  const resumed = await resumedServer.client.resumeSession(
    first.session.id,
    first.session.log,
  );
  cleanups.push(() => resumed.dispose());
  expect(await (await resumed.readFile(path)).text()).toBe(original);
  // The new server's unrelated session has no announcement granting access to these bytes.
  await expect(resumedServer.session.readFile(path)).rejects.toThrow();
  expect(view(other, "app").at(-1)?.htmlFile).toBe(reference);
  expect(await (await other.readFile(path)).text()).toBe(original);
});

test("network app plans replace the scene for approval and retain origins across install and restore", async () => {
  const store = new DesktopStore();
  const domains = ["https://api.open-meteo.com"];
  const complete: Completion = async (role) =>
    role === "default"
      ? JSON.stringify({
          id: "weather",
          title: "Weather",
          icon: "☀",
          plan: "Fetch live weather",
          connectDomains: domains,
        })
      : appHtml("weather");
  const { session, open } = await launch(complete, { store });
  const firstScene = sceneId(session);
  await send(session, "desktop.build", { request: "Build live weather" });
  await until(() => view(session, "app").length === 1, "weather install");
  expect(sceneId(session)).not.toBe(firstScene);
  const scenes = session.log.filter(
    ({ payload }) => payload.type === "setScene",
  );
  expect(scenes).toHaveLength(2);
  const replacement = scenes.at(-1)?.payload;
  expect(
    replacement?.type === "setScene" ? replacement.csp?.connectDomains : [],
  ).toEqual(domains);
  expect(view(session, "app")[0]?.connectDomains).toEqual(domains);
  expect(store.snapshot().apps[0]?.versions[0]?.app.connectDomains).toEqual(
    domains,
  );
  const restored = await open();
  const restoredScene = restored.log.find(
    ({ payload }) => payload.type === "setScene",
  )?.payload;
  expect(
    restoredScene?.type === "setScene" ? restoredScene.csp?.connectDomains : [],
  ).toEqual(domains);
  await ready(session);
  await send(session, "desktop.build", {
    request: "Improve live weather",
    appId: "weather",
  });
  await until(() => view(session, "app").length === 2, "weather revision");
  expect(
    session.log.filter(({ payload }) => payload.type === "setScene"),
  ).toHaveLength(2);
});
