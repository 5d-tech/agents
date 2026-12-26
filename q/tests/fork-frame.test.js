// The nested frame protocol: the parent trusts only the frame's own window and valid shapes; the shim runs the fork's page contract.

import { expect, test } from "bun:test";
import {
  createForkTestHub,
  createFrameHub,
  FLOOD,
  FRAME_CSP,
  FRAME_TAG,
  frameDocument,
  parseFrameMessage,
  SHIM_SOURCE,
} from "../scene/fork-frame.js";
import { isString } from "../src/runtime-value.ts";

const msg = (m) => ({ q: FRAME_TAG, v: 1, ...m });
const frameWindow = () => ({
  posted: [],
  postMessage(m, target) {
    this.posted.push([m, target]);
  },
});

test("only messages whose source is the frame's own window are accepted", () => {
  const seen = [];
  const hub = createFrameHub({ onMessage: (id, m) => seen.push([id, m.type]) });
  const win = frameWindow(),
    other = frameWindow();
  hub.register("A", { contentWindow: win }, () => []);
  expect(
    hub.handle({
      source: other,
      data: msg({ type: "send", name: "x", data: 1 }),
    }),
  ).toBe(false);
  expect(
    hub.handle({
      source: null,
      data: msg({ type: "send", name: "x", data: 1 }),
    }),
  ).toBe(false);
  expect(hub.handle({ source: undefined, data: msg({ type: "ready" }) })).toBe(
    false,
  );
  expect(seen).toEqual([]);
  expect(
    hub.handle({
      source: win,
      data: msg({ type: "send", name: "x", data: 1 }),
    }),
  ).toBe(true);
  expect(seen).toEqual([["A", "send"]]);
  // A message from one test's frame is never attributed to another test.
  const win2 = frameWindow();
  hub.register("B", { contentWindow: win2 }, () => []);
  hub.handle({
    source: win2,
    data: msg({ type: "error", kind: "error", message: "b" }),
  });
  expect(seen[1]).toEqual(["B", "error"]);
});

test("messages with the wrong tag, version or shape are ignored even from the frame", () => {
  const seen = [];
  const hub = createFrameHub({ onMessage: (id, m) => seen.push(m) });
  const win = frameWindow();
  hub.register("A", { contentWindow: win }, () => []);
  const bad = [
    null,
    "text",
    5,
    {},
    { q: "other", v: 1, type: "ready" },
    { q: FRAME_TAG, v: 2, type: "ready" },
    msg({ type: "unknown" }),
    msg({ type: "send" }),
    msg({ type: "send", name: "" }),
    msg({ type: "send", name: "n".repeat(201) }),
    msg({ type: "error", kind: "weird", message: "m" }),
    msg({ type: "error", kind: "error", message: 5 }),
  ];
  for (const data of bad) expect(hub.handle({ source: win, data })).toBe(false);
  expect(seen).toEqual([]);
  expect(
    parseFrameMessage(
      msg({ type: "send", name: "n", data: { a: "x".repeat(5000) } }),
    ).preview.length,
  ).toBeLessThanOrEqual(401);
});

test("ready replays every recorded event to the frame once, then live events follow; nothing is sent twice", () => {
  const events = [{ sequence: 1 }, { sequence: 2 }];
  const hub = createFrameHub({ onMessage() {} });
  const win = frameWindow();
  hub.register("A", { contentWindow: win }, () => events);
  hub.sync("A");
  expect(win.posted).toEqual([]);
  hub.handle({ source: win, data: msg({ type: "ready" }) });
  expect(win.posted.length).toBe(1);
  expect(win.posted[0][0]).toMatchObject({
    type: "events",
    replay: true,
    events: [{ sequence: 1 }, { sequence: 2 }],
  });
  expect(win.posted[0][1]).toBe("*");
  hub.sync("A");
  expect(win.posted.length).toBe(1);
  events.push({ sequence: 3 });
  hub.sync("A");
  expect(win.posted[1][0]).toMatchObject({
    replay: false,
    events: [{ sequence: 3 }],
  });
  // A reloaded page announces itself again and gets the whole record again.
  hub.handle({ source: win, data: msg({ type: "ready" }) });
  expect(win.posted[2][0]).toMatchObject({
    replay: true,
    events: [{ sequence: 1 }, { sequence: 2 }, { sequence: 3 }],
  });
});

