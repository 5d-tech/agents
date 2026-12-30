// The reel: one sentence across six scenes and a
// flurry, each scene taking the whole room. The blob says it as it goes,
// beside itself: "Imagine an agent that…" plans your trip, trains with you,
// plays with you, tells you stories, builds with you, designs with you, … or
// one that… cooks. teaches. paints. composes. argues. dreams. … anything,
// really.
//
//   reel {lead, scenes: [6], flurryLead, flurry: [6], end, text}   (the
//        agent's words, onboarding/parts/2-scene/lines.ts: `text` has every
//        other word the scenes show, by scene id, the flurry's by place)
//        plays the whole reel, about 47 s, and resolves at its end, with the
//        blob back in the middle of its world (the waves up, the mood calm).
//        Replayed, it does nothing.
//
//   window.Reel
//     play(words)        what the op does (resolves at the end)
//     shots()            [{ cat, id, image }]: a still of each scene shown,
//                        as a canvas at its display size × devicePixelRatio
//                        (for the finale's wall); shotsReady() resolves when
//                        they're all decoded
//     stats              frame times by scene id: { frames, sum, worst,
//                        over20, dts[], gpu[] } (gpu: ms per frame, when
//                        Reel.engine.measureGpu is set and the browser has
//                        EXT_disjoint_timer_query_webgl2)
//     engine             the engine (engine.js), for tests and tools; holdAt
//                        (seconds of reel time) stops the clock there
//     prepare()          loads every drawn scene now (done anyway when idle,
//                        but on a phone, which holds two at a time)
//     played             how many times it has played to its end
//
// ─── The engine (engine.js) ───
// One three.js WebGLRenderer, at devicePixelRatio, in #reel: over the waves,
// under the blob's 2D canvas and its words. A composer (postprocessing,
// half-float) runs: the current scene → the cut (the outgoing scene drawn to
// its own target, and the two put together) → chromatic aberration (only at
// cuts) → bloom (mipmap blur, threshold 1: only what's brighter than white
// blooms, so a scene picks what glows by making it HDR) → neutral tone
// mapping → vignette → grain. A scene that doesn't draw leaves the frame
// see-through: the waves show. Shadow maps are on from the start.
//
// Time is reel time in seconds (Reel.engine.rate scales it); every scene
// lasts a whole number of half-beats (BEAT, 0.8 s), so cuts land on the grid.
//
// ─── The scene contract ───
// A scene is a plain object (scenes/*.js make them):
//
//   id, cat        its id, and its category for the finale's wall
//   hue            its colour (degrees): the mood's, under it
//   beats          how long it holds, in beats of 0.8 s
//   flash          (the flurry's) its place, for its words
//   blob           "mesh": the blob is the engine's mesh, in this scene's
//                  world (R.blob); the kit's Pr hides, and the engine drives
//                  Pr to the mesh's screen place every frame, so the blob's
//                  words (words.js, Words.speak follows Pr.sx/sy) ride with
//                  the mesh. "pr": the kit's Pr is the blob; the scene moves
//                  it (Pr.at, Pr.path)
//   scene, camera  a THREE.Scene and a PerspectiveCamera: when set, the
//                  engine draws them while it's current. Leave them null for
//                  a scene that only speaks (the waves show)
//   still          seconds in: when its still for the wall is taken
//   load(R)        async: builds its scene graph, textures, data. Called a
//                  scene ahead (and every scene when the page is idle); the
//                  engine then compiles its shaders, so its cut never waits
//   prime(R, text) async, optional: what's built from the words (the page,
//                  the plan, the poster's letters, the crossword's grid).
//                  play() primes every scene at its start, in the background
//   resize(w, h, R)    the room changed size (CSS px): its camera's aspect,
//                  any line widths in device px
//   enter(R, seg, prev)   its moment begins. It puts R.blob.group into its
//                  scene and places the blob where it is on screen now
//                  (R.blobAtScreen(camera, distance)), so the cut keeps the
//                  blob in place; says its line: R.say(seg.words, { lead:
//                  seg.lead, … }); shows its words (seg.text); sets the mood
//   update(t, dt, R, seg)   every frame while it's on (t: seconds since it
//                  began; it keeps getting frames through the cut after it,
//                  and can follow that cut: R.cut {t0, dur, mode}): its
//                  camera move, the blob (R.blob.group.position,
//                  R.blob.radius in world units; R.radiusFor(px, cam, p)
//                  gives the radius that shows as px), its light, its own
//                  animation. Everything is a function of t where it can be
//   sounds(seg)    optional: [[seconds, cue, opts], …], a fresh list each
//                  time it's asked: played as its clock passes
//                  each (sound/sfx.js); one sound for what it shows, quiet
//   exit(R, seg)   its moment's over (after the next one's cut): drop its
//                  DOM; keep what's loaded (the reel can play again)
//
// A segment (the list in play() below) is { scene, words, lead, text, cut }:
//   cut  how it comes in: { dur (s, 0.6), mode, … }. Modes:
//        "iris" (the default): at: "blob" | {x, y} | (R) => {x, y} (where
//          it opens), r0, close (true: the outgoing scene closes into `at`
//          instead), rim (THREE.Color, HDR: the light at its edge)
//        "over": the outgoing scene, drawn over the new one by its own
//          alpha, takes itself away (the storybook's page turning)
//        "whip": dir [x, y]: a whip pan, motion-blurred; the new scene's
//          words ride in with it
//        "leak": a light leak burns across and hides the change
//        "wash": the old scene washes off from the bottom (to the waves)
//        and ca (chromatic aberration at the cut), for any
//
// A scene has two layouts: its wide one, and its own for a phone's tall
// screen (kit.js tall(), tallFov()), which keeps clear of the words at the
// top. The layout holds from the reel's start to its end.
//
// What R gives a scene: THREE, renderer, W, H, dpr, now, cut, blob
// (BlobMesh: radius, hue, form, sun, ink, drop, glow, opacity, key(),
// squash()), blobScreen {x, y, r} (CSS px, last frame), blobAtScreen(),
// radiusFor(), say(text, opts) (Words.speak), tag(html, { at, cam, dx, dy,
// hue, cls }) (a panel that pops out of the blob and rides on a world or
// screen point: real text), label(html, at, cam, { cls, show(z) }) (real
// text on a world or screen point), ui (their layer), aberrate(amount),
// handoff (what the scene before left for a match cut: the ring's screen
// place, R.handoff.ring), bloom, grain.
import { createEngine } from "./engine.js";
import { BEAT } from "./kit.js";
import { coastScene } from "./scenes/coast.js";
import { crosswordScene } from "./scenes/crossword.js";
import { flurryScenes } from "./scenes/flurry.js";
import { houseScene } from "./scenes/house.js";
import { posterScene } from "./scenes/poster.js";
import { ringScene } from "./scenes/ring.js";
import { endScene, leadScene } from "./scenes/spoken.js";
import { storyScene } from "./scenes/story.js";

