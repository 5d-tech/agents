import { describe, expect, test } from "bun:test";
import {
  completionText,
  createComplete,
  type Fetch,
  modelAccessFrom,
} from "../../src/agent/model.ts";
import { loadPrompts } from "../../src/agent/prompts.ts";
import { cleanLine, guardLine, statedNumbers } from "../../src/dealer/guard.ts";
import {
  countWords,
  line,
  numberWords,
  parseLines,
} from "../../src/dealer/lines.ts";
import { parseBanter } from "../../src/games/blackjack/dealer/banter.ts";
import {
  type JsonRecord,
  parseJson,
  readRecord,
} from "../../src/shared/json.ts";

describe("line library", () => {
  test("parses keys, attributes and variants; skips notes", () => {
    const lib = parseLines(
      "# Title\n- not a line\n## a.b {emotion=smug gesture=wink}\n- One {x}.\n- Two.\n\n## c\n- Three.",
    );
    expect(lib.get("a.b")).toEqual({
      emotion: "smug",
      gesture: "wink",
      variants: ["One {x}.", "Two."],
    });
    expect(lib.get("c")?.emotion).toBe("neutral");
    expect(lib.size).toBe(2);
  });
  test("a variant with a missing placeholder is never picked", () => {
    const lib = parseLines("## k\n- Has {missing}.\n- Plain.");
    for (let i = 0; i < 20; i++)
      expect(line(lib, "k", `s${i}`)?.text).toBe("Plain.");
  });
  test("the shipped prompt files have every key the code uses", () => {
    const { lines } = loadPrompts();
    const keys = [
      "welcome",
      "shuffle",
      "deal.upcard",
      "player.blackjack",
      "dealer.blackjack",
      "player.bust",
      "dealer.stands",
      "dealer.bust",
      "result.win",
      "result.lose",
      "result.push",
      "insurance.offer",
      "check.ask.roundNet",
      "check.ask.running",
      "check.ask.true",
      "check.ask.betUnits",
      "check.right",
      "check.wrong",
      "stage.up",
      "stage.intro.1",
      "stage.intro.5",
      "coach.on",
      "coach.off",
      "reveal",
    ];
    for (const k of keys)
      expect(lines.get(k)?.variants.length ?? 0).toBeGreaterThan(0);
  });
  test("numbers in words", () => {
    expect(numberWords(19)).toBe("nineteen");
    expect(numberWords(21)).toBe("twenty-one");
    expect(countWords(-3)).toBe("minus three");
    expect(countWords(0)).toBe("zero");
  });
});

describe("fact guard", () => {
  test("reads digits and words", () => {
    expect(
      statedNumbers("You have 19, I have twenty-one and forty five chips"),
    ).toEqual(expect.arrayContaining([19, 21, 40, 5, 45]));
  });
  test("keeps lines whose numbers are facts, drops invented ones", () => {
    const facts = { bankroll: 1040, streak: 3, hands: [{ total: 20 }] };
    expect(guardLine("Three in a row, darling!", facts)).toBe(
      "Three in a row, darling!",
    );
    expect(guardLine("Twenty beats my nineteen.", facts)).toBeUndefined();
    expect(guardLine("You'll win 77 hands tonight.", facts)).toBeUndefined();
    expect(guardLine("Blackjack pays, twenty-one!", facts)).toBe(
      "Blackjack pays, twenty-one!",
    );
  });
  test("cleans speech: no emoji, markdown or stage directions", () => {
    expect(cleanLine("*winks* **Nice** hand! 🎉")).toBe("Nice hand!");
  });
  test("banter JSON is parsed and validated", () => {
    expect(
      parseBanter(
        '{"line":"Bold move.","emotion":"impressed","gesture":"lean"}',
        {},
      ),
    ).toEqual({ line: "Bold move.", emotion: "impressed", gesture: "lean" });
    expect(
      parseBanter('{"line":"Bold.","emotion":"furious","gesture":"dance"}', {}),
    ).toEqual({ line: "Bold.", emotion: "playful", gesture: "none" });
    expect(parseBanter("not json at all", {})?.line).toBe("not json at all");
  });
});

describe("model client", () => {
  test("access from the agrt contract, OpenRouter, or a generic endpoint", () => {
    expect(
      modelAccessFrom({
        TOKENS_URL: "http://broker/v1/",
        AGRT_AUTH_TOKEN: "t",
      }),
    ).toEqual({
      completionsUrl: "http://broker/v1/chat/completions",
      bearer: "t",
      model: "default",
      via: "broker",
    });
    expect(modelAccessFrom({ OPENROUTER_API_KEY: "k" })?.via).toBe("direct");
    expect(modelAccessFrom({})).toBeUndefined();
  });
  test("posts a chat completion and reads the text", async () => {
    let body: JsonRecord = {};
    const fetcher: Fetch = async (_url, init) => {
      body = readRecord(parseJson(String(init.body)));
      return new Response(
        JSON.stringify({ choices: [{ message: { content: " Hi " } }] }),
      );
    };
    const complete = createComplete(
      {
        completionsUrl: "http://x/chat/completions",
        bearer: "b",
        model: "default",
        via: "broker",
      },
      fetcher,
    );
    expect(
      await complete([{ role: "user", content: "x" }], {
        timeoutMs: 1000,
        maxTokens: 10,
      }),
    ).toBe("Hi");
    expect(body.model).toBe("default");
    expect(completionText("{oops")).toBe("");
  });
  test("HTTP faults become readable errors", async () => {
    const fetcher: Fetch = async () => new Response("", { status: 402 });
    const complete = createComplete(
      { completionsUrl: "http://x", bearer: "b", model: "m", via: "direct" },
      fetcher,
    );
    await expect(
      complete([], { timeoutMs: 1000, maxTokens: 1 }),
    ).rejects.toThrow("out of credit");
  });
});
