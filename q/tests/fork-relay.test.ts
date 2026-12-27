import { expect, test } from "bun:test";
import type { JsonValue } from "@portal-protocol/core/v1";
import { z } from "zod";
import {
  eventData,
  ForkRelay,
  MAX_EVENT_BYTES,
  MAX_RELAY_EVENT_CHARS,
  MAX_RELAY_EVENTS,
  MAX_SCENE_BYTES,
  MAX_SCENE_CHUNK_BYTES,
  MAX_SCENE_CHUNKS,
  safePreview,
  sceneChunks,
  scenePage,
  withoutPage,
  withoutPageText,
} from "../src/fork-relay.ts";
import { terminalHtml } from "../src/scene.ts";
// Step 3 relay: the fork's page and events go to Q's scene as chunked or clipped custom events, never as one oversized event.
import { readJsonRecord, readJsonText, readWire } from "./wire-fixture.ts";

const AGENCY_LIMIT = 64 * 1024;
const bytes = <T>(v: T) => Buffer.byteLength(JSON.stringify(v));
const capture = () => {
  const sent: { name: string; data: any }[] = [];
  return {
    sent,
    send: (name: string, data: any) => void sent.push({ name, data }),
  };
};

test("a 147 KB page is cut into chunks well under Agency's 64 KiB limit and joins back exactly", () => {
  const html =
    "<!doctype html><p>é😀</p>\n" +
    "const a = '<div class=\"x\">';\n".repeat(5000) +
    "😀".repeat(2000);
  expect(Buffer.byteLength(html)).toBeGreaterThan(140_000);
  const parts = sceneChunks(html);
  expect(parts.join("")).toBe(html);
  expect(parts.length).toBeGreaterThanOrEqual(5);
  for (const p of parts)
    expect(bytes(p)).toBeLessThanOrEqual(MAX_SCENE_CHUNK_BYTES);
  expect(MAX_SCENE_CHUNK_BYTES).toBeLessThan(AGENCY_LIMIT / 1.5);
});

test("text that escapes badly in JSON still stays under the chunk limit, and surrogate pairs are never split", () => {
  const control = "\u0001".repeat(20_000); // each is six bytes once JSON-escaped
  const parts = sceneChunks(control + "😀".repeat(10_000));
  for (const p of parts) {
    expect(bytes(p)).toBeLessThanOrEqual(MAX_SCENE_CHUNK_BYTES);
    const last = p.charCodeAt(p.length - 1);
    expect(last >= 0xd800 && last <= 0xdbff).toBe(false);
  }
  expect(parts.join("")).toBe(control + "😀".repeat(10_000));
  expect(sceneChunks("")).toEqual([""]);
  // An odd offset puts the first cut inside an emoji; every chunk must still be well-formed text.
  const lone =
    /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
  const odd = "a" + "😀".repeat(20_000);
  const oddParts = sceneChunks(odd);
  expect(oddParts.length).toBeGreaterThan(1);
  for (const p of oddParts) expect(lone.test(p)).toBe(false);
  expect(oddParts.join("")).toBe(odd);
});

test("an event over the limit is clipped and marked, with its type and size kept; a normal event is untouched", () => {
  const small = { sequence: 4, payload: { type: "messageEnd", text: "hi" } };
  const kept = eventData("T", 7, small);
  expect(kept.clipped).toBe(false);
  expect(kept.data).toEqual({ testId: "T", seq: 7, event: small });
  const huge = {
    sequence: 9,
    payload: { type: "toolCall", output: "x".repeat(MAX_EVENT_BYTES * 2) },
  };
  const clipped = eventData("T", 8, huge);
  expect(clipped.clipped).toBe(true);
  expect(bytes(clipped.data)).toBeLessThan(AGENCY_LIMIT / 4);
  expect(clipped.data).toMatchObject({
    testId: "T",
    seq: 8,
    clipped: true,
    event: {
      sequence: 9,
      payload: { type: "clipped", originalType: "toolCall" },
    },
  });
  expect(
    readJsonRecord(readJsonRecord(clipped.data.event).payload).originalBytes,
  ).toBeGreaterThan(MAX_EVENT_BYTES);
  // Just under the limit passes through whole.
  const edge = {
    sequence: 1,
    payload: { type: "x", text: "y".repeat(MAX_EVENT_BYTES - 200) },
  };
  expect(eventData("T", 0, edge).clipped).toBe(false);
});

