// Complete JSON retrieval inside code mode; each page uses the existing host retrieval budgets.
import type { JsonValue } from "@portal-protocol/core/v1";
import { isNumber, isString } from "./runtime-value.ts";
import { object } from "./wire.ts";

/** Assemble contiguous pages before parsing; never repair incomplete JSON or refetch a provider. */
export async function readSavedText(
  args: { id: string },
  read: (args: {
    id: string;
    offset: number;
    length: number;
  }) => Promise<JsonValue | undefined>,
): Promise<string> {
  if (!args || !isString(args.id) || !args.id)
    throw new Error("Saved retrieval requires a saved-result id");
  let text = "",
    total: number | undefined;
  for (;;) {
    const page = await read({ id: args.id, offset: text.length, length: 4000 });
    if (
      !object(page) ||
      page.id !== args.id ||
      page.offset !== text.length ||
      !isString(page.text) ||
      page.text.length > 4000 ||
      !isNumber(page.totalChars) ||
      !Number.isSafeInteger(page.totalChars) ||
      page.totalChars < 0 ||
      page.totalChars > 256 * 1024 ||
      (total !== undefined && total !== page.totalChars)
    )
      throw new Error(
        "Invalid or changing saved JSON pages; no provider was retried",
      );
    total = page.totalChars;
    text += page.text;
    if (
      text.length > total ||
      (text.length < total &&
        (!page.text.length || page.nextOffset !== text.length)) ||
      (text.length === total && page.nextOffset !== null)
    )
      throw new Error("Incomplete saved JSON pages; no provider was retried");
    if (text.length === total) {
      return text;
    }
  }
}

/** Strict JSON access for callers that need the stored envelope, not decoded data. */
export async function readSavedJson(
  args: { id: string },
  read: Parameters<typeof readSavedText>[1],
): Promise<JsonValue | undefined> {
  const text = await readSavedText(args, read);
  try {
    return JSON.parse(text);
  } catch {
    throw Error(
      "Saved result is not valid JSON; use results.read/search for text. No provider was retried.",
    );
  }
}
