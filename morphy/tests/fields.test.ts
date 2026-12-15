// How field values find their fields: by id first, else by place when the
// kind matches; fields that are not kept are never filled.

import { describe, expect, test } from "bun:test";
import {
  applyFieldState,
  type FieldControl,
  parseFieldState,
} from "../src/fields.ts";

/** A field that records what was put into it. */
function control(kind: string, id = "", kept = true) {
  const got: string[] = [];
  const field: FieldControl = {
    kind,
    id,
    kept,
    check: (on) => got.push(on ? "checked" : "unchecked"),
    fill: (value) => got.push(value),
  };
  return { field, got };
}

describe("field values", () => {
  test("match by id, else by place and kind", () => {
    const named = control("input:text", "note");
    const first = control("input:checkbox");
    const second = control("select");
    const secret = control("input:password", "", false);
    const applied = applyFieldState(
      [first.field, named.field, second.field, secret.field],
      [
        // Moved: found by its id, not its old place.
        { index: 0, id: "note", kind: "input:text", value: "hello" },
        { index: 0, kind: "input:checkbox", checked: true },
        // The field at this place is another kind now: skipped.
        { index: 2, kind: "input:text", value: "stale" },
        { index: 3, kind: "input:password", value: "never" },
      ],
    );
    expect(applied).toBe(2);
    expect(named.got).toEqual(["hello"]);
    expect(first.got).toEqual(["checked"]);
    expect(second.got).toEqual([]);
    expect(secret.got).toEqual([]);
  });

  test("parse what the canvas sends, and nothing else", () => {
    expect(
      parseFieldState({
        screen: "Routine",
        fields: [
          { index: 1, kind: "input:checkbox", checked: true },
          { index: "x", kind: "input:text" },
          { index: 2, kind: "textarea", value: "x".repeat(3_000) },
        ],
      })?.fields.map((field) => [field.index, field.value?.length]),
    ).toEqual([
      [1, undefined],
      [2, 2_000],
    ]);
    expect(parseFieldState("nothing")).toBeUndefined();
    expect(parseFieldState({ screen: "Routine" })).toBeUndefined();
  });
});
