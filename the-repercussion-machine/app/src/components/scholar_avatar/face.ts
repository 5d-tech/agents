import { RIG } from "./rig.generated";
import type { ScholarExpression, Viseme } from "./types";

type SheetFace = (typeof RIG.expressions)[number];

const column = (name: SheetFace) => RIG.expressions.indexOf(name);

/**
 * Which sheet face supplies each viseme for a given mood. Happy and pained
 * moods keep their own open mouths so the mood survives while he talks.
 */
const VISEMES = new Map<ScholarExpression, Partial<Record<Viseme, SheetFace>>>([
  ["smile", { open: "laugh" }],
  ["laugh", { rest: "smile", open: "laugh" }],
  ["angry", { open: "angry" }],
  ["worried", { open: "worried" }],
  ["surprised", { rest: "surprised", open: "surprised" }],
]);

const DEFAULT_VISEME = {
  open: "open",
  wide: "wide",
  round: "round",
} satisfies Record<Exclude<Viseme, "rest">, SheetFace>;

export function mouthFor(
  expression: ScholarExpression,
  viseme: Viseme,
): number {
  const override = VISEMES.get(expression)?.[viseme];
  if (override) return column(override);
  return column(viseme === "rest" ? expression : DEFAULT_VISEME[viseme]);
}

/** Auto flap: weighted, never the same shape twice in a row. */
const FLAP: [Viseme, number][] = [
  ["open", 0.34],
  ["wide", 0.26],
  ["round", 0.14],
  ["rest", 0.26],
];

function pickFlap(previous: Viseme): Viseme {
  for (;;) {
    let r = Math.random();
    for (const [v, w] of FLAP) {
      r -= w;
      if (r <= 0) {
        if (v !== previous) return v;
        break;
      }
    }
  }
}

export interface FaceInput {
  expression: ScholarExpression;
  talking: boolean;
  viseme: Viseme | null;
}

export interface FaceFrame {
  brow: number;
  eyes: number;
  mouth: number;
  blinking: boolean;
  viseme: Viseme;
  /** Counts mouth changes; the body uses it to bob on syllables. */
  syllable: number;
}

/**
 * Timing for one face: blinks on an irregular clock, mouth flaps at ~8 Hz
 * (a 16-bit cadence, not per letter). Pure state, advanced once per frame.
 */
export class FaceDriver {
  private nextBlink = 0;
  private blinkEnd = 0;
  private doubleBlinkAt = 0;
  private flap: Viseme = "rest";
  private nextFlap = 0;
  private lastViseme: Viseme = "rest";
  private syllable = 0;

  update(now: number, input: FaceInput): FaceFrame {
    if (this.nextBlink === 0)
      this.nextBlink = now + 1200 + Math.random() * 2500;

    if (now >= this.nextBlink) {
      this.blinkEnd = now + 110;
      const double = Math.random() < 0.15;
      this.doubleBlinkAt = double ? now + 260 : 0;
      this.nextBlink = now + 2400 + Math.random() * 4200;
    }
    if (this.doubleBlinkAt && now >= this.doubleBlinkAt) {
      this.blinkEnd = now + 100;
      this.doubleBlinkAt = 0;
    }
    const blinking = now < this.blinkEnd && input.expression !== "serene";

    let viseme: Viseme;
    if (input.viseme) {
      viseme = input.viseme;
    } else if (input.talking) {
      if (now >= this.nextFlap) {
        this.flap = pickFlap(this.flap);
        this.nextFlap = now + 85 + Math.random() * 85;
      }
      viseme = this.flap;
    } else {
      viseme = "rest";
      this.flap = "rest";
    }
    if (viseme !== this.lastViseme) {
      this.lastViseme = viseme;
      this.syllable++;
    }

    const mood = column(input.expression);
    return {
      brow: mood,
      eyes: blinking ? column("closed") : mood,
      mouth: mouthFor(input.expression, viseme),
      blinking,
      viseme,
      syllable: this.syllable,
    };
  }
}
