import type { JsonValue } from "@portal-protocol/core/v1";
// What `q.help({topic})` returns. The fork guide is split so a fork-and-edit turn reads only the edit, review and publish sections (a real fork turn read all 39.6 KB of them, and the text
// rode every later request); testing and the developer sections are separate topics read on request. Nothing is deleted from docs/FORKING.md: only what each topic returns changes.

import forkTestRules from "../docs/FORK-TEST-RULES.md" with { type: "text" };
import guide from "../docs/FORKING.md" with { type: "text" };
import details from "../docs/PROMPT-DETAILS.md" with { type: "text" };

const FORK_START = "## Fork from a Q chat";
const TESTING_START = "### Test a fork";
export const HELP_TOPICS = [
  "fork",
  "fork-test",
  "fork-testing",
  "http",
  "files",
  "tasks",
  "scheduling",
  "context",
  "results",
] as const;
export const UNKNOWN_TOPIC = `Unknown help topic; use q.help() or q.help({topic}) with one of: ${HELP_TOPICS.join(", ")}`;

/** One `## name` section of docs/PROMPT-DETAILS.md. */
export function detailSection(name: string, text = details): string {
  const at = text.indexOf(`\n## ${name}\n`);
  if (at < 0) throw Error(`No detail section ${name}`);
  const from = text.indexOf("\n", at + 1) + 1; // after the heading line
  const next = text.indexOf("\n## ", from);
  return text.slice(from, next < 0 ? undefined : next).trim();
}

/** Where the guide's fork sections start and where its testing sections start. A missing or out-of-order heading is an error, never an empty or pointer-only answer. */
export function markers(text: string) {
  const start = text.indexOf(FORK_START);
  const end = text.indexOf(TESTING_START);
  if (start < 0)
    throw Error(
      `docs/FORKING.md has no "${FORK_START}" heading; q.help cannot split it`,
    );
  if (end < 0)
    throw Error(
      `docs/FORKING.md has no "${TESTING_START}" heading; q.help cannot split it`,
    );
  if (end < start)
    throw Error(
      `docs/FORKING.md has "${TESTING_START}" before "${FORK_START}"; q.help cannot split it`,
    );
  return { start, end };
}

/** The procedure for forking, editing, reviewing and publishing (up to the testing sections). */
export function forkProcedure(text = guide): string {
  const { start, end } = markers(text);
  return (
    text.slice(start, end).trimEnd() +
    '\n\nTesting a fork or another agent: the test rules arrive with the first q.fork result of a chat (do not read them beforehand); the long testing and live-session reference is q.help({topic:"fork-testing"}), read only when you need it.'
  );
}

/** The testing, live-session, cost, discard and replay sections. */
export function forkTesting(text = guide): string {
  return text.slice(markers(text).end).trim();
}

type HelpSection = {
  source: string;
  text: string;
};

export function helpFor(topic: JsonValue | undefined): HelpSection {
  if (topic === undefined) {
    const head = guide.slice(0, markers(guide).start).trimEnd();
    return {
      source: "docs/FORKING.md",
      text:
        head +
        '\n\nFor in-chat editing and publishing, call q.help({topic:"fork"}).',
    };
  }
  if (topic === "fork")
    return { source: "docs/FORKING.md", text: forkProcedure() };
  if (topic === "fork-testing")
    return { source: "docs/FORKING.md", text: forkTesting() };
  if (topic === "fork-test")
    return { source: "docs/FORK-TEST-RULES.md", text: forkTestRules };
  if (
    topic === "http" ||
    topic === "files" ||
    topic === "tasks" ||
    topic === "scheduling" ||
    topic === "context" ||
    topic === "results"
  )
    return { source: "docs/PROMPT-DETAILS.md", text: detailSection(topic) };
  throw Error(UNKNOWN_TOPIC);
}
