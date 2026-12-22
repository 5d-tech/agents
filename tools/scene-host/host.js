// Trusted host script of the local scene host. It talks to the agent
// with the real SDK client (`/sdk.js` is `@portal-protocol/core/v1` bundled for the
// browser) and does what a scene-capable client must do:
//
//   - keep the durable log and find the current installation in it
//   - ask the user before any scene code loads; remember the answer per sceneId
//   - report a decline once with `rejectScene`, under a saved command ID
//   - refuse a bundle (`entry` + `files`), or a document that declares
//     `fileAccess`, with `bundle-unsupported`: this demo loads a document
//     through `srcdoc` and cannot serve files by URL
//   - mount the approved document once with the SDK's `mountSceneFrame`,
//     which runs the bridge: init, replay, status, the checks on what the
//     scene sends
//   - forward durable events by the SDK's `sceneMessageForInstallation`: file
//     events only as `fileAdded` / `fileRemoved` messages under the scene's
//     `fileAccess`, never file command echoes, scene control events, or
//     another scene's output
//   - send scene input as `custom` commands
//   - show the transcript when the scene asks to minimize, and on `removeScene`

import {
  AgentClient,
  commandFromEventPayload,
  currentSceneInstallation,
  mountSceneFrame,
  sceneMessageForInstallation,
} from "/sdk.js";

const $ = (selector) => document.querySelector(selector);
const viewport = $("#viewport");
const dialog = $("#approval");
const SESSION_KEY = "scene-demo-session";

let session;
let card;
let mounted; // the live iframe controls, when a scene is open
let mountedSceneId;
let mountedInstallation; // the mounted installation: { scene, sequence }
let stopped; // { sceneId, message } of a scene that stays stopped until remount
let busy = false;
let minimized; // sceneId of a scene that asked to show the conversation
let sending = false;

/** Reads this browser's decision for one installation. */
function decision(sceneId) {
  return JSON.parse(
    localStorage.getItem(
      `scene-decision:${JSON.stringify([session.id, sceneId])}`,
    ) ?? "null",
  );
}

/** Saves a decision. A decline keeps its command ID so a retry reuses it. */
function decide(sceneId, value) {
  localStorage.setItem(
    `scene-decision:${JSON.stringify([session.id, sceneId])}`,
    JSON.stringify(value),
  );
}

/** The latest setScene that no later matching removeScene cleared. */
function currentInstallation() {
  return currentSceneInstallation(session.log);
}

/** True while a turn is open in the durable log: started, or accepted and
 * waiting to start. A scene call opens no turn (plans/2026-11-03-scenes-poc.md). */
function turnOpen() {
  const open = new Set();
  for (const { payload } of session.log) {
    const command = commandFromEventPayload(payload);
    if (command?.type === "prompt") open.add(command.turnId);
    if (payload.type === "turnStart") open.add(payload.turnId);
    if (payload.type === "turnEnd") open.delete(payload.turnId);
  }
  return open.size > 0;
}

const canSend = () => Boolean(session) && !busy && !sending;
/** Scene input is not held back by a turn: the agent decides (the POC). */
const canSendScene = () => Boolean(session);

/** Runs one command with the host's busy state around it. */
async function dispatch(run, ready = canSend) {
  if (!ready()) throw new Error("not-ready-or-busy");
  sending = true;
  refresh();
  try {
    return await run();
  } catch (error) {
    // The bridge reports `code`; the SDK error carries the protocol code.
    throw new Error(error.code ?? error.message);
  } finally {
    sending = false;
    refresh();
  }
}

/** Renders the ordinary transcript with text nodes only. */
function showTranscript(note) {
  const rows = [];
  for (const event of session.log) {
    const payload = event.payload;
    const command = commandFromEventPayload(payload);
    let text;
    let who = "agent";
    if (command?.type === "prompt") {
      who = "user";
      text = command.content
        .filter((b) => b.type === "text")
        .map((b) => b.text)
        .join("");
    } else if (payload.type === "messageEnd") {
      text = payload.content
        .filter((b) => b.type === "text")
        .map((b) => b.text)
        .join("");
    }
    if (!text) continue;
    const row = document.createElement("div");
    row.className = `message ${who}`;
    row.textContent = text;
    rows.push(row);
  }
  if (note) {
    const row = document.createElement("div");
    row.className = "notice";
    row.textContent = note;
    rows.push(row);
  }
  viewport.replaceChildren(...rows);
}

