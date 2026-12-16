// Desktop 97 on the scene kit (`createSceneKit` in `@5d-tech/agent-core`): one
// persistent desktop, shared by the chats one server serves, and bounded
// background workers that build apps while the desktop stays usable.
//
// - Everything the scene does is a typed call, answered at once: saves,
//   settings, templates, trash, and starting, steering or cancelling a
//   build. No call waits for a model.
// - What the scene shows is slots, set in every open chat: `app:<id>` (an
//   installed version, its source as a session file), `data:<id>`,
//   `job:<id>`, `trash`, `operation` and `desktop`. `sync` sets them all in
//   a new or reloaded chat.
// - What the agent needs the browser for is a request the scene answers:
//   `operate` (use an installed app through its controls), `automate` (the
//   worker's test desktop) and `check` (try a candidate before it installs).
//   A request waits for the scene to be mounted and approved.
// - The scene declares the API origins its apps need; when they grow, the
//   kit installs it again, and the host asks the person.

import { createHash } from "node:crypto";
import {
  createSceneKit,
  defineCall,
  isRecord,
  readNumber,
  readString,
  type SceneCall,
  type SceneKit,
} from "@5d-tech/agent-core";
import {
  type AgentEvent,
  createAgentServer,
  type JsonObject,
  type JsonValue,
  MemoryFileStore,
  OPENING_TURN_ID,
  parseJsonText,
  promptText,
  type SessionFileStore,
  textBlock,
} from "@portal-protocol/core/v1";
import { Type } from "typebox";
import { appSource } from "./app-sdk.ts";
import {
  type App,
  buildApp,
  type Completion,
  readApp,
  readConnectDomains,
  repairApp,
} from "./builder.ts";
import { routeRequest, runOperator } from "./operator.ts";
import { currentApp, DesktopStore, type Job, type StoredApp } from "./store.ts";
import { templateApp } from "./templates.ts";
import { runWorker } from "./worker.ts";

export type ValidationResult = { ok: boolean; errors: string[] };
type Options = {
  html: string;
  complete: Completion;
  store?: DesktopStore;
  files?: SessionFileStore;
  iterative?: boolean;
  routeRequests?: boolean;
  automate?: (
    action: JsonObject,
    html: string | undefined,
    signal: AbortSignal,
  ) => Promise<JsonObject>;
  validate?: (html: string, signal: AbortSignal) => Promise<ValidationResult>;
};

/** Imports app installs from a chat made before the desktop had a store. */
export function installedApps(history: readonly AgentEvent[]): App[] {
  const apps = new Map<string, App>();
  for (const { payload } of history) {
    if (payload.type !== "custom" || !isRecord(payload.data)) continue;
    if (payload.name === "desktop.remove")
      apps.delete(readString(payload.data.id) ?? "");
    if (payload.name !== "desktop.install") continue;
    const app = readApp(payload.data);
    if (app) apps.set(app.id, app);
  }
  return [...apps.values()];
}

/** Converts typed internal records to validated JSON for the protocol boundary. */
function json<T>(value: T): JsonValue {
  const parsed = parseJsonText(JSON.stringify(value));
  if (parsed === undefined) throw new Error("Could not encode desktop state.");
  return parsed;
}

/** Returns whether a job may still change the desktop. */
function pending(job: Job): boolean {
  return !["ready", "failed", "cancelled"].includes(job.status);
}

/** A job as the scene shows it: no source, plan or private test data. */
function visibleJob(job: Job): JsonValue {
  const {
    workspace,
    plan: _plan,
    candidate: _candidate,
    token: _token,
    repairErrors: _errors,
    ...visible
  } = job;
  if (!workspace) return json({ ...visible, diagnostics: null });
  return json({
    ...visible,
    diagnostics: {
      round: workspace.round,
      elapsedMs: workspace.elapsedMs,
      evidence: {
        interacted: workspace.interacted,
        inspected: workspace.inspected,
        reopened: workspace.reopened,
        assertions: workspace.assertions,
        restoredAssertion: workspace.restoredAssertion,
      },
      steps: workspace.history.map((item) => {
        const result = isRecord(item.result) ? item.result : {};
        return {
          tool: item.tool,
          action: isRecord(result.action) ? result.action.type : undefined,
          path: result.path,
          passed: result.passed,
          error: readString(result.error)?.slice(0, 500),
        };
      }),
    },
  });
}

const Id = Type.Object({ id: Type.String({ minLength: 1 }) });
const Request = Type.String({ minLength: 1, maxLength: 6000 });

