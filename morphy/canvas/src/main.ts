// The canvas runtime: the shell around the stage, the conversation rail, and
// the bridge to the agent through `window.scene`. The person types in the
// chat app's own composer, below the scene.
//
// - `ui` custom events from the agent change the stage (ui-ops.ts).
// - The rail shows the conversation from the log's durable events.
// - `data-say` buttons send their text as `say`; buttons with `data-action`
//   and components send `action`, with the named fields around them.
// - A press while the agent works waits in a queue and goes out when the
//   agent is free.
// - What the person types and ticks goes out as `state` a moment after the
//   last change (fields.ts), and comes back from the log after replay.
// - Links open in a new tab after the person agrees in the chat app
//   (links.ts); the canvas says why one did not open.
// - Images are session files that the agent published under `images/`
//   (src/images.ts); an `<img>` reads one as `files/images/…`. One that does
//   not load is hidden, and shown again when its file is added.

import { marked } from "marked";
import type {
  AgentEvent,
  ContentBlock,
  JsonValue,
  SceneStatus,
  SceneWindowApi,
} from "@portal-protocol/core/v1";
import {
  applyFieldState,
  checkable,
  FIELD_SELECTOR,
  type FieldControl,
  type FieldState,
  type FieldValue,
  fieldKind,
  keptKind,
  keptValue,
  parseFieldState,
  STATE_INPUT,
} from "../../src/fields.ts";
import {
  applyUiOps,
  parseUiOp,
  type ScreenFrame,
  TARGET_ID,
  type UiElement,
  type UiOp,
  uiOpsOf,
} from "../../src/ui-ops.ts";
import { clean } from "./clean.ts";
import {
  type ActionDetail,
  defineComponents,
  escapeHtml,
  type Fields,
  fieldValues,
  isObject,
} from "./components.ts";
import { linkOpener, wireLinks } from "./links.ts";
import { installOrb, type ZapTarget } from "./orb.ts";
import { endScreen, installScreenScope, native } from "./screen-scope.ts";
import {
  endScreenData,
  installScriptApi,
  receiveData,
  receiveLibrary,
  resetScripts,
  runScripts,
} from "./scripts.ts";
import { showWelcome as renderWelcome } from "./welcome.ts";

/** The part of the scene-loop kit the canvas uses, when the agent runs on
 * `@5d-tech/scene-loop` (src/loop/): the screen arrives as a view family of
 * operations, toasts as a cue, and input goes out as events. */
type LoopKit = {
  family(
    name: string,
    fn: (key: string, value: JsonValue, replay: boolean) => void,
  ): void;
  onCue(name: string, fn: (data: JsonValue) => void): void;
  view(name: string, fn: (value: JsonValue, replay: boolean) => void): void;
  send(name: string, args: JsonValue): Promise<JsonValue>;
};

declare global {
  interface Window {
    scene?: SceneWindowApi;
    kit?: LoopKit;
  }
}

/** The loop's view of the screen: one operation per key, in order. */
const OPS_VIEW = "canvas.op";
/** The loop's cue for a toast. */
const TOAST_CUE = "canvas.toast";
/** The loop's view of what the person typed and ticked. */
const FIELDS_VIEW = "canvas.fields";
/** The loop's view of the screen's data (src/app-data.ts). */
const DATA_VIEW = "canvas.data";

/** Tools whose calls the rail does not mention: the canvas shows them. */
const QUIET_TOOLS = new Set(["screen", "patch", "toast", "scene_view"]);

function byId(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (!element) throw new Error(`the canvas has no #${id}`);
  return element;
}

const shell = byId("shell");
const stage = byId("stage");
const stageWrap = byId("stage-wrap");
const crumbs = byId("crumbs");
const messages = byId("messages");
const working = byId("working");
const toasts = byId("toasts");
const railToggle = byId("rail-toggle");
const backToNow = byId("back-to-now");

defineComponents();
const orb = installOrb(byId("orb"), byId("stage-wrap"));

type Screen = ScreenFrame & { html: string };

/** What a `data-action` press sends: the action, its value, the fields. */
type ActionInput = {
  action: string;
  value?: string;
  fields: Fields;
  screen: string;
};
type Queued = { name: string; data: JsonValue };

