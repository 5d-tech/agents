// Runs the duet in the local scene host (tools/scene-host), without a sandbox:
//
//   bun run dev -- --fake-model              a scripted model
//   OPENROUTER_API_KEY=... bun run dev       the model agent.json recommends, on OpenRouter
//   ... --model anthropic/claude-haiku-5.5   another model for the default alias
//
// Then open http://localhost:4760 (--port to change it). An entry point,
// not a library module.

import { serveApp } from "@5d-tech/scene-loop";
import {
  type FakeModels,
  fakeModels,
  firstStep,
} from "@5d-tech/scene-loop/testing";
import { serveSceneDemo } from "../tools/scene-host/serve.ts";
import { duet } from "./app.ts";

const fake = process.argv.includes("--fake-model");
const flag = (option: string) => {
  const at = process.argv.indexOf(option);
  return at === -1 ? undefined : process.argv[at + 1];
};

/** A scripted model: whatever the person plays, it answers with the second
 * phrase of "Twinkle, Twinkle, Little Star". */
const FAKE: FakeModels = {
  complete: async (_alias, messages) => {
    await Bun.sleep(1_000);
    return firstStep(messages)
      ? {
          calls: [
            {
              name: "play",
              args: { notes: ["F4", "F4", "E4", "E4", "D4", "D4", "C4"] },
            },
          ],
        }
      : "";
  },
};

const options: Parameters<typeof serveApp>[1] = {
  manifestPath: new URL("agent.json", import.meta.url).pathname,
};
if (fake) options.models = fakeModels(FAKE);
const model = flag("--model");
if (model) options.modelAliases = { default: model };

const agent = await serveApp(duet, options);
const port = Number(flag("--port") ?? 4760);
await serveSceneDemo(agent, port, {
  placeholder: "Play the keys in the scene",
});
console.log(`duet on http://localhost:${port}`);