/** Constructs an isolated desktop runtime; one store is one desktop, kept for the host's state scope. */
export function createDesktopAgent(options: Options) {
  const store = options.store ?? new DesktopStore();
  /** Origins the desktop scene has declared in this process; they only
   * grow, so an app that goes away does not ask the person again. */
  const granted = new Set<string>(requiredOrigins());
  /** Each chat's deliveries, in order: a file before the slot naming it. */
  const deliveries = new Map<string, Promise<void>>();
  const workers = new Map<string, AbortController>();
  let scheduled = false;
  let rechecked = false;
  const testSessions = new Map<string, string>();
  const operations = new Map<
    string,
    { id: string; status: string; message: string }
  >();
  let activeOperation: { id: string; controller: AbortController } | undefined;

  /** Collects the origins needed by installed apps and active build plans. */
  function requiredOrigins(): string[] {
    const snapshot = store.snapshot();
    return readConnectDomains([
      ...new Set([
        ...snapshot.apps
          .filter((app) => !app.deleted)
          .flatMap((app) => currentApp(app).connectDomains ?? []),
        ...snapshot.jobs
          .filter(pending)
          .flatMap(
            (job) =>
              job.plan?.connectDomains ?? job.candidate?.connectDomains ?? [],
          ),
      ]),
    ]);
  }

  /** Runs `apply` on one chat after its earlier deliveries. */
  function deliver(
    sessionId: string,
    apply: (scene: SceneKit) => void | Promise<void>,
  ): Promise<void> {
    const delivery = (deliveries.get(sessionId) ?? Promise.resolve()).then(() =>
      apply(kit.kit(sessionId)),
    );
    deliveries.set(
      sessionId,
      delivery.catch((error) =>
        console.error(
          `desktop: session ${sessionId}: ${error instanceof Error ? error.message : String(error)}`,
        ),
      ),
    );
    return delivery;
  }

  /** Runs `apply` on every open chat. */
  function everywhere(apply: (scene: SceneKit) => void | Promise<void>): void {
    for (const sessionId of kit.sessions()) void deliver(sessionId, apply);
  }

  /** Installs the scene again in every chat when the apps need new API origins. */
  function refreshNetworkScenes(): void {
    const required = requiredOrigins();
    if (required.every((origin) => granted.has(origin))) return;
    for (const origin of required) granted.add(origin);
    for (const sessionId of kit.sessions())
      void deliver(sessionId, () => kit.refresh(sessionId));
  }

  /** Publishes an app's source to one chat and returns the scene's view of it. */
  async function appView(scene: SceneKit, app: App): Promise<JsonObject> {
    const { html, ...metadata } = app;
    const hash = createHash("sha256").update(html).digest("hex");
    const htmlFile = await scene.file(
      `desktop-apps/${hash}.html`,
      new TextEncoder().encode(html),
      "text/html",
    );
    const view = json({ ...metadata, htmlFile });
    if (!isRecord(view)) throw new Error("Could not encode the app.");
    return view;
  }

  /** Shows one installed app (or its removal) and its data. */
  async function showApp(scene: SceneKit, stored: StoredApp): Promise<void> {
    if (stored.deleted) {
      scene.set(`app:${stored.id}`, null);
      return;
    }
    const view = await appView(scene, currentApp(stored));
    view.version = stored.activeVersion;
    view.accent = stored.accent ?? null;
    scene.set(`app:${stored.id}`, view);
    scene.set(`data:${stored.id}`, {
      value: stored.data,
      revision: stored.revision,
      version: stored.activeVersion,
    });
  }

  /** The recoverable apps in the Trash. */
  function trash(): JsonValue {
    return json(
      store
        .snapshot()
        .apps.filter((app) => app.deleted)
        .map((stored) => {
          const app = currentApp(stored);
          return { id: stored.id, title: app.title, icon: app.icon };
        }),
    );
  }

  /** Sets every slot from the store: a new or reloaded chat. */
  async function sync(scene: SceneKit): Promise<void> {
    const snapshot = store.snapshot();
    scene.set("desktop", { id: snapshot.desktopId });
    for (const stored of snapshot.apps) await showApp(scene, stored);
    scene.set("trash", trash());
    for (const job of snapshot.jobs)
      scene.set(`job:${job.id}`, visibleJob(job));
    const operation = [...operations.values()].at(-1);
    if (operation) scene.set("operation", operation);
    schedule();
    recheck();
  }

  /** Reports ordinary desktop actions separately from app-building jobs. */
  function operationStatus(id: string, status: string, message: string): void {
    const operation = { id, status, message };
    operations.set(id, operation);
    if (operations.size > 20)
      operations.delete(operations.keys().next().value ?? "");
    everywhere((scene) => scene.set("operation", operation));
  }

  /** Performs an action on one installed app through its controls. */
  async function operate(
    sessionId: string,
    operationId: string,
    appId: string,
    version: number,
    action: JsonObject,
    signal: AbortSignal,
  ): Promise<JsonObject> {
    signal.throwIfAborted();
    const app = store
      .snapshot()
      .apps.find((item) => item.id === appId && !item.deleted);
    if (!app || app.activeVersion !== version)
      throw new Error(
        "The app changed while I was using it. Please try the action again.",
      );
    if (!kit.sessions().includes(sessionId))
      throw new Error("Open your desktop so I can use the app.");
    const result = await kit
      .kit(sessionId)
      .request("operate", json({ operationId, appId, action }), {
        signal,
        timeoutMs: 20_000,
        timeoutMessage:
          "The desktop did not answer. Check the app before retrying; the last action may have saved.",
      });
    if (!isRecord(result) || JSON.stringify(result).length > 24_000)
      throw new Error("The desktop returned an invalid observation.");
    const current = store
      .snapshot()
      .apps.find((item) => item.id === appId && !item.deleted);
    if (!current) throw new Error("That app is no longer on your desktop.");
    return {
      ...result,
      persistedState: current.data,
      savedRevision: current.revision,
      appVersion: current.activeVersion,
    };
  }

  /** Keeps bounded conversation context per chat, including clarification questions. */
  function rememberConversation(
    sessionId: string,
    role: "user" | "assistant",
    text: string,
  ): void {
    store.change((state) => {
      const conversations = state.conversations ?? [];
      const conversation = conversations.find(
        (item) => item.sessionId === sessionId,
      ) ?? { sessionId, messages: [] };
      conversation.messages.push({ role, text: text.slice(0, 6000) });
      conversation.messages = conversation.messages.slice(-12);
      state.conversations = [
        ...conversations.filter((item) => item.sessionId !== sessionId),
        conversation,
      ].slice(-40);
    });
  }

  /** Classifies a request before choosing the only permitted execution path. */
  function requestDesktop(request: string, sessionId: string): void {
    if (!request.trim() || request.length > 6000)
      throw new Error("Describe what you want in 1–6000 characters.");
    if (activeOperation)
      throw new Error(
        "I'm finishing your previous desktop action. Please wait for its result.",
      );
    const history =
      store
        .snapshot()
        .conversations?.find((item) => item.sessionId === sessionId)
        ?.messages ?? [];
    rememberConversation(sessionId, "user", request);
    const id = crypto.randomUUID();
    const controller = new AbortController();
    /** Records the answer alongside the request, not repeated progress updates. */
    function finish(status: string, message: string): void {
      rememberConversation(sessionId, "assistant", message);
      operationStatus(id, status, message);
    }
    activeOperation = { id, controller };
    operationStatus(id, "working", "Finding the right app…");
    void (async () => {
      try {
        const catalog = store
          .snapshot()
          .apps.filter((app) => !app.deleted)
          .map(currentApp)
          .map(({ id, title, plan }) => ({ id, title, plan }));
        const route = await routeRequest(
          options.complete,
          request,
          catalog,
          AbortSignal.any([controller.signal, AbortSignal.timeout(60000)]),
          history,
        );
        controller.signal.throwIfAborted();
        if (route.kind === "clarify") {
          finish("clarify", route.message);
          return;
        }
        if (route.kind === "create" || route.kind === "revise") {
          const job = enqueue(
            route.request,
            route.kind === "revise" ? route.appId : undefined,
          );
          testSessions.set(job.id, sessionId);
          finish(
            "done",
            route.kind === "create"
              ? "Started building your app."
              : "Started updating the app.",
          );
          return;
        }
        const stored = store
          .snapshot()
          .apps.find((app) => app.id === route.appId && !app.deleted);
        if (!stored) throw new Error("That app is no longer available.");
        const app = currentApp(stored);
        const summary = await runOperator({
          complete: options.complete,
          request: route.task,
          app: { id: app.id, title: app.title },
          signal: controller.signal,
          onProgress: (message) => operationStatus(id, "working", message),
          act: (action, signal) =>
            operate(
              sessionId,
              id,
              app.id,
              stored.activeVersion,
              action,
              signal ?? controller.signal,
            ),
        });
        finish("done", summary);
      } catch (error) {
        finish(
          "failed",
          error instanceof Error
            ? error.message
            : "The desktop action failed. No new app was created.",
        );
      } finally {
        if (activeOperation?.id === id) activeOperation = undefined;
      }
    })();
  }

  /** The chat that tests a job's app: the one that asked, or the newest. */
  function testSession(jobId: string): string {
    const open = kit.sessions();
    const preferred = testSessions.get(jobId);
    const sessionId =
      preferred && open.includes(preferred) ? preferred : open.at(-1);
    if (!sessionId)
      throw new Error(
        "Open the desktop so I can test this app. Your build progress is saved.",
      );
    testSessions.set(jobId, sessionId);
    return sessionId;
  }

  /** Runs one test action in the scene's test desktop; results never enter installed app state. */
  async function automate(
    jobId: string,
    action: JsonObject,
    html: string | undefined,
    signal: AbortSignal,
  ): Promise<JsonObject> {
    if (options.automate) return options.automate(action, html, signal);
    signal.throwIfAborted();
    const scene = kit.kit(testSession(jobId));
    const data: JsonObject = {
      jobId,
      action,
      connectDomains: jobById(jobId)?.plan?.connectDomains ?? [],
    };
    if (html !== undefined) {
      const view = await appView(scene, {
        id: jobId,
        title: "Test app",
        icon: "▧",
        plan: "",
        html,
      });
      data.htmlFile = view.htmlFile ?? null;
    }
    const result = await scene.request("automate", data, {
      signal,
      timeoutMessage:
        "The test desktop stopped responding. Reopen it and resume this build.",
    });
    if (!isRecord(result) || JSON.stringify(result).length > 24_000)
      throw new Error("The test desktop returned an invalid observation.");
    return result;
  }

  /** Tries a finished app in a hidden frame before it lands on the desktop. */
  async function checkInScene(
    job: Job,
    app: App,
    signal: AbortSignal,
  ): Promise<ValidationResult> {
    const scene = kit.kit(testSession(job.id));
    const stored = store.snapshot().apps.find((item) => item.id === job.appId);
    const result = await scene.request(
      "check",
      {
        jobId: job.id,
        app: await appView(scene, app),
        state: stored?.data ?? null,
      },
      { signal, timeoutMs: 20_000 },
    );
    const errors =
      isRecord(result) && Array.isArray(result.errors)
        ? result.errors.flatMap((item) => {
            const text = readString(item);
            return text ? [text.slice(0, 500)] : [];
          })
        : ["The browser check did not answer."];
    return {
      ok: isRecord(result) && result.ok === true,
      errors: errors.slice(0, 5),
    };
  }

  /** Looks up a durable job without retaining mutable references across awaits. */
  function jobById(id: string): Job | undefined {
    return store.snapshot().jobs.find((job) => job.id === id);
  }
  /** Commits a job transition before showing it. */
  function transition(id: string, update: Partial<Job>): Job | undefined {
    store.change((state) => {
      const job = state.jobs.find((item) => item.id === id);
      if (job) Object.assign(job, update, { updatedAt: Date.now() });
    });
    const job = jobById(id);
    if (job) {
      refreshNetworkScenes();
      showJob(job);
    }
    return job;
  }
  function showJob(job: Job): void {
    everywhere((scene) => scene.set(`job:${job.id}`, visibleJob(job)));
  }
  /** Shows one app in every chat, and the Trash. */
  function announceApp(stored: StoredApp): void {
    refreshNetworkScenes();
    everywhere(async (scene) => {
      await showApp(scene, stored);
      scene.set("trash", trash());
    });
  }
  /** Installs an immutable version only if the app has not changed since design began. */
  function install(jobId: string, app: App): void {
    const job = jobById(jobId);
    if (!job || !pending(job)) return;
    store.change((state) => {
      const current = state.apps.find((item) => item.id === app.id);
      if (
        job.appId &&
        (!current ||
          current.deleted ||
          current.activeVersion !== job.baseVersion)
      )
        throw new Error(
          "This app changed while the update was building. Your current version is safe; try again.",
        );
      if (!job.appId && current)
        throw new Error(
          "An app with that name already exists. Ask to improve it or choose another name.",
        );
      if (current) {
        const version = Math.max(...current.versions.map((v) => v.version)) + 1;
        current.versions.push({ version, app, createdAt: Date.now() });
        current.activeVersion = version;
      } else {
        if (state.apps.length >= 100)
          throw new Error("This desktop has reached its 100-app limit.");
        state.apps.push({
          id: app.id,
          versions: [{ version: 1, app, createdAt: Date.now() }],
          activeVersion: 1,
          data: null,
          revision: 0,
          deleted: false,
        });
      }
      const savedJob = state.jobs.find((item) => item.id === jobId);
      if (savedJob)
        Object.assign(savedJob, {
          appId: app.id,
          title: app.title,
          status: "ready",
          message: `${app.title} is ready to open.`,
          candidate: undefined,
          token: undefined,
          updatedAt: Date.now(),
        });
    });
    const stored = store.snapshot().apps.find((item) => item.id === app.id);
    if (stored) announceApp(stored);
    const ready = jobById(jobId);
    if (ready) showJob(ready);
  }
  /** Accepts a matching check, with one bounded repair before reporting failure. */
  function checked(id: string, token: string, result: ValidationResult): void {
    const job = jobById(id);
    if (
      !job ||
      job.status !== "checking" ||
      job.token !== token ||
      !job.candidate
    )
      return;
    if (result.ok) {
      try {
        install(id, job.candidate);
      } catch (error) {
        transition(id, {
          status: "failed",
          message:
            error instanceof Error
              ? error.message
              : "Could not install this update.",
        });
      }
    } else if (!job.repaired) {
      transition(id, {
        status: "queued",
        repaired: true,
        repairErrors: result.errors.slice(0, 5),
        token: undefined,
        message: "Fixing a problem found while checking…",
      });
      schedule();
    } else
      transition(id, {
        status: "failed",
        message:
          "This app didn't pass its check. Your existing apps are safe. Try a simpler request.",
        candidate: undefined,
        token: undefined,
      });
  }
  /** Checks a candidate: with the test hook, or in a chat's browser. */
  async function check(id: string, signal: AbortSignal): Promise<void> {
    const job = jobById(id);
    if (!job?.candidate || !job.token) return;
    const result = options.validate
      ? await options.validate(job.candidate.html, signal)
      : await checkInScene(job, job.candidate, signal);
    signal.throwIfAborted();
    checked(id, job.token, result);
  }
  /** After a restart, checks the candidates that were waiting for a browser. */
  function recheck(): void {
    if (rechecked) return;
    rechecked = true;
    for (const job of store.snapshot().jobs) {
      if (job.status !== "checking" || workers.has(job.id)) continue;
      const controller = new AbortController();
      workers.set(job.id, controller);
      void check(job.id, controller.signal)
        .catch((error) =>
          transition(job.id, {
            status: "failed",
            message: error instanceof Error ? error.message : String(error),
            candidate: undefined,
            token: undefined,
          }),
        )
        .finally(() => workers.delete(job.id));
    }
  }
  /** Runs one independent model context, leaving Portal turns available for interactions. */
  async function work(id: string, controller: AbortController): Promise<void> {
    const job = jobById(id);
    if (!job || job.status !== "queued") return;
    transition(id, {
      status: job.repairErrors ? "building" : "designing",
      attempts: job.attempts + 1,
      message: job.repairErrors
        ? "Making a small repair…"
        : "Sketching your app…",
    });
    try {
      const installed = store
        .snapshot()
        .apps.filter((app) => !app.deleted)
        .map(currentApp);
      const app =
        !options.iterative && job.repairErrors && job.candidate
          ? await repairApp(
              options.complete,
              job.candidate,
              job.repairErrors,
              controller.signal,
            )
          : await buildApp(
              options.complete,
              job.request,
              installed,
              controller.signal,
              (plan) => {
                if (!controller.signal.aborted)
                  transition(id, {
                    status: "building",
                    title: plan.title,
                    plan,
                    message: `Making ${plan.title}…`,
                  });
              },
              {
                appId: job.appId,
                plan: job.plan,
                implement: options.iterative
                  ? async (plan, previous) =>
                      runWorker({
                        complete: options.complete,
                        plan,
                        previousHtml: previous
                          ? appSource(previous.html)
                          : undefined,
                        checkpoint: job.workspace,
                        signal: controller.signal,
                        onCheckpoint: (workspace) => {
                          if (!controller.signal.aborted)
                            transition(id, { workspace });
                        },
                        onProgress: (message) => {
                          if (!controller.signal.aborted)
                            transition(id, { message });
                        },
                        automate: (action, html, signal) =>
                          automate(
                            id,
                            action,
                            html,
                            signal ?? controller.signal,
                          ),
                      })
                  : undefined,
              },
            );
      controller.signal.throwIfAborted();
      if (options.iterative && !options.validate) {
        install(id, app);
        return;
      }
      transition(id, {
        status: "checking",
        candidate: app,
        token: crypto.randomUUID(),
        title: app.title,
        message: "Trying it out before it lands on your desktop…",
      });
      await check(id, controller.signal);
    } catch (error) {
      if (!controller.signal.aborted)
        transition(id, {
          status: "failed",
          message:
            error instanceof Error
              ? error.name === "TimeoutError"
                ? "This build used its five-minute budget. Your files are saved; Try again continues the work."
                : error.message
              : "This build couldn't finish. Please try again.",
          candidate: undefined,
          token: undefined,
        });
    } finally {
      workers.delete(id);
      const testSession = testSessions.get(id);
      if (
        testSession &&
        kit.sessions().includes(testSession) &&
        !options.automate
      )
        void kit
          .kit(testSession)
          .request(
            "automate",
            { jobId: id, action: { type: "dispose" } },
            { signal: AbortSignal.timeout(5_000) },
          )
          .catch(() => undefined);
      testSessions.delete(id);
      schedule();
    }
  }
  /** Runs at most two workers; accepting a call never waits for model work. */
  function schedule(): void {
    if (scheduled) return;
    scheduled = true;
    setTimeout(() => {
      scheduled = false;
      for (const job of store.snapshot().jobs) {
        if (workers.size >= 2) break;
        if (job.status !== "queued" || workers.has(job.id)) continue;
        const controller = new AbortController();
        workers.set(job.id, controller);
        void work(job.id, controller);
      }
    }, 0);
  }
  /** Creates a recoverable job with a revision guard for edits. */
  function enqueue(request: string, appId?: string, immediate = false): Job {
    if (!request.trim() || request.length > 6000)
      throw new Error("Describe your app in 1–6000 characters.");
    const snapshot = store.snapshot();
    if (!immediate && snapshot.jobs.filter(pending).length >= 12)
      throw new Error(
        "Your workshop has 12 builds queued. Cancel one or wait for an app to finish.",
      );
    const target = appId
      ? snapshot.apps.find((app) => app.id === appId && !app.deleted)
      : undefined;
    if (appId && !target)
      throw new Error("That app is no longer on your desktop.");
    const job: Job = {
      id: crypto.randomUUID(),
      request,
      title: target ? currentApp(target).title : "New app",
      status: "queued",
      message: "Your app is queued. Keep using your desktop.",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      attempts: 0,
    };
    if (target) {
      job.appId = target.id;
      job.baseVersion = target.activeVersion;
    }
    store.change((state) => {
      state.jobs = state.jobs
        .filter(
          (item) => pending(item) || item.updatedAt > Date.now() - 7 * 86400000,
        )
        .slice(-99);
      state.jobs.push(job);
    });
    showJob(job);
    if (!immediate) schedule();
    return job;
  }
  /** Cancels a job without rolling back any already-installed app. */
  function cancel(id: string): void {
    const job = jobById(id);
    if (!job || !pending(job)) return;
    workers.get(id)?.abort();
    transition(id, {
      status: "cancelled",
      message: "Build cancelled.",
      candidate: undefined,
      token: undefined,
    });
  }
  /** Finds an app the person can act on. */
  function storedApp(id: string): StoredApp {
    const stored = store.snapshot().apps.find((app) => app.id === id);
    if (!stored) throw new Error("That app could not be found.");
    return stored;
  }
  /** Changes one app in the store and shows the result everywhere. */
  function changeApp(id: string, update: (app: StoredApp) => void): void {
    storedApp(id);
    store.change((state) => {
      const app = state.apps.find((item) => item.id === id);
      if (app) update(app);
    });
    announceApp(storedApp(id));
  }
  /** Saves data using optimistic concurrency so older windows cannot overwrite newer edits. */
  const save: SceneCall = (data) => {
    if (!isRecord(data)) throw new Error("Invalid save.");
    const id = readString(data.id);
    const version = readNumber(data.version);
    const revision = readNumber(data.baseRevision);
    if (
      !id ||
      data.value === undefined ||
      Buffer.byteLength(JSON.stringify(data.value)) > 12000
    )
      throw new Error("App data must fit within 12 KB.");
    let conflict = false;
    store.change((state) => {
      const app = state.apps.find((item) => item.id === id && !item.deleted);
      if (!app) throw new Error("This app is no longer installed.");
      if (
        (version !== undefined && app.activeVersion !== version) ||
        (revision !== undefined && app.revision !== revision)
      ) {
        conflict = true;
        return;
      }
      app.data = data.value ?? null;
      app.revision += 1;
    });
    const app = storedApp(id);
    const shown = {
      value: app.data,
      revision: app.revision,
      version: app.activeVersion,
    };
    everywhere((scene) => scene.set(`data:${id}`, shown));
    return { ...shown, conflict };
  };

  const kit = createSceneKit({
    title: "Desktop 97",
    html: options.html,
    scene: () => ({
      fileAccess: ["desktop-apps/"],
      csp: { connectDomains: [...granted] },
    }),
    sync,
    calls: {
      "desktop.save": save,
      "desktop.request": defineCall({
        args: Type.Object({ request: Request }),
        run: (args, scene) => {
          requestDesktop(args.request, scene.sessionId);
          return null;
        },
      }),
      "desktop.build": defineCall({
        args: Type.Object({
          request: Request,
          appId: Type.Optional(Type.String()),
        }),
        run: (args, scene) => {
          if (options.routeRequests && !args.appId) {
            requestDesktop(args.request, scene.sessionId);
            return null;
          }
          const job = enqueue(args.request, args.appId);
          testSessions.set(job.id, scene.sessionId);
          return job.id;
        },
      }),
      "desktop.template": defineCall({
        args: Type.Object({
          template: Type.Union([
            Type.Literal("timer"),
            Type.Literal("list"),
            Type.Literal("tracker"),
          ]),
          title: Type.Optional(Type.String()),
          config: Type.Optional(Type.Object({})),
        }),
        run: (args) => {
          const app = templateApp(
            args.template,
            `${args.template}-${crypto.randomUUID().slice(0, 8)}`,
            args.title,
            templateConfig(args.config),
          );
          const job = enqueue(`Create ${args.template}`, undefined, true);
          // This pre-tested implementation is available before the worker starts.
          install(job.id, app);
          return app.id;
        },
      }),
      "desktop.cancel": defineCall({
        args: Id,
        run: (args) => {
          cancel(args.id);
          return null;
        },
      }),
      "desktop.resume": defineCall({
        args: Id,
        run: (args, scene) => {
          const job = jobById(args.id);
          if (!job || job.status !== "failed")
            throw new Error("Only a failed build can be resumed.");
          transition(args.id, {
            status: "queued",
            message: "Resuming from saved files…",
            workspace: job.workspace
              ? { ...job.workspace, elapsedMs: 0, round: 0 }
              : undefined,
          });
          testSessions.set(args.id, scene.sessionId);
          schedule();
          return null;
        },
      }),
      "desktop.steer": defineCall({
        args: Type.Object({ id: Type.String(), request: Request }),
        run: (args, scene) => {
          const job = jobById(args.id);
          if (!job || !pending(job))
            throw new Error("That build has already finished.");
          cancel(args.id);
          const next = enqueue(
            `${job.request}\nChange requested: ${args.request}`,
            job.appId,
          );
          if (job.workspace)
            transition(next.id, {
              workspace: { ...job.workspace, elapsedMs: 0, round: 0 },
            });
          testSessions.set(next.id, scene.sessionId);
          return next.id;
        },
      }),
      "desktop.operation.cancel": defineCall({
        args: Id,
        run: (args) => {
          if (activeOperation?.id === args.id)
            activeOperation.controller.abort();
          return null;
        },
      }),
      "desktop.duplicate": defineCall({
        args: Id,
        run: (args) => {
          const stored = storedApp(args.id);
          const newId = `copy-${crypto.randomUUID().slice(0, 12)}`;
          const app = {
            ...currentApp(stored),
            id: newId,
            title: `${currentApp(stored).title.slice(0, 50)} copy`,
          };
          const job = enqueue(`Duplicate ${app.title}`, undefined, true);
          install(job.id, app);
          changeApp(newId, (copy) => {
            copy.data = structuredClone(stored.data);
          });
          return newId;
        },
      }),
      "desktop.delete": defineCall({
        args: Id,
        run: (args) => {
          changeApp(args.id, (app) => {
            app.deleted = true;
          });
          for (const job of store.snapshot().jobs)
            if (job.appId === args.id) cancel(job.id);
          return null;
        },
      }),
      "desktop.restore": defineCall({
        args: Id,
        run: (args) => {
          changeApp(args.id, (app) => {
            app.deleted = false;
          });
          return null;
        },
      }),
      "desktop.undo": defineCall({
        args: Id,
        run: (args) => {
          changeApp(args.id, (app) => {
            const index = app.versions.findIndex(
              (item) => item.version === app.activeVersion,
            );
            const previous = app.versions[index - 1];
            if (!previous)
              throw new Error("This is the first version of your app.");
            app.activeVersion = previous.version;
          });
          return null;
        },
      }),
      "desktop.configure": defineCall({
        args: Type.Object({
          id: Type.String(),
          title: Type.Optional(Type.String({ minLength: 1, maxLength: 60 })),
          accent: Type.Optional(Type.String({ pattern: "^#[0-9a-fA-F]{6}$" })),
        }),
        run: (args) => {
          changeApp(args.id, (app) => {
            if (args.title !== undefined) {
              if (!args.title.trim())
                throw new Error("Choose a name between 1 and 60 characters.");
              app.title = args.title.trim();
            }
            if (args.accent !== undefined) app.accent = args.accent;
          });
          return null;
        },
      }),
    },
  });

  /** Recovers earlier chat and workshop requests when a process meets a
   * chat it has no conversation for. `turnId` is a turn to leave out. */
  function recoverConversation(
    sessionId: string,
    history: readonly AgentEvent[],
    turnId?: string,
  ): void {
    if (
      store
        .snapshot()
        .conversations?.some((item) => item.sessionId === sessionId)
    )
      return;
    const messages: { role: "user" | "assistant"; text: string }[] = [];
    let awaiting = false;
    let operationId: string | undefined;
    for (const { payload } of history) {
      if (
        payload.type === "echoCommand" &&
        "turnId" in payload.command &&
        payload.command.turnId !== turnId &&
        payload.command.turnId !== OPENING_TURN_ID
      ) {
        const command = payload.command;
        const args =
          command.type === "custom" && isRecord(command.data)
            ? command.data.args
            : undefined;
        const text =
          command.type === "prompt"
            ? command.content
                .flatMap((block) => (block.type === "text" ? [block.text] : []))
                .join("\n")
            : command.type === "custom" &&
                command.name === "desktop.request" &&
                isRecord(args)
              ? readString(args.request)
              : undefined;
        if (text) {
          messages.push({ role: "user", text: text.slice(0, 6000) });
          awaiting = true;
          operationId = undefined;
        }
      }
      const operation =
        payload.type === "custom" &&
        payload.name === "kit.slot" &&
        isRecord(payload.data) &&
        payload.data.slot === "operation" &&
        isRecord(payload.data.value)
          ? payload.data.value
          : undefined;
      if (awaiting && operation) {
        if (!operationId && operation.status === "working")
          operationId = readString(operation.id);
        if (
          operationId === operation.id &&
          ["clarify", "done", "failed"].includes(
            readString(operation.status) ?? "",
          )
        ) {
          const text = readString(operation.message);
          if (text)
            messages.push({ role: "assistant", text: text.slice(0, 6000) });
          awaiting = false;
        }
      }
    }
    for (const message of messages.slice(-12))
      rememberConversation(sessionId, message.role, message.text);
  }

  /** Brings apps from a chat made before the desktop had a store. */
  function importLegacy(history: readonly AgentEvent[]): void {
    const known = new Set(store.snapshot().apps.map((app) => app.id));
    const legacy = installedApps(history).filter((app) => !known.has(app.id));
    if (!legacy.length) return;
    store.change((state) => {
      for (const app of legacy) {
        let data: JsonValue = null;
        for (const { payload } of history)
          if (
            payload.type === "custom" &&
            payload.name === "desktop.data" &&
            isRecord(payload.data) &&
            payload.data.id === app.id
          )
            data = payload.data.value ?? null;
        state.apps.push({
          id: app.id,
          versions: [{ version: 1, app, createdAt: Date.now() }],
          activeVersion: 1,
          data,
          revision: 0,
          deleted: false,
        });
      }
    });
  }

  const server = createAgentServer({
    files: { store: options.files ?? new MemoryFileStore() },
    name: "desktop-97",
    description: "Your personal desktop, with apps made while you play.",
    capabilities: ["scene.v1"],
    hydration: "events",
    openingPrompt: "Open Desktop 97",
    sceneCalls: kit.sceneCalls,
    onSessionLoaded: (sessionId, history) => {
      importLegacy(history);
      recoverConversation(sessionId, history);
      kit.sessionLoaded(sessionId, history);
    },
    onSessionClosed: kit.sessionClosed,
    async runTurn(ctx) {
      if (ctx.turnId === OPENING_TURN_ID) {
        await kit.install(ctx);
        return undefined;
      }
      importLegacy(ctx.history);
      recoverConversation(ctx.sessionId, ctx.history, ctx.turnId);
      // A chat whose desktop was declined, removed, or made before the kit
      // gets a new one.
      await kit.beforeTurn(ctx);
      if (!kit.sessions().includes(ctx.sessionId)) await kit.install(ctx);
      const request = promptText(ctx).trim();
      if (!request) return undefined;
      let reply: string;
      try {
        if (options.routeRequests) requestDesktop(request, ctx.sessionId);
        else enqueue(request);
        reply = options.routeRequests
          ? "On it. I’ll use your existing apps where appropriate."
          : "On it. Your desktop is free to use while I make your app.";
      } catch (error) {
        reply =
          error instanceof Error
            ? error.message
            : "Could not start that build.";
      }
      ctx.message().end([textBlock(reply)]);
      return undefined;
    },
    onSceneRejected(ctx) {
      kit.sceneRejected(ctx);
      if (ctx.currentSceneId === ctx.input.sceneId)
        ctx.removeScene(ctx.input.sceneId);
    },
  });
  kit.attach(server);
  return server;
}

/** A template's settings as JSON, when given. */
function templateConfig<T>(value: T): JsonObject | undefined {
  const parsed = value === undefined ? undefined : json(value);
  return isRecord(parsed) ? parsed : undefined;
}
