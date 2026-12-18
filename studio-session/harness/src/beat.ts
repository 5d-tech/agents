// The beat document: the one source of truth for a song, and the ops that
// change it. `apply` is pure and runs in both places: the harness (to check
// edits and rebuild the beat from the log) and the scene (built into
// dist/stage.html as `window.Beat` by scripts/build-stage.ts).
//
// Every op sets a value rather than toggling one, so applying the same op
// twice leaves the same beat. Times are in 16th notes from the song's start.

import type { JsonObject, JsonValue } from "@portal-protocol/core/v1";
// Types only: ops.ts holds the typebox schemas, which must stay out of the
// scene's bundle.
import type { HitInput, NoteInput, TrackInput, WireOp } from "./ops.ts";

export type { WireOp };

/** The most bars a song can have. */
export const MAX_BARS = 36;
/** The fewest bars a song can have. */
export const MIN_BARS = 1;
/** The most tracks a song can have (a soft cap that keeps snapshots small). */
export const MAX_TRACKS = 16;
/** 16th notes per 4/4 bar. */
export const STEPS_PER_BAR = 16;
export const MIN_TEMPO = 40;
export const MAX_TEMPO = 220;

/** The effects a track can show as levers. Each value is 0..1; the scene
 * maps it to real units (seconds, hertz, decibels). */
export const LEVERS = [
  "volume",
  "pan",
  "reverb",
  "delay",
  "eqLow",
  "eqMid",
  "eqHigh",
  "filter",
  "drive",
  "comp",
] as const;
export type LeverKind = (typeof LEVERS)[number];

export const SCALES = [
  "major",
  "minor",
  "dorian",
  "phrygian",
  "mixolydian",
  "harmonicMinor",
  "pentatonicMinor",
  "pentatonicMajor",
  "blues",
] as const;
export type Scale = (typeof SCALES)[number];

export const ROOTS = [
  "C",
  "C#",
  "D",
  "D#",
  "E",
  "F",
  "F#",
  "G",
  "G#",
  "A",
  "A#",
  "B",
] as const;
export type Root = (typeof ROOTS)[number];

/** One drum hit: when, and how hard (0..1]. `roll` repeats it that many times
 * evenly inside its one 16th step (2 = 32nds, 3 = triplet ratchet, 4 = 64ths);
 * absent means once. */
export type Hit = { at: number; vel: number; roll?: 2 | 3 | 4 };
/** One note: MIDI pitch, start, length (both in 16ths), and velocity (0..1]. */
export type Note = { p: number; at: number; len: number; vel: number };
/** One effect lever on a track, with the agent's plain explanation. */
export type Lever = { kind: LeverKind; value: number; note?: string };

/** One instrument row. Drum tracks hold `hits`; melodic tracks hold `notes`. */
export type Track = {
  id: string;
  name: string;
  kind: "drums" | "melodic";
  /** A sample path (`samples/…`) or a synth preset name (`synth:…`). */
  sound: string;
  hits: Hit[];
  notes: Note[];
  levers: Lever[];
  mute: boolean;
  solo: boolean;
  /** Its effect levers are hidden in the studio. A view choice, saved with
   * the beat so a reload or riff shows the same rows. */
  folded: boolean;
};

/** The colours an artist's own look may set, on top of its era theme. Each is
 * a CSS custom property in stage/tokens.css. */
export const LOOK_TOKENS = [
  "bg",
  "panel",
  "panel-2",
  "ink",
  "body",
  "muted",
  "accent",
  "drums",
  "bubble-me",
  "bubble-them",
] as const;
export type LookToken = (typeof LOOK_TOKENS)[number];
/** An artist's palette: every token, as #rrggbb. */
export type Look = Record<LookToken, string>;

/** A #rrggbb colour, lowercased, or undefined for anything else. */
const hexOf = (c: JsonValue | undefined): string | undefined =>
  String(c) === c && /^#[0-9a-f]{6}$/i.test(c) ? c.toLowerCase() : undefined;

/** The palette when every token is a #rrggbb colour and the text reads on
 * its backgrounds; null otherwise. */
