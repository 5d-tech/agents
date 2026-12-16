// The fast lane: Big Mama's gossip, written by the `fast` model alias while
// the `default` model does the real work. It is plain harness code, not an
// agent loop: at most one news search (cached) and one short completion per
// line, so a line is ready in a second or two.
//
// Two ways in:
// - alongside(): during a recipe turn, a few lines are pushed to the scene
//   while the main model is still thinking (`gossip` custom events).
// - idle(): the scene sent `gossip` scene input because the kitchen went
//   quiet; this answers it without the main model at all.

import {
  firstChoice,
  isRecord,
  type ModelAccess,
  postChatCompletion,
  type RuntimeTools,
  readString,
  withModelAlias,
} from "@5d-tech/agent-core";
import type { SceneSlot } from "@portal-protocol/core/pi";
import type {
  CustomTurnContext,
  TurnOutputContext,
} from "@portal-protocol/core/v1";
import { parseJsonText } from "@portal-protocol/core/v1";

/** How long news stays fresh before we search again. */
const NEWS_TTL_MS = 20 * 60_000;
/** Pause after a recipe turn starts before the first line (short turns
 * finish before she ever needs to fill the silence). */
const FIRST_LINE_AFTER_MS = 5_000;
/** Pause between lines during one turn. */
const BETWEEN_LINES_MS = 18_000;
/** At most this many lines in one turn. */
const MAX_LINES_PER_TURN = 3;
const COMPLETION_TIMEOUT_MS = 15_000;
const SEARCH_TIMEOUT_MS = 12_000;

/** A line shorter than this is a cut-off answer, not gossip. */
const MIN_LINE_CHARS = 30;

/** Search topics, rotated so the gossip doesn't keep circling one story. */
const TOPICS = [
  "funny food news",
  "quirky restaurant news",
  "viral recipe trend",
  "cooking world record",
  "odd food festival news",
  "celebrity chef cooking news",
  "food science discovery",
];

/** When the fast lane can't reach a model, she still has something to say. */
const HOUSE_LINES = [
  "Between us, the basil and the oregano are *not* speaking this week.",
  "My neighbour swears by ketchup on eggs. I pray for her daily.",
  "Don’t tell the garlic, but I’m using two extra cloves.",
  "This pan has seen things, honey. Wonderful, buttery things.",
  "Psst… the onions are crying again. Drama queens.",
];

type Story = { title: string; excerpt: string };

export type GossipOptions = {
  /** Model access for the `default` alias; the fast alias is derived. */
  access: ModelAccess | undefined;
  /** The runtime's tools (web_search), when there is a runtime. */
  runtimeTools: RuntimeTools | undefined;
  /** The gossip lane's instructions (SOUL voice + kitchen-gossip skill). */
  prompt: string;
  /** Overrides the pacing (tests). */
  timing?: { firstMs?: number; betweenMs?: number };
};

export class GossipLane {
  private fast: ModelAccess | undefined;
  private fallback: ModelAccess | undefined;
  private news: { at: number; stories: Story[] } | undefined;
  private newsRequest: Promise<Story[]> | undefined;
  private told = new Set<string>();
  private topic = Math.floor(Math.random() * TOPICS.length);

  constructor(private options: GossipOptions) {
    this.fallback = options.access;
    try {
      this.fast = options.access
        ? withModelAlias(options.access, "fast")
        : undefined;
    } catch {
      // Off-platform with no `fast` model listed: the default model writes it.
      this.fast = undefined;
    }
  }

  /**
   * Runs alongside a recipe turn: after a few seconds, and every so often
   * after that, pushes a gossip line into the scene. Returns the stop
   * function the harness calls as the turn ends.
   */
  alongside(ctx: TurnOutputContext, slot: SceneSlot): () => void {
    // Only for the person's own messages (not scene input) with a scene up.
    if (!slot.sceneId || ctx.signal.aborted) {
      log(
        `cooking gossip skipped (${slot.sceneId ? "turn cancelled" : "no scene"})`,
      );
      return () => {};
    }
    const t0 = performance.now();
    const stop = new AbortController();
    const signal = AbortSignal.any([stop.signal, ctx.signal]);
    void (async () => {
      // Start writing the next line straight away, so it is ready the
      // moment it is due rather than a model call later.
      let next = this.line("cooking", signal);
      await sleep(this.options.timing?.firstMs ?? FIRST_LINE_AFTER_MS, signal);
      for (let n = 0; n < MAX_LINES_PER_TURN && !signal.aborted; n++) {
        const text = await next;
        next = this.line("cooking", signal);
        const sceneId = slot.sceneId;
        if (signal.aborted || !sceneId) {
          log(
            `cooking gossip ${n + 1} dropped: the turn ended first (${Math.round(performance.now() - t0)} ms in)`,
          );
          return;
        }
        log(
          `cooking gossip ${n + 1} sent ${Math.round(performance.now() - t0)} ms into the turn`,
        );
        try {
          ctx.custom(sceneId, "gossip", { text, lane: "cooking" });
        } catch {
          return; // the turn closed in the meantime
        }
        await sleep(this.options.timing?.betweenMs ?? BETWEEN_LINES_MS, signal);
      }
    })().catch(() => {});
    return () => stop.abort();
  }

  /** Answers the scene's `gossip` input with one line, without the main model. */
  async idle(ctx: CustomTurnContext, slot: SceneSlot): Promise<void> {
    const tool = ctx.toolCall("kitchen_gossip", {}, "Dishing the gossip");
    tool.inProgress();
    const data = ctx.input.data;
    const lastDish = isRecord(data) ? readString(data.lastDish) : undefined;
    const text = await this.line("idle", ctx.signal, lastDish);
    const sceneId = slot.sceneId;
    if (!sceneId) {
      tool.fail({ reason: "no scene is installed" });
      return;
    }
    ctx.custom(sceneId, "gossip", { text, lane: "idle" });
    tool.complete({ text }, [{ type: "text", text }]);
  }

