// One assistant message whose text is streamed as transient deltas while the model writes, then closed so the durable
// messageEnd equals those deltas. Throttled durable chunks (`q.answerProgress`) let older scene hosts show live text
// and let all scenes show drafts whose text can change before messageEnd.
import { type MessageHandle, textBlock } from "@portal-protocol/core/v1";

/** Text added since the previous chunk of the same message. */
export interface AnswerChunk {
  messageId: string;
  /** 0, 1, 2, ... per message; the scene accepts a chunk only when it is the next one. */
  seq: number;
  text: string;
  /** `writing`: the text is also streamed as deltas and is final. `drafting`: it may be replaced by a revision. */
  mode: "writing" | "drafting";
}

export interface LiveAnswerOptions {
  /** Stream transient textDelta events. Off while a draft may still be replaced (deltas cannot be retracted). */
  deltas: boolean;
  /** Receives durable chunks; omit for none. */
  chunk?: (chunk: AnswerChunk) => void;
  /** Minimum gap between chunks, milliseconds. */
  gapMs?: number;
  /** At most this many chunks per message, then none (the final messageEnd still carries everything). */
  maxChunks?: number;
  /** At most this many characters of chunk text per message. */
  maxChars?: number;
  /** Shared by every message of a turn: chunks stop when either total is spent. Counted in place. */
  turn?: { chunks: number; chars: number };
}

export class LiveAnswer {
  #handle: MessageHandle | undefined;
  #text = "";
  #seen = "";
  #pending = "";
  #seq = 0;
  #sent = 0;
  #lastAt = 0;
  constructor(
    private readonly open: () => MessageHandle,
    private readonly options: LiveAnswerOptions = { deltas: true },
  ) {}

  /** Text streamed as deltas so far (empty while deltas are off). The message is opened on the first text, so a reply
   * with no text (a bare tool round) leaves no empty message. */
  get text(): string {
    return this.#text;
  }

  /** All text received so far, shown as deltas or not. */
  get seen(): string {
    return this.#seen;
  }

  push(delta: string): void {
    if (!delta) return;
    this.#handle ??= this.open();
    this.#seen += delta;
    if (this.options.deltas) {
      this.#handle.text(delta);
      this.#text += delta;
    }
    this.#chunk(delta);
  }

  #chunk(delta: string): void {
    const {
      chunk,
      gapMs = 600,
      maxChunks = 120,
      maxChars = 64000,
    } = this.options;
    const turn = this.options.turn;
    if (
      !chunk ||
      this.#seq >= maxChunks ||
      this.#sent >= maxChars ||
      (turn && (turn.chunks <= 0 || turn.chars <= 0))
    )
      return;
    this.#pending += delta;
    const now = Date.now();
    if (this.#seq > 0 && now - this.#lastAt < gapMs) return;
    this.#emit(now);
  }

  #emit(now: number): void {
    const { chunk, maxChars = 64000 } = this.options;
    const turn = this.options.turn;
    if (!chunk || !this.#pending) return;
    const text = this.#pending.slice(
      0,
      Math.min(maxChars - this.#sent, turn ? turn.chars : Infinity),
    );
    this.#pending = "";
    this.#lastAt = now;
    this.#sent += text.length;
    if (turn) {
      turn.chunks--;
      turn.chars -= text.length;
    }
    chunk({
      messageId: this.#handle!.messageId,
      seq: this.#seq++,
      text,
      mode: this.options.deltas ? "writing" : "drafting",
    });
  }

  /**
   * The stream has ended: send the text the throttle is still holding as one last chunk, within the same caps. Without it a
   * draft that arrives faster than the gap shows only its first characters in the scene for as long as the revision that follows
   * takes (pilot 15). It is a chunk, not a delta, so deltas and messageEnd are untouched; messageEnd still replaces the text.
   */
  flush(): void {
    // Caps need no check here: `#chunk` only holds text while chunks are allowed, and `#emit` sends at most what is left of them.
    if (this.#handle) this.#emit(Date.now());
  }

  /**
   * Closes the message with `final`, the complete text. Anything the stream has not shown as deltas yet (a note or
   * revision appended afterwards, or the whole answer while deltas were off) goes out as one more delta, so deltas
   * and messageEnd stay identical. If `final` does not start with what was streamed, the text was replaced rather
   * than extended: the message ends with `final` explicitly, which keeps the durable record correct at the cost of a
   * delta mismatch. The harness only streams text that it cannot replace, so this is a guard, not a path.
   */
  finish(final: string): void {
    if (!final) {
      this.#handle?.end();
      return;
    }
    if (!final.startsWith(this.#text)) {
      this.#handle ??= this.open();
      this.#handle.end([textBlock(final)]);
      return;
    }
    const rest = final.slice(this.#text.length);
    if (rest) {
      this.#handle ??= this.open();
      this.#handle.text(rest);
    }
    this.#handle!.end();
  }
}