export function cleanLook(value: JsonValue | undefined): Look | null {
  if (!isObject(value)) return null;
  // SAFETY: every LOOK_TOKENS key is set in the loop below, or we return null.
  const look = {} as Look;
  for (const k of LOOK_TOKENS) {
    const c = hexOf(value[k]);
    if (c === undefined) return null;
    look[k] = c;
  }
  const reads = (fg: string, bg: string, min: number) =>
    contrast(fg, bg) >= min;
  const ok =
    reads(look.ink, look.bg, 7) &&
    reads(look.ink, look.panel, 4.5) &&
    reads(look.body, look.bg, 4.5) &&
    reads(look.body, look.panel, 4.5) &&
    reads(look.muted, look.bg, 4.5) &&
    reads(look.muted, look.panel, 4.5) &&
    reads(look.ink, look["panel-2"], 4.5) &&
    Math.max(
      contrast("#ffffff", look.accent),
      contrast("#111111", look.accent),
    ) >= 4.5 &&
    reads("#ffffff", look["bubble-them"], 4.5) &&
    reads(look.ink, look["bubble-me"], 4.5);
  return ok ? look : null;
}

/** WCAG contrast ratio of two #rrggbb colours. */
export function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const channel = (i: number) => {
      const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
  };
  const [x, y] = [lum(a), lum(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** The studio looks the scene can take (stage/themes.css has one block each). */
export const THEMES = [
  "studio",
  "jazz-50s",
  "motown-60s",
  "psychedelic-60s",
  "funk-70s",
  "disco-70s",
  "rock-70s",
  "synthwave-80s",
  "golden-era-90s",
  "y2k-2000s",
  "trap-2010s",
  "modern-2020s",
  "classical",
] as const;
export type Theme = (typeof THEMES)[number];

/** Who the person is making the beat with. */
export type Persona = {
  name: string;
  color?: string;
  /** Short in-character lines the scene shows while the agent works. */
  lines?: string[];
};

/** The whole song. */
export type Beat = {
  v: 1;
  tempo: number;
  root: Root;
  scale: Scale;
  /** 0 straight, 1 full triplet swing on the off 16ths. */
  swing: number;
  bars: number;
  metronome: boolean;
  persona: Persona | null;
  /** The studio's look: one of THEMES. */
  theme: Theme;
  /** The artist's own palette over the theme, or null for the theme's. */
  look: Look | null;
  tracks: Track[];
};

/** A change to the beat, as the harness builds it. `by` marks who sent it:
 * the scene's own edits carry an id so the scene can skip their echo. What
 * arrives from the wire is the looser `WireOp` (ops.ts), which `apply` checks. */
export type Op = { by?: string } & (
  | {
      op: "setTransport";
      tempo?: number;
      root?: Root;
      scale?: Scale;
      swing?: number;
      bars?: number;
      metronome?: boolean;
    }
  | { op: "setPersona"; persona: Persona | null }
  | { op: "setTheme"; theme: Theme }
  | { op: "setLook"; look: Look | null }
  | { op: "addTrack"; track: Track; index?: number }
  | { op: "removeTrack"; id: string }
  | {
      op: "updateTrack";
      id: string;
      name?: string;
      sound?: string;
      mute?: boolean;
      solo?: boolean;
      folded?: boolean;
    }
  | { op: "moveTrack"; id: string; index: number }
  | { op: "setHits"; id: string; hits: Hit[] }
  | { op: "setHit"; id: string; at: number; vel: number; roll?: 2 | 3 | 4 }
  | { op: "setNotes"; id: string; notes: Note[] }
  | {
      op: "setLever";
      id: string;
      kind: LeverKind;
      value: number;
      note?: string;
    }
  | { op: "removeLever"; id: string; kind: LeverKind }
);
/** The op of one kind. */
export type OpOf<K extends Op["op"]> = Extract<Op, { op: K }>;

/** A new, empty song. */
export function emptyBeat(): Beat {
  return {
    v: 1,
    tempo: 90,
    root: "C",
    scale: "minor",
    swing: 0,
    bars: 8,
    metronome: false,
    persona: null,
    theme: "studio",
    look: null,
    tracks: [],
  };
}

/** The value a lever starts at when it is added without one. */
export function leverDefault(kind: LeverKind): number {
  if (kind === "volume") return 0.8;
  if (kind === "pan" || kind.startsWith("eq")) return 0.5;
  if (kind === "filter") return 1;
  return 0.25;
}

/** `n` held between `lo` and `hi`. */
const clamp = (n: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, n));
/** A finite number: a value from the wire may be anything, whatever its
 * type says (`Number.isFinite` is false for every non-number). */
const isNum = (n: number | undefined): n is number => Number.isFinite(n);
/** A non-empty string of at most `max` characters (`String(s) === s` holds
 * only for a string). */
const isStr = (s: string | undefined, max = 200): s is string =>
  String(s) === s && s.length > 0 && s.length <= max;
/** A JSON object (not an array, not null). */
const isObject = (v: JsonValue | undefined): v is JsonObject =>
  Object.prototype.toString.call(v) === "[object Object]";

/** The song's length in 16ths. */
export const totalSteps = (b: Beat) => b.bars * STEPS_PER_BAR;

/** Up to 12 non-empty lines of at most 70 characters, or undefined when
 * none are left. */
const cleanLines = (l: string[] | undefined): string[] | undefined => {
  const lines = Array.isArray(l)
    ? l.filter((x) => isStr(x, 70)).slice(0, 12)
    : [];
  return lines.length ? lines : undefined;
};

/** `{ roll }` for 2, 3 or 4, else nothing. */
const cleanRoll = (h: { roll?: number }): { roll?: 2 | 3 | 4 } =>
  h.roll === 2 || h.roll === 3 || h.roll === 4 ? { roll: h.roll } : {};

/** Hits within the song, one per step, sorted. */
function cleanHits(hits: HitInput[] | undefined, steps: number): Hit[] | null {
  if (!Array.isArray(hits)) return null;
  const by = new Map<number, Hit>();
  for (const h of hits) {
    if (!h || !isNum(h.at) || !isNum(h.vel)) return null;
    const at = Math.round(h.at);
    if (at < 0 || at >= steps || h.vel <= 0) continue;
    by.set(at, { at, vel: clamp(h.vel, 0.05, 1), ...cleanRoll(h) });
  }
  return [...by.values()].sort((a, b) => a.at - b.at);
}

/** Notes within the song and the MIDI range, sorted by start. */
function cleanNotes(
  notes: NoteInput[] | undefined,
  steps: number,
): Note[] | null {
  if (!Array.isArray(notes) || notes.length > 2000) return null;
  const out: Note[] = [];
  for (const n of notes) {
    if (!n || !isNum(n.p) || !isNum(n.at) || !isNum(n.len) || !isNum(n.vel))
      return null;
    const at = Math.round(n.at);
    if (at < 0 || at >= steps) continue;
    out.push({
      p: clamp(Math.round(n.p), 0, 127),
      at,
      len: clamp(Math.round(n.len), 1, steps - at),
      vel: clamp(n.vel, 0.05, 1),
    });
  }
  return out.sort((a, b) => a.at - b.at || a.p - b.p);
}

/** A track checked and cleaned, or null when it can't be used. */
function cleanTrack(r: TrackInput | undefined, steps: number): Track | null {
  if (!r) return null;
  if (!isStr(r.id, 40) || !isStr(r.name, 60) || !isStr(r.sound, 200))
    return null;
  if (r.kind !== "drums" && r.kind !== "melodic") return null;
  const hits = cleanHits(r.hits ?? [], steps);
  const notes = cleanNotes(r.notes ?? [], steps);
  if (!hits || !notes || !Array.isArray(r.levers ?? [])) return null;
  const levers: Lever[] = [];
  for (const l of r.levers ?? []) {
    if (!LEVERS.includes(l?.kind) || !isNum(l.value)) return null;
    if (levers.some((x) => x.kind === l.kind)) continue;
    const lever: Lever = { kind: l.kind, value: clamp(l.value, 0, 1) };
    if (isStr(l.note, 300)) lever.note = l.note;
    levers.push(lever);
  }
  return {
    id: r.id,
    name: r.name,
    kind: r.kind,
    sound: r.sound,
    hits: r.kind === "drums" ? hits : [],
    notes: r.kind === "melodic" ? notes : [],
    levers,
    mute: r.mute === true,
    solo: r.solo === true,
    folded: r.folded === true,
  };
}

/** Applies one op. Returns the new beat, or an error saying why the op
 * can't apply; the beat passed in is never changed. */
export function apply(
  beat: Beat,
  op: WireOp,
): { beat: Beat } | { error: string } {
  const b: Beat = { ...beat, tracks: beat.tracks.slice() };
  const at = (id: string) => b.tracks.findIndex((t) => t.id === id);
  const track = (id: string) => {
    const i = at(id);
    const current = b.tracks[i];
    if (!current) return null;
    const t = { ...current };
    b.tracks[i] = t;
    return t;
  };
  const steps = totalSteps(b);
  switch (op?.op) {
    case "setTransport": {
      if (op.tempo !== undefined) {
        if (!isNum(op.tempo)) return { error: "tempo must be a number" };
        b.tempo = clamp(Math.round(op.tempo), MIN_TEMPO, MAX_TEMPO);
      }
      if (op.root !== undefined) {
        if (!ROOTS.includes(op.root))
          return { error: `unknown root ${op.root}` };
        b.root = op.root;
      }
      if (op.scale !== undefined) {
        if (!SCALES.includes(op.scale))
          return { error: `unknown scale ${op.scale}` };
        b.scale = op.scale;
      }
      if (op.swing !== undefined) {
        if (!isNum(op.swing)) return { error: "swing must be a number" };
        b.swing = clamp(op.swing, 0, 1);
      }
      if (op.metronome !== undefined) b.metronome = op.metronome === true;
      if (op.bars !== undefined) {
        if (!isNum(op.bars)) return { error: "bars must be a number" };
        b.bars = clamp(Math.round(op.bars), MIN_BARS, MAX_BARS);
        // Fewer bars drop what falls past the new end.
        const end = totalSteps(b);
        b.tracks = b.tracks.map((t) => ({
          ...t,
          hits: t.hits.filter((h) => h.at < end),
          notes: t.notes
            .filter((n) => n.at < end)
            .map((n) => ({ ...n, len: Math.min(n.len, end - n.at) })),
        }));
      }
      return { beat: b };
    }
    case "setPersona": {
      if (op.persona === null) b.persona = null;
      else if (isStr(op.persona?.name, 80)) {
        const persona: Persona = { name: op.persona.name };
        if (
          isStr(op.persona.color, 9) &&
          /^#[0-9a-f]{3,8}$/i.test(op.persona.color)
        )
          persona.color = op.persona.color;
        const lines = cleanLines(op.persona.lines);
        if (lines) persona.lines = lines;
        b.persona = persona;
      } else return { error: "persona needs a name" };
      return { beat: b };
    }
    case "setTheme": {
      if (!THEMES.includes(op.theme))
        return { error: `unknown theme ${op.theme}` };
      // A new era drops the artist palette made for the old one.
      if (b.theme !== op.theme) b.look = null;
      b.theme = op.theme;
      return { beat: b };
    }
    case "setLook": {
      if (op.look === null) b.look = null;
      else {
        const look = cleanLook(op.look);
        if (!look)
          return {
            error: "the look needs every colour as #rrggbb, with readable text",
          };
        b.look = look;
      }
      return { beat: b };
    }
    case "addTrack": {
      if (b.tracks.length >= MAX_TRACKS)
        return { error: `a song holds at most ${MAX_TRACKS} tracks` };
      const t = cleanTrack(op.track, steps);
      if (!t) return { error: "the track is not valid" };
      if (at(t.id) >= 0) return { error: `track ${t.id} already exists` };
      const i = isNum(op.index)
        ? clamp(Math.round(op.index), 0, b.tracks.length)
        : b.tracks.length;
      b.tracks.splice(i, 0, t);
      return { beat: b };
    }
    case "removeTrack": {
      const i = at(op.id);
      if (i < 0) return { error: `no track ${op.id}` };
      b.tracks.splice(i, 1);
      return { beat: b };
    }
    case "updateTrack": {
      const t = track(op.id);
      if (!t) return { error: `no track ${op.id}` };
      if (op.name !== undefined) {
        if (!isStr(op.name, 60)) return { error: "name is not valid" };
        t.name = op.name;
      }
      if (op.sound !== undefined) {
        if (!isStr(op.sound, 200)) return { error: "sound is not valid" };
        t.sound = op.sound;
      }
      if (op.mute !== undefined) t.mute = op.mute === true;
      if (op.solo !== undefined) t.solo = op.solo === true;
      if (op.folded !== undefined) t.folded = op.folded === true;
      return { beat: b };
    }
    case "moveTrack": {
      const i = at(op.id);
      if (i < 0 || !isNum(op.index)) return { error: `no track ${op.id}` };
      const [t] = b.tracks.splice(i, 1);
      if (!t) return { error: `no track ${op.id}` };
      b.tracks.splice(clamp(Math.round(op.index), 0, b.tracks.length), 0, t);
      return { beat: b };
    }
    case "setHits": {
      const t = track(op.id);
      if (!t || t.kind !== "drums") return { error: `no drum track ${op.id}` };
      const hits = cleanHits(op.hits, steps);
      if (!hits) return { error: "hits are not valid" };
      t.hits = hits;
      return { beat: b };
    }
    case "setHit": {
      const t = track(op.id);
      if (!t || t.kind !== "drums") return { error: `no drum track ${op.id}` };
      if (!isNum(op.at) || !isNum(op.vel)) return { error: "hit is not valid" };
      const step = Math.round(op.at);
      if (step < 0 || step >= steps)
        return { error: "hit is outside the song" };
      const rest = t.hits.filter((h) => h.at !== step);
      t.hits =
        op.vel > 0
          ? [
              ...rest,
              { at: step, vel: clamp(op.vel, 0.05, 1), ...cleanRoll(op) },
            ].sort((x, y) => x.at - y.at)
          : rest;
      return { beat: b };
    }
    case "setNotes": {
      const t = track(op.id);
      if (!t || t.kind !== "melodic")
        return { error: `no melodic track ${op.id}` };
      const notes = cleanNotes(op.notes, steps);
      if (!notes) return { error: "notes are not valid" };
      t.notes = notes;
      return { beat: b };
    }
    case "setLever": {
      const t = track(op.id);
      if (!t) return { error: `no track ${op.id}` };
      if (!LEVERS.includes(op.kind))
        return { error: `unknown lever ${op.kind}` };
      if (!isNum(op.value)) return { error: "lever value must be a number" };
      const old = t.levers.find((l) => l.kind === op.kind);
      const lever: Lever = { kind: op.kind, value: clamp(op.value, 0, 1) };
      if (isStr(op.note, 300)) lever.note = op.note;
      else if (old?.note) lever.note = old.note;
      t.levers = old
        ? t.levers.map((l) => (l.kind === op.kind ? lever : l))
        : [...t.levers, lever];
      // A new effect shows itself, even on a track whose effects were hidden.
      if (!old) t.folded = false;
      return { beat: b };
    }
    case "removeLever": {
      const t = track(op.id);
      if (!t) return { error: `no track ${op.id}` };
      t.levers = t.levers.filter((l) => l.kind !== op.kind);
      return { beat: b };
    }
    default:
      return { error: `unknown op ${Object(op).op}` };
  }
}

/** What applying a list of ops did: the new beat, the ops that applied, and
 * why each of the others didn't. */
export type Applied = { beat: Beat; applied: WireOp[]; errors: string[] };

/** Applies ops in order, keeping the ones that apply and noting the rest. */
export function applyAll(beat: Beat, ops: readonly WireOp[]): Applied {
  let b = beat;
  const applied: WireOp[] = [];
  const errors: string[] = [];
  for (const op of ops) {
    const r = apply(b, op);
    if ("error" in r) errors.push(r.error);
    else {
      b = r.beat;
      applied.push(op);
    }
  }
  return { beat: b, applied, errors };
}

/** A string, or undefined for anything else. */
const strOf = (v: JsonValue | undefined) => (String(v) === v ? v : undefined);

/** A list from a snapshot, one item per element: an absent or null list is
 * empty; null (not a list, or an element that doesn't fit) is returned for a
 * list that can't be used. */
function listOf<T>(
  v: JsonValue | undefined,
  one: (x: JsonValue) => T | undefined,
): T[] | null {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) return null;
  const out: T[] = [];
  for (const x of v) {
    const item = one(x);
    if (item === undefined) return null;
    out.push(item);
  }
  return out;
}

