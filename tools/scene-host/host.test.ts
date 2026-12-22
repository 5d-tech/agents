// The scene host's page script, run as it is in a happy-dom window with the
// markup of index.html.
//
// Real: host.js, the markup, the SDK's log helpers and bridge host, the
// approval dialog and the buttons. Faked: the agent session and the scene
// frame, which keeps the SDK bridge but has no iframe channel, so a test
// calls the bridge callbacks (`onError`, `minimize`) itself.
// `/sdk.js` exists only in the browser, so its import line is replaced by
// these values.
//
//   decline report ends late   still the same decline   approved since   newer decline
//     success                  marked reported          approval kept    not marked
//     failure                  "not delivered" hint     no hint          no hint
//
// A failure after another report of the same decline succeeded shows no hint.
// A stopped scene stays stopped until "Remount scene" or a new installation.
// A minimized scene stays minimized until "Remount scene"; a new installation
// asks for approval.
//
// A browser fires the dialog's `close` event after close() returns, and
// happy-dom fires it inside close(), so the approval box tests hold the event.
// Only Open, Decline and Escape on the current box record a decision.

import { afterEach, describe, expect, test } from "bun:test";
import {
  type AgentEvent,
  type AgentSession,
  commandFromEventPayload,
  createSceneBridgeHost,
  currentSceneInstallation,
  type EventPayload,
  type mountSceneFrame,
  type SceneFrameOptions,
  sceneMessageForInstallation,
} from "@portal-protocol/core/v1";
import { Window } from "happy-dom";

const SESSION_ID = "session-1";

type HostSession = Pick<
  AgentSession,
  "id" | "log" | "onEvent" | "connect" | "custom" | "rejectScene"
>;

/** What the page saves about one installation. */
type Decision = { choice: string; commandId?: string; reported?: boolean };

/** A session whose log the test appends to, and whose decline reports stay
 * open until the test ends them. */
function fakeSession() {
  const log: AgentEvent[] = [];
  const listeners: ((event: AgentEvent) => void)[] = [];
  const declines: {
    sceneId: string;
    deliver(): void;
    fail(error: Error): void;
  }[] = [];
  const session: HostSession = {
    id: SESSION_ID,
    log,
    onEvent(listener) {
      listeners.push(listener);
      return () => {};
    },
    connect: async () => {},
    custom: async () => ({ commandId: "custom-1", sequence: log.length }),
    rejectScene(sceneId, options) {
      return new Promise((resolve, reject) => {
        declines.push({
          sceneId,
          deliver: () =>
            resolve({
              commandId: options?.commandId ?? "",
              sequence: log.length,
            }),
          fail: reject,
        });
      });
    },
  };
  /** Appends one durable event and tells the page, as the stream does. */
  function emit(payload: EventPayload) {
    const event = { sessionId: SESSION_ID, sequence: log.length + 1, payload };
    log.push(event);
    for (const listener of listeners) listener(event);
  }
  return { session, emit, declines };
}

/** The SDK's frame with its real bridge host and no iframe channel. */
function fakeFrames() {
  const mounted: { sceneId: string; options: SceneFrameOptions }[] = [];
  const disposers: (() => void)[] = [];
  const mountFrame: typeof mountSceneFrame = (container, scene, options) => {
    const frame = container.ownerDocument.createElement("iframe");
    const bridge = createSceneBridgeHost({ ...options, scene, post: () => {} });
    const dispose = () => {
      bridge.dispose();
      frame.remove();
    };
    mounted.push({ sceneId: scene.sceneId, options });
    disposers.push(dispose);
    container.replaceChildren(frame);
    return {
      bridge,
      event: (message) => bridge.event(message),
      status: (mode, busy, visible) => bridge.status(mode, busy, visible),
      dispose,
    };
  };
  return { mountFrame, mounted, disposers };
}

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

