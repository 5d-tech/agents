// Only bytes the code cell deliberately returns or prints can reach model history.
import type {
  AgentEvent,
  JsonObject,
  JsonValue,
} from "@portal-protocol/core/v1";
import { MODEL_CALL_TITLE } from "./history.ts";
import { isString } from "./runtime-value.ts";
import { object, type ToolCallOutput } from "./wire.ts";

export type ForkReadField = "value" | "stdout" | "stderr";
export type ForkReadFields = Partial<Record<ForkReadField, JsonValue>>;
const FIELDS: readonly ForkReadField[] = ["value", "stdout", "stderr"];
const isField = (value: JsonValue): value is ForkReadField =>
  FIELDS.some((field) => value === field);

/** Match complete outputs against successful fork reads actually delivered to the cell. */
export class ForkReadOutput {
  private objects = new Set<string>();
  private texts = new Set<string>();

  observe(reply: JsonObject & { text: string }) {
    this.objects.add(JSON.stringify(reply));
    this.texts.add(reply.text);
  }

  private exact(text: string) {
    return this.texts.has(text) || this.objects.has(text);
  }

  /** Accept a pure output (including a newline appended by print). A mixed or altered value takes the normal preview path. */
  fields(result: {
    value?: unknown;
    stdout: string;
    stderr: string;
  }): ForkReadField[] {
    if (!this.objects.size) return [];
    return FIELDS.filter((field) => {
      if (field === "value")
        return isString(result.value)
          ? this.exact(result.value)
          : this.objects.has(JSON.stringify(result.value));
      const text = result[field];
      return (
        !!text &&
        (this.exact(text) ||
          (text.endsWith("\n") && this.exact(text.slice(0, -1))))
      );
    });
  }
}

/** Audit metadata is written on the root tool card by the host, outside the cell's serialized execution output. */
export function forkReadFields(events: readonly AgentEvent[]) {
  const roots = new Set<string>();
  const fields = new Map<string, ForkReadField[]>();
  for (const { sender, payload } of events) {
    if (
      sender?.kind !== "agent" ||
      payload.type !== "toolCall" ||
      payload.toolName !== "execute_code"
    )
      continue;
    if (payload.title === `${MODEL_CALL_TITLE}execute_code`)
      roots.add(payload.toolCallId);
    if (!roots.has(payload.toolCallId)) continue;
    const marked = payload.output?.forkReadFields;
    if (
      (payload.status === "completed" || payload.status === "failed") &&
      Array.isArray(marked)
    ) {
      const keys = marked.filter(isField);
      if (keys.length) fields.set(payload.toolCallId, keys);
    }
  }
  return fields;
}

/** Separate the exact fields from ordinary cell output before applying generic previews and receipt cuts. */
export function extractForkRead(
  raw: string,
  fields?: readonly ForkReadField[],
) {
  if (!fields?.length) return { raw };
  let result: JsonValue;
  try {
    result = JSON.parse(raw);
  } catch {
    return { raw };
  }
  if (!object(result)) return { raw };
  const exact: ForkReadFields = {};
  for (const field of fields) {
    if (result[field] === undefined) continue;
    exact[field] = result[field];
    delete result[field];
  }
  return Object.keys(exact).length
    ? { raw: JSON.stringify(result), exact }
    : { raw };
}

/** Joining at projection time keeps the original execution result shape inside a single tool message. */
export function includeForkRead(content: string, fields: JsonObject) {
  return JSON.stringify({ ...JSON.parse(content), ...fields });
}

export function isForkReadReply(
  name: string,
  args: JsonObject,
  value: ToolCallOutput,
): value is JsonObject & { text: string } {
  if (name !== "fork" || args.action !== "edit" || !object(value)) return false;
  // Only successful edit replies reach this callback. Reuse the accepted read path for aliases.
  const path = object(args.read) ? args.read.path : (args.read ?? args.path);
  return isString(path) && value.path === path && isString(value.text);
}

/** Keep the requested range and cursor when available, and only promise a retrievable copy if it was saved. */
export function forkReadCut(content: string, fields: JsonObject): JsonObject {
  const ref = JSON.parse(content).savedResult;
  const range = object(fields.value)
    ? {
        path: fields.value.path,
        from: fields.value.from,
        to: fields.value.to,
        offset: fields.value.offset,
        nextFrom: fields.value.nextFrom,
        nextOffset: fields.value.nextOffset,
      }
    : undefined;
  return {
    ...(range && { forkReadRange: range }),
    ...(ref?.available === true
      ? {
          forkReadCut:
            "This read exceeded the remaining context budget. Retrieve the original with results.read({id: forkReadId}).",
          forkReadId: ref.id,
        }
      : {
          forkReadCut:
            "This read exceeded the remaining context budget. The saved result is unavailable. Read a smaller range from the fork if needed.",
        }),
  };
}
