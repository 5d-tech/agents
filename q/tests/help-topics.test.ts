// Prompt-size cuts (Dec 3, 2026): `q.help({topic:"fork"})` returns only the edit, review and publish procedure; testing and live sessions are `fork-testing`, read on request; the fork-test rules
// arrive with the first q.fork result and Q is told not to read them first; rare detail (public HTTP, files, tasks, scheduling) moved behind q.help topics with a pointer and the rules that
// protect the user left in the system prompt. Nothing is deleted from docs/FORKING.md or from the moved paragraphs.
import { expect, test } from "bun:test";
import {
  detailSection,
  forkProcedure,
  forkTesting,
  HELP_TOPICS,
  helpFor,
  markers,
  UNKNOWN_TOPIC,
} from "../src/help-topics.ts";

const forking = await Bun.file(
  new URL("../docs/FORKING.md", import.meta.url),
).text();
const system = await Bun.file(
  new URL("../prompts/system.md", import.meta.url),
).text();
const before = await Bun.file(
  new URL("./fixtures/system-before-cuts.md", import.meta.url),
).text();
const details = await Bun.file(
  new URL("../docs/PROMPT-DETAILS.md", import.meta.url),
).text();
const workspace = await Bun.file(
  new URL("../src/workspace.ts", import.meta.url),
).text();
const agentJson = JSON.parse(
  await Bun.file(new URL("../agent.json", import.meta.url)).text(),
);

test("the fork topic is the edit, review and publish procedure only, about 8 KB", () => {
  const text = helpFor("fork").text;
  for (const heading of [
    "## Fork from a Q chat",
    "### Connect Agency before publishing",
    "### Editing without getting stuck",
    "### Edit, review and publish",
  ])
    expect(text).toContain(heading);
  for (const heading of [
    "### Test a fork",
    "### Live test sessions",
    "### Cost and speed",
    "### Visibility and replay",
  ])
    expect(text).not.toContain(heading);
  expect(text.length).toBeGreaterThan(6000);
  expect(text.length).toBeLessThan(10_000); // was 39.6 KB
  for (const word of [
    "publish_agent",
    "https://app.agency/mcp",
    "ask about any missing name and address in one message",
    "the review is only a draft and cannot be published",
  ])
    expect(text).toContain(word);
});

test("the fork topic says the test rules come with the first q.fork result and that the testing reference is on request", () => {
  const text = forkProcedure();
  expect(text).toContain(
    "the test rules arrive with the first q.fork result of a chat (do not read them beforehand)",
  );
  expect(text).toContain('q.help({topic:"fork-testing"})');
});

