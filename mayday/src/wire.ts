// The messages the cockpit and the agent exchange, and the readers that turn
// their untrusted JSON back into flight types. Both sides import this file:
// the cockpit reads the agent's `atc` and `scenario` outputs, and the agent
// reads the cockpit's `radio`, `alert`, `check`, `outcome` and `restart`
// inputs. A reader returns undefined for anything that does not fit.

import { isRecord, readNumber, readString } from "@5d-tech/agent-core";
import type { JsonObject, JsonValue } from "@portal-protocol/core/v1";
import {
  type Conditions,
  clamp,
  EASY_CONDITIONS,
  type EngineState,
  type FlightState,
  type Outcome,
  type OutcomeKind,
  type Scenario,
  type TimeOfDay,
  type Touchdown,
} from "./flight.ts";
import type { Assigned, Control, Phase } from "./guidance.ts";

/** Input names the cockpit sends. */
export const INPUT = {
  /** The person pressed transmit: `{ text, state }`. */
  radio: "radio",
  /** Something went wrong that a controller would see: `{ kind, state }`. */
  alert: "alert",
  /** A routine look at the flight: `{ state }`. */
  check: "check",
  /** The flight ended: `{ state }`. */
  outcome: "outcome",
  /** Fly a new emergency: `{}`. */
  restart: "restart",
} as const;

/** Output names the agent sends. */
export const OUTPUT = {
  /** One radio call from the controller. */
  atc: "atc",
  /** A new emergency replaces the current one. */
  scenario: "scenario",
} as const;

/** One radio call from the controller, as the cockpit receives it. */
export interface AtcCall {
  text: string;
  phase: Phase;
  highlight: Control | null;
  assigned: Assigned | null;
  /** The flight state the call answers, so a reopened cockpit resumes there. */
  state: FlightState | null;
}

const PHASES: readonly Phase[] = [
  "recover",
  "vectors",
  "intercept",
  "final",
  "short-final",
  "flare",
  "rollout",
  "done",
];
const CONTROLS: readonly Control[] = [
  "yoke",
  "throttle",
  "trim",
  "flaps",
  "gear",
  "brakes",
  "radio",
];
const OUTCOMES: readonly OutcomeKind[] = [
  "landed",
  "hard-landing",
  "gear-up",
  "overrun",
  "off-runway",
  "crash",
];

const TIMES: readonly TimeOfDay[] = ["day", "dusk", "night"];
const ENGINES: readonly EngineState[] = ["normal", "rough", "failed"];

/** A boolean, or undefined. */
function readBoolean(value: JsonValue | undefined): boolean | undefined {
  return value === true || value === false ? value : undefined;
}

/** One of `allowed`, or undefined. */
function readOneOf<T extends string>(
  value: JsonValue | undefined,
  allowed: readonly T[],
): T | undefined {
  const text = readString(value);
  return allowed.find((item) => item === text);
}

/** A number held to [low, high], or undefined. */
function readRange(
  value: JsonValue | undefined,
  low: number,
  high: number,
): number | undefined {
  const number = readNumber(value);
  return number === undefined ? undefined : clamp(number, low, high);
}

/** A touchdown record, or undefined. */
function readTouchdown(value: JsonValue | undefined): Touchdown | undefined {
  if (!isRecord(value)) return undefined;
  const verticalSpeed = readNumber(value.verticalSpeed);
  const along = readNumber(value.along);
  const lateral = readNumber(value.lateral);
  const ias = readNumber(value.ias);
  if (
    verticalSpeed === undefined ||
    along === undefined ||
    lateral === undefined ||
    ias === undefined
  )
    return undefined;
  return { verticalSpeed, along, lateral, ias };
}

/** An outcome, or undefined. */
function readOutcome(value: JsonValue | undefined): Outcome | undefined {
  if (!isRecord(value)) return undefined;
  const kind = readOneOf(value.kind, OUTCOMES);
  const score = readRange(value.score, 0, 100);
  const summary = readString(value.summary);
  if (kind === undefined || score === undefined || summary === undefined)
    return undefined;
  return { kind, score, summary: summary.slice(0, 300) };
}

/** A flight state, or undefined. Numbers are held to sane ranges. */
export function readFlightState(
  value: JsonValue | undefined,
): FlightState | undefined {
  if (!isRecord(value)) return undefined;
  const far = 200 * 6076;
  const numbers = {
    elapsed: readRange(value.elapsed, 0, 1e6),
    x: readRange(value.x, -far, far),
    y: readRange(value.y, -far, far),
    alt: readRange(value.alt, 0, 30000),
    heading: readRange(value.heading, 0, 360),
    pitch: readRange(value.pitch, -90, 90),
    bank: readRange(value.bank, -180, 180),
    path: readRange(value.path, -90, 90),
    ias: readRange(value.ias, 0, 400),
    throttle: readRange(value.throttle, 0, 1),
    flaps: readRange(value.flaps, 0, 3),
    trim: readRange(value.trim, -10, 20),
  };
  const gearDown = readBoolean(value.gearDown);
  const onGround = readBoolean(value.onGround);
  const {
    elapsed,
    x,
    y,
    alt,
    heading,
    pitch,
    bank,
    path,
    ias,
    throttle,
    flaps,
    trim,
  } = numbers;
  if (
    elapsed === undefined ||
    x === undefined ||
    y === undefined ||
    alt === undefined ||
    heading === undefined ||
    pitch === undefined ||
    bank === undefined ||
    path === undefined ||
    ias === undefined ||
    throttle === undefined ||
    flaps === undefined ||
    trim === undefined ||
    gearDown === undefined ||
    onGround === undefined
  )
    return undefined;
  return {
    elapsed,
    x,
    y,
    alt,
    heading,
    pitch,
    bank,
    path,
    ias,
    throttle,
    flaps: Math.round(flaps),
    gearDown,
    trim,
    onGround,
    touchdown: readTouchdown(value.touchdown) ?? null,
    outcome: readOutcome(value.outcome) ?? null,
  };
}