/** What the canvas knows about its session. */
type CanvasState = {
  status: SceneStatus;
  /** Every screen shown, for the title bar; the last one is current. */
  screens: Screen[];
  /** The screen the person is looking at, when it is an earlier one. */
  viewing: number;
  queue: Queued[];
  replaying: boolean;
  /** True once replay is over and scripts may run. */
  scriptsLive: boolean;
};

const state: CanvasState = {
  status: { mode: "replay", busy: false, visible: true },
  screens: [],
  viewing: -1,
  queue: [],
  replaying: true,
  scriptsLive: false,
};

const scene = window.scene;
if (!scene) {
  stage.innerHTML =
    '<div class="callout warn">This canvas runs inside an Agency chat app.</div>';
} else {
  start(scene);
}

function start(api: SceneWindowApi) {
  const openLink = linkOpener(api, (text) => toast(text, "warning"));
  installScriptApi(
    (action, value) =>
      send(api, "action", {
        action,
        value,
        screen: state.screens.at(-1)?.title ?? "",
      }),
    showScriptError,
    openLink,
    {
      stage,
      save: (data) => {
        const shown =
          state.viewing === -1
            ? state.screens.at(-1)
            : state.screens[state.viewing];
        if (shown) shown.html = stage.innerHTML;
        // Only the loop keeps data; elsewhere it lasts as long as the page.
        if (window.kit && shown)
          send(api, "data", {
            screen: shown.title,
            data: JSON.stringify(data),
          });
      },
    },
  );
  api.onInit((initial) => showWelcome(initial));
  api.onFileAdded((file) => retryImages(file));
  stage.addEventListener("error", hideBrokenImage, true);
  stage.addEventListener("load", showLoadedImage, true);
  api.onStatus((status) => onStatus(api, status));
  api.onEvent((event, replay) => {
    backlog.push({ event, replay });
    if (!zapping) drain();
  });
  if (window.kit) listenToLoop(window.kit);
  wireInput(api);
  wireLinks(openLink);
  // Last: every listener and timer from here on belongs to a screen.
  installScreenScope(stage);
}

// ---- Events ----

/** Events, or the loop's operations, that arrived while the orb was
 * zapping a change in. */
const backlog: (
  | { event: AgentEvent; replay: boolean }
  | { ops: UiOp[]; replay: boolean }
  | { fields: JsonValue; replay: boolean }
  | { data: JsonValue; replay: boolean }
)[] = [];
let zapping = false;

/** The last of the loop's operations applied: keys only grow, and one seen
 * already (a resent view) is not applied again. */
let lastOp = 0;

/** Takes the screen from the loop's view family and its toasts from a cue. */
function listenToLoop(kit: LoopKit) {
  const queue = (ops: UiOp[], replay: boolean) => {
    backlog.push({ ops, replay });
    if (!zapping) drain();
  };
  kit.family(OPS_VIEW, (key, value, replay) => {
    const sequence = Number(key);
    const op = value === null ? undefined : parseUiOp(value);
    if (!op || !(sequence > lastOp)) return;
    lastOp = sequence;
    queue([op], replay);
  });
  // Behind the operations already waiting, so the screen is there first.
  kit.view(FIELDS_VIEW, (fields, replay) => {
    if (fields === null) return;
    backlog.push({ fields, replay });
    if (!zapping) drain();
  });
  kit.view(DATA_VIEW, (data, replay) => {
    if (data === null) return;
    backlog.push({ data, replay });
    if (!zapping) drain();
  });
  kit.onCue(TOAST_CUE, (data) => {
    const op = parseUiOp(data);
    if (op) queue([op], false);
  });
}

/** Handles events in order. One that waits for the orb holds the rest. */
function drain() {
  for (let next = backlog.shift(); next; next = backlog.shift()) {
    state.replaying = next.replay;
    if ("fields" in next) {
      restoreFields(next.fields);
      continue;
    }
    if ("data" in next) {
      restoreData(next.data);
      continue;
    }
    const wait =
      "ops" in next
        ? applyOps(next.ops, next.replay)
        : onEvent(next.event, next.replay);
    if (wait) {
      zapping = true;
      void wait.then(() => {
        zapping = false;
        drain();
      });
      return;
    }
  }
}

