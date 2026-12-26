// Last-pass text fixes before publishing 0.2.41: the docs, the prompt and the code agree on the test limits and on when to poll, and the architecture map lists the new files. These are guards on the text (a person reads it), each broken by reverting its line.
// The 0.2.41 release-notes test was removed on Dec 10, 2026: docs/RELEASE.md moved out of the release root.
import { expect, test } from "bun:test";
import { nextStep } from "../src/fork.ts";

const read = (p: string) =>
  Bun.file(new URL(`../${p}`, import.meta.url)).text();
const readme = await read("README.md");
const rules = await read("docs/FORK-TEST-RULES.md");
const system = await read("prompts/system.md");
const arch = await read("docs/ARCHITECTURE.md");
const template = await read("scene/terminal.template");

test("the README and the rules guide state the same test limits: 2 prompts by default, up to 50, $0.20 by default, more with the user's yes, no ceiling", () => {
  expect(readme).not.toContain("maximum of $2");
  expect(readme).not.toContain("up to two prompts");
  expect(readme).toContain("2 by default, up to 50 on request");
  expect(readme).toContain("with no ceiling");
  expect(rules).toContain(
    "2 by default, up to 50; $0.20 by default, more needs the user's yes",
  );
  expect(rules).not.toContain("at most $0.20");
  expect(rules).not.toContain("up to two change prompts");
});

test("polling: the prompt, the rules and the next steps agree: never poll unless a result's next says to, a test once after its deadline", () => {
  expect(system).toContain("follow each result's `next`"); // the full polling rule moved into the rules Q gets with its first q.fork result (Dec 4, 2026)
  expect(rules).toContain(
    "never poll `sessionList`, `testStatus` or `status` unless a result's `next` says to.",
  );
  expect(rules).toContain("except when a result's `next` says to poll");
  expect(rules).toContain(
    "poll `testStatus` once, after the test deadline (as `next` says)",
  );
  expect(nextStep("test", { pending: true })).toContain(
    "once, after the test deadline",
  );
  expect(nextStep("sessionSend", { pending: true })).toContain(
    "Poll sessionList",
  );
});

test("the architecture file map lists the cache, download, retry, help, target, relay and isolation files", () => {
  for (const f of [
    "bundle-cache",
    "agent-download",
    "model-auth-retry",
    "help-topics",
    "fork-target",
    "fork-relay",
    "fork-isolation",
  ])
    expect(arch).toContain(`](../src/${f}.ts)`);
});

test("the fork popup's shadow uses the theme's ink, not a hard-coded colour", () => {
  expect(template).not.toContain("#26394b20"); // (#26394b itself is the default ink)
  expect(template).toContain(
    "box-shadow:0 12px 36px color-mix(in srgb,var(--ink) 12%,transparent)",
  );
});
