// Serves a local Codex App Server to Portal clients, including the AgentRPC alias.

import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { picAccessFrom } from "@5d-tech/agent-core";
import {
  type AgentServerOptions,
  contentText,
  createAgentServer,
  type JsonObject,
  type MessageHandle,
  type ToolCallHandle,
  type TurnContext,
  TurnFailedError,
  type TurnResult,
  type Usage,
} from "@portal-protocol/core/v1";
import { AppServer, number, object, string } from "./app-server";
import { startBroker } from "./broker";

const THREAD_NOTICE = "codex.thread";
const toolTypes = new Set([
  "commandExecution",
  "fileChange",
  "mcpToolCall",
  "dynamicToolCall",
  "webSearch",
  "imageView",
  "imageGeneration",
  "collabAgentToolCall",
]);

/** Reads the value following an example command-line flag. */
function argValue(flag: string): string | undefined {
  const index = process.argv.indexOf(flag);
  return index === -1 ? undefined : process.argv[index + 1];
}

const bundled = process.argv.includes("--axe");
const { tokensUrl, bearer } = picAccessFrom(process.env);
if (bundled && !tokensUrl)
  throw new Error("The axe runtime must supply TOKENS_URL");
const cwd = resolve(
  argValue("--cd") ??
    (bundled
      ? (process.env.AEX_PROJECT_DIR ?? process.env.WORKSPACE_ROOT)
      : undefined) ??
    process.cwd(),
);
const codexDist = join(import.meta.dir, "codex", process.arch);
const executable = bundled ? join(codexDist, "bin", "codex") : "codex";
const tempHome =
  tokensUrl && !process.env.STATE_ROOT
    ? mkdtempSync(join(tmpdir(), "axe-codex-"))
    : undefined;
const codexHome = tokensUrl
  ? (tempHome ?? resolve(process.env.STATE_ROOT ?? ".", "codex"))
  : undefined;
if (codexHome) mkdirSync(codexHome, { recursive: true, mode: 0o700 });
const broker = tokensUrl
  ? startBroker(
      tokensUrl,
      bearer,
      process.env.TOKENS_MODEL?.trim() || "default",
    )
  : undefined;
// The broker owns the run credential. Codex receives only a loopback credential.
const codexEnv = broker && {
  ...broker.env,
  CODEX_HOME: codexHome,
  HOME: codexHome,
  PATH: [bundled ? join(codexDist, "codex-path") : "", process.env.PATH]
    .filter(Boolean)
    .join(delimiter),
};
const sandbox = argValue("--sandbox") ?? "read-only";
const approvalPolicy = process.argv.includes("--approvals")
  ? "on-request"
  : "never";
const settings = { cwd, sandbox, approvalPolicy };
let app: AppServer | undefined;

/** Retrieves the Codex thread ID from this session's durable events. */
function historyThread(ctx: TurnContext): string | undefined {
  for (let i = ctx.history.length - 1; i >= 0; i--) {
    const payload = ctx.history[i]?.payload;
    if (payload?.type === "notice" && payload.kind === THREAD_NOTICE) {
      if (!payload.message)
        throw new Error("Missing Codex thread ID in the Portal log");
      return payload.message;
    }
  }
  return undefined;
}

/** Formats a Portal text prompt or steering message for App Server. */
function input(text: string): JsonObject[] {
  return [{ type: "text", text, text_elements: [] }];
}

class CodexTurn {
  private readonly messages = new Map<string, MessageHandle>();
  private readonly tools = new Map<string, ToolCallHandle>();
  private readonly completed = Promise.withResolvers<TurnResult>();
  private turnId?: string;
  private usage?: Usage;
  private usageBaseline?: { inputTokens: number; outputTokens: number };
  private finished = false;
  private steering = false;

  /** Holds the Portal turn while Codex streams its output and tool activity. */
  constructor(
    private readonly app: AppServer,
    private readonly threadId: string,
    private readonly ctx: TurnContext,
  ) {}