const THREE = window.THREE;
const R = createEngine(document.getElementById("reel"));
/** Every scene, new, with its sounds. */
function cast() {
  const S = {
    lead: leadScene(),
    coast: coastScene(),
    ring: ringScene(),
    crossword: crosswordScene(),
    story: storyScene(),
    house: houseScene(),
    poster: posterScene(),
    flurry: flurryScenes(),
    end: endScene(),
  };

  // What each scene sounds like (sound/sfx.js "reel.*"), on its own clock in
  // seconds: one signature sound tied to what it shows, quiet, and a faint
  // bed under a few. The lead and the end are silent; the flurry's are in
  // flurry.js, and its whip pans each get a swish (engine.js).
  const at = (ts, cue, o) => ts.map((t) => [t, cue, o]);
  S.coast.sounds = () => [
    [0, "reel.sea"],
    [1.15, "reel.pin", { i: 0 }],
    [2.3, "reel.pin", { i: 1 }],
    [3.15, "reel.pin", { i: 2 }],
  ];
  // a heartbeat on each landing (T0 0.8, a bounce 0.4), then "20 min, done"
  S.ring.sounds = () => [
    ...at([0.8, 1.2, 1.6, 2, 2.4, 2.8, 3.2, 3.6], "reel.heart"),
    [4.12, "reel.done"],
  ];
  // the night sea, and a clack as each letter of ORBIT is stamped
  S.crossword.sounds = () => [
    [0.2, "reel.water"],
    ...[0, 1, 2, 3, 4].map((i) => [1.2 + i * 0.4, "reel.tile", { i }]),
  ];
  // the ink drop landing, then the pen as the words ink in
  S.story.sounds = () => [
    [0.8, "reel.splash"],
    [0.95, "reel.pen"],
  ];
  // the page turning over into it, the walls going up, the tiles landing
  S.house.sounds = () => [
    [0.05, "reel.page"],
    [0.95, "reel.build"],
    [2, "reel.tiles"],
  ];
  // each letter landing heavy in the grid, then "Bolder"
  S.poster.sounds = () => [
    ...at([0.8, 1.2, 1.6, 2], "reel.thunk"),
    [2.3, "reel.bold"],
  ];

  return S;
}
let S = cast();
const drawn = () => [
  S.coast,
  S.ring,
  S.crossword,
  S.story,
  S.house,
  S.poster,
  ...S.flurry,
];
R.scenes = drawn();
// Short enough to keep the pace, never more than about a third of a flash.
const FLURRY_CUTS = [
  { mode: "whip", dir: [1, 0], dur: 0.45, ca: 0.0015 },
  { mode: "whip", dir: [0, -1], dur: 0.42, ca: 0.0015 },
  { mode: "whip", dir: [-1, 0], dur: 0.42, ca: 0.0015 },
  { mode: "whip", dir: [0, 1], dur: 0.42, ca: 0.0015 },
  { mode: "whip", dir: [1, 0], dur: 0.42, ca: 0.0015 },
  { mode: "leak", dur: 0.55, ca: 0.001 },
];

