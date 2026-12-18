// Runs the assistant in the local scene host (tools/scene-host), without a sandbox:
//
//   bun run dev -- --fake-model              a scripted model
//   OPENROUTER_API_KEY=... bun run dev       the model agent.json recommends, on OpenRouter
//   ... --model anthropic/claude-haiku-5.5   another model for the default alias
//
// Then open http://localhost:4760 (--port to change it). An entry point,
// not a library module.

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SCENE_CHANGED, serveApp } from "@5d-tech/scene-loop";
import { type FakeModels, fakeModels } from "@5d-tech/scene-loop/testing";
import { serveSceneDemo } from "../tools/scene-host/serve.ts";
import { createAssistant, localTime } from "./app.ts";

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

/** A scripted model: reminders read by their minutes, a fixed briefing. */
const FAKE: FakeModels = {
  complete: (alias, messages) => {
    const system = String(messages[0]?.content ?? "");
    if (alias === "fast" && system.startsWith("Read a reminder")) {
      const input = lastUser(messages);
      const minutes = Number(/(\d+)\s*min/u.exec(input)?.[1] ?? 1);
      return JSON.stringify({
        text:
          /"reminder":"(?:remind me to )?([^"]*)"/u.exec(input)?.[1] ?? input,
        at: localTime(Date.now() + minutes * 60_000),
      });
    }
    if (alias === "fast")
      return "(A fake briefing.) Your open to-dos are in the list below.";
    return slowly(
      `(A fake model.) You asked: "${lastUser(messages).split("\n").at(-1)}".`,
    );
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

const agent = await serveApp(
  createAssistant({
    stateFile: join(mkdtempSync(join(tmpdir(), "assistant-")), "state.json"),
  }),
  options,
);
const port = Number(flag("--port") ?? 4760);
await serveSceneDemo(agent, port, {
  placeholder: "Message the agent, or use the scene",
});
console.log(`assistant on http://localhost:${port}`);
