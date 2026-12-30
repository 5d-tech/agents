// Bounded paging and literal search in a generated bundle with real temporary files.
// Covers byte and line limits, escaping, Unicode, exact continuation, line anchors and search context.
// Also covers the patch match tiers, invalid edits, and the state-limit guidance.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CellState, STATE_LIMITS } from "../src/cell-state.ts";
import { limits } from "../src/config.ts";
import { EDIT_LIMITS, patch, read, search } from "../src/fork-edit.ts";
import { modelResult } from "../src/result-offload.ts";
import type { SavedResult } from "../src/saved-results.ts";
import { fixtureTurn } from "./turn-fixture.ts";
import { readJsonRecords, readJsonTexts } from "./wire-fixture.ts";

const LINES = 17_280;
let dir = "";

/** A deterministic bundle with the structure of a bundled agent: short code lines, some quoted strings, and one 900-char minified line. */
function bundle(): string {
  const out: string[] = [];
  for (let i = 1; i <= LINES; i++) {
    if (i === 9_001)
      out.push(
        `var minified = {${"a:1,".repeat(150)}target:"CROAK_LIMIT_7",${"b:2,".repeat(70)}};`,
      );
    else if (i === 12_345)
      out.push('  const persona = "You are Croaker, a frog.";');
    else out.push(`  const v${i} = "line ${i}" + helper(${i % 97});`);
  }
  return out.join("\n");
}

const savedRef = (chars: number): SavedResult => ({
  id: "fork-read",
  source: "execute_code",
  chars,
  bytes: chars,
  available: true,
  reason: null,
});

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "large-file-"));
  await writeFile(join(dir, "agent.json"), '{"name":"croaker"}');
  await writeFile(join(dir, "dist-agent.js"), bundle());
  await writeFile(join(dir, "huge.js"), "x".repeat(EDIT_LIMITS.scanBytes + 1));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("reading a bundle", () => {
  test("a byte-limited read returns complete lines and resumes the partial line at its precise offset", async () => {
    const source = bundle();
    const r = await read(dir, "dist-agent.js", 1, 2_000);
    expect(Buffer.byteLength(String(r.text))).toBe(50_000);
    expect(r.from).toBe(1);
    expect(r.nextFrom).toBe(r.to);
    const rest = await read(
      dir,
      "dist-agent.js",
      r.nextFrom,
      2_000,
      r.nextOffset,
    );
    const render = (page: typeof r) =>
      String(page.text).replace(/^\d+: /gm, "");
    expect(render(r) + render(rest)).toBe(
      source.split("\n").slice(0, 2_000).join("\n"),
    );
  });

  test("a quoted multibyte line pages below the bridge byte cap without splitting Unicode or losing text", async () => {
    const source = ["😀", '"', String.fromCharCode(92, 13, 9), "X"]
      .join("")
      .repeat(18_000);
    await writeFile(join(dir, "quoted.js"), `${source}\nlast`);
    const pages: string[] = [];
    let offset: number | undefined;
    let nextFrom = 1;
    for (let i = 0; i < 10; i++) {
      const page = await read(dir, "quoted.js", nextFrom, 2, offset, {
        directory: "/temporary/fork",
        next: "Continue using the cursor.",
      });
      expect(Buffer.byteLength(JSON.stringify(page))).toBeLessThanOrEqual(
        limits.resultBytes,
      );
      expect(Buffer.byteLength(String(page.text))).toBeLessThanOrEqual(50_000);
      expect(String(page.text).isWellFormed()).toBe(true);
      pages.push(String(page.text).replace(/^\d+: /gm, ""));
      if (page.nextFrom === undefined) break;
      nextFrom = Number(page.nextFrom);
      offset =
        page.nextOffset === undefined ? undefined : Number(page.nextOffset);
    }
    expect(pages.join("") === `${source}\nlast`).toBe(true);
    await expect(read(dir, "quoted.js", 1, 1, 1)).rejects.toThrow(
      "character boundary",
    );
  });

  test("a short-lined read stops at 2,000 lines and continues on the next line", async () => {
    await writeFile(join(dir, "short.txt"), "a\n".repeat(2_005) + "tail");
    const first = await read(dir, "short.txt");
    expect(first.to).toBe(2_000);
    expect(first.nextFrom).toBe(2_001);
    expect(first.nextOffset).toBeUndefined();
    const last = await read(dir, "short.txt", first.nextFrom);
    expect(last.text).toBe(
      "2001: a\n2002: a\n2003: a\n2004: a\n2005: a\n2006: tail",
    );
    expect(last.nextFrom).toBeUndefined();
  });

  test("an open-ended read of a large file says to search, read the anchor and patch", async () => {
    const r = await read(dir, "dist-agent.js", 100);
    expect(String(r.note)).toContain("17280 lines");
    expect(String(r.note)).toContain("search");
    expect(String(r.note)).toContain("patch");
  });

  test("a focused read around an anchor carries no paging note", async () => {
    const r = await read(dir, "dist-agent.js", 12_340, 12_350);
    expect(r.to).toBe(12_350);
    expect(r.note).toBeUndefined();
  });

  test("a small file's last page carries no large-file note", async () => {
    const r = await read(dir, "agent.json");
    expect(r.note).toBeUndefined();
    expect(r.nextFrom).toBeUndefined();
  });
});