/** Lists the durable log, newest first. Input echoes are tinted. */
function showEvents() {
  const rows = session.log
    .slice(-80)
    .reverse()
    .map((event) => {
      const payload = event.payload;
      const command = commandFromEventPayload(payload);
      const row = document.createElement("div");
      row.className = command ? "row in" : "row";
      const detail = command
        ? `← ${command.type}${command.name ? ` · ${command.name}` : ""}`
        : `${payload.type}${payload.name ? ` · ${payload.name}` : ""}`;
      row.textContent = `${event.sequence}  ${detail}`;
      return row;
    });
  $("#events").replaceChildren(...rows);
}

/** The bridge message for one durable event, or undefined when the scene
 * does not get it (the SDK's rules). The bridge sets the generation. */
function messageFor(installation, event, replay) {
  return sceneMessageForInstallation(installation, event, replay);
}

/** Mounts the approved installation and replays the events after it. */
function mount(installation) {
  unmount();
  const scene = installation.scene;
  mountedSceneId = scene.sceneId;
  mountedInstallation = installation;
  mounted = mountSceneFrame(viewport, scene, {
    replay: () =>
      session.log
        .map((event) => messageFor(installation, event, true))
        .filter((message) => message !== undefined),
    canSend: canSendScene,
    send: (name, data) => {
      if (scene.sceneId !== currentInstallation()?.scene.sceneId)
        return Promise.reject(new Error("scene-not-active"));
      return dispatch(
        () => session.custom(scene.sceneId, name, data),
        canSendScene,
      );
    },
    minimize: () => {
      minimized = scene.sceneId;
      unmount();
      refresh();
      return true;
    },
    onReady: refresh,
    onError: (message) => {
      stopped = { sceneId: scene.sceneId, message };
      unmount();
      showTranscript(`Scene stopped: ${message}`);
    },
  });
}

/** Disposes the iframe and revokes its channel. */
function unmount() {
  mounted?.dispose();
  mounted = undefined;
  mountedSceneId = undefined;
  mountedInstallation = undefined;
}

/** Asks the user about one installation. Dismissal counts as a decline. */
function ask(installation) {
  const { sceneId, title } = installation.scene;
  // Asked once: the box may already be closed, with its `close` event (and the
  // choice) still on the way.
  if (dialog.dataset.sceneId === sceneId) return;
  if (dialog.open) dialog.close("superseded");
  dialog.dataset.sceneId = sceneId;
  $("#approval-agent").textContent =
    card?.agent?.displayName || card?.agent?.name || "This agent";
  $("#approval-title").textContent = title ?? "Untitled";
  dialog.returnValue = "";
  dialog.showModal();
}

/** Sends the saved decline. Safe to call again: the command ID is reused. */
async function reportDecline(sceneId) {
  const saved = decision(sceneId);
  if (saved?.choice !== "declined" || saved.reported) return;
  // While the report is on its way, the person may approve the scene, or
  // another report of the same decline may succeed.
  const stillUnreported = () => {
    const current = decision(sceneId);
    return (
      current?.choice === "declined" &&
      current.commandId === saved.commandId &&
      !current.reported
    );
  };
  try {
    await session.rejectScene(sceneId, {
      commandId: saved.commandId,
      reason: saved.reason,
    });
    if (stillUnreported()) decide(sceneId, { ...saved, reported: true });
  } catch (error) {
    if (stillUnreported())
      $("#hint").textContent =
        `Decline not delivered yet (${error.code ?? error.message}); it is retried on reload.`;
  }
}