test("captured sends only become display state: nothing reaches window.scene.send", () => {
  const sent = [];
  globalThis.window = { scene: { send: (...a) => sent.push(a) } };
  try {
    const entry = { captured: [], errors: [] };
    let redraws = 0;
    const hub = createForkTestHub({
      entryFor: (id) => (id === "A" ? entry : undefined),
      redraw: () => redraws++,
    });
    const win = frameWindow();
    hub.register("A", { contentWindow: win }, () => []);
    hub.handle({
      source: win,
      data: msg({
        type: "send",
        name: "q.fork.invite",
        data: { prompt: "Customize" },
      }),
    });
    hub.handle({
      source: win,
      data: msg({
        type: "error",
        kind: "render",
        message: "The page rendered nothing.",
      }),
    });
    expect(entry.captured).toEqual([
      { name: "q.fork.invite", text: '{"prompt":"Customize"}' },
    ]);
    expect(entry.errors).toEqual([
      { name: "render", text: "The page rendered nothing." },
    ]);
    expect(redraws).toBe(2);
    expect(sent).toEqual([]);
    // A send from a window that is not the frame is neither captured nor forwarded.
    hub.handle({
      source: frameWindow(),
      data: msg({ type: "send", name: "evil", data: 1 }),
    });
    expect(entry.captured.length).toBe(1);
    expect(sent).toEqual([]);
  } finally {
    delete globalThis.window;
  }
});

function runShim() {
  const listeners = {},
    timers = [],
    parent = frameWindow();
  const win = { addEventListener: (t, f) => (listeners[t] = f) };
  const doc = {
    readyState: "complete",
    body: { children: [], textContent: "" },
    addEventListener() {},
  };
  new Function("window", "parent", "document", "setTimeout", SHIM_SOURCE)(
    win,
    parent,
    doc,
    (f) => timers.push(f),
  );
  return {
    win,
    listeners,
    timers,
    parent,
    doc,
    deliver: (data, source = parent) => listeners.message({ source, data }),
  };
}

test("the shim gives the page window.scene: send is posted to the parent and resolves; it never throws", async () => {
  const s = runShim();
  expect(s.parent.posted[0][0]).toMatchObject({
    q: FRAME_TAG,
    v: 1,
    type: "ready",
  });
  const circular = {};
  circular.self = circular;
  const ok = await s.win.scene.send("custom", { a: 1 });
  await s.win.scene.send("custom", circular);
  expect(ok.captured).toBe(true);
  const sends = s.parent.posted
    .map((p) => p[0])
    .filter((m) => m.type === "send");
  expect(sends[0]).toMatchObject({ name: "custom", data: { a: 1 } });
  expect(sends.length).toBe(2);
});

test("the shim delivers recorded events to a late handler and live events to all, and ignores other sources", () => {
  const s = runShim();
  const got = [];
  s.deliver(msg({ type: "events", events: [{ n: 1 }], replay: true }));
  s.win.scene.onEvent((e, replay) => got.push([e.n, replay]));
  s.deliver(msg({ type: "events", events: [{ n: 2 }], replay: false }));
  s.deliver(msg({ type: "events", events: [{ n: 99 }], replay: false }), {
    posted: [],
  });
  s.deliver({ q: "other", v: 1, type: "events", events: [{ n: 98 }] });
  expect(got).toEqual([
    [1, true],
    [2, false],
  ]);
});

test("page errors, rejected promises, handler crashes and an empty page are reported to the parent", () => {
  const s = runShim();
  s.listeners.error({ error: new Error("kaboom") });
  s.listeners.unhandledrejection({ reason: "nope" });
  s.win.scene.onEvent(() => {
    throw new Error("render failed");
  });
  s.deliver(msg({ type: "events", events: [{}], replay: false }));
  s.timers.forEach((t) => {
    t();
  });
  const errors = s.parent.posted
    .map((p) => p[0])
    .filter((m) => m.type === "error");
  expect(errors.map((e) => [e.kind, e.message])).toEqual([
    ["error", "kaboom"],
    ["rejection", "nope"],
    ["render", "render failed"],
    ["render", "The page rendered nothing."],
  ]);
  for (const e of errors) expect(parseFrameMessage(e)).not.toBeNull();
});

test("the page keeps its rendering mode: the policy comes first after the doctype, the shim inside the head, and the tag never appears whole in this module", async () => {
  const shimScript = /<script>[\s\S]*<\/script>/;
  const meta = `<meta http-equiv="Content-Security-Policy" content="${FRAME_CSP}">`;
  const withHead = frameDocument(
    "<!doctype html><html><head><title>x</title></head><body>hi</body></html>",
  );
  expect(
    withHead.startsWith(`<!doctype html>${meta}<html><head><script>`),
  ).toBe(true);
  expect(
    withHead.endsWith("<title>x</title></head><body>hi</body></html>"),
  ).toBe(true);
  expect(shimScript.test(withHead)).toBe(true);
  expect(
    frameDocument("<!DOCTYPE html><body>hi").startsWith(
      `<!DOCTYPE html>${meta}<script>`,
    ),
  ).toBe(true);
  expect(frameDocument("<p>bare</p>").startsWith(`${meta}<script>`)).toBe(true);
  // The bundle is inlined in a <script> element, so the module must not contain a literal closing tag.
  expect(
    await Bun.file(new URL("../scene/fork-frame.js", import.meta.url)).text(),
  ).not.toContain("</script");
  expect(SHIM_SOURCE).not.toContain("</script");
});

