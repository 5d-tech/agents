// A personal assistant as a scene app. Code owns the state: to-dos,
// reminders and the morning briefing. Models are used only where judgment
// is needed:
//   - "fast" (a worker, in a task) reads a reminder's time and writes the
//     briefing;
//   - "default" is the conversation, which sees everything in its context
//     and changes it with the same events the scene sends, as tools.
// Reminders fire from timers derived from state, so a restart, an edit and
// a new reminder need no scheduling code. The calendar comes from the
// runtime's tools when the person connected one.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { defineWorker, mismatch, sceneApp } from "@5d-tech/scene-loop";
import { parseJsonText } from "@portal-protocol/core/v1";
import { type Static, Type } from "typebox";
import scene from "./scene.html" with { type: "text" };

// Bun imports the file as text; its types call every .html a bundle.
const HTML = String(scene);

const Todo = Type.Object({
  id: Type.String(),
  text: Type.String(),
  done: Type.Boolean(),
});
const Reminder = Type.Object({
  id: Type.String(),
  text: Type.String(),
  /** ISO 8601. */
  at: Type.String(),
});
const AssistantState = Type.Object({
  todos: Type.Array(Todo),
  reminders: Type.Array(Reminder),
  briefing: Type.Union([Type.String(), Type.Null()]),
  answer: Type.Union([Type.String(), Type.Null()]),
});
type AssistantState = Static<typeof AssistantState>;

const empty = (): AssistantState => ({
  todos: [],
  reminders: [],
  briefing: null,
  answer: null,
});

/** The state file, or an empty state when there is none or it is broken. */
function load(path: string | undefined): AssistantState {
  if (path === undefined) return empty();
  let value: ReturnType<typeof parseJsonText>;
  try {
    value = parseJsonText(readFileSync(path, "utf8"));
  } catch {
    return empty();
  }
  if (value === undefined || mismatch(AssistantState, value) !== undefined)
    return empty();
  // SAFETY: `value` matched the state's schema just above.
  return value as AssistantState;
}

function save(path: string | undefined, state: AssistantState): void {
  if (path === undefined) return;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(state, null, 2));
}

