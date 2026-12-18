import { expect, test } from "bun:test";
import {
  COLORS,
  formatOp,
  LineStream,
  parseLine,
  parseOps,
} from "../src/ops.ts";

test("parses each op form", () => {
  expect(parseLine("circle 800 450 200")).toEqual({
    kind: "op",
    op: { op: "circle", a: [800, 450, 200] },
  });
  expect(parseLine("color yellow")).toEqual({
    kind: "op",
    op: { op: "color", t: COLORS.yellow },
  });
  expect(parseLine("color #ABC")).toEqual({
    kind: "op",
    op: { op: "color", t: "#aabbcc" },
  });
  expect(parseLine('label 800 450 60 "Hello world"')).toEqual({
    kind: "op",
    op: { op: "label", a: [800, 450, 60], t: "Hello world" },
  });
  expect(parseLine("text 10, 20, 30 F = ma")).toEqual({
    kind: "op",
    op: { op: "text", a: [10, 20, 30], t: "F = ma" },
  });
  expect(parseLine("polygon 0 0 10 0 5 5")).toEqual({
    kind: "op",
    op: { op: "polygon", a: [0, 0, 10, 0, 5, 5] },
  });
  expect(parseLine("say Here you go")).toEqual({
    kind: "say",
    text: "Here you go",
  });
  expect(parseLine("clear")).toEqual({ kind: "op", op: { op: "clear" } });
});

test("forgives noise and rejects bad input", () => {
  expect(parseLine("```")).toEqual({ kind: "skip" });
  expect(parseLine("- line 0 0 10 10")).toEqual({
    kind: "op",
    op: { op: "line", a: [0, 0, 10, 10] },
  });
  expect(parseLine("circle 1 2").kind).toBe("skip");
  expect(parseLine("circle a b c").kind).toBe("skip");
  expect(parseLine("polygon 0 0 1 1").kind).toBe("skip");
  expect(parseLine("teleport 1 2").kind).toBe("skip");
  expect(parseLine("color chartreuse-ish").kind).toBe("skip");
  expect(parseLine("width 99")).toEqual({
    kind: "op",
    op: { op: "width", a: [40] },
  });
  expect(parseLine("pace 10")).toEqual({
    kind: "op",
    op: { op: "pace", a: [4] },
  });
});

test("a stream yields each op the moment its line ends", () => {
  const s = new LineStream();
  expect(s.push("color re")).toEqual([]);
  expect(s.push("d\ncirc")).toEqual([
    { kind: "op", op: { op: "color", t: COLORS.red } },
  ]);
  expect(s.push("le 1 2 3")).toEqual([]);
  expect(s.end()).toEqual([{ kind: "op", op: { op: "circle", a: [1, 2, 3] } }]);
});

test("formatOp round-trips", () => {
  const text = "color pink\ncircle 1 2 3\nlabel 5 6 40 Hi there\nclear";
  const { ops } = parseOps(text);
  expect(ops.map(formatOp).join("\n")).toBe(text);
});
