// Covers markBeforeNote (cache.ts): the fourth prompt-cache marker, on the
// message just before the turn's beat note, so the next turn reads the chat
// up to there from the cache instead of writing it all again.
// Real: markBeforeNote. Faked: the request payload, shaped as pi-ai's
// openai-completions.js builds it (Pi's own markers already placed on the
// system prompt and the last message's last text part).
// Accepts: a string or parts message before the note gets Pi's marker on its
// last text part. Rejects (payload unchanged): no Pi markers (not an Anthropic
// model), no note, the note first, nothing to mark before it.
// markChatPayload (the gate Pi's request goes through): a payload shaped like
// Pi's gets the marker; one that does not fit (messages not a list, a message
// whose content is a number) is returned untouched. The shapes are checked
// against pi-ai's openai-completions.js by hand.
import { describe, expect, test } from "bun:test";
import {
  type ChatPayload,
  markBeforeNote,
  markChatPayload,
} from "../src/cache.ts";

type Content = ChatPayload["messages"][number]["content"];

const MARK = { type: "ephemeral" };
const NOTE = "<beat>\n92 BPM, C minor\nNo tracks yet.\n</beat>";

/** A first request of a turn, as Pi sends it: system, history, the turn's
 * message, then the note (the last message, which Pi marked). */
function payload(turnMessage: Content = "make the drums harder") {
  return {
    model: "default",
    messages: [
      {
        role: "system",
        content: [
          { type: "text", text: "You are the studio.", cache_control: MARK },
        ],
      },
      { role: "user", content: "Dr. Dre" },
      { role: "assistant", content: "Let's go." },
      { role: "user", content: turnMessage },
      {
        role: "user",
        content: [{ type: "text", text: NOTE, cache_control: MARK }],
      },
    ],
  };
}

/** The message at `i`: every payload here has it. */
function at(p: ChatPayload, i: number) {
  const m = p.messages[i];
  if (!m) throw new Error(`the test payload has no message ${i}`);
  return m;
}

/** How many cache markers a payload carries. */
const markers = (p: ChatPayload) =>
  p.messages
    .flatMap((m) => (Array.isArray(m.content) ? m.content : []))
    .filter((x) => x.cache_control).length;

describe("the marker before the beat note", () => {
  test("lands on the turn's message, as one more marker", () => {
    const p = payload();
    markBeforeNote(p, NOTE);
    expect(at(p, 3).content).toEqual([
      { type: "text", text: "make the drums harder", cache_control: MARK },
    ]);
    expect(markers(p)).toBe(3);
  });

  test("goes on the last text part of a message with parts", () => {
    const p = payload([
      { type: "text", text: "first" },
      { type: "image_url", image_url: { url: "data:," } },
      { type: "text", text: "last" },
    ]);
    markBeforeNote(p, NOTE);
    expect(at(p, 3).content).toEqual([
      { type: "text", text: "first" },
      { type: "image_url", image_url: { url: "data:," } },
      { type: "text", text: "last", cache_control: MARK },
    ]);
  });

  test("copies Pi's own marker, TTL included", () => {
    const long = { type: "ephemeral", ttl: "1h" };
    const p = payload();
    at(p, 0).content = [
      { type: "text", text: "You are the studio.", cache_control: long },
    ];
    markBeforeNote(p, NOTE);
    expect(at(p, 3).content).toEqual([
      { type: "text", text: "make the drums harder", cache_control: long },
    ]);
  });

  // Later requests of a turn: the note is no longer last.
  test("is found when tool calls follow the note", () => {
    const p = payload();
    p.messages.push(
      { role: "assistant", content: "" },
      {
        role: "tool",
        content: [{ type: "text", text: "Added.", cache_control: MARK }],
      },
    );
    markBeforeNote(p, NOTE);
    expect(at(p, 3).content).toEqual([
      { type: "text", text: "make the drums harder", cache_control: MARK },
    ]);
  });
});

describe("a payload left as it is", () => {
  test("without Pi's markers (a model that isn't Anthropic's)", () => {
    const p = {
      messages: [
        { role: "user", content: "hi" },
        { role: "user", content: NOTE },
      ],
    };
    const before = JSON.stringify(p);
    markBeforeNote(p, NOTE);
    expect(JSON.stringify(p)).toBe(before);
  });

  test("without the note", () => {
    const p = payload();
    const before = JSON.stringify(p);
    markBeforeNote(p, "<beat>something else</beat>");
    expect(JSON.stringify(p)).toBe(before);
  });

  test("with an empty message before the note", () => {
    const p = payload("");
    const before = JSON.stringify(p);
    markBeforeNote(p, NOTE);
    expect(JSON.stringify(p)).toBe(before);
  });

  test("with an empty note", () => {
    const p = payload();
    const before = JSON.stringify(p);
    markBeforeNote(p, "");
    expect(JSON.stringify(p)).toBe(before);
  });
});

describe("the gate on the request Pi hands over", () => {
  test("marks a payload shaped like Pi's chat request", () => {
    const p = payload();
    markChatPayload(p, NOTE);
    expect(markers(p)).toBe(3);
    expect(at(p, 3).content).toEqual([
      { type: "text", text: "make the drums harder", cache_control: MARK },
    ]);
  });

  test("marks a payload whose message holds an image part with a url", () => {
    const p = payload([
      { type: "text", text: "like this" },
      { type: "image_url", image_url: { url: "data:image/png;base64,AA" } },
    ]);
    markChatPayload(p, NOTE);
    expect(JSON.stringify(p)).toContain("cache_control");
    expect(markers(p)).toBe(3);
  });

  test("leaves a payload that does not fit untouched", () => {
    // A message whose content is neither text nor a list of parts.
    const odd = {
      messages: [
        {
          role: "user",
          content: [{ type: "text", text: "x", cache_control: MARK }],
        },
        { role: "user", content: 7 },
        { role: "user", content: NOTE },
      ],
    };
    const before = JSON.stringify(odd);
    expect(markChatPayload(odd, NOTE)).toBe(odd);
    expect(JSON.stringify(odd)).toBe(before);
    const notChat = { model: "default", input: "text" };
    expect(markChatPayload(notChat, NOTE)).toBe(notChat);
    expect(JSON.stringify(notChat)).toBe('{"model":"default","input":"text"}');
  });
});