/** A time as the person reads it: local, with its offset. */
export function localTime(ms: number): string {
  const date = new Date(ms);
  const offset = -date.getTimezoneOffset();
  const pad = (n: number) => String(Math.floor(Math.abs(n))).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}${offset >= 0 ? "+" : "-"}${pad(offset / 60)}:${pad(offset % 60)}`;
}

const readTime = defineWorker({
  model: "fast",
  system:
    "Read a reminder the person typed. Give what to remind them of (short, without the time words) and when, as an ISO 8601 time with the offset that `now` has. A time with no day is the next time it comes.",
  result: Type.Object({ text: Type.String(), at: Type.String() }),
});

const writeBriefing = defineWorker({
  model: "fast",
  system:
    "Write the person's morning briefing: at most three short lines of plain text, from their calendar (when given), open to-dos and today's reminders. Lead with what matters most today.",
});

export type AssistantOptions = {
  /** Where the state is kept; default: in memory only. */
  stateFile?: string;
  /** The time now; tests pass their clock. */
  now?: () => number;
};

export function createAssistant(options: AssistantOptions = {}) {
  const now = options.now ?? Date.now;
  const open = (state: AssistantState) =>
    state.todos.filter((todo) => !todo.done);

  return sceneApp({
    title: "Assistant",
    description:
      "A personal assistant: to-dos, reminders, a morning briefing, and a chat that sees them.",
    html: HTML,

    state: {
      app: {
        load: () => load(options.stateFile),
        save: (state) => save(options.stateFile, state),
      },
    },

    views: {
      todos: { of: ({ app }) => open(app) },
      reminders: {
        of: ({ app }) =>
          [...app.reminders].sort((a, b) => a.at.localeCompare(b.at)),
      },
      briefing: { of: ({ app }) => app.briefing },
      answer: { of: ({ app }) => app.answer },
    },

    // Worked out again after every event: a reminder added, edited or gone
    // changes its timer, with no scheduling code.
    timers: {
      "reminder.due": ({ app }) =>
        app.reminders.map((reminder) => ({
          at: reminder.at,
          args: { id: reminder.id },
        })),
      "briefing.refresh": () => [{ daily: "07:30" }],
    },

    events: (on) => ({
      // ── To-dos: the scene and the model ─────────────────────────────
      "todo.add": on({
        description: "Adds a to-do.",
        args: Type.Object({ text: Type.String({ minLength: 1 }) }),
        run: ({ args, app, origin }, loop) => {
          const todo = { id: loop.id, text: args.text, done: false };
          app.todos.push(todo);
          if (origin !== "tool") loop.note(`Added the to-do "${args.text}".`);
          return todo;
        },
      }),
      "todo.done": on({
        description: "Ticks off a to-do, by its id.",
        args: Type.Object({ id: Type.String() }),
        run: ({ args, app, origin }, loop) => {
          const todo = app.todos.find((item) => item.id === args.id);
          if (!todo) throw new Error("there is no such to-do");
          todo.done = true;
          if (origin !== "tool") loop.note(`Ticked off "${todo.text}".`);
        },
      }),
      "todo.remove": on({
        args: Type.Object({ id: Type.String() }),
        run: ({ args, app }) => {
          app.todos = app.todos.filter((todo) => todo.id !== args.id);
        },
      }),

      // ── Reminders ───────────────────────────────────────────────────
      // Free text from the scene: a worker reads the time, in a task, and
      // the task raises reminder.add.
      "reminder.read": on({
        args: Type.Object({ text: Type.String({ minLength: 1 }) }),
        run: ({ args }, loop) => {
          loop.task("Reading the time", async (task) => {
            const reminder = await task.run(readTime, {
              reminder: args.text,
              now: localTime(now()),
            });
            await task.emit("reminder.add", reminder);
          });
        },
      }),
      "reminder.add": on({
        description:
          "Sets a reminder: what, and when as an ISO 8601 time with the person's offset.",
        args: Type.Object({
          text: Type.String({ minLength: 1 }),
          at: Type.String(),
        }),
        run: ({ args, app, origin }, loop) => {
          if (Number.isNaN(new Date(args.at).getTime()))
            throw new Error(`"${args.at}" is not a time`);
          const reminder = { id: loop.id, text: args.text, at: args.at };
          app.reminders.push(reminder);
          if (origin !== "tool")
            loop.note(`Set a reminder: "${args.text}" at ${args.at}.`);
          return reminder;
        },
      }),
      "reminder.remove": on({
        args: Type.Object({ id: Type.String() }),
        run: ({ args, app }) => {
          app.reminders = app.reminders.filter((item) => item.id !== args.id);
        },
      }),
      "reminder.due": on({
        internal: true,
        args: Type.Object({ id: Type.String() }),
        run: ({ args, app }, loop) => {
          const reminder = app.reminders.find((item) => item.id === args.id);
          if (!reminder) return;
          app.reminders = app.reminders.filter((item) => item !== reminder);
          loop.cue("chime", { text: reminder.text }, { to: "all" });
          loop.note(`The reminder "${reminder.text}" went off.`, { to: "all" });
        },
      }),

      // ── The briefing: a task, from a button or at 07:30 ─────────────
      "briefing.refresh": on({
        run: (_ctx, loop) => {
          loop.task(
            "Writing the briefing",
            async (task) => {
              let calendar = "";
              const runtime = task.runtime;
              if (runtime) {
                task.progress("Reading your calendar");
                const tools = await runtime.tools();
                const list = tools.find(
                  (tool) =>
                    /calendar/iu.test(tool.name) &&
                    /list|events/iu.test(tool.name),
                );
                // A gated call shows the task as waiting for approval.
                if (list) calendar = (await runtime.use(list.name, {})).text;
              }
              task.progress("Writing");
              const { app } = task.state();
              const today = localTime(now()).slice(0, 10);
              const text = await task.run(writeBriefing, {
                now: localTime(now()),
                calendar: calendar || "No calendar is connected.",
                todos: open(app).map((todo) => todo.text),
                reminders: app.reminders
                  .filter((reminder) => reminder.at.startsWith(today))
                  .map(
                    (reminder) =>
                      `${reminder.at.slice(11, 16)} ${reminder.text}`,
                  ),
              });
              await task.emit("briefing.ready", { text });
            },
            { key: "briefing" },
          );
        },
      }),
      "briefing.ready": on({
        internal: true,
        args: Type.Object({ text: Type.String() }),
        run: ({ args, app }, loop) => {
          app.briefing = args.text;
          loop.note(`The morning briefing is ready: ${args.text}`, {
            to: "all",
          });
        },
      }),

      // ── The conversation ────────────────────────────────────────────
      ask: on({
        args: Type.Object({ question: Type.String({ minLength: 1 }) }),
        run: ({ args }, loop) => {
          loop.turn(args.question);
        },
      }),
      // A turn's end is an event: the scene's answer panel is a view.
      "turn.end": on({
        internal: true,
        args: Type.Object({
          turnId: Type.String(),
          text: Type.String(),
          stopReason: Type.String(),
        }),
        run: ({ args, app }) => {
          if (args.text) app.answer = args.text;
        },
      }),
    }),

    turns: {
      model: "default",
      system:
        "You are the person's assistant. Be brief. Use your tools to add to-dos, tick them off and set reminders, rather than only saying you will. For a reminder, work out the exact time from the time now.",
      context: ({ app }) =>
        [
          `# Now\n${localTime(now())}`,
          `# Open to-dos (id: text)\n${
            open(app)
              .map((todo) => `${todo.id}: ${todo.text}`)
              .join("\n") || "none"
          }`,
          `# Reminders\n${app.reminders.map((reminder) => `${reminder.at} ${reminder.text}`).join("\n") || "none"}`,
          `# This morning's briefing\n${app.briefing ?? "none yet"}`,
        ].join("\n\n"),
      tools: ["todo.add", "todo.done", "reminder.add"],
      runtime: true,
    },
  });
}