test("a page that floods messages is cut off after a burst, once reported, and never slows the parent", () => {
  let t = 0;
  const seen = [];
  const hub = createFrameHub({
    onMessage: (id, m) => seen.push(m.type),
    now: () => t,
  });
  const win = frameWindow();
  hub.register("A", { contentWindow: win }, () => []);
  let accepted = 0;
  for (let i = 0; i < 5000; i++)
    if (
      hub.handle({
        source: win,
        data: msg({ type: "send", name: "n" + i, data: i }),
      })
    )
      accepted++;
  expect(accepted).toBe(FLOOD.burst);
  expect(seen.filter((x) => x === "flood")).toEqual(["flood"]);
  // Dropped messages are not even parsed: junk past the burst costs nothing and changes nothing.
  expect(
    hub.handle({
      source: win,
      data: msg({ type: "send", name: "late", data: 1 }),
    }),
  ).toBe(false);
  // Time passes and the page may speak again.
  t += 2000;
  expect(
    hub.handle({
      source: win,
      data: msg({ type: "send", name: "later", data: 1 }),
    }),
  ).toBe(true);
  // Another test's frame has its own allowance.
  const other = frameWindow();
  hub.register("B", { contentWindow: other }, () => []);
  expect(
    hub.handle({
      source: other,
      data: msg({ type: "send", name: "x", data: 1 }),
    }),
  ).toBe(true);
});

test("a page that announces itself in a loop gets a few replays, not the whole record each time", () => {
  let t = 0;
  const events = Array.from({ length: 50 }, (_, i) => ({ sequence: i + 1 }));
  const hub = createFrameHub({ onMessage() {}, now: () => t });
  const win = frameWindow();
  hub.register("A", { contentWindow: win }, () => events);
  // Stay below the overall message allowance but far above the replay allowance.
  for (let round = 0; round < 6; round++) {
    for (let i = 0; i < 40; i++)
      hub.handle({ source: win, data: msg({ type: "ready" }) });
    t += 1000;
  }
  const replays = win.posted.filter(([m]) => m.replay === true).length;
  expect(replays).toBeLessThanOrEqual(
    FLOOD.readyBurst + 6 * FLOOD.readyPerSecond + 1,
  );
  expect(replays).toBeGreaterThan(0);
  // A real reload a moment later is served.
  t += 5000;
  const before = win.posted.length;
  hub.handle({ source: win, data: msg({ type: "ready" }) });
  expect(win.posted.length).toBe(before + 1);
});

test("a page that chatted a lot before loading still gets its recorded events: ready has its own allowance", () => {
  const t = 0;
  const events = [{ sequence: 1 }];
  const hub = createFrameHub({ onMessage() {}, now: () => t });
  const win = frameWindow();
  hub.register("A", { contentWindow: win }, () => events);
  for (let i = 0; i < 1000; i++)
    hub.handle({
      source: win,
      data: msg({ type: "send", name: "n" + i, data: i }),
    });
  expect(hub.handle({ source: win, data: msg({ type: "ready" }) })).toBe(true);
  expect(win.posted.at(-1)[0]).toMatchObject({
    type: "events",
    replay: true,
    events: [{ sequence: 1 }],
  });
});

test("a huge string sent by the page is clipped before it is serialized", () => {
  const real = JSON.stringify;
  let widest = 0;
  JSON.stringify = (value, ...rest) => {
    if (isString(value)) widest = Math.max(widest, value.length);
    return real(value, ...rest);
  };
  let parsed;
  try {
    parsed = parseFrameMessage(
      msg({ type: "send", name: "big", data: "x".repeat(20_000_000) }),
    );
  } finally {
    JSON.stringify = real;
  }
  expect(parsed.preview.length).toBeLessThanOrEqual(401);
  expect(widest).toBeLessThanOrEqual(1000);
  // A non-string payload is still previewed as JSON.
  expect(
    parseFrameMessage(msg({ type: "send", name: "n", data: { a: 1 } })).preview,
  ).toBe('{"a":1}');
});

