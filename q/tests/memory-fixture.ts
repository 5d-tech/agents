// Structured memory fake for HTTP boundary tests; no real model is involved.

import type { JsonObject } from "@portal-protocol/core/v1";
import { readJsonRecords } from "./wire-fixture.ts";
/** Supply valid citations and labels while deliberately excluding original details. */
export function memoryReply(
  body: JsonObject,
  notes: Record<string, string | string[]>,
) {
  const messages = readJsonRecords(body.messages);
  const input = JSON.parse(String(messages[1]!.content));
  const { sources } = input;
  // Delta mode (a parent brief exists): answer with new claims only; the first summary stays a full brief.
  if (input.budget?.mode === "delta") {
    const { objective, ...arrays } = notes;
    const payload = { delta: true };
    if (!input.parent) Object.assign(payload, { objective });
    const payloadWithDetails = Object.assign(payload, {
      ...Object.fromEntries(
        Object.entries(arrays).map(([k, v]) => [k, Array.isArray(v) ? v : [v]]),
      ),
    });
    const body: JsonObject = payloadWithDetails;
    const ref = sources.turns[0].id;
    return {
      ...body,
      evidence: [
        ...(input.parent
          ? []
          : [{ field: "objective", index: 0, refs: [ref], status: "current" }]),
        ...Object.entries(arrays).flatMap(([field, value]) =>
          (Array.isArray(value) ? value : [value]).map((_, index) => ({
            field,
            index,
            refs: [ref],
            status: "current",
          })),
        ),
      ],
      archives: sources.turns.map((t: { id: string; order: number }) => ({
        id: t.id,
        label: "Evidence archive " + t.order,
        terms: ["evidence"],
      })),
    };
  }
  return {
    ...notes,
    evidence: Object.entries(notes).flatMap(([field, value]) =>
      (Array.isArray(value) ? value : [value]).map((_, index) => ({
        field,
        index,
        refs: [sources.turns[0].id],
        status: "current",
      })),
    ),
    archives: sources.turns.map((t: { id: string; order: number }) => ({
      id: t.id,
      label: "Evidence archive " + t.order,
      terms: ["evidence"],
    })),
  };
}