/** Lets the page's pending promises finish. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Loads index.html and runs host.js against the fakes. */
async function openHost() {
  const agent = fakeSession();
  const frames = fakeFrames();
  const window = new Window({ url: "http://localhost/" });
  const { document, localStorage, sessionStorage, location } = window;
  const html = await Bun.file(new URL("./index.html", import.meta.url)).text();
  document.write(html.replace(/<script[^>]*><\/script>/, ""));

  const source = await Bun.file(new URL("./host.js", import.meta.url)).text();
  const sdkImport = /^import \{[^}]*\} from "\/sdk\.js";$/m;
  if (!sdkImport.test(source)) throw new Error("host.js: no /sdk.js import");
  class AgentClient {
    card = () => Promise.reject(new Error("no card"));
    createSession = async () => agent.session;
    resumeSession = async () => agent.session;
  }
  const globals = {
    AgentClient,
    commandFromEventPayload,
    currentSceneInstallation,
    mountSceneFrame: frames.mountFrame,
    sceneMessageForInstallation,
    document,
    localStorage,
    sessionStorage,
    location,
  };
  new Function(...Object.keys(globals), source.replace(sdkImport, ""))(
    ...Object.values(globals),
  );
  await settle();
  cleanups.push(() => {
    for (const dispose of frames.disposers) dispose();
    window.close();
  });

  const element = (selector: string) => {
    const found = document.querySelector(selector);
    if (!found) throw new Error(`index.html has no ${selector}`);
    return found;
  };
  const dialog = document.querySelector("dialog");
  if (!dialog) throw new Error("index.html has no approval dialog");
  /** Holds the dialog's `close` events, and returns what delivers them. */
  const holdCloseEvents = () => {
    const dispatch = dialog.dispatchEvent;
    let held = 0;
    const hold: typeof dispatch = (event) => {
      if (event.type !== "close") return dispatch.call(dialog, event);
      held += 1;
      return true;
    };
    dialog.dispatchEvent = hold;
    return () => {
      // happy-dom dispatches through this property, so put the real one back.
      dialog.dispatchEvent = dispatch;
      for (; held > 0; held -= 1)
        dialog.dispatchEvent(new window.Event("close"));
      dialog.dispatchEvent = hold;
    };
  };

  const click = (selector: string) =>
    element(selector).dispatchEvent(new window.Event("click"));
  const key = (sceneId: string) =>
    `scene-decision:${JSON.stringify([SESSION_ID, sceneId])}`;

  return {
    ...agent,
    mounted: frames.mounted,
    click,
    dialog,
    holdCloseEvents,
    /** The sceneId the open approval box asks about, if one is open. */
    asking: () => (dialog.open ? dialog.dataset.sceneId : undefined),
    setScene: (sceneId: string) =>
      agent.emit({ type: "setScene", sceneId, html: "<p>scene</p>" }),
    /** Any later durable event, which makes the page reconcile again. */
    nextEvent: () => agent.emit({ type: "turnStart", turnId: "turn-1" }),
    frameShown: () => document.querySelector("#viewport iframe") !== null,
    viewportText: () => element("#viewport").textContent,
    hint: () => element("#hint").textContent,
    decision: (sceneId: string) =>
      JSON.parse(localStorage.getItem(key(sceneId)) ?? "null"),
    saveDecision: (sceneId: string, value: Decision) =>
      localStorage.setItem(key(sceneId), JSON.stringify(value)),
  };
}

type Host = Awaited<ReturnType<typeof openHost>>;

/** A host whose one scene was declined, with the report still open. */
async function declinedHost() {
  const host = await openHost();
  host.setScene("scene-1");
  host.click("#decline");
  const [report] = host.declines;
  if (!report) throw new Error("the decline was not reported");
  return { ...host, report };
}

describe("a decline report that ends late", () => {
  // The late success wrote the earlier "declined" back over the approval.
  test("a late success keeps the approval", async () => {
    const host = await declinedHost();
    host.click("#reconsider");
    host.report.deliver();
    await settle();
    expect(host.decision("scene-1")).toEqual({ choice: "approved" });
    host.nextEvent();
    expect(host.frameShown()).toBe(true);
  });

  test("a late failure shows no hint and keeps the approval", async () => {
    const host = await declinedHost();
    host.click("#reconsider");
    host.report.fail(new Error("offline"));
    await settle();
    expect(host.hint()).toBe("");
    expect(host.decision("scene-1")).toEqual({ choice: "approved" });
  });

  // Another tab of the same session can save a newer decline.
  test("an earlier success does not mark a newer decline", async () => {
    const host = await declinedHost();
    const newer = { choice: "declined", commandId: "newer", reported: false };
    host.saveDecision("scene-1", newer);
    host.report.deliver();
    await settle();
    expect(host.decision("scene-1")).toEqual(newer);
  });

  test("an earlier failure shows no hint for a newer decline", async () => {
    const host = await declinedHost();
    host.saveDecision("scene-1", { choice: "declined", commandId: "newer" });
    host.report.fail(new Error("offline"));
    await settle();
    expect(host.hint()).toBe("");
  });

  // Every event reports again until one report succeeds, so two can overlap.
  test("a failure after another report succeeded shows no hint", async () => {
    const host = await declinedHost();
    host.nextEvent();
    expect(host.declines).toHaveLength(2);
    host.report.deliver();
    await settle();
    host.declines[1]?.fail(new Error("offline"));
    await settle();
    expect(host.hint()).toBe("");
    expect(host.decision("scene-1")).toMatchObject({ reported: true });
  });

  test("guard: an unchanged decline becomes reported on success", async () => {
    const host = await declinedHost();
    host.report.deliver();
    await settle();
    expect(host.decision("scene-1")).toMatchObject({
      choice: "declined",
      reported: true,
    });
  });

  test("guard: an unchanged decline shows the hint on failure", async () => {
    const host = await declinedHost();
    host.report.fail(new Error("offline"));
    await settle();
    expect(host.hint()).toBe(
      "Decline not delivered yet (offline); it is retried on reload.",
    );
    expect(host.decision("scene-1")).toMatchObject({ reported: false });
  });
});

