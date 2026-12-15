// Runs the-library skill's script the way the agent does: as a bun process
// with STATE_ROOT set, reading stdin and printing JSON.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(
  new URL(
    "../../.agents/skills/the-library/scripts/library.ts",
    import.meta.url,
  ),
);

let state: string;

beforeEach(() => {
  state = mkdtempSync(join(tmpdir(), "library-"));
});
afterEach(() => {
  rmSync(state, { recursive: true, force: true });
});

function run(args: string[], stdin = "") {
  const result = Bun.spawnSync(["bun", SCRIPT, ...args], {
    env: { ...process.env, STATE_ROOT: state },
    stdin: new TextEncoder().encode(stdin),
  });
  return {
    code: result.exitCode,
    out: result.stdout.toString(),
    err: result.stderr.toString(),
  };
}

const json = (args: string[], stdin = "") => {
  const r = run(args, stdin);
  expect(r.err).toBe("");
  expect(r.code).toBe(0);
  return JSON.parse(r.out);
};

const IRON = {
  title: "The Iron League",
  pages: [
    { title: "The Iron League", body: "Seven mining towns." },
    {
      title: "The River Toll",
      body: 'A tenth of every cargo, "no" exceptions.',
    },
  ],
};

describe("restore", () => {
  test("an empty library restores two empty shelves", () => {
    expect(json(["restore"]).send).toEqual([
      { name: "study.shelf", data: { shelf: "repercussion", books: [] } },
      { name: "study.shelf", data: { shelf: "lore", books: [] } },
    ]);
  });

  test("shelves come first, then every book in order", () => {
    json(
      ["save", "lore", "1"],
      JSON.stringify({ pages: [{ title: "Report", body: "x" }] }),
    );
    json(["save", "repercussion", "3"], JSON.stringify(IRON));
    json(
      ["save", "repercussion", "1"],
      JSON.stringify({ pages: [{ title: "First", body: "y" }] }),
    );
    const names = json(["restore"]).send.map(
      (c: { name: string; data: { shelf: string; book?: number } }) =>
        `${c.name}:${c.data.shelf}:${c.data.book ?? ""}`,
    );
    expect(names).toEqual([
      "study.shelf:repercussion:",
      "study.shelf:lore:",
      "study.book:repercussion:1",
      "study.book:repercussion:3",
      "study.book:lore:1",
    ]);
  });

  test("a file that does not parse is skipped", () => {
    json(["save", "repercussion", "1"], JSON.stringify(IRON));
    writeFileSync(join(state, "library/repercussion/02.json"), "{ not json");
    expect(json(["restore"]).send[0].data.books).toEqual([
      { book: 1, title: "The Iron League" },
    ]);
  });

  test("next-free passes over a file that does not parse", () => {
    json(["save", "repercussion", "1"], JSON.stringify(IRON));
    writeFileSync(join(state, "library/repercussion/02.json"), "{ not json");
    expect(json(["next-free", "repercussion"])).toEqual({ book: 3 });
  });
});

