// Live cell output: stdout/stderr printed by a running execute_code cell, sent to the scene as throttled, durably bounded
// custom records (`q.cellProgress`). Custom scene records never reach the model request, so live output costs no model tokens.
// Durable growth bound, like q.answerProgress: each cell is capped (CELL_CHUNKS chunks, CELL_CHARS chars) and the whole turn is too
// (TURN_CHUNKS chunks, TURN_CHARS chars), so a noisy loop can never flood the Portal log. The final tool result stays authoritative.

export interface CellChunk {
  toolCallId: string;
  /** 0, 1, 2, ... per cell; the scene accepts a chunk only when it is the next one. */
  seq: number;
  stream: "stdout" | "stderr";
  text: string;
  /** Set on the last chunk a cell may send when output was left out by a cap. */
  truncated?: boolean;
}

export const CELL_PROGRESS_MS = 200;
export const CELL_CHUNKS = 40;
export const CELL_CHARS = 8000;
export const TURN_CHUNKS = 160;
export const TURN_CHARS = 32000;

export interface CellProgressOptions {
  toolCallId: string;
  emit: (chunk: CellChunk) => void;
  gapMs?: number;
  maxChunks?: number;
  maxChars?: number;
  /** Shared by every cell of a turn; counted in place. */
  turn?: { chunks: number; chars: number };
}

export class CellProgress {
  #seq = 0;
  #sent = 0;
  #lastAt = 0;
  #pending: { stream: "stdout" | "stderr"; text: string }[] = [];
  #timer: ReturnType<typeof setTimeout> | undefined;
  #closed = false;
  #capped = false;
  #dropped = false;
  readonly decoders = { stdout: new TextDecoder(), stderr: new TextDecoder() };
  constructor(private readonly o: CellProgressOptions) {}

  /** Raw bytes kept from the worker's stdout/stderr. */
  bytes(stream: "stdout" | "stderr", chunk: Uint8Array): void {
    this.push(stream, this.decoders[stream].decode(chunk, { stream: true }));
  }

  push(stream: "stdout" | "stderr", text: string): void {
    if (this.#closed || !text || this.#capped) return;
    const last = this.#pending.at(-1);
    if (last && last.stream === stream) last.text += text;
    else this.#pending.push({ stream, text });
    const gap = this.o.gapMs ?? CELL_PROGRESS_MS;
    const now = Date.now();
    if (this.#seq === 0 || now - this.#lastAt >= gap) this.#flush(now);
    else if (!this.#timer)
      this.#timer = setTimeout(
        () => {
          this.#timer = undefined;
          this.#flush(Date.now());
        },
        Math.max(0, gap - (now - this.#lastAt)),
      );
  }

  #budgetLeft() {
    const turn = this.o.turn;
    return {
      chunks: Math.min(
        (this.o.maxChunks ?? CELL_CHUNKS) - this.#seq,
        turn ? turn.chunks : Infinity,
      ),
      chars: Math.min(
        (this.o.maxChars ?? CELL_CHARS) - this.#sent,
        turn ? turn.chars : Infinity,
      ),
    };
  }

  #flush(now: number): void {
    if (this.#timer) {
      clearTimeout(this.#timer);
      this.#timer = undefined;
    }
    if (this.#closed || !this.#pending.length) return;
    const pending = this.#pending;
    this.#pending = [];
    for (let i = 0; i < pending.length; i++) {
      const part = pending[i];
      const room = this.#budgetLeft();
      if (room.chunks <= 0 || room.chars <= 0) {
        this.#cap(now);
        return;
      }
      let text = part.text.slice(0, room.chars);
      // Never split a surrogate pair.
      if (text.length < part.text.length && /[\ud800-\udbff]$/.test(text))
        text = text.slice(0, -1);
      const cut =
        text.length < part.text.length ||
        (room.chunks === 1 && i < pending.length - 1);
      this.#send(part.stream, text, cut, now);
      if (cut) {
        this.#capped = true;
        return;
      }
    }
  }

  #send(
    stream: "stdout" | "stderr",
    text: string,
    truncated: boolean,
    now: number,
  ): void {
    if (!text && !truncated) return;
    this.#lastAt = now;
    this.#sent += text.length;
    if (this.o.turn) {
      this.o.turn.chunks--;
      this.o.turn.chars -= text.length;
    }
    try {
      this.o.emit(
        (() => {
          const record = {
            toolCallId: this.o.toolCallId,
            seq: this.#seq++,
            stream,
            text,
          };
          if (truncated) return { ...record, truncated: true };
          return record;
        })(),
      );
    } catch {
      /* display only */
    }
  }

  /** A cap was hit: mark the last sent chunk's stream with an empty truncated chunk if room for one chunk remains, then stop. */
  #cap(now: number): void {
    this.#capped = true;
    const room = this.#budgetLeft();
    if (room.chunks > 0) this.#send("stdout", "", true, now);
    else this.#dropped = true;
  }

  /** The cell ended: send what the throttle still holds (within the caps) and stop. */
  close(): void {
    if (this.#closed) return;
    for (const s of ["stdout", "stderr"] as const) {
      const rest = this.decoders[s].decode();
      if (rest) this.push(s, rest);
    }
    this.#flush(Date.now());
    this.#closed = true;
    if (this.#timer) {
      clearTimeout(this.#timer);
      this.#timer = undefined;
    }
    this.#pending = [];
  }

  get stats() {
    return {
      chunks: this.#seq,
      chars: this.#sent,
      capped: this.#capped,
      dropped: this.#dropped,
    };
  }
}
