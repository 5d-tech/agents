// Owns one person's persistent desktop, versioned app artifacts, data, and jobs.
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { isRecord, readNumber, readString } from "@5d-tech/agent-core";
import { type JsonValue, parseJsonText } from "@portal-protocol/core/v1";
import { type App, type Plan, readApp, readPlan } from "./builder.ts";
import { readWorkerCheckpoint, type WorkerCheckpoint } from "./worker.ts";

export type JobStatus =
  | "queued"
  | "designing"
  | "building"
  | "checking"
  | "ready"
  | "failed"
  | "cancelled";
export type Job = {
  id: string;
  request: string;
  title: string;
  appId?: string;
  baseVersion?: number;
  status: JobStatus;
  message: string;
  createdAt: number;
  updatedAt: number;
  attempts: number;
  candidate?: App;
  token?: string;
  repairErrors?: string[];
  repaired?: boolean;
  plan?: Plan;
  workspace?: WorkerCheckpoint;
};
export type AppVersion = { version: number; app: App; createdAt: number };
export type StoredApp = {
  id: string;
  versions: AppVersion[];
  activeVersion: number;
  data: JsonValue;
  revision: number;
  deleted: boolean;
  title?: string;
  accent?: string;
};
export type ConversationMessage = { role: "user" | "assistant"; text: string };
export type DesktopConversation = {
  sessionId: string;
  messages: ConversationMessage[];
};
export type DesktopSnapshot = {
  desktopId: string;
  apps: StoredApp[];
  jobs: Job[];
  conversations?: DesktopConversation[];
};

/** Resolves the active artifact, applying user-owned display settings. */
export function currentApp(stored: StoredApp): App {
  const version = stored.versions.find(
    (item) => item.version === stored.activeVersion,
  );
  if (!version) throw new Error("App version is missing.");
  return { ...version.app, title: stored.title ?? version.app.title };
}

/** Recognizes the finite set of persisted job statuses. */
function statusOf(value: JsonValue | undefined): JobStatus {
  switch (value) {
    case "queued":
    case "designing":
    case "building":
    case "checking":
    case "ready":
    case "failed":
    case "cancelled":
      return value;
    default:
      throw new Error("Invalid saved job status.");
  }
}

