// Runs triage in the local scene host (tools/scene-host), without a sandbox:
//
//   bun run dev -- --fake-model              a scripted model, and a router that decides by keywords
//   OPENROUTER_API_KEY=... bun run dev       the model agent.json recommends, on OpenRouter
//   ... --model anthropic/claude-haiku-5.5   another model for the default alias
//   ... --decide-with default              let an llm alias stand in for Jev (off the platform broker)
//
// Then open http://localhost:4760 (--port to change it). An entry point,
// not a library module.

import { SCENE_CHANGED, serveApp } from "@5d-tech/scene-loop";
import {
  type FakeDecisions,
  type FakeModels,
  fakeModels,
} from "@5d-tech/scene-loop/testing";
import { serveSceneDemo } from "../tools/scene-host/serve.ts";
import { createTriage } from "./app.ts";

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

/** A scripted model, and a router that decides by keywords. */
const FAKE: FakeModels = {
  decide: (_alias, state, questions): FakeDecisions => {
    const input = (
      /Input: (.*)$/mu.exec(String(state))?.[1] ?? ""
    ).toLowerCase();
    const which = questions.todo;
    if (which?.type === "choice") {
      // The open to-do that shares the most words with the input.
      const words = new Set(input.split(/\W+/u));
      const scored = Object.entries(which.criteria).map(([id, text]) => ({
        id,
        score: text
          .toLowerCase()
          .split(/\W+/u)
          .filter((word) => word.length > 2 && words.has(word)).length,
      }));
      const best = scored.sort((a, b) => b.score - a.score)[0];
      return {
        todo: {
          choice: best?.id ?? "",
          probability: best && best.score > 0 ? 0.9 : 0.2,
        },
      };
    }
    const kind = input.endsWith("?")
      ? "chat"
      : /^(done|finished|did|got)\b/u.test(input)
        ? "done"
        : "todo";
    return {
      kind: { choice: kind, probability: 0.9 },
      urgent: /urgent|now|asap/u.test(input) ? 3 : 0,
    };
  },
  complete: (_alias, messages) =>
    slowly(
      `(A fake model.) You asked: "${lastUser(messages).split("\n").at(-1)}".`,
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
const decideWith = flag("--decide-with");
if (decideWith) options.decideWith = decideWith;

const agent = await serveApp(createTriage(), options);
const port = Number(flag("--port") ?? 4760);
await serveSceneDemo(agent, port, {
  placeholder: "Type a to-do, “done with …”, or a question",
});
console.log(`triage on http://localhost:${port}`);
