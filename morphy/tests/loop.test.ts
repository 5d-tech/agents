// morphy on @5d-tech/scene-loop (src/loop/): the canvas, image search and
// saved screens as modules, driven with scripted models.

import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type FakeReply,
  firstStep,
  testApp,
} from "@5d-tech/scene-loop/testing";
import type { JsonValue } from "@portal-protocol/core/v1";
import { type DesignAsk, Designer } from "../src/designer.ts";
import { createMorphy, loopSystem } from "../src/loop/app.ts";

const SYSTEM = `You are morphy.

## How to work
Call \`draw\`, then \`patch\`. Search with \`web_search\` and \`find_images\`.
6. **While the designer draws, reply.** Say what the screen shows.
7. **Use \`toast\`**.

## Memory
Use \`zoom\`.

## Saved screens
Use \`saved_screens\` and \`open_screen\`.`;

/** A designer whose answers are scripted, streamed in two pieces. */
function designer(answers: string[], asked: string[] = []) {
  const ask: DesignAsk = async (_system, user, _signal, onText) => {
    asked.push(user);
    const answer = answers.shift() ?? "";
    onText?.(answer.slice(0, Math.floor(answer.length / 2)));
    onText?.(answer);
    return answer;
  };
  return new Designer("DESIGN.md", ask, { partMs: 0, partBytes: 0 });
}

/** The operations the canvas would apply now, in order. */
function ops(t: { family(name: string): ReadonlyMap<string, JsonValue> }) {
  return [...t.family("canvas.op")]
    .filter(([, op]) => op !== null)
    .sort(([a], [b]) => Number(a) - Number(b))
    .map(([, op]) => op);
}

const morphy = (options: Partial<Parameters<typeof createMorphy>[0]> = {}) =>
  createMorphy({
    html: "<!doctype html><html lang='en'></html>",
    system: SYSTEM,
    designer: designer([]),
    stateRoot: mkdtempSync(join(tmpdir(), "morphy-loop-")),
    fetcher: async () => new Response("no network in tests", { status: 503 }),
    ...options,
  });

test("the instructions keep the canvas sections, with this morphy's tool names", () => {
  const system = loopSystem(SYSTEM);
  expect(system).toContain("`canvas_draw`, then `canvas_patch`");
  expect(system).toContain("`images_find`");
  expect(system).toContain("`saved_list` and `saved_open`");
  expect(system).toContain("web search (`show_tools`, then `use_tool`)");
  expect(system).not.toContain("## Memory");
  expect(system).toContain("## Apps that keep data");
  // A reply after draw would describe a screen that is not there yet.
  expect(system).toContain("6. **Then stop.**");
  expect(system).not.toContain("While the designer draws");
});

test("draw: the designer's screen streams onto the canvas, then is saved; the model is not waited for", async () => {
  const asked: string[] = [];
  const t = await testApp(
    morphy({
      designer: designer(
        [
          '{"pattern":"timeline","mood":"sunset"}\n<div id="plan"><h1 id="title">Lisbon</h1><p id="day-1">Alfama</p></div>',
        ],
        asked,
      ),
    }),
    {
      models: {
        complete: (_alias, messages): FakeReply =>
          firstStep(messages)
            ? {
                calls: [
                  {
                    name: "canvas_draw",
                    args: { title: "Lisbon", brief: "Three days." },
                  },
                ],
              }
            : "A Lisbon plan is on its way.",
      },
    },
  );
  await t.send("canvas.say", { text: "Plan three days in Lisbon" });
  expect(t.said()).toEqual(["A Lisbon plan is on its way."]);
  // The screen arrived in parts: the first a screen, the rest parts.
  const shown = ops(t);
  expect(shown[0]).toMatchObject({
    op: "screen",
    title: "Lisbon",
    pattern: "timeline",
  });
  expect(shown.at(-1)).toMatchObject({ op: "part" });
  expect(String(t.view("canvas.screen"))).toContain("Lisbon");
  expect(asked[0]).toContain("Brief:\nThree days.");
  // Saved under its title, and listed for the model.
  expect(await t.send("saved.list")).toMatchObject([{ title: "Lisbon" }]);
});

