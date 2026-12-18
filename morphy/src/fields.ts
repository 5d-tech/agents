// What the person typed, ticked and chose on a screen. These changes happen
// on the canvas without the agent, so the canvas sends the screen's field
// values as `state` input a moment after the last change. morphy handles
// that input itself, without the model (morphy.ts): it puts the values into
// its copy of the screen, so the outline and the saved screen have them, and
// records the save as a tool call. The input's echo stays in the log, so the
// canvas and a rebuilt server put the values back after replay. A state is
// applied only to the screen it was read from, matched by title.
//
// Shared by the server and the canvas, like ui-ops.ts.

import type { JsonValue } from "@portal-protocol/core/v1";
import { isRecord, readString } from "./ui-ops.ts";

/** The name of the canvas input that carries field values. */
export const STATE_INPUT = "state";

/** The elements whose values are kept. A control the canvas adds itself
 * (`data-local`, such as a table's filter box) is not in the server's copy,
 * so it is left out on both sides. */
export const FIELD_SELECTOR =
  "input:not([data-local]), select:not([data-local]), textarea:not([data-local])";

/** Input types whose values are not kept. */
const SKIPPED_TYPES = new Set([
  "button",
  "submit",
  "reset",
  "image",
  "file",
  "hidden",
  "password",
]);

/** The longest value kept for one field. */
const VALUE_CHARS = 2_000;

/** One field's value. `index` is its place among the screen's fields, used
 * when it has no id; `kind` must match for the value to apply. */
export type FieldValue = {
  index: number;
  id?: string;
  kind: string;
  value?: string;
  checked?: boolean;
};

/** The field values of one screen. */
export type FieldState = { screen: string; fields: FieldValue[] };

/** One field, as the server's and the canvas's documents expose it. */
export interface FieldControl {
  /** `input:<type>`, `select`, or `textarea`. */
  readonly kind: string;
  readonly id: string;
  /** Whether the value is kept at all. */
  readonly kept: boolean;
  check(on: boolean): void;
  fill(value: string): void;
}

/** The kind of a field, from its tag and type. */
export function fieldKind(tag: string, type: string | null): string {
  const lower = tag.toLowerCase();
  return lower === "input" ? `input:${(type || "text").toLowerCase()}` : lower;
}

/** Whether a field of this kind is kept. */
export function keptKind(kind: string): boolean {
  return !SKIPPED_TYPES.has(kind.replace(/^input:/, ""));
}

/** Whether a field of this kind has a checked state rather than a value. */
export function checkable(kind: string): boolean {
  return kind === "input:checkbox" || kind === "input:radio";
}

/** A value, cut to the longest kept. */
export function keptValue(value: string): string {
  return value.slice(0, VALUE_CHARS);
}

/** Puts values into fields: by id when the field has one, else by place
 * with a matching kind. Returns how many applied. */
export function applyFieldState(
  controls: readonly FieldControl[],
  fields: readonly FieldValue[],
): number {
  const byId = new Map(
    controls.flatMap((control) => (control.id ? [[control.id, control]] : [])),
  );
  let applied = 0;
  for (const field of fields) {
    const control =
      (field.id ? byId.get(field.id) : undefined) ?? controls[field.index];
    if (!control?.kept || control.kind !== field.kind) continue;
    if (field.checked !== undefined) control.check(field.checked);
    else if (field.value !== undefined) control.fill(field.value);
    applied += 1;
  }
  return applied;
}

/** A state from canvas input data, or undefined when it is not one. */
export function parseFieldState(data: JsonValue): FieldState | undefined {
  if (!isRecord(data)) return undefined;
  const screen = readString(data.screen);
  const entries = data.fields;
  if (screen === undefined || !Array.isArray(entries)) return undefined;
  const fields = entries.flatMap((entry): FieldValue[] => {
    if (!isRecord(entry)) return [];
    const kind = readString(entry.kind);
    if (!Number.isInteger(entry.index) || kind === undefined) return [];
    const field: FieldValue = { index: Number(entry.index), kind };
    const id = readString(entry.id);
    const value = readString(entry.value);
    if (id) field.id = id;
    if (value !== undefined) field.value = keptValue(value);
    if (entry.checked === true || entry.checked === false)
      field.checked = entry.checked;
    return [field];
  });
  return { screen, fields };
}
