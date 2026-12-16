// Trusted script of the dev scene host. Uses only the protocols SDK
// (`/sdk.js` is @portal-protocol/core/v1 bundled for the browser):
//
//   - keeps the durable log; finds the current installation
//     (`currentSceneInstallation`)
//   - asks before any scene code loads (?approve=1 auto-approves, for tests)
//   - registers an approved bundle with the scene origin and frames it with
//     `mountSceneFrame`, which runs the bridge: init, replay, status, the
//     checks on what the scene sends, one command in flight, the rate limit
//   - forwards live events by `sceneMessageForInstallation`
//   - "Show conversation" sets the scene aside locally (visible: false)

import { SCENE_ORIGIN } from "/config.js";
import {
  AgentClient,
  commandFromEventPayload,
  currentSceneInstallation,
  mountSceneFrame,
  sceneBundleBytes,
  sceneMessageForInstallation,
  sceneReplay,
} from "/sdk.js";

const $ = (s) => document.querySelector(s);
const params = new URLSearchParams(location.search);
const AUTO_APPROVE = params.get("approve") === "1";
const SESSION_KEY = "bj-dev-session";
const client = new AgentClient({ baseUrl: location.origin });

let session;
let card;
const decisions = new Map(); // sceneId -> "approved" | "declined"
let mounted; // { installation, holder, frame }
let sending = false;
let visible = true;

function currentInstallation() {
  return currentSceneInstallation(session.log);
}

function turnOpen() {
  let open = false;
  for (const { payload } of session.log) {
    const command = commandFromEventPayload(payload);
    if (command?.type === "prompt" || command?.type === "custom") open = true;
    if (payload.type === "turnEnd") open = false;
  }
  return open;
}

function postStatus() {
  mounted?.frame?.status("live", turnOpen() || sending, visible);
}

function unmount() {
  if (!mounted) return;
  mounted.frame?.dispose();
  mounted.holder.remove();
  mounted = undefined;
}

async function mount(installation) {
  unmount();
  const scene = installation.scene;
  const state = { installation, holder: document.createElement("div") };
  mounted = state;
  let documentUrl;
  if (scene.files) {
    const response = await fetch(`${SCENE_ORIGIN}/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      // The session, so the scene origin can read the bundle's `file`
      // entries (pinned by the agent) from the agent's file route.
      body: JSON.stringify({
        entry: scene.entry,
        files: scene.files,
        sessionId: session.id,
      }),
    });
    if (!response.ok)
      throw new Error(`scene origin refused the bundle (${response.status})`);
    documentUrl = (await response.json()).url;
  }
  if (mounted !== state) return;
  $("#placeholder").hidden = true;
  $("#viewport").append(state.holder);
  state.frame = mountSceneFrame(state.holder, scene, {
    documentUrl,
    replay: () => sceneReplay(installation, session.log),
    canSend: () => visible && !sending && !turnOpen(),
    send: async (name, data) => {
      sending = true;
      postStatus();
      try {
        return await session.custom(scene.sceneId, name, data);
      } finally {
        sending = false;
        postStatus();
      }
    },
    minimize: () => {
      setVisible(false);
      return true;
    },
    onReady: postStatus,
    onError: (message) => {
      unmount();
      note(`The scene was stopped: ${message}`);
    },
  });
}

function setVisible(next) {
  visible = next;
  $("#viewport").style.visibility = visible ? "visible" : "hidden";
  $("#toggle-view").textContent = visible ? "Show conversation" : "Show table";
  postStatus();
}

function note(text) {
  const row = document.createElement("div");
  row.className = "note";
  row.textContent = text;
  $("#transcript").append(row);
}

function renderTranscript() {
  const rows = [];
  for (const event of session.log) {
    const p = event.payload;
    const command = commandFromEventPayload(p);
    let text;
    let who = "agent";
    if (command?.type === "prompt" && event.sender?.kind !== "system") {
      who = "user";
      text = command.content
        .filter((b) => b.type === "text")
        .map((b) => b.text)
        .join("");
    } else if (p.type === "messageEnd") {
      text = p.content
        .filter((b) => b.type === "text")
        .map((b) => b.text)
        .join("");
    }
    if (!text) continue;
    const row = document.createElement("div");
    row.className = `msg ${who}`;
    row.textContent = text;
    rows.push(row);
  }
  $("#transcript").replaceChildren(...rows);
}

function ask(installation) {
  const dialog = $("#approval");
  const scene = installation.scene;
  if (dialog.open) return;
  dialog.dataset.sceneId = scene.sceneId;
  $("#approval-agent").textContent =
    card?.agent.displayName || card?.agent.name || "This agent";
  $("#approval-title").textContent = scene.title ?? "Untitled";
  $("#approval-size").textContent = scene.files
    ? `${Object.keys(scene.files).length} files, ${(sceneBundleBytes(scene.files) / 1024 / 1024).toFixed(2)} MB`
    : "one document";
  dialog.showModal();
}

function refresh() {
  if (!session) return;
  const installation = currentInstallation();
  const sceneId = installation?.scene.sceneId;
  if (mounted && mounted.installation.scene.sceneId !== sceneId) unmount();
  if (installation) {
    if (AUTO_APPROVE && !decisions.has(sceneId))
      decisions.set(sceneId, "approved");
    const choice = decisions.get(sceneId);
    if (choice === "approved" && !mounted)
      mount(installation).catch((e) =>
        note(`Could not open the scene: ${e.message}`),
      );
    else if (choice === undefined) ask(installation);
  } else {
    $("#placeholder").hidden = false;
    $("#placeholder").textContent =
      "No table open. Say hello to the dealer to open one.";
  }
  postStatus();
  renderTranscript();
  $("#status").textContent =
    `${session.id.slice(0, 8)} · ${turnOpen() ? "dealer busy" : "ready"} · ${session.log.length} events`;
}

$("#open").addEventListener("click", () => {
  decisions.set($("#approval").dataset.sceneId, "approved");
  $("#approval").close();
  refresh();
});
$("#decline").addEventListener("click", async () => {
  const sceneId = $("#approval").dataset.sceneId;
  decisions.set(sceneId, "declined");
  $("#approval").close();
  try {
    await session.rejectScene(sceneId);
  } catch (error) {
    note(`Decline not delivered: ${error.code ?? error.message}`);
  }
  refresh();
});
$("#toggle-view").addEventListener("click", () => setVisible(!visible));
$("#new-session").addEventListener("click", () => {
  sessionStorage.removeItem(SESSION_KEY);
  location.reload();
});
$("#composer").addEventListener("submit", async (event) => {
  event.preventDefault();
  const text = $("#prompt").value.trim();
  if (!text || sending || turnOpen()) return;
  $("#prompt").value = "";
  sending = true;
  postStatus();
  try {
    for await (const _ of session.prompt(text)) {
      // Events arrive through onEvent.
    }
  } catch (error) {
    note(`Prompt refused: ${error.code ?? error.message}`);
  } finally {
    sending = false;
    refresh();
  }
});

async function start() {
  card = await client.card().catch(() => undefined);
  const saved = sessionStorage.getItem(SESSION_KEY);
  session = saved
    ? await client.resumeSession(saved).catch(() => undefined)
    : undefined;
  session ??= await client.createSession();
  sessionStorage.setItem(SESSION_KEY, session.id);
  session.onEvent((event) => {
    const message = mounted
      ? sceneMessageForInstallation(mounted.installation, event, false)
      : undefined;
    if (message) mounted.frame?.event(message);
    refresh();
  });
  await session.connect();
  refresh();
}

start().catch((error) => {
  $("#status").textContent = `Could not start: ${error.message}`;
});