describe("save", () => {
  test("leaves only the book, no temporary file", () => {
    json(["save", "lore", "1"], JSON.stringify(IRON));
    json(["save", "lore", "1"], JSON.stringify(IRON));
    expect(readdirSync(join(state, "library/lore"))).toEqual(["01.json"]);
  });

  test("writes the study.book payload and prints it with the shelf", () => {
    const { send } = json(["save", "repercussion", "1"], JSON.stringify(IRON));
    const book = { shelf: "repercussion", book: 1, ...IRON };
    expect(send).toEqual([
      { name: "study.book", data: book },
      {
        name: "study.shelf",
        data: {
          shelf: "repercussion",
          books: [{ book: 1, title: "The Iron League" }],
        },
      },
    ]);
    const file = join(state, "library/repercussion/01.json");
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(book);
  });

  test("the title defaults to the first page's title", () => {
    const { send } = json(
      ["save", "lore", "2"],
      JSON.stringify({
        pages: [{ title: "Cohesion Report", body: "Coherent." }],
      }),
    );
    expect(send[0].data.title).toBe("Cohesion Report");
  });

  test("empty or blank pages remove the book", () => {
    json(["save", "repercussion", "1"], JSON.stringify(IRON));
    const { send } = json(
      ["save", "repercussion", "1"],
      JSON.stringify({ pages: [{ title: " ", body: "" }] }),
    );
    expect(send[0].data.pages).toEqual([]);
    expect(send[1].data.books).toEqual([]);
    expect(json(["read", "repercussion", "1"])).toBeNull();
  });

  test("a cue comes last, after the book it opens", () => {
    const cue = {
      id: "report-1",
      cues: [{ open: { shelf: "lore", book: 1 } }],
    };
    const { send } = json(
      ["save", "lore", "1"],
      JSON.stringify({ pages: [{ title: "Verdict", body: "x" }], cue }),
    );
    expect(send.map((c: { name: string }) => c.name)).toEqual([
      "study.book",
      "study.shelf",
      "study.cue",
    ]);
    expect(send[2].data).toEqual(cue);
    expect(json(["read", "lore", "1"]).cue).toBeUndefined();
  });

  test("a cue without an id gets one", () => {
    const { send } = json(
      ["save", "repercussion", "2"],
      JSON.stringify({ ...IRON, cue: { cues: [{ nod: true }] } }),
    );
    expect(send[2].data).toEqual({
      id: "repercussion-2",
      cues: [{ nod: true }],
    });
  });

  test("drops keys that are not part of a page", () => {
    const { send } = json(
      ["save", "repercussion", "1"],
      JSON.stringify({ pages: [{ title: "A", body: "b", html: "<b>" }] }),
    );
    expect(send[0].data.pages).toEqual([{ title: "A", body: "b" }]);
  });

  test.each([
    [["save", "attic", "1"], "{}", /shelf must be/],
    [["save", "lore", "65"], "{}", /book must be/],
    [["save", "lore", "1.5"], "{}", /book must be/],
    [["save", "lore", "1"], "not json", /stdin must be/],
    [["save", "lore", "1"], "{}", /pages must be/],
    [["save", "lore", "1"], '{"pages":[{"title":1}]}', /page 1 needs/],
    [["save", "lore", "1"], '{"pages":[],"cue":{"cues":[]}}', /cue must be/],
  ])("refuses %j", (args, stdin, message) => {
    const r = run(args, stdin);
    expect(r.code).toBe(1);
    expect(r.err).toMatch(message);
  });

  test("refuses a book over 60 KB and writes nothing", () => {
    const body = "x".repeat(61_000);
    const r = run(
      ["save", "repercussion", "1"],
      JSON.stringify({ pages: [{ title: "Big", body }] }),
    );
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/next free book/);
    expect(json(["read", "repercussion", "1"])).toBeNull();
  });
});

describe("next-free, canon, read", () => {
  test("next-free skips taken books", () => {
    expect(json(["next-free", "lore"])).toEqual({ book: 1 });
    json(
      ["save", "lore", "1"],
      JSON.stringify({ pages: [{ title: "R", body: "x" }] }),
    );
    json(
      ["save", "lore", "3"],
      JSON.stringify({ pages: [{ title: "R", body: "x" }] }),
    );
    expect(json(["next-free", "lore"])).toEqual({ book: 2 });
  });

  test("canon prints each page with its citation", () => {
    json(["save", "repercussion", "1"], JSON.stringify(IRON));
    const { out } = run(["canon"]);
    expect(out).toContain("# Book 1: The Iron League");
    expect(out).toContain("## The Iron League, p. 2: The River Toll");
    expect(out).toContain('A tenth of every cargo, "no" exceptions.');
  });

  test("canon says when a shelf is empty", () => {
    expect(run(["canon", "lore"]).out).toBe("The lore shelf is empty.\n");
  });

  test("without STATE_ROOT it fails clearly", () => {
    const r = Bun.spawnSync(["bun", SCRIPT, "restore"], {
      env: { PATH: process.env.PATH ?? "" },
    });
    expect(r.exitCode).toBe(1);
    expect(r.stderr.toString()).toMatch(/STATE_ROOT/);
  });
});