/** Reads a snapshot without asserting untrusted disk data into typed state. */
function readSnapshot(text: string, directory: string): DesktopSnapshot {
  const value = parseJsonText(text);
  if (
    !isRecord(value) ||
    !Array.isArray(value.apps) ||
    !Array.isArray(value.jobs)
  )
    throw new Error("Desktop snapshot is invalid.");
  const desktopId = readString(value.desktopId);
  if (!desktopId) throw new Error("Desktop identity is missing.");
  const apps: StoredApp[] = value.apps.map((entry) => {
    if (!isRecord(entry) || !Array.isArray(entry.versions))
      throw new Error("Saved app is invalid.");
    const id = readString(entry.id) ?? "";
    if (!/^[a-z][a-z0-9-]{0,63}$/u.test(id))
      throw new Error("Saved app identity is invalid.");
    const versions = entry.versions.map((raw) => {
      if (!isRecord(raw) || !isRecord(raw.app))
        throw new Error("Saved version is invalid.");
      const version = readNumber(raw.version);
      if (!version || !Number.isSafeInteger(version))
        throw new Error("Saved version number is invalid.");
      const html =
        readString(raw.app.html) ||
        readFileSync(join(directory, "apps", id, `${version}.html`), "utf8");
      const app = readApp({ ...raw.app, html });
      if (!app) throw new Error("Saved artifact is invalid.");
      return { version, app, createdAt: readNumber(raw.createdAt) ?? 0 };
    });
    const stored: StoredApp = {
      id,
      versions,
      activeVersion: readNumber(entry.activeVersion) ?? 1,
      data: entry.data ?? null,
      revision: readNumber(entry.revision) ?? 0,
      deleted: entry.deleted === true,
    };
    const title = readString(entry.title),
      accent = readString(entry.accent);
    if (title) stored.title = title;
    if (accent) stored.accent = accent;
    currentApp(stored);
    return stored;
  });
  const jobs: Job[] = value.jobs.map((raw) => {
    if (!isRecord(raw)) throw new Error("Saved job is invalid.");
    const id = readString(raw.id),
      request = readString(raw.request);
    if (!id || !request) throw new Error("Saved job identity is missing.");
    const job: Job = {
      id,
      request,
      title: readString(raw.title) ?? "New app",
      status: statusOf(raw.status),
      message: readString(raw.message) ?? "",
      createdAt: readNumber(raw.createdAt) ?? 0,
      updatedAt: readNumber(raw.updatedAt) ?? 0,
      attempts: readNumber(raw.attempts) ?? 0,
    };
    const appId = readString(raw.appId),
      baseVersion = readNumber(raw.baseVersion),
      token = readString(raw.token);
    if (appId) job.appId = appId;
    if (baseVersion !== undefined) job.baseVersion = baseVersion;
    if (token) job.token = token;
    job.repaired = raw.repaired === true;
    if (isRecord(raw.plan)) job.plan = readPlan(JSON.stringify(raw.plan));
    if (raw.workspace !== undefined)
      job.workspace = readWorkerCheckpoint(raw.workspace);
    if (Array.isArray(raw.repairErrors))
      job.repairErrors = raw.repairErrors.flatMap((item) => {
        const text = readString(item);
        return text ? [text] : [];
      });
    if (isRecord(raw.candidate)) job.candidate = readApp(raw.candidate);
    return job;
  });
  const snapshot: DesktopSnapshot = { desktopId, apps, jobs };
  if (Array.isArray(value.conversations))
    snapshot.conversations = value.conversations.slice(-40).flatMap((raw) => {
      if (!isRecord(raw)) return [];
      const sessionId = readString(raw.sessionId);
      if (!sessionId || !Array.isArray(raw.messages)) return [];
      const messages: ConversationMessage[] = raw.messages
        .slice(-12)
        .flatMap((message) => {
          if (
            !isRecord(message) ||
            (message.role !== "user" && message.role !== "assistant")
          )
            return [];
          const text = readString(message.text);
          return text
            ? [{ role: message.role, text: text.slice(0, 6000) }]
            : [];
        });
      return [{ sessionId, messages }];
    });
  return snapshot;
}

/** A per-owner store. Synchronous atomic commits serialize concurrent job completions. */
export class DesktopStore {
  private state: DesktopSnapshot;
  constructor(
    private readonly directory?: string,
    private readonly onCommit?: () => void,
  ) {
    const path = directory ? join(directory, "desktop.json") : undefined;
    this.state =
      path && existsSync(path)
        ? readSnapshot(readFileSync(path, "utf8"), directory ?? "")
        : { desktopId: crypto.randomUUID(), apps: [], jobs: [] };
    // An interrupted model call can be retried; a completed candidate only needs checking.
    for (const job of this.state.jobs) {
      if (["designing", "building"].includes(job.status)) {
        job.status = job.attempts < 3 ? "queued" : "failed";
        job.message =
          job.status === "queued"
            ? "Resuming your app…"
            : "This build was interrupted. Try again.";
      }
    }
    this.persist();
  }

  /** Returns an isolated view so callers cannot mutate state outside a commit. */
  snapshot(): DesktopSnapshot {
    return structuredClone(this.state);
  }

  /** Applies one transaction and publishes it only after its disk commit succeeds. */
  change(update: (draft: DesktopSnapshot) => void): void {
    const previous = this.state;
    this.state = structuredClone(previous);
    try {
      update(this.state);
      this.persist();
    } catch (error) {
      this.state = previous;
      throw error;
    }
  }

  /** Stores immutable app code separately, then atomically replaces the metadata index. */
  private persist(): void {
    if (!this.directory) return;
    mkdirSync(this.directory, { recursive: true });
    const index = structuredClone(this.state);
    for (const stored of index.apps) {
      const folder = join(this.directory, "apps", stored.id);
      mkdirSync(folder, { recursive: true });
      for (const version of stored.versions) {
        const path = join(folder, `${version.version}.html`);
        if (!existsSync(path))
          writeFileSync(path, version.app.html, { mode: 0o600 });
        version.app.html = "";
      }
    }
    const temp = join(this.directory, "desktop.json.tmp");
    writeFileSync(temp, JSON.stringify(index), { mode: 0o600 });
    renameSync(temp, join(this.directory, "desktop.json"));
    this.onCommit?.();
  }
}
