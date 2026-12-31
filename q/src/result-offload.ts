// Large tool results are saved outside the conversation as soon as they arrive. The history keeps a short preview and the saved-result
// reference, so a result never has to be cut later by the projector. Pure and deterministic: the live loop and the history rebuild (a resumed
// chat, or a result saved before this existed) build exactly the same text from the same saved text.

import type { JsonObject, JsonValue } from "@portal-protocol/core/v1";
import { limits } from "./config.ts";
import { RECEIPT_KEYS } from "./model-results.ts";
import { isObjectValue, isString, runtimeKind } from "./runtime-value.ts";
import { referencedResult, type SavedResult } from "./saved-results.ts";

/** Fields that tell the model what happened (not what the data was). Kept whole while they stay small; see RECEIPT_CHARS. */
const KEEP_KEYS = [
  ...RECEIPT_KEYS,
  "localWrites",
  "localWritesNote",
  "published",
  "isError",
  "truncated",
  "runtimeCallId",
];
/** Receipts kept inline in total. Larger ones are left to the saved copy and named in the shape, so the offloaded text stays bounded. */
const RECEIPT_CHARS = 2000;
/** Any other top-level field kept whole only when it is this short (bulk bodies stay in the saved copy). */
const OTHER_FIELD_CHARS = 400;
const PREVIEW_KEYS = 40;
const PREVIEW_CHARS = 1500;
const READ_HINT =
  "Full result is saved at savedResult.id. Read a range: results.read({id,offset,length:4000}) (nextOffset, totalChars); find text: results.search({id,query,offset}); JSON parts: results.select({id,path:[...]}) or results.data({id}). Preview below is incomplete.";

const isObject = (v: JsonValue | undefined): v is JsonObject =>
  !!v && isObjectValue(v) && !Array.isArray(v);

function brief(value: JsonValue | undefined): string {
  if (Array.isArray(value)) return `array[${value.length}]`;
  if (isString(value)) return `string[${value.length} chars]`;
  if (isObject(value)) {
    const keys = Object.keys(value);
    return `object{${keys.slice(0, 8).join(",")}${keys.length > 8 ? `,+${keys.length - 8}` : ""}}`;
  }
  return value === null ? "null" : runtimeKind(value);
}

/** Top-level keys and array lengths, one level into the first-level containers (a runtime result's `value`). Bounded. */
function summarizeFields(value: JsonValue | undefined): JsonObject | undefined {
  if (Array.isArray(value)) return { type: "array", length: value.length };
  if (!isObject(value)) return undefined;
  const overview: JsonObject = {};
  for (const [k, v] of Object.entries(value).slice(0, PREVIEW_KEYS))
    overview[k] = brief(v);
  const keys = Object.keys(value);
  if (keys.length > PREVIEW_KEYS)
    overview["…"] = `${keys.length - PREVIEW_KEYS} more keys`;
  let out = overview;
  for (const k of ["value", "structured"]) {
    const child = value[k];
    if (isObject(child) || Array.isArray(child)) {
      const next = {
        ...out,
        [`${k} contains`]: Array.isArray(child)
          ? { type: "array", length: child.length }
          : Object.fromEntries(
              Object.entries(child)
                .slice(0, 20)
                .map(([ck, cv]) => [ck, brief(cv)]),
            ),
      };
      if (JSON.stringify(next).length <= PREVIEW_CHARS) out = next;
    }
  }
  return JSON.stringify(out).length <= PREVIEW_CHARS
    ? out
    : {
        keys: Object.keys(value).length,
        note: "shape too large to list; read the saved copy",
      };
}

/** What a model request carries for one tool result: the text itself when it is small, else a bounded preview plus the saved reference. */
export function modelResult(
  text: string,
  ref?: SavedResult,
  inlineChars: number = limits.resultInlineChars,
): string {
  const whole = () => referencedResult(text, ref);
  if (!(inlineChars > 0) || text.length <= inlineChars) return whole();
  // Never replace a result by a pointer to a copy that was not kept (count or byte quota): the old projector rules still apply then.
  if (!ref || ref.available !== true || !isString(ref.id)) return whole();
  let value: JsonValue | undefined;
  try {
    value = JSON.parse(text);
  } catch {
    value = undefined;
  }
  const kept: JsonObject = {};
  const left: string[] = [];
  let used = 0;
  if (isObject(value)) {
    // Receipts first, then any other short field (a warning, a note, a file name): only bulk is left to the saved copy.
    const order = [
      ...KEEP_KEYS,
      ...Object.keys(value).filter((k) => !KEEP_KEYS.includes(k)),
    ];
    for (const k of order) {
      if (
        value[k] === undefined ||
        k === "savedResult" ||
        k === "resultOffloaded"
      )
        continue;
      const size = JSON.stringify(value[k]).length + k.length + 4;
      const receipt = KEEP_KEYS.includes(k);
      if (
        used + size <= RECEIPT_CHARS &&
        (receipt || size <= OTHER_FIELD_CHARS)
      ) {
        kept[k] = value[k];
        used += size;
      } else if (receipt) left.push(k);
    }
  }
  // At the default 8,000 inline chars: a 2,000-char head and 800-char tail (was 1,200). Larger previews push a 120,000-char request into the
  // projector's cuts sooner (tests/harness.test.ts, 12 large results in one turn), so the head grows only this far; READ_HINT points to search.
  const head = Math.min(2000, Math.floor(inlineChars / 4));
  const tail = Math.min(800, Math.floor(inlineChars / 8));
  const fields = summarizeFields(value);
  const header: JsonObject = {
    ...kept,
    resultOffloaded: true,
    totalChars: text.length,
  };
  if (fields !== undefined) header["shape"] = fields;
  if (left.length) header.receiptsInSavedCopy = left;
  const out = JSON.stringify({
    ...header,
    read: READ_HINT,
    head: text.slice(0, head),
    tail: text.slice(-tail),
    untrusted: true,
    savedResult: ref,
  });
  return out.length < text.length ? out : whole();
}
