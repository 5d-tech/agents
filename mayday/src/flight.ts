// The flight model, shared by the cockpit scene (which flies it 60 times a
// second) and the server (which reads the geometry to guide the pilot). It is
// a point-mass model of a small single-engine plane with retractable gear:
// lift from angle of attack, drag from speed, flaps and gear, thrust from
// power, and a pitch that settles on the trimmed angle of attack, so trim sets
// the speed and power sets the climb or descent. A scenario adds conditions:
// gusts that bump the plane, a rough or failed engine, a cloud ceiling, and
// the time of day. Everything is deterministic: the same state and controls
// always give the same next state.

/** Acceleration of gravity, ft/s². */
const G = 32.174;
/** Feet per second in one knot. */
export const KT = 1.68781;
/** Feet in one nautical mile. */
export const NM = 6076.12;
/** Angle of attack, in degrees, where the wing stalls. */
export const STALL_ALPHA = 15;
/** Angle of attack where the stall horn sounds. */
export const WARN_ALPHA = 12;
/** Flap settings, in degrees, by lever position. */
export const FLAP_DEGREES = [0, 10, 20, 30] as const;
/** The glide path to the runway, in degrees. */
export const GLIDE_PATH = 3;
/** Distance past the threshold where the glide path meets the runway, ft. */
export const AIM_POINT = 1000;
/** Fastest speed, in knots, with any flaps out. */
export const FLAP_LIMIT = 103;
/** Fastest speed, in knots, to lower the gear. */
export const GEAR_LIMIT = 129;

/** Extra zero-lift angle each flap position gives the wing. */
const FLAP_ALPHA = [0, 2, 4, 6];
/** Extra parasite drag of each flap position. */
const FLAP_DRAG = [0, 0.8e-6, 2e-6, 4e-6];
const GEAR_DRAG = 3e-6;
const PARASITE_DRAG = 7.81e-6;
const INDUCED_DRAG = 320;
/** Thrust per weight at full power is POWER / speed, capped at STATIC_THRUST. */
const POWER = 23.7;
const STATIC_THRUST = 0.3;
/** How strongly the nose resists a change of flight path. */
const PATH_DAMPING = 0.8;
/** How strongly the nose follows a change of speed: it drops as the plane
 * slows and rises as it speeds up, so the plane settles on its trimmed speed
 * without swinging. Forgiving, as a first flight should be. */
const SPEED_DAMPING = 2;
/** Wingspan in feet: the height where ground effect begins. */
const WINGSPAN = 35;
/** Extra lift at the ground, as a fraction. */
const GROUND_EFFECT = 0.25;
/** Clean stall speed in knots at one g. */
const STALL_SPEED = 60;
/** Lift slope reference: the clean wing's lift at the stall angle. */
const LIFT_REFERENCE = STALL_ALPHA + 2;

/** One instant of the flight. Angles are degrees, distances feet, speeds knots. */
export interface FlightState {
  /** Seconds since the scenario began. */
  elapsed: number;
  /** East of the runway threshold. */
  x: number;
  /** North of the runway threshold. */
  y: number;
  /** Height above the airfield. */
  alt: number;
  /** Compass heading the nose points to, 0 to 360. */
  heading: number;
  /** Nose above the horizon. */
  pitch: number;
  /** Right wing down is positive. */
  bank: number;
  /** Climb angle of the flight path. */
  path: number;
  /** Indicated airspeed. */
  ias: number;
  /** Power lever, 0 (idle) to 1 (full). */
  throttle: number;
  /** Flap lever position, 0 to 3. */
  flaps: number;
  gearDown: boolean;
  /** The angle of attack the plane settles on hands off. */
  trim: number;
  onGround: boolean;
  /** Set once the wheels (or the belly) touch. */
  touchdown: Touchdown | null;
  /** Set when the flight is over. */
  outcome: Outcome | null;
}

/** How the wheels met the ground. */
export interface Touchdown {
  /** Vertical speed at contact, ft/min (negative is down). */
  verticalSpeed: number;
  /** Distance past the threshold. */
  along: number;
  /** Distance right of the centerline. */
  lateral: number;
  ias: number;
}

/** How the flight ended. */
export type OutcomeKind =
  | "landed"
  | "hard-landing"
  | "gear-up"
  | "overrun"
  | "off-runway"
  | "crash";

