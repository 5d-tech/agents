// Phase 2 of the test window (Dec 4, 2026): what a fork creates while tested is copied into its folder in Q's chat (`forks/<id>/files/`), in order,
// and announced to the window (`q.forkFile`) only once the copy is stored; a page sent as files reaches the window with the folders it reads.
// Real stand-in fork, real manager; Q's chat files are a fake of the Portal server's `publishFile`.
import { expect, setDefaultTimeout, test } from "bun:test";
import { HOST_AGRT } from "../src/fork-test.ts";
import { createSessionFixture } from "./fork-session-fixture.ts";

setDefaultTimeout(30_000);
const f = await createSessionFixture();
const folder = `forks/${crypto.randomUUID()}/files/`;
const text = (b: Uint8Array) => new TextDecoder().decode(b);

test("each file the fork makes is copied into its folder in Q's chat, then announced in order once stored", async () => {
  const order: string[] = [];
  const stored: {
    chat: string;
    path: string;
    bytes: string;
    mimeType?: string;
  }[] = [];
  // The first copy is the slow one: copies run one at a time, so the second still waits for it (memory stays bounded, notices keep the fork's order).
  const m = f.manager({
    files: {
      publish: async (chat, path, bytes, mimeType) => {
        order.push(`publish ${path}`);
        if (path.endsWith("kit-0.wav")) await Bun.sleep(300);
        stored.push({ chat, path, bytes: text(bytes), mimeType });
      },
    },
  });
  const c = f.collector();
  m.setSink(
    {
      ...c.sink,
      custom: (name, data) => {
        if (name === "q.forkFile") order.push(`notice ${data.path}`);
        c.sink.custom(name, data);
      },
    },
    "chat-1",
  );
  const { view } = await m.start({
    ...f.params(),
    chatId: "chat-1",
    filesFolder: folder,
  });
  expect(view.filesFolder).toBe(folder);
  await f.within(
    "the fork's answer",
    m.send(view.sessionId, "make files", undefined, "chat-1"),
  );
  await f.waitFor(
    "both copies announced",
    () => c.customs.filter((x) => x.name === "q.forkFile").length === 2,
  );
  expect(stored).toEqual([
    {
      chat: "chat-1",
      path: `${folder}samples/kit-0.wav`,
      bytes: "RIFF kit zero",
      mimeType: "audio/wav",
    },
    {
      chat: "chat-1",
      path: `${folder}samples/kit-1.wav`,
      bytes: "RIFF kit one",
      mimeType: "audio/wav",
    },
  ]);
  // Announced under the fork's own path, each only after its copy is stored, in the order the fork made them.
  expect(order).toEqual([
    `publish ${folder}samples/kit-0.wav`,
    `notice samples/kit-0.wav`,
    `publish ${folder}samples/kit-1.wav`,
    `notice samples/kit-1.wav`,
  ]);
  expect(c.customs.find((x) => x.name === "q.forkFile")!.data).toMatchObject({
    sessionId: view.sessionId,
    path: "samples/kit-0.wav",
    size: 13,
  });
  await m.stop(view.sessionId, "user", "chat-1");
});

// The copy announces only verified bytes. The oversized stream stays open, so the next copy can complete only if reading stops at the byte bound.
test.each([
  [
    "exceeds its declared size before EOF",
    `new Response(new ReadableStream({
      start(out) {
        out.enqueue(new TextEncoder().encode("RIFF kit zero"));
        out.enqueue(new Uint8Array([0]));
      },
    }))`,
    "download exceeded its declared 13 bytes",
  ],
  [
    "ends before its declared size",
    `new Response("RIFF")`,
    "download was 4 bytes, expected 13",
  ],
  [
    "disagrees with its SHA-256",
    `new Response("RIFF kit copy")`,
    "download did not match its SHA-256",
  ],
])("a download that %s is refused while the next valid copy succeeds", async (name, response, error) => {
  const chat = `copy-validation-${name}`;
  const builtDir = await f.forkWithFileResponse(chat, response);
  const stored: string[] = [];
  const m = f.manager({
    maxCopiedFileBytes: 13,
    maxCopiedTotalBytes: 25,
    files: { publish: async (_chat, path) => void stored.push(path) },
  });
  const c = f.collector();
  m.setSink(c.sink, chat);
  const { view } = await m.start({
    ...f.params(0.2, { builtDir }),
    chatId: chat,
    filesFolder: folder,
  });
  try {
    await m.send(view.sessionId, "make files", undefined, chat);
    await f.waitFor("the next verified file announced", () =>
      c.customs.some((x) => x.name === "q.forkFile"),
    );
    expect(stored).toEqual([`${folder}samples/kit-1.wav`]);
    expect(
      c.customs.filter((x) => x.name === "q.forkFile").map((x) => x.data.path),
    ).toEqual(["samples/kit-1.wav"]);
    expect(m.logText(view.sessionId, chat)).toContain(
      `samples/kit-0.wav was not copied for the window: the ${error}`,
    );
  } finally {
    await m.stop(view.sessionId, "user", chat);
  }
});