/** The reel's segments, from the agent's words. */
function program({
  lead = "",
  scenes = [],
  flurryLead = "",
  flurry = [],
  end = "",
  text = {},
}) {
  // "Imagine an agent that…" → each fragment's small lead, "an agent that"
  const small = String(lead)
    .replace(/^\s*imagine\s+/i, "")
    .replace(/[….\s]+$/, "");
  const list = [
    { scene: S.lead, words: lead },
    {
      scene: S.coast,
      words: scenes[0],
      lead: small,
      cut: { dur: 0.75, at: "blob", rim: new THREE.Color(2.4, 1.2, 0.6) },
    },
    {
      scene: S.ring,
      words: scenes[1],
      lead: small,
      cut: { dur: 0.65, at: "blob", rim: new THREE.Color(2.6, 0.7, 1.0) },
    },
    {
      scene: S.crossword,
      words: scenes[2],
      lead: small,
      cut: {
        dur: 0.7,
        at: (r) => r.handoff?.ring ?? r.blobScreen,
        r0: (r) => (r.handoff?.ring?.r ?? 60) * 1.25,
        rim: new THREE.Color(1.2, 0.9, 2.8),
      },
    },
    {
      scene: S.story,
      words: scenes[3],
      lead: small,
      cut: { dur: 0.7, at: "blob", rim: new THREE.Color(2.2, 1.6, 0.9) },
    },
    {
      scene: S.house,
      words: scenes[4],
      lead: small,
      cut: { dur: 0.8, mode: "over" },
    },
    {
      scene: S.poster,
      words: scenes[5],
      lead: small,
      cut: { dur: 0.6, at: "blob", rim: new THREE.Color(3.0, 1.0, 0.6) },
    },
    // the flurry: whip pans, faster, then a light leak into the last, slower
    ...S.flurry.map((scene, i) => ({
      scene,
      words: flurry[i],
      lead: flurryLead,
      cut: FLURRY_CUTS[i],
    })),
    // the last flash washes back to the waves
    { scene: S.end, words: end, cut: { mode: "wash", dur: 1.2 } },
  ].filter((s) => s.words);
  // each scene's own words: by its id (the flurry's, by its place)
  for (const s of list)
    s.text =
      s.scene.flash != null ? text.flurry?.[s.scene.flash] : text[s.scene.id];
  let at = 0;
  for (const s of list) {
    s.start = at;
    s.dur = s.scene.beats * BEAT;
    at += s.dur;
  }
  return list;
}