/** The end of a flight and a score from 0 to 100. */
export interface Outcome {
  kind: OutcomeKind;
  score: number;
  /** One sentence for the person. */
  summary: string;
}

/** What the person is doing with the controls this instant. */
export interface Controls {
  /** -1 (push, nose down) to 1 (pull, nose up). */
  pitch: number;
  /** -1 (left) to 1 (right). On the ground it steers the nose wheel. */
  roll: number;
  brakes: boolean;
}

/** When the flight happens, which sets the light outside. */
export type TimeOfDay = "day" | "dusk" | "night";

/** How the engine is running. */
export type EngineState = "normal" | "rough" | "failed";

/** What makes one emergency harder than another. */
export interface Conditions {
  time: TimeOfDay;
  /** Height of the cloud base above the airfield, ft; null for clear skies. */
  ceiling: number | null;
  /** Strength of the gusts, knots; 0 for calm air. */
  gusts: number;
  /** A rough engine gives at most part power; a failed one gives none. */
  engine: EngineState;
}

/** Calm air, clear skies, daylight and a good engine. */
export const EASY_CONDITIONS: Conditions = {
  time: "day",
  ceiling: null,
  gusts: 0,
  engine: "normal",
};

/** The conditions in plain words, one short sentence each; none when easy. */
export function describeConditions(conditions: Conditions): string[] {
  const lines: string[] = [];
  if (conditions.engine === "failed")
    lines.push("The engine has stopped: you will have to glide in.");
  if (conditions.engine === "rough")
    lines.push("The engine is running rough and gives only part power.");
  if (conditions.time === "dusk") lines.push("The sun is setting.");
  if (conditions.time === "night") lines.push("It is night.");
  if (conditions.ceiling !== null)
    lines.push(
      `Low clouds: you will see the ground below about ${conditions.ceiling.toLocaleString("en-US")} feet.`,
    );
  if (conditions.gusts > 0) lines.push("The air is gusty and bumpy.");
  return lines;
}

/** True when the plane is inside or above the cloud layer. */
export function inCloud(state: FlightState, scenario: Scenario): boolean {
  const ceiling = scenario.conditions.ceiling;
  return ceiling !== null && state.alt > ceiling;
}

/** Most power a rough engine gives. */
export const ROUGH_POWER = 0.65;

/** One emergency: where the plane is, where it must land, and the weather. */
export interface Scenario {
  seed: number;
  callsign: string;
  /** The callsign as it is said on the radio. */
  spoken: string;
  aircraft: string;
  airport: string;
  /** Runway name, such as "27". */
  runway: string;
  /** Direction of landing, degrees. The threshold is at (0, 0). */
  runwayHeading: number;
  runwayLength: number;
  runwayWidth: number;
  /** Direction the wind blows from. */
  windFrom: number;
  windKnots: number;
  conditions: Conditions;
  start: FlightState;
}

/** Where a point is relative to the runway. */
export interface RunwayFrame {
  /** Distance past the threshold along the landing direction. */
  along: number;
  /** Distance right of the centerline, looking in the landing direction. */
  lateral: number;
  /** Distance before the threshold on the approach side, in nautical miles. */
  approachNm: number;
  /** Straight-line distance to the threshold, in nautical miles. */
  distanceNm: number;
  /** Compass bearing from the plane to the threshold. */
  bearing: number;
}

