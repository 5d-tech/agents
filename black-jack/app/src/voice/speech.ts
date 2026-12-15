// The dealer's voice: the browser's own speechSynthesis, following the
// croaker pattern (silver/agents/croaker/src/scene.htm) and extending it:
//
//   croaker                          here
//   one FIFO of steps                a priority queue: callout > coach > banter
//   cancel() only on voice-off       `interrupt` lines cut the current line;
//                                    a callout pre-empts banter; stale lines
//                                    (older than STALE_MS) are dropped
//   bubble time from text length     talking state follows onstart/onend,
//                                    with a watchdog when onend never fires
//   en voice, localService first     same, plus a preference list of voices
//                                    that suit the dealer, and per-emotion
//                                    rate and pitch
//   history never speaks             same: the store only speaks live cues
//
// Captions are driven by the same queue, so a muted dealer (or a browser
// with no voices, such as a headless test browser) still "talks" on screen
// with the same timing. Speech needs a click inside the frame first; the
// intro page's card click provides it, and `unlock()` runs on any click.

import type {
  Channel,
  Emotion,
  Gesture,
} from "../../../src/shared/delphine.ts";

export interface SpokenLine {
  id: string;
  text: string;
  emotion: Emotion;
  gesture: Gesture;
  channel: Channel;
  interrupt?: boolean;
}

interface Queued extends SpokenLine {
  queuedAt: number;
}

export interface SpeechState {
  /** The line being said now (captions show it), or null. */
  current: SpokenLine | null;
  talking: boolean;
  voiceOn: boolean;
  /** The browser can speak (has speechSynthesis). */
  supported: boolean;
  /** A click has happened, so the browser will let the frame speak. */
  unlocked: boolean;
}

const RANK = { callout: 3, coach: 2, banter: 1 } satisfies Record<
  Channel,
  number
>;
const STALE_MS = 6000;
const MAX_QUEUE = 4;

const PREFERRED_VOICES = [
  "Samantha",
  "Karen",
  "Moira",
  "Tessa",
  "Serena",
  "Victoria",
  "Allison",
  "Ava",
  "Google UK English Female",
  "Google US English",
  "Microsoft Aria",
  "Microsoft Jenny",
  "Microsoft Libby",
  "Microsoft Sonia",
];

/** How fast and how high a line is spoken. */
interface Delivery {
  rate: number;
  pitch: number;
}

const STYLE = {
  neutral: { rate: 1.02, pitch: 1.0 },
  confident: { rate: 1.0, pitch: 0.96 },
  playful: { rate: 1.06, pitch: 1.08 },
  excited: { rate: 1.12, pitch: 1.15 },
  smug: { rate: 0.95, pitch: 0.92 },
  sympathetic: { rate: 0.94, pitch: 0.98 },
  impressed: { rate: 1.03, pitch: 1.06 },
  teasing: { rate: 1.04, pitch: 1.04 },
} satisfies Record<Emotion, Delivery>;

/** Debug trail for end-to-end tests: every line the queue started. */
export interface SpeechLogEntry {
  id: string;
  text: string;
  channel: Channel;
  at: number;
  spoken: boolean;
  outcome?: "ended" | "cancelled" | "watchdog" | "stale";
}

declare global {
  interface Window {
    __bjSpeechLog?: SpeechLogEntry[];
  }
}

interface Current {
  line: SpokenLine;
  utterance?: SpeechSynthesisUtterance;
  timer?: number;
  log: SpeechLogEntry;
}

class Voice {
  readonly #synth: SpeechSynthesis | null =
    "speechSynthesis" in window ? window.speechSynthesis : null;
  #voice: SpeechSynthesisVoice | null = null;
  #queue: Queued[] = [];
  #current: Current | null = null;
  #state: SpeechState;
  #listeners = new Set<() => void>();
  #onLine: ((line: SpokenLine | null) => void) | null = null;