/** Reconciles the view with the durable log. Called after every event. */
function refresh() {
  if (!session) return;
  busy = turnOpen();
  const installation = currentInstallation();
  const sceneId = installation?.scene.sceneId;
  const choice = sceneId ? decision(sceneId)?.choice : undefined;

  if (dialog.open && dialog.dataset.sceneId !== sceneId)
    dialog.close("superseded");
  if (mountedSceneId !== undefined && mountedSceneId !== sceneId) unmount();

  if (
    choice === undefined &&
    (installation?.scene.files ||
      (installation?.scene.fileAccess?.length ?? 0) > 0)
  )
    decide(sceneId, {
      choice: "declined",
      reason: "bundle-unsupported",
      commandId: crypto.randomUUID(),
      reported: false,
    });
  const unsupported = decision(sceneId)?.reason === "bundle-unsupported";

  if (!installation || minimized === sceneId) showTranscript();
  else if (unsupported) {
    showTranscript("This demo cannot run a scene that reads files.");
    void reportDecline(sceneId);
  } else if (choice === "approved") {
    if (stopped?.sceneId === sceneId)
      showTranscript(`Scene stopped: ${stopped.message}`);
    else if (mountedSceneId !== sceneId) mount(installation);
  } else if (choice === "declined") {
    showTranscript(
      "You declined this scene. Use “Open declined scene” to change your mind.",
    );
    void reportDecline(sceneId);
  } else {
    showTranscript("A scene is waiting for your decision.");
    ask(installation);
  }

  $("#reconsider").hidden = choice !== "declined" || unsupported;
  $("#send").disabled = !canSend();
  $("#status").textContent =
    `${session.id.slice(0, 8)} · ${busy ? "agent working" : "ready"} · ${session.log.length} durable events`;
  mounted?.status("live", busy || sending);
  showEvents();
}

dialog.addEventListener("close", () => {
  const sceneId = dialog.dataset.sceneId;
  // `close` arrives after close() returns. If the box is open again, this event
  // is from the box it replaced, and nobody chose anything.
  if (dialog.open) return;
  if (!sceneId || dialog.returnValue === "superseded") return;
  if (dialog.returnValue === "open") decide(sceneId, { choice: "approved" });
  else
    decide(sceneId, {
      choice: "declined",
      commandId: crypto.randomUUID(),
      reported: false,
    });
  refresh();
});
$("#open").addEventListener("click", () => dialog.close("open"));
$("#decline").addEventListener("click", () => dialog.close("declined"));

$("#reconsider").addEventListener("click", () => {
  const sceneId = currentInstallation()?.scene.sceneId;
  // Later approval opens locally; v1 has no acceptance notice for the agent.
  if (sceneId) decide(sceneId, { choice: "approved" });
  refresh();
});
$("#replay").addEventListener("click", () => {
  minimized = undefined;
  stopped = undefined;
  unmount();
  refresh();
});
$("#new").addEventListener("click", () => {
  sessionStorage.removeItem(SESSION_KEY);
  location.reload();
});

$("#composer").addEventListener("submit", async (event) => {
  event.preventDefault();
  const input = $("#prompt");
  const text = input.value.trim();
  if (!text) return;
  input.value = "";
  try {
    await dispatch(async () => {
      for await (const _ of session.prompt(text)) {
        // Events reach the view through onEvent; this only drives the turn.
      }
    });
  } catch (error) {
    $("#hint").textContent = `Prompt refused: ${error.message}`;
  }
});

/** Reattaches to the saved session, or creates one, then follows the stream. */
async function start() {
  const saved = sessionStorage.getItem(SESSION_KEY);
  const client = new AgentClient({ baseUrl: location.origin });
  card = await client.card().catch(() => undefined);
  session = saved
    ? await client.resumeSession(saved).catch(() => undefined)
    : undefined;
  session ??= await client.createSession();
  const title = card?.agent.displayName || card?.agent.name;
  if (title) $("header strong").textContent = `${title} · scene demo`;
  sessionStorage.setItem(SESSION_KEY, session.id);
  session.onEvent((event) => {
    // The scene gets standard events and its own custom events, live.
    const message = mountedInstallation
      ? messageFor(mountedInstallation, event, false)
      : undefined;
    if (message) mounted?.event(message);
    refresh();
  });
  await session.connect();
  refresh();
}

start().catch((error) => {
  $("#status").textContent = `Could not start: ${error.message}`;
});