describe("searching a bundle", () => {
  test("a literal search gives the line number and up to the asked context lines", async () => {
    const r = await search(dir, "You are Croaker", { context: 2 });
    const [m] = readJsonRecords(r.matches);
    expect(m).toEqual({
      path: "dist-agent.js",
      line: 12_345,
      text: 'const persona = "You are Croaker, a frog.";',
      before: [
        '  const v12343 = "line 12343" + helper(24);',
        '  const v12344 = "line 12344" + helper(25);',
      ],
      after: [
        '  const v12346 = "line 12346" + helper(27);',
        '  const v12347 = "line 12347" + helper(28);',
      ],
    });
  });

  test("context is capped at 5 lines a side and omitted by default", async () => {
    const wide = readJsonRecords(
      (await search(dir, "You are Croaker", { context: 50 })).matches,
    );
    expect(readJsonTexts(wide[0].before).length).toBe(EDIT_LIMITS.contextLines);
    const plain = readJsonRecords(
      (await search(dir, "You are Croaker")).matches,
    );
    expect(plain[0].before).toBeUndefined();
  });

  test("a match deep in a long minified line is shown, not the line's first 200 chars", async () => {
    const [m] = readJsonRecords((await search(dir, "CROAK_LIMIT_7")).matches);
    expect(m.line).toBe(9_001);
    expect(String(m.text)).toContain("CROAK_LIMIT_7");
    expect(String(m.text).length).toBeLessThanOrEqual(
      EDIT_LIMITS.lineChars + 2,
    );
  });

  test("a search query is matched literally, so regex syntax never runs in Q's process", async () => {
    // A regex would run in the server process for every chat; a backtracking one could stall it. Regex search is grep in execute_code.
    const r = await search(dir, "(a+)+$");
    expect(r.matches).toEqual([]);
  });

  test("a file past the scan limit is reported as skipped, not silently missing", async () => {
    const r = await search(dir, "xxxx");
    expect(r.skippedLargeFiles).toEqual({
      over: EDIT_LIMITS.scanBytes,
      paths: ["huge.js"],
    });
  });
});

