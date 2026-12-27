// A label and search terms for an ended turn, written by code from the turn's own prompt, answer and tool names. A turn the memory model has
// summarized carries the model's archive label; every other older turn (left uncovered by the synchronous bound, or covered by the no-model pointer
// brief) had none, so `results.list({query})` could not find it by topic and the model had only its call ids. Derived text, never a fact or a permission.

import type { AgentEvent, ContentBlock } from "@portal-protocol/core/v1";
import { LOCAL_TITLE } from "./local-records.ts";
import { isString } from "./runtime-value.ts";

const STOP = new Set(
  "this that with from have what when which will your about there their would could should into than then them they been were also some more only other just like make made need want please does done each over after before here where while these those because".split(
    " ",
  ),
);
const MAX_TERMS = 8,
  MAX_TERM_CHARS = 48,
  MAX_LABEL_CHARS = 120,
  LABEL_PROMPT_CHARS = 90;

export interface TurnDigest {
  label: string;
  terms: string[];
}

const textOf = (content: readonly ContentBlock[]): string =>
  Array.isArray(content)
    ? content
        .map((b) => (b?.type === "text" ? String(b.text ?? "") : ""))
        .join(" ")
    : "";

export function turnDigest(events: readonly AgentEvent[]): TurnDigest {
  let prompt = "",
    answers = "";
  const tools = new Set<string>();
  for (const e of events) {
    const p = e.payload;
    if (p.type === "echoCommand" && p.command.type === "prompt" && !prompt)
      prompt = textOf(p.command.content);
    else if (p.type === "messageEnd") answers += ` ${textOf(p.content)}`;
    else if (
      p.type === "toolCall" &&
      isString(p.toolName) &&
      !p.title?.startsWith(LOCAL_TITLE)
    )
      tools.add(p.toolName);
  }
  const flat = (t: string) => t.replace(/\s+/g, " ").trim();
  const head = flat(prompt).slice(0, LABEL_PROMPT_CHARS);
  // The prompt's words count double: the user's own words are what a later question reuses.
  const counts = new Map<string, number>();
  for (const [text, weight] of [
    [prompt, 2],
    [answers, 1],
  ] as const)
    for (const word of text.toLowerCase().match(/[a-z0-9][a-z0-9_.-]{3,47}/g) ??
      [])
      if (!STOP.has(word)) counts.set(word, (counts.get(word) ?? 0) + weight);
  const ranked = [...counts].sort((a, b) => b[1] - a[1]).map(([w]) => w);
  const terms = [
    ...new Set([
      ...ranked.slice(0, MAX_TERMS - Math.min(2, tools.size)),
      ...[...tools].slice(0, 2).map((t) => t.toLowerCase()),
    ]),
  ]
    .slice(0, MAX_TERMS)
    .map((t) => t.slice(0, MAX_TERM_CHARS));
  return {
    label: (head ? `Turn: ${head}` : "Turn without a text prompt").slice(
      0,
      MAX_LABEL_CHARS,
    ),
    terms,
  };
}