  /** Starts the Codex turn and keeps the same thread available for future turns. */
  async run(prompt: string): Promise<TurnResult> {
    const { app, ctx, threadId } = this;
    if (app.threads.has(threadId))
      throw new Error("This Codex thread already has an active Portal turn");
    app.threads.set(threadId, (method, params, id) =>
      this.receive(method, params, id),
    );
    const disconnected = () => this.completed.reject(app.signal.reason);
    app.signal.addEventListener("abort", disconnected, { once: true });
    // A notification or a disconnect can settle the turn before turn/start replies.
    void this.completed.promise.catch(() => {});
    let interruptTimeout: ReturnType<typeof setTimeout> | undefined;
    const interrupt = () => {
      if (this.finished || !this.turnId || interruptTimeout) return;
      interruptTimeout = setTimeout(
        () =>
          app.close(new Error("Codex did not finish interrupting the turn")),
        5000,
      );
      void app
        .request("turn/interrupt", { threadId, turnId: this.turnId })
        .catch(() => {
          // A naturally completed turn can race the interrupt request.
        });
    };
    ctx.signal.addEventListener("abort", interrupt);
    const timer = setInterval(() => this.steer(), 100);
    try {
      if (ctx.signal.aborted) return {};
      const started = await app.request("turn/start", {
        threadId,
        input: input(prompt),
      });
      this.turnId = string(object(started.turn)?.id) ?? this.turnId;
      if (!this.turnId) {
        app.close(new Error("Codex did not return a turn ID"));
        throw new Error("Codex did not return a turn ID");
      }
      if (ctx.signal.aborted) interrupt();
      return await this.completed.promise;
    } finally {
      this.finished = true;
      app.threads.delete(threadId);
      ctx.signal.removeEventListener("abort", interrupt);
      app.signal.removeEventListener("abort", disconnected);
      clearInterval(timer);
      clearTimeout(interruptTimeout);
    }
  }

  /** Forwards queued Portal steering as input for the active Codex turn. */
  private steer(): void {
    if (
      !this.turnId ||
      this.steering ||
      this.finished ||
      this.ctx.signal.aborted
    )
      return;
    const text = this.ctx
      .takeSteering()
      .map(contentText)
      .filter(Boolean)
      .join("\n");
    if (!text) return;
    this.steering = true;
    void this.app
      .request("turn/steer", {
        threadId: this.threadId,
        expectedTurnId: this.turnId,
        input: input(text),
      })
      .catch((error: Error) => {
        if (!this.finished && !this.ctx.signal.aborted)
          this.ctx.notice("codex.steering", error.message, "warning");
      })
      .finally(() => {
        this.steering = false;
      });
  }

  /** Opens a lazily created message, even when a delta precedes its item event. */
  private message(id: string): MessageHandle {
    const existing = this.messages.get(id);
    if (existing) return existing;
    const message = this.ctx.message();
    this.messages.set(id, message);
    return message;
  }

  /** Converts command and file approval requests to Portal elicitation. */
  private async approve(
    method: string,
    params: JsonObject,
    id: string | number,
  ) {
    if (
      method !== "item/commandExecution/requestApproval" &&
      method !== "item/fileChange/requestApproval"
    ) {
      this.app.unsupported(id, method);
      return;
    }
    let decision = "cancel";
    if (
      approvalPolicy === "on-request" &&
      !this.finished &&
      !this.ctx.signal.aborted
    ) {
      try {
        const answer = await this.ctx.request("codex.approval", {
          method,
          ...params,
        });
        decision = answer.decision === "accept" ? "accept" : "decline";
      } catch {
        // Cancellation can end the Portal request while Codex is unwinding.
      }
    }
    if (!this.finished || this.ctx.signal.aborted)
      this.app.reply(id, { decision });
  }

  /** Routes App Server notifications for the active turn. */
  private receive(
    method: string,
    params: JsonObject,
    id?: string | number,
  ): void {
    if (id !== undefined) {
      if (
        params.turnId !== undefined &&
        this.turnId &&
        params.turnId !== this.turnId
      ) {
        this.app.unsupported(id, method);
        return;
      }
      void this.approve(method, params, id);
      return;
    }
    if (this.finished) return;
    const turn = object(params.turn);
    const turnId = string(params.turnId) ?? string(turn?.id);
    if (this.turnId && turnId && turnId !== this.turnId) return;
    if (!this.turnId && method === "turn/started") this.turnId = turnId;
    const itemId = string(params.itemId);
    switch (method) {
      case "item/agentMessage/delta":
      case "item/plan/delta": {
        const delta = string(params.delta);
        if (itemId && delta) this.message(itemId).text(delta);
        break;
      }
      case "item/started":
      case "item/completed": {
        const item = object(params.item);
        if (item) this.item(item, method === "item/completed");
        break;
      }
      case "thread/tokenUsage/updated": {
        if (this.turnId && turnId === this.turnId) this.readUsage(params);
        break;
      }
      case "warning":
        this.ctx.notice(
          "codex.diagnostic",
          string(params.message) ?? "Codex warning",
          "warning",
        );
        break;
      case "turn/completed":
        if (turn?.status === "completed") {
          // Steering can abandon a streamed draft without an item/completed event.
          for (const message of this.messages.values()) message.end([]);
        }
        this.finished = true;
        if (turn?.status === "completed" || this.ctx.signal.aborted)
          this.completed.resolve(this.usage ? { usage: this.usage } : {});
        else
          this.completed.reject(
            new TurnFailedError(
              string(object(turn?.error)?.message) ??
                "Codex turn did not complete",
              { usage: this.usage },
            ),
          );
        break;
    }
  }