/** A hit from a snapshot, or undefined without a numeric time and velocity. */
function hitInput(h: JsonValue): HitInput | undefined {
  if (!isObject(h) || !Number.isFinite(h.at) || !Number.isFinite(h.vel))
    return undefined;
  const hit: HitInput = { at: Number(h.at), vel: Number(h.vel) };
  if (Number.isFinite(h.roll)) hit.roll = Number(h.roll);
  return hit;
}

/** A note from a snapshot, or undefined without its four numbers. */
function noteInput(n: JsonValue): NoteInput | undefined {
  if (
    !isObject(n) ||
    !Number.isFinite(n.p) ||
    !Number.isFinite(n.at) ||
    !Number.isFinite(n.len) ||
    !Number.isFinite(n.vel)
  )
    return undefined;
  return {
    p: Number(n.p),
    at: Number(n.at),
    len: Number(n.len),
    vel: Number(n.vel),
  };
}

/** A lever from a snapshot, or undefined without a known kind and a number. */
function leverInput(l: JsonValue): Lever | undefined {
  if (!isObject(l) || !Number.isFinite(l.value)) return undefined;
  const kind = LEVERS.find((k) => k === l.kind);
  if (kind === undefined) return undefined;
  const lever: Lever = { kind, value: Number(l.value) };
  const note = strOf(l.note);
  if (note !== undefined) lever.note = note;
  return lever;
}

