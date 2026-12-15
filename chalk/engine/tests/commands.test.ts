import { expect, test } from "bun:test";
import { describeControls, matchCommand } from "../src/commands.ts";
import { FASTER, formatControl, parseLine, SLOWER } from "../src/ops.ts";

test("instant commands: plain words and filler", () => {
  expect(matchCommand("faster")).toEqual([
    { action: "speed", scope: "all", factor: FASTER },
  ]);
  expect(matchCommand("ok go a bit faster please!")).toEqual([
    { action: "speed", scope: "all", factor: FASTER },
  ]);
  expect(matchCommand("slow down")).toEqual([
    { action: "speed", scope: "all", factor: SLOWER },
  ]);
  expect(matchCommand("Normal speed")).toEqual([
    { action: "speed", scope: "all", set: 1 },
  ]);
  expect(matchCommand("stop")).toEqual([{ action: "stop" }]);
  expect(matchCommand("hold on")).toEqual([{ action: "stop" }]);
  expect(matchCommand("keep going")).toEqual([{ action: "resume" }]);
  expect(matchCommand("clear the board")).toEqual([{ action: "clear" }]);
});

test("instant commands: text and shapes speeds", () => {
  expect(matchCommand("text fast, shapes slow")).toEqual([
    { action: "speed", scope: "text", factor: FASTER },
    { action: "speed", scope: "shapes", factor: SLOWER },
  ]);
  expect(matchCommand("draw the shapes slower")).toEqual([
    { action: "speed", scope: "shapes", factor: SLOWER },
  ]);
  expect(matchCommand("faster text")).toEqual([
    { action: "speed", scope: "text", factor: FASTER },
  ]);
});

test("anything else goes to the model", () => {
  expect(matchCommand("draw a circle")).toBeUndefined();
  expect(matchCommand("clear the board and draw a moon")).toBeUndefined();
  expect(matchCommand("wait, make it red")).toBeUndefined();
  expect(matchCommand("text")).toBeUndefined();
  expect(matchCommand("please")).toBeUndefined();
  expect(matchCommand("")).toBeUndefined();
});

test("acknowledgements", () => {
  expect(describeControls(matchCommand("text fast, shapes slow") ?? [])).toBe(
    "Text faster. Shapes slower.",
  );
  expect(describeControls([{ action: "stop" }])).toBe("Paused.");
});

test("control lines in the language round-trip", () => {
  for (const line of [
    "speed faster",
    "speed text slower",
    "speed shapes 2",
    "speed normal",
    "stop",
    "resume",
  ]) {
    const p = parseLine(line);
    expect(p.kind).toBe("control");
    if (p.kind === "control") expect(formatControl(p.control)).toBe(line);
  }
  expect(parseLine("speed 9")).toEqual({
    kind: "control",
    control: { action: "speed", scope: "all", set: 4 },
  });
  expect(parseLine("speed zoom").kind).toBe("skip");
});
