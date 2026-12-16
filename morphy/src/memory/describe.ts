// How morphy's tool calls read in a memory entry: short fixed lines, never
// a screen's markup. A screen names the file it is saved in, so the model can
// read it back from any later chat.

import type { JsonObject, JsonValue } from "@earendil-works/pi-ai";
import { clip as clipText, isRecord } from "@5d-tech/agent-core";
import type { SavedPath } from "../context.ts";
import type { Describe } from "./memory.ts";

/** The most of a tool's arguments an unknown tool's line shows. */
const ARGS_CHARS = 160;

/** Text cut to ARGS_CHARS, never inside an emoji. */
function clip(value: string): string {
  const cut = clipText(value, ARGS_CHARS);
  return cut === value ? value : `${cut}…`;
}

function text(value: JsonValue | undefined): string {
  return String(value) === value ? value : "";
}

/** Describes morphy's tool calls; `path` says where a screen is saved. */
export function describeCalls(path: SavedPath): Describe {
  return (name: string, args: JsonObject): string => {
    if (name === "screen") {
      const title = text(args.title);
      const size = Buffer.byteLength(text(args.html), "utf8");
      const saved = path(title);
      return `drew the screen "${title}" (${args.pattern ?? "custom"}, ${Math.max(1, Math.round(size / 1_024))} KB${saved ? `, saved at ${saved}` : ""})`;
    }
    if (name === "draw")
      return `had the screen "${text(args.title)}" drawn: ${clip(text(args.brief))}`;
    if (name === "patch") {
      const targets = Array.isArray(args.ops)
        ? args.ops.flatMap((op) =>
            isRecord(op) ? [`${text(op.op)} #${text(op.target)}`] : [],
          )
        : [];
      return `changed the screen: ${targets.join(", ")}`;
    }
    if (name === "open_screen")
      return `opened the saved screen "${text(args.title)}"`;
    if (name === "page_images")
      return `took the images of the page ${text(args.url)}`;
    if (name === "find_images") {
      const queries = Array.isArray(args.queries)
        ? args.queries.map((query) => `"${text(query)}"`)
        : [];
      return `looked for photos of ${queries.join(", ")}`;
    }
    if (name === "toast") return `showed the notice "${text(args.text)}"`;
    if (name === "zoom") return "looked back in memory";
    return `${name} ${clip(JSON.stringify(args))}`;
  };
}
