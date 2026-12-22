// The globe's facts while it searches: while the panel's information loads,
// the globe tells facts about the place that the model knows from memory,
// like the tips on a video game's loading screen. The search isn't the model: it's Wikipedia and Agency's web
// search, with the model called for small jobs along the way. So the facts
// are one more call to the model, made at once and alongside the rest; as it
// answers, they go to the scene's card (stage/expanse/tip.js) one at a time,
// each held long enough to read, until the place is ready.

import type { Op, PartIO } from "../../part.ts";

/** At most this many facts. */
const MOST = 8;

export const FACTS_TASK = (place: string) =>
  [
    `You are a globe that knows the world. Someone asked about ${place}, and while you look it up for them, you tell them a few things you already know.`,
    `Write ${MOST} short, surprising facts about ${place}: its history, people, food, nature, buildings, records, customs and famous firsts. Mix them up.`,
    "Each one sentence, under 140 characters, in plain words anyone would follow. Only facts you are sure are true; leave out exact numbers and dates unless you are certain.",
    `Reply with exactly ${MOST} lines, each starting "FACT: ", and nothing else.`,
  ].join("\n");

export const SPOT_FACTS_TASK = (lat: number, lon: number, where: string) =>
  [
    `You are a globe that knows the world. Someone just picked a spot on you at latitude ${lat.toFixed(3)}, longitude ${lon.toFixed(3)}, in ${where}, and while you look it up for them, you tell them a few things you already know.`,
    `Write ${MOST} short facts that are true of it, from what you know: ${where} and the wider landscape it's in, its climate and seasons, the wildlife of the region, well-known places nearest to it, and things about the coordinates themselves (what else lies on the same latitude or longitude, its hemisphere, how long its days get, its time zone).`,
    "You don't know exactly what's at the spot itself, so say nothing about it unless you are sure; talk about the region instead.",
    "Each one sentence, under 140 characters, in plain words anyone would follow. Only facts you are sure are true.",
    `Reply with exactly ${MOST} lines, each starting "FACT: ", and nothing else.`,
  ].join("\n");

/** The facts in the model's reply: lines that start "FACT:". */
export function factsFromReply(reply: string | undefined): string[] {
  const out: string[] = [];
  for (const line of (reply ?? "").split("\n")) {
    const m = line.match(/^\s*(?:[-*•]\s*|\d+[.)]\s*)?FACT\s*:\s*(.+)$/i);
    if (!m) continue;
    const v = m[1]
      .trim()
      .replace(/^"(.*)"$/, "$1")
      .trim();
    if (v.length < 20 || v.length > 200 || out.includes(v)) continue;
    out.push(v);
    if (out.length >= MOST) break;
  }
  return out;
}

/** How long a fact stays: long enough to read, a bit more for a long one. */
export const holdMs = (fact: string) =>
  Math.min(11_000, Math.max(6_000, 3_500 + fact.length * 45));

export type Facts = {
  /** Stops them, and the ops that take the card away (none if it never came). */
  end(): Op[];
  /** Up to `n` of them for the panel's "Did you know": the ones not
   * shown on the card first. Empty if the model hasn't answered. */
  rest(n: number): string[];
};

export type FactsTiming = {
  /** The first fact no sooner than this after the start, once the orbit is
   * under way. */
  firstMs: number;
  /** How long each is held. */
  hold: (fact: string) => number;
  /** No new facts after this long. */
  untilMs: number;
};

const TIMING: FactsTiming = { firstMs: 3_000, hold: holdMs, untilMs: 90_000 };

/**
 * Asks the model for facts (`task`, about `input`) at once, and sends them
 * to the scene one at a time as they're due, until `end()`.
 */
export function startFacts(
  io: PartIO,
  task: string,
  input: string,
  timing: Partial<FactsTiming> = {},
): Facts {
  const t = { ...TIMING, ...timing };
  const t0 = performance.now();
  const log = (line: string) => console.error(`welcome: ${line}`);
  let ended = false;
  let shown = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let facts: string[] = [];

  const next = () => {
    timer = undefined;
    if (ended || io.ctx.signal.aborted || performance.now() - t0 > t.untilMs)
      return;
    const fact = facts[shown];
    if (!fact) return;
    shown++;
    io.send([{ ops: [{ op: "globe.tip", text: fact }] }]);
    if (shown < facts.length) timer = setTimeout(next, t.hold(fact));
  };

  io.ask(task, input, { timeoutMs: 15_000 }).then((reply) => {
    facts = factsFromReply(reply);
    log(
      `facts: ${facts.length} in ${Math.round(performance.now() - t0)} ms${ended ? " (too late)" : ""}`,
    );
    if (ended || !facts.length) return;
    timer = setTimeout(next, Math.max(0, t.firstMs - (performance.now() - t0)));
  });

  return {
    end() {
      ended = true;
      if (timer) clearTimeout(timer);
      timer = undefined;
      return shown ? [{ op: "globe.tip" }] : [];
    },
    rest: (n) => [...facts.slice(shown), ...facts.slice(0, shown)].slice(0, n),
  };
}
