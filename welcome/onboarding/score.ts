// The score marks: each moment of the onboarding where the music is shaped,
// by name, with what each is for: the moment, the vibe, the energy. Parts send a mark by name (`mark("opening.music")`); what it
// means in the soundtrack is here, in one place, so another soundtrack can
// answer the same marks.
//
// The marks were written for the audio engine's `odyssey` style. The energy
// isn't set here: the mood bus drives the music, so a mark's energy is the
// mood the part sends with it.

import type { Op } from "./part.ts";

/** The soundtrack's song: the audio engine's style and its options. */
const SONG = { style: "odyssey", key: "D minor", seed: 0 } as const;

/** A mark's ops, typed as ops as they're written. */
const ops = (...list: Op[]): Op[] => list;

const MARKS = {
  /** Part 3's opening: the music comes in, quiet, as the volume panel
   * appears, so they hear what they're choosing. Energy: the lowest (0). */
  "opening.music": ops({ op: "audio", music: SONG }),
  /** Air hockey: the blob makes the table. The music carries on as it is;
   * the rally (`RALLY`) lifts it. */
  "hockey.start": ops(),
  /** They scored: the climb lands on a hit. */
  "hockey.won": ops({ op: "music.transition", kind: "hit" }),
  /** It got past them: the climb falls away. */
  "hockey.lost": ops({ op: "music.transition", kind: "drop" }),
  /** The globe forms: a chord swells up with sparkle, on the bar, as the
   * dots gather. The mood it comes with (calm, wide) is the part's. */
  "globe.appear": ops({ op: "sfx", name: "reveal", sync: "bar" }),
  /** Their place: the camera sets off round the globe to it. A riser into
   * the next phrase, as the orbit swings round, and the mood a little warmer. */
  /** Out of the globe and back to the usual look: the music settles
   * to its usual calm, and the world's colour goes back to the tone's. */
  "beat.ask": ops({
    op: "mood",
    tone: "calm",
    energy: 0.25,
    hue: null,
    ease: 3,
  }),
  /** The beatmaker's done (part 3): back to the usual look, and the
   * onboarding's music again (the beat had taken over from it). */
  "beat.end": ops(
    { op: "audio", music: SONG },
    { op: "mood", tone: "calm", energy: 0.3, hue: null, ease: 3 },
  ),
  "globe.found": ops(
    { op: "music.transition", kind: "rise" },
    { op: "mood", tone: "calm", energy: 0.38, ease: 3 },
  ),
};

/** `hockey.rally`: the mood the rally climbs through, hit by hit (the scene
 * plays it, onboarding/stage/expanse/airhockey.js): from `from` at the serve to
 * `to` by the `hits`th hit, in `tone`. In `odyssey` that's the calm and lift
 * tiers at the serve, rising by the third hit, grand by the fifth, peak by
 * the eighth (the orchestra's timpani, celli, violins, cymbals). */
export const RALLY = { tone: "excited", from: 0.3, to: 0.92, hits: 8 } as const;

export type Mark = keyof typeof MARKS;

/** The ops that play a mark. */
export const mark = (name: Mark): Op[] => structuredClone(MARKS[name]);
