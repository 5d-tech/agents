// Creations as data: the checks a script passes, and what a report decides.

import { expect, test } from "bun:test";
import {
  type Creation,
  decide,
  prepare,
  type Report,
  type Version,
} from "../src/creation.ts";

/** A script around a body. */
const script = (body: string) => `Bob.creation((kit, THREE) => {\n${body}\n});`;

test("a creation can't make a WebGL renderer or context of its own", () => {
  const own = prepare(script("const r = new THREE.WebGLRenderer();"));
  expect(own.ok ? [] : own.errors).toEqual([
    expect.stringContaining("new WebGLRenderer: use kit.stage()"),
  ]);
  const raw = prepare(
    script("const gl = document.createElement('canvas').getContext('webgl2');"),
  );
  expect(raw.ok ? [] : raw.errors).toEqual([
    expect.stringContaining("a WebGL context of your own"),
  ]);
  // A 2D canvas is fine, and so is the kit's stage.
  expect(
    prepare(
      script(
        "const g = document.createElement('canvas').getContext('2d');\nconst st = kit.stage();",
      ),
    ).ok,
  ).toBe(true);
});

/** A report: clean unless it has errors. */
const report = (errors: string[] = []): Report => ({
  errors,
  drawn: errors.length === 0,
  fps: 30,
  frames: ["data:image/webp;base64,AAAA"],
  said: [],
  sent: [],
});

/** A creation with versions of the given kinds, and reports by version. */
function creation(whys: Version["why"][], reports: Report[]): Creation {
  const versions = whys.map((why, i) => ({
    v: i + 1,
    why,
    note: "",
    from: null,
    code: "",
  }));
  return {
    id: "x",
    title: "X",
    brief: { idea: "", onScreen: [], feel: "", interaction: "", checklist: [] },
    versions,
    shown: null,
    making: true,
    pending: versions.length,
    job: null,
    started: 0,
    reports: new Map(reports.map((r, i) => [i + 1, r])),
  };
}

const opts = { elapsed: 0, canLook: true };

test("a clean version gets one look at most, then it's shown", () => {
  const first = creation(["make"], [report()]);
  expect(decide(first, 1, report(), opts)).toEqual({ do: "look" });
  const looked = creation(["make", "look"], [report(), report()]);
  expect(decide(looked, 2, report(), opts)).toEqual({ do: "reveal", v: 2 });
  expect(decide(first, 1, report(), { ...opts, canLook: false })).toEqual({
    do: "reveal",
    v: 1,
  });
});

test("errors get up to four fix rounds; then the best clean version is shown, or it's dropped", () => {
  const broken = report(["TypeError: x"]);
  const early = creation(["make", "fix"], [broken, broken]);
  expect(decide(early, 2, broken, opts)).toMatchObject({ do: "fix" });
  // Four fixes in: nothing ever ran cleanly, so it's dropped.
  const hopeless = creation(
    ["make", "fix", "fix", "fix", "fix"],
    [broken, broken, broken, broken, broken],
  );
  expect(decide(hopeless, 5, broken, opts)).toMatchObject({ do: "drop" });
  // But a version that ran cleanly earlier is shown instead.
  const once = creation(
    ["make", "look", "fix", "fix", "fix", "fix"],
    [report(), broken, broken, broken, broken, broken],
  );
  expect(decide(once, 6, broken, opts)).toEqual({ do: "reveal", v: 1 });
});

test("a slow frame rate is a note, not a failure", () => {
  const slow = { ...report(), fps: 9 };
  const c = creation(["make", "look"], [slow, slow]);
  expect(decide(c, 2, slow, opts)).toEqual({ do: "reveal", v: 2 });
});