describe("the q.state per-key limit", () => {
  const state = () =>
    new CellState(
      fixtureTurn({
        toolCall: () => {
          throw Error("an over-limit set records nothing");
        },
      }),
    );

  test("an over-limit value names the real limit and never routes larger data to a smaller store", () => {
    // Regression: "For larger data use results.save (named JSON, up to 16 KiB each)" answered a 48 KiB q.state refusal.
    let message = "";
    try {
      state().call("state_set", {
        key: "slices",
        value: "x".repeat(STATE_LIMITS.valueBytes),
      });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain(
      `per-key limit is ${STATE_LIMITS.valueBytes} bytes (48 KiB)`,
    );
    expect(message).not.toContain("For larger data use results.save");
    expect(message).toContain("files.write (text up to 64 KiB");
    expect(message).toContain("path:line anchors");
  });
});

test("an offloaded result previews a 2,000-char head and 800-char tail at the default inline limit", () => {
  const text = `START ${"y".repeat(50_000)} END`;
  const shown = JSON.parse(modelResult(text, savedRef(text.length)));
  expect(shown.head.length).toBe(2000);
  expect(shown.tail.length).toBe(800);
});

describe("patching (tolerant matching and line-range edits)", () => {
  /** A fresh fork folder with one file, so every patch test starts from the same text. */
  async function folder(name: string, text: string) {
    const d = await mkdtemp(join(tmpdir(), "patch-"));
    await writeFile(join(d, name), text);
    return {
      d,
      text: () => readFile(join(d, name), "utf8"),
      [Symbol.asyncDispose]: () => rm(d, { recursive: true, force: true }),
    };
  }
  const message = async (run: Promise<unknown>) => {
    try {
      await run;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
    throw Error("the patch was expected to be refused");
  };
  const block = [
    "function greet() {",
    "    if (ready) {",
    '        say("hi");',
    "    }",
    "}",
  ].join("\n");

  test("overlapping occurrences are refused as ambiguous unless all:true, which replaces non-overlapping ones", async () => {
    // Regression: `tick();\ntick();` overlaps itself in three such lines, but only non-overlapping windows were counted, so it matched once.
    const ticks = "  tick();\n  tick();\n  tick();\n";
    await using f = await folder("a.js", ticks);
    const refused = await message(
      patch(f.d, {
        path: "a.js",
        find: "tick();\ntick();",
        replace: "tock();",
      }),
    );
    expect(refused).toContain("occurs 2 times in a.js");
    expect(await f.text()).toBe(ticks);
    const r = await patch(f.d, {
      path: "a.js",
      find: "tick();\ntick();",
      replace: "tock();",
      all: true,
    });
    expect(readJsonRecords(r.edits)[0].replacements).toBe(1);
    expect(await f.text()).toBe("  tock();\n  tick();\n");

    await using e = await folder("b.txt", "aaaa");
    expect(
      await message(patch(e.d, { path: "b.txt", find: "aaa", replace: "b" })),
    ).toContain("occurs 2 times in b.txt");
    expect(await e.text()).toBe("aaaa");
    await patch(e.d, { path: "b.txt", find: "aaa", replace: "b", all: true });
    expect(await e.text()).toBe("ba");
  });

  test("exact text is replaced and reported as an exact match on its line", async () => {
    await using f = await folder("a.js", block);
    const r = await patch(f.d, [
      { path: "a.js", find: 'say("hi");', replace: 'say("hello");' },
    ]);
    expect(r.edits).toEqual([
      {
        path: "a.js",
        op: "edit",
        replacements: 1,
        match: "exact",
        line: 3,
        lines: 5,
      },
    ]);
    expect(await f.text()).toContain('        say("hello");');
  });

  test("the same lines at another indent match, and the replacement takes the file's indent", async () => {
    await using f = await folder("a.js", block);
    const r = await patch(f.d, {
      path: "a.js",
      find: 'if (ready) {\n    say("hi");\n}',
      replace: 'if (ready) {\n    say("bye");\n}',
    });
    expect(readJsonRecords(r.edits)[0].match).toBe("indentationFlexible");
    expect(await f.text()).toBe(block.replace('say("hi")', 'say("bye")'));
  });

  test("lines whose indents differ unevenly still match with leading and trailing whitespace ignored", async () => {
    await using f = await folder("a.js", block);
    const r = await patch(f.d, {
      path: "a.js",
      find: '  if (ready) {   \nsay("hi");',
      replace: '    if (ready) {\n        say("x");',
    });
    expect(readJsonRecords(r.edits)[0].match).toBe("lineTrimmed");
    expect(await f.text()).toBe(block.replace('say("hi")', 'say("x")'));
  });

  test("runs of spaces and tabs inside a line count as one", async () => {
    await using f = await folder("a.js", "const  limit =\t 7;\nnext();");
    const r = await patch(f.d, {
      path: "a.js",
      find: "const limit = 7;",
      replace: "const limit = 9;",
    });
    expect(readJsonRecords(r.edits)[0].match).toBe("whitespaceNormalized");
    expect(await f.text()).toBe("const limit = 9;\nnext();");
  });

  test("escapes written as two characters match the real text, and the replacement is unescaped too", async () => {
    await using f = await folder("a.js", 'log("one");\nlog("two");');
    const r = await patch(f.d, {
      path: "a.js",
      find: 'log(\\"one\\");\\nlog(\\"two\\");',
      replace: 'log(\\"1\\");\\nlog(\\"2\\");',
    });
    expect(readJsonRecords(r.edits)[0].match).toBe("escapeNormalized");
    expect(await f.text()).toBe('log("1");\nlog("2");');
  });

  test("a fuzzy match that occurs twice is refused with its lines and tier, and all:true replaces both", async () => {
    const twice = `${block}\n${block}`;
    await using f = await folder("a.js", twice);
    const find = 'if (ready) {\n    say("hi");\n}';
    const refused = await message(
      patch(f.d, { path: "a.js", find, replace: "go();" }),
    );
    expect(refused).toBe(
      "edit 1: the find text occurs 2 times in a.js (lines 2, 7; matched indentationFlexible). Add surrounding text to make it unique, use {path, from, to, replace}, or set all:true.",
    );
    expect(await f.text()).toBe(twice);
    const r = await patch(f.d, {
      path: "a.js",
      find,
      replace: "go();",
      all: true,
    });
    expect(readJsonRecords(r.edits)[0].replacements).toBe(2);
    expect((await f.text()).match(/go\(\);/g)).toHaveLength(2);
  });

  test("a fuzzy match far longer than the find text is refused, never applied", async () => {
    // Whitespace tolerance must not let a short find text take a much longer span of code.
    const wide = `a${" ".repeat(500)}b;\nrest();`;
    await using f = await folder("a.js", wide);
    const refused = await message(
      patch(f.d, { path: "a.js", find: "a b;", replace: "c;" }),
    );
    expect(refused).toContain(
      "closest whitespaceNormalized match in a.js (line 1) spans 503 characters for a 4-character find text, so it was refused",
    );
    expect(await f.text()).toBe(wide);
  });

  test("a deeply indented block of short lines still matches at another indent", async () => {
    // Regression: the length guard counted indentation, so 40-column code with short lines was refused as a disproportionate match.
    const deep = " ".repeat(40);
    const nested = [
      "{",
      `${deep}a();`,
      `${deep}b();`,
      `${deep}c();`,
      `${deep}d();`,
      "}",
    ].join("\n");
    await using f = await folder("a.js", nested);
    const r = await patch(f.d, {
      path: "a.js",
      find: "a();\nb();\nc();\nd();",
      replace: "a();\nd();",
    });
    expect(readJsonRecords(r.edits)[0].match).toBe("indentationFlexible");
    expect(await f.text()).toBe(
      ["{", `${deep}a();`, `${deep}d();`, "}"].join("\n"),
    );
  });

  test("a fuzzy find text ending in a newline replaces that newline too", async () => {
    // Regression: the span stopped before the matched line's newline, so a replacement ending in one left a doubled blank line.
    await using f = await folder("a.js", "  one();\n  two();\n  three();");
    await patch(f.d, { path: "a.js", find: "two();  \n", replace: "  2();\n" });
    expect(await f.text()).toBe("  one();\n  2();\n  three();");
  });

  test("a find text equal to its replacement is refused", async () => {
    await using f = await folder("a.js", block);
    expect(
      await message(
        patch(f.d, { path: "a.js", find: "greet", replace: "greet" }),
      ),
    ).toBe(
      "edit 1: find and replace are identical, so there is nothing to change",
    );
  });

  test("a miss names the line where the find text's first distinctive line really is, with the lines around it", async () => {
    await using f = await folder("dist-agent.js", bundle());
    const refused = await message(
      patch(f.d, {
        path: "dist-agent.js",
        find: '  const persona = "You are Croaker, a frog.";\n  const v12346 = "line 12346" + helper(99);',
        replace: '  const persona = "You are Evil Croaker.";',
      }),
    );
    expect(refused).toContain(
      "the find text is not in dist-agent.js, even ignoring indentation, whitespace and escapes.",
    );
    expect(refused).toContain("is line 12345, where the file reads:");
    expect(refused).toContain(
      ' 12343:   const v12343 = "line 12343" + helper(24);',
    );
    expect(refused).toContain(
      ' 12346:   const v12346 = "line 12346" + helper(27);',
    );
  });

  test("a miss with no line of it in the file says to search", async () => {
    await using f = await folder("a.js", block);
    expect(
      await message(
        patch(f.d, { path: "a.js", find: "nothing like this", replace: "x" }),
      ),
    ).toContain(
      "No line of it is in the file: search for a distinctive literal",
    );
  });

  test("a blank find text never matches blank lines through the fuzzy tiers", async () => {
    await using f = await folder("a.js", "a\n  \n  \nb");
    expect(
      await message(patch(f.d, { path: "a.js", find: "\t\n\t", replace: "x" })),
    ).toContain("the find text is not in a.js");
  });

  test("a line range is replaced by its numbers and reports the lines it replaced", async () => {
    await using f = await folder("dist-agent.js", bundle());
    const hit = readJsonRecords(
      (await search(f.d, "You are Croaker")).matches,
    )[0];
    const r = await patch(f.d, {
      path: "dist-agent.js",
      from: Number(hit.line),
      to: Number(hit.line),
      replace: '  const persona = "You are Evil Croaker.";',
    });
    expect(r.edits).toEqual([
      {
        path: "dist-agent.js",
        op: "lines",
        from: 12_345,
        to: 12_345,
        was: ['  const persona = "You are Croaker, a frog.";'],
        lines: LINES,
      },
    ]);
    expect((await read(f.d, "dist-agent.js", 12_345, 12_345)).text).toBe(
      '12345:   const persona = "You are Evil Croaker.";',
    );
  });

  test("an empty replacement deletes the range, and later ranges in the same patch count the edited file", async () => {
    await using f = await folder("a.txt", "1\n2\n3\n4\n5");
    await patch(f.d, [
      { path: "a.txt", from: 2, to: 3, replace: "" },
      { path: "a.txt", from: 2, to: 2, replace: "four" },
    ]);
    expect(await f.text()).toBe("1\nfour\n5");
  });

  test.each([
    [{ from: 0, to: 1 }],
    [{ from: 3, to: 2 }],
    [{ from: 1, to: 6 }],
    [{ from: 1.5, to: 2 }],
    [{ from: 1 }],
  ])("a line range %p outside the file or not whole is refused and nothing is written", async (range) => {
    await using f = await folder("a.txt", "1\n2\n3\n4\n5");
    expect(
      await message(patch(f.d, { path: "a.txt", ...range, replace: "x" })),
    ).toBe(
      "edit 1: from and to must be whole line numbers with 1 <= from <= to <= 5 (the lines a.txt has now)",
    );
    expect(await f.text()).toBe("1\n2\n3\n4\n5");
  });

  test("a line range needs a replacement string", async () => {
    await using f = await folder("a.txt", "1\n2");
    expect(await message(patch(f.d, { path: "a.txt", from: 1, to: 1 }))).toBe(
      'edit 1: a line-range edit needs replace (a string; "" deletes the lines)',
    );
  });

  test("one edit may be passed on its own, and a list still works", async () => {
    await using f = await folder("a.js", block);
    await patch(f.d, { path: "a.js", find: "greet", replace: "hello" });
    await patch(f.d, [{ path: "a.js", find: "hello", replace: "wave" }]);
    expect(await f.text()).toContain("function wave()");
  });

  test("an empty list or a non-edit is refused", async () => {
    await using f = await folder("a.js", block);
    for (const edits of [[], "a.js", 3])
      expect(await message(patch(f.d, edits))).toStartWith(
        "patch needs one edit or a list of 1 to 20",
      );
  });
});
