// Translates the Responses subset used by Codex to streamed Chat Completions.
import { randomUUID } from "node:crypto";
import {
  type JsonObject,
  type JsonValue,
  parseJsonObjectText,
  parseSseStream,
} from "@portal-protocol/core/v1";
import { number, object, string } from "./app-server";

interface Tool {
  name: string;
  namespace?: string;
  custom: boolean;
}

const customParameters = {
  type: "object",
  properties: { input: { type: "string", description: "The raw tool input." } },
  required: ["input"],
};

/** Reads required protocol fields without coercion. */
function required(value: JsonValue | undefined): string {
  const text = string(value);
  if (text === undefined) throw new Error("Missing text field");
  return text;
}

/** Reads a text message or tool result, rejecting unsupported media. */
function text(value: JsonValue | undefined): string {
  const direct = string(value);
  if (direct !== undefined) return direct;
  if (!Array.isArray(value)) throw new Error("Expected text content");
  return value
    .map((part) => {
      const block = object(part);
      if (
        !block ||
        (block.type !== "input_text" &&
          block.type !== "output_text" &&
          block.type !== "text")
      )
        throw new Error("The axe model adapter requires text content");
      return required(block.text);
    })
    .join("\n");
}

/** Gives the broker a flat function name that identifies a Codex tool. */
function chatName(name: string, namespace?: string): string {
  return namespace ? `${namespace}__${name}` : name;
}

/** Flattens Responses function namespaces and wraps free-form tools as functions. */
function addTools(
  values: JsonValue | undefined,
  catalog: Map<string, Tool>,
  definitions: JsonObject[],
  namespace?: string,
): void {
  if (!Array.isArray(values)) return;
  for (const value of values) {
    const item = object(value);
    if (!item) continue;
    if (item.type === "namespace") {
      addTools(item.tools, catalog, definitions, required(item.name));
      continue;
    }
    if (item.type !== "function" && item.type !== "custom") continue;
    const name = required(item.name);
    if (name === "view_image") continue;
    const flat = chatName(name, namespace);
    const custom = item.type === "custom";
    if (catalog.has(flat)) throw new Error("Duplicate tool name");
    catalog.set(flat, { name, namespace, custom });
    definitions.push({
      type: "function",
      function: {
        name: flat,
        description: string(item.description) ?? "",
        parameters: custom
          ? customParameters
          : (object(item.parameters) ?? { type: "object" }),
      },
    });
  }
}

/** Groups parallel tool calls into the preceding assistant message. */
function appendCall(messages: JsonObject[], item: JsonObject): void {
  const name = chatName(required(item.name), string(item.namespace));
  const call = {
    type: "function",
    id: required(item.call_id),
    function: {
      name,
      arguments:
        item.type === "custom_tool_call"
          ? JSON.stringify({ input: required(item.input) })
          : required(item.arguments),
    },
  };
  const last = messages.at(-1);
  if (last?.role === "assistant") {
    const calls = Array.isArray(last.tool_calls) ? last.tool_calls : [];
    calls.push(call);
    last.tool_calls = calls;
  } else messages.push({ role: "assistant", content: "", tool_calls: [call] });
}

/** Reconstructs the Chat messages and tools from Codex's stateless request. */
export function chatRequest(request: JsonObject, model: string) {
  if (request.stream !== true || !Array.isArray(request.input))
    throw new Error("Expected a streamed Codex request");
  const messages: JsonObject[] = [];
  const instructions = string(request.instructions);
  if (instructions) messages.push({ role: "system", content: instructions });
  for (const value of request.input) {
    const item = object(value);
    if (!item) throw new Error("Invalid Codex input item");
    switch (item.type) {
      case "message": {
        const role = required(item.role);
        if (!["developer", "system", "user", "assistant"].includes(role))
          throw new Error("Unsupported message role");
        messages.push({
          role: role === "developer" ? "system" : role,
          content: text(item.content),
        });
        break;
      }
      case "function_call":
      case "custom_tool_call":
        appendCall(messages, item);
        break;
      case "function_call_output":
      case "custom_tool_call_output":
        messages.push({
          role: "tool",
          tool_call_id: required(item.call_id),
          content: text(item.output),
        });
        break;
      case "reasoning":
        // Responses continuation state is specific to the upstream Responses API.
        break;
      default:
        throw new Error("Unsupported Codex input item");
    }
  }
  const tools = new Map<string, Tool>();
  const definitions: JsonObject[] = [];
  addTools(request.tools, tools, definitions);
  const body: JsonObject = {
    model,
    messages,
    stream: true,
    stream_options: { include_usage: true },
  };
  if (definitions.length) body.tools = definitions;
  return { body, tools };
}

