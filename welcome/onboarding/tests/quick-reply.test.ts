// The quick reply at the two open questions (onboarding/quick-reply.ts):
// never a question, never long; otherwise the part's own line.

import { expect, test } from "bun:test";
import { chatReply, quickReply } from "../quick-reply.ts";

test("a question is cut out of the reply", () => {
  // "whaddup" → "Not much, what's up with you?"
  expect(quickReply("Not much. What's up with you?", 6)).toBe("Not much.");
  expect(quickReply("Same! How about you?", 6)).toBe("Same!");
});

test("a reply that's only a question, or too long, falls to the part's line", () => {
  expect(quickReply("Not much, what's up with you?", 6)).toBeUndefined();
  // "I'm good" → the weird one
  expect(
    quickReply(
      "Nice, glad to hear it! Good timing, you just walked into the good part.",
      6,
    ),
  ).toBeUndefined();
  expect(quickReply("", 6)).toBeUndefined();
  expect(quickReply(undefined, 6)).toBeUndefined();
});

test("a quick reply goes through as it is", () => {
  expect(quickReply("Sup!", 6)).toBe("Sup!");
  expect(quickReply("Glad to hear it.", 6)).toBe("Glad to hear it.");
  // (a rhetorical question is cut as well)
  expect(quickReply("Right? It feels boxed in.", 10)).toBe(
    "It feels boxed in.",
  );
});

test("in a chat bubble, it ends without a full stop", () => {
  expect(chatReply("Ha. Glad to hear it.", 6)).toBe("Ha. Glad to hear it");
  expect(chatReply("Sup!", 6)).toBe("Sup!");
  expect(chatReply("Well...", 6)).toBe("Well...");
});