/** A scenario, or undefined. */
export function readScenario(
  value: JsonValue | undefined,
): Scenario | undefined {
  if (!isRecord(value)) return undefined;
  const seed = readNumber(value.seed);
  const callsign = readString(value.callsign);
  const spoken = readString(value.spoken);
  const aircraft = readString(value.aircraft);
  const airport = readString(value.airport);
  const runway = readString(value.runway);
  const runwayHeading = readRange(value.runwayHeading, 0, 360);
  const runwayLength = readRange(value.runwayLength, 1000, 20000);
  const runwayWidth = readRange(value.runwayWidth, 30, 300);
  const windFrom = readRange(value.windFrom, 0, 360);
  const windKnots = readRange(value.windKnots, 0, 60);
  const start = readFlightState(value.start);
  const conditions = readConditions(value.conditions);
  if (
    seed === undefined ||
    callsign === undefined ||
    spoken === undefined ||
    aircraft === undefined ||
    airport === undefined ||
    runway === undefined ||
    runwayHeading === undefined ||
    runwayLength === undefined ||
    runwayWidth === undefined ||
    windFrom === undefined ||
    windKnots === undefined ||
    start === undefined
  )
    return undefined;
  return {
    seed,
    callsign,
    spoken,
    aircraft,
    airport,
    runway,
    runwayHeading,
    runwayLength,
    runwayWidth,
    windFrom,
    windKnots,
    conditions,
    start,
  };
}

/**
 * A scenario's conditions. Each one that is missing or does not fit falls
 * back to the easy value, so a session saved before conditions existed still
 * loads.
 */
function readConditions(value: JsonValue | undefined): Conditions {
  if (!isRecord(value)) return { ...EASY_CONDITIONS };
  const ceiling = readRange(value.ceiling, 200, 20000);
  return {
    time: readOneOf(value.time, TIMES) ?? EASY_CONDITIONS.time,
    ceiling: ceiling ?? null,
    gusts: readRange(value.gusts, 0, 30) ?? EASY_CONDITIONS.gusts,
    engine: readOneOf(value.engine, ENGINES) ?? EASY_CONDITIONS.engine,
  };
}

/** Assigned targets, or undefined. */
function readAssigned(value: JsonValue | undefined): Assigned | undefined {
  if (!isRecord(value)) return undefined;
  const heading = readRange(value.heading, 0, 360);
  const altitude = readRange(value.altitude, 0, 30000);
  const speed = readRange(value.speed, 0, 400);
  const flaps = readRange(value.flaps, 0, 3);
  const gearDown = readBoolean(value.gearDown);
  if (
    heading === undefined ||
    altitude === undefined ||
    speed === undefined ||
    flaps === undefined ||
    gearDown === undefined
  )
    return undefined;
  return { heading, altitude, speed, flaps: Math.round(flaps), gearDown };
}

/** A controller's call, or undefined. */
export function readAtcCall(value: JsonValue | undefined): AtcCall | undefined {
  if (!isRecord(value)) return undefined;
  const text = readString(value.text);
  const phase = readOneOf(value.phase, PHASES);
  if (text === undefined || phase === undefined) return undefined;
  return {
    text,
    phase,
    highlight: readOneOf(value.highlight, CONTROLS) ?? null,
    assigned: readAssigned(value.assigned) ?? null,
    state: readFlightState(value.state) ?? null,
  };
}

/** The `scenario` field of an output or an initial state, or undefined. */
export function readScenarioField(
  value: JsonValue | undefined,
): Scenario | undefined {
  return isRecord(value) ? readScenario(value.scenario) : undefined;
}

/** The flight state as JSON for a scene message. */
export function flightJson(state: FlightState): JsonObject {
  return {
    ...state,
    touchdown: state.touchdown ? { ...state.touchdown } : null,
    outcome: state.outcome ? { ...state.outcome } : null,
  };
}

/** The scenario as JSON for a scene message. */
export function scenarioJson(scenario: Scenario): JsonObject {
  return {
    ...scenario,
    conditions: { ...scenario.conditions },
    start: flightJson(scenario.start),
  };
}

/** A controller's call as JSON for a scene message. */
export function atcJson(call: AtcCall): JsonObject {
  return {
    text: call.text,
    phase: call.phase,
    highlight: call.highlight,
    assigned: call.assigned ? { ...call.assigned } : null,
    state: call.state ? flightJson(call.state) : null,
  };
}
