// The schema of how the horse looks: its palette, and a body of its own
// design (parts drawn from SVG path data, posed and moved with waves). Kept
// apart from the events that change it, so the state can use it.

import { type Static, Type } from "typebox";

const Color = Type.String({
  pattern: "^(#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?|none)$",
});

/** Changes to the body it was born with. */
export const Palette = Type.Object({
  coat: Type.Optional(Color),
  light: Type.Optional(Color),
  dark: Type.Optional(Color),
  mane: Type.Optional(Color),
  hoof: Type.Optional(Color),
  sock: Type.Optional(Color),
  blaze: Type.Optional(Type.Boolean()),
  socks: Type.Optional(Type.Integer({ minimum: 0, maximum: 4 })),
  size: Type.Optional(Type.Number({ minimum: 0.5, maximum: 2 })),
});

/** Where a part sits in a pose, relative to how it was drawn. */
const Placement = Type.Object({
  rotate: Type.Optional(Type.Number({ minimum: -7, maximum: 7 })),
  dx: Type.Optional(Type.Number({ minimum: -200, maximum: 200 })),
  dy: Type.Optional(Type.Number({ minimum: -200, maximum: 200 })),
  scale: Type.Optional(Type.Number({ minimum: 0, maximum: 5 })),
  opacity: Type.Optional(Type.Number({ minimum: 0, maximum: 1 })),
});

/** A looping motion of one part: a sine wave on one of its placements. */
const Wave = Type.Object({
  part: Type.String({ minLength: 1, maxLength: 32 }),
  prop: Type.Union([
    Type.Literal("rotate"),
    Type.Literal("dx"),
    Type.Literal("dy"),
    Type.Literal("scale"),
    Type.Literal("opacity"),
  ]),
  amp: Type.Number({ minimum: -200, maximum: 200 }),
  /** One full swing, in ms. */
  period: Type.Number({ minimum: 60, maximum: 30_000 }),
  /** Where in the swing it starts, 0 to 1. */
  phase: Type.Optional(Type.Number({ minimum: 0, maximum: 1 })),
});

/** One part of a body: a shape, and how it hangs from another. */
const Part = Type.Object({
  id: Type.String({ minLength: 1, maxLength: 32 }),
  /** SVG path data, in the body's own units. */
  d: Type.String({ minLength: 1, maxLength: 4000 }),
  fill: Type.Optional(Color),
  stroke: Type.Optional(Color),
  width: Type.Optional(Type.Number({ minimum: 0, maximum: 20 })),
  /** The part it moves with. */
  parent: Type.Optional(Type.String({ maxLength: 32 })),
  /** The point it turns and scales about. */
  pivot: Type.Optional(Type.Array(Type.Number(), { minItems: 2, maxItems: 2 })),
});

/** A whole body of its own design. */
export const Design = Type.Object({
  name: Type.Optional(Type.String({ maxLength: 60 })),
  /** Drawn in this order: the first is furthest back. */
  parts: Type.Array(Part, { minItems: 1, maxItems: 60 }),
  /** For each pose, where each part sits. A pose not given is "stand". */
  poses: Type.Optional(
    Type.Record(Type.String(), Type.Record(Type.String(), Placement)),
  ),
  /** For each pose, its looping motions. */
  motions: Type.Optional(
    Type.Record(Type.String(), Type.Array(Wave, { maxItems: 24 })),
  ),
});
export type Design = Static<typeof Design>;

export const Look = Type.Object({
  palette: Palette,
  design: Type.Union([Design, Type.Null()]),
});
export type Look = Static<typeof Look>;

export const plainLook = (): Look => ({ palette: {}, design: null });
