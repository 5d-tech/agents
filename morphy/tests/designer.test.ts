// How the designer's answer is read: a JSON frame on the first line, then
// the screen's markup, or the elements of a change. While it streams in,
// the screen so far is cut at its last complete tag.

import { afterEach, describe, expect, test } from "bun:test";
import {
  brokerDesignAsk,
  Designer,
  type DesignPart,
  parseDesign,
  partialMarkup,
  scanMarkup,
} from "../src/designer.ts";
import { fakeBroker, stopFakes } from "./fakes.ts";

afterEach(stopFakes);

describe("brokerDesignAsk", () => {
  test("asks for low reasoning effort, never reasoning off", async () => {
    // Claude Sonnet 5.5 answers HTTP 400 "Reasoning is mandatory" to a
    // request with `reasoning: { enabled: false }`, so every draw failed.
    const broker = fakeBroker(() => ({ text: "<p>hi</p>" }));
    const ask = brokerDesignAsk({
      completionsUrl: `${broker.url}/chat/completions`,
      bearer: "test",
      model: "design",
      via: "broker",
      aliases: {},
    });
    const answer = await ask("system", "brief", new AbortController().signal);
    expect(answer).toBe("<p>hi</p>");
    expect(broker.requests.map((r) => r.reasoning)).toEqual([
      { effort: "low" },
    ]);
  });
});

describe("parseDesign", () => {
  test("reads the frame and the markup", () => {
    expect(
      parseDesign(
        '{"pattern":"matrix","mood":"ink","layout":"wide"}\n<div id="a">x</div>',
      ),
    ).toEqual({
      kind: "screen",
      pattern: "matrix",
      mood: "ink",
      layout: "wide",
      html: '<div id="a">x</div>',
    });
  });

  test("drops markdown fences, and an unknown or missing value takes its default", () => {
    expect(
      parseDesign('```html\n{"pattern":"zigzag"}\n<p>hi</p>\n```'),
    ).toEqual({
      kind: "screen",
      pattern: "custom",
      mood: "default",
      layout: "column",
      html: "<p>hi</p>",
    });
    expect(parseDesign("<p>no frame</p>")).toMatchObject({
      html: "<p>no frame</p>",
    });
  });

  test("reads a change as its whole elements", () => {
    expect(
      parseDesign(
        '{"change":true}\n<section id="day-2"><p>Quiet</p></section>\n<img id="photo" src="x.jpg">',
      ),
    ).toEqual({
      kind: "change",
      elements: [
        '<section id="day-2"><p>Quiet</p></section>',
        '<img id="photo" src="x.jpg">',
      ],
    });
  });

  test("refuses an answer that is not a screen", () => {
    expect(() => parseDesign("Sorry, I cannot.")).toThrow("not a screen");
  });
});

describe("partialMarkup", () => {
  const partial = (html: string) => partialMarkup(html, scanMarkup(html));

  test("cuts at the last complete tag and closes what is open", () => {
    expect(partial('<div class="stack"><h1>Lis')).toBe(
      '<div class="stack"><h1></h1></div>',
    );
    expect(partial('<div><p>One</p><img src="a.jpg" alt="x')).toBe(
      "<div><p>One</p></div>",
    );
  });

  test("reads quoted `>` as part of the tag", () => {
    expect(partial('<div title="a > b"><p>x</p>')).toBe(
      '<div title="a > b"><p>x</p></div>',
    );
  });

  test("leaves scripts out, and waits for a style to end", () => {
    expect(partial("<div><script>go()</script><p>x</p>")).toBe(
      "<div><p>x</p></div>",
    );
    expect(partial("<div><p>x</p><style>.a{color:red}")).toBe(
      "<div><p>x</p></div>",
    );
  });

  test("leaves a component out until it is complete", () => {
    expect(
      partial('<div><h1>Plan</h1><m-tabs><section data-tab="One">x</section>'),
    ).toBe("<div><h1>Plan</h1></div>");
    expect(
      partial('<div><m-tabs><section data-tab="One">x</section></m-tabs><p>'),
    ).toBe(
      '<div><m-tabs><section data-tab="One">x</section></m-tabs><p></p></div>',
    );
  });

  test("knows a list item ends when the next one starts", () => {
    // The first item is closed by the second, as a browser reads it.
    expect(partial("<ul><li>One<li>Two")).toBe("<ul><li>One<li></li></ul>");
  });
});

describe("Designer", () => {
  test("hands out the screen so far while it streams, then the whole of it", async () => {
    const parts: DesignPart[] = [];
    const answer =
      '{"pattern":"timeline"}\n<div id="a"><h1 id="t">Lisbon</h1><p id="d">Day one</p></div><script>go()</script>';
    const designer = new Designer(
      "Design.",
      async (_system, _user, _signal, onText) => {
        for (const end of [10, 30, 40, 50, 60, answer.length])
          onText?.(answer.slice(0, end));
        return answer;
      },
      { partMs: 0, partBytes: 0 },
    );

    const design = await designer.design(
      { title: "Trip", brief: "Lisbon." },
      undefined,
      new AbortController().signal,
      (part) => parts.push(part),
    );

    expect(parts.map((part) => part.html)).toEqual([
      '<div id="a"></div>',
      '<div id="a"><h1 id="t"></h1></div>',
      '<div id="a"><h1 id="t">Lisbon</h1></div>',
      '<div id="a"><h1 id="t">Lisbon</h1><p id="d">Day one</p></div>',
    ]);
    expect(design).toMatchObject({ kind: "screen", html: answer.slice(23) });
  });

  test("hands out each element of a change once it is complete", async () => {
    const parts: DesignPart[] = [];
    const answer = '{"change":true}\n<p id="a">One</p>\n<p id="b">Two</p>';
    const designer = new Designer(
      "Design.",
      async (_system, _user, _signal, onText) => {
        for (const end of [20, 34, 40, answer.length])
          onText?.(answer.slice(0, end));
        return answer;
      },
    );

    await designer.design(
      { title: "Trip", brief: "Quieter." },
      undefined,
      new AbortController().signal,
      (part) => parts.push(part),
    );

    expect(parts).toEqual([
      { kind: "change", index: 0, html: '<p id="a">One</p>' },
      { kind: "change", index: 1, html: '<p id="b">Two</p>' },
    ]);
  });
});