/** A host whose one scene was approved, mounted and then stopped. */
async function stoppedHost() {
  const host = await openHost();
  host.setScene("scene-1");
  host.click("#open");
  const [first] = host.mounted;
  if (!first) throw new Error("the scene did not mount");
  first.options.onError("Scene reached its request limit.");
  return host;
}

describe("a stopped scene", () => {
  // The next event mounted the stopped scene again.
  test("stays stopped after another event", async () => {
    const host = await stoppedHost();
    host.nextEvent();
    expect(host.mounted).toHaveLength(1);
    expect(host.frameShown()).toBe(false);
    expect(host.viewportText()).toBe(
      "Scene stopped: Scene reached its request limit.",
    );
  });

  test("guard: “Remount scene” mounts it again", async () => {
    const host = await stoppedHost();
    host.click("#replay");
    host.nextEvent();
    expect(host.mounted).toHaveLength(2);
    expect(host.frameShown()).toBe(true);
  });

  test("guard: a new installation mounts", async () => {
    const host = await stoppedHost();
    host.setScene("scene-2");
    host.click("#open");
    expect(host.mounted.map((frame) => frame.sceneId)).toEqual([
      "scene-1",
      "scene-2",
    ]);
    expect(host.frameShown()).toBe(true);
  });

  test("guard: minimize still works after a remount", async () => {
    const host = await stoppedHost();
    host.click("#replay");
    host.mounted[1]?.options.minimize?.();
    expect(host.frameShown()).toBe(false);
    expect(host.viewportText()).toBe("");
    host.click("#replay");
    expect(host.frameShown()).toBe(true);
  });
});

/** A host whose approval box for one scene was replaced by a second scene's. */
async function replacedBoxHost() {
  const host = await openHost();
  const deliverClose = host.holdCloseEvents();
  host.setScene("scene-1");
  host.setScene("scene-2");
  deliverClose();
  return { ...host, deliverClose };
}

describe("a replaced approval box", () => {
  // The old box's late `close` saved a decline of the new scene.
  test("records no decision", async () => {
    const host = await replacedBoxHost();
    expect(host.decision("scene-1")).toBeNull();
    expect(host.decision("scene-2")).toBeNull();
    expect(host.declines).toEqual([]);
    expect(host.asking()).toBe("scene-2");
  });

  test("guard: Open on the current box approves", async () => {
    const host = await replacedBoxHost();
    host.click("#open");
    host.deliverClose();
    expect(host.decision("scene-2")).toEqual({ choice: "approved" });
    expect(host.frameShown()).toBe(true);
  });

  // Escape closes a modal dialog without a return value.
  test.each([
    ["Decline", (host: Host) => host.click("#decline")],
    ["Escape", (host: Host) => host.dialog.close()],
  ])("guard: %s on the current box declines", async (_, choose) => {
    const host = await replacedBoxHost();
    choose(host);
    host.deliverClose();
    expect(host.decision("scene-2")).toMatchObject({ choice: "declined" });
    expect(host.declines.map((report) => report.sceneId)).toEqual(["scene-2"]);
  });
});

describe("a choice whose close event is late", () => {
  // An event in between opened the box again, and the choice was lost.
  test.each([
    ["Open", "approved", (host: Host) => host.click("#open")],
    ["Decline", "declined", (host: Host) => host.click("#decline")],
    ["Escape", "declined", (host: Host) => host.dialog.close()],
  ])("%s survives another event", async (_, choice, choose) => {
    const host = await openHost();
    const deliverClose = host.holdCloseEvents();
    host.setScene("scene-1");
    choose(host);
    host.nextEvent();
    expect(host.asking()).toBeUndefined();
    deliverClose();
    expect(host.decision("scene-1")).toMatchObject({ choice });
  });
});

/** A host whose one scene was approved, mounted and then minimized. */
async function minimizedHost() {
  const host = await openHost();
  host.setScene("scene-1");
  host.click("#open");
  const [first] = host.mounted;
  if (!first) throw new Error("the scene did not mount");
  first.options.minimize?.();
  return host;
}

describe("a minimized scene", () => {
  // The flag was not tied to a scene, so the next one showed no approval box.
  test("does not hide the approval box of a new scene", async () => {
    const host = await minimizedHost();
    host.setScene("scene-2");
    expect(host.asking()).toBe("scene-2");
    host.click("#open");
    expect(host.mounted.map((frame) => frame.sceneId)).toEqual([
      "scene-1",
      "scene-2",
    ]);
    expect(host.frameShown()).toBe(true);
  });

  test("guard: stays minimized until “Remount scene”", async () => {
    const host = await minimizedHost();
    host.nextEvent();
    expect(host.mounted).toHaveLength(1);
    expect(host.frameShown()).toBe(false);
    host.click("#replay");
    expect(host.mounted).toHaveLength(2);
    expect(host.frameShown()).toBe(true);
  });
});
