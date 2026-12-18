// The saved-screen store: file names from titles, the newest first, and
// files it cannot read are left out.

import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ScreenStore, slugOf } from "../src/saved.ts";
import type { ScreenFrame } from "../src/ui-ops.ts";

function frame(title: string): ScreenFrame {
  return { title, pattern: "matrix", mood: "paper", layout: "wide" };
}

describe("saved screens", () => {
  test("a title becomes a file name", () => {
    expect(slugOf("Lisbon in 3 Days!")).toBe("lisbon-in-3-days");
    expect(slugOf("Crème brûlée")).toBe("creme-brulee");
    expect(slugOf("  ???  ")).toBe("untitled");
    expect(slugOf("x".repeat(80))).toHaveLength(60);
  });

  test("saves, replaces by title, and lists the newest first", async () => {
    const root = mkdtempSync(join(tmpdir(), "morphy-state-"));
    const store = new ScreenStore(root);
    await store.save(frame("Trip plan"), "<p>one</p>");
    await Bun.sleep(5);
    await store.save(frame("Note apps"), "<p>two</p>");
    await Bun.sleep(5);
    await store.save(frame("Trip Plan"), "<p>three</p>");
    // A broken file is left out.
    writeFileSync(join(root, "morphy", "screens", "broken.json"), "{");

    const listed = await store.list();
    expect(listed.map((screen) => [screen.title, screen.html])).toEqual([
      ["Trip Plan", "<p>three</p>"],
      ["Note apps", "<p>two</p>"],
    ]);
    expect(await store.load("trip plan")).toMatchObject({
      pattern: "matrix",
      mood: "paper",
      layout: "wide",
    });
    expect(await store.load("Nothing")).toBeUndefined();
  });

  test("runs onSaved after each save, once the file is written", async () => {
    const root = mkdtempSync(join(tmpdir(), "morphy-state-"));
    const seen: number[] = [];
    // Counted at the call: a listing that finished later could see the
    // next save too.
    const store = new ScreenStore(root, () => {
      seen.push(readdirSync(join(root, "morphy", "screens")).length);
    });
    await store.save(frame("One"), "<p>1</p>");
    await store.save(frame("Two"), "<p>2</p>");
    expect(seen).toEqual([1, 2]);
  });

  test("titles that slug alike keep their own files", async () => {
    const store = new ScreenStore(mkdtempSync(join(tmpdir(), "morphy-state-")));
    for (const title of ["東京旅行", "Плани", "Q1 Plan", "Q1-plan"])
      await store.save(frame(title), `<p>${title}</p>`);
    expect((await store.list()).map((screen) => screen.title).sort()).toEqual(
      ["Q1 Plan", "Q1-plan", "Плани", "東京旅行"].sort(),
    );
    expect((await store.load("東京旅行"))?.html).toBe("<p>東京旅行</p>");
    expect((await store.load("q1  plan"))?.html).toBe("<p>Q1 Plan</p>");
  });

  test("recent reads only the newest files", async () => {
    const store = new ScreenStore(mkdtempSync(join(tmpdir(), "morphy-state-")));
    for (const title of ["One", "Two", "Three"]) {
      await store.save(frame(title), "<p></p>");
      await Bun.sleep(5);
    }
    expect((await store.recent(2)).map((screen) => screen.title)).toEqual([
      "Three",
      "Two",
    ]);
  });

  test("a screen saved under the older file name loads, and its next save replaces it", async () => {
    const root = mkdtempSync(join(tmpdir(), "morphy-state-"));
    const folder = join(root, "morphy", "screens");
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      join(folder, "water-tracker.json"),
      JSON.stringify({
        ...frame("Water tracker"),
        html: "<p>old</p>",
        savedAt: "2026-10-08T00:00:00Z",
      }),
    );
    const store = new ScreenStore(root);
    expect((await store.load("Water tracker"))?.html).toBe("<p>old</p>");
    await store.save(frame("Water tracker"), "<p>new</p>");
    expect((await store.list()).map((screen) => screen.html)).toEqual([
      "<p>new</p>",
    ]);
  });

  test("an empty state folder has no screens", async () => {
    const store = new ScreenStore(mkdtempSync(join(tmpdir(), "morphy-state-")));
    expect(await store.list()).toEqual([]);
  });
});
