// Instant commands: short messages the harness acts on with no model, so they
// take effect on the board at once ("faster", "stop", "clear"). Shared with the
// scene, whose info button lists exactly these (COMMAND_HELP).
//
// A message is a command only if *every* word in it is command vocabulary or
// filler ("ok go a bit faster please"). Anything else ("clear the board and
// draw a moon") goes to the model, which also knows the control lines and
// handles any other phrasing, just not instantly.

import { type Control, FASTER, SLOWER, type SpeedScope } from "./ops.ts";

/** What the info button shows: phrase → what it does. */
export const COMMAND_HELP: [string, string][] = [
  ["faster / slower", "speed up or slow down everything, even mid-stroke"],
  ["normal speed", "back to the usual pace"],
  ["text faster, shapes slower", "set writing and drawing speeds separately"],
  ["stop / pause", "the pen stops where it is"],
  ["resume / continue", "carry on from where it stopped"],
  ["clear", "wipe the board"],
];

/** Words that never change the meaning of a command. */
const FILLER = new Set(
  "ok okay please pls now go a bit little lot much way more just can you could would the it its hey and then draw drawing write writing be your so really very for of".split(
    " ",
  ),
);

const SCOPES = new Map<string, Exclude<SpeedScope, "all">>([
  ["text", "text"],
  ["words", "text"],
  ["letters", "text"],
  ["writing", "text"],
  ["handwriting", "text"],
  ["shapes", "shapes"],
  ["shape", "shapes"],
  ["drawings", "shapes"],
  ["lines", "shapes"],
  ["pictures", "shapes"],
]);

/** Multi-word phrases, matched before single words (after filler is removed). */
const PHRASES: [string[], Control | "faster" | "slower"][] = [
  [["speed", "up"], "faster"],
  [["slow", "down"], "slower"],
  [["normal", "speed"], { action: "speed", scope: "all", set: 1 }],
  [["reset", "speed"], { action: "speed", scope: "all", set: 1 }],
  [["hold", "on"], { action: "stop" }],
  [["keep", "going"], { action: "resume" }],
  [["carry", "on"], { action: "resume" }],
  [["clear", "board"], { action: "clear" }],
  [["wipe", "board"], { action: "clear" }],
  [["erase", "everything"], { action: "clear" }],
];

const WORDS = new Map<string, Control | "faster" | "slower" | "normal">([
  ["faster", "faster"],
  ["fast", "faster"],
  ["quicker", "faster"],
  ["quick", "faster"],
  ["hurry", "faster"],
  ["slower", "slower"],
  ["slow", "slower"],
  ["normal", "normal"],
  ["stop", { action: "stop" }],
  ["pause", { action: "stop" }],
  ["wait", { action: "stop" }],
  ["freeze", { action: "stop" }],
  ["resume", { action: "resume" }],
  ["continue", { action: "resume" }],
  ["unpause", { action: "resume" }],
  ["clear", { action: "clear" }],
  ["wipe", { action: "clear" }],
]);

/** Messages longer than this are never treated as commands. */
const MAX_WORDS = 12;

/** The controls a message asks for, or undefined when it isn't purely commands. */
export function matchCommand(message: string): Control[] | undefined {
  const words = message
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length || words.length > MAX_WORDS) return undefined;
  const kept = words.filter((w) => !FILLER.has(w));
  if (!kept.length) return undefined;

  const out: Control[] = [];
  let scope: SpeedScope | undefined;
  const speed = (kind: "faster" | "slower" | "normal") => {
    const s = scope ?? "all";
    out.push(
      kind === "normal"
        ? { action: "speed", scope: s, set: 1 }
        : {
            action: "speed",
            scope: s,
            factor: kind === "faster" ? FASTER : SLOWER,
          },
    );
    scope = undefined;
  };

  for (let i = 0; i < kept.length; ) {
    const phrase = PHRASES.find(([p]) => p.every((w, j) => kept[i + j] === w));
    if (phrase) {
      const [p, c] = phrase;
      if (c === "faster" || c === "slower") speed(c);
      else out.push(c);
      i += p.length;
      continue;
    }
    const w = kept[i] ?? "";
    const sc = SCOPES.get(w);
    if (sc) {
      // "text faster" or "faster text": a scope binds to the nearest speed word.
      const last = out.at(-1);
      if (
        scope === undefined &&
        last?.action === "speed" &&
        last.scope === "all" &&
        i > 0 &&
        !SCOPES.has(kept[i - 1] ?? "")
      )
        last.scope = sc;
      else scope = sc;
      i++;
      continue;
    }
    const c = WORDS.get(w);
    if (!c) return undefined;
    if (c === "faster" || c === "slower" || c === "normal") speed(c);
    else out.push(c);
    i++;
  }
  // A dangling scope ("text") with no speed word isn't a command.
  if (scope !== undefined || !out.length) return undefined;
  return out;
}

/** A short chat acknowledgement for instant commands. */
export function describeControls(controls: Control[]): string {
  return controls
    .map((c) => {
      if (c.action === "stop") return "Paused.";
      if (c.action === "resume") return "Resuming.";
      if (c.action === "clear") return "Cleared.";
      const who =
        c.scope === "all" ? "" : `${c.scope === "text" ? "Text" : "Shapes"} `;
      const how =
        c.set === 1
          ? "normal speed"
          : (c.factor ?? 1) > 1
            ? "faster"
            : "slower";
      return who ? `${who}${how}.` : `${how[0]?.toUpperCase()}${how.slice(1)}.`;
    })
    .join(" ");
}
