import { expect, test } from "bun:test";
import { Window } from "happy-dom";
import {
  createTerminalState,
  reduceEvent,
  renderTerminal,
  turnPresentation,
} from "../scene/terminal.js";

function boot() {
  const win = new Window();
  const root = win.document.body.appendChild(
    win.document.createElement("main"),
  );
  const previous = Object.getOwnPropertyDescriptors(globalThis);
  const sent = [];
  const globals = {
    document: win.document,
    getComputedStyle: win.getComputedStyle.bind(win),
    requestAnimationFrame: win.requestAnimationFrame.bind(win),
    window: win,
  };
  for (const [name, value] of Object.entries(globals))
    Object.defineProperty(globalThis, name, { value, configurable: true });
  win.scene = {
    send: async (name, data) => {
      sent.push({ name, data });
      return { sequence: 1 };
    },
  };
  Object.defineProperty(globalThis, "window", {
    value: win,
    configurable: true,
  });
  return {
    win,
    root,
    sent,
    restore: async () => {
      for (const name of Object.keys(globals)) {
        const descriptor = previous[name];
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
      await win.happyDOM.close();
    },
  };
}

test("pointerdown on the Auto button flips it even if the button is replaced before click", async () => {
  const env = boot();
  try {
    const state = createTerminalState();
    reduceEvent(state, {
      sequence: 1,
      sender: { kind: "agent" },
      payload: {
        type: "custom",
        name: "q.autoMode",
        data: {
          version: 1,
          enabled: true,
          running: true,
          turn: 2,
          maxTurns: 8,
          reason: "running",
          turns: {},
        },
      },
    });
    renderTerminal(env.root, state);
    const button = env.root.querySelector('[data-control="auto-mode"]');
    expect(button).toBeTruthy();
    button.dispatchEvent(
      new env.win.PointerEvent("pointerdown", { button: 0, bubbles: true }),
    );
    // Streaming redraw replaces the button before click.
    renderTerminal(env.root, state);
    const replacement = env.root.querySelector('[data-control="auto-mode"]');
    replacement.dispatchEvent(
      new env.win.MouseEvent("click", { bubbles: true }),
    );
    expect(state.autoPending).toBe(false);
    expect(env.root.ownerDocument.documentElement.dataset.autoMode).toBe("off");
    expect(env.sent).toEqual([
      { name: "q.autoMode", data: { enabled: false } },
    ]);
  } finally {
    await env.restore();
  }
});

test("Turn 3 start state renders AUTO · Turn 3", async () => {
  const env = boot();
  try {
    const state = createTerminalState();
    reduceEvent(state, {
      sequence: 1,
      sender: { kind: "agent" },
      payload: {
        type: "custom",
        name: "q.autoMode",
        data: {
          version: 1,
          enabled: true,
          running: true,
          turn: 3,
          maxTurns: 8,
          reason: "running",
          turns: { t3: 3 },
        },
      },
    });
    renderTerminal(env.root, state);
    const pill = env.root.querySelector('[data-control="auto-pill"]');
    expect(pill?.textContent).toContain("AUTO");
    expect(pill?.textContent).toContain("Turn 3");
    expect(pill?.textContent).not.toContain("Turn 2");
  } finally {
    await env.restore();
  }
});

test("unfinished-work banner is hidden while Auto is continuing and shown when it stops", () => {
  const turn = {
    status: "complete",
    rows: [{ kind: "code", status: "completed", body: "x" }],
  };
  const continuing = turnPresentation(turn, false, true);
  const stopped = turnPresentation(turn, false, false);
  expect(continuing.detail).toBe("");
  expect(stopped.detail).toBe(
    "Some work did not finish. Open Work for details.",
  );
});

// Agency rejects window.scene.send with Error("not-ready-or-busy") while a turn is open.
// These tests use a fake scene.send that rejects until the test lets it through.

function autoEvent(sequence, enabled, running, turn = 1) {
  return {
    sequence,
    sender: { kind: "agent" },
    payload: {
      type: "custom",
      name: "q.autoMode",
      data: {
        version: 1,
        enabled,
        running,
        turn,
        maxTurns: 8,
        reason: enabled ? "running" : "off",
        turns: {},
      },
    },
  };
}

function promptStart(sequence, turnId) {
  return {
    sequence,
    createdAt: new Date().toISOString(),
    sender: { kind: "user" },
    payload: {
      type: "echoCommand",
      command: {
        type: "prompt",
        turnId,
        content: [{ type: "text", text: "keep going" }],
      },
    },
  };
}

function turnEnd(sequence, turnId) {
  return {
    sequence,
    createdAt: new Date().toISOString(),
    sender: { kind: "agent" },
    payload: { type: "turnEnd", turnId, stopReason: "endTurn" },
  };
}

function press(env, root) {
  const button = root.querySelector('[data-control="auto-mode"]');
  button.dispatchEvent(
    new env.win.PointerEvent("pointerdown", { button: 0, bubbles: true }),
  );
}

async function until(check, ms = 2000) {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await Bun.sleep(10);
  return check();
}

test("a busy mid-turn toggle OFF stays light, queues, and flushes after turn end even if the first retry is still busy", async () => {
  const env = boot();
  try {
    let busy = true;
    let attempts = 0;
    env.win.scene.send = async (name, data) => {
      attempts++;
      env.sent.push({ name, data });
      if (busy) throw new Error("not-ready-or-busy");
      return { sequence: 1 };
    };
    const state = createTerminalState();
    reduceEvent(state, autoEvent(1, true, true, 2));
    reduceEvent(state, promptStart(2, "turn-live"));
    renderTerminal(env.root, state);
    press(env, env.root);
    await until(() => state.autoQueued?.enabled === false);
    expect(state.autoPending).toBe(false);
    expect(env.root.ownerDocument.documentElement.dataset.autoMode).toBe("off");
    expect(state.autoQueued).toEqual({
      enabled: false,
      afterTurnId: "turn-live",
    });
    // Server echo of the still-on state must not snap the toggle back.
    reduceEvent(state, autoEvent(3, true, true, 2));
    renderTerminal(env.root, state);
    expect(state.autoPending).toBe(false);
    expect(env.root.ownerDocument.documentElement.dataset.autoMode).toBe("off");

    reduceEvent(state, turnEnd(4, "turn-live"));
    renderTerminal(env.root, state);
    // First flush attempt is still busy; the next one succeeds.
    await until(() => attempts >= 2);
    busy = false;
    expect(await until(() => state.autoQueued === undefined)).toBe(true);
    const flushed = env.sent.filter((s) => s.data.enabled === false);
    expect(flushed.length).toBeGreaterThanOrEqual(2);
    expect(flushed.at(-1).data).toEqual({
      enabled: false,
      afterTurnId: "turn-live",
    });
    expect(env.root.ownerDocument.documentElement.dataset.autoMode).toBe("off");
  } finally {
    await env.restore();
  }
});

test("rapid double toggle mid-turn keeps the latest desired state", async () => {
  const env = boot();
  try {
    env.win.scene.send = async (name, data) => {
      env.sent.push({ name, data });
      throw new Error("not-ready-or-busy");
    };
    const state = createTerminalState();
    reduceEvent(state, autoEvent(1, true, true, 1));
    reduceEvent(state, promptStart(2, "turn-live"));
    renderTerminal(env.root, state);
    press(env, env.root);
    await until(() => state.autoQueued?.enabled === false);
    press(env, env.root);
    await until(() => state.autoQueued?.enabled === true);
    expect(state.autoPending).toBe(true);
    expect(state.autoQueued.enabled).toBe(true);
    expect(env.root.ownerDocument.documentElement.dataset.autoMode).toBe("on");
  } finally {
    await env.restore();
  }
});
