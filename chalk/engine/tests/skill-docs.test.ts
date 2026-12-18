// The chalk skill teaches models what to send: every SVG example in it must
// draw on this engine with nothing skipped.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { anchorOf, placeOn } from "../src/anchor.ts";
import { Drawing } from "../src/drawing.ts";
import { ElementStream, parseElement } from "../src/svg.ts";

const skill = new URL("../../skills/chalk/", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, skill), "utf8");

/** What the engine skipped or couldn't do, for one block of elements. */
function problems(svg: string): string[] {
  const drawing = new Drawing();
  const stream = new ElementStream();
  const out: string[] = [];
  for (const raw of [...stream.push(svg), ...stream.end()]) {
    let stmt = parseElement(raw);
    if (stmt.t === "skip") out.push(`skipped: ${raw}`);
    // A mark pinned to the page, drawn as it would be on a 200 x 40 element.
    const anchor = stmt.t === "draw" ? anchorOf(stmt.el) : undefined;
    if (stmt.t === "draw" && anchor)
      stmt = {
        t: "draw",
        el: placeOn(stmt.el, anchor, { x: 0, y: 0, w: 200, h: 40 }).el,
      };
    const { note } = drawing.apply(stmt);
    if (note) out.push(note);
  }
  return out;
}

const svgBlocks = (md: string) =>
  [...md.matchAll(/```svg\n([\s\S]*?)```/g)].map((m) => m[1] ?? "");

test("the references' SVG examples draw with nothing skipped", () => {
  for (const file of [
    "references/svg-dialect.md",
    "references/drawing-craft.md",
  ]) {
    const blocks = svgBlocks(read(file));
    expect(blocks.length).toBeGreaterThan(0);
    // The element list shows attributes beside each element; draw the elements only.
    for (const block of blocks) {
      const elements = block
        .split("\n")
        .map((line) => line.replace(/(\/>|<\/text>)\s.*$/, "$1"))
        .join("\n");
      expect({ file, problems: problems(elements) }).toEqual({
        file,
        problems: [],
      });
    }
  }
});

test("SKILL.md's update_scene examples are valid JSON whose svg draws", () => {
  const md = read("SKILL.md");
  const blocks = [...md.matchAll(/```json\n([\s\S]*?)```/g)];
  expect(blocks.length).toBe(2);
  for (const [, json] of blocks) {
    const call = JSON.parse(json ?? "");
    expect(call.name).toBe("chalk");
    expect(problems(call.data.svg)).toEqual([]);
  }
});