// ---- The stage ----

/** The first screen, before the agent draws anything (welcome.ts): ideas,
 * and the person's saved screens from earlier chats. */
function showWelcome(initial: JsonValue) {
  const listed = isObject(initial) ? initial.suggestions : undefined;
  const keptList = isObject(initial) ? initial.saved : undefined;
  renderWelcome(stage, {
    suggestions: Array.isArray(listed) ? listed.map(String) : [],
    saved: Array.isArray(keptList) ? keptList.map(String) : [],
  });
}

/** A patch the orb shoots in: its operation, its target, and how many
 * children the target had before. */
type Shot = { op: UiOp; element: Element; before: number };

/** Applies a change. A live patch is zapped in by the orb first; then the
 * returned promise holds later events until it is in. */
/** The operations in an agent's `ui` event. */
function opsOf(event: AgentEvent): UiOp[] {
  // The host forwards only this installation's custom events.
  const sceneId = event.payload.type === "custom" ? event.payload.sceneId : "";
  return uiOpsOf(sceneId, event.payload);
}

function applyOps(
  changes: readonly UiOp[],
  replay: boolean,
): Promise<void> | undefined {
  // A snapshot repeats the screen the canvas already shows, to shorten a
  // rebuild; live, putting it on the stage again would restart the screen.
  const ops = changes.filter((op) => replay || op.op !== "snapshot");
  if (ops.length === 0) return undefined;
  if (state.viewing !== -1) showScreen(-1);
  const shots = replay ? [] : shotsOf(ops);
  const zap =
    shots.length > 0
      ? orb.zap(
          shots.map(
            (shot): ZapTarget => ({
              element: shot.element,
              vanish: shot.op.op !== "append" && shot.op.op !== "prepend",
            }),
          ),
        )
      : undefined;
  if (!zap) {
    putOps(ops, replay);
    return undefined;
  }
  return zap.then(() => {
    putOps(ops, replay);
    for (const shot of shots) materialize(shot);
  });
}

/** The largest number of blocks a new screen's volley shoots. */
const VOLLEY = 4;

/** What the orb shoots for a change: the target of each patch that is on
 * the stage now, and for a new screen, the old screen's biggest visible
 * blocks. */
function shotsOf(ops: readonly UiOp[]): Shot[] {
  return ops.flatMap((op) => {
    if (op.op === "screen") return volleyOf(op);
    // A new number or a changed attribute shows at once.
    if (op.op === "text" || op.op === "attr") return [];
    if (!("target" in op) || !TARGET_ID.test(op.target)) return [];
    const element = stage.querySelector(`[id="${op.target}"]`);
    return element ? [{ op, element, before: element.children.length }] : [];
  });
}

/** The old screen's biggest blocks in view, for a new screen to replace. */
function volleyOf(op: UiOp): Shot[] {
  const view = stageWrap.getBoundingClientRect();
  return [...stage.querySelectorAll(":scope > *, :scope > * > *")]
    .map((element) => ({ element, rect: element.getBoundingClientRect() }))
    .filter(
      ({ rect }) =>
        rect.width * rect.height > 0 &&
        rect.bottom > view.top &&
        rect.top < view.bottom,
    )
    .sort((a, b) => b.rect.width * b.rect.height - a.rect.width * a.rect.height)
    .filter(
      // A block and one inside it are one target: keep the outer one.
      ({ element }, index, all) =>
        !all.slice(0, index).some((bigger) => bigger.element.contains(element)),
    )
    .slice(0, VOLLEY)
    .map(({ element }) => ({ op, element, before: 0 }));
}

/** Lets what a patch put in scan in, where the orb's beam hit. */
function materialize(shot: Shot) {
  const { op, element, before } = shot;
  element.classList.remove("orb-zapped");
  const added =
    op.op === "screen"
      ? [stage]
      : op.op === "fill"
        ? [element]
        : op.op === "replace"
          ? [stage.querySelector(`[id="${op.target}"]`)]
          : op.op === "append"
            ? [...element.children].slice(before)
            : op.op === "prepend"
              ? [...element.children].slice(0, element.children.length - before)
              : [];
  for (const node of added) {
    if (!node) continue;
    node.classList.add("orb-materialize");
    native.setTimeout(() => node.classList.remove("orb-materialize"), 700);
  }
}