/** A track from a snapshot as an `addTrack` op carries it, or undefined when
 * it can't be one; `cleanTrack` checks the rest when the op applies. */
function trackInput(t: JsonValue): TrackInput | undefined {
  if (!isObject(t)) return undefined;
  const id = strOf(t.id);
  const name = strOf(t.name);
  const sound = strOf(t.sound);
  const kind = (["drums", "melodic"] as const).find((k) => k === t.kind);
  const hits = listOf(t.hits, hitInput);
  const notes = listOf(t.notes, noteInput);
  const levers = listOf(t.levers, leverInput);
  if (
    id === undefined ||
    name === undefined ||
    sound === undefined ||
    kind === undefined ||
    !hits ||
    !notes ||
    !levers
  )
    return undefined;
  return {
    id,
    name,
    kind,
    sound,
    hits,
    notes,
    levers,
    mute: t.mute === true,
    solo: t.solo === true,
    folded: t.folded === true,
  };
}

/** A snapshot's transport field that is absent or a finite number. */
const numberOrAbsent = (n: JsonValue | undefined) =>
  n === undefined || Number.isFinite(n);

/** A beat read back from a snapshot, or null when it isn't one. Each field
 * is checked on its own, so one that doesn't fit costs only itself. */
export function parseBeat(value: JsonValue | undefined): Beat | null {
  if (!isObject(value) || value.v !== 1 || !Array.isArray(value.tracks))
    return null;
  const ops: Op[] = [];
  const root = ROOTS.find((r) => r === value.root);
  const scale = SCALES.find((r) => r === value.scale);
  if (
    numberOrAbsent(value.tempo) &&
    numberOrAbsent(value.swing) &&
    numberOrAbsent(value.bars) &&
    (value.root === undefined || root !== undefined) &&
    (value.scale === undefined || scale !== undefined)
  ) {
    const transport: OpOf<"setTransport"> = {
      op: "setTransport",
      metronome: value.metronome === true,
    };
    if (Number.isFinite(value.bars)) transport.bars = Number(value.bars);
    if (Number.isFinite(value.tempo)) transport.tempo = Number(value.tempo);
    if (root !== undefined) transport.root = root;
    if (scale !== undefined) transport.scale = scale;
    if (Number.isFinite(value.swing)) transport.swing = Number(value.swing);
    ops.push(transport);
  }
  const p = value.persona;
  if (
    isObject(p) &&
    isStr(String(p.name) === p.name ? p.name : undefined, 80)
  ) {
    const persona: Persona = { name: String(p.name) };
    if (String(p.color) === p.color) persona.color = p.color;
    if (Array.isArray(p.lines))
      persona.lines = p.lines.flatMap((x) => (String(x) === x ? [x] : []));
    ops.push({ op: "setPersona", persona });
  }
  const theme = THEMES.find((t) => t === value.theme);
  if (theme !== undefined) ops.push({ op: "setTheme", theme });
  const look = cleanLook(value.look);
  if (look) ops.push({ op: "setLook", look });
  let b = applyAll(emptyBeat(), ops).beat;
  for (const t of value.tracks) {
    const track = trackInput(t);
    if (track) b = applyAll(b, [{ op: "addTrack", track }]).beat;
  }
  return b;
}