  /** Fetches news in the background so the first line comes quickly. */
  warm(): void {
    void this.freshNews(AbortSignal.timeout(SEARCH_TIMEOUT_MS)).catch(() => {});
  }

  /** One line of gossip in Big Mama's voice. Never throws. */
  async line(
    mode: "cooking" | "idle",
    signal: AbortSignal,
    lastDish?: string,
  ): Promise<string> {
    const stories = await this.freshNews(signal).catch((): Story[] => []);
    const unseen = stories.filter((s) => !this.told.has(s.title));
    const story = (unseen.length ? unseen : stories)[
      Math.floor(
        Math.random() * Math.max(1, (unseen.length ? unseen : stories).length),
      )
    ];
    if (story) this.told.add(story.title);
    const ask = [
      mode === "cooking"
        ? "You're in the middle of cooking someone's dinner. Toss over one bit of gossip while the pan heats. Don't mention the cooking, the order or how it's going: the kitchen shows that."
        : "The kitchen has gone quiet. Fill the silence with one bit of gossip.",
      story
        ? `The story (stick to what it says):\n${story.title}\n${story.excerpt}`
        : "No news today: share a playful, made-up kitchen thought instead.",
      lastDish ? `You last cooked: ${lastDish}. You may tie it in.` : "",
      "Reply with 1 short sentence plus a quick quip, under 140 characters, plain text with at most one **bold** word. No questions for the person.",
    ]
      .filter(Boolean)
      .join("\n\n");
    const t0 = performance.now();
    for (const access of [this.fast, this.fallback]) {
      if (!access || signal.aborted) continue;
      try {
        const body = await postChatCompletion(
          access,
          {
            messages: [
              { role: "system", content: this.options.prompt },
              { role: "user", content: ask },
            ],
            // Room for a model that thinks before it writes, but not for long.
            max_tokens: 600,
            reasoning_effort: "low",
            temperature: 0.9,
          },
          { signal, timeoutMs: COMPLETION_TIMEOUT_MS },
        );
        const first = firstChoice(parseJsonText(body));
        const text = clean(readString(first?.message.content) ?? "");
        // A cut-off or near-empty answer ("Psst…") falls through to the next model.
        const finish = readString(first?.choice.finish_reason);
        if (text.length >= MIN_LINE_CHARS && finish !== "length") {
          log(
            `${mode} line from ${access.model} in ${Math.round(performance.now() - t0)} ms (news: ${story ? "yes" : "no"})`,
          );
          return text;
        }
        log(
          `${mode} line from ${access.model} rejected (${text.length} chars, finish ${finish ?? "?"})`,
        );
      } catch (error) {
        // A turn that ended is not a failure: there is nothing left to say.
        if (signal.aborted) break;
        // The fast alias may be unavailable (optional); try the next one.
        log(
          `${mode} line from ${access.model} failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    return HOUSE_LINES[Math.floor(Math.random() * HOUSE_LINES.length)];
  }

  /** A handful of current, light stories from web_search, cached for a while. */
  private async freshNews(signal: AbortSignal): Promise<Story[]> {
    const tools = this.options.runtimeTools;
    if (!tools) return [];
    if (this.news && Date.now() - this.news.at < NEWS_TTL_MS)
      return this.news.stories;
    // One search at a time, shared by everyone who asks meanwhile.
    this.newsRequest ??= (async () => {
      const query = TOPICS[this.topic++ % TOPICS.length];
      const since = new Date(Date.now() - 14 * 86_400_000)
        .toISOString()
        .slice(0, 10);
      const outcome = await tools.callTool(
        "web_search",
        { query, max_results: 6, published_after: since },
        AbortSignal.any([signal, AbortSignal.timeout(SEARCH_TIMEOUT_MS)]),
      );
      const stories =
        outcome.isError || outcome.awaitingApproval
          ? []
          : parseStories(outcome.text);
      log(
        `news: ${stories.length} stories${outcome.awaitingApproval ? " (search awaits approval)" : outcome.isError ? " (search failed)" : ""}`,
      );
      this.news = { at: Date.now(), stories };
      return stories;
    })().finally(() => {
      this.newsRequest = undefined;
    });
    return this.newsRequest;
  }
}

/**
 * web_search answers as numbered results: `1. "Title" — url (date)` and a
 * few lines of excerpt. Keep the title and the first bit of excerpt.
 */
export function parseStories(text: string): Story[] {
  const stories: Story[] = [];
  let current: Story | undefined;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    const head = /^\d+\.\s+"(.+?)"/.exec(line);
    if (head) {
      current = { title: head[1].slice(0, 200), excerpt: "" };
      stories.push(current);
    } else if (current && line && current.excerpt.length < 400) {
      current.excerpt = `${current.excerpt} ${line}`.trim().slice(0, 400);
    }
  }
  return stories.slice(0, 8);
}

/** Trims quotes and stray whitespace a model sometimes wraps a line in. */
function clean(text: string): string {
  return text
    .replace(/^["“'\s]+|["”'\s]+$/g, "")
    .replace(/\s+/g, " ")
    .slice(0, 300);
}

/** Timings and outcomes only; never prompts, text or credentials. */
function log(message: string): void {
  console.error(`fridge-forge: ${message}`);
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const t = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        resolve();
      },
      { once: true },
    );
  });
}
