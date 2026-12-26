// Decode complete saved snapshots and live runtime outcomes without rewriting their receipts.
import type { JsonValue } from "@portal-protocol/core/v1";
import { isBoolean, isString } from "./runtime-value.ts";
import { object, type ToolCallOutput } from "./wire.ts";

const DETAIL_CHARS = 600,
  ISSUE_MAX = 8,
  ISSUE_CHARS = 240;
/** `v` as text, cut to `n` characters with an ellipsis. */
export const clip = (v: JsonValue | undefined, n: number) => {
  const t = String(v);
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
/**
 * The provider's own error text and validation issues from an error envelope, bounded (about 2.5 KB at most), as `: <error> [CODE] <message>; ...`; empty when the
 * envelope says nothing readable. Agency answers a rejected publish with `{error, issues:[{code,message,path}]}`; hiding that left the model unable to say why.
 */
export function errorDetail(envelope: {
  text: string;
  structured?: JsonValue | undefined;
}): string {
  let body: JsonValue | undefined = envelope.structured;
  if (!object(body)) {
    try {
      body = JSON.parse(envelope.text);
    } catch {
      body = undefined;
    }
  }
  if (!object(body)) {
    const t = envelope.text.trim();
    return t ? `: ${clip(t, DETAIL_CHARS)}` : "";
  }
  const parts: string[] = [];
  if (isString(body.error) && body.error.trim())
    parts.push(clip(body.error.trim(), DETAIL_CHARS));
  else if (isString(body.message) && body.message.trim())
    parts.push(clip(body.message.trim(), DETAIL_CHARS));
  if (Array.isArray(body.issues)) {
    const issues = body.issues
      .slice(0, ISSUE_MAX)
      .map((i) =>
        object(i)
          ? `${isString(i.code) ? `[${clip(i.code, 60)}] ` : ""}${isString(i.message) ? clip(i.message, ISSUE_CHARS) : ""}${isString(i.path) ? ` (${clip(i.path, 100)})` : ""}`.trim()
          : clip(i, ISSUE_CHARS),
      )
      .filter(Boolean);
    if (issues.length)
      parts.push(
        `issues: ${issues.join("; ")}${body.issues.length > ISSUE_MAX ? `; and ${body.issues.length - ISSUE_MAX} more` : ""}`,
      );
  }
  return parts.length ? `: ${parts.join(" ")}` : "";
}

/** Decode one known envelope; ordinary text/value fields are not enough to identify a wrapper. */
export function resultData<T extends ToolCallOutput>(
  value: T,
): T | JsonValue | undefined {
  if (
    object(value) &&
    (value.modelTruncated === true || value.truncated === true)
  )
    throw Error(
      "Incomplete result snapshot; inspect original saved evidence with results.read/search",
    );
  if (object(value) && isBoolean(value.isError) && isString(value.text)) {
    if (value.awaitingApproval === true)
      throw Error("Result is awaiting approval; no completed data");
    if (value.isError)
      throw Error(
        `Tool returned an error${errorDetail({ text: String(value.text), structured: value.structured })}; inspect the original result and receipts`,
      );
    if (value.structured !== undefined && value.structured !== null)
      return value.structured;
    return parseResultText(value.text);
  }
  if (
    object(value) &&
    Array.isArray(value.calls) &&
    isString(value.stdout) &&
    isString(value.status)
  ) {
    if (value.status !== "completed")
      throw Error(
        "Execution did not complete; inspect the original result and receipts",
      );
    // Decoding a value does not certify that every nested call succeeded.
    return value.value;
  }
  return value;
}

/** Preserve ordinary text; JSON-looking malformed content is never repaired into successful data. */
export function parseResultText(text: string): JsonValue {
  try {
    return JSON.parse(text);
  } catch {
    if (/^\s*[[{]/.test(text))
      throw Error(
        "Result is not complete JSON; inspect raw content with results.read/search",
      );
    return text;
  }
}

/** Format hints describe encoding only, never provider coverage or semantic completeness. */
interface ResultFormat {
  format: string;
  dataFormat: string;
  access: string;
}

export function resultFormat(text: string): ResultFormat {
  let value: JsonValue | undefined;
  try {
    value = JSON.parse(text);
  } catch {
    return {
      format: /^\s*[[{]/.test(text) ? "invalid-json" : "text",
      dataFormat: "text",
      access: "results.read/search",
    };
  }
  try {
    const data = resultData(value);
    return {
      format: "json",
      dataFormat: isString(data) ? "text" : "json",
      access: "results.data",
    };
  } catch {
    return {
      format: "json",
      dataFormat: "unavailable",
      access: "results.read/search",
    };
  }
}
