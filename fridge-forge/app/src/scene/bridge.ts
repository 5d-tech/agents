// Bridge between the Portal scene host (`window.scene`) and the React app.
//
// The host replays every durable event right after the scene mounts, so the
// handlers MUST be registered synchronously when this module is first
// imported, before React renders (a handler added in an effect can miss the
// replay). Everything lands in a tiny module-level store the UI reads with
// useSyncExternalStore.
//
// Agent → scene events (update_scene). The contract lives in the
// fridge-forge-scene skill (.agents/skills/fridge-forge-scene/SKILL.md):
//   "order" { ingredients[], time, notes[], status: gathering|cooking, headline? }
//   "dish"  { name, totalTime, activeTime, serves, description, request{...},
//             fromFridge[], pantry[], steps[{time,text}], tips[], image?,
//             photoCredit?, photoMatch? } (the harness adds the photo fields)
// The older "oven" event (Oven Scene) is still understood as an order.
//
// Scene → agent (scene.send): "gossip" when things have been quiet.

import {
  isRecord,
  type JsonObject,
  type JsonValue,
  parseJson,
  readString,
} from "./json";

export interface Order {
  ingredients: string[];
  time: string;
  notes: string[];
  /** `served`: set by the scene once its dish is in the cookbook. */
  status: "gathering" | "cooking" | "served";
  headline: string;
}

export interface DishStep {
  time?: string;
  text: string;
}

export interface Recipe {
  /** Stable key: one page per dish name (a revised dish replaces its page). */
  id: string;
  name: string;
  totalTime: string;
  activeTime: string;
  serves: string;
  description: string;
  /** What the person asked for: their ingredients, time and notes. */
  request: { ingredients: string[]; time: string; notes: string[] };
  fromFridge: string[];
  pantry: string[];
  steps: DishStep[];
  tips: string[];
  /** A real photo of the dish, as a URL in the scene (see `safeImage`). */
  image?: string;
  /** Who took `image` (a real photo found for this dish), shown under it. */
  photoCredit?: {
    title: string;
    creator: string;
    license: string;
    source: string;
    /** The photo's page at its source, for the attribution link. */
    url?: string;
  };
  /** `close` when `image` shows something similar, not this dish: the page
   * says so. */
  photoMatch?: "exact" | "close";
}

export type HostMode = "replay" | "readOnly" | "live";

/** `say`: something she says out loud (her own cues). `gossip`: a whispered
 * aside, styled differently so it never reads as recipe progress. */
export type CueKind = "say" | "gossip";

/** The recipe's progress: thinking about the order, cooking, plating, and
 * done (filed in the cookbook). `idle` hides the status pill. */
export type RecipePhase = "idle" | "thinking" | "cooking" | "plating" | "done";

export interface SceneState {
  mode: HostMode;
  visible: boolean;
  busy: boolean;
  order: Order | null;
  /** Every recipe this conversation, oldest first. */
  cookbook: Recipe[];
  /** Recipes added since the cookbook was last opened. */
  unseen: number;
  /** Her latest reply text (streams in while the agent is answering). */
  note: string;
  /** True while an agent turn is running and its reply is streaming. */
  speaking: boolean;
  /** True while the current turn is a scene-initiated gossip turn. */
  gossiping: boolean;
  /** A short line in her mouth: her own ("Coming right up!") or a gossip
   * line from the harness's fast lane. Shown for `ms`. */
  cue: { text: string; at: number; ms: number; kind: CueKind } | null;
  /** Where the current recipe is, shown in its own status pill (never in
   * the speech bubble, so gossip and progress don't talk over each other). */
  phase: RecipePhase;
  /** When the phase last changed (ms, performance clock). */
  phaseAt: number;
  /** Counts turns, so each reply is its own utterance in the bubble. */
  turnSeq: number;
  /** When this turn's reply text started streaming, or null before that. */
  replyAt: number | null;
  /** The last thing the person said (typed in the scene or the chat). */
  you: { text: string; at: number } | null;
  /** How many messages the person has sent this conversation. */
  messagesSent: number;
  /** When anything last happened (ms, performance clock). */
  lastActivity: number;
}