  /** Measures this turn's increment against Codex's cumulative thread counters. */
  private readUsage(params: JsonObject): void {
    const usage = object(params.tokenUsage);
    const last = object(usage?.last);
    const total = object(usage?.total);
    const input = number(total?.inputTokens);
    const output = number(total?.outputTokens);
    const lastInput = number(last?.inputTokens);
    const lastOutput = number(last?.outputTokens);
    if (input === undefined || output === undefined) return;
    if (!this.usageBaseline) {
      if (lastInput === undefined || lastOutput === undefined) return;
      this.usageBaseline = {
        inputTokens: input - lastInput,
        outputTokens: output - lastOutput,
      };
    }
    this.usage = {
      inputTokens: Math.max(0, input - this.usageBaseline.inputTokens),
      outputTokens: Math.max(0, output - this.usageBaseline.outputTokens),
    };
  }

  /** Publishes canonical assistant text and maps tool item lifecycle events. */
  private item(item: JsonObject, completed: boolean): void {
    const id = string(item.id);
    const type = string(item.type);
    if (!id || !type) return;
    if (type === "reasoning" && completed && Array.isArray(item.summary)) {
      const summary = item.summary.map(string).filter(Boolean).join("\n\n");
      if (summary) {
        const message = this.ctx.message();
        message.thinking(summary);
        message.end();
      }
      return;
    }
    if (type === "agentMessage" || type === "plan") {
      if (completed) {
        const text = string(item.text);
        const message =
          this.messages.get(id) ?? (text ? this.message(id) : undefined);
        message?.end(text === undefined ? undefined : [{ type: "text", text }]);
        this.messages.delete(id);
      }
      return;
    }
    if (!toolTypes.has(type)) return;
    const { aggregatedOutput, exitCode, status, ...fields } = item;
    let tool = this.tools.get(id);
    if (!tool) {
      const label =
        string(item.command) ?? string(item.tool) ?? string(item.query);
      tool = this.ctx.toolCall(type, fields, label);
      this.tools.set(id, tool);
      if (!completed) tool.inProgress();
    }
    if (!completed) return;
    this.tools.delete(id);
    const output = { ...item };
    const text = string(aggregatedOutput);
    if (text !== undefined) output.text = text;
    if (
      status === "failed" ||
      status === "declined" ||
      (number(exitCode) ?? 0) !== 0
    )
      tool.fail(output);
    else tool.complete(output);
  }
}

/** Resumes a persisted thread or creates it before forwarding the Portal prompt. */
async function runTurn(ctx: TurnContext): Promise<TurnResult> {
  const prompt = contentText(ctx.prompt);
  if (!prompt.trim()) throw new Error("Codex needs a text prompt");
  if (!app || app.signal.aborted)
    app = new AppServer(cwd, executable, codexEnv, broker?.args);
  const connection = app;
  await connection.ready;
  const existing = historyThread(ctx);
  if (ctx.signal.aborted) return {};
  const result = existing
    ? await connection.request("thread/resume", {
        ...settings,
        threadId: existing,
        excludeTurns: true,
      })
    : await connection.request("thread/start", settings);
  const id = string(object(result.thread)?.id);
  if (!id) throw new Error("Codex did not return a thread ID");
  if (id !== existing) ctx.notice(THREAD_NOTICE, id);
  return new CodexTurn(connection, id, ctx).run(prompt);
}

const token = argValue("--token") ?? process.env.PORTAL_BEARER_TOKEN;
const options: AgentServerOptions = {
  name: "codex-app-server",
  description: `Portal bridge to Codex App Server (sandbox: ${sandbox}, cwd: ${cwd}).`,
  capabilities: [
    "streaming",
    "toolEvents",
    "steering",
    ...(approvalPolicy === "on-request" ? ["elicitation"] : []),
  ],
  hydration: "events",
  runTurn,
};
if (token !== undefined) options.bearerToken = token;
const agent = createAgentServer(options);

const http = Bun.serve({
  hostname: process.env.HOST ?? "127.0.0.1",
  port: Number(argValue("--port") ?? process.env.PORT ?? "4749"),
  fetch: agent.fetch,
});
console.log(`Codex App Server bridge listening on ${http.url.origin}`);
console.log(`card: ${http.url.origin}/portal.v1/`);

/** Stops both the HTTP listener and the local Codex child. */
function shutdown(): void {
  http.stop(true);
  app?.close();
  broker?.stop();
  if (tempHome) rmSync(tempHome, { recursive: true, force: true });
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