/** Sizes the model sets on images that have one of the design system's
 * image classes, which the canvas removes: the class sizes the image, and
 * the model tends to shrink them. */
const IMAGE_SIZES = /^\s*(width|height|max-width|max-height)\s*:/i;

/** Lets images with a design-system class take the size their class
 * gives them, whatever sizes the markup added. */
function freeProductImages() {
  for (const img of stage.querySelectorAll(
    "img.product, img.cover, img.wide, img.thumb, img.portrait",
  )) {
    img.removeAttribute("width");
    img.removeAttribute("height");
    const style = img.getAttribute("style");
    if (style)
      img.setAttribute(
        "style",
        style
          .split(";")
          .filter((rule) => !IMAGE_SIZES.test(rule))
          .join(";"),
      );
  }
}

/** Puts a change on the stage. */
function putOps(ops: readonly UiOp[], replay: boolean) {
  applyUiOps(
    {
      root: stage,
      // The scene is the sandbox: the model's markup, scripts included, is
      // used as it is.
      clean: (html) => html,
      onScreen: (frame, isNew) => {
        endScreen();
        endScreenData();
        const current = state.screens.at(-1);
        if (isNew || !current) state.screens.push({ ...frame, html: "" });
        else Object.assign(current, frame);
        applyFrame(frame);
        if (!replay) {
          stage.classList.remove("enter");
          void stage.offsetWidth;
          stage.classList.add("enter");
          stageWrap.scrollTo({ top: 0 });
        }
      },
      onToast: (text, tone) => {
        if (!replay) toast(text, tone);
      },
      onAttr: (target, name, value) => showAttribute(target, name, value),
      onPart: (html) => {
        const next = document.createElement("template");
        next.innerHTML = html;
        addNew(stage, next.content, !replay);
      },
    },
    ops,
  );
  freeProductImages();
  if (!replay && state.scriptsLive) runScripts(stage);
  const current = state.screens.at(-1);
  if (current) current.html = stage.innerHTML;
  renderCrumbs();
}

/** Brings `shown` up to `next`, the same screen with more written: what
 * is already shown stays as it is (its images and classes too), and what is
 * new is added, fading in when `fade` is set. A node that differs from what
 * is shown in its place is replaced. */
function addNew(shown: ParentNode, next: ParentNode, fade: boolean) {
  const nextNodes = [...next.childNodes];
  for (const [index, node] of nextNodes.entries()) {
    const old = shown.childNodes[index];
    if (!old) {
      const added = document.importNode(node, true);
      shown.appendChild(added);
      if (fade && added instanceof Element) {
        added.classList.add("orb-materialize");
        native.setTimeout(() => added.classList.remove("orb-materialize"), 700);
      }
    } else if (
      old.nodeType === Node.TEXT_NODE &&
      node.nodeType === Node.TEXT_NODE
    ) {
      if (old.textContent !== node.textContent)
        old.textContent = node.textContent;
    } else if (
      old instanceof Element &&
      node instanceof Element &&
      old.tagName === node.tagName &&
      sameAttributes(old, node)
    ) {
      // A component arrives whole and builds its own inside; it is done.
      if (!old.tagName.includes("-")) addNew(old, node, fade);
    } else if (!old.isEqualNode(node))
      old.replaceWith(document.importNode(node, true));
  }
  while (shown.childNodes.length > nextNodes.length) shown.lastChild?.remove();
}

/** Whether an element shown has the attributes of one written, apart from
 * those the canvas changes itself (`src` of an image, `class`). An image
 * waiting for its file (`data-loading`) is not the same as the image with
 * its file. */
function sameAttributes(shown: Element, written: Element): boolean {
  if (
    shown.hasAttribute("data-loading") !== written.hasAttribute("data-loading")
  )
    return false;
  return [...written.attributes].every(
    ({ name, value }) =>
      name === "src" || name === "class" || shown.getAttribute(name) === value,
  );
}

/** A control shows its `value`, `checked` and `selected` attributes only
 * until the person changes it; a patch of one sets what it shows too. */
