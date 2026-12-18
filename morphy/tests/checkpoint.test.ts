// The canvas rebuilt from a checkpoint: its saved state counts only for the
// scene it was saved with.

import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { SceneSlot } from "@portal-protocol/core/pi";
import type { AgentEvent, JsonObject } from "@portal-protocol/core/v1";
import { Canvas, type CanvasSource } from "../src/canvas.ts";

const SOURCE: CanvasSource = {
  html: "<main></main>",
  suggestions: [],
  libraries: new Map(),
};

/** A `ui` event that shows a screen titled `title` on `sceneId`. */
function screenEvent(sceneId: string, title: string): AgentEvent {
  return {
    sessionId: "s",
    sequence: 5,
    payload: {
      type: "custom",
      sceneId,
      name: "ui",
      data: {
        ops: [
          {
            op: "screen",
            title,
            html: `<p id="${title}">${title}</p>`,
            pattern: "custom",
            mood: "default",
            layout: "column",
          },
        ],
      },
    },
  };
}

/** Checkpoint state saved while `sceneId` was installed. */
function saved(sceneId: string): JsonObject {
  return {
    sceneId,
    screen: {
      html: '<p id="Saved">Saved</p>',
      title: "Saved",
      pattern: "custom",
      mood: "default",
      layout: "column",
    },
    images: ["images/0123456789abcdef.jpg"],
    libraries: ["three"],
  };
}

function rebuilt(harness: JsonObject, history: AgentEvent[]) {
  const slot = new SceneSlot(history, "scene-b");
  return new Canvas(slot, history, SOURCE, fetch, {
    throughSequence: 4,
    summary: "earlier",
    harness,
    sceneId: "scene-b",
    after: history,
  });
}

describe("a canvas rebuilt from a checkpoint", () => {
  test("uses the saved state of its own scene", () => {
    const canvas = rebuilt(saved("scene-b"), []);
    expect(canvas.outline()).toContain('"Saved"');
    expect(canvas.checkpointState().libraries).toEqual(["three"]);
    expect(canvas.checkpointState().images).toEqual([
      "images/0123456789abcdef.jpg",
    ]);
  });

  test("ignores the saved state of another scene", () => {
    const canvas = rebuilt(saved("scene-a"), [screenEvent("scene-b", "Now")]);
    expect(canvas.outline()).toContain('"Now"');
    expect(canvas.outline()).not.toContain("Saved");
    // Scene a's state is not read, and this log published no images.
    expect(canvas.checkpointState().images).toEqual([]);
    expect(canvas.checkpointState().libraries).toEqual([]);
  });

  test("keeps the canvas version it recorded, and records none it does not know", () => {
    const current = createHash("sha256")
      .update(SOURCE.html)
      .digest("hex")
      .slice(0, 16);
    const known = rebuilt({ ...saved("scene-b"), canvas: current }, []);
    expect(known.checkpointState().canvas).toBe(current);
    // A checkpoint from before versions were recorded: the canvas is
    // replaced at the next change, and until then has no version.
    expect(rebuilt(saved("scene-b"), []).checkpointState().canvas).toBe("");
  });
});
