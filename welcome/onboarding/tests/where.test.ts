// What the globe can say about a spot with little written about it
// (parts/3-expanse/where.ts): the floor it works out from the spot, and the
// model's report read into sections.
import { expect, test } from "bun:test";
import type { TurnOutputContext } from "@portal-protocol/core/v1";
import type { Outcome, PartIO } from "../part.ts";
import {
  band,
  daylight,
  sparseFromReply,
  spotFacts,
} from "../parts/3-expanse/where.ts";

test("the floor always has something to say, anywhere on Earth", () => {
  for (const [lat, lon] of [
    [23.4, 13.5], // the middle of the Sahara
    [-82, 60], // central Antarctica
    [62, 105], // the Siberian taiga
    [-14, -140], // the Pacific
    [0, 0],
  ]) {
    const s = spotFacts(lat, lon);
    expect(s.length).toBeGreaterThanOrEqual(3);
    for (const x of s) expect(x.text.length).toBeGreaterThan(40);
  }
});

test("daylight and the bands come out right", () => {
  expect(daylight(0, 23.44)).toBeCloseTo(12, 0);
  expect(daylight(80, 23.44)).toBe(24);
  expect(daylight(80, -23.44)).toBe(0);
  expect(daylight(51.5, 23.44)).toBeGreaterThan(16);
  expect(band(10).name).toBe("tropical");
  expect(band(-30).name).toBe("subtropical");
  expect(band(50).name).toBe("temperate");
  expect(band(-60).name).toBe("subpolar");
  expect(band(80).name).toBe("polar");
  const polar = spotFacts(-82, 60).find((x) => x.title === "Daylight");
  expect(polar?.text).toContain("doesn't set");
  expect(spotFacts(10, 10, "Nigeria")[0]?.text).toContain("in Nigeria");
});

test("the model's report: its sections in order, leaving out what it wasn't sure of", () => {
  const s = sparseFromReply(
    [
      "GEOGRAPHY: A wide, flat plain of gravel and dunes, far from any river.",
      "NATURE: NONE",
      "COUNTRY: Niger is a landlocked country in West Africa, mostly desert.",
      "DESIGNATION: Part of the Aïr and Ténéré Natural Reserves, a World Heritage site.",
      "STRIKING: none",
      "something else",
    ].join("\n"),
  );
  expect(s.map((x) => x.title)).toEqual([
    "The lie of the land",
    "The country",
    "What it is",
  ]);
  expect(sparseFromReply(undefined)).toEqual([]);
});

test("a spot where nothing is found still gets a full panel, and the globe doesn't claim a find", async () => {
  const { visitSpot } = await import("../parts/3-expanse/spot.ts");
  const sent: Outcome = [];
  const unused = (): never => {
    throw new Error("not used for a spot with nothing found");
  };
  const io: PartIO = {
    get ctx(): TurnOutputContext {
      return unused();
    },
    sceneId: "scene",
    installScene: unused,
    letSceneIn: () => {},
    showScene: () => {},
    send: (o: Outcome) => {
      sent.push(...o);
    },
    sleep: async () => {},
    // the model says nothing, and there's no Wikipedia
    line: async () => undefined,
    ask: async () => undefined,
  };
  await visitSpot(io, 26, 14, { WELCOME_WIKIPEDIA: "off" });
  const panel = sent
    .flatMap((s) => ("ops" in s ? s.ops : []))
    .find((o) => o.op === "panel");
  // the country, which needs nobody: never "somewhere wild"
  expect(panel).toMatchObject({
    name: "Libya",
    description: "Western Libya",
  });
  expect(JSON.stringify(panel)).not.toMatch(/somewhere/i);
  const sections = panel?.sections;
  expect(Array.isArray(sections) && sections.length).toBeGreaterThanOrEqual(3);
  const said = sent.flatMap((s) => ("say" in s ? [s.say] : []));
  // its line while it looks, and its line as the panel comes: nothing from
  // the web, but a panel full of writing is a find
  expect(said).toEqual(["Give me a sec...", "Here is what I found!"]);
});

test("the line as the panel comes: a find, or something still coming, is a find", async () => {
  const { foundLine, FOUND_LINE, FOUND_LITTLE } = await import(
    "../parts/3-expanse/visit.ts"
  );
  const { LATE } = await import("../parts/3-expanse/extras.ts");
  expect(foundLine([], undefined, false)).toBe(FOUND_LITTLE);
  expect(foundLine([{}], undefined, false)).toBe(FOUND_LINE);
  expect(foundLine(LATE, undefined, false)).toBe(FOUND_LINE);
  expect(foundLine([], LATE, false)).toBe(FOUND_LINE);
  expect(foundLine([], { events: [], news: [], recent: [] }, false)).toBe(
    FOUND_LINE,
  );
  // A full panel from Wikipedia, with nothing from the web: still found.
  expect(foundLine([], undefined, true)).toBe(FOUND_LINE);
});
