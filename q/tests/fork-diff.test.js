// Real unified-diff parser, no fakes. Pins review line coordinates/counts,
// multiple hunks, and honest unnumbered/binary output.
import { expect, test } from "bun:test";
import { parseDiff, sourceChanges } from "../scene/fork-review.js";

test("review lines track both file versions across hunks without counting headers", () => {
  const p = parseDiff(
    "--- a\n+++ b\n@@ -10,2 +10,3 @@\n same\n-old\n+new\n+extra\n@@ -40 +41 @@\n-end\n+done\n\\ No newline at end of file\n",
  );
  expect([p.added, p.removed]).toEqual([3, 2]);
  expect(
    p.rows
      .filter((r) => ["context", "added", "removed"].includes(r.kind))
      .map((r) => [r.old ?? null, r.next ?? null, r.text]),
  ).toEqual([
    [10, 10, "same"],
    [11, null, "old"],
    [null, 11, "new"],
    [null, 12, "extra"],
    [40, null, "end"],
    [null, 41, "done"],
  ]);
});
test("unnumbered and binary diffs do not invent coordinates", () => {
  expect(parseDiff("+hello").rows[0].next).toBe(null);
  expect(parseDiff("Binary file changed")).toEqual({
    rows: [{ kind: "note", text: "Binary file changed", sign: "" }],
    added: 0,
    removed: 0,
  });
  expect(parseDiff("@@ -0,0 +1 @@\n+new").rows[1].next).toBe(1);
});
test("generated files stay out of source review", () => {
  expect(
    sourceChanges([
      { path: "agent.json" },
      { path: "dist/server.js" },
      { path: "scene/terminal.bundle.js" },
      { path: "extra", generated: true },
    ]),
  ).toEqual([{ path: "agent.json" }]);
});