/** Things the director should act out. Only emitted for live (non-replay) events. */
export type SceneAction =
  | { kind: "order"; order: Order; first: boolean }
  | { kind: "dish"; recipe: Recipe }
  | { kind: "turnStart"; gossip: boolean; opening: boolean }
  | { kind: "turnEnd" };

interface SceneHost {
  onInit(cb: (state: JsonValue) => void): void;
  /** One durable event of the log (Portal.md, "Scenes"): untyped JSON,
   * read field by field in `handle`. */
  onEvent(cb: (event: JsonValue, replay: boolean) => void): void;
  onStatus(
    cb: (s: { mode: HostMode; busy: boolean; visible: boolean }) => void,
  ): void;
  send(name: string, data?: JsonValue): Promise<JsonValue | undefined>;
  minimize(): Promise<void>;
}

// ---------------------------------------------------------------- sanitising

/** A string field, cut to `max` and trimmed; "" for anything else. */
const str = (v: JsonValue | undefined, max = 400) =>
  readString(v)?.slice(0, max).trim() ?? "";
/** A list of strings, at most `n`, each cut to `max`. */
const strList = (v: JsonValue | undefined, n = 30, max = 200) =>
  Array.isArray(v)
    ? v
        .map((x) => str(x, max))
        .filter(Boolean)
        .slice(0, n)
    : [];
/** An object field, or an empty object. */
const obj = (v: JsonValue | undefined): JsonObject => (isRecord(v) ? v : {});

/** A dish photo the agent published as a session file: the scene reads it at
 * `files/photos/<id>.jpg`, relative to its base (its `fileAccess` is
 * `photos/`). Nothing else loads: the scene sandbox has no web access. */
export const safeImage = (v: JsonValue | undefined) => {
  const url = readString(v);
  return url && /^files\/photos\/[A-Za-z0-9-]{1,64}\.jpg$/.test(url)
    ? url
    : undefined;
};

function toOrder(d: JsonObject): Order {
  // "oven" (older Oven Scene contract): chips + mode + caption/headline.
  const ingredients = strList(d.ingredients ?? d.chips, 12, 60);
  const status =
    str(d.status ?? d.mode, 20) === "cook" || str(d.status, 20) === "cooking"
      ? "cooking"
      : "gathering";
  return {
    ingredients,
    time: str(d.time ?? d.timeLimit, 40),
    notes: strList(d.notes, 6, 120),
    status,
    headline: str(d.headline, 120) || str(d.caption, 160),
  };
}

function toCredit(v: JsonValue | undefined): Recipe["photoCredit"] {
  const c = obj(v);
  const license = str(c.license, 40);
  if (!license) return undefined;
  return {
    title: str(c.title, 160),
    creator: str(c.creator, 80),
    license,
    source: str(c.source, 30),
    url: sourcePage(c.url),
  };
}

/** An https URL, or nothing: the only links the cookbook shows. */
function sourcePage(v: JsonValue | undefined): string | undefined {
  const text = str(v, 2048);
  if (!URL.canParse(text)) return undefined;
  const url = new URL(text);
  return url.protocol === "https:" && !url.username && !url.password
    ? url.href
    : undefined;
}

