// What the browser tests read off the built scene's window: the globals its
// scripts set (onboarding/stage/, engine/stage/kit/), with the members the
// tests use. Declared once here, so a test reads `window.Globe` rather than
// asserting a shape at each use.

import type { JsonObject } from "@portal-protocol/core/v1";

/** The globe's state (onboarding/stage/expanse/globe.js). */
/** The reel's engine (onboarding/stage/reel/engine.js), as far as a tool
 * reaches into it. */
export type ReelEngine = {
  rate: number;
  stats: Record<string, { frames: number }>;
  holdAt: number | null;
  held: boolean;
  now: number;
  resume(): void;
  load(scene: ReelScene): Promise<void>;
  play(segs: ReelSegment[]): Promise<void>;
};
/** A scene of the reel (onboarding/stage/reel/reel.js, "The scene
 * contract"), as far as a tool reaches into it. */
export type ReelScene = {
  id: string;
  /** null for a scene that only speaks. */
  camera?: {
    fov: number;
    position: { x: number; y: number; z: number };
  } | null;
  /** What a drawn scene has written, and where (CSS px). */
  marks?: { what: string; x0: number; y0: number; x1: number; y1: number }[];
  prime?(R: ReelEngine, text: JsonObject | undefined): Promise<void>;
};
/** A segment of the reel: a scene, its words, and when it plays. */
export type ReelSegment = {
  scene: ReelScene;
  text: JsonObject | undefined;
  start: number;
  dur: number;
};

export type SceneGlobe = {
  phase: string;
  grabs?: number;
  formed: number;
  turn: number;
  dots: number;
  land: number;
  gl: boolean;
  at: { x: number; y: number; size: number };
  talk: number;
  pulses: number;
  mark: { i: number; p: number[] } | null;
  flying: boolean;
  orbiting: boolean;
  zooming: boolean;
  camera: { az: number; el: number; dist: number } | null;
  perigee: number | null;
  picking: boolean;
  zoom: number | null;
  chosen: { lat: number; lon: number; i: number } | null;
  parked: boolean;
};

/** What the globe's pixels look like (`Globe.probe`). */
export type GlobeProbe = { lit: number; r: number; g: number; b: number };

/** A dot on the globe under a point of the screen (`Globe.under`). */
export type GlobeUnder = {
  i: number;
  land: boolean;
  lat: number;
  lon: number;
} | null;

/** A point of the air hockey table, in the table's units. */
export type TableAt = { u: number; v: number };

/** Air hockey's state (onboarding/stage/expanse/airhockey.js). */
export type SceneHockey = {
  phase: string;
  hits: number;
  speed: number;
  u: number;
  v: number;
  you: TableAt;
  /** Their mallet's light, 0..1. */
  glow: number;
  far: TableAt;
  result: string | null;
  /** Played again after the welcome: the score so far. */
  score: { you: number; blob: number } | null;
};

/** The beatmaker's state (onboarding/stage/beat/beat.js). */
export type SceneBeat = {
  stage: string;
  level: number;
  final: boolean;
  /** Amplify is pressed and hasn't landed. */
  busy: boolean;
  rows: { id: string; cells: string }[];
  rowsShown: string[];
  deep: boolean;
  playing: boolean;
};

/** The onboarding's look as it recedes (onboarding/stage/look/look.js). */
export type SceneLook = {
  step: number;
  effect: string | null;
  k: number;
  particles: number;
};

/** When the finale's moments came, in seconds into it. */
/** When each part of the finale starts, in seconds from its start; the
 * beats of the way out only once the first name shows. */
export type FinaleTimes = {
  catsAt: number | null;
  catsEnd: number | null;
  outAt?: number;
  exitAt?: number;
  vistaAt?: number;
  goAt?: number;
  logoAt?: number;
  logoEnd?: number;
  holdEnd?: number;
  backAt?: number;
  landAt?: number;
};

/** The finale (onboarding/stage/finale/finale.js). */
export type SceneFinale = {
  phase: string;
  t: number;
  done: boolean;
  times: FinaleTimes | null;
  frames: Record<string, number[]>;
  wall: JsonObject | null;
  /** The wormhole seen from outside, and the far ones (CSS px). */
  hole?: (Round & { far: Round[] }) | null;
};
export type Round = { x: number; y: number; r: number };

/** After the welcome (onboarding/stage/talk/talk.js): the trail's messages
 * (pos: places back from the front), and the camera along it and where it's
 * heading. */
