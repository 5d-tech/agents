// The flurry: "or one that…" cooks. teaches. paints. composes. argues.
// dreams. Six agents, one flash each, each long enough (3 to 3.5 beats) to
// show what it's for: what you bring, what the agent does with it there,
// and one result you'd keep. Cut on the beat with whip pans and a light
// leak into the last (reel.js gives the cuts); the last slows into
// "anything, really.".
//
// Each flash is a scene of its own, and each has its own look, in 3D, 2D or
// both, so none of them reads as a house style: a kitchen with a recipe card
// (fridge.js), a chalkboard (chalk.js), an oil painting (paint.js), an
// engraved score (score.js), a carved chamber with an order paper
// (chamber.js), lanterns over water (lanterns.js). The blob lands in the
// same part of the screen in each, so the eye doesn't hunt for its word,
// set in each flash's face.

import { flurryAt, flurryMoves, tall } from "../kit.js";
import { chalkScene } from "./chalk.js";
import { chamberScene } from "./chamber.js";
import { fridgeScene } from "./fridge.js";
import { lanternsScene } from "./lanterns.js";
import { paintScene } from "./paint.js";
import { scoreScene } from "./score.js";

// The flashes: what each is, how long, the blob's colour, its word's face.
const FLASHES = [
  {
    id: "flurry-1",
    cat: "Food",
    beats: 3.5,
    hue: 40,
    face: "f-cook",
    build: fridgeScene,
  },
  {
    id: "flurry-2",
    cat: "Education",
    beats: 3,
    hue: 150,
    face: "f-chalk",
    build: chalkScene,
  },
  {
    id: "flurry-3",
    cat: "Art",
    beats: 3,
    hue: 44,
    face: "f-paint",
    build: paintScene,
  },
  {
    id: "flurry-4",
    cat: "Music",
    beats: 3,
    hue: 30,
    face: "f-music",
    build: scoreScene,
  },
  {
    id: "flurry-5",
    cat: "Politics",
    beats: 3,
    hue: 210,
    face: "f-politics",
    build: chamberScene,
  },
  {
    id: "flurry-6",
    cat: "Culture and society",
    beats: 3.5,
    hue: 32,
    face: "f-dreams",
    build: lanternsScene,
  },
];

// What each flash sounds like (sound/sfx.js "reel.*"): one gesture, at a
// share of its length, no bed (fewer sounds as it speeds up).
const SOUNDS = [
  // cooks.: the fridge's seal and hum, then the pan sizzling
  [
    [0.04, "reel.fridge"],
    [0.55, "reel.sizzle"],
  ],
  // teaches.: chalk on the board
  [[0.12, "reel.chalk"]],
  // paints.: one long brush stroke
  [[0.12, "reel.brush"]],
  // composes.: the tune, softly, as it's set
  [[0.12, "reel.piano"]],
  // argues.: the chamber murmuring, rising with each objection
  [[0, "reel.murmur"]],
  // dreams.: still water, and a lantern folding and catching, three times
  [
    [0.04, "reel.water"],
    [0.1, "reel.lantern"],
    [0.32, "reel.lantern"],
    [0.54, "reel.lantern"],
  ],
];

export function flurryScenes() {
  return FLASHES.map((F, i) => {
    const S = alive(F.build({ ...F, flash: i }), i);
    S.sounds = (seg) => SOUNDS[i].map(([f, cue, o]) => [f * seg.dur, cue, o]);
    return S;
  });
}

// The blob through the flurry is the one they've known all along (the
// kit's presence, Pr), not a stand-in placed frame by frame: it goes to each
// place in its flash's choreography (kit.js flurryMoves) on its own
// springs, with its own wander and body, so it moves the way it always has:
// it overshoots a little, settles, breathes. Drawn over the scenes, so a cut
// never hides it.
const SIZE = 110; // px
const TALL_SIZE = 92; // (on a phone)
const DART_S = 0.55;

function alive(S, flash) {
  const { enter, update } = S;
  let move = -1;
  S.blob = "pr";
  S.enter = (R, seg) => {
    enter(R, seg);
    move = -1;
    const P = window.Pr;
    P.hue = S.hue;
    P.become("blob");
    P.wander = 3;
  };
  S.update = (t, dt, R, seg) => {
    update(t, dt, R, seg);
    if (R.cur !== seg) return;
    const d = flurryAt(flash, t, seg.dur);
    if (d.move === move) return;
    move = d.move;
    // off to its next place: a dart, or a glide over the whole gap
    const ks = flurryMoves(flash);
    const to = ks[move];
    if (!to || move === 0) return;
    const glide = to[3] === "glide";
    const span = Math.max(DART_S, (to[0] - ks[move - 1][0]) * seg.dur);
    window.Pr.path(
      [[to[1], to[2], 1]],
      glide ? span : DART_S,
      tall() ? TALL_SIZE : SIZE,
      {
        stiff: glide ? 30 : 48,
        // (on a phone it overshoots less: its words are right over it)
        damp: glide ? 9 : tall() ? 11 : 8,
      },
    );
  };
  return S;
}
