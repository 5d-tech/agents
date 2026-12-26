// A real DOM parser and event target for testing the terminal's rendered output.
import { Window } from "happy-dom";
import {
  createTerminalState,
  reduceEvent,
  renderTerminal,
} from "../scene/terminal.js";

/** Feed Portal events through the real terminal reducer. */
export function terminalState(payloads) {
  const state = createTerminalState();
  for (const [index, payload] of payloads.entries()) {
    reduceEvent(state, {
      sequence: index + 1,
      createdAt: new Date(1_800_000_000_000 + index * 1000).toISOString(),
      sender: { kind: payload.type === "echoCommand" ? "user" : "agent" },
      payload,
    });
  }
  return state;
}

/** Render a synthetic turn containing one root code call. */
export function terminalStep(status = "completed") {
  return terminalState([
    {
      type: "echoCommand",
      command: {
        type: "prompt",
        turnId: "t",
        content: [{ type: "text", text: "Inspect the bundle." }],
      },
    },
    {
      type: "toolCall",
      turnId: "t",
      toolCallId: "c1",
      toolName: "execute_code",
      title: "Code mode: execute_code",
      status,
      input: { purpose: "Read the manifest", code: "return 1" },
    },
  ]);
}

/** Provide the browser globals the renderer reads and restore them after inspection. */
export async function withTerminal(state, inspect) {
  const win = new Window();
  const root = win.document.body.appendChild(
    win.document.createElement("main"),
  );
  const browserGlobals = {
    document: win.document,
    getComputedStyle: win.getComputedStyle.bind(win),
    requestAnimationFrame: win.requestAnimationFrame.bind(win),
  };
  const previous = Object.getOwnPropertyDescriptors(globalThis);
  try {
    for (const [name, value] of Object.entries(browserGlobals))
      Object.defineProperty(globalThis, name, { value, configurable: true });
    renderTerminal(root, state);
    inspect(root);
  } finally {
    for (const name of Object.keys(browserGlobals)) {
      const descriptor = previous[name];
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
    await win.happyDOM.close();
  }
}
