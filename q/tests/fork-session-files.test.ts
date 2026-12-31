// Live test sessions (docs/FORKING.md): pieces stage in private host scratch, then Portal stores complete files in the fork's own FILES_ROOT.
// Real filesystem, Portal and manager with a stand-in fork and fake model broker. Check accepted files, rejected pieces, cancellation and shutdown.
import { expect, setDefaultTimeout, test } from "bun:test";
import { lstat, readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import {
  SESSION_FILE_MAX_BYTES,
  SESSION_FILE_PIECE_CHARS,
  SessionError,
} from "../src/fork-session.ts";
import { createSessionFixture } from "./fork-session-fixture.ts";

setDefaultTimeout(30_000);
const f = await createSessionFixture();

/** The pieces the window sends for `bytes`: 36 KiB each, as base64. */
function pieces(
  bytes: Uint8Array,
  uploadId: string,
  name = "notes.txt",
  mimeType = "text/plain",
) {
  const per = (SESSION_FILE_PIECE_CHARS / 4) * 3;
  const count = Math.max(1, Math.ceil(bytes.length / per));
  return Array.from({ length: count }, (_, index) => ({
    uploadId,
    name,
    mimeType,
    size: bytes.length,
    index,
    count,
    b64: Buffer.from(bytes.subarray(index * per, (index + 1) * per)).toString(
      "base64",
    ),
  }));
}
/** All files under the fixture root; directories alone do not count. */
async function walk(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await walk(p)));
    else out.push(p);
  }
  return out;
}

/** Upload leases under this fixture's host scratch, alongside the fork's session directory. */
async function staged(): Promise<string[]> {
  return (await readdir(f.sessionsRoot))
    .filter((name) => name.startsWith("q-upload-"))
    .map((name) => join(f.sessionsRoot, name));
}

