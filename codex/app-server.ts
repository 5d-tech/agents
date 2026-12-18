// Drives one local Codex App Server over its newline-delimited JSON-RPC transport.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import {
  isJsonObject,
  isJsonString,
  type JsonObject,
  type JsonValue,
  parseJsonObjectText,
} from "@portal-protocol/core/v1";

type RequestId = string | number;
type Receive = (method: string, params: JsonObject, id?: RequestId) => void;

/** Reads a nested JSON object. */
export function object(value: JsonValue | undefined): JsonObject | undefined {
  return isJsonObject(value) ? value : undefined;
}

/** Reads a string from a wire field. */
export function string(value: JsonValue | undefined): string | undefined {
  return isJsonString(value) ? value : undefined;
}

/** Narrows a finite wire number for token counts, exit codes and request IDs. */
export function number(value: JsonValue | undefined): number | undefined {
  return finite(value) ? value : undefined;
}

/** Checks the JSON number representation without coercing strings. */
function finite(value: JsonValue | undefined): value is number {
  return Number.isFinite(value);
}

export class AppServer {
  private readonly child;
  private readonly closed = new AbortController();
  private readonly pending = new Map<
    number,
    { resolve: (result: JsonObject) => void; reject: (error: Error) => void }
  >();
  readonly threads = new Map<string, Receive>();
  readonly ready: Promise<JsonObject>;
  private nextId = 0;

  /** Starts the local child and completes the App Server handshake. */
  constructor(
    cwd: string,
    executable = "codex",
    env?: NodeJS.ProcessEnv,
    args: string[] = [],
  ) {
    const child = spawn(
      executable,
      ["app-server", "--listen", "stdio://", ...args],
      {
        cwd,
        env,
        stdio: ["pipe", "pipe", "inherit"],
      },
    );
    this.child = child;
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    lines.on("line", (line) => {
      try {
        this.receive(line);
      } catch (cause) {
        this.close(
          new Error("Could not handle a Codex App Server event", { cause }),
        );
      }
    });
    lines.once("close", () =>
      this.close(new Error("Codex App Server closed stdout")),
    );
    child.once("error", (error) => this.close(error));
    child.stdin.on("error", (error) => this.close(error));
    child.once("close", (code, signal) =>
      this.close(new Error(`Codex App Server exited (${code ?? signal})`)),
    );
    this.ready = this.request("initialize", {
      clientInfo: {
        name: "portal-codex",
        title: "Portal Codex example",
        version: "0.1.0",
      },
      capabilities: null,
    }).then((result) => {
      this.send({ method: "initialized" });
      return result;
    });
  }

  /** Signals every active turn if the transport is lost. */
  get signal(): AbortSignal {
    return this.closed.signal;
  }

  /** Sends a client request and awaits its matching response. */
  request(method: string, params: JsonObject): Promise<JsonObject> {
    if (this.signal.aborted) return Promise.reject(this.signal.reason);
    const id = ++this.nextId;
    const { promise, resolve, reject } = Promise.withResolvers<JsonObject>();
    const timeout = setTimeout(
      () => this.close(new Error(`Codex App Server timed out on ${method}`)),
      30_000,
    );
    this.pending.set(id, { resolve, reject });
    this.send({ id, method, params });
    return promise.finally(() => clearTimeout(timeout));
  }

  /** Answers a request initiated by Codex. */
  reply(id: RequestId, result: JsonObject): void {
    this.send({ id, result });
  }

  /** Stops the child and settles in-flight client requests and turns. */
  close(error = new Error("Codex App Server stopped")): void {
    if (this.signal.aborted) return;
    this.closed.abort(error);
    for (const request of this.pending.values()) request.reject(error);
    this.pending.clear();
    this.child.kill();
  }

  /** Writes one frame to the child. */
  private send(message: JsonObject): void {
    if (!this.signal.aborted)
      this.child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  /** Routes responses to their waiter and events to the active thread. */
  private receive(line: string): void {
    const message = parseJsonObjectText(line);
    if (!message) return;
    const id = number(message.id);
    const method = string(message.method);
    if (method) {
      const params = object(message.params) ?? {};
      const handler = this.threads.get(string(params.threadId) ?? "");
      const requestId = string(message.id) ?? id;
      if (handler) handler(method, params, requestId);
      else if (requestId !== undefined) this.unsupported(requestId, method);
      return;
    }
    if (id === undefined) return;
    const request = this.pending.get(id);
    if (!request) return;
    this.pending.delete(id);
    const error = object(message.error);
    if (error)
      request.reject(
        new Error(string(error.message) ?? "Codex request failed"),
      );
    else request.resolve(object(message.result) ?? {});
  }

  /** Rejects requests this example cannot route or answer. */
  unsupported(id: RequestId, method: string): void {
    this.send({
      id,
      error: { code: -32601, message: `Unsupported request: ${method}` },
    });
  }
}