test("a gesture message is a valid frame message with no payload", () => {
  expect(parseFrameMessage(msg({ type: "gesture", extra: "ignored" }))).toEqual(
    { type: "gesture" },
  );
});

// Last pass, Dec 4, 2026: the frame inherits Q's page's base URL and policy, and Q's page may read `forks/` (the saved fork copies too). So every
// frame document opens with a policy that allows nothing from Q's scene origin, and a page that reads files is served the fork's own files by Q's page.
test("every frame document opens with a policy that loads nothing from Q's scene origin, before any of the page's own markup", () => {
  for (const directive of FRAME_CSP.split("; "))
    expect(directive).not.toContain("'self'");
  expect(FRAME_CSP).toContain("default-src 'none'");
  expect(FRAME_CSP).toContain("connect-src data: blob:");
  expect(FRAME_CSP).toContain("media-src data: blob:");
  for (const opts of [{}, { live: true }, { live: true, files: true }]) {
    // A script placed before the page's <head> still comes after the policy.
    const doc = frameDocument(
      '<script>fetch("files/forks/x/snapshots/y.axe")</script><head></head><p>x</p>',
      opts,
    );
    expect(doc.indexOf("Content-Security-Policy")).toBeLessThan(
      doc.indexOf('fetch("files/forks'),
    );
    expect(doc.startsWith('<meta http-equiv="Content-Security-Policy"')).toBe(
      true,
    );
  }
});