interface Call {
  id: string;
  name: string;
  arguments: string;
}

/** Reads streamed function deltas using their stable tool indexes. */
function addCalls(
  calls: Map<number, Call>,
  values: JsonValue | undefined,
): void {
  if (!Array.isArray(values)) return;
  for (const value of values) {
    const item = object(value);
    const index = number(item?.index);
    const fn = object(item?.function);
    if (index === undefined || !fn) continue;
    const call = calls.get(index) ?? { id: "", name: "", arguments: "" };
    call.id = string(item?.id) ?? call.id;
    call.name += string(fn.name) ?? "";
    call.arguments += string(fn.arguments) ?? "";
    calls.set(index, call);
  }
}

/** Reassembles a Chat tool call into the item variant expected by Codex. */
function responseCall(call: Call, tools: Map<string, Tool>): JsonObject {
  const tool = tools.get(call.name);
  if (!tool || !call.id)
    throw new Error("The model returned an unknown or incomplete tool call");
  const item: JsonObject = {
    id: randomUUID(),
    type: tool.custom ? "custom_tool_call" : "function_call",
    call_id: call.id,
    name: tool.name,
    status: "completed",
  };
  if (tool.namespace) item.namespace = tool.namespace;
  if (tool.custom)
    item.input = required(parseJsonObjectText(call.arguments)?.input);
  else item.arguments = call.arguments;
  return item;
}

/** Emits Responses events as Chat text arrives and completes buffered calls. */
export async function* responseEvents(
  body: ReadableStream<Uint8Array>,
  tools: Map<string, Tool>,
): AsyncGenerator<JsonObject> {
  const id = randomUUID();
  const messageId = randomUUID();
  const message = { type: "message", id: messageId, role: "assistant" };
  const calls = new Map<number, Call>();
  let reply = "";
  let usage: JsonObject | undefined;
  let done = false;
  let finish: string | undefined;
  for await (const frame of parseSseStream(body)) {
    if (frame.data === "[DONE]") {
      done = true;
      break;
    }
    const chunk = parseJsonObjectText(frame.data);
    if (!chunk || chunk.error) throw new Error("Invalid model stream");
    usage = object(chunk.usage) ?? usage;
    const choice = Array.isArray(chunk.choices)
      ? object(chunk.choices[0])
      : undefined;
    const delta = object(choice?.delta);
    finish = string(choice?.finish_reason) ?? finish;
    const part = string(delta?.content);
    if (part) {
      if (!reply)
        yield {
          type: "response.output_item.added",
          output_index: 0,
          item: { ...message, content: [], status: "in_progress" },
        };
      reply += part;
      yield {
        type: "response.output_text.delta",
        output_index: 0,
        content_index: 0,
        item_id: messageId,
        delta: part,
      };
    }
    addCalls(calls, delta?.tool_calls);
  }
  if (!done || (finish !== "stop" && finish !== "tool_calls"))
    throw new Error("The model stream did not finish");
  if (reply)
    yield {
      type: "response.output_item.done",
      output_index: 0,
      item: {
        ...message,
        status: "completed",
        content: [{ type: "output_text", text: reply, annotations: [] }],
      },
    };
  let index = reply ? 1 : 0;
  for (const callIndex of [...calls.keys()].sort((a, b) => a - b)) {
    const call = calls.get(callIndex);
    if (!call) continue;
    const item = responseCall(call, tools);
    yield { type: "response.output_item.added", output_index: index, item };
    yield { type: "response.output_item.done", output_index: index++, item };
  }
  const response: JsonObject = { id, status: "completed" };
  const input = number(usage?.prompt_tokens);
  const output = number(usage?.completion_tokens);
  if (input !== undefined && output !== undefined)
    response.usage = {
      input_tokens: input,
      output_tokens: output,
      total_tokens: number(usage?.total_tokens) ?? input + output,
      input_tokens_details: {
        cached_tokens:
          number(object(usage?.prompt_tokens_details)?.cached_tokens) ?? 0,
      },
      output_tokens_details: {
        reasoning_tokens:
          number(object(usage?.completion_tokens_details)?.reasoning_tokens) ??
          0,
      },
    };
  yield { type: "response.completed", response };
}
