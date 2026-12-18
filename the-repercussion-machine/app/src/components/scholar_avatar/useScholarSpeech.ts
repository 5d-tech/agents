import { useCallback, useEffect, useRef, useState } from "react";
import type { Viseme } from "./types";

/** Rough mouth shape for a letter. Four shapes is the 16-bit budget. */
export function visemeForChar(ch: string): Viseme {
  const c = ch.toLowerCase();
  if ("ah".includes(c)) return "open";
  if ("eiy".includes(c)) return "wide";
  if ("ouwq".includes(c)) return "round";
  if ("mbp".includes(c)) return "rest";
  if (/[a-z]/.test(c)) return "wide";
  return "rest";
}

const PAUSES = new Map([
  [".", 340],
  ["!", 340],
  ["?", 340],
  [",", 170],
  [";", 200],
  [":", 200],
  ["—", 220],
]);

/** How far a line has typed, tagged with the take it belongs to. */
interface Progress {
  key: string;
  index: number;
  viseme: Viseme | null;
  skipped: boolean;
}

/** The mouth changes at most this often, however fast the text types. */
const MOUTH_MS = 95;

export interface ScholarSpeechOptions {
  /** Characters per second. */
  cps?: number;
  /** Called for each revealed letter: hook a text blip here. */
  onLetter?: (ch: string, index: number) => void;
  /** Change this to say the same line again. */
  take?: number;
}

export interface ScholarSpeech {
  /** The part of the line revealed so far. */
  shown: string;
  /** Current mouth shape, or null once he has finished. */
  viseme: Viseme | null;
  speaking: boolean;
  done: boolean;
  /** Reveal the whole line now (the "press A" skip). */
  finish: () => void;
}

/**
 * Typewriter dialogue with lip sync. Feed `viseme` to ScholarAvatar /
 * ScholarPortrait and render `shown` in your dialogue box.
 */
export function useScholarSpeech(
  text: string | null,
  { cps = 40, onLetter, take = 0 }: ScholarSpeechOptions = {},
): ScholarSpeech {
  // Progress is tagged with the take it belongs to; a new line or take reads
  // as a fresh start without resetting state from an effect.
  const key = `${take}:${text ?? ""}`;
  const [progress, setProgress] = useState<Progress>({
    key: "",
    index: 0,
    viseme: null,
    skipped: false,
  });
  const letter = useRef(onLetter);
  const timer = useRef(0);
  useEffect(() => {
    letter.current = onLetter;
  });

  useEffect(() => {
    if (!text) return;

    let i = 0;
    let lastMouth = 0;
    let current: Viseme = "rest";
    const set = (index: number, viseme: Viseme | null) =>
      setProgress({ key, index, viseme, skipped: false });

    const step = () => {
      const ch = text[i];
      i++;

      const now = performance.now();
      const pause = PAUSES.get(ch);
      if (pause !== undefined) {
        current = "rest";
        lastMouth = now;
      } else if (/\S/.test(ch)) {
        letter.current?.(ch, i - 1);
        if (now - lastMouth >= MOUTH_MS) {
          const next = visemeForChar(ch);
          // Two letters with the same shape still read as two syllables.
          current =
            next === current ? (current === "rest" ? "open" : "rest") : next;
          lastMouth = now;
        }
      }
      set(i, current);

      if (i >= text.length) {
        timer.current = window.setTimeout(() => set(i, null), 120);
        return;
      }
      timer.current = window.setTimeout(step, 1000 / cps + (pause ?? 0));
    };
    timer.current = window.setTimeout(step, 180);
    return () => window.clearTimeout(timer.current);
  }, [text, cps, key]);

  const finish = useCallback(() => {
    window.clearTimeout(timer.current);
    setProgress({ key, index: text?.length ?? 0, viseme: null, skipped: true });
  }, [key, text]);

  const mine = progress.key === key;
  const index = mine ? progress.index : 0;
  const viseme = mine ? progress.viseme : null;
  const shown = text ? text.slice(0, index) : "";
  const done =
    !!text &&
    index >= text.length &&
    (viseme === null || (mine && progress.skipped));
  return { shown, viseme, speaking: viseme !== null, done, finish };
}