export type SceneTalk = {
  items: { who: string; pos: number; text: string }[];
  camera: number;
  target: number;
  tucked: boolean;
  /** Stepped aside while a moment is up (play.js). */
  aside?: boolean;
};

/** The memory a scene holds, by kind, in MB (memory.js). */
export type Held = {
  textures: number;
  targets: number;
  buffers: number;
  screens: number;
  canvases: number;
  sound: number;
  all: number;
};

declare global {
  interface Window {
    __held: () => Held;
    /** three.js, once the scene's module scripts have run. */
    THREE?: object;
    /** The presence, the blob (engine/stage/kit/presence.js): whether it
     * shows, where it is drawn and how big. */
    Pr: { shown: boolean; sx: number; sy: number; sr: number };
    /** The mood bus (engine/stage/kit/mood.js): its colour now, in degrees. */
    Mood: { hue: number };
    /** The field (engine/stage/kit/field.js): a table point on screen. */
    Field: { screen(u: number, v: number): { x: number; y: number } };
    /** The frame meter (engine/stage/kit/perf.js). */
    Perf: { show(on: boolean): void; report(): JsonObject };
    /** The blob's words (onboarding/stage/words/words.js). */
    Words: { opts: { y?: number }; current(): { text: string } | null };
    /** The look receding (onboarding/stage/look/look.js). */
    Look: { state: SceneLook };
    /** The break (onboarding/stage/break/): the chat's glass, the crack and
     * the arrival. */
    Break: { state: string; taps: number; through: Promise<void> };
    Crack: { center: { x: number; y: number } };
    Arrive: { state: string };
    /** Air hockey (onboarding/stage/expanse/airhockey.js). */
    Hockey: { state: SceneHockey | null };
    /** The globe (onboarding/stage/expanse/globe.js). */
    /** Where things go round the globe on a phone (globe-phone.js). */
    GlobePhone: {
      lay(): { globe: { d: number }; small: { d: number } };
    };
    Globe: {
      state: SceneGlobe | null;
      probe(): GlobeProbe | null;
      screenOf(p: number[]): { x: number; y: number; behind: boolean };
      under(x: number, y: number): GlobeUnder;
    };
    /** The globe's panel (onboarding/stage/expanse/panel.js). */
    GlobePanel: { box(width: number): { left: number; gap: number } };
    /** The beatmaker (onboarding/stage/beat/beat.js). */
    Beat: {
      state: SceneBeat | null;
      lines: string[];
      /** Every hit scheduled lately, and whose it was. */
      played: { row: string; step: number; bar: number; by: string }[];
    };
    /** The beatmaker's robot (onboarding/stage/beat/bot.js). */
    BeatBot: { state: { mode: string; x: number; y: number } | null };
    /** The pads on a phone (onboarding/stage/beat/swipe.js). */
    BeatSwipe: { on: boolean; view: { x: number; y: number } };
    /** The reel (onboarding/stage/reel/reel.js). */
    Reel: {
      rolling: boolean;
      played: number;
      engine: ReelEngine;
      stats: Record<
        string,
        { frames: number; sum: number; worst: number; dts: number[] }
      >;
      program(words: JsonObject): ReelSegment[];
      shotsReady(): Promise<void>;
      shots(): { cat: string; image: HTMLCanvasElement }[];
    };
    /** The finale (onboarding/stage/finale/finale.js). */
    Finale: SceneFinale;
    Talk: SceneTalk;
    /** Where to answer a question (onboarding/stage/chat/reply.js). */
    Reply: { open: boolean };
    /** The sound effects and the mute (onboarding/stage/sound/sfx.js). */
    Sfx: {
      muted: boolean;
      context(): AudioContext | null;
      bus(): GainNode | null;
      play(cue: string, opts?: JsonObject): void;
      prepare(group: string): Promise<void>;
      render(cue: string): Promise<AudioBuffer>;
    };
    /** What a test saw connect straight to the speakers (mute.test.ts). */
    __direct: string[];
    /** Typing while the welcome plays (onboarding/stage/aside/aside.js). */
    Aside: { playing: boolean; thinking: boolean; note: string | null };
    /** The sound cues a test saw played, [cue, seconds into the finale]. */
    __cues: [string, number][];
    /** What a test saw on screen, frame by frame (dots.test.ts). */
    __seen: string[];
    /** Long frames a test records, [ms after its start, length]. */
    __long: number[][];
  }
}