function runPage(html) {
  const listeners = {},
    parent = frameWindow(),
    fetched = [];
  const shim = /<script>([\s\S]*?)<\/script>/.exec(html)[1];
  const win = {
    addEventListener: (t, f) => (listeners[t] = f),
    fetch: (input) => (fetched.push(input), Promise.resolve("ok")),
  };
  const doc = {
    readyState: "complete",
    baseURI: "https://files.agency/s/token/index.html",
    body: { children: [1], textContent: "x" },
    addEventListener() {},
  };
  new Function("window", "parent", "document", "setTimeout", shim)(
    win,
    parent,
    doc,
    () => {},
  );
  const deliver = (data) =>
    listeners.message({
      source: parent,
      data: { q: FRAME_TAG, v: 1, ...data },
    });
  const asks = () =>
    parent.posted.map((p) => p[0]).filter((m) => m.type === "file");
  return { win, fetched, deliver, asks };
}
const tick = () => new Promise((r) => setTimeout(r, 0));
test("a page that reads files asks Q's page for each one by its own path and loads the blob it gets; other loads pass through", async () => {
  const p = runPage(
    frameDocument("<p>studio</p>", { live: true, files: true }),
  );
  const loads = [
    p.win.fetch("files/samples/index.json"),
    p.win.fetch("./files/samples/kit-0.wav"),
    p.win.fetch(
      new URL("files/samples/a%20b.wav", "https://files.agency/s/token/"),
    ),
    p.win.fetch({ url: "https://files.agency/s/token/files/samples/c.wav" }),
  ];
  p.win.fetch("https://example.com/files/x");
  p.win.fetch("engine.js");
  await tick();
  expect(p.asks().map((m) => m.path)).toEqual([
    "samples/index.json",
    "samples/kit-0.wav",
    "samples/a b.wav",
    "samples/c.wav",
  ]);
  for (const m of p.asks())
    p.deliver({
      type: "fileData",
      id: m.id,
      ok: true,
      blob: new Blob([m.path], { type: "audio/wav" }),
    });
  const responses = await Promise.all(loads);
  expect(await Promise.all(responses.map((r) => r.text()))).toEqual([
    "samples/index.json",
    "samples/kit-0.wav",
    "samples/a b.wav",
    "samples/c.wav",
  ]);
  expect(responses[1].headers.get("content-type")).toBe("audio/wav");
  expect(p.fetched).toEqual(["https://example.com/files/x", "engine.js"]); // nothing under files/ is fetched from the origin, before or after
  // The same file is asked for once; a refused one is asked for again next time; a new copy of a file is asked for again.
  p.win.fetch("files/samples/index.json");
  await tick();
  expect(p.asks()).toHaveLength(4);
  const missing = p.win.fetch("files/nope.wav");
  await tick();
  p.deliver({
    type: "fileData",
    id: p.asks().at(-1).id,
    ok: false,
    error: "The fork's file nope.wav is not there (404).",
  });
  await expect(missing).rejects.toThrow("not there");
  p.win.fetch("files/nope.wav");
  p.deliver({
    type: "files",
    files: [{ path: "samples/index.json", sha256: "a".repeat(64), size: 3 }],
  });
  p.win.fetch("files/samples/index.json");
  await tick();
  expect(
    p
      .asks()
      .slice(5)
      .map((m) => m.path),
  ).toEqual(["nope.wav", "samples/index.json"]);
});
test("onFileAdded hears each copy, late subscribers too; a page that reads no files keeps the plain shim", async () => {
  const p = runPage(
    frameDocument("<p>studio</p>", { live: true, files: true }),
  );
  const early = [];
  p.win.scene.onFileAdded((f) => early.push(f.path));
  p.deliver({
    type: "files",
    files: [{ path: "samples/kit-0.wav", sha256: "a".repeat(64), size: 3 }],
    replay: true,
  });
  const late = [];
  p.win.scene.onFileAdded((f) => late.push(f.path)); // a loader that subscribes later still hears what already arrived
  expect(early).toEqual(["samples/kit-0.wav"]);
  expect(late).toEqual(["samples/kit-0.wav"]);
  const plain = runPage(frameDocument("<p>x</p>", { live: true }));
  expect(plain.win.scene.onFileAdded).toBeUndefined(); // a page that sees no notices fetches as before instead of waiting for them
  await plain.win.fetch("files/a");
  expect(plain.fetched).toEqual(["files/a"]);
  expect(plain.asks()).toEqual([]);
});
test("the hub answers a page's file request with what Q's page reads, a few at a time, and refuses a page that reads no files", async () => {
  const frame = { contentWindow: frameWindow() },
    plainFrame = { contentWindow: frameWindow() };
  const reads = [],
    held = [];
  const hub = createFrameHub({
    onMessage() {
      throw new Error("file requests are not shown");
    },
  });
  hub.register(
    "s1",
    frame,
    () => [],
    () => [],
    (path) => {
      reads.push(path);
      return path === "slow"
        ? new Promise((r) => held.push(r))
        : path === "gone"
          ? Promise.reject(new Error("not there"))
          : Promise.resolve(new Blob(["x"]));
    },
  );
  hub.register("s2", plainFrame, () => []);
  const ask = (f, id, path) =>
    hub.handle({
      source: f.contentWindow,
      data: { q: FRAME_TAG, v: 1, type: "file", id, path },
    });
  const answer = (f, id) =>
    f.contentWindow.posted
      .map((p) => p[0])
      .find((m) => m.type === "fileData" && m.id === id);
  ask(frame, 1, "samples/a.wav");
  ask(frame, 2, "gone");
  ask(plainFrame, 3, "samples/a.wav");
  await tick();
  await tick();
  expect(reads).toEqual(["samples/a.wav", "gone"]);
  expect(answer(frame, 1)).toMatchObject({ ok: true });
  expect(answer(frame, 1).blob).toBeInstanceOf(Blob);
  expect(answer(frame, 2)).toMatchObject({ ok: false, error: "not there" });
  expect(answer(plainFrame, 3)).toMatchObject({
    ok: false,
    error: "This page cannot read files.",
  });
  for (let id = 10; id < 19; id++) ask(frame, id, "slow");
  await tick();
  expect(held).toHaveLength(8);
  expect(answer(frame, 18)).toMatchObject({
    ok: false,
    error: "Too many files are being read at once.",
  });
  expect(
    parseFrameMessage({ q: FRAME_TAG, v: 1, type: "file", id: 0, path: "a" }),
  ).toBeNull();
  expect(
    parseFrameMessage({
      q: FRAME_TAG,
      v: 1,
      type: "file",
      id: 1,
      path: "x".repeat(1025),
    }),
  ).toBeNull();
});

test("the hub replays the file notices to a (re)loaded page and sends new ones as they arrive", () => {
  const frame = { contentWindow: frameWindow() };
  const files = [{ path: "a.wav", sha256: "a".repeat(64), size: 1 }];
  const hub = createFrameHub({ onMessage() {} });
  hub.register(
    "s1",
    frame,
    () => [],
    () => files,
  );
  hub.handle({
    source: frame.contentWindow,
    data: { q: FRAME_TAG, v: 1, type: "ready" },
  });
  const posted = () =>
    frame.contentWindow.posted
      .map((p) => p[0])
      .filter((m) => m.type === "files");
  expect(posted()).toEqual([expect.objectContaining({ files, replay: true })]);
  files.push({ path: "b.wav", sha256: "b".repeat(64), size: 1 });
  hub.sync("s1");
  expect(posted()[1]).toMatchObject({ files: [files[1]], replay: false });
  hub.handle({
    source: frame.contentWindow,
    data: { q: FRAME_TAG, v: 1, type: "ready" },
  });
  expect(posted()[2]).toMatchObject({ files, replay: true });
});