function toRecipe(d: JsonObject, order: Order | null): Recipe {
  const steps = Array.isArray(d.steps)
    ? d.steps
        .map((s) =>
          isRecord(s)
            ? { time: str(s.time, 40), text: str(s.text, 600) }
            : { text: str(s, 600) },
        )
        .filter((s) => s.text)
        .slice(0, 30)
    : [];
  const req = obj(d.request);
  const name = str(d.name, 120) || "Mama’s Special";
  return {
    id: name.toLowerCase(),
    name,
    totalTime: str(d.totalTime, 40),
    activeTime: str(d.activeTime, 40),
    serves: str(d.serves, 40),
    description: str(d.description, 600),
    // Fall back to the latest order if the agent left the request out.
    request: {
      ingredients: strList(req.ingredients, 20, 80).length
        ? strList(req.ingredients, 20, 80)
        : (order?.ingredients ?? []),
      time: str(req.time, 40) || order?.time || "",
      notes: strList(req.notes, 6, 120).length
        ? strList(req.notes, 6, 120)
        : (order?.notes ?? []),
    },
    fromFridge: strList(d.fromFridge),
    pantry: strList(d.pantry),
    steps,
    tips: strList(d.tips, 4, 400),
    image: safeImage(d.image),
    photoCredit: toCredit(d.photoCredit),
    photoMatch: d.photoMatch === "close" ? "close" : "exact",
  };
}

// ---------------------------------------------------------------- store

const now = () => performance.now();
let state: SceneState = {
  mode: "live",
  visible: true,
  busy: false,
  order: null,
  cookbook: [],
  unseen: 0,
  note: "",
  speaking: false,
  gossiping: false,
  cue: null,
  phase: "idle",
  phaseAt: performance.now(),
  turnSeq: 0,
  replyAt: null,
  you: null,
  messagesSent: 0,
  lastActivity: now(),
};
const listeners = new Set<() => void>();
const set = (patch: Partial<SceneState>) => {
  state = { ...state, ...patch };
  for (const l of listeners) l();
};
export const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
export const getState = () => state;

let actionListener: ((a: SceneAction) => void) | null = null;
const queued: SceneAction[] = [];
const emit = (a: SceneAction) =>
  actionListener ? actionListener(a) : queued.push(a);
/** The director subscribes here; actions that arrived before it mounted are flushed. */
export function onAction(fn: (a: SceneAction) => void) {
  actionListener = fn;
  for (const a of queued.splice(0)) fn(a);
  return () => {
    if (actionListener === fn) actionListener = null;
  };
}

/** How long a gossip line is protected from being talked over by her reply. */
export const GOSSIP_HOLD_MS = 3500;
/** No line in her bubble is replaced by another sooner than this, so lines
 * never fire off one after another faster than you can read them. */
const MIN_READ_MS = 5000;
let waiting: ReturnType<typeof setTimeout> | undefined;

/** Put a short line in her mouth (a cue of hers, or a gossip line). If the
 * line before it is still fresh, it waits its turn (only the newest waits). */
export function say(text: string, ms = 4000, kind: CueKind = "say") {
  clearTimeout(waiting);
  const c = state.cue;
  const age = c ? now() - c.at : Infinity;
  const fresh = c ? Math.min(c.ms, MIN_READ_MS) : 0;
  if (age < fresh) {
    waiting = setTimeout(() => say(text, ms, kind), fresh - age);
    return;
  }
  set({ cue: { text, at: now(), ms, kind } });
}

const setPhase = (phase: RecipePhase) => {
  if (state.phase !== phase) set({ phase, phaseAt: now() });
};

/** The recipe has landed in the cookbook (the director calls this). */
export function markRecipeFiled() {
  setPhase("done");
}

export function markCookbookSeen() {
  if (state.unseen) set({ unseen: 0 });
}

/** Sends what the person typed in the scene to Big Mama, as their own words.
 * Resolves to an error code when the host refuses (busy, hidden, …). */