function showAttribute(target: UiElement, name: string, value: string | null) {
  const key = name.toLowerCase();
  if (
    key === "value" &&
    (target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement)
  )
    target.value = value ?? "";
  else if (key === "checked" && target instanceof HTMLInputElement)
    target.checked = value !== null;
  else if (key === "selected" && target instanceof HTMLOptionElement)
    target.selected = value !== null;
}

/** Shows an error from a canvas script, with a way to ask for a fix. */
function showScriptError(message: string) {
  const banner = byId("script-error");
  byId("script-error-text").textContent =
    `A script on this screen failed: ${message}`;
  byId("script-error-fix").setAttribute(
    "data-say",
    `The script on the canvas failed with: ${message}. Please fix it.`,
  );
  banner.hidden = false;
}

/** The scene kit's mark on an element whose session file it is trying
 * again (@5d-tech/agent-core's file-retry.ts). */
const KIT_FILE = "data-kit-file";

/** How long the canvas waits before each new try of a session file that
 * did not load, without the kit (the Pi morphy). */
const IMAGE_RETRY_MS = [500, 1000, 2000, 4000];
/** The tries so far of each image that failed. */
const imageTries = new WeakMap<HTMLImageElement, number>();

/** Hides an image on the stage whose file did not load, as the agent hides
 * one it could not fetch. A session file is tried again a few times first,
 * showing as loading: the host can be told of a file a moment after the
 * screen that shows it, and the first request for it fails. `error` does
 * not bubble, so the stage listens in the capture phase. */
function hideBrokenImage(event: Event) {
  const img = event.target;
  if (!(img instanceof HTMLImageElement)) return;
  const src = img.getAttribute("src");
  if (src === null) return;
  // On the loop, the scene kit tries session files again itself and marks
  // where it is (`data-kit-file`); the canvas only shows it.
  const kit = img.getAttribute(KIT_FILE);
  if (kit === "retrying") {
    img.setAttribute("data-loading", "");
    return;
  }
  if (kit === "failed") {
    img.removeAttribute("data-loading");
    img.setAttribute("data-missing", "");
    return;
  }
  const tries = imageTries.get(img) ?? 0;
  const wait = src.startsWith("files/") ? IMAGE_RETRY_MS[tries] : undefined;
  if (wait === undefined) {
    img.removeAttribute("data-loading");
    img.setAttribute("data-missing", "");
    return;
  }
  imageTries.set(img, tries + 1);
  img.setAttribute("data-loading", "");
  native.setTimeout(() => {
    // A later change may have replaced the image or pointed it elsewhere.
    if (!img.isConnected || img.getAttribute("src") !== src) return;
    img.removeAttribute("src");
    img.setAttribute("src", src);
  }, wait);
}

/** Takes the placeholder off an image once its file is in. */
function showLoadedImage(event: Event) {
  const img = event.target;
  if (img instanceof HTMLImageElement && img.hasAttribute("src"))
    img.removeAttribute("data-loading");
}

/** The URL a scene reads a session file at, relative to its document:
 * `files/` and the path, each character outside `A-Za-z0-9-._~/` encoded,
 * as `sceneFileUrlPath` in the SDK writes it. The canvas does not bundle
 * the SDK for this one function. */
