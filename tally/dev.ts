// Runs the tally in the local scene host (tools/scene-host), without a sandbox:
//
//   bun run dev -- --fake-model              a scripted model
//   OPENROUTER_API_KEY=... bun run dev       the model agent.json recommends, on OpenRouter
//   ... --model anthropic/claude-haiku-5.5   another model for the default alias
//   ... --allow-shell                       let the model run shell commands here
//
// Then open http://localhost:4760 (--port to change it). An entry point,
// not a library module.

import { SCENE_CHANGED, serveApp } from "@5d-tech/scene-loop";
import { type FakeModels, fakeModels } from "@5d-tech/scene-loop/testing";
import { serveSceneDemo } from "../tools/scene-host/serve.ts";
import { tally } from "./app.ts";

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

/** A slow answer, so the scene's buttons can be tried while it "thinks". */
const slowly = async (text: string) => {
  await Bun.sleep(2_000);
  return text;
};

/** A scripted model: it says what it was asked. */
const FAKE: FakeModels = {
  complete: (_alias, messages) =>
    slowly(
      `(A fake model.) ${String(messages[0]?.content ?? "")
        .split("\n")
        .at(-1)} You asked: "${lastUser(messages)}".`,
    ),
};

const options: Parameters<typeof serveApp>[1] = {
  manifestPath: new URL("agent.json", import.meta.url).pathname,
};
if (fake) options.models = fakeModels(FAKE);
// A shell runs on this machine, not in a sandbox: only when asked.
options.shell = process.argv.includes("--allow-shell");
const model = flag("--model");
if (model) options.modelAliases = { default: model };

const agent = await serveApp(tally, options);
const port = Number(flag("--port") ?? 4760);
await serveSceneDemo(agent, port, {
  placeholder: "Message the agent, or use the scene",
});
console.log(`tally on http://localhost:${port}`);