test("patch is checked against the screen; the model reads the outline as it changes", async () => {
  const t = await testApp(
    morphy({
      designer: designer([
        '{"pattern":"dashboard"}\n<div id="board"><span id="count">1</span></div>',
      ]),
    }),
    {
      models: {
        complete: (_alias, messages): FakeReply => {
          if (firstStep(messages))
            return {
              calls: [
                {
                  name: "canvas_patch",
                  args: { ops: [{ op: "text", target: "count", text: "2" }] },
                },
              ],
            };
          return "Done.";
        },
      },
    },
  );
  await t.send("canvas.draw", { title: "Board", brief: "A counter." });
  await t.send("canvas.say", { text: "Make it two" });
  expect(ops(t).at(-1)).toEqual({ op: "text", target: "count", text: "2" });
  const second = t.completions()[1];
  expect(String(second?.messages.at(-1)?.content)).toContain(
    "Since your last step, the scene changed",
  );
  await expect(
    t.send("canvas.patch", {
      ops: [{ op: "text", target: "nope", text: "x" }],
    }),
  ).rejects.toThrow("There is no #nope");
});

test("field values are code: kept on the screen, with no model call", async () => {
  const t = await testApp(
    morphy({
      designer: designer([
        '{"pattern":"custom"}\n<form id="f"><input id="name" type="text"></form>',
      ]),
    }),
  );
  await t.send("canvas.draw", { title: "Form", brief: "A name field." });
  await t.send("canvas.state", {
    screen: "Form",
    fields: [{ index: 0, id: "name", kind: "input:text", value: "Ada" }],
  });
  expect(String(t.view("canvas.screen"))).toContain("Ada");
  expect(t.completions()).toEqual([]);
});

test("a button press is a turn; a failed drawing tells the model and the person", async () => {
  const t = await testApp(morphy({ designer: designer(["not a screen"]) }), {
    models: { complete: () => "On it." },
  });
  await t.send("canvas.action", { action: "next", value: "2" });
  expect(t.turns()).toEqual([
    'The person used `next` on the canvas, with {"value":"2"}. Answer on the canvas.',
  ]);
  await t.send("canvas.draw", { title: "Broken", brief: "x" });
  expect(t.notes().at(-1)).toContain('The screen "Broken" could not be drawn');
  expect(t.cues("canvas.toast")).toHaveLength(1);
  // A new draw is allowed again.
  await expect(
    t.send("canvas.draw", { title: "Again", brief: "x" }),
  ).resolves.toContain("drawing");
});

test("a saved screen opens again on the canvas, through the canvas's own event", async () => {
  const stateRoot = mkdtempSync(join(tmpdir(), "morphy-loop-"));
  const first = await testApp(
    morphy({
      stateRoot,
      designer: designer([
        '{"pattern":"steps"}\n<ol id="steps"><li>One</li></ol>',
      ]),
    }),
  );
  await first.send("canvas.draw", { title: "Routine", brief: "Steps." });
  await first.idle();
  // Another chat, later: the screen is opened from the saved ones.
  const later = await testApp(morphy({ stateRoot }));
  expect(await later.send("saved.open", { title: "Routine" })).toBe(
    'Opened "Routine".',
  );
  await later.idle();
  expect(ops(later)[0]).toMatchObject({ op: "screen", title: "Routine" });
});

