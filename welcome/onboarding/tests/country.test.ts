// Where a spot on the globe is (onboarding/place/country.ts): every dot that
// can be picked has a country, and something to show for it, with nothing
// asked; and what a spot's card does when the model or Wikipedia fails.

import { expect, test } from "bun:test";
import type { TurnOutputContext } from "@portal-protocol/core/v1";
import type { Op, Outcome, PartIO } from "../part.ts";
import {
  describe as described,
  isWater,
  regionFromReply,
  visitSpot,
  writingFromReply,
} from "../parts/3-expanse/spot.ts";
import data from "../place/countries.json" with { type: "json" };
import { knownOf, whereIs } from "../place/country.ts";

test("every place on the globe has words and a picture ready", () => {
  expect(data.names.length).toBeGreaterThan(160);
  for (const name of data.names.slice(1)) {
    const { about, views } = knownOf(name);
    expect(about.length, name).toBeGreaterThan(120);
    expect(views.length, name).toBeGreaterThan(0);
    for (const v of views) expect(v.image, v.title).toStartWith("https://");
  }
});

test("every dot drawn as land is in a place, and the sea's in none", async () => {
  const js = await Bun.file(
    new URL("../stage/expanse/globe-land.js", import.meta.url),
  ).text();
  const bits = Buffer.from(js.match(/land:\s*"([^"]+)"/)?.[1] ?? "", "base64");
  const places = Buffer.from(data.places, "base64");
  expect(places.length).toBe(data.dots);
  let off = 0;
  for (let i = 0; i < data.dots; i++)
    if (!!((bits[i >> 3] ?? 0) & (1 << (i & 7))) !== !!places[i]) off++;
  expect(off).toBe(0);
});

test("a spot's country, its part, and places that go by their own name", () => {
  for (const [lat, lon, name, country] of [
    [26, 14, "Libya", "Libya"],
    [
      3.2,
      27.5,
      "Democratic Republic of the Congo",
      "Democratic Republic of the Congo",
    ],
    [64.5, -18.5, "Iceland", "Iceland"],
    [67, 177, "Russia", "Russia"],
    [-80, 40, "Antarctica", "Antarctica"],
    [65, -150, "Alaska", "United States"],
    [4, -53, "French Guiana", "France"],
    [45.2, 34.3, "Crimea", undefined],
    [24.5, -13.5, "Western Sahara", undefined],
  ] as const)
    expect(whereIs(lat, lon)).toMatchObject({ name, country });
  expect(whereIs(21, 18.5).full).toBe("northern Chad");
  expect(whereIs(40, -121).full).toBe("western United States");
  // across the date line, the far east is still the east
  expect(whereIs(67, -175).part).toBe("north-eastern");
});

test("the model's region: land only, however it's laid out", () => {
  expect(
    regionFromReply(
      "**REGION:** Gobi Desert | Mongolia\nNEAR: Dalanzadgad ;; Khongoryn Els",
    ),
  ).toEqual({ region: "Gobi Desert", near: ["Dalanzadgad", "Khongoryn Els"] });
  expect(regionFromReply("REGION: Caspian Sea").region).toBe("");
  expect(regionFromReply("REGION: none").region).toBe("");
  expect(regionFromReply("REGION: Lake District").region).toBe("Lake District");
  expect(isWater("Guadalquivir", "River in Spain")).toBe(true);
  expect(isWater("Caspian Sea", "Lake in Eurasia")).toBe(true);
  expect(isWater("Congo Basin", "Sedimentary basin of the Congo River")).toBe(
    false,
  );
  expect(isWater("Lake District", "Mountainous region in England")).toBe(false);
});

test("the line under the name always says the country", () => {
  const here = whereIs(21, 18.5);
  expect(described("Tibesti", "Mountain range in the Sahara", here)).toBe(
    "Mountain range in the Sahara · Chad",
  );
  // ("Mongolian" isn't the country)
  expect(
    described(
      "Mongolian–Manchurian grassland",
      "Ecoregion in East Asia",
      whereIs(49.1, 103.5),
    ),
  ).toBe("Ecoregion in East Asia · Mongolia");
  expect(described("Ennedi", "Plateau in Chad", here)).toBe("Plateau in Chad");
  expect(described("Sahara", undefined, here)).toBe("In northern Chad");
  expect(described("Chad", undefined, here)).toBe("Northern Chad");
});