test("without Q's chat files, or without a folder, nothing is copied and the window is told no folder", async () => {
  const m = f.manager();
  const c = f.collector();
  m.setSink(c.sink, "chat-2");
  const { view } = await m.start({
    ...f.params(),
    chatId: "chat-2",
    filesFolder: folder,
  });
  expect(view.filesFolder).toBeUndefined();
  await f.within(
    "the fork's answer",
    m.send(view.sessionId, "make files", undefined, "chat-2"),
  );
  await Bun.sleep(200);
  expect(c.customs.filter((x) => x.name === "q.forkFile")).toEqual([]);
  await m.stop(view.sessionId, "user", "chat-2");
});

test("a copy that fails is never announced; the session log says which file and why, and later files still go", async () => {
  let n = 0;
  const m = f.manager({
    files: {
      publish: async () => {
        if (n++ === 0) throw new Error("quota exceeded");
      },
    },
  });
  const c = f.collector();
  m.setSink(c.sink, "chat-3");
  const { view } = await m.start({
    ...f.params(),
    chatId: "chat-3",
    filesFolder: folder,
  });
  await f.within(
    "the fork's answer",
    m.send(view.sessionId, "make files", undefined, "chat-3"),
  );
  await f.waitFor("the second copy announced", () =>
    c.customs.some((x) => x.name === "q.forkFile"),
  );
  expect(
    c.customs.filter((x) => x.name === "q.forkFile").map((x) => x.data.path),
  ).toEqual(["samples/kit-1.wav"]);
  expect(m.logText(view.sessionId, "chat-3") ?? "").toContain(
    "samples/kit-0.wav was not copied for the window: quota exceeded",
  );
  await m.stop(view.sessionId, "user", "chat-3");
});

test("a page sent as files reaches the window as one page, with the folders it reads", async () => {
  const m = f.manager();
  const c = f.collector();
  m.setSink(c.sink, "chat-4");
  const { view } = await m.start({
    ...f.params(0.2, { builtDir: f.filesPageDir }),
    chatId: "chat-4",
  });
  const chunks = c.customs.filter((x) => x.name === "q.forkScene");
  expect(chunks.map((x) => x.data.text).join("")).toBe("<p>studio page</p>");
  expect(chunks[0].data.fileAccess).toEqual(["samples/"]);
  expect(view.pageNotShown).toBeUndefined();
  await m.stop(view.sessionId, "user", "chat-4");
});

test("files the user attached are not copied again, and a file over the copy limit is skipped and logged", async () => {
  const stored: string[] = [];
  const m = f.manager({
    files: { publish: async (_chat, path) => void stored.push(path) },
    maxCopiedFileBytes: 12,
  });
  const c = f.collector();
  m.setSink(c.sink, "chat-5");
  const { view } = await m.start({
    ...f.params(),
    chatId: "chat-5",
    filesFolder: folder,
  });
  // An attachment from the window is stored in the fork as uploads/…: it is already the user's own file, so it is not copied into the fork's folder.
  const bytes = new TextEncoder().encode("my notes");
  const added = await m.addFilePiece(
    view.sessionId,
    {
      uploadId: "u1",
      name: "notes.txt",
      mimeType: "text/plain",
      size: bytes.length,
      index: 0,
      count: 1,
      b64: Buffer.from(bytes).toString("base64"),
    },
    "chat-5",
  );
  expect(added.file?.path.startsWith("uploads/")).toBe(true);
  await f.within(
    "the fork's answer",
    m.send(view.sessionId, "make files", undefined, "chat-5"),
  );
  await f.waitFor("the small copy announced", () =>
    c.customs.some((x) => x.name === "q.forkFile"),
  );
  expect(stored).toEqual([`${folder}samples/kit-1.wav`]); // kit-0 is 13 bytes, over the 12-byte limit; kit-1 is 12
  expect(m.logText(view.sessionId, "chat-5") ?? "").toContain(
    "samples/kit-0.wav was not copied for the window: it is 13 bytes, over the 12-byte limit",
  );
  await m.stop(view.sessionId, "user", "chat-5");
});

// Dec 27, 2026: a page sent as a bundle of files (Croaker's index.html plus three.js) is folded into one page and shown, instead of falling back to the chat.
test("a page sent as a bundle of files is folded into one page and shown in the window", async () => {
  const m = f.manager();
  const c = f.collector();
  m.setSink(c.sink, "chat-6");
  const { view } = await m.start({
    ...f.params(0.2, { builtDir: f.multiPageDir }),
    chatId: "chat-6",
  });
  expect(view.pageNotShown).toBeUndefined();
  const chunks = c.customs.filter((x) => x.name === "q.forkScene");
  expect(chunks.length).toBeGreaterThan(0);
  expect(chunks.map((x) => x.data.text).join("")).toBe("<script>1</script>");
  await m.stop(view.sessionId, "user", "chat-6");
});