/** Plays the reel; resolves at its end. */
async function play(words) {
  const P = window.Pr;
  // level and centred, slowly over the lead, so a camera already there
  // doesn't move and one that isn't drifts back; the blob's drift fades
  window.Cam?.move({ x: 0.5, y: 0.5, zoom: 1, roll: 0, follow: 0, ease: 2 });
  P.wander = 0;
  // one layout from here to the end, and every scene framed for it
  window.E.layout.keep("reel");
  for (const s of R.scenes) s.resize?.(R.W, R.H, R);
  const segs = program(words);
  // the first drawn scene must be ready before its cut (it loads when the
  // page is idle; if it isn't done, the lead covers it, or we wait)
  R.lean = window.E.layout.phone;
  const first = segs.find((s) => s.scene.load);
  if (first) await R.load(first.scene);
  R.bring(first);
  // the scenes that draw with their words (the page, the poster's letters)
  // do it now, in the background, long before their cuts
  // (on a phone, each as it's brought: engine.js, "Lean")
  const primed = segs
    .filter((s) => s.scene.prime && !R.lean)
    .reduce(
      (p, s) =>
        p.then(() => R.load(s.scene)).then(() => s.scene.prime(R, s.text)),
      Promise.resolve(),
    );
  primed.catch((e) => console.error("reel: could not prime", e));
  rolling = true;
  try {
    await R.play(segs);
  } finally {
    rolling = false;
    window.E.layout.free("reel");
  }
  // On a phone, all of it is given back: the finale needs the room.
  if (R.lean) {
    R.shut();
    S = cast();
    R.scenes = drawn();
  }
  // back in the blob's world, in the middle, calm
  P.hue = null;
  P.become("blob");
  P.at(0.5, 0.44, 140, 1);
  window.Mood?.set({ tone: "calm", energy: 0.3, hue: null, ease: 1.2 });
  window.Reel.played++;
  window.Sfx?.drop("reel");
  window.Sfx?.after("reel");
}

// Held (E.hold: an aside), reel time stands still where it is, and runs
// on from there after.
let rolling = false;
window.E.pausers.push({
  pause() {
    if (rolling) R.holdAt = R.now;
  },
  resume() {
    if (rolling && R.holdAt != null) R.resume();
  },
});

// Cut short by a reload, the reel plays again, and the title drop after it
// (they're sent together: finale.js says for how long).
window.E.replayAgain.reel = 65;

window.E.ops.reel = async (o = {}) => {
  if (window.E.replaying()) return;
  await play(o);
};

// every drawn scene, in order, one after another
const prepare = () =>
  R.scenes.reduce(
    (p, s) =>
      p
        // (not during the chat's ripple, chat.js)
        .then(() => window.Chat?.calm)
        .then(() => R.load(s)),
    Promise.resolve(),
  );
window.Reel = {
  played: 0,
  get rolling() {
    return rolling;
  },
  play,
  prepare,
  shots: R.shots,
  shotsReady: R.shotsReady,
  stats: R.stats,
  engine: R,
  get scenes() {
    return S;
  },
  /** The reel's next (the beatmaker is closing): on a phone, its first
   * scene loads now, as nothing was loaded ahead. */
  near() {
    if (window.E.layout.phone) R.load(S.coast);
  },
  program,
};
// the first scene loads once the page is idle, long before the reel
// (not on a phone: held all that time, it's over 200 MB, and an iPhone
// reloads a page that holds too much)
function ahead() {
  // (hidden with no size yet, it isn't known which layout it is)
  if (window.E.layout.name === null) setTimeout(ahead, 1000);
  else if (!window.E.layout.phone) prepare();
}
(window.requestIdleCallback || setTimeout)(ahead, { timeout: 4000 });
