// The wiring between a scene and the page's board: `chalk` events from the
// agent draw on it and open or close the overlay; the conversation's own
// events give the cursor its thinking pose; the person's short commands
// ("faster", "stop") act at once while the board is in view, and on replay
// their lasting effects (speed, clear) apply again in log order. Handlers are
// registered as soon as `attach` runs, so it must run before anything
// asynchronous, or it misses the replay.

import { matchCommand } from "../commands.ts";
import { fields, type JsonValue, readArray, readString } from "../json.ts";
import { SURFACE_NAMES, type SurfaceName } from "../surface.ts";
import type { OverlayAt, OverlaySize } from "./overlay.ts";

/** The parts of a Portal event the board reads. */
export interface SceneEventLike {
  commandId?: string;
  payload: {
    type: string;
    name?: string;
    data?: JsonValue;
    turnId?: string;
    command?: { type?: string; content?: JsonValue };
  };
}

/** Anything with the scene's `onEvent`: `window.scene`, or a stand-in. */
export interface SceneLike {
  onEvent(fn: (event: SceneEventLike, replay: boolean) => void): void;
}

/** One `chalk` event's data, read defensively: it comes from the agent. */
export interface ChalkData {
  svg?: string;
  open?: OverlaySize | "closed";
  at?: OverlayAt;
  fix?: boolean;
  /** What to draw on from now on: black, green, white, or clear. */
  surface?: SurfaceName;
}

const OPENS = ["small", "large", "full", "closed"] as const;
const PLACES = ["right", "left", "center"] as const;

/** `{ svg, open, at, fix, surface }`, or a bare SVG string; anything else is dropped. */
export function readChalkData(
  data: JsonValue | undefined,
): ChalkData | undefined {
  const bare = readString(data);
  if (bare !== undefined) return { svg: bare };
  if (data === null || data === undefined || Array.isArray(data))
    return undefined;
  const d = fields(data);
  const out: ChalkData = {};
  const svg = readString(d.svg);
  if (svg !== undefined) out.svg = svg;
  const open = OPENS.find((o) => o === readString(d.open));
  if (open) out.open = open;
  const at = PLACES.find((p) => p === readString(d.at));
  if (at) out.at = at;
  if (d.fix === true) out.fix = true;
  const surface = SURFACE_NAMES.find((s) => s === readString(d.surface));
  if (surface) out.surface = surface;
  return out;
}

/** The person's words in a prompt echo; undefined for any other event. */
export function promptWords(event: SceneEventLike): string | undefined {
  const c = event.payload.command;
  if (event.payload.type !== "echoCommand" || c?.type !== "prompt")
    return undefined;
  if (!Array.isArray(c.content)) return undefined;
  return readArray(c.content)
    .map((block) => {
      const b = fields(block);
      return readString(b.type) === "text" ? (readString(b.text) ?? "") : "";
    })
    .join("\n")
    .trim();
}

export interface AttachTarget {
  /** A `chalk` event arrived (already validated). */
  chalk(data: ChalkData, replay: boolean, turnId?: string): void;
  thinking(on: boolean): void;
  /** The person typed a short command; return whether the board took it.
   * On replay the board applies only its lasting effects (speed, clear). */
  command(text: string, replay: boolean): boolean;
}

export interface AttachOptions {
  /** The custom event name (default "chalk"). */
  name?: string;
  /** Act on "faster", "stop"… typed in the chat while the board is in view (default true). */
  commands?: boolean;
  /** Show drawings in the overlay (default true). False for a scene that
   * puts the board in its own layout with `mount`: the overlay never opens. */
  overlay?: boolean;
}

export function wire(
  scene: SceneLike,
  target: AttachTarget,
  options: AttachOptions = {},
): void {
  const name = options.name ?? "chalk";
  const commands = options.commands !== false;
  scene.onEvent((event, replay) => {
    const p = event.payload;
    if (p.type === "custom") {
      // A scene's own sends come back with a commandId; they are not drawings.
      if (p.name !== name || event.commandId) return;
      const data = readChalkData(p.data);
      if (data) target.chalk(data, replay, p.turnId);
      return;
    }
    const words = promptWords(event);
    if (replay) {
      // A clear or a speed change lasts, so it replays in log order. Stop,
      // resume and the cursor's thinking pose belonged to the live turn.
      if (commands && words !== undefined && matchCommand(words))
        target.command(words, true);
      return;
    }
    if (words !== undefined) {
      if (commands && matchCommand(words)) target.command(words, false);
      target.thinking(true);
    } else if (p.type === "turnStart") target.thinking(true);
    else if (p.type === "turnEnd") target.thinking(false);
  });
}