test("the writing is read however it's laid out, and cut at a sentence", () => {
  const para = "A wide plain of gravel and grass under a big sky. ";
  const w = writingFromReply(
    `**LAND:** ${para.repeat(30)}\n\n## HISTORY\n${para}\n${para}`,
  );
  expect(w.land).toEndWith("sky.");
  expect(w.land?.length).toBeLessThanOrEqual(900);
  expect(writingFromReply(`LAND: ${para}HISTORY: ${para}`)).toEqual({
    land: para.trim(),
    history: para.trim(),
  });
  expect(w.history).toBe(`${para}${para}`.trim());
});

/** Picks a spot with a stand-in for Wikipedia and the model. */
async function pick(
  lat: number,
  lon: number,
  wiki: (url: URL) => Response,
  ask: (task: string) => string | undefined,
) {
  const png = new Uint8Array(5000);
  const asked: string[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = Object.assign(
    async (input: string | URL | Request) => {
      const url = new URL(input instanceof Request ? input.url : input);
      if (url.hostname.endsWith("wikimedia.org"))
        return new Response(png, { headers: { "content-type": "image/jpeg" } });
      asked.push(url.pathname + url.search);
      return wiki(url);
    },
    { preconnect: real.preconnect },
  );
  const sent: Outcome = [];
  const unused = (): never => {
    throw new Error("not used");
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
    line: async () => undefined,
    ask: async (task) => ask(task),
  };
  try {
    const { place } = await visitSpot(io, lat, lon, {});
    const panel = sent
      .flatMap((s) => ("ops" in s ? s.ops : []))
      .find((o: Op) => o.op === "panel");
    return { place, panel, asked };
  } finally {
    globalThis.fetch = real;
  }
}

test("with the model silent and Wikipedia turning it away, a spot still gets its country's card", async () => {
  const { place, panel, asked } = await pick(
    21,
    18.5,
    () => new Response("", { status: 429 }),
    () => undefined,
  );
  expect(place).toBe("Chad");
  expect(panel).toMatchObject({ name: "Chad", description: "Northern Chad" });
  const images = panel?.images;
  if (!Array.isArray(images)) throw new Error("no images");
  expect(images.length).toBeGreaterThanOrEqual(3);
  // each says where it is
  for (const i of images) expect(i).toHaveProperty("caption");
  expect(JSON.stringify(panel?.sections)).toContain("N'Djamena");
  expect(asked.length).toBeLessThanOrEqual(4);
});

test("with the model's region: its page leads, places nearby are checked, in few requests", async () => {
  const { panel, asked } = await pick(
    21,
    18.5,
    (url) => {
      const q = url.searchParams;
      if (q.get("generator") === "geosearch") return Response.json({});
      if (q.get("prop")?.includes("pageimages"))
        return Response.json({
          query: {
            redirects: [{ from: "Tibesti", to: "Tibesti Mountains" }],
            pages: {
              "1": {
                title: "Tibesti Mountains",
                description: "Mountain range in the central Sahara",
                coordinates: [{ lat: 20.8, lon: 18 }],
                thumbnail: {
                  source: "https://thumb.wikimedia.org/a/960px-Tibesti.jpg",
                },
              },
              "2": {
                title: "Bardaï, Chad",
                description: "Town in Chad",
                coordinates: [{ lat: 21.35, lon: 17 }],
              },
              "3": {
                title: "Air Rhodesia Flight 827",
                description: "1979 airliner shootdown",
                coordinates: [{ lat: 21.1, lon: 18.4 }],
              },
              "-1": { title: "Nowhere at All", missing: "" },
            },
          },
        });
      if (q.get("prop") === "extracts")
        return Response.json({
          query: {
            pages: {
              "1": { extract: "The Tibesti are mountains. ".repeat(6) },
            },
          },
        });
      return Response.json({ items: [] });
    },
    (task) =>
      task.includes("REGION:")
        ? "REGION: Tibesti\nNEAR: Bardaï, Chad ;; Nowhere at All ;; Air Rhodesia Flight 827"
        : task.includes("LAND:")
          ? `LAND: ${"High volcanic peaks over the desert. ".repeat(3)}\nHISTORY: ${"The Toubou have long lived here. ".repeat(3)}`
          : undefined,
  );
  expect(panel).toMatchObject({
    name: "Tibesti Mountains",
    description: "Mountain range in the central Sahara · Chad",
    sections: [{ title: "The land" }, { title: "History" }],
    nearby: [{ name: "Bardaï, Chad" }],
  });
  const images = panel?.images;
  if (!Array.isArray(images)) throw new Error("no images");
  expect(images).toHaveLength(4);
  // its own has no caption; the country's say where they are
  expect(images[0]).not.toHaveProperty("caption");
  expect(images[1]).toHaveProperty("caption");
  expect(asked.length).toBeLessThanOrEqual(4);
});