test("the relay sends numbered scene chunks once, the status, and durable events in order; transient events are skipped", () => {
  const { sent, send } = capture();
  const relay = new ForkRelay(send, "T1", "R1");
  relay.status({ outcome: "running" });
  const html = "<p>" + "w".repeat(90_000) + "</p>";
  relay.scene("scene-1", html);
  relay.scene("scene-1", html); // the same page again is not resent
  relay.event({ sequence: 1, payload: { type: "turnStart" } });
  relay.event({ payload: { type: "textDelta" } }); // transient: no sequence
  relay.event({
    sequence: 2,
    payload: {
      type: "setScene",
      html: "<p>big</p>".repeat(1000),
      sceneId: "scene-1",
    },
  });
  relay.event({ sequence: 3, payload: { type: "turnEnd" } });
  expect(sent[0]).toMatchObject({
    name: "q.forkTest",
    data: {
      testId: "T1",
      reviewId: "R1",
      test: { outcome: "running", testId: "T1" },
    },
  });
  const chunks = sent
    .filter((s) => s.name === "q.forkScene")
    .map((s) => s.data);
  expect(chunks.map((c) => c.index)).toEqual(chunks.map((_, i) => i));
  expect(
    chunks.every(
      (c) =>
        c.count === chunks.length &&
        c.testId === "T1" &&
        c.sceneId === "scene-1",
    ),
  ).toBe(true);
  expect(chunks.map((c) => c.text).join("")).toBe(html);
  const events = sent
    .filter((s) => s.name === "q.forkEvent")
    .map((s) => s.data);
  expect(events.map((e) => e.seq)).toEqual([0, 1, 2]);
  // The setScene event carries a size note, not the page.
  expect(JSON.stringify(events[1])).not.toContain("<p>big</p>");
  expect(events[1].event.payload.html).toContain("sent as q.forkScene");
  for (const s of sent) expect(bytes(s.data)).toBeLessThan(AGENCY_LIMIT);
  expect(relay.stats).toMatchObject({
    events: 3,
    omittedEvents: 0,
    clippedEvents: 0,
    sceneChunks: chunks.length,
  });
});

test("clipped, omitted and failed relays are counted in the stats, never dropped silently", () => {
  const { sent, send } = capture();
  const relay = new ForkRelay(send, "T2");
  relay.event({
    sequence: 1,
    payload: { type: "huge", text: "x".repeat(MAX_EVENT_BYTES * 2) },
  });
  for (let i = 0; i < MAX_RELAY_EVENTS + 4; i++)
    relay.event({ sequence: i + 2, payload: { type: "n" } });
  expect(relay.stats.clippedEvents).toBe(1);
  expect(relay.stats.events).toBe(MAX_RELAY_EVENTS);
  expect(relay.stats.omittedEvents).toBe(5);
  relay.status({ outcome: "passed" });
  expect(sent.at(-1)!.data.relay).toMatchObject({
    clippedEvents: 1,
    omittedEvents: 5,
  });

  const tooBig = new ForkRelay(send, "T3");
  tooBig.scene("s", "x".repeat(MAX_SCENE_BYTES + 1));
  expect(tooBig.stats.sceneOmitted).toBe(true);
  expect(sent.some((s) => s.name === "q.forkScene")).toBe(false);

  const failing = new ForkRelay(() => {
    throw new Error("closed");
  }, "T4");
  failing.event({ sequence: 1, payload: { type: "n" } });
  failing.scene("s", "<p>x</p>");
  expect(failing.stats.failedSends).toBe(2);
});

test("the scene HTML keeps its script exactly: dollar sequences in the bundle are not rewritten by the template", async () => {
  const bundle = await Bun.file(
    new URL("../scene/terminal.bundle.js", import.meta.url),
  ).text();
  expect(bundle).toContain("$${");
  expect(terminalHtml).toContain(bundle);
});

test("a page the scene would refuse for needing too many chunks is reported as omitted", () => {
  const { sent, send } = capture();
  // Under 2 MiB, but every control character costs six bytes in JSON, so this needs far more than 128 chunks.
  const page = "\u0001".repeat(MAX_SCENE_BYTES - 1);
  expect(sceneChunks(page).length).toBeGreaterThan(MAX_SCENE_CHUNKS);
  const relay = new ForkRelay(send, "T5");
  relay.scene("s", page);
  expect(relay.stats.sceneOmitted).toBe(true);
  expect(sent.some((s) => s.name === "q.forkScene")).toBe(false);
  // A plain page just under the 2 MiB cap is relayed whole, in about 64 chunks (not refused for needing more than 128).
  const ok = new ForkRelay(send, "T6");
  ok.scene("s", "a".repeat(MAX_SCENE_BYTES - 1));
  expect(ok.stats.sceneOmitted).toBe(false);
  const count = sent.filter((s) => s.data.testId === "T6").length;
  expect(count).toBeGreaterThan(60);
  expect(count).toBeLessThanOrEqual(MAX_SCENE_CHUNKS);
});

const lone =
  /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

test("a send that throws does not use up a seq: later events stay contiguous for the scene", () => {
  const sent: { name: string; data: any }[] = [];
  let fail = true;
  const relay = new ForkRelay((name, data) => {
    if (fail) throw new Error("rejected");
    sent.push({ name, data });
  }, "T7");
  relay.event({ sequence: 1, payload: { type: "a" } });
  fail = false;
  relay.event({ sequence: 2, payload: { type: "b" } });
  relay.event({ sequence: 3, payload: { type: "c" } });
  expect(sent.map((s) => s.data.seq)).toEqual([0, 1]);
  expect(relay.stats).toMatchObject({ events: 2, failedSends: 1 });
});

