// The board component's wiring and its built file (no browser needed).
import { expect, test } from "bun:test";
import { buildEmbed, OUT } from "../scripts/build-embed.ts";
import {
  type ChalkData,
  promptWords,
  readChalkData,
  type SceneEventLike,
  wire,
} from "../src/embed/attach.ts";
import type { JsonValue } from "../src/json.ts";

test("chalk data is read defensively", () => {
  expect(
    readChalkData({ svg: "<circle/>", open: "large", at: "left" }),
  ).toEqual({ svg: "<circle/>", open: "large", at: "left" });
  expect(readChalkData("<circle/>")).toEqual({ svg: "<circle/>" });
  expect(
    readChalkData({ open: "huge", at: "top", fix: "yes", svg: 3 }),
  ).toEqual({});
  expect(readChalkData({ open: "closed", fix: true })).toEqual({
    open: "closed",
    fix: true,
  });
  expect(readChalkData({ svg: "", surface: "clear" })).toEqual({
    svg: "",
    surface: "clear",
  });
  expect(readChalkData({ surface: "purple" })).toEqual({});
  expect(readChalkData(null)).toBeUndefined();
  expect(readChalkData([1])).toBeUndefined();
});

test("the person's words come from a prompt echo, and only from one", () => {
  const echo = (content: JsonValue): SceneEventLike => ({
    payload: { type: "echoCommand", command: { type: "prompt", content } },
  });
  expect(
    promptWords(
      echo([
        { type: "text", text: " faster " },
        { type: "image", data: "…" },
      ]),
    ),
  ).toBe("faster");
  expect(promptWords(echo("faster"))).toBeUndefined();
  expect(
    promptWords({
      payload: { type: "echoCommand", command: { type: "custom" } },
    }),
  ).toBeUndefined();
  expect(promptWords({ payload: { type: "turnStart" } })).toBeUndefined();
});

test("the wiring: chalk events draw, a scene's own sends don't, a replayed command replays, and the turn moves the cursor", () => {
  let handler: ((e: SceneEventLike, replay: boolean) => void) | undefined;
  const scene = {
    onEvent(fn: (e: SceneEventLike, replay: boolean) => void) {
      handler = fn;
    },
  };
  const got: string[] = [];
  wire(scene, {
    chalk: (data: ChalkData, replay) =>
      got.push(`chalk ${data.svg ?? ""} ${data.open ?? ""} ${replay}`),
    thinking: (on) => got.push(`thinking ${on}`),
    command(text, replay) {
      got.push(`command ${text} ${replay}`);
      return true;
    },
  });
  const emit = (
    payload: SceneEventLike["payload"],
    replay = false,
    commandId?: string,
  ) => handler?.({ payload, commandId }, replay);
  emit(
    { type: "custom", name: "chalk", data: { svg: "<a/>", open: "full" } },
    true,
  );
  emit({ type: "custom", name: "chalk", data: { svg: "<b/>" } }, false, "c1");
  emit({ type: "custom", name: "other", data: { svg: "<c/>" } });
  emit({
    type: "echoCommand",
    command: { type: "prompt", content: [{ type: "text", text: "stop" }] },
  });
  emit({
    type: "echoCommand",
    command: {
      type: "prompt",
      content: [{ type: "text", text: "draw a cat" }],
    },
  });
  emit({ type: "turnStart" }, true);
  emit(
    {
      type: "echoCommand",
      command: { type: "prompt", content: [{ type: "text", text: "clear" }] },
    },
    true,
  );
  emit(
    {
      type: "echoCommand",
      command: {
        type: "prompt",
        content: [{ type: "text", text: "draw a cat" }],
      },
    },
    true,
  );
  emit({ type: "turnStart" });
  emit({ type: "turnEnd" });
  expect(got).toEqual([
    "chalk <a/> full true",
    "command stop false",
    "thinking true",
    "thinking true",
    "command clear true",
    "thinking true",
    "thinking false",
  ]);
});

test("the skill's chalk.js is built from this engine", async () => {
  const fresh = await buildEmbed();
  const shipped = await Bun.file(OUT).text();
  expect(shipped === fresh).toBe(true);
  expect(shipped.length).toBeLessThan(80 * 1024);
});
