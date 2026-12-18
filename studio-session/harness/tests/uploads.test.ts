// Covers the upload helpers the studio waits on before it opens (samples.ts):
// - publishAll sends the studio's kit files first, then the orchestra's, and
//   skips files the session already has at the same SHA-256.
// - uploaded() reports a finished upload as true, and a failed or too slow
//   one as false, so the studio opens anyway.
// Real: publishSamples over a kit folder laid out as scripts/pack-kit.ts writes
// it (index.json, kit-<n>.flac, orch-<n>.flac), made in a temp folder with
// small stand-in bytes, so the test needs no ffmpeg and no built kit/ (CI
// builds neither). Faked: the turn's publishFile/fileInfo (records each
// published path; no host).
import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ResolvedFile } from "@portal-protocol/core/v1";
import { publishAll, type SamplePublisher, uploaded } from "../src/samples.ts";

/** How many studio and orchestra parts the stand-in kit has. */
const STUDIO_PARTS = 2;
const ORCHESTRA_PARTS = 3;

/** A kit folder with pack-kit's file names; each file's bytes are its name. */
function standInKit(): string {
  const dir = mkdtempSync(join(tmpdir(), "studio-kit-"));
  const names = [
    "index.json",
    ...Array.from({ length: STUDIO_PARTS }, (_, i) => `kit-${i}.flac`),
    ...Array.from({ length: ORCHESTRA_PARTS }, (_, i) => `orch-${i}.flac`),
  ];
  for (const name of names) writeFileSync(join(dir, name), name);
  return dir;
}
const KIT = standInKit();

/** A turn that records what it publishes; `have` lists paths already held. */
function fakeTurn(have: Set<string> = new Set()) {
  const published: string[] = [];
  const ctx: SamplePublisher = {
    publishFile: async (path: string) => {
      published.push(path);
      return {
        sessionId: "upload-test",
        payload: { type: "fileAdded", path, sha256: "", size: 0, mimeType: "" },
      };
    },
    fileInfo: (path: string): ResolvedFile | undefined =>
      have.has(path)
        ? { path, sha256: "", size: 0, mimeType: "", sequence: 0 }
        : undefined,
  };
  return { ctx, published };
}

describe("the whole kit uploads before the studio opens", () => {
  test("the studio's files go first, then every orchestra part", async () => {
    const { ctx, published } = fakeTurn();
    await publishAll(ctx, KIT);
    const firstOrchestra = published.findIndex((p) =>
      p.startsWith("samples/orch-"),
    );
    expect(published[0]).toBe("samples/index.json");
    expect(
      published
        .slice(0, firstOrchestra)
        .every(
          (p) => p.startsWith("samples/kit-") || p === "samples/index.json",
        ),
    ).toBe(true);
    expect(ORCHESTRA_PARTS).toBeGreaterThan(0);
    expect(published.filter((p) => p.startsWith("samples/orch-")).length).toBe(
      ORCHESTRA_PARTS,
    );
    expect(published).toContain(`samples/orch-${ORCHESTRA_PARTS - 1}.flac`);
    expect(
      published.every(
        (p) =>
          p.startsWith("samples/") &&
          (p.endsWith(".flac") || p === "samples/index.json"),
      ),
    ).toBe(true);
  });

  test("files the session already holds are not sent again", async () => {
    const { ctx, published } = fakeTurn(
      new Set(["samples/kit-0.flac", "samples/orch-1.flac"]),
    );
    await publishAll(ctx, KIT);
    expect(published).not.toContain("samples/kit-0.flac");
    expect(published).not.toContain("samples/orch-1.flac");
    expect(published).toContain("samples/kit-1.flac");
  });
});

describe("the wait for uploads", () => {
  test("a finished upload ends the wait as done", async () => {
    expect(await uploaded(Promise.resolve(), 1_000)).toBe(true);
  });

  test("a failed upload ends the wait as not done", async () => {
    expect(await uploaded(Promise.reject(new Error("offline")), 1_000)).toBe(
      false,
    );
  });

  test("an upload slower than the wait ends it as not done", async () => {
    expect(await uploaded(new Promise(() => {}), 20)).toBe(false);
  });
});
