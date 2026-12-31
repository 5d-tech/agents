// The three interactive agents after the arrival (air hockey, the globe and
// the beatmaker), and the way back to the blob's world after them, with the onboarding's choreography on top: the blob is the puck; the blob goes into the globe's atmosphere and
// comes back out of it; the blob leaves at the beatmaker; the onboarding's
// look recedes a step at each (the waves dim at the globe and go at the
// beatmaker).
//
// The agents' own scene code is in onboarding/stage/expanse/ and
// onboarding/stage/beat/; the globe's live look-up is in ../3-expanse/
// (visit.ts, spot.ts: Wikipedia and the runtime's web search).

import { readString } from "@5d-tech/agent-core";
import type { JsonObject } from "@portal-protocol/core/v1";
import { openOps } from "../../beat/part.ts";
import type { Outcome, PartIO } from "../../part.ts";
import { RALLY } from "../../score.ts";
import { suggestions } from "../3-expanse/place.ts";
import { visitSpot } from "../3-expanse/spot.ts";
import { LEAVE, ONLY_CONTINUE, visit } from "../3-expanse/visit.ts";
import { BEAT, GLOBE, HOCKEY, NO_BOUNDS } from "./lines.ts";

/** Where the blob's lines sit while it's the puck (a fraction of the
 * room's height): above the rink, following it only across. */
export const WORDS_Y = 0.16;

/** The purple the world turns for the globe. */
const GLOBE_HUE = 272;

/** Air hockey: the lines, then the blob makes the table (its scan takes
 * about three seconds) and waits in the middle to be launched. */
export const hockeyOpen = (): Outcome => [
  // A breath after the arrival, and a slower pace for the lines from here
  // to the globe's pick, to ease into playing.
  {
    ops: [
      { op: "wait", s: 0.6 },
      { op: "words", gap: 0.5 },
    ],
  },
  {
    ops: [
      { op: "look", step: 1 },
      {
        op: "presence",
        x: 0.5,
        y: 0.47,
        d: 1,
        size: 130,
        form: "blob",
        wander: 3,
      },
    ],
  },
  { say: HOCKEY.interactive },
  {
    ops: [
      { op: "camera", x: 0.5, y: 0.5, zoom: 1, roll: 0, follow: 0, ease: 1.2 },
      { op: "presence", form: "blob", wander: 0 },
      { op: "hockey", speed: 0.55, faster: 1.22, top: 2.8, mood: { ...RALLY } },
      { op: "wait", s: 1.2 },
    ],
  },
  { say: HOCKEY.puck },
  // In play the blob darts about: its lines keep above the rink.
  { ops: [{ op: "words", y: WORDS_Y }] },
];

/** After the rally: the table sinks back, and the blob comes back to the
 * middle. A win (their goal) gets "Nice!"; a loss gets nothing said at all,
 * only a moment's quiet. */
export const afterHockey = (won: boolean, name?: string): Outcome => [
  won ? { say: HOCKEY.nice(name) } : { ops: [{ op: "wait", s: 0.8 }] },
  {
    ops: [
      { op: "hockey.close" },
      { op: "words" },
      { op: "mood", tone: "playful", energy: 0.4, ease: 2 },
      { op: "wait", s: 0.8 },
      { op: "presence.path", points: [[0.5, 0.5, 1]], s: 2.1, size: 140 },
      { op: "wait", s: 2.2 },
      {
        op: "presence",
        x: 0.5,
        y: 0.5,
        d: 1,
        size: 140,
        form: "blob",
        wander: 6,
      },
    ],
  },
];

/** The globe: "Let's explore the world with an agent!", the waves dim and the
 * world turns purple, and the blob goes into the
 * globe as it forms: it flies into where the globe will be and comes apart
 * into its atmosphere. Then the globe speaks, in its own voice. */
