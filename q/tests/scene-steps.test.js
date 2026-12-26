// The work list names each step by what it does (never "code"), keeps its code folded until opened, shows a failed step by its "!" alone,
// and the user's prompt reads at the answer's size. The Run panel is gone (scene-overlap.test.js).
import { expect, test } from "bun:test";
import {
  createTerminalState,
  reduceEvent,
  stepTitle,
} from "../scene/terminal.js";
import { terminalStep, withTerminal } from "./terminal-dom.js";

const template = await Bun.file(
  new URL("../scene/terminal.template", import.meta.url),
).text();
const terminalJs = await Bun.file(
  new URL("../scene/terminal.js", import.meta.url),
).text();
const rule = (sel) => {
  const at = template.indexOf(sel + "{");
  expect(at, sel).toBeGreaterThan(-1);
  return template.slice(at, template.indexOf("}", at) + 1);
};

test("execute_code asks the model for the step's purpose, first, so the scene can title the step while it streams", async () => {
  const { modelTools, runTurn } = await import("../src/harness.ts");
  expect(runTurn).toBeFunction();
  const execute = modelTools.find(
    (tool) => tool.function.name === "execute_code",
  );
  const params = execute.function.parameters;
  expect(params.required).toEqual(["purpose", "code"]);
  expect(params.properties.purpose.type).toBe("string");
  expect(params.properties.purpose.description).toStartWith(
    "What this step does, in 2 to 6 plain words",
  );
});

test("a step's title is the model's purpose; without one it is read from the step, and it is never 'code'", () => {
  const s = createTerminalState();
  let n = 0;
  const e = (payload, kind = "agent") =>
    reduceEvent(s, {
      sequence: ++n,
      createdAt: new Date(1e12 + n * 1000).toISOString(),
      sender: { kind },
      payload,
    });
  e(
    {
      type: "echoCommand",
      command: {
        type: "prompt",
        turnId: "t",
        content: [{ type: "text", text: "hi" }],
      },
    },
    "user",
  );
  e({
    type: "toolCall",
    turnId: "t",
    toolCallId: "c1",
    toolName: "execute_code",
    title: "Code mode: execute_code",
    status: "inProgress",
    input: { purpose: "  Read   the fork guide ", code: "return 1" },
  });
  const row = s.turns[0].rows.find((r) => r.id === "c1");
  expect(row.purpose).toBe("Read the fork guide");
  expect(stepTitle(row)).toBe("Read the fork guide");
  expect(stepTitle({ label: "search_tools", body: "granola meetings" })).toBe(
    "Find tools: granola meetings",
  );
  expect(
    stepTitle({
      label: "execute_code",
      body: "// Load the meeting notes.\nconst x = 1;",
    }),
  ).toBe("Load the meeting notes");
  expect(
    stepTitle({
      label: "execute_code",
      body: 'await tools.call("granola_list_meetings",{});await tools.call("granola_get_meetings",{})',
    }),
  ).toMatch(/^Call .+ and 1 more$/);
  expect(
    stepTitle({
      label: "execute_code",
      body: 'await q.fork({action:"review"})',
    }),
  ).toBe("Fork: review");
  expect(
    stepTitle({ label: "execute_code", body: "await results.read({id})" }),
  ).toBe("Read saved results");
  expect(stepTitle({ label: "execute_code", body: "1+1" })).toBe("Run code");
  expect(terminalJs).not.toMatch(
    /["']code · saved evidence["']|:\s*["']code["']\s*;/,
  );
});

test("a step is folded by default (its code, calls and result open on demand), and a failed step shows only its '!'", async () => {
  const state = terminalStep("failed");
  await withTerminal(state, (root) => {
    const cell = root.querySelector(".cell");
    expect(cell.dataset.open).toBe("false");
    expect(state.cells.c1.expanded).toEqual({});
    expect(cell.querySelector(".activity-icon").textContent).toBe("!");
    expect(cell.textContent).not.toContain("Execution needs attention");
    cell.querySelector(".cell-toggle").click();
    expect(cell.dataset.open).toBe("true");
  });
});
test("the user's prompt is set at the answer's 16px size, semibold, with the › in the margin and no bubble", async () => {
  expect(rule(".prompt-body")).toMatch(
    /font:var\(--fs-l\)\/var\(--lh\) var\(--sans\)/,
  );
  expect(rule(".markdown,.fork-test-answer-text")).toMatch(
    /font:var\(--fs-l\)\/var\(--lh\) var\(--sans\)/,
  );
  expect(rule(".prompt pre")).toMatch(/font-weight:var\(--fw-strong\)/);
  expect(rule(".prompt-body")).not.toMatch(/background|border-radius/);
  await withTerminal(terminalStep(), (root) => {
    const children = [...root.querySelector(".prompt-body").children];
    expect(children).toHaveLength(2);
    expect(children[0].className).toBe("sigil");
    expect(children[0].textContent).toBe("›");
    expect(children[1].textContent).toBe("Inspect the bundle.");
  });
});