test("an app's data: the screen's script saves it with no model call; the model reads it and changes it without a redraw", async () => {
  const stateRoot = mkdtempSync(join(tmpdir(), "morphy-loop-"));
  const t = await testApp(
    morphy({
      stateRoot,
      designer: designer([
        '{"pattern":"custom"}\n<h2 id="title">Today</h2><script type="application/json" id="app-data">{ "tasks": [] }</script><div id="tasks"></div>',
      ]),
    }),
    {
      models: {
        complete: (_alias, messages): FakeReply =>
          firstStep(messages)
            ? {
                calls: [
                  {
                    name: "canvas_data",
                    args: {
                      data: '{"tasks":[{"id":"a","text":"Milk"},{"id":"b","text":"Call the bank"}]}',
                    },
                  },
                ],
              }
            : "Added.",
      },
    },
  );
  await t.send("canvas.draw", { title: "Today", brief: "A to-do list." });
  await t.idle();
  expect(t.view("canvas.data")).toEqual({
    screen: "Today",
    data: { tasks: [] },
  });

  // The person adds a task on the screen: code, no model.
  await t.send("canvas.data", {
    screen: "Today",
    data: '{"tasks":[{"id":"a","text":"Milk"}]}',
  });
  expect(t.completions()).toEqual([]);
  expect(t.view("canvas.data")).toEqual({
    screen: "Today",
    data: { tasks: [{ id: "a", text: "Milk" }] },
  });
  // Not part of the outline: the model reads it on its own.
  expect(String(t.view("canvas.screen"))).not.toContain("Milk");

  // A save from a screen that is gone changes nothing.
  await t.send("canvas.data", { screen: "Old", data: '{"tasks":[]}' });
  expect(t.view("canvas.data")).toMatchObject({
    data: { tasks: [{ id: "a" }] },
  });

  // The model reads the data, and changes it with a tool, not a drawing.
  await t.send("canvas.say", { text: "Add call the bank" });
  expect(String(t.completions()[0]?.messages.at(-1)?.content)).toContain(
    '<canvas_data>\n{"tasks":[{"id":"a","text":"Milk"}]}',
  );
  expect(t.view("canvas.data")).toMatchObject({
    data: { tasks: [{ id: "a" }, { id: "b", text: "Call the bank" }] },
  });
  // One screen was drawn, ever.
  expect(
    ops(t).filter((op) => JSON.stringify(op).startsWith('{"op":"screen"')),
  ).toHaveLength(1);

  // Saved with the screen: another chat opens it with the data.
  const later = await testApp(morphy({ stateRoot }));
  await later.send("saved.open", { title: "Today" });
  await later.idle();
  expect(later.view("canvas.data")).toMatchObject({
    screen: "Today",
    data: { tasks: [{ id: "a" }, { id: "b" }] },
  });
});

test("data on a screen that keeps none is refused", async () => {
  const t = await testApp(
    morphy({
      designer: designer(['{"pattern":"custom"}\n<p id="hi">Hi</p>']),
    }),
  );
  await t.send("canvas.draw", { title: "Hi", brief: "Hello." });
  await t.idle();
  expect(t.view("canvas.data")).toBeNull();
  await expect(t.send("canvas.data", { data: "{}" })).rejects.toThrow(
    "keeps no data",
  );
  await expect(t.send("canvas.data", { data: "{nope" })).rejects.toThrow(
    "not JSON",
  );
});

test("a drawn screen's image is fetched once as it streams in, waits as a placeholder, then reads the session's file", async () => {
  const fetched: string[] = [];
  const png = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0,
  ]);
  const t = await testApp(
    morphy({
      designer: designer([
        '{"pattern":"custom"}\n<h1 id="t">Cat</h1><img id="cat" src="https://images.example.com/cat.jpg" alt="A cat">',
      ]),
      fetcher: async (url) => {
        fetched.push(url);
        return new Response(png, { headers: { "content-type": "image/png" } });
      },
    }),
  );
  await t.send("canvas.draw", { title: "Cat", brief: "A cat." });
  await t.idle();
  // The last part points at the published file; the URL is kept beside it.
  expect(JSON.stringify(ops(t).at(-1))).toContain('src=\\"files/images/');
  expect(JSON.stringify(ops(t).at(-1))).toContain(
    'data-src=\\"https://images.example.com/cat.jpg\\"',
  );
  expect(t.notes()).toEqual([]);
  // The canvas has no network: no part ever names the web address as src.
  expect(JSON.stringify(ops(t))).not.toMatch(/ src=\\"https:/u);
  expect(JSON.stringify(ops(t)[1])).toContain("data-loading");
  expect(fetched).toEqual(["https://images.example.com/cat.jpg"]);
});
