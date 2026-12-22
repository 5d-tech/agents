// More in the panel than the place's introduction, its history among it, so
// a place with little written about it doesn't feel underwhelming:
// - "History": Wikipedia's history section (else its intro), told by the
//   model in a few sentences, from that text alone;
// - "Worth knowing": surprising things about it from the web (finds.ts);
// - "Did you know": with no web finds in time, the facts the globe knew
//   while it searched (facts.ts), the ones not yet shown first.

import type { Op, Outcome, PartIO } from "../../part.ts";
import {
  FINDS_TASK,
  type Find,
  findChoices,
  findsFromReply,
  findsQueries,
  searchFinds,
} from "../../place/finds.ts";
import {
  choices,
  type Live,
  liveAccess,
  PICK_TASK,
  picked,
  searchListing,
  searchPlace,
} from "../../place/live.ts";
import {
  gateRuntime,
  openWeb,
  type WebAccess,
} from "../../place/search-gate.ts";

/** What the globe says before it asks to search the web, the one time the
 * run doesn't hold the grant yet (the host's approval follows it). */
export const ASK_LINE = (name: string) =>
  `Mind if I search the web to learn more about ${name}?`;

/** Where the ask is said: at the top, as Agency's approval box rises over
 * the bottom of the scene and, on a small screen, would cover it. Once
 * they've answered, the globe's lines go back to the bottom. */
const ASK_AT_TOP: Op = { op: "captions", at: "top" };
const BACK_DOWN: Op = { op: "captions", at: "bottom" };

/** Whether the globe may search the web for `subject`, asking the owner
 * once if it must (search-gate.ts). `name` is what the globe calls it. */
export function startWeb(
  io: PartIO,
  name: string,
  subject: string,
  log: (line: string) => void,
): Promise<WebAccess> {
  const access = liveAccess();
  if (!access) return Promise.resolve({ state: "none", asked: false });
  const ctx = io.ctx;
  let asked = false;
  const rt = gateRuntime(access, (signal) =>
    searchListing(access, fetch, signal),
  );
  return openWeb(
    access.bearer,
    {
      signal: ctx.signal,
      toolCall: (tool, input, title) => ctx.toolCall(tool, input, title),
      unblock: (id, outcome, result) => {
        ctx.unblock(id, outcome, result);
      },
      waitForRecheck: (id, ms) => ctx.waitForRecheck(id, ms),
      say: (line) => {
        asked = true;
        io.send([{ ops: [ASK_AT_TOP] }, { say: line }]);
      },
    },
    rt,
    findsQueries(subject)[0],
    ASK_LINE(name),
    log,
  )
    .catch((e): WebAccess => {
      log(`web: ${e instanceof Error ? e.message : String(e)}`);
      return { state: "none", asked: false };
    })
    .finally(() => {
      if (asked && !ctx.signal.aborted) io.send([{ ops: [BACK_DOWN] }]);
    });
}

/** What a promise gave, or LATE if it didn't by the deadline. */
export const LATE = Symbol("late");

/** Waits for `p` until `t0` (performance.now()) plus `s` seconds, whichever's sooner. */
export function byDeadline<T>(
  p: Promise<T>,
  t0: number,
  s: number,
): Promise<T | typeof LATE> {
  const left = Math.max(0, s * 1000 - (performance.now() - t0));
  return Promise.race([
    p,
    new Promise<typeof LATE>((r) => setTimeout(() => r(LATE), left)),
  ]);
}

/** Searches the web for things worth knowing about `subject`, and has the
 * model pick and say them. Empty without web search, or if none fit. */
export async function startFinds(
  io: PartIO,
  subject: string,
  log: (line: string) => void,
  web?: Promise<WebAccess>,
): Promise<Find[]> {
  try {
    const found = await searchFinds(subject, { log, web });
    if (!found?.length) return [];
    const finds = findsFromReply(
      await io.ask(FINDS_TASK(subject), findChoices(found), {
        timeoutMs: 12_000,
      }),
      found,
    );
    log(`finds: showing ${finds.length}`);
    return finds;
  } catch {
    return [];
  }
}
/** What's happening there now (live.ts): searched, and the model's picks.
 * Undefined without web search, or if nothing fit. `name` is what the model
 * is told it's about; `subject` what's searched. */
export async function startLive(
  io: PartIO,
  name: string,
  subject: string,
  log: (line: string) => void,
  web?: Promise<WebAccess>,
): Promise<Live | undefined> {
  try {
    const found = await searchPlace(subject, { log, web });
    if (
      !found ||
      (!found.events.length && !found.news.length && !found.recent.length)
    )
      return undefined;
    const live = picked(
      await io.line(PICK_TASK(name, new Date()), choices(found)),
      found,
    );
    log(
      `live: showing ${live.events.length} events, ${live.news.length} good news, ${live.recent.length} recent news`,
    );
    return live.events.length || live.news.length || live.recent.length
      ? live
      : undefined;
  } catch {
    return undefined;
  }
}

/** The panel's live section (the globe says nothing about it: its one line
 * is "Here is what I found!"). */
export const liveOutcome = (live: Live): Outcome => [
  { ops: [{ op: "panel.live", ...live }] },
];

/** The model's task for the panel's "History". */
export const HISTORY_TASK = (name: string, from: "history" | "intro") =>
  [
    `This is ${from === "history" ? "the history section" : "the introduction"} of Wikipedia's article on ${name}.`,
    `Tell the history of ${name} for a panel beside a globe: 3 or 4 sentences, from its beginnings to now, its most interesting turns. Plain, warm and curious; no lists, no dates you aren't given.`,
    `Use only what the text says. Reply with only the paragraph, or NONE if the text says nothing about its past.`,
  ].join("\n");

/** The paragraph in the model's reply, if it wrote one. */
export function historyFromReply(
  reply: string | undefined,
): string | undefined {
  const s = (reply ?? "")
    .trim()
    .replace(/^history\s*:\s*/i, "")
    .replace(/^"(.*)"$/s, "$1")
    .trim();
  if (!s || /^none\b/i.test(s) || s.length < 80) return undefined;
  return s.length > 1000 ? `${s.slice(0, 1000).replace(/\s+\S*$/, "")}…` : s;
}

/** The panel's "History" for a place: from its history section, else its
 * intro; undefined with neither, or if the model writes none. */
export async function writeHistory(
  io: PartIO,
  name: string,
  history: string,
  intro: string[],
): Promise<string | undefined> {
  const from = history ? "history" : "intro";
  const text = history || intro.join("\n\n");
  if (text.length < 120) return undefined;
  return historyFromReply(
    await io.ask(HISTORY_TASK(name, from), text, { timeoutMs: 12_000 }),
  );
}

export type { Find };