function fileUrl(path: string): string {
  const encoded = encodeURIComponent(path)
    .replaceAll("%2F", "/")
    .replace(
      /[!'()*]/g,
      (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
    );
  return `files/${encoded}`;
}

/** Loads again the hidden images that read a file that was just added. */
function retryImages(file: { path: string }) {
  const src = fileUrl(file.path);
  // The kit tries its own again when the file is announced.
  for (const img of stage.querySelectorAll(
    `img[data-missing]:not([${KIT_FILE}])`,
  ))
    if (img.getAttribute("src") === src) {
      img.removeAttribute("data-missing");
      img.setAttribute("src", src);
    }
}

/** Puts a screen's mood, layout and pattern on the stage, for the styles. */
function applyFrame(frame: ScreenFrame) {
  for (const element of [stageWrap, stage]) {
    element.dataset.mood = frame.mood;
    element.dataset.layout = frame.layout;
    element.dataset.pattern = frame.pattern;
  }
}

/** Shows screen `index` (-1 for the current one). */
function showScreen(index: number) {
  const current = state.screens.at(-1);
  if (current && state.viewing === -1) current.html = stage.innerHTML;
  state.viewing = index === state.screens.length - 1 ? -1 : index;
  const screen = state.viewing === -1 ? current : state.screens[index];
  if (screen) {
    applyFrame(screen);
    endScreen();
    endScreenData();
    stage.innerHTML = screen.html;
    resetScripts(stage);
    if (state.scriptsLive) runScripts(stage);
  }
  shell.classList.toggle("is-earlier", state.viewing !== -1);
  renderCrumbs();
}

function renderCrumbs() {
  const active =
    state.viewing === -1 ? state.screens.length - 1 : state.viewing;
  crumbs.innerHTML = state.screens
    .map(
      (screen, i) =>
        `<button type="button" data-screen="${i}" aria-current="${i === active}">${escapeHtml(screen.title || "Untitled")}</button>`,
    )
    .join("");
  crumbs.lastElementChild?.scrollIntoView({ inline: "end" });
}

function toast(text: string, tone: string) {
  const element = document.createElement("div");
  element.className = `toast ${tone}`;
  element.textContent = text;
  toasts.append(element);
  native.setTimeout(() => element.remove(), 3200);
}

// ---- The rail ----

function onEvent(
  event: AgentEvent,
  replay: boolean,
): Promise<void> | undefined {
  const payload = event.payload;
  switch (payload.type) {
    case "custom":
      if (event.commandId) return undefined;
      if (payload.name === "library") receiveLibrary(payload.data);
      else return applyOps(opsOf(event), replay);
      return undefined;
    case "echoCommand": {
      const command = payload.command;
      if (command.type === "prompt" && event.sender?.kind !== "system")
        addMessage("user", escapeHtml(textOf(command.content)));
      if (command.type === "custom" && command.name === STATE_INPUT)
        restoreFields(command.data);
      if (command.type === "custom" && command.name === "say") {
        removePending();
        addMessage("user", escapeHtml(readText(command.data)));
      }
      if (command.type === "custom" && command.name === "action") {
        removePending();
        const action = readField(command.data, "action");
        addMessage("note", `You chose ${escapeHtml(action || "an action")}`);
      }
      return;
    }
    case "messageEnd": {
      const html = payload.content.map((block) => blockHtml(block)).join("");
      if (html.trim()) addMessage("agent", html);
      return;
    }
    case "toolCall":
      if (payload.status === "inProgress")
        working.textContent = QUIET_TOOLS.has(payload.toolName)
          ? "Drawing…"
          : `${payload.title ?? payload.toolName}…`;
      else if (payload.status !== "pending") working.textContent = "Thinking…";
      return;
    case "turnStart":
      setBusy(true);
      working.textContent = "Thinking…";
      return;
    case "turnEnd":
      setBusy(false);
      if (payload.stopReason === "error")
        addMessage("note", "Something went wrong. Try again.");
      for (const element of document.querySelectorAll(".is-pending"))
        element.classList.remove("is-pending");
      return;
    case "notice":
      addMessage("note", escapeHtml(payload.message));
      return;
    default:
      return;
  }
}

function blockHtml(block: ContentBlock): string {
  if (block.type === "text")
    return clean(marked.parse(block.text, { async: false }));
  if (block.type === "html" && block.html)
    return `<div class="card flat">${clean(block.html)}</div>`;
  return "";
}

function textOf(content: readonly ContentBlock[]): string {
  return content
    .map((block) => (block.type === "text" ? block.text : ""))
    .join("\n");
}

function readField(data: JsonValue, key: string): string {
  if (!isObject(data)) return "";
  const value = data[key];
  return value === undefined || value === null ? "" : String(value);
}

function readText(data: JsonValue): string {
  return readField(data, "text");
}

function addMessage(kind: "user" | "agent" | "note", html: string) {
  const element = document.createElement("div");
  element.className = `msg ${kind}`;
  element.innerHTML = html;
  messages.append(element);
  messages.scrollTop = messages.scrollHeight;
  if (
    !state.replaying &&
    kind === "agent" &&
    !shell.classList.contains("rail-open")
  )
    railToggle.dataset.unread = "true";
  return element;
}

function removePending() {
  messages.querySelector(".msg.pending")?.remove();
}

// ---- Status and input ----

/** How long the agent must be busy before the canvas shows it: a turn
 * that only saves field values ends sooner, and nothing flickers. */
const BUSY_SHOWN_AFTER_MS = 300;
let busyTimer: ReturnType<typeof native.setTimeout> | undefined;

function setBusy(busy: boolean) {
  clearTimeout(busyTimer);
  const show = (on: boolean) => {
    shell.classList.toggle("is-busy", on);
    orb.setBusy(on);
  };
  if (busy)
    busyTimer = native.setTimeout(() => show(true), BUSY_SHOWN_AFTER_MS);
  else show(false);
}

// ---- Field values ----

/** How long after the last change the field values go out. */
const STATE_DELAY_MS = 1_000;
/** The largest state sent; the protocol allows 64 KiB of custom data. */
const STATE_MAX_BYTES = 60_000;
let stateTimer: ReturnType<typeof native.setTimeout> | undefined;

/** The current screen's fields, as fields.ts uses them. */
function fieldControls(): FieldControl[] {
  return [...stage.querySelectorAll(FIELD_SELECTOR)].map((element) => {
    const kind = fieldKind(element.tagName, element.getAttribute("type"));
    return {
      kind,
      id: element.id,
      kept: keptKind(kind),
      check(on) {
        if (!(element instanceof HTMLInputElement)) return;
        element.checked = on;
        element.toggleAttribute("checked", on);
      },
      fill(value) {
        if (element instanceof HTMLTextAreaElement) {
          element.value = value;
          element.textContent = value;
        } else if (element instanceof HTMLSelectElement) {
          element.value = value;
          for (const option of element.options)
            option.toggleAttribute("selected", option.value === value);
        } else if (element instanceof HTMLInputElement) {
          element.value = value;
          element.setAttribute("value", value);
        }
      },
    };
  });
}

/** What the person has entered on the current screen. */
function readFields(): FieldState {
  const fields = [...stage.querySelectorAll(FIELD_SELECTOR)].flatMap(
    (element, index): FieldValue[] => {
      const kind = fieldKind(element.tagName, element.getAttribute("type"));
      if (!keptKind(kind)) return [];
      const field: FieldValue = { index, kind };
      if (element.id) field.id = element.id;
      if (checkable(kind) && element instanceof HTMLInputElement)
        field.checked = element.checked;
      else if (
        element instanceof HTMLInputElement ||
        element instanceof HTMLSelectElement ||
        element instanceof HTMLTextAreaElement
      )
        field.value = keptValue(element.value);
      return [field];
    },
  );
  return { screen: state.screens.at(-1)?.title ?? "", fields };
}

/** Sends the field values a moment after the last change. */
function fieldsChanged(api: SceneWindowApi) {
  clearTimeout(stateTimer);
  stateTimer = native.setTimeout(() => sendFields(api), STATE_DELAY_MS);
}

/** Sends the current screen's field values now, if they changed. */
function sendFields(api: SceneWindowApi) {
  if (stateTimer === undefined) return;
  clearTimeout(stateTimer);
  stateTimer = undefined;
  if (state.viewing !== -1) return;
  const fields = readFields();
  // The markup keeps the values too, so the screen history shows them.
  applyFieldState(fieldControls(), fields.fields);
  const current = state.screens.at(-1);
  if (current) current.html = stage.innerHTML;
  const data: JsonValue = fields;
  if (JSON.stringify(data).length > STATE_MAX_BYTES) return;
  // Only the newest values matter: drop any still waiting.
  state.queue = state.queue.filter((queued) => queued.name !== STATE_INPUT);
  send(api, STATE_INPUT, data);
}

/** Puts back field values from the log, onto the screen they were read
 * from. */
function restoreFields(data: JsonValue) {
  const fields = parseFieldState(data);
  const current = state.screens.at(-1);
  if (!fields || !current || fields.screen !== current.title) return;
  if (state.viewing !== -1) return;
  applyFieldState(fieldControls(), fields.fields);
  current.html = stage.innerHTML;
}

/** Puts the agent's copy of the screen's data into the screen: after a
 * reload, or when the model changed it. The screen's scripts redraw. */
function restoreData(value: JsonValue) {
  const current = state.screens.at(-1);
  if (!isObject(value) || !current || value.screen !== current.title) return;
  if (value.data === undefined) return;
  if (state.viewing === -1) {
    receiveData(stage, value.data, showScriptError);
    current.html = stage.innerHTML;
    return;
  }
  // The person is looking at an earlier screen: the data goes into the
  // current one's markup, for when they come back to it.
  const kept = document.createElement("div");
  kept.innerHTML = current.html;
  if (receiveData(kept, value.data)) current.html = kept.innerHTML;
}

function onStatus(api: SceneWindowApi, status: SceneStatus) {
  state.status = status;
  setBusy(status.busy);
  // Replay is over: run the scripts of the screen it left.
  if (status.mode !== "replay" && !state.scriptsLive) {
    state.scriptsLive = true;
    runScripts(stage);
  }
  if (status.mode === "live" && !status.busy && status.visible) flush(api);
}

/** Sends now when the agent is free, else queues. */
function send(api: SceneWindowApi, name: string, data: JsonValue) {
  const { mode, busy, visible } = state.status;
  if (mode !== "live") return;
  // On the loop, input is an event: answered at once, even while the agent
  // works, so it never waits in the queue.
  const loop = window.kit;
  if (loop) {
    loop
      .send(`canvas.${name}`, data)
      .catch((error: Error) => toast(`Not sent: ${error.message}`, "warning"));
    return;
  }
  if (busy || !visible || state.queue.length > 0) {
    state.queue.push({ name, data });
    return;
  }
  void deliver(api, { name, data });
}

/** Sends one input; a refusal because the agent got busy puts it back. */
async function deliver(api: SceneWindowApi, input: Queued) {
  try {
    await api.send(input.name, input.data);
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    if (code === "not-ready-or-busy" || code === "not-visible")
      state.queue.unshift(input);
    else toast(`Not sent: ${code || "unknown error"}`, "warning");
  }
}

/** Delivers the oldest queued input, once the agent is free. Delivered
 * directly: send() would queue it again behind the rest. */
function flush(api: SceneWindowApi) {
  const next = state.queue.shift();
  if (next) void deliver(api, next);
}

function say(api: SceneWindowApi, text: string) {
  const trimmed = text.trim();
  if (!trimmed) return;
  // Values typed just before go first, so the agent sees them.
  sendFields(api);
  const pending = addMessage("user", escapeHtml(trimmed));
  pending.classList.add("pending");
  send(api, "say", { text: trimmed });
}

function wireInput(api: SceneWindowApi) {
  railToggle.addEventListener("click", () => {
    shell.classList.toggle("rail-open");
    railToggle.dataset.unread = "false";
  });
  backToNow.addEventListener("click", () => showScreen(-1));
  byId("script-error-close").addEventListener("click", () => {
    byId("script-error").hidden = true;
  });
  byId("script-error-fix").addEventListener("click", () => {
    byId("script-error").hidden = true;
  });

  document.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const crumb = target.closest("[data-screen]");
    if (crumb) {
      showScreen(Number(crumb.getAttribute("data-screen")));
      return;
    }
    const sayButton = target.closest("[data-say]");
    if (sayButton) {
      say(api, sayButton.getAttribute("data-say") ?? "");
      return;
    }
    const actionElement = target.closest("[data-action]");
    if (actionElement instanceof HTMLElement && stage.contains(actionElement)) {
      event.preventDefault();
      const scope = actionElement.closest("[data-scope]") ?? stage;
      const data: ActionInput = {
        action: actionElement.dataset.action ?? "",
        fields: fieldValues(scope),
        screen: state.screens.at(-1)?.title ?? "",
      };
      if (actionElement.dataset.value !== undefined)
        data.value = actionElement.dataset.value;
      sendFields(api);
      actionElement.classList.add("is-pending");
      send(api, "action", data);
    }
  });

  stage.addEventListener("input", () => fieldsChanged(api));
  stage.addEventListener("change", () => fieldsChanged(api));

  stage.addEventListener("m-action", (event) => {
    if (!(event instanceof CustomEvent)) return;
    const detail: ActionDetail = event.detail;
    sendFields(api);
    send(api, "action", {
      action: detail.action,
      value: detail.value,
      screen: state.screens.at(-1)?.title ?? "",
    });
  });
}