export const globeOpen = (pick = Math.random): Outcome => [
  { say: GLOBE.explore },
  {
    ops: [
      { op: "look", step: 2 },
      { op: "mood", tone: "calm", energy: 0.3, hue: GLOBE_HUE, ease: 5 },
    ],
  },
  {
    ops: [
      { op: "presence.path", points: [[0.5, 0.42, 0.8]], s: 1.9, size: 90 },
      { op: "wait", s: 1.9 },
      { op: "presence.dissolve", into: "globe", s: 2.8 },
      { op: "globe", form: 3.2 },
      { op: "wait", s: 3.4 },
      { op: "globe.move", y: 0.38, size: 0.56, ease: 1.6 },
      {
        op: "captions",
        voice: "globe",
        label: "GLOBE EXPLORER AGENT",
        phone: { swap: GLOBE.onPhone },
      },
      { op: "wait", s: 1.4 },
    ],
  },
  { say: GLOBE.intro },
  {
    ops: [
      { op: "wait", s: 0.6 },
      { op: "globe.pick", input: "part.place", chips: suggestions(pick) },
    ],
  },
  { say: GLOBE.pick },
  // back to the usual pace once they're picking
  { ops: [{ op: "words", gap: 0 }] },
];

/** Their place, picked on the globe: a suggestion is looked up by its name,
 * any other spot by where it is. The orbit, the beam, the zoom, the panel;
 * then only Continue (or `after`). `pick`: the input a pick sends, if it has
 * to be made again. Returns the place, or undefined to wait for another. */
export async function pickPlace(
  io: PartIO,
  data: JsonObject,
  opts: { pick?: string; after?: Outcome } = {},
): Promise<string | undefined> {
  if (data.picked !== true) return undefined;
  const lat = Number(data.lat),
    lon = Number(data.lon);
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lon) ||
    Math.abs(lat) > 90 ||
    Math.abs(lon) > 180
  )
    return undefined;
  const chip = readString(data.chip)?.trim() ?? "";
  const v = chip
    ? await visit(io, chip, true, process.env, opts.pick)
    : { found: true, ...(await visitSpot(io, lat, lon)) };
  if (!v.found) return undefined;
  io.send(opts.after ?? ONLY_CONTINUE);
  return v.place;
}

/** Out of the globe: its panel goes, it dissolves and the blob gathers back
 * out of it. "We can get creative with an agent!" */
export const leaveGlobe = (): Outcome => [
  {
    ops: [
      ...LEAVE,
      { op: "wait", s: 2.1 },
      { op: "globe.close", dissolve: 2.6 },
      {
        op: "presence.gather",
        from: "globe",
        x: 0.5,
        y: 0.46,
        d: 1,
        size: 120,
        s: 2.2,
      },
      { op: "mood", tone: "calm", energy: 0.25, hue: null, ease: 3 },
      { op: "wait", s: 2.2 },
    ],
  },
  { say: BEAT.create },
];

/** The beatmaker: the blob drifts off, in silence, and the waves go into
 * the beatmaker's floor. */
export const beatOpen = (done: string): Outcome => [
  { ops: [{ op: "wait", s: 0.6 }] },
  // Off it goes, slowly, in silence.
  {
    ops: [
      {
        op: "presence.path",
        points: [
          [0.6, 0.42, 0.95],
          [0.85, 0.34, 0.9],
          [1.4, 0.2, 0.85],
        ],
        s: 4.4,
        size: 90,
      },
    ],
  },
  {
    ops: [
      { op: "wait", s: 3.6 },
      { op: "look", step: 3 },
      ...openOps({ intro: true, done }),
    ],
  },
];

/** Out of the beatmaker: its console lifts off and the sunset turns back into
 * the waves (stage/beat/world.js, about 4 s). The blob gathers in the middle
 * as they settle, to say what it all comes to. */
export const leaveBeat = (): Outcome => [
  {
    ops: [
      { op: "beat.close" },
      { op: "presence", show: false },
      { op: "look", step: 0 },
      { op: "mood", tone: "calm", energy: 0.3, hue: null, ease: 0.6 },
      { op: "wait", s: 2.5 },
      { op: "presence.gather", x: 0.5, y: 0.44, d: 1, size: 140, s: 2.2 },
      { op: "wait", s: 2.2 },
    ],
  },
  { say: NO_BOUNDS },
];