/** Degrees to radians. */
export function rad(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/** Radians to degrees. */
export function deg(radians: number): number {
  return (radians * 180) / Math.PI;
}

/** A heading in 0 to 360. */
export function wrap360(degrees: number): number {
  return ((degrees % 360) + 360) % 360;
}

/** The signed turn from `from` to `to`, in -180 to 180. */
export function turnBetween(from: number, to: number): number {
  return ((to - from + 540) % 360) - 180;
}

/** `value` held to [low, high]. */
export function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/** Vertical speed of a state, ft/min. */
export function verticalSpeed(state: FlightState): number {
  return state.ias * KT * Math.sin(rad(state.path)) * 60;
}

/** Angle of attack of a state. */
export function angleOfAttack(state: FlightState): number {
  return state.pitch - state.path;
}

/** True when the stall horn sounds. */
export function stallWarning(state: FlightState): boolean {
  return !state.onGround && angleOfAttack(state) > WARN_ALPHA;
}

/** Lift relative to the clean wing's lift at the stall, at one airspeed. */
function liftFactor(alpha: number, flaps: number): number {
  const extra = (FLAP_ALPHA[flaps] ?? 0) + 2;
  if (alpha <= STALL_ALPHA)
    return Math.max(-0.4, (alpha + extra) / LIFT_REFERENCE);
  const peak = (STALL_ALPHA + extra) / LIFT_REFERENCE;
  return peak * Math.max(0.55, 1 - (alpha - STALL_ALPHA) * 0.08);
}

/** Load factor: lift over weight. */
function loadFactor(ias: number, alpha: number, flaps: number): number {
  return (ias / STALL_SPEED) ** 2 * liftFactor(alpha, flaps);
}

/** The angle of attack that holds `ias` in level flight with `flaps`. */
export function alphaForLevel(ias: number, flaps: number): number {
  const extra = (FLAP_ALPHA[flaps] ?? 0) + 2;
  return (LIFT_REFERENCE * STALL_SPEED ** 2) / ias ** 2 - extra;
}

/** Stall speed, knots, with `flaps` at one g. */
export function stallSpeed(flaps: number): number {
  const extra = (FLAP_ALPHA[flaps] ?? 0) + 2;
  return STALL_SPEED * Math.sqrt(LIFT_REFERENCE / (STALL_ALPHA + extra));
}

/** Drag over weight. */
function dragRatio(state: FlightState, load: number): number {
  const v = Math.max(state.ias, 20);
  const parasite =
    PARASITE_DRAG +
    (FLAP_DRAG[state.flaps] ?? 0) +
    (state.gearDown ? GEAR_DRAG : 0);
  return parasite * v * v + (INDUCED_DRAG * load * load) / (v * v);
}

/** The power the engine gives for the throttle, 0 to 1. */
export function enginePower(state: FlightState, scenario: Scenario): number {
  const engine = scenario.conditions.engine;
  if (engine === "failed") return 0;
  if (engine === "normal") return state.throttle;
  // A rough engine tops out early and surges as it runs.
  const surge = 1 - 0.2 * Math.max(0, wobble(scenario.seed, state.elapsed, 3));
  return Math.min(state.throttle, ROUGH_POWER) * surge;
}

/** Thrust over weight. */
function thrustRatio(state: FlightState, scenario: Scenario): number {
  const power = enginePower(state, scenario);
  return power * Math.min(STATIC_THRUST, POWER / Math.max(state.ias, 1));
}

/**
 * A smooth, repeatable wobble in [-1, 1] for gusts and a rough engine: a few
 * sine waves with phases from the seed, so replaying a flight replays it.
 */
export function wobble(seed: number, t: number, channel: number): number {
  const random = seededRandom(seed * 31 + channel);
  let sum = 0;
  for (const period of [7.3, 3.1, 1.7]) {
    const phase = random() * Math.PI * 2;
    sum += Math.sin((t / period) * Math.PI * 2 + phase);
  }
  return sum / 3;
}

/** A velocity over the ground, ft/s. */
interface Velocity {
  east: number;
  north: number;
}

/** Wind at time `t` as an east and north velocity, ft/s, gusts included. */
function windVector(scenario: Scenario, t: number): Velocity {
  const gust =
    scenario.conditions.gusts * (0.5 + 0.5 * wobble(scenario.seed, t, 0));
  const speed = (scenario.windKnots + gust) * KT;
  const to = rad(scenario.windFrom + 180);
  return { east: speed * Math.sin(to), north: speed * Math.cos(to) };
}

/** Where (x, y) is relative to the scenario's runway. */
export function runwayFrame(
  scenario: Scenario,
  x: number,
  y: number,
): RunwayFrame {
  const r = rad(scenario.runwayHeading);
  const along = x * Math.sin(r) + y * Math.cos(r);
  const lateral = x * Math.cos(r) - y * Math.sin(r);
  return {
    along,
    lateral,
    approachNm: -along / NM,
    distanceNm: Math.hypot(x, y) / NM,
    bearing: wrap360(deg(Math.atan2(-x, -y))),
  };
}

/** Height on the glide path at a point `approachNm` before the threshold. */
export function glidePathAltitude(approachNm: number): number {
  return Math.max(0, (approachNm * NM + AIM_POINT) * Math.tan(rad(GLIDE_PATH)));
}

/**
 * Advances the flight by `dt` seconds. Returns a new state; the input is not
 * changed. A state with an outcome does not move.
 */
export function step(
  state: FlightState,
  controls: Controls,
  scenario: Scenario,
  dt: number,
): FlightState {
  if (state.outcome) return state;
  const next = { ...state, elapsed: state.elapsed + dt };
  return state.onGround
    ? rollStep(next, controls, scenario, dt)
    : flyStep(next, controls, scenario, dt);
}

/** One step in the air. */
function flyStep(
  s: FlightState,
  controls: Controls,
  scenario: Scenario,
  dt: number,
): FlightState {
  const v = Math.max(s.ias, 1) * KT;
  const alpha = s.pitch - s.path;
  // Ground effect: within a wingspan of the ground the wing gives more lift,
  // which cushions the last few feet of a landing.
  const cushion = 1 + GROUND_EFFECT * Math.max(0, 1 - s.alt / WINGSPAN);
  const load = loadFactor(s.ias, alpha, s.flaps) * cushion;
  const bank = rad(s.bank);
  const path = rad(s.path);

  // The flight path bends with the lift that is left over from the weight.
  const pathRate = (G / v) * (load * Math.cos(bank) - Math.cos(path));
  const turnRate = ((G / v) * load * Math.sin(bank)) / Math.cos(path);
  const accel =
    G * (thrustRatio(s, scenario) - dragRatio(s, load) - Math.sin(path));

  // Hands off, the nose settles on the trimmed angle of attack. Two damping
  // terms calm the slow swing between speed and height (the phugoid). A
  // stalled wing drops the nose.
  let pitchRate =
    1.2 * (s.trim - alpha) -
    PATH_DAMPING * deg(pathRate) +
    SPEED_DAMPING * (accel / KT) +
    14 * controls.pitch;
  if (alpha > STALL_ALPHA) pitchRate -= 8;
  let bankRate = 40 * controls.roll;
  // Gusts bump the wings and the nose.
  const gusts = scenario.conditions.gusts;
  if (gusts > 0) {
    bankRate += gusts * 0.3 * wobble(scenario.seed, s.elapsed, 1);
    pitchRate += gusts * 0.1 * wobble(scenario.seed, s.elapsed, 2);
  }

  s.path = clamp(s.path + deg(pathRate) * dt, -80, 80);
  s.heading = wrap360(s.heading + deg(turnRate) * dt);
  s.ias = Math.max(1, s.ias + (accel / KT) * dt);
  s.pitch = clamp(s.pitch + pitchRate * dt, -60, 60);
  s.bank = clamp(s.bank + bankRate * dt, -80, 80);

  const wind = windVector(scenario, s.elapsed);
  const ground = v * Math.cos(path);
  s.x += (ground * Math.sin(rad(s.heading)) + wind.east) * dt;
  s.y += (ground * Math.cos(rad(s.heading)) + wind.north) * dt;
  s.alt += v * Math.sin(path) * dt;
  if (s.alt <= 0) return touchDown(s, scenario);
  return s;
}

/** The moment of contact: decide whether the plane rolls out or the flight ends. */
function touchDown(s: FlightState, scenario: Scenario): FlightState {
  const frame = runwayFrame(scenario, s.x, s.y);
  const vs = verticalSpeed(s);
  const touchdown: Touchdown = {
    verticalSpeed: vs,
    along: frame.along,
    lateral: frame.lateral,
    ias: s.ias,
  };
  const onRunway =
    frame.along >= -150 &&
    frame.along <= scenario.runwayLength &&
    Math.abs(frame.lateral) <= scenario.runwayWidth / 2 + 25;
  const landed: FlightState = {
    ...s,
    alt: 0,
    path: 0,
    onGround: true,
    touchdown,
  };
  if (vs < -1200 || Math.abs(s.bank) > 25 || s.pitch < -10)
    return end(landed, "crash", 0, crashSummary(vs, s));
  if (!onRunway && vs < -700)
    return end(landed, "crash", 0, "The plane hit the ground short of safety.");
  if (!s.gearDown)
    return end(
      landed,
      "gear-up",
      onRunway ? 35 : 20,
      "The plane slid in on its belly with the gear up. Everyone walks away, but the plane needs a lot of work.",
    );
  if (!onRunway)
    return end(
      landed,
      "off-runway",
      25,
      "The plane landed off the runway. Bumpy, but everyone is alive.",
    );
  return landed;
}

/** Why a touchdown was a crash. */
function crashSummary(vs: number, s: FlightState): string {
  if (vs < -1200)
    return `The plane hit the ground at ${Math.round(-vs)} feet per minute, far too fast.`;
  if (Math.abs(s.bank) > 25)
    return "A wing hit the ground: the plane was banked too steeply.";
  return "The nose hit the ground first.";
}

/** One step rolling on the ground after a touchdown. */
function rollStep(
  s: FlightState,
  controls: Controls,
  scenario: Scenario,
  dt: number,
): FlightState {
  const v = s.ias * KT;
  const rolling = 0.02 + (controls.brakes ? 0.35 : 0);
  const accel = G * (thrustRatio(s, scenario) - dragRatio(s, 0) - rolling);
  s.ias = Math.max(0, s.ias + (accel / KT) * dt);
  // The wheels straighten a plane that touched down crabbed into the wind,
  // as a pilot's feet on the rudder would. The yoke steers the nose wheel.
  const offset = turnBetween(s.heading, scenario.runwayHeading);
  const straighten = Math.abs(offset) < 20 ? offset * Math.min(1, 1.5 * dt) : 0;
  s.heading = wrap360(s.heading + straighten + 6 * controls.roll * dt);
  s.pitch += (0 - s.pitch) * Math.min(1, 2 * dt);
  s.bank += (0 - s.bank) * Math.min(1, 4 * dt);
  s.x += v * Math.sin(rad(s.heading)) * dt;
  s.y += v * Math.cos(rad(s.heading)) * dt;

  const frame = runwayFrame(scenario, s.x, s.y);
  const touchdown = s.touchdown;
  if (frame.along > scenario.runwayLength + 300 && touchdown)
    return end(
      s,
      "overrun",
      30,
      "The plane ran off the end of the runway into the grass. Everyone is shaken but safe.",
    );
  if (Math.abs(frame.lateral) > scenario.runwayWidth / 2 + 40 && touchdown)
    return end(
      s,
      "off-runway",
      30,
      "The plane rolled off the side of the runway. Everyone is shaken but safe.",
    );
  if (s.ias < 1 && touchdown) return finishRollout(s, touchdown);
  return s;
}

/** The plane has stopped on the runway: score the landing. */
function finishRollout(s: FlightState, touchdown: Touchdown): FlightState {
  const sink = -touchdown.verticalSpeed;
  const hard = sink > 700;
  let score = 100;
  score -= Math.max(0, sink - 200) / 8;
  score -= Math.abs(touchdown.lateral) / 2;
  score -= Math.max(0, Math.abs(touchdown.along - AIM_POINT) - 500) / 100;
  score -= Math.max(0, touchdown.ias - 80) * 2;
  score = Math.round(clamp(score, hard ? 40 : 50, 100));
  return hard
    ? end(
        s,
        "hard-landing",
        score,
        `A hard landing at ${Math.round(sink)} feet per minute, but the plane is on the runway and everyone is safe.`,
      )
    : end(
        s,
        "landed",
        score,
        `Touchdown at ${Math.round(sink)} feet per minute, stopped on the runway. Everyone is safe.`,
      );
}

/** A state with its outcome set and its motion stopped. */
function end(
  s: FlightState,
  kind: OutcomeKind,
  score: number,
  summary: string,
): FlightState {
  return {
    ...s,
    ias: kind === "crash" ? 0 : s.ias,
    outcome: { kind, score: Math.round(score), summary },
  };
}

/** A small seeded random generator (mulberry32). */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const AIRPORTS = [
  "Clearwater Regional",
  "Pine Ridge Municipal",
  "Harbor Point",
  "Mesa Verde Field",
  "Lakeside County",
  "Cedar Valley",
  "Willow Creek Regional",
  "Red Rock Municipal",
];

/** The radio alphabet, for saying a callsign. */
const PHONETIC = new Map([
  ...Object.entries({
    A: "Alpha",
    B: "Bravo",
    C: "Charlie",
    D: "Delta",
    E: "Echo",
    F: "Foxtrot",
    G: "Golf",
    H: "Hotel",
    J: "Juliet",
    K: "Kilo",
    L: "Lima",
    M: "Mike",
    P: "Papa",
    R: "Romeo",
    S: "Sierra",
    T: "Tango",
    W: "Whiskey",
    X: "X-ray",
    Y: "Yankee",
    Z: "Zulu",
  }),
]);

/**
 * A new emergency from `seed`: a random airport, runway, wind, start and
 * conditions. `overrides` fixes some of the conditions, for tests and for an
 * easy first flight.
 */
export function createScenario(
  seed: number,
  overrides: Partial<Conditions> = {},
): Scenario {
  const random = seededRandom(seed);
  const pick = <T>(items: readonly T[]): T => {
    const item = items[Math.floor(random() * items.length)];
    if (item === undefined) throw new Error("empty list");
    return item;
  };
  const between = (low: number, high: number) => low + random() * (high - low);

  const runwayNumber = 1 + Math.floor(random() * 36);
  const runwayHeading = runwayNumber * 10;
  const letters = [...PHONETIC.keys()];
  const digits = [1, 2, 3].map(() => 1 + Math.floor(random() * 9));
  const tail = [pick(letters), pick(letters)];
  const callsign = `N${digits.join("")}${tail.join("")}`;
  const spoken = `November ${digits.join("-")}-${tail.map((letter) => PHONETIC.get(letter)).join("-")}`;

  // Start somewhere around the airport, far enough to need vectors.
  const distance = between(7, 13) * NM;
  const bearingFromField = between(0, 360);
  const x = distance * Math.sin(rad(bearingFromField));
  const y = distance * Math.cos(rad(bearingFromField));
  const ias = Math.round(between(105, 120));
  const alpha = alphaForLevel(ias, 0);
  const start: FlightState = {
    elapsed: 0,
    x,
    y,
    alt: Math.round(between(3000, 5000) / 100) * 100,
    heading: Math.round(between(0, 360)),
    pitch: alpha,
    bank: Math.round(between(-18, 18)),
    path: 0,
    ias,
    throttle: 0.6,
    flaps: 0,
    gearDown: false,
    trim: alpha,
    onGround: false,
    touchdown: null,
    outcome: null,
  };
  const airport = pick(AIRPORTS);
  const runwayLength = Math.round(between(4500, 6500) / 100) * 100;
  const windFrom = wrap360(Math.round(runwayHeading + between(-50, 50)));
  const windKnots = Math.round(between(0, 12));

  // Conditions: most flights get one or two complications, few get none.
  const timeRoll = random();
  const ceilingRoll = random();
  const gustRoll = random();
  const engineRoll = random();
  const drawn: Conditions = {
    time: timeRoll < 0.55 ? "day" : timeRoll < 0.8 ? "dusk" : "night",
    ceiling:
      ceilingRoll < 0.6 ? null : Math.round(between(900, 2200) / 100) * 100,
    gusts: gustRoll < 0.55 ? 0 : Math.round(between(5, 14)),
    engine:
      engineRoll < 0.7 ? "normal" : engineRoll < 0.85 ? "rough" : "failed",
  };
  const conditions = { ...drawn, ...overrides };
  // A failed engine means gliding: start close and high enough to make it.
  const glideStart =
    conditions.engine === "failed" ? gliderStart(random, runwayHeading) : null;

  return {
    seed,
    callsign,
    spoken,
    aircraft: "Piper Arrow",
    airport,
    runway: String(runwayNumber).padStart(2, "0"),
    runwayHeading,
    runwayLength,
    runwayWidth: 100,
    windFrom,
    windKnots:
      conditions.engine === "failed" ? Math.min(windKnots, 8) : windKnots,
    conditions,
    start: glideStart ?? start,
  };
}

/** A start for a glide: a few miles out, high, roughly facing the field. */
function gliderStart(random: () => number, runwayHeading: number): FlightState {
  const between = (low: number, high: number) => low + random() * (high - low);
  const distance = between(3.5, 5.5) * NM;
  // Somewhere on the approach side, so the glide ends into the wind.
  const bearingFromField = runwayHeading + 180 + between(-70, 70);
  const x = distance * Math.sin(rad(bearingFromField));
  const y = distance * Math.cos(rad(bearingFromField));
  const toField = wrap360(deg(Math.atan2(-x, -y)));
  const ias = 90;
  const alpha = alphaForLevel(85, 0);
  return {
    elapsed: 0,
    x,
    y,
    alt: Math.round((distance * 0.15 + 1000) / 100) * 100,
    heading: Math.round(wrap360(toField + between(-50, 50))),
    pitch: alpha - 4,
    bank: Math.round(between(-10, 10)),
    path: -4,
    ias,
    throttle: 0.6,
    flaps: 0,
    gearDown: false,
    trim: alpha,
    onGround: false,
    touchdown: null,
    outcome: null,
  };
}
