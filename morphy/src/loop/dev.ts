// Runs morphy on @5d-tech/scene-loop in the SDK's local scene host:
//
//   bun run build:canvas
//   OPENROUTER_API_KEY=… bun src/loop/dev.ts            # http://localhost:4790
//   OPENROUTER_API_KEY=… bun src/loop/dev.ts --model anthropic/claude-haiku-5.5
//
// The designer runs on agent.json's `design` alias. An entry point, not a
// library module.

import { serveSceneDemo } from "../../../tools/scene-host/serve.ts";
import { startMorphy } from "./main.ts";

const flag = (option: string) => {
  const at = process.argv.indexOf(option);
  return at === -1 ? undefined : process.argv[at + 1];
};
const port = Number(flag("--port") ?? 4790);
// agent.json names no model for `default`: the platform picks one.
const model = flag("--model") ?? "anthropic/claude-haiku-5.5";

// The demo host cannot run a scene that reads files: no images here.
const { agent } = await startMorphy(process.env, { model, images: false });
await serveSceneDemo(agent, port, {
  placeholder: "Ask morphy for anything: it answers with an interface",
});
console.log(`morphy (scene-loop) on http://localhost:${port}`);