// Last pass, Dec 4, 2026: a copy still being saved when the session stopped landed after the stop, so a discard right after it missed the file.
test("a stop waits for the copy being saved and starts no other", async () => {
  const stored: string[] = [];
  let saving: (() => void) | undefined;
  const m = f.manager({
    files: {
      publish: async (_chat, path) => {
        if (path.endsWith("kit-0.wav"))
          await new Promise<void>((r) => {
            saving = r;
            setTimeout(r, 400);
          });
        stored.push(path);
      },
    },
  });
  const c = f.collector();
  m.setSink(c.sink, "chat-7");
  const { view } = await m.start({
    ...f.params(),
    chatId: "chat-7",
    filesFolder: folder,
  });
  await f.within(
    "the fork's answer",
    m.send(view.sessionId, "make files", undefined, "chat-7"),
  );
  await f.waitFor("the first copy being saved", () => saving !== undefined);
  await m.stop(view.sessionId, "user", "chat-7");
  expect(stored).toEqual([`${folder}samples/kit-0.wav`]); // landed before the stop ended
  await Bun.sleep(200);
  expect(stored).toEqual([`${folder}samples/kit-0.wav`]); // and kit-1 was never started
  expect(m.logText(view.sessionId, "chat-7") ?? "").not.toContain(
    "was not copied",
  );
});

// Dec 4, 2026 (last pass, the user's pick): a fork that keeps making files cannot fill Q's chat; each session copies at most 200 files or 500 MB.
test("past the session's copy limit no file is copied, and the log says so once", async () => {
  for (const [chat, limits, expected] of [
    ["chat-8", { maxCopiedFiles: 0 }, []],
    ["chat-9", { maxCopiedTotalBytes: 20 }, ["samples/kit-0.wav"]], // 13 bytes fit; 13 + 12 do not
    ["chat-10", { maxCopiedFiles: 1 }, ["samples/kit-0.wav"]],
  ] as const) {
    const stored: string[] = [];
    const m = f.manager({
      files: { publish: async (_chat, path) => void stored.push(path) },
      ...limits,
    });
    const c = f.collector();
    m.setSink(c.sink, chat);
    const { view } = await m.start({
      ...f.params(),
      chatId: chat,
      filesFolder: folder,
    });
    await f.within(
      "the fork's answer",
      m.send(view.sessionId, "make files", undefined, chat),
    );
    await f.waitFor(
      "both files handled",
      () =>
        (m.logText(view.sessionId, chat) ?? "").includes("limit for copies") ||
        stored.length === 2,
    );
    await Bun.sleep(100);
    expect(stored).toEqual(expected.map((p) => folder + p));
    const log = m.logText(view.sessionId, chat) ?? "";
    expect(log.split("reached its limit for copies").length - 1).toBe(1);
    await m.stop(view.sessionId, "user", chat);
  }
});

// A hosted chat (Dec 4, 2026): Studio Session saves each file with Agency's `agrt files publish`, which a test session lacked, so its sound kit never saved.
test("a fork whose file store runs agrt files publish saves its files in a test session, and they are copied and announced", async () => {
  const stored: string[] = [];
  const m = f.manager({
    files: { publish: async (_chat, path) => void stored.push(path) },
  });
  const c = f.collector();
  m.setSink(c.sink, "chat-7");
  const { view } = await m.start({
    ...f.params(0.2, { builtDir: f.agrtDir }),
    chatId: "chat-7",
    filesFolder: folder,
  });
  await f.within(
    "the fork's answer",
    m.send(view.sessionId, "make files", undefined, "chat-7"),
  );
  await f.waitFor(
    "both copies announced",
    () => c.customs.filter((x) => x.name === "q.forkFile").length === 2,
  );
  expect(stored).toEqual([
    `${folder}samples/kit-0.wav`,
    `${folder}samples/kit-1.wav`,
  ]);
  await m.stop(view.sessionId, "user", "chat-7");
});

test("the stand-in agrt says yes only to files publish with a session path", () => {
  const run = (...args: string[]) =>
    Bun.spawnSync(["sh", "-c", HOST_AGRT, "agrt", ...args]).exitCode;
  expect(run("files", "publish", "samples/kit-0.wav")).toBe(0);
  for (const bad of ["/etc/passwd", "../x", "a/../../x", ""])
    expect(run("files", "publish", bad)).toBe(1);
  expect(run("files", "fetch", "x")).toBe(2);
  expect(run("files", "publish", "a", "b")).toBe(2);
});
