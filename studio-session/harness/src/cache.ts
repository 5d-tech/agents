// One more prompt-cache marker, on the message just before the turn's beat note.
//
// Pi marks three places in every request (pi-ai openai-completions.js,
// applyAnthropicCacheControl): the system prompt, the last tool and the last
// message. The beat note (session.ts beatContext) sits right after the turn's
// own message, and the next turn drops it and trims that turn's parts, so the
// request changes from that point on. Nothing before the note was ever
// marked, so every turn read only the system prompt from the cache and wrote
// the whole chat again (6k to 23k tokens a turn in a local run, 2026-11-16).
// With a marker on the message before the note, the next turn reads the chat
// up to there from the cache and writes only the last turn and the new note.
// Anthropic allows four markers per request; this is the fourth.

import { type Static, Type } from "typebox";
import { Value } from "typebox/value";

/** A prompt-cache marker, as Pi puts it on a part (`{ type: "ephemeral" }`,
 * with a `ttl` for the longer cache). */
const Marker = Type.Object({
  type: Type.String(),
  ttl: Type.Optional(Type.String()),
});
type Marker = Static<typeof Marker>;
/** A message part as Pi sends it: text, or an image by URL. The marker reads
 * only `type`, `text` and `cache_control`; `image_url` is listed so the type
 * describes the parts a real request carries. */
const Part = Type.Object({
  type: Type.Optional(Type.String()),
  text: Type.Optional(Type.String()),
  image_url: Type.Optional(Type.Object({ url: Type.String() })),
  cache_control: Type.Optional(Marker),
});
const Message = Type.Object({
  role: Type.Optional(Type.String()),
  content: Type.Optional(
    Type.Union([Type.String(), Type.Array(Part), Type.Null()]),
  ),
});
type Message = Static<typeof Message>;

/** What the cache marker needs of a provider request: its messages. Pi hands
 * the request over as `unknown`; a request that doesn't fit is left alone. */
export const ChatPayload = Type.Object({ messages: Type.Array(Message) });
export type ChatPayload = Static<typeof ChatPayload>;

/** A message's text, its text parts joined. */
const textOf = (m: Message) =>
  Array.isArray(m.content)
    ? m.content.map((p) => (p?.type === "text" ? (p.text ?? "") : "")).join("")
    : (m.content ?? "");

/** The cache marker Pi used elsewhere in this payload (same TTL), or the
 * default one. */
function markerIn(messages: Message[]): Marker {
  for (const m of messages)
    if (Array.isArray(m.content))
      for (const p of m.content) if (p?.cache_control) return p.cache_control;
  return { type: "ephemeral" };
}

/**
 * Marks the message just before the one whose text is `note` (its last text
 * part). Returns the payload, changed in place, or unchanged when there is no
 * such note, nothing before it, or no text to mark. Only a payload with Pi's
 * markers (an Anthropic model) gets one: another provider would reject it.
 */
export function markBeforeNote(
  payload: ChatPayload,
  note: string,
): ChatPayload {
  const list = payload.messages;
  if (!note) return payload;
  if (
    !list.some(
      (m) =>
        Array.isArray(m.content) && m.content.some((p) => p?.cache_control),
    )
  )
    return payload;
  const at = list.findIndex((m) => m.role === "user" && textOf(m) === note);
  const before = at < 1 ? undefined : list[at - 1];
  if (!before) return payload;
  const marker = markerIn(list);
  if (!Array.isArray(before.content)) {
    if (!before.content) return payload;
    before.content = [
      { type: "text", text: before.content, cache_control: marker },
    ];
    return payload;
  }
  for (let i = before.content.length - 1; i >= 0; i--) {
    const part = before.content[i];
    if (part?.type === "text" && part.text) {
      before.content[i] = { ...part, cache_control: marker };
      return payload;
    }
  }
  return payload;
}

/**
 * `markBeforeNote` for a request Pi hands over without a type: a payload that
 * doesn't have the chat shape (`messages` of messages) is left untouched.
 * Returns the payload either way, changed in place when it was marked.
 */
export function markChatPayload<T>(payload: T, note: string): T {
  if (Value.Check(ChatPayload, payload)) markBeforeNote(payload, note);
  return payload;
}
