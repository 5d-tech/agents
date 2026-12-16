// A to-do list scene with an assistant: the smallest scene app. Adding and
// ticking items are calls (code, answered at once, never the model); the
// list is a slot the scene draws from; "ask" is a question for the model,
// who reads the list and hears what changed. Copy it to start a scene app.
// Build: `bun run build:scene`.

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  connectPiRuntime,
  createAxeAgent,
  defineCall,
  modelFacts,
  sceneApp,
  streamRetry,
} from "@5d-tech/agent-core/pi";
import { type Static, Type } from "@earendil-works/pi-ai";

const Todo = Type.Object({ text: Type.String(), done: Type.Boolean() });
type Todo = Static<typeof Todo>;

const HTML = `<!doctype html>
<html><head><meta charset="utf-8"><title>To do</title>
<style>body{font:15px system-ui;margin:16px} .done{text-decoration:line-through;opacity:.6}</style>
</head><body>
<ul id="list"></ul>
<input id="item" placeholder="Add an item"> <button id="add">Add</button>
<p><input id="question" placeholder="Ask about the list"> <button id="ask">Ask</button></p>
<p id="answer"></p>
<script>
  const $ = (id) => document.getElementById(id);
  // The list is a slot: drawn now, and again whenever the agent sets it.
  kit.slot("todos", (todos) => {
    $("list").replaceChildren(...todos.map((todo, index) => {
      const li = document.createElement("li");
      li.textContent = todo.text;
      li.className = todo.done ? "done" : "";
      li.onclick = () => kit.call("todo.toggle", { index });
      return li;
    }));
  });
  $("add").onclick = async () => {
    await kit.call("todo.add", { text: $("item").value });
    $("item").value = "";
  };
  $("ask").onclick = () => kit.ask("ask", { question: $("question").value });
  kit.onBusy((busy) => { if (busy) $("answer").textContent = "Thinking…"; });
  kit.onEvent((event) => {
    const p = event.payload;
    if (p.type === "messageEnd")
      $("answer").textContent = p.content.map((b) => b.text ?? "").join("");
  });
</script>
</body></html>`;

export async function createAgent(env = process.env) {
  // One list for the process; a real agent keeps it on disk.
  let todos: Todo[] = [];
  return createAxeAgent({
    name: "todo",
    description: "A to-do list with an assistant.",
    runtime: await connectPiRuntime(env),
    systemPrompt: "You help the person with their to-do list. Be brief.",
    cwd: process.cwd(),
    agentDir: mkdtempSync(join(tmpdir(), "todo-")),
    serverTools: ["scene_view"],
    modules: [
      modelFacts(),
      streamRetry(),
      {
        name: "todos",
        // The list as it is now, in every turn's system prompt.
        session: () => ({
          extensions: [
            {
              name: "todos-in-prompt",
              factory: (pi) => {
                pi.on("before_agent_start", (event) => {
                  event.systemPromptOptions.sections.todos = `# The list\n${JSON.stringify(todos)}`;
                });
              },
            },
          ],
        }),
      },
      sceneApp({
        title: "To do",
        html: HTML,
        sync: (kit) => kit.set("todos", todos),
        slots: { todos: { data: Type.Array(Todo) } },
        asks: {
          ask: {
            description: "A question about the list.",
            data: Type.Object({ question: Type.String() }),
          },
        },
        calls: {
          "todo.add": defineCall({
            description: "Adds an item.",
            args: Type.Object({ text: Type.String({ minLength: 1 }) }),
            result: Type.Array(Todo),
            tool: true,
            run: (args, kit) => {
              todos = [...todos, { text: args.text, done: false }];
              kit.set("todos", todos);
              kit.note(`Added "${args.text}".`);
              return todos;
            },
          }),
          "todo.toggle": defineCall({
            description: "Ticks an item, or unticks it.",
            args: Type.Object({ index: Type.Integer({ minimum: 0 }) }),
            result: Type.Array(Todo),
            run: (args, kit) => {
              const todo = todos[args.index];
              if (!todo) throw new Error("there is no such item");
              todos = todos.map((item, index) =>
                index === args.index ? { ...item, done: !item.done } : item,
              );
              kit.set("todos", todos);
              kit.note(`${todo.done ? "Unticked" : "Ticked"} "${todo.text}".`);
              return todos;
            },
          }),
        },
      }),
    ],
  });
}

if (import.meta.main) {
  const agent = await createAgent();
  Bun.serve({
    hostname: process.env.HOST,
    port: Number(process.env.PORT ?? 8080),
    fetch: agent.fetch,
    idleTimeout: 255,
  });
}
