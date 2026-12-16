// Validates model-editable working memory independently of Portal's event log.
import { type ChatMessage, isRecord, readString } from "@5d-tech/agent-core";
import { parseJsonText } from "@portal-protocol/core/v1";

/** Reads a complete text-only Chat Completions transcript with paired tool calls. */
export function readTranscript(text: string): ChatMessage[] {
  const value = parseJsonText(text);
  if (!Array.isArray(value)) throw new Error("Transcript must be a JSON array");
  const messages: ChatMessage[] = [];
  const pending = new Set<string>();
  for (const item of value) {
    if (!isRecord(item)) throw new Error("Invalid transcript message");
    const content = readString(item.content);
    if (item.role === "tool") {
      const id = readString(item.tool_call_id);
      if (!id || !pending.delete(id) || content === undefined)
        throw new Error("Tool result has no matching call");
      messages.push({ role: "tool", tool_call_id: id, content });
      continue;
    }
    if (pending.size) throw new Error("Missing tool results");
    if (item.role === "assistant" && Array.isArray(item.tool_calls)) {
      if (!item.tool_calls.length) throw new Error("Empty tool calls");
      for (const call of item.tool_calls) {
        if (
          !isRecord(call) ||
          !isRecord(call.function) ||
          call.type !== "function" ||
          !readString(call.id) ||
          !readString(call.function.name) ||
          readString(call.function.arguments) === undefined
        )
          throw new Error("Invalid tool call");
        const id = readString(call.id);
        if (id === undefined || pending.has(id))
          throw new Error("Duplicate tool call");
        pending.add(id);
      }
      if (content === undefined && item.content !== null)
        throw new Error("Invalid assistant content");
      messages.push({
        role: "assistant",
        content: content ?? null,
        tool_calls: item.tool_calls,
      });
    } else if (
      (item.role === "user" || item.role === "assistant") &&
      content !== undefined
    ) {
      messages.push({ role: item.role, content });
    } else
      throw new Error(
        "Expected user, assistant or tool message with text content",
      );
  }
  if (pending.size) throw new Error("Missing tool results");
  return messages;
}