test("a file added in pieces is stored only in the session's own folder, goes with a message as a files: resource, and leaves with the session", async () => {
  const m = f.manager();
  const c = f.collector();
  m.setSink(c.sink);
  const { view } = await m.start(f.params());
  const { dir } = await f.processesOf(c.records);
  const bytes = new Uint8Array(80_000).map((_, i) => i % 251);
  const sent = pieces(bytes, "up-1");
  expect(sent.length).toBe(3);
  const before = new Set(await walk(f.sessionsRoot));
  let last: Awaited<ReturnType<typeof m.addFilePiece>> | undefined;
  last = await m.addFilePiece(view.sessionId, sent[0]!);
  // The fork's writable tree never holds host staging files. Check the real directory and its permissions while a piece is staged.
  const leases = await staged();
  expect(leases).toHaveLength(1);
  expect((await lstat(leases[0]!)).mode & 0o777).toBe(0o700);
  expect(await readFile(join(leases[0]!, "bytes"))).toEqual(
    Buffer.from(bytes.subarray(0, 36_000)),
  );
  expect(await readdir(dir)).not.toContain(".q-window-uploads");
  for (const p of sent.slice(1)) last = await m.addFilePiece(view.sessionId, p);
  expect(await staged()).toEqual([]);
  expect(last!.file).toMatchObject({
    size: 80_000,
    mimeType: "text/plain",
    name: "notes.txt",
  });
  const path = last!.file!.path;
  expect(path).toMatch(/^uploads\//);
  // The only new file anywhere under the sessions root is the stored copy, inside this session's folder; the staged pieces are gone.
  const added = (await walk(f.sessionsRoot)).filter(
    (p) => !before.has(p) && !p.endsWith("env.json"),
  );
  const stored = added.filter(
    (p) => !p.includes("/.portal") && (p.endsWith(path) || p.includes("notes")),
  );
  expect(stored.length).toBeGreaterThan(0);
  for (const p of added) expect(p.startsWith(dir + "/")).toBe(true);
  expect(added.some((p) => p.includes(".q-window-uploads"))).toBe(false);
  expect(
    Buffer.compare(
      await readFile(stored.find((p) => p.endsWith(path)) ?? stored[0]!),
      Buffer.from(bytes),
    ),
  ).toBe(0);
  expect(m.sessionFiles(view.sessionId)).toEqual([
    { path, name: "notes.txt", size: 80_000, mimeType: "text/plain" },
  ]);
  // A message carries it as Agency's composer would: the text, then a files: resource block.
  const answer = await m.send(
    view.sessionId,
    "read this",
    undefined,
    undefined,
    { from: "user", files: [path] },
  );
  expect(answer.answer).toContain("echo: read this files: files:" + path);
  // Only this session's files may be named.
  await expect(
    m.send(view.sessionId, "x", undefined, undefined, {
      files: ["uploads/other.txt"],
    }),
  ).rejects.toBeInstanceOf(SessionError);
  await m.removeFile(view.sessionId, path);
  expect(m.sessionFiles(view.sessionId)).toEqual([]);
  await m.stop(view.sessionId, "user");
  expect(f.exists(dir)).toBe(false);
});

test("pieces out of order, a size over the limit, or a wrong piece count are refused and nothing is kept", async () => {
  const m = f.manager();
  m.setSink(f.collector().sink);
  const { view } = await m.start(f.params());
  const bytes = new Uint8Array(80_000);
  const p = pieces(bytes, "up-2");
  await m.addFilePiece(view.sessionId, p[0]!);
  await expect(m.addFilePiece(view.sessionId, p[2]!)).rejects.toThrow(
    "out of order",
  );
  await expect(m.addFilePiece(view.sessionId, p[1]!)).rejects.toThrow(
    "Unknown upload",
  );
  expect(await staged()).toEqual([]);
  await expect(
    m.addFilePiece(view.sessionId, {
      ...pieces(new Uint8Array(1), "up-3")[0]!,
      size: SESSION_FILE_MAX_BYTES + 1,
    }),
  ).rejects.toThrow("at most 2 MB");
  await expect(
    m.addFilePiece(view.sessionId, { ...p[0]!, uploadId: "up-4", count: 9 }),
  ).rejects.toThrow("piece count");
  expect(m.sessionFiles(view.sessionId)).toEqual([]);
  await m.stop(view.sessionId, "user");
});

test("an upload the user cancels is dropped with its staged bytes and no longer counts toward the session's limit", async () => {
  const m = f.manager();
  const c = f.collector();
  m.setSink(c.sink);
  const { view } = await m.start(f.params());
  const { dir } = await f.processesOf(c.records);
  const bytes = new Uint8Array(80_000);
  for (let i = 0; i < 20; i++)
    await m.addFilePiece(view.sessionId, pieces(bytes, `up-${i}`)[0]!);
  expect(await staged()).toHaveLength(20);
  await expect(
    m.addFilePiece(view.sessionId, pieces(bytes, "up-20")[0]!),
  ).rejects.toThrow("at most 20");
  await m.cancelUpload(view.sessionId, "up-0");
  expect(await staged()).toHaveLength(19);
  await expect(
    m.addFilePiece(view.sessionId, pieces(bytes, "up-0")[1]!),
  ).rejects.toThrow("Unknown upload");
  await m.addFilePiece(view.sessionId, pieces(bytes, "up-20")[0]!);
  await m.stop(view.sessionId, "user");
  expect(f.exists(dir)).toBe(false);
  expect(await staged()).toEqual([]);
});

test("upload ids that differ only in punctuation stage separately", async () => {
  const m = f.manager();
  m.setSink(f.collector().sink);
  const { view } = await m.start(f.params());
  const a = new Uint8Array(80_000).fill(1),
    b = new Uint8Array(80_000).fill(2);
  const pa = pieces(a, "x.y", "a.bin"),
    pb = pieces(b, "x_y", "b.bin");
  let fa: Awaited<ReturnType<typeof m.addFilePiece>> | undefined, fb: typeof fa;
  for (let i = 0; i < pa.length; i++) {
    fa = await m.addFilePiece(view.sessionId, pa[i]!);
    fb = await m.addFilePiece(view.sessionId, pb[i]!);
  }
  const sha = (b: Uint8Array) =>
    new Bun.CryptoHasher("sha256").update(b).digest("hex");
  expect([fa!.file!.sha256, fb!.file!.sha256]).toEqual([sha(a), sha(b)]);
  await m.stop(view.sessionId, "user");
});

// A failed write used to leave the upload registered until the session ended.
test("a staging write failure releases the upload slot", async () => {
  const m = f.manager();
  const { view } = await m.start(f.params());
  try {
    const sent = pieces(new Uint8Array(80_000), "write-failure");
    await m.addFilePiece(view.sessionId, sent[0]!);
    const leases = await staged();
    expect(leases).toHaveLength(1);
    await rm(leases[0]!, { recursive: true });
    await expect(
      m.addFilePiece(view.sessionId, sent[1]!),
    ).rejects.toBeInstanceOf(SessionError);
    await expect(m.addFilePiece(view.sessionId, sent[0]!)).resolves.toEqual({
      received: 36_000,
    });
  } finally {
    await m.stop(view.sessionId, "user");
  }
  expect(await staged()).toEqual([]);
});

test("an interrupted file command releases the upload lease", async () => {
  const m = f.manager();
  const { view } = await m.start(f.params());
  try {
    const sent = pieces(new Uint8Array(80_000), "interrupted");
    await m.addFilePiece(view.sessionId, sent[0]!);
    expect(await staged()).toHaveLength(1);
    const abort = new AbortController();
    const added = m.addFilePiece(
      view.sessionId,
      sent[1]!,
      undefined,
      abort.signal,
    );
    abort.abort();
    await expect(added).rejects.toThrow("That upload was cancelled");
    expect(await staged()).toEqual([]);
  } finally {
    await m.stop(view.sessionId, "user");
  }
});

test("a stop that begins during a pending piece releases its staging lease", async () => {
  const m = f.manager();
  const c = f.collector();
  m.setSink(c.sink);
  const { view } = await m.start(f.params());
  const { dir } = await f.processesOf(c.records);
  await m.addFilePiece(
    view.sessionId,
    pieces(new Uint8Array(80_000), "waiting")[0]!,
  );
  const added = m.addFilePiece(
    view.sessionId,
    pieces(new Uint8Array(80_000), "up-race")[0]!,
  );
  const stopped = m.stop(view.sessionId, "user");
  await expect(added).rejects.toMatchObject({ code: "stopped" });
  await stopped;
  expect(f.exists(dir)).toBe(false);
  expect(await staged()).toEqual([]);
});
