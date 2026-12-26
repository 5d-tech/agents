// Real checkpoint validator, synthetic source records. Reject each archive defect
// without exposing content; pins the bounded-compaction diagnostic contract.
import { expect, test } from "bun:test";
import {
  summaryFailure,
  validateBrief,
  validationFailure,
  type WorkingBrief,
} from "../src/turn-memory";

const sources = {
  turns: [{ id: "turn:t0", order: 0, artifacts: [] }],
  refs: ["turn:t0"],
};
const valid: WorkingBrief = {
  objective: "Continue",
  constraints: [],
  decisions: [],
  openIssues: [],
  nextActions: [],
  evidence: [
    { field: "objective", index: 0, refs: ["turn:t0"], status: "current" },
  ],
  archives: [{ id: "turn:t0", label: "Work", terms: ["work"] }],
};
test("archive validation reports exact structural defects without source content", () => {
  expect(validateBrief(valid, sources)).toEqual(valid);
  const cases: [WorkingBrief["archives"], string][] = [
    [[{ id: "t0", label: "PRIVATE", terms: [] }], "invalid_archive_id"],
    [[...valid.archives, ...valid.archives], "duplicate_archive_id"],
    [
      [{ id: "turn:t0", label: "x".repeat(121), terms: [] }],
      "invalid_archive_description",
    ],
    [
      [{ id: "turn:t0", label: "Work", terms: ["x".repeat(49)] }],
      "invalid_archive_terms",
    ],
    [[], "missing_archive_labels"],
  ];
  for (const [archives, reason] of cases) {
    let error: unknown;
    try {
      validateBrief({ ...valid, archives }, sources);
    } catch (e) {
      error = e;
    }
    expect(validationFailure(error)).toBe(reason);
    expect(summaryFailure(error)).toBe("invalid_references");
    expect(String(error)).not.toContain("PRIVATE");
  }
});