/** The ops that turn beat `a` into beat `b`, for undo, redo and going back to
 * an earlier version. Applying them to `a` gives exactly `b`
 * (tests/undo.test.ts). A track the ops can't edit into shape (its kind
 * changed, a lever's note was dropped, its levers are in another order) is
 * removed and added back whole. Growing the song comes first so parts fit;
 * shrinking comes last. */
export function diffBeats(a: Beat, b: Beat): Op[] {
  const same = <T>(x: T, y: T) => JSON.stringify(x) === JSON.stringify(y);
  const before: Op[] = [];
  const ops: Op[] = [];
  const after: Op[] = [];

  const t: OpOf<"setTransport"> = { op: "setTransport" };
  if (a.tempo !== b.tempo) t.tempo = b.tempo;
  if (a.root !== b.root) t.root = b.root;
  if (a.scale !== b.scale) t.scale = b.scale;
  if (a.swing !== b.swing) t.swing = b.swing;
  if (a.metronome !== b.metronome) t.metronome = b.metronome;
  if (a.bars !== b.bars) t.bars = b.bars;
  if (Object.keys(t).length > 1) (b.bars > a.bars ? before : after).push(t);
  if (a.theme !== b.theme) ops.push({ op: "setTheme", theme: b.theme });
  if (!same(a.look, b.look)) ops.push({ op: "setLook", look: b.look });
  if (!same(a.persona, b.persona))
    ops.push({ op: "setPersona", persona: b.persona });

  // Tracks in both that only a remove and re-add can turn into b's.
  const whole = new Set(
    b.tracks
      .filter((y) => {
        const x = a.tracks.find((k) => k.id === y.id);
        if (!x) return false;
        if (x.kind !== y.kind) return true;
        if (
          y.levers.some(
            (l) => !l.note && x.levers.find((k) => k.kind === l.kind)?.note,
          )
        )
          return true;
        // set/removeLever keep a's order and append new kinds in b's order.
        const kept = x.levers
          .filter((l) => y.levers.some((k) => k.kind === l.kind))
          .map((l) => l.kind);
        const added = y.levers
          .filter((l) => !x.levers.some((k) => k.kind === l.kind))
          .map((l) => l.kind);
        return !same(
          [...kept, ...added],
          y.levers.map((l) => l.kind),
        );
      })
      .map((y) => y.id),
  );
  const inB = new Set(
    b.tracks.filter((x) => !whole.has(x.id)).map((x) => x.id),
  );
  const inA = new Set(
    a.tracks.filter((x) => !whole.has(x.id)).map((x) => x.id),
  );
  for (const x of a.tracks)
    if (!inB.has(x.id)) ops.push({ op: "removeTrack", id: x.id });
  b.tracks.forEach((x, index) => {
    if (!inA.has(x.id)) ops.push({ op: "addTrack", track: x, index });
  });
  for (const y of b.tracks) {
    const x = inA.has(y.id) ? a.tracks.find((k) => k.id === y.id) : undefined;
    if (!x) continue;
    const u: OpOf<"updateTrack"> = {
      op: "updateTrack",
      id: y.id,
    };
    if (x.name !== y.name) u.name = y.name;
    if (x.sound !== y.sound) u.sound = y.sound;
    if (x.mute !== y.mute) u.mute = y.mute;
    if (x.solo !== y.solo) u.solo = y.solo;
    if (Object.keys(u).length > 2) ops.push(u);
    if (!same(x.hits, y.hits))
      ops.push({ op: "setHits", id: y.id, hits: y.hits });
    if (!same(x.notes, y.notes))
      ops.push({ op: "setNotes", id: y.id, notes: y.notes });
    for (const l of y.levers) {
      const old = x.levers.find((k) => k.kind === l.kind);
      if (!old || old.value !== l.value || old.note !== l.note) {
        const set: OpOf<"setLever"> = {
          op: "setLever",
          id: y.id,
          kind: l.kind,
          value: l.value,
        };
        if (l.note) set.note = l.note;
        ops.push(set);
      }
    }
    for (const l of x.levers)
      if (!y.levers.some((k) => k.kind === l.kind))
        ops.push({ op: "removeLever", id: y.id, kind: l.kind });
    // A new lever unfolds its track (setLever), so folding goes last.
    const unfolded = y.levers.some(
      (l) => !x.levers.some((k) => k.kind === l.kind),
    );
    if ((unfolded ? false : x.folded) !== y.folded)
      ops.push({ op: "updateTrack", id: y.id, folded: y.folded });
  }
  // Put the tracks in b's order.
  const order = a.tracks.map((x) => x.id).filter((id) => inB.has(id));
  for (const x of b.tracks)
    if (!inA.has(x.id)) order.splice(b.tracks.indexOf(x), 0, x.id);
  b.tracks.forEach((x, i) => {
    const at = order.indexOf(x.id);
    if (at !== i) {
      order.splice(at, 1);
      order.splice(i, 0, x.id);
      ops.push({ op: "moveTrack", id: x.id, index: i });
    }
  });
  return [...before, ...ops, ...after];
}