export async function sendMessage(text: string): Promise<string | null> {
  const t = text.trim().slice(0, 2000);
  if (!t) return "empty";
  if (!host) {
    // Dev (playground): no agent, so just show it was said.
    await window.sceneMock?.send(t);
    return null;
  }
  try {
    await host.send("message", { text: t });
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

// ---------------------------------------------------------------- host wiring

const GOSSIP_PREFIX = "Scene input"; // how a prompt-framing harness marks scene.send turns
let ordersSeen = 0;
let pendingGossip = false;
let pendingOpening = false;

/** Some models send update data as a JSON string; accept both. */
function dataObject(data: JsonValue | undefined): JsonObject | null {
  const text = readString(data);
  const value = text === undefined ? data : parseJson(text);
  return isRecord(value) ? value : null;
}

/** The text of a list of content blocks. */
function blocksText(content: JsonValue | undefined, max: number): string[] {
  return (Array.isArray(content) ? content : [])
    .filter(isRecord)
    .filter((b) => b.type === "text")
    .map((b) => readString(b.text)?.slice(0, max) ?? "");
}

/** One event from the host: the store's next state, and what to act out. */
function handle(event: JsonValue, replay: boolean) {
  const e = obj(event);
  const commandId = readString(e.commandId);
  const p = obj(e.payload);
  const d = p.type === "custom" && !commandId ? dataObject(p.data) : null;
  if (d) {
    if (p.name === "order" || p.name === "oven") {
      const order = toOrder(d);
      const first = ordersSeen++ === 0;
      set({ order, lastActivity: now() });
      if (!replay && state.speaking)
        setPhase(order.status === "cooking" ? "cooking" : "thinking");
      if (!replay) emit({ kind: "order", order, first });
    } else if (p.name === "gossip") {
      // A line from the harness's fast lane (while she cooks, or because the
      // kitchen went quiet). History stays quiet on replay.
      const text = str(d.text, 300);
      if (text && !replay)
        say(text, Math.min(12000, Math.max(6000, text.length * 55)), "gossip");
      set({ lastActivity: now() });
    } else if (p.name === "dish") {
      const recipe = toRecipe(d, state.order);
      const i = state.cookbook.findIndex((r) => r.id === recipe.id);
      const cookbook =
        i >= 0
          ? state.cookbook.map((r, j) => (j === i ? recipe : r))
          : [...state.cookbook, recipe];
      set({
        cookbook,
        unseen: replay ? state.unseen : state.unseen + 1,
        order: state.order && { ...state.order, status: "served" },
        lastActivity: now(),
      });
      if (!replay) setPhase("plating");
      if (!replay) emit({ kind: "dish", recipe });
    }
  } else if (p.type === "echoCommand") {
    // The prompt that started this turn. Scene-initiated turns are framed
    // as "Scene input …"; anything else is the person (or the opener).
    // This agent: the scene's own `gossip` input. A harness that turns scene
    // input into prompts: the prompt it became ("Scene input `gossip` …").
    const c = obj(p.command);
    const text = (Array.isArray(c.content) ? c.content : [])
      .map((b) => readString(obj(b).text) ?? "")
      .join(" ");
    pendingGossip =
      (c.type === "custom" && c.name === "gossip") ||
      (text.startsWith(GOSSIP_PREFIX) && /gossip/i.test(text));
    // What the person said: typed in the scene (`message` input) or in the
    // chat (a prompt). The session's opening prompt is not theirs.
    const opening = commandId === "opening" || c.turnId === "opening";
    pendingOpening = opening;
    const said =
      c.type === "custom" && c.name === "message"
        ? str(dataObject(c.data)?.text, 2000)
        : c.type === "prompt" && !opening && !text.startsWith(GOSSIP_PREFIX)
          ? text.slice(0, 2000).trim()
          : "";
    if (said)
      set({
        you: { text: said, at: now() },
        messagesSent: state.messagesSent + 1,
      });
  } else if (p.type === "turnStart") {
    const gossip = pendingGossip;
    const opening = pendingOpening;
    pendingGossip = false;
    pendingOpening = false;
    // A gossip turn has nothing to think about: no dots, no status, she just
    // blurts it out when the line arrives.
    set({
      note: "",
      speaking: !replay && !gossip,
      gossiping: gossip,
      turnSeq: state.turnSeq + 1,
      replyAt: null,
      lastActivity: now(),
    });
    if (!replay && !gossip && !opening) setPhase("thinking");
    if (!replay) emit({ kind: "turnStart", gossip, opening });
  } else if (p.type === "textDelta") {
    set({
      // Raw, never trimmed: streamed chunks often start with the space
      // between two words.
      note: (state.note + (readString(p.text)?.slice(0, 4000) ?? "")).slice(
        -6000,
      ),
      speaking: !replay && !state.gossiping,
      replyAt: state.replyAt ?? now(),
      lastActivity: now(),
    });
  } else if (p.type === "messageEnd") {
    const text = blocksText(p.content, 8000).join("");
    set({ note: text || state.note, lastActivity: now() });
  } else if (p.type === "turnEnd") {
    // A turn that ended without a dish (a question back, say) clears the
    // status; a plated or filed dish keeps it until the pill fades.
    if (state.phase === "thinking" || state.phase === "cooking")
      setPhase("idle");
    set({ speaking: false, gossiping: false, lastActivity: now() });
    if (!replay) emit({ kind: "turnEnd" });
  }
}

declare global {
  interface Window {
    scene?: SceneHost;
    /** Dev only: present when there is no scene host, to drive the scene by hand. */
    sceneMock?: {
      emit(name: string, data: JsonValue): void;
      say(text: string, opts?: { gossip?: boolean }): void;
      send(text: string): Promise<void>;
      startTurn(opts?: { gossip?: boolean }): void;
      stream(text: string): Promise<void>;
      endTurn(): void;
    };
  }
}

/** The scene host, or undefined outside an agent (vite dev / preview). */
export const host: SceneHost | undefined = window.scene;

if (host) {
  host.onInit(() => {});
  host.onEvent(handle);
  host.onStatus(({ mode, busy, visible }) => set({ mode, busy, visible }));
} else {
  // Running outside an agent (vite dev / preview): a tiny mock to drive it.
  window.sceneMock = {
    emit: (name, data) =>
      handle({ payload: { type: "custom", name, data } }, false),
    send: async (text: string) => {
      handle(
        {
          payload: {
            type: "echoCommand",
            command: { type: "custom", name: "message", data: { text } },
          },
        },
        false,
      );
    },
    startTurn: (opts) => {
      if (opts?.gossip)
        handle(
          {
            payload: {
              type: "echoCommand",
              command: { type: "custom", name: "gossip" },
            },
          },
          false,
        );
      handle({ payload: { type: "turnStart" } }, false);
    },
    stream: async (text) => {
      for (let i = 0; i < text.length; i += 5) {
        handle(
          { payload: { type: "textDelta", text: text.slice(i, i + 5) } },
          false,
        );
        await new Promise((r) => setTimeout(r, 40));
      }
    },
    endTurn: () => {
      handle({ payload: { type: "messageEnd", content: [] } }, false);
      handle({ payload: { type: "turnEnd" } }, false);
    },
    say: (text, opts) => {
      if (opts?.gossip)
        handle(
          {
            payload: {
              type: "echoCommand",
              command: {
                content: [{ type: "text", text: `${GOSSIP_PREFIX} gossip` }],
              },
            },
          },
          false,
        );
      handle({ payload: { type: "turnStart" } }, false);
      let i = 0;
      const tick = () => {
        handle(
          { payload: { type: "textDelta", text: text.slice(i, i + 6) } },
          false,
        );
        i += 6;
        if (i < text.length) setTimeout(tick, 50);
        else {
          handle(
            {
              payload: {
                type: "messageEnd",
                content: [{ type: "text", text }],
              },
            },
            false,
          );
          handle({ payload: { type: "turnEnd" } }, false);
        }
      };
      setTimeout(tick, 700);
    },
  };
}
