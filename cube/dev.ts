// Runs the cube in the local scene host (tools/scene-host), without a sandbox:
//
//   bun run dev -- --fake-model              a scripted model: "left 2", "up", "turn", "jump", "blue", "reset"
//   OPENROUTER_API_KEY=... bun run dev       the model agent.json recommends, on OpenRouter
//   ... --model anthropic/claude-haiku-5.5   another model for the default alias
//   ... --allow-shell                       let the model run shell commands here
//
// Then open http://localhost:4760 (--port to change it). An entry point,
// not a library module.

import { SCENE_CHANGED, serveApp } from "@5d-tech/scene-loop";
import {
  type FakeModels,
  fakeModels,
  firstStep,
} from "@5d-tech/scene-loop/testing";
import type { JsonObject } from "@portal-protocol/core/v1";
import { serveSceneDemo } from "../tools/scene-host/serve.ts";
import { cube } from "./app.ts";

const fake = process.argv.includes("--fake-model");
const flag = (option: string) => {
  const at = process.argv.indexOf(option);
  return at === -1 ? undefined : process.argv[at + 1];
};

/** The last thing the person said, without the scene lines the loop adds. */
const lastUser = (messages: { role: string; content?: string | null }[]) =>
  String(
    [...messages]
      .reverse()
      .find(
        (message) =>
          message.role === "user" &&
          !String(message.content ?? "").startsWith(SCENE_CHANGED),
      )?.content ?? "",
  );

/** One tool call the scripted model makes. */
type FakeCall = { name: string; args: JsonObject };

/** A scripted model: words to tool calls. */
const FAKE: FakeModels = {
  complete: (_alias, messages) => {
    if (!firstStep(messages)) return "(A fake model.) Done.";
    // The person's words: the last line, after the scene the loop adds.
    const said = (lastUser(messages).split("\n").at(-1) ?? "").toLowerCase();
    const has = (word: string) => new RegExp(`\\b${word}\\b`, "u").test(said);
    const steps = Number(/\d+(\.\d+)?/u.exec(said)?.[0] ?? 1);
    const moves = {
      left: [-1, 0],
      right: [1, 0],
      up: [0, -1],
      back: [0, -1],
      down: [0, 1],
      forward: [0, 1],
    } as const;
    const colors = {
      red: "#e4572e",
      yellow: "#f3a712",
      green: "#29bf12",
      blue: "#2e86ab",
      purple: "#7b2cbf",
    };
    const calls: FakeCall[] = [];
    for (const [word, [dx, dz]] of Object.entries(moves))
      if (has(word))
        calls.push({
          name: "cube_move",
          args: { dx: dx * steps, dz: dz * steps },
        });
    for (const [word, color] of Object.entries(colors))
      if (has(word)) calls.push({ name: "cube_paint", args: { color } });
    if (has("turn")) calls.push({ name: "cube_turn", args: { degrees: 45 } });
    if (has("jump")) calls.push({ name: "cube_jump", args: {} });
    if (has("reset")) calls.push({ name: "cube_reset", args: {} });
    return calls.length > 0
      ? { calls }
      : "(A fake model.) Try left 2, up, turn, jump, blue or reset.";
  },
};

const options: Parameters<typeof serveApp>[1] = {
  manifestPath: new URL("agent.json", import.meta.url).pathname,
};
if (fake) options.models = fakeModels(FAKE);
// A shell runs on this machine, not in a sandbox: only when asked.
options.shell = process.argv.includes("--allow-shell");
const model = flag("--model");
if (model) options.modelAliases = { default: model };

const agent = await serveApp(cube, options);
const port = Number(flag("--port") ?? 4760);
await serveSceneDemo(agent, port, {
  placeholder: "Message the agent, or use the scene",
});
console.log(`cube on http://localhost:${port}`);