  constructor() {
    this.#state = {
      current: null,
      talking: false,
      voiceOn: true,
      supported: !!this.#synth,
      unlocked: false,
    };
    window.__bjSpeechLog = [];
    if (this.#synth) {
      this.#pickVoice();
      this.#synth.addEventListener?.("voiceschanged", () => this.#pickVoice());
    }
  }

  #pickVoice(): void {
    const voices = this.#synth?.getVoices() ?? [];
    const english = voices.filter((v) => /^en\b/i.test(v.lang));
    this.#voice =
      PREFERRED_VOICES.map((name) =>
        english.find((v) => v.name.startsWith(name)),
      ).find(Boolean) ??
      english.find((v) => v.localService) ??
      english[0] ??
      null;
  }

  get state(): SpeechState {
    return this.#state;
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** The 3D dealer listens here for gestures and lip movement. */
  onLine(fn: (line: SpokenLine | null) => void): void {
    this.#onLine = fn;
  }

  #set(patch: Partial<SpeechState>): void {
    this.#state = { ...this.#state, ...patch };
    for (const l of this.#listeners) l();
  }

  /** Called on any user click inside the frame. */
  unlock(): void {
    if (this.#state.unlocked) return;
    this.#set({ unlocked: true });
    // An empty utterance inside the click handler unlocks speech for the frame.
    try {
      this.#synth?.cancel();
      if (this.#synth && this.#state.voiceOn)
        this.#synth.speak(new SpeechSynthesisUtterance(""));
    } catch {
      // Speech is a nicety; captions still work.
    }
  }

  setVoiceOn(on: boolean): void {
    if (on === this.#state.voiceOn) return;
    this.#set({ voiceOn: on });
    if (!on) this.#synth?.cancel();
  }

  say(line: SpokenLine): void {
    const now = performance.now();
    const current = this.#current?.line;
    if (
      current &&
      (line.interrupt || RANK[line.channel] > RANK[current.channel] + 1)
    )
      this.#finish("cancelled");
    // A new callout makes queued banter pointless.
    if (line.channel === "callout") {
      for (const q of this.#queue.filter((q) => q.channel === "banter"))
        window.__bjSpeechLog?.push({
          id: q.id,
          text: q.text,
          channel: q.channel,
          at: Date.now(),
          spoken: false,
          outcome: "stale",
        });
      this.#queue = this.#queue.filter((q) => q.channel !== "banter");
    }
    this.#queue.push({ ...line, queuedAt: now });
    this.#queue.sort(
      (a, b) => RANK[b.channel] - RANK[a.channel] || a.queuedAt - b.queuedAt,
    );
    if (this.#queue.length > MAX_QUEUE)
      this.#queue = this.#queue.slice(0, MAX_QUEUE);
    this.#next();
  }

  /** Drops everything (a new game, a reload). */
  clear(): void {
    this.#queue = [];
    if (this.#current) this.#finish("cancelled");
  }

  #next(): void {
    if (this.#current) return;
    let item = this.#queue.shift();
    for (; item; item = this.#queue.shift()) {
      if (performance.now() - item.queuedAt <= STALE_MS) break;
      window.__bjSpeechLog?.push({
        id: item.id,
        text: item.text,
        channel: item.channel,
        at: Date.now(),
        spoken: false,
        outcome: "stale",
      });
    }
    if (!item) return;
    const speak = !!this.#synth && this.#state.voiceOn && this.#state.unlocked;
    const log: SpeechLogEntry = {
      id: item.id,
      text: item.text,
      channel: item.channel,
      at: Date.now(),
      spoken: speak,
    };
    window.__bjSpeechLog?.push(log);
    // Words per second at rate 1 is about 2.7; leave room before the watchdog.
    const estimate = 500 + item.text.split(/\s+/).length * 380;
    const entry: Current = { line: item, log };
    this.#current = entry;
    this.#set({ current: item, talking: true });
    this.#onLine?.(item);
    if (speak && this.#synth) {
      const utterance = new SpeechSynthesisUtterance(
        item.text.replace(/\p{Extended_Pictographic}|\u200D|\uFE0F/gu, ""),
      );
      if (this.#voice) utterance.voice = this.#voice;
      const style = STYLE[item.emotion] ?? STYLE.neutral;
      utterance.rate = style.rate;
      utterance.pitch = style.pitch;
      // Captions stay up long enough to read even when the engine ends early
      // (no voices installed, an error, or a very fast voice).
      const startedAt = performance.now();
      const minimum = 400 + item.text.split(/\s+/).length * 230;
      const done = () => {
        if (this.#current !== entry) return;
        const left = minimum - (performance.now() - startedAt);
        if (left <= 0) this.#finish("ended");
        else {
          if (entry.timer) clearTimeout(entry.timer);
          entry.timer = window.setTimeout(() => {
            if (this.#current === entry) this.#finish("ended");
          }, left);
        }
      };
      utterance.onend = done;
      utterance.onerror = done;
      entry.utterance = utterance;
      entry.timer = window.setTimeout(() => {
        if (this.#current === entry) this.#finish("watchdog");
      }, estimate + 4000);
      this.#synth.speak(utterance);
    } else {
      entry.timer = window.setTimeout(() => {
        if (this.#current === entry) this.#finish("ended");
      }, estimate);
    }
  }

  #finish(outcome: "ended" | "cancelled" | "watchdog"): void {
    const entry = this.#current;
    if (!entry) return;
    this.#current = null;
    entry.log.outcome = outcome;
    if (entry.timer) clearTimeout(entry.timer);
    if (entry.utterance) {
      entry.utterance.onend = null;
      entry.utterance.onerror = null;
      if (outcome !== "ended") this.#synth?.cancel();
    }
    this.#set({ current: null, talking: false });
    this.#onLine?.(null);
    // A short breath between lines.
    window.setTimeout(() => this.#next(), 140);
  }
}

export const voice = new Voice();