test("the clipped preview never ends in a lone surrogate and carries no NUL, so the send does not fail", () => {
  // Pad so that the 1,500-character cut of the event's JSON falls between the halves of an emoji.
  let event:
    | { sequence: number; payload: { type: string; text: string } }
    | undefined;
  for (let pad = 0; pad < 4 && !event; pad++) {
    const candidate = {
      sequence: 1,
      payload: {
        type: "big",
        text: "a".repeat(pad) + "😀".repeat(MAX_EVENT_BYTES),
      },
    };
    const code = JSON.stringify(candidate).charCodeAt(1499);
    if (code >= 0xd800 && code <= 0xdbff) event = candidate;
  }
  expect(event).toBeDefined();
  const { data, clipped } = eventData("T", 0, event!);
  expect(clipped).toBe(true);
  const preview = readJsonText(
    readJsonRecord(readJsonRecord(data.event).payload).preview,
  );
  expect(lone.test(preview)).toBe(false);
  expect(preview.includes("\0")).toBe(false);
  expect(preview.length).toBeLessThanOrEqual(1500);
  expect(safePreview("x😀", 2)).toBe("x");
  expect(safePreview("a\0b", 10)).toBe("ab");
});

test("events past the total character budget are counted as omitted, and the constant matches the scene's limit", async () => {
  const scene = readWire(
    await import("../scene/fork-test-state.js"),
    z.looseObject({ LIMITS: z.looseObject({ maxEventChars: z.number() }) }),
  );
  expect(MAX_RELAY_EVENT_CHARS).toBe(scene.LIMITS.maxEventChars);
  const { sent, send } = capture();
  const relay = new ForkRelay(send, "T8");
  const text = "x".repeat(40_000);
  for (let i = 0; i < 60; i++)
    relay.event({ sequence: i + 1, payload: { type: "t", text } });
  const sentChars = sent.reduce(
    (n, s) => n + JSON.stringify(s.data.event).length,
    0,
  );
  expect(sentChars).toBeLessThanOrEqual(MAX_RELAY_EVENT_CHARS);
  expect(relay.stats.events).toBe(sent.length);
  expect(relay.stats.events).toBeLessThan(60);
  expect(relay.stats.omittedEvents).toBe(60 - relay.stats.events);
  expect(sent.map((s) => s.data.seq)).toEqual(sent.map((_, i) => i));
});

// Dec 4, 2026: Studio Session sends its page as files (`entry`, `files`, `fileAccess`), which Q dropped (a hosted chat).
test("a page sent as files becomes one page when its entry is inline text and the only file; anything else says why it is not shown", () => {
  expect(scenePage({ html: "<p>a</p>" })).toEqual({ html: "<p>a</p>" });
  expect(
    scenePage({
      entry: "index.html",
      fileAccess: ["samples/", 7],
      files: { "index.html": { text: "<p>studio</p>" } },
    }),
  ).toEqual({ html: "<p>studio</p>", fileAccess: ["samples/"] });
  expect(
    scenePage({
      entry: "index.html",
      files: { "index.html": { text: "<p>x</p>" } },
    }),
  ).toEqual({ html: "<p>x</p>" });
  expect(
    scenePage({
      entry: "index.html",
      files: { "index.html": { text: "x" }, "app.js": { text: "y" } },
    }).notShown,
  ).toContain("2 files");
  expect(
    scenePage({
      entry: "index.html",
      files: { "index.html": { file: "files:abc" } },
    }).notShown,
  ).toContain("saved file");
  expect(scenePage({ entry: "index.html", files: {} }).notShown).toContain(
    "did not send",
  );
  expect(scenePage({ sceneId: "s" })).toEqual({});
  expect(
    withoutPageText(
      {
        entry: "index.html",
        files: {
          "index.html": { text: "hello" },
          "a.png": { file: "files:x" },
        },
      },
      undefined,
    ),
  ).toEqual({
    entry: "index.html",
    files: {
      "index.html": { text: "[5 bytes]" },
      "a.png": { file: "files:x" },
    },
  });
});

// Last pass, Dec 4, 2026: a live session keeps no page in memory (scene budget 0), but a page sent as files kept its whole text in the stored payload.
test("a page over the memory budget is kept without its text, whether sent as html or as files", () => {
  expect(withoutPage({ sceneId: "s", html: "<p>big</p>" })).toEqual({
    sceneId: "s",
  });
  expect(
    withoutPage({
      sceneId: "s",
      entry: "index.html",
      files: { "index.html": { text: "x".repeat(1000) } },
    }),
  ).toEqual({
    sceneId: "s",
    entry: "index.html",
    files: { "index.html": { text: "[1000 bytes]" } },
  });
});

test("the folders a page reads go with its first chunk only", () => {
  const sent: [string, any][] = [];
  const relay = new ForkRelay((n, d) => {
    sent.push([n, d]);
    return true;
  }, "t1");
  relay.scene("s1", "x".repeat(MAX_SCENE_CHUNK_BYTES * 2), ["samples/"]);
  const chunks = sent.filter(([n]) => n === "q.forkScene").map(([, d]) => d);
  expect(chunks.length).toBeGreaterThan(1);
  expect(chunks[0].fileAccess).toEqual(["samples/"]);
  for (const c of chunks.slice(1)) expect(c.fileAccess).toBeUndefined();
});
