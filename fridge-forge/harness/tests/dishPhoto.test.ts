// The photo skill against a fake Openverse (and a fake vision model).

import { afterAll, expect, test } from "bun:test";
import { isRecord } from "@5d-tech/agent-core";
import { parseJsonText } from "@portal-protocol/core/v1";
import { DishPhotos, keywords, score, shrink } from "../src/dishPhoto.ts";
import {
  type FakeResult,
  sampleJpeg,
  startFakeOpenverse,
} from "./fakeOpenverse.ts";

const stops: (() => void)[] = [];
afterAll(() => {
  for (const stop of stops) stop();
});

function fake(
  results: FakeResult[] | ((q: string) => FakeResult[]),
  opts?: { status?: number },
) {
  const f = startFakeOpenverse(results, opts);
  stops.push(f.stop);
  return f;
}

test("keywords drop filler and keep the dish last", () => {
  expect(keywords("Big Mama's Quick Spinach & Feta Frittata")).toEqual([
    "spinach",
    "feta",
    "frittata",
  ]);
});

test("scoring wants the dish named, likes matches and curated sources, dislikes menus", () => {
  const words = ["spinach", "feta", "frittata"];
  const c = (text: string, source = "flickr") => ({
    text: ` ${text} `,
    source,
    width: 1024,
    height: 683,
  });
  expect(score(c("chicken curry rice"), words, "frittata")).toBe(0);
  expect(score(c("spinach feta frittata"), words, "frittata")).toBeGreaterThan(
    score(c("frittata"), words, "frittata"),
  );
  expect(score(c("frittata", "rawpixel"), words, "frittata")).toBeGreaterThan(
    score(c("frittata"), words, "frittata"),
  );
  expect(
    score(c("frittata cafe menu sign"), words, "frittata"),
  ).toBeLessThanOrEqual(0);
});

test("finds the best-matching photo, shrinks it to fit, credits it, and never repeats it", async () => {
  const ov = fake([
    { id: "menu", title: "Frittata on the cafe menu sign" },
    { id: "tiny", title: "Spinach feta frittata", width: 400, height: 300 },
    { id: "nd", title: "Spinach feta frittata", source: "some-blog" },
    { id: "good", title: "Spinach and feta frittata", tags: ["food", "eggs"] },
    { id: "ok", title: "Frittata", tags: ["dinner"] },
  ]);
  const photos = new DishPhotos({ baseUrl: ov.url });
  const first = await photos.find(
    "spinach feta frittata",
    "Spinach & Feta Frittata",
  );
  expect(first).not.toBeNull();
  expect(first!.path).toBe("photos/good.jpg");
  // Its title names every word of the dish.
  expect(first!.match).toBe("exact");
  expect(first!.jpeg.byteLength).toBeLessThanOrEqual(30_000);
  expect(first!.credit).toEqual({
    title: "Spinach and feta frittata",
    creator: "A. Cook",
    license: "CC BY 2.0",
    url: "https://example.com/photo/good",
    source: "flickr",
  });
  // A second frittata (a different query) gets a different photo.
  const second = await photos.find("frittata", "Mama's Frittata");
  expect(second?.credit.url).toBe("https://example.com/photo/ok");
  expect(second?.match).toBe("exact");
});

test("broadens the search when the specific one finds nothing", async () => {
  const ov = fake((q) =>
    q === "curry" ? [{ id: "c", title: "Chicken curry with rice" }] : [],
  );
  const photo = await new DishPhotos({ baseUrl: ov.url }).find(
    "coconut chickpea curry",
    "Chickpea Curry",
  );
  expect(ov.searches).toEqual([
    "coconut chickpea curry",
    "chickpea curry",
    "curry",
  ]);
  expect(photo?.credit.url).toBe("https://example.com/photo/c");
  // A chicken curry is a curry, but not this one: the closest.
  expect(photo?.match).toBe("close");
});

