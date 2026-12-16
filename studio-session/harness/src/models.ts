// The studio's other model aliases (agent.json `runtime.model`), called from
// code beside the conversation's own `default` model:
//  - research: an artist's web research, in the background (research.ts);
//  - fast: quick in-character replies (studio.ts switches the session);
//  - design: the artist's own studio palette (design.ts);
//  - summary: a long chat's compaction summary (session.ts calls it through
//    Pi's own `compact`, not through this class).
// Each call asks for one answer through an output tool, so what comes back is
// JSON, never prose to parse. A model that is unavailable or slow fails the
// call; every caller has a fallback, so the person never waits on it.

import {
  aliasModelsFromManifest,
  type ChatMessage,
  completeWithToolRounds,
  echoOf,
  firstChoice,
  modelAccessFrom,
  pendingToolCalls,
  postChatCompletion,
  toolArguments,
  withModelAlias,
} from "@5d-tech/agent-core";
import {
  isJsonObject,
  type JsonObject,
  type JsonValue,
  parseJsonText,
} from "@portal-protocol/core/v1";
import { Type } from "typebox";
import { Value } from "typebox/value";

/** The aliases agent.json declares beside `default`. */
export type Alias = "research" | "fast" | "design";

/** One tool the model may call: an output tool, or one it asks for. */
export type ToolSpec = {
  name: string;
  description: string;
  parameters: JsonObject;
};

/** A tool in the OpenAI-compatible request format the broker takes. */
const toolOf = (t: ToolSpec): JsonObject => ({
  type: "function",
  function: {
    name: t.name,
    description: t.description,
    parameters: t.parameters,
  },
});

/** The token counts a chat-completions reply may carry, which the logs show.
 * A provider may leave any of them out or null. */
const Reply = Type.Object({
  usage: Type.Optional(
    Type.Union([
      Type.Object({
        prompt_tokens: Type.Optional(Type.Unknown()),
        completion_tokens: Type.Optional(Type.Unknown()),
        prompt_tokens_details: Type.Optional(
          Type.Union([
            Type.Object({ cached_tokens: Type.Optional(Type.Unknown()) }),
            Type.Null(),
          ]),
        ),
      }),
      Type.Null(),
    ]),
  ),
});

/** Seconds since `t0`, for the logs ("4.2s"). */
export const secs = (t0: number) => `${((Date.now() - t0) / 1000).toFixed(1)}s`;

/** Calls one alias by name, from this process's environment. */
export class Models {
  constructor(
    private env: Record<string, string | undefined>,
    private manifest: JsonValue,
  ) {}

  private access(alias: Alias) {
    const access = modelAccessFrom(
      this.env,
      alias,
      aliasModelsFromManifest(this.manifest),
    );
    if (!access) throw new Error("no model access");
    return withModelAlias(access, alias);
  }

  private async complete(
    alias: Alias,
    messages: ChatMessage[],
    tools: ToolSpec[],
    force: string | undefined,
    signal: AbortSignal,
    timeoutMs: number,
  ) {
    const send = (forced: boolean) => {
      const access = this.access(alias);
      const body: JsonObject = { messages, tools: tools.map(toolOf) };
      if (forced && force)
        body.tool_choice = { type: "function", function: { name: force } };
      return postChatCompletion(access, body, { signal, timeoutMs });
    };
    // Some models refuse a forced tool (HTTP 400); asking without forcing
    // still works, since the output tool is the only one offered.
    // A dropped connection (seen with two calls in flight) gets one retry.
    const dropped = (e: Error) =>
      /ECONNRESET|socket|fetch failed|Connection error/i.test(e.message);
    const t0 = Date.now();
    const text = await send(true)
      .catch((e) =>
        e instanceof Error && dropped(e)
          ? Bun.sleep(500).then(() => send(true))
          : Promise.reject(e),
      )
      .catch((e) => {
        if (force && e instanceof Error && e.message.endsWith("HTTP 400"))
          return send(false);
        throw e;
      });
    const body = parseJsonText(text);
    const usage = Value.Check(Reply, body) ? body.usage : undefined;
    if (usage)
      console.log(
        `the-studio: ${alias} call: ${usage.prompt_tokens ?? "?"} prompt tokens, ${usage.prompt_tokens_details?.cached_tokens ?? 0} from cache, ${usage.completion_tokens ?? "?"} written out, ${secs(t0)}`,
      );
    const first = firstChoice(body);
    if (!first) throw new Error(`the ${alias} model gave no answer`);
    return first.message;
  }

  /** One structured answer: the model must call `output`; its arguments
   * come back, or the call throws. */
  async ask(
    alias: Alias,
    system: string,
    user: string,
    output: ToolSpec,
    { signal = new AbortController().signal, timeoutMs = 20_000 } = {},
  ): Promise<JsonObject> {
    const message = await this.complete(
      alias,
      [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      [output],
      output.name,
      signal,
      timeoutMs,
    );
    const args = toolArguments(message, output.name);
    if (!isJsonObject(args))
      throw new Error(`the ${alias} model did not answer with ${output.name}`);
    return args;
  }

  /** A short tool loop: the model may call `tools` (answered by `answer`)
   * for up to `maxRounds` rounds, then must call `output`. */
  async work(
    alias: Alias,
    system: string,
    user: string,
    tools: ToolSpec[],
    output: ToolSpec,
    answer: (name: string, args: JsonObject) => Promise<string>,
    {
      signal = new AbortController().signal,
      maxRounds = 6,
      timeoutMs = 45_000,
    } = {},
  ): Promise<JsonObject> {
    const messages: ChatMessage[] = [
      { role: "system", content: system },
      { role: "user", content: user },
    ];
    const all = [...tools, output];
    const reply = await completeWithToolRounds({
      signal,
      messages,
      maxRounds,
      outputTool: output.name,
      complete: async (m, s) => {
        const message = await this.complete(
          alias,
          m,
          all,
          undefined,
          s,
          timeoutMs,
        );
        return {
          message,
          calls: pendingToolCalls(message),
          echo: echoOf(message),
        };
      },
      isFinal: (r) => {
        const args = toolArguments(r.message, output.name);
        return isJsonObject(args) || Array.isArray(args);
      },
      answer: (call) => answer(call.name, call.args ?? {}),
    });
    let args = toolArguments(reply.message, output.name);
    if (!isJsonObject(args)) {
      // Out of rounds: ask once more, with the output tool forced.
      if (reply.echo) messages.push(reply.echo);
      // Every call needs an answer, the malformed output call included.
      for (const call of reply.calls)
        messages.push({
          role: "tool",
          tool_call_id: call.callId,
          content:
            call.name === output.name
              ? "Those arguments didn't parse; call it again."
              : "No more searches: write your answer now.",
        });
      const last = await this.complete(
        alias,
        messages,
        [output],
        output.name,
        signal,
        timeoutMs,
      );
      args = toolArguments(last, output.name);
    }
    if (!isJsonObject(args))
      throw new Error(`the ${alias} model did not answer with ${output.name}`);
    return args;
  }
}
