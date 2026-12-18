// What the model sees of the screens it drew. A screen's markup is often
// 5,000 to 15,000 tokens, and every `screen` and `patch` call keeps it in the
// conversation. The canvas already shows it, and the outline describes the
// current screen, so the model needs none of it back. Before each request,
// the markup in those calls becomes one fixed line: the screen's title, its
// size, and where the screen is saved, so the model can read the file when
// it needs the full markup.
//
// The line is the same at every request, so the part of the prompt before
// the newest messages does not change, and the provider's prompt cache keeps
// it. Only the request is changed; the conversation keeps the markup.

import { isRecord } from "@5d-tech/agent-core";
import type { JsonObject, JsonValue } from "@earendil-works/pi-ai";
import type { ContextEvent } from "@earendil-works/pi-coding-agent";

type Messages = ContextEvent["messages"];

/** Where the screen with this title is saved, if screens are saved. */
export type SavedPath = (title: string) => string | undefined;

/** Words every placeholder carries, so a tool can refuse one the model
 * copied into a new call as if it were markup. */
export const PLACEHOLDER_MARK = "placeholder, not markup";

/** Whether markup is (or contains) one of these placeholders. */
export function isPlaceholder(html: string): boolean {
  return html.includes(PLACEHOLDER_MARK);
}

/** How the log records shortened markup: `[12345 bytes]`. */
const LOGGED_SIZE = /^\[(\d+) bytes\]$/;

/** The markup's size, also when the log kept only its size. */
function sizeOf(html: string): number {
  const logged = LOGGED_SIZE.exec(html)?.[1];
  return logged ? Number(logged) : Buffer.byteLength(html, "utf8");
}

/** A size for people: `12 KB`. */
function shown(bytes: number): string {
  return bytes < 1_024 ? `${bytes} bytes` : `${Math.round(bytes / 1_024)} KB`;
}

/** The line a screen's markup becomes. */
function screenLine(title: string, html: string, path: SavedPath): string {
  const saved = path(title);
  return `[${PLACEHOLDER_MARK}: the ${shown(sizeOf(html))} of markup of screen "${title}" are left out of this record. Never copy this into a call; write real HTML.${
    saved
      ? ` The newest version saved under this title is in ${saved}; read it only to change markup the outline does not show, never to check a screen you drew.`
      : ""
  } The outline describes the screen the canvas shows now.]`;
}

/** The line a patch's markup becomes. */
function patchLine(html: string): string {
  return `[${PLACEHOLDER_MARK}: ${shown(sizeOf(html))} of markup left out of this record. Never copy this into a call; write real HTML. The outline describes the screen the canvas shows now.]`;
}

function isText(value: JsonValue | undefined): value is string {
  return String(value) === value;
}

/** The arguments of one tool call, with its markup left out. */
function withoutMarkup(
  name: string,
  args: JsonObject,
  path: SavedPath,
): JsonObject | undefined {
  if (name === "screen" && isText(args.html))
    return {
      ...args,
      html: screenLine(isText(args.title) ? args.title : "", args.html, path),
    };
  if (name === "patch" && Array.isArray(args.ops))
    return {
      ...args,
      ops: args.ops.map((op) =>
        isRecord(op) && isText(op.html)
          ? { ...op, html: patchLine(op.html) }
          : op,
      ),
    };
  return undefined;
}

/** The messages with the markup of every `screen` and `patch` call left
 * out. Messages without such calls are returned as they were. */
export function withoutScreenMarkup(
  messages: Messages,
  path: SavedPath,
): Messages {
  return messages.map((message) => {
    if (message.role !== "assistant") return message;
    let changed = false;
    const content = message.content.map((block) => {
      if (block.type !== "toolCall") return block;
      const args = withoutMarkup(block.name, block.arguments, path);
      if (!args) return block;
      changed = true;
      return { ...block, arguments: args };
    });
    return changed ? { ...message, content } : message;
  });
}
