// Writes the memory's lines with a cheap model: the `summary` alias in
// agent.json (deepseek/deepseek-v4.1-flash), through the broker. One line
// summarizes one turn (a leaf), or merges two lines into one. Each line is
// at most 512 bytes; a longer answer is retried with its size shown, then
// cut. At most 8 calls run at once.

import {
  firstChoice,
  type ModelAccess,
  postChatCompletion,
  readString,
} from "@5d-tech/agent-core";
import { parseJsonText } from "@portal-protocol/core/v1";
import { bytesOf, cutBytes, type Entry, LINE_MAX_BYTES } from "./tree.ts";

/** Asks the model one question and returns its answer's text. */
export type Ask = (system: string, user: string) => Promise<string>;

/** How many times a line over 512 bytes is asked for again. */
const RETRIES = 5;
/** Calls that may run at once. */
const CONCURRENT = 8;
/** How long one call may take. */
const CALL_TIMEOUT_MS = 60_000;
/** The most of one entry's text the summarizer reads. */
const ENTRY_MAX_CHARS = 12_000;

const KEEP = `Keep what will matter later. The person's own words matter most: their orders, decisions, corrections, questions and reasons; quote them verbatim when you can. Keep names, numbers, dates and screen titles exactly. Write plain text on one line, no preamble, no markdown. At most ${LINE_MAX_BYTES} bytes.`;

const LEAF_SYSTEM = `You write one line of a long-term memory of a conversation between a person and morphy, an assistant that answers with interfaces it draws on a canvas. Summarize the turn below: what the person said or asked, and what morphy did and said. ${KEEP}`;

const MERGE_SYSTEM = `You merge two consecutive lines of a long-term memory of a conversation between a person and morphy, an assistant that answers with interfaces it draws on a canvas, into one line that covers both, in order. ${KEEP}`;

/** An `Ask` that calls the broker's chat completions. */
export function brokerAsk(access: ModelAccess): Ask {
  return async (system, user) => {
    const text = await postChatCompletion(
      access,
      {
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        max_tokens: 400,
        temperature: 0.2,
        // The summary model thinks by default, and on a long turn its
        // thinking takes all 400 tokens and leaves no answer.
        reasoning: { enabled: false },
      },
      // Each call has its own deadline; nothing else cancels it.
      { timeoutMs: CALL_TIMEOUT_MS, signal: new AbortController().signal },
    );
    const first = firstChoice(parseJsonText(text));
    const finish = readString(first?.choice.finish_reason);
    // A line cut at the token limit is half a line.
    if (finish === "length")
      throw new Error("the summary model ran out of tokens");
    const answer = readString(first?.message.content);
    if (answer === undefined)
      throw new Error(
        `the summary model gave no text (finish reason: ${finish ?? "none"})`,
      );
    return answer;
  };
}

/** Writes lines, at most 8 at a time. */
export class Summarizer {
  readonly #ask: Ask;
  #running = 0;
  readonly #waiting: (() => void)[] = [];

  constructor(ask: Ask) {
    this.#ask = ask;
  }

  /** One line for one turn. */
  leaf(entry: Entry): Promise<string> {
    const turn = [
      `Date: ${entry.at.slice(0, 16).replace("T", " ")}`,
      `The person: ${entry.user}`,
      `morphy replied: ${entry.reply}`,
      entry.did.length > 0 ? `morphy did: ${entry.did.join("; ")}` : "",
    ]
      .filter(Boolean)
      .join("\n")
      .slice(0, ENTRY_MAX_CHARS);
    return this.#line(LEAF_SYSTEM, turn);
  }

  /** One line for two consecutive lines. */
  merge(older: string, newer: string): Promise<string> {
    return this.#line(MERGE_SYSTEM, `Older:\n${older}\n\nNewer:\n${newer}`);
  }

  /** Asks for a line, again with its size shown while it is too long. */
  async #line(system: string, input: string): Promise<string> {
    await this.#slot();
    try {
      let answer = oneLine(await this.#ask(system, input));
      for (let retry = 0; retry < RETRIES; retry += 1) {
        const size = bytesOf(answer);
        if (size <= LINE_MAX_BYTES) return answer;
        answer = oneLine(
          await this.#ask(
            system,
            `${input}\n\nYour line was ${size} bytes:\n${answer}\n\nWrite it again in at most ${LINE_MAX_BYTES} bytes.`,
          ),
        );
      }
      return cutBytes(answer, LINE_MAX_BYTES);
    } finally {
      this.#release();
    }
  }

  /** Takes one of the 8 slots, waiting for one to be handed over. */
  async #slot(): Promise<void> {
    if (this.#running < CONCURRENT) {
      this.#running += 1;
      return;
    }
    // The slot is handed over by #release still counted, so no new caller
    // can take it in between.
    await new Promise<void>((resolve) => this.#waiting.push(resolve));
  }

  /** Hands the slot to the next waiting call, or frees it. */
  #release() {
    const next = this.#waiting.shift();
    if (next) next();
    else this.#running -= 1;
  }
}

/** The answer on one line, without surrounding quotes. */
function oneLine(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^"(.*)"$/s, "$1");
}
