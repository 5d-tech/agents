// Prompt-text delivery for audit fixes #2 and #3 (rounds/retrieval cost, evidence and answer statements).
// These prove the guidance text ships in the system prompt and that its numbers match src/config.ts.
// They do NOT prove a model follows the guidance; that needs the live pilot.
import { expect, test } from "bun:test";
import details from "../docs/PROMPT-DETAILS.md" with { type: "text" };
import system from "../prompts/system.md" with { type: "text" };

// Rarely needed detail sits behind q.help topics (docs/PROMPT-DETAILS.md); the rules that protect the user stay in the prompt itself.
const withDetails = system + "\n" + details;

import { limits } from "../src/config.ts";

test("the prompt states the retrieval budget and call budget that config.ts enforces", () => {
  expect(system).toContain(
    `${limits.retrievalBytes / 1024}KiB per-execution budget`,
  );
  expect(system).toContain(
    `${limits.maxRetrievals}-request/${limits.retrievalBytes / 1024}KiB`,
  );
  expect(system).toContain(`budget:${limits.maxCalls} calls per execution`);
  expect(system).toContain(
    `An execution ends at ${limits.executionMs / 1000} seconds`,
  );
});
test("the prompt tells the model to plan rounds, write the deliverable early and avoid re-reads", () => {
  for (const text of [
    "keep the last two rounds for publishing and the answer",
    "so a budget stop still leaves a file",
    "Build from saved derived results instead of re-reading them",
    "search distinctive literals before reading pages",
  ])
    expect(system).toContain(text);
});
test("the prompt requires computed numbers, receipt-status action reports, external-write wording and coverage labels", () => {
  for (const text of [
    "come from code over that data",
    "not typed from memory",
    "keeping completed, denied and unknown distinct",
    "never omit a completed one",
    "Name each external write and published file in plain words",
    "say when coverage is partial",
  ])
    expect(system).toContain(text);
  // Dec 4, 2026: no "no external writes" boilerplate and no per-turn coverage label on every answer.
  for (const text of [
    'Say "no external writes"',
    "which coverage you inspected this turn",
  ])
    expect(system).not.toContain(text);
});

// Instruction DELIVERY only (download contract, audit row 14); does not prove a model complies.
test("the prompt says to name the published file and rely on the file card, never a URL", () => {
  for (const text of [
    "Never invent a download URL or claim publication before a successful receipt",
    "name the file exactly (name and size)",
    "say it is a file in this Agency chat",
    'the file card is the download, also when asked for a "link"',
  ])
    expect(system).toContain(text);
});

// Instruction DELIVERY only; does not prove a model complies (review-2 findings D and F).
test("the answer and file rules are conditional and exempt quoted or user-provided numbers", () => {
  for (const text of [
    "When the task asks for a file, write it as soon as it has usable content",
    "publish the files that serve the task",
    "Name each external write and published file",
    "quoted source figures and user-provided numbers are exempt",
  ])
    expect(system).toContain(text);
  expect(system).not.toContain("never publish a file nobody asked for"); // Dec 4, 2026: Q may publish what the task needs
  expect(system).not.toContain("No compulsory action ledger");
});

// Instruction DELIVERY only (retrieval-budget fix); does not prove a model complies.
test("the prompt steers many-result extraction to host-side select and states helper return shapes", () => {
  for (const text of [
    "`data:true`",
    "`where:",
    "`countBy:",
    "not results.data",
    "`outcome.savedResult.id`",
    "the decoded payload itself",
    "read `.text` or `.value` only when the payload itself has that field",
  ])
    expect(system).toContain(text);
  expect(withDetails).toContain("length 1-4000");
});

// Instruction DELIVERY only (review of a hosted chat, items 5, 8 and 9); does not prove a model follows it.
test("the prompt saves checkpoints at milestones inside other work, and does not re-ask settled decisions", () => {
  for (const text of [
    "Save a checkpoint at milestones (a batch of decisions, a phase change, before risky or long work, or when asked)",
    "in the same `execute_code` call as other work, never a round of its own",
    "check the checkpoint and working brief for a decision already made; don't re-ask a settled one",
    '`await q.help({topic:"tasks"})`',
  ])
    expect(system).toContain(text);
  expect(system).toContain("At most 50 `sources`");
});

// Dec 4, 2026, at the user's request ("It should feel like Q can do/build anything, so we should remove some guardrails that we don't need"):
// the prompt opens with what Q can build, offers a fork for what setTheme cannot do, and no longer carries caveats that code enforces or that added nothing.
test("the prompt says what Q can build and drops the guardrails it did not need", () => {
  expect(system).toContain(
    "You can build almost anything in this session: code, apps, sites, data analysis, files, media, and changes to yourself through a fork.",
  );
  expect(system).toContain(
    "For anything setTheme cannot do (layout, CSS, fonts, new UI), offer to build it in a fork.",
  );
  for (const gone of [
    "general-purpose Agency tool orchestration agent",
    "Explain that code can reduce intermediate model context",
    "No CSS, remote fonts or Agency input changes",
    "Help users download the current agent's source only when",
    "Commercial-use permission alone",
    "The harness checks numeric word budgets",
    "chat appearance restrictions are not fork restrictions",
    "Identical uncertain calls (including reads) remain blocked",
    "Ordinary descendants are stopped at execution end",
    "Task-relevant environment diagnostics are allowed",
  ])
    expect(system).not.toContain(gone);
});