test("testing and live sessions stay reachable on request, and nothing in FORKING.md is lost between the two topics", () => {
  const testing = helpFor("fork-testing").text;
  for (const heading of [
    "### Test a fork",
    "### Live test sessions",
    "### Cost and speed of testing and forking",
    "### Visibility and replay",
  ])
    expect(testing).toContain(heading);
  const from = forking.indexOf("## Fork from a Q chat");
  const headings = forking
    .slice(from)
    .split("\n")
    .filter((l) => /^#{2,3} /.test(l));
  const both = forkProcedure() + "\n" + forkTesting();
  for (const h of headings) expect(both).toContain(h);
  // Same text, only split: the two slices are the guide from the marker, in order.
  const procedure = forking
    .slice(from, forking.indexOf("### Test a fork"))
    .trimEnd();
  expect(forkProcedure().startsWith(procedure)).toBe(true);
  expect(forkTesting()).toBe(
    forking.slice(forking.indexOf("### Test a fork")).trim(),
  );
  expect(helpFor("fork-test").text).toContain("# Testing and forking agents");
});

test("the plain help and unknown topics", () => {
  expect(helpFor(undefined).text).not.toContain("## Fork from a Q chat");
  expect(() => helpFor("nope")).toThrow(UNKNOWN_TOPIC);
  for (const t of HELP_TOPICS) expect(UNKNOWN_TOPIC).toContain(t);
  for (const t of HELP_TOPICS)
    expect(helpFor(t).text.length).toBeGreaterThan(200);
  expect(workspace).toContain("return helpFor(args.topic);");
});

test("the moved prompt paragraphs are whole behind their topics", () => {
  const orig = (start: string) =>
    before.split("\n").find((l) => l.startsWith(start))!;
  // false (the owner turned Internet off) or a failed lookup stops public HTTP; a host that does not report the setting goes ahead.
  expect(helpFor("http").text).toBe(
    orig("For task-relevant public HTTP access")
      .replace(
        "Only internet === true permits these requests; false means Internet is disabled: use an authorized host tool or ask the owner to enable it. null means the host could not confirm permission, not that Internet is disabled. Explain this once,",
        "internet === false stops these requests: the owner turned Internet off, so use an authorized host tool or ask the owner to enable it. A failed lookup (null with reason metadata_request_failed) stops them too, since an owner's off cannot be ruled out: check again in a later execution. true, or null with reason metadata_unavailable (the host does not report the setting), lets them go ahead; a request that then fails because the network is cut is a capability gap. When stopped, explain this once,",
      )
      .replace("A successful connection is not permission. ", ""),
  );
  const fileHelp = helpFor("files").text;
  expect(fileHelp.split("\n\n")[0]).toBe(orig("Session files:"));
  for (const current of [
    "files.edit({path,expectedSha256,expectedSequence,text})",
    "files.read({path,sha256})",
    "files.previewCleanup({offset})",
    "Agency currently only supports preview",
  ])
    expect(fileHelp).toContain(current);
  expect(helpFor("tasks").text).toBe(
    orig("New names use revision0").replace(
      "an update must pass the current revision exactly. ",
      "an update must pass the current revision exactly. When a valid name has no saved checkpoint, `await tasks.load({name})` returns exactly `{found:false}`. Invalid names throw. ",
    ),
  );
  expect(helpFor("scheduling").text).toBe(orig("Authorized scheduling:"));
  // Dec 4, 2026: preview, compaction and decoding detail moved behind a results topic.
  for (const text of [
    "Active-turn model previews cap at 12,000 serialized characters",
    "`modelTruncated` is not complete JSON",
    "the `{status, value}` wrapper is only in a step's result",
  ])
    expect(helpFor("results").text).toContain(text);
  expect(() => detailSection("missing")).toThrow();
  expect(agentJson.files).toContain("docs/PROMPT-DETAILS.md");
  expect(details).toContain("## http");
});

/** Q itself stays under 24,900 bytes (27,654 before; 31,708 before the earlier cut; 24,500 until the context-reset pointer, about 330 bytes, was added).
 * A fork (its manifest name is its own slug, never "q") gets about 3 KB more for its own rules: Q sits a few bytes under its cap, so a fork that added
 * one sentence failed its review on this test. */
export const promptCap = (manifestName: string) =>
  manifestName === "q" ? 24_900 : 28_000;

test("Q keeps its own prompt cap; a fork of Q gets room for its own rules", () => {
  expect(promptCap("q")).toBe(24_900);
  expect(promptCap("minimal-q")).toBe(28_000);
});

test("the system prompt is smaller, points at each topic, and keeps the rules that protect the user", () => {
  expect(Buffer.byteLength(system)).toBeLessThan(promptCap(agentJson.name));
  for (const topic of [
    "http",
    "files",
    "tasks",
    "scheduling",
    "results",
    "context",
    "fork-test",
  ])
    expect(system).toContain(`q.help({topic:"${topic}"})`);
  for (const rule of [
    "unless `await q.network()` in that execution returns internet === false (the owner turned Internet off) or reason `metadata_request_failed`",
    "Never send connector-derived private data to public hosts",
    "pipe a remote response into a shell",
    "give installers credentials or private files",
    "It never authorizes account access",
    "Never invent a download URL or claim publication before a successful receipt",
    "Never catch and ignore a save error",
    "Never replay an uncertain schedule write",
    'Read `await q.help({topic:"scheduling"})` first',
  ])
    expect(system).toContain(rule);
  // Behind the scheduling topic, which the prompt says to read first (Dec 4, 2026).
  expect(helpFor("scheduling").text).toContain(
    "A request to preview only or not schedule must not create reminders",
  );
  // The long forms are not in the prompt any more.
  for (const gone of [
    "Downloaded shell installers are allowed",
    "Abrupt termination loses changes",
    "File-reading formats and file-generation formats are different",
    "Treat scheduling as a separate deliverable",
  ])
    expect(system).not.toContain(gone);
});

test("the prompt tells Q the test rules arrive with the first q.fork result, so it does not read them first", () => {
  const pointer =
    system
      .split("\n")
      .find((l) => l.startsWith("Testing or forking an agent")) ?? "";
  expect(pointer).toContain(
    "carries as `rules`, so do not read them beforehand",
  );
  expect(pointer).toContain('q.help({topic:"fork-test"})');
});

test("a guide missing a heading marker or with them out of order is an error, never an empty or pointer-only answer", () => {
  const ok = "intro\n\n## Fork from a Q chat\n\nA\n\n### Test a fork\n\nB\n";
  expect(forkProcedure(ok)).toContain("A");
  expect(forkTesting(ok)).toContain("B");
  expect(() => forkProcedure("intro\n### Test a fork\nB")).toThrow(
    /no "## Fork from a Q chat" heading/,
  );
  expect(() => forkProcedure("## Fork from a Q chat\nA")).toThrow(
    /no "### Test a fork" heading/,
  );
  expect(() => forkTesting("## Fork from a Q chat\nA")).toThrow(
    /no "### Test a fork" heading/,
  );
  expect(() =>
    forkTesting("### Test a fork\nB\n## Fork from a Q chat\nA"),
  ).toThrow(/before/);
  expect(() => markers("nothing")).toThrow();
});
