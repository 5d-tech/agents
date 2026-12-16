// Covers the release shape of live sound download (sounds.ts LIVE_SOUNDS):
// the three places that must agree, so a publish never ships half of it.
// Real: beatTools, skillList, agent.json and SYSTEM.md as they are in the
// bundle. Faked: nothing the tool list needs runs (no turn, no model).
// Accepts: with the flag off, no find_sounds / save_sound tool, no find-sound
// skill listed, no `fetch` in agent.json, no mention in SYSTEM.md; with it
// on, all four present. Rejects: any mix.
import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { SceneSlot } from "@portal-protocol/core/pi";
import { parseJsonText } from "@portal-protocol/core/v1";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { Design } from "../src/design.ts";
import { skillList } from "../src/knowledge.ts";
import { Models } from "../src/models.ts";
import { Research } from "../src/research.ts";
import { Song } from "../src/song.ts";
import { LIVE_SOUNDS, Sounds } from "../src/sounds.ts";
import { beatTools } from "../src/tools.ts";

const root = join(import.meta.dir, "..", "..");

/** The part of agent.json this test reads: the web tools the agent asks for. */
const Manifest = Type.Object({
  runtime: Type.Object({ web: Type.Array(Type.String()) }),
});

/** The beat tools' names, built with nothing behind them. */
function toolNames(): string[] {
  const models = new Models({}, {});
  const helpers = {
    sessionId: "release",
    research: new Research(models, undefined, "/nonexistent", async () => ""),
    design: new Design(models),
    sounds: new Sounds(undefined),
  };
  return beatTools(
    new SceneSlot([]),
    new Song(),
    async () => ({}),
    async () => false,
    helpers,
  ).map((t) => t.name);
}

describe("live sound download", () => {
  test(`is ${LIVE_SOUNDS ? "on" : "off"} in every place at once`, async () => {
    const manifest = parseJsonText(
      await readFile(join(root, "agent.json"), "utf8"),
    );
    if (!Value.Check(Manifest, manifest))
      throw new Error("agent.json has no runtime.web list");
    const system = await readFile(join(root, "SYSTEM.md"), "utf8");
    const names = toolNames();
    expect({
      tools: names.includes("find_sounds") && names.includes("save_sound"),
      skill: (await skillList(root)).includes("**find-sound**"),
      fetch: manifest.runtime.web.includes("fetch"),
      prompt: system.includes("find_sounds"),
    }).toEqual({
      tools: LIVE_SOUNDS,
      skill: LIVE_SOUNDS,
      fetch: LIVE_SOUNDS,
      prompt: LIVE_SOUNDS,
    });
  });

  test("leaves the other tools in place", () => {
    expect(toolNames()).toEqual(
      expect.arrayContaining([
        "add_track",
        "list_versions",
        "restore_version",
        "ask_choice",
      ]),
    );
  });
});
