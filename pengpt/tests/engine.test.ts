// PenGPT itself, from the real weights. Skipped until `bun run weights`
// has fetched them.

import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { inkOf, svgOf } from "../src/page.ts";
import { PenEngine, plainText } from "../src/pen/engine.ts";

const weights = new URL("../weights/pengpt.npz", import.meta.url).pathname;

test("text is reduced to what the handwriting model was trained on", () => {
  expect(plainText("  It\u{2019}s  caf\u{e9} \u{2014} ok\u{2026} ")).toBe(
    "It's cafe - ok...",
  );
});

test("an ink is a colour, and the same for the same hand", () => {
  expect(inkOf("sam")).toMatch(/^#[0-9a-f]{6}$/u);
  expect(inkOf("sam")).toBe(inkOf("sam"));
});

test("a picture too big for a card is thinned until it fits", () => {
  const stroke = Array.from(
    { length: 4000 },
    (_, i) => ((i * 7919) % 1200) - 600,
  );
  const made = { kind: "draw" as const, strokes: Array(20).fill(stroke) };
  expect(svgOf(made, Number.POSITIVE_INFINITY).length).toBeGreaterThan(60_000);
  expect(svgOf(made).length).toBeLessThanOrEqual(60_000);
});

test.skipIf(!existsSync(weights))(
  "the pen writes words and draws strokes, the same for the same seed",
  async () => {
    const pen = new PenEngine(weights);
    expect(pen.fast).toBe(true);
    expect(pen.hands[0]).toBe("sam");
    expect(pen.hands.length).toBeGreaterThan(1000);

    const words = [];
    for await (const word of pen.write("hello world", { seed: 1 }))
      words.push(word);
    expect(words.map((w) => w.word)).toEqual(["hello", "world"]);
    for (const word of words) {
      expect(word.strokes.length).toBeGreaterThan(0);
      expect(word.width).toBeGreaterThan(200);
      expect(
        Math.min(
          ...word.strokes.flatMap((s) => s.filter((_, i) => i % 2 === 0)),
        ),
      ).toBe(0);
    }

    const draw = async () => {
      const strokes = [];
      for await (const stroke of pen.draw("a cat", { seed: 1 }))
        strokes.push(stroke);
      return strokes;
    };
    const cat = await draw();
    expect(cat.length).toBeGreaterThan(3);
    for (const n of cat.flat()) expect(Math.abs(n)).toBeLessThan(900);
    expect(await draw()).toEqual(cat);
  },
  120_000,
);
