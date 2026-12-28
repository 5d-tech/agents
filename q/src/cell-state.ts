// Session-scoped key/value state for execute_code cells (q.state). Each change is one durable local
// audit record, so state survives later cells, later turns and process restarts, and never leaves this chat.

import type {
  JsonObject,
  JsonValue,
  TurnContext,
} from "@portal-protocol/core/v1";
import { localRecords, recordLocal } from "./local-records.ts";
import { isObjectValue, isString, runtimeKind } from "./runtime-value.ts";

export const STATE_LIMITS = {
  keyChars: 128,
  valueBytes: 48 * 1024,
  totalBytes: 2 * 1024 * 1024,
  keys: 100,
};
const KEY = /^[A-Za-z0-9_.:-]+$/;
/** What to do instead of storing an over-limit value: keep anchors rather than text, and put bulk data in a session file (never a smaller store). */
const SUGGEST =
  "q.state is for small working values (cursors, maps, path:line anchors), not file or result text. Do not copy file contents here: keep the path and line numbers and re-read just that range (q.fork edit read/search, files.read, results.read), and patch at the anchor. Write bulk data to a session file with files.write (text up to 64 KiB, generated files up to 8 MiB), or save compact findings with results.save (up to 16 KiB each).";

type Entry = { json: string; bytes: number; updatedAt: string };
type Ctx = Pick<TurnContext, "toolCall" | "history">;

function checkKey(key: JsonValue | undefined): string {
  if (!isString(key) || key.length === 0)
    throw Error(
      `State key must be a non-empty string (got ${key === null ? "null" : Array.isArray(key) ? "an array" : isObjectValue(key) ? "an object" : isString(key) ? "an empty string" : `a ${runtimeKind(key)}`}).`,
    );
  if (key.length > STATE_LIMITS.keyChars)
    throw Error(
      `State key is ${key.length} characters; the limit is ${STATE_LIMITS.keyChars}. Use a shorter key.`,
    );
  if (!KEY.test(key))
    throw Error(
      `State key ${JSON.stringify(key)} has unsupported characters; use letters, digits and _ . : - only.`,
    );
  return key;
}

/** One instance per turn, rebuilt from this chat's audit history. */
export class CellState {
  private entries = new Map<string, Entry>();
  constructor(private ctx: Ctx) {
    for (const r of localRecords(ctx.history)) {
      if (r.kind !== "cellState") continue;
      if (r.op === "clear") this.entries.clear();
      else if (r.op === "delete" && isString(r.key)) this.entries.delete(r.key);
      else if (r.op === "set" && isString(r.key) && isString(r.json))
        this.entries.set(r.key, {
          json: r.json,
          bytes: Buffer.byteLength(r.json),
          updatedAt: String(r.updatedAt ?? ""),
        });
    }
  }
  private total() {
    let n = 0;
    for (const e of this.entries.values()) n += e.bytes;
    return n;
  }
  private usage() {
    return { keyCount: this.entries.size, totalBytes: this.total() };
  }

  call(operation: string, args: JsonObject): JsonObject {
    if (operation === "state_get") {
      const key = checkKey(args.key);
      const e = this.entries.get(key);
      if (!e) return { found: false };
      const value: JsonValue = JSON.parse(e.json);
      return { found: true, value };
    }
    if (operation === "state_set") {
      const key = checkKey(args.key);
      if (!("value" in args))
        throw Error(
          `State value for ${JSON.stringify(key)} is missing. Pass a JSON value; use q.state.delete(key) to remove a key.`,
        );
      const json = JSON.stringify(args.value);
      if (json === undefined)
        throw Error("State value is not JSON-serializable.");
      const bytes = Buffer.byteLength(json);
      if (bytes > STATE_LIMITS.valueBytes)
        throw Error(
          `State value for ${JSON.stringify(key)} is ${bytes} bytes; the per-key limit is ${STATE_LIMITS.valueBytes} bytes (48 KiB). ${SUGGEST}`,
        );
      const previous = this.entries.get(key);
      if (!previous && this.entries.size >= STATE_LIMITS.keys)
        throw Error(
          `State already holds ${this.entries.size} keys (limit ${STATE_LIMITS.keys}). Delete unused keys with q.state.delete or q.state.clear, or use files.write.`,
        );
      const total = this.total() - (previous?.bytes ?? 0) + bytes;
      if (total > STATE_LIMITS.totalBytes)
        throw Error(
          `Storing ${JSON.stringify(key)} would use ${total} bytes; the session state limit is ${STATE_LIMITS.totalBytes} bytes. Delete unused keys or use files.write for large data.`,
        );
      const updatedAt = new Date().toISOString();
      recordLocal(this.ctx, "state set", {
        kind: "cellState",
        op: "set",
        key,
        json,
        updatedAt,
      });
      this.entries.set(key, { json, bytes, updatedAt });
      return { ok: true, key, bytes, ...this.usage() };
    }
    if (operation === "state_delete") {
      const key = checkKey(args.key);
      const deleted = this.entries.has(key);
      if (deleted) {
        recordLocal(this.ctx, "state delete", {
          kind: "cellState",
          op: "delete",
          key,
        });
        this.entries.delete(key);
      }
      return { ok: true, key, deleted, ...this.usage() };
    }
    if (operation === "state_keys") {
      const keys = [...this.entries]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, e]) => ({ key, bytes: e.bytes, updatedAt: e.updatedAt }));
      return { keys, ...this.usage(), limits: STATE_LIMITS };
    }
    if (operation === "state_clear") {
      const cleared = this.entries.size;
      if (cleared) {
        recordLocal(this.ctx, "state clear", {
          kind: "cellState",
          op: "clear",
        });
        this.entries.clear();
      }
      return { ok: true, cleared };
    }
    throw Error(`Unknown state operation ${operation}`);
  }
}