test("no photo names the dish: the closest from what goes into it, marked close", async () => {
  const ov = fake((q) =>
    q === "spinach feta"
      ? [
          { id: "pie", title: "Spinach and feta pie", tags: ["food"] },
          { id: "sign", title: "Spinach feta market sign" },
        ]
      : [],
  );
  const photo = await new DishPhotos({ baseUrl: ov.url }).find(
    "spinach feta shakshuka",
    "Green Shakshuka",
  );
  expect(ov.searches).toEqual([
    "spinach feta shakshuka",
    "feta shakshuka",
    "shakshuka",
    "spinach feta",
  ]);
  expect(photo?.credit.url).toBe("https://example.com/photo/pie");
  expect(photo?.match).toBe("close");
});

test("no suitable photo, a rate limit or a slow server: null, quickly", async () => {
  expect(
    await new DishPhotos({
      baseUrl: fake([{ id: "x", title: "Banana bread" }]).url,
    }).find("shakshuka", "Shakshuka"),
  ).toBeNull();
  const limited = fake([], { status: 429 });
  const photos = new DishPhotos({ baseUrl: limited.url });
  expect(await photos.find("shakshuka", "Shakshuka")).toBeNull();
  // Backing off: the next dish doesn't even ask.
  expect(await photos.find("pad thai", "Pad Thai")).toBeNull();
  expect(limited.searches.length).toBe(1);

  const slow = Bun.serve({
    port: 0,
    fetch: () => Bun.sleep(5000).then(() => Response.json({ results: [] })),
  });
  stops.push(() => slow.stop(true));
  const t0 = performance.now();
  expect(
    await new DishPhotos({
      baseUrl: `http://127.0.0.1:${slow.port}/v1`,
      budgetMs: 300,
    }).find("tacos", "Tacos"),
  ).toBeNull();
  expect(performance.now() - t0).toBeLessThan(1500);
});

test("the eyes model picks the dish, or the closest, or rejects them all", async () => {
  const ov = fake([
    { id: "a", title: "Pad thai noodles", tags: ["food"] },
    { id: "b", title: "Pad thai", tags: ["dinner"] },
    { id: "c", title: "Pad thai street stall" },
  ]);
  let answer = "2";
  let sawImages = 0;
  const broker = Bun.serve({
    port: 0,
    async fetch(request) {
      const body = parseJsonText(await request.text());
      const first =
        isRecord(body) && Array.isArray(body.messages)
          ? body.messages[0]
          : undefined;
      const parts =
        isRecord(first) && Array.isArray(first.content) ? first.content : [];
      sawImages = parts.filter(
        (p) => isRecord(p) && p.type === "image_url",
      ).length;
      return Response.json({
        choices: [{ message: { role: "assistant", content: answer } }],
      });
    },
  });
  stops.push(() => broker.stop(true));
  const eyes = {
    completionsUrl: `http://127.0.0.1:${broker.port}/v1/chat/completions`,
    bearer: "t",
    model: "eyes",
    via: "broker" as const,
    aliases: {},
  };
  const picked = await new DishPhotos({ baseUrl: ov.url, eyes }).find(
    "pad thai",
    "Pad Thai",
  );
  expect(sawImages).toBe(3);
  expect(picked?.credit.url).toBe("https://example.com/photo/b");
  expect(picked?.match).toBe("exact");
  // None shows the dish, but one comes close.
  answer = "3 close";
  const close = await new DishPhotos({ baseUrl: ov.url, eyes }).find(
    "pad thai",
    "Pad Thai",
  );
  expect(close?.credit.url).toBe("https://example.com/photo/c");
  expect(close?.match).toBe("close");
  answer = "0";
  expect(
    await new DishPhotos({ baseUrl: ov.url, eyes }).find(
      "pad thai",
      "Pad Thai",
    ),
  ).toBeNull();
});

test("shrink keeps a busy photo under the budget", () => {
  expect(shrink(sampleJpeg()).length).toBeLessThanOrEqual(30_000);
});
