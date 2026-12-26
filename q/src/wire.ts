// Bounded newline-delimited JSON on dedicated pipes, separate from user stdout/stderr.

import type { JsonObject, JsonValue } from "@portal-protocol/core/v1";
import type { RuntimeToolOutcome } from "../vendor/axe-kit/runtime-tools.ts";
import { isObjectValue } from "./runtime-value.ts";

export type ToolCallOutput = RuntimeToolOutcome | JsonValue | undefined;

export type ToolInvoker = (
  name: string,
  args: JsonObject,
  signal: AbortSignal,
) => Promise<ToolCallOutput>;

/** Test the envelope shape; the Agency runtime owns tool argument schema validation. */
export function object(value: ToolCallOutput): value is JsonObject {
  return value !== null && isObjectValue(value) && !Array.isArray(value);
}

/** Encode one bounded frame. Never truncate JSON or silently lose a tool result. */
export function encode<Frame>(value: Frame, max: number): Buffer {
  const bytes = Buffer.from(`${JSON.stringify(value)}\n`);
  if (bytes.length > max)
    throw new Error("Bridge frame exceeds the configured byte limit");
  return bytes;
}

/** Decode frames incrementally without retaining an unbounded unfinished line. */
export class Frames {
  private pending = Buffer.alloc(0);
  constructor(
    private max: number,
    private receive: (value: JsonValue) => void,
  ) {}
  push(chunk: Buffer) {
    let offset = 0;
    while (offset < chunk.length) {
      const end = chunk.indexOf(10, offset);
      const part = chunk.subarray(offset, end === -1 ? chunk.length : end);
      if (this.pending.length + part.length > this.max)
        throw new Error("Bridge frame exceeds the configured byte limit");
      this.pending = Buffer.concat([this.pending, part]);
      if (end === -1) return;
      const frame = this.pending;
      this.pending = Buffer.alloc(0);
      this.receive(JSON.parse(frame.toString("utf8")));
      offset = end + 1;
    }
  }
}

/** Only the host dispatch boundary may assert that an attempted call never left Q. */
export class NotDispatchedError extends Error {}
