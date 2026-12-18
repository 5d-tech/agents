// The wire schemas of the beat's ops: what the harness checks at its
// boundaries (the log replay in song.ts, the scene's hand edits in studio.ts)
// before an op reaches `apply`. (The model's palette in design.ts is checked
// by `cleanLook` in beat.ts, not by these schemas.) They live
// apart from beat.ts, which the scene bundles: beat.ts imports only the types
// from here, so none of this code is built into dist/stage.html.

import { type Static, Type } from "typebox";
import {
  LEVERS,
  type LookToken,
  type Op,
  ROOTS,
  SCALES,
  THEMES,
} from "./beat.ts";

/** A schema for one of a fixed list of strings, typed as that union. */
export const oneOf = <T extends string>(
  values: readonly T[],
  options?: Parameters<typeof Type.Union>[1],
) =>
  Type.Unsafe<T>(
    Type.Union(
      values.map((v) => Type.Literal(v)),
      options,
    ),
  );

const Hex = Type.String({ pattern: "^#[0-9a-fA-F]{6}$" });
/** Every look token as a #rrggbb colour (any case). `satisfies` makes
 * typecheck fail, for a missing key or an extra one, when the keys differ from
 * `LOOK_TOKENS` (beat.ts). */
const LookColours = {
  bg: Hex,
  panel: Hex,
  "panel-2": Hex,
  ink: Hex,
  body: Hex,
  muted: Hex,
  accent: Hex,
  drums: Hex,
  "bubble-me": Hex,
  "bubble-them": Hex,
} satisfies Record<LookToken, typeof Hex>;
const LookT = Type.Object(LookColours);

const Num = Type.Number();
const Str = Type.String();
const Bool = Type.Boolean();
/** Schemas for the lists in beat.ts (ROOTS, SCALES, LEVERS), typed as their
 * unions. */
export const Roots = oneOf(ROOTS);
export const Scales = oneOf(SCALES);
export const LeverKinds = oneOf(LEVERS);
const ThemeKinds = oneOf(THEMES);
/** A hit as a wire op carries it; `roll` is checked when it is applied. */
const HitIn = Type.Object({ at: Num, vel: Num, roll: Type.Optional(Num) });
const NoteIn = Type.Object({ p: Num, at: Num, len: Num, vel: Num });
const LeverIn = Type.Object({
  kind: LeverKinds,
  value: Num,
  note: Type.Optional(Str),
});
const PersonaIn = Type.Object({
  name: Str,
  color: Type.Optional(Str),
  lines: Type.Optional(Type.Array(Str)),
});
/** A track as an `addTrack` op carries it: the parts and flags may be left
 * out (an older snapshot), and `cleanTrack` fills them in. */
const TrackIn = Type.Object({
  id: Str,
  name: Str,
  kind: oneOf(["drums", "melodic"]),
  sound: Str,
  hits: Type.Optional(Type.Array(HitIn)),
  notes: Type.Optional(Type.Array(NoteIn)),
  levers: Type.Optional(Type.Array(LeverIn)),
  mute: Type.Optional(Bool),
  solo: Type.Optional(Bool),
  folded: Type.Optional(Bool),
});
const By = Type.Optional(Str);

/** The ops, as the wire carries them (the scene's edits and the log). */
export const OpT = Type.Union([
  Type.Object({
    op: Type.Literal("setTransport"),
    by: By,
    tempo: Type.Optional(Num),
    root: Type.Optional(Roots),
    scale: Type.Optional(Scales),
    swing: Type.Optional(Num),
    bars: Type.Optional(Num),
    metronome: Type.Optional(Bool),
  }),
  Type.Object({
    op: Type.Literal("setPersona"),
    by: By,
    persona: Type.Union([PersonaIn, Type.Null()]),
  }),
  Type.Object({ op: Type.Literal("setTheme"), by: By, theme: ThemeKinds }),
  Type.Object({
    op: Type.Literal("setLook"),
    by: By,
    look: Type.Union([LookT, Type.Null()]),
  }),
  Type.Object({
    op: Type.Literal("addTrack"),
    by: By,
    track: TrackIn,
    index: Type.Optional(Num),
  }),
  Type.Object({ op: Type.Literal("removeTrack"), by: By, id: Str }),
  Type.Object({
    op: Type.Literal("updateTrack"),
    by: By,
    id: Str,
    name: Type.Optional(Str),
    sound: Type.Optional(Str),
    mute: Type.Optional(Bool),
    solo: Type.Optional(Bool),
    folded: Type.Optional(Bool),
  }),
  Type.Object({ op: Type.Literal("moveTrack"), by: By, id: Str, index: Num }),
  Type.Object({
    op: Type.Literal("setHits"),
    by: By,
    id: Str,
    hits: Type.Array(HitIn),
  }),
  Type.Object({
    op: Type.Literal("setHit"),
    by: By,
    id: Str,
    at: Num,
    vel: Num,
    roll: Type.Optional(Num),
  }),
  Type.Object({
    op: Type.Literal("setNotes"),
    by: By,
    id: Str,
    notes: Type.Array(NoteIn),
  }),
  Type.Object({
    op: Type.Literal("setLever"),
    by: By,
    id: Str,
    kind: LeverKinds,
    value: Num,
    note: Type.Optional(Str),
  }),
  Type.Object({
    op: Type.Literal("removeLever"),
    by: By,
    id: Str,
    kind: LeverKinds,
  }),
]);
/** A change to the beat as the wire carries it: looser than `Op` (beat.ts),
 * which is what the harness itself builds, because `apply` checks the rest
 * (a hit's `roll`, a track's missing parts). */
export type WireOp = Static<typeof OpT>;
/** Typecheck fails here if an op the harness can build is not a valid wire
 * op, so the two types can't drift apart. */
type Assert<T extends true> = T;
export type OpFitsWire = Assert<Op extends WireOp ? true : false>;
/** A hit, a note and a track as a wire op carries them. */
export type HitInput = Static<typeof HitIn>;
export type NoteInput = Static<typeof NoteIn>;
export type TrackInput = Static<typeof TrackIn>;
