// The flight model and the guidance together. The strongest check is an
// autopilot that does only what the controller assigns: if it lands from
// many random starts, in every kind of condition, the guidance is flyable and
// the model is sane.

import { describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  alphaForLevel,
  type Conditions,
  type Controls,
  clamp,
  createScenario,
  EASY_CONDITIONS,
  enginePower,
  type FlightState,
  ROUGH_POWER,
  runwayFrame,
  type Scenario,
  stallSpeed,
  step,
  turnBetween,
  verticalSpeed,
} from "../src/flight.ts";
import { guide } from "../src/guidance.ts";

const DT = 1 / 60;
const HANDS_OFF: Controls = { pitch: 0, roll: 0, brakes: false };

/** Flies `seconds` with fixed controls. */
function fly(
  scenario: Scenario,
  state: FlightState,
  seconds: number,
  controls: Controls = HANDS_OFF,
): FlightState {
  let s = state;
  for (let t = 0; t < seconds; t += DT) s = step(s, controls, scenario, DT);
  return s;
}

/** A level, wings-level start with no wind, in easy conditions. */
function calm(seed = 7): Scenario {
  const scenario = createScenario(seed, EASY_CONDITIONS);
  return {
    ...scenario,
    windKnots: 0,
    start: { ...scenario.start, bank: 0 },
  };
}

describe("the flight model", () => {
  test("trimmed and hands off, the plane holds its height and speed", () => {
    const scenario = calm();
    const end = fly(scenario, scenario.start, 60);
    expect(Math.abs(end.alt - scenario.start.alt)).toBeLessThan(250);
    expect(Math.abs(end.ias - scenario.start.ias)).toBeLessThan(8);
  });

  test("at idle the plane glides down at about its trimmed speed", () => {
    const scenario = calm();
    const start = { ...scenario.start, throttle: 0 };
    const end = fly(scenario, start, 60);
    expect(verticalSpeed(end)).toBeLessThan(-400);
    expect(Math.abs(end.ias - start.ias)).toBeLessThan(15);
  });

  test("full nose up trim at idle slows the plane into a stall warning", () => {
    const scenario = calm();
    const start = { ...scenario.start, throttle: 0, trim: 14 };
    let warned = false;
    let s = start;
    for (let t = 0; t < 40; t += DT) {
      s = step(s, HANDS_OFF, scenario, DT);
      if (s.pitch - s.path > 12) warned = true;
    }
    expect(warned).toBe(true);
  });

  test("a bank turns the plane", () => {
    const scenario = calm();
    const start = { ...scenario.start, bank: 25 };
    const end = fly(scenario, start, 20);
    expect(turnBetween(start.heading, end.heading)).toBeGreaterThan(30);
  });

  test("flaps lower the stall speed and the level angle of attack", () => {
    expect(stallSpeed(3)).toBeLessThan(stallSpeed(0));
    expect(alphaForLevel(80, 3)).toBeLessThan(alphaForLevel(80, 0));
  });

  test("holding the yoke forward into the ground is a crash", () => {
    const scenario = calm();
    const start = { ...scenario.start, alt: 300 };
    const end = fly(scenario, start, 20, { pitch: -1, roll: 0, brakes: false });
    expect(end.outcome?.kind).toBe("crash");
  });

  test("a gentle touchdown with the gear up is a belly landing", () => {
    const scenario = calm();
    const start = { ...scenario.start, alt: 40, throttle: 0.2 };
    const end = fly(scenario, start, 60);
    expect(end.outcome?.kind).toBe("gear-up");
  });

  test("hands off, the plane settles back on its trimmed speed", () => {
    const scenario = calm();
    const start = { ...scenario.start, pitch: 12 };
    const end = fly(scenario, start, 40);
    expect(Math.abs(end.ias - scenario.start.ias)).toBeLessThan(6);
  });
});

/** What the autopilot does this instant: the controls, and the levers it set. */
interface AutopilotStep {
  controls: Controls;
  next: FlightState;
}

/** The autopilot's controls: follow what the controller assigns. */
function autopilot(scenario: Scenario, s: FlightState): AutopilotStep {
  const g = guide(scenario, s);
  const a = g.assigned;
  let next = { ...s, flaps: a.flaps, gearDown: s.gearDown || a.gearDown };
  if (s.onGround)
    return {
      controls: { pitch: 0, roll: 0, brakes: true },
      next: { ...next, throttle: 0 },
    };
  // Bank toward the assigned heading, at most 25 degrees.
  const wantBank = clamp(turnBetween(s.heading, a.heading) * 1.2, -25, 25);
  const roll = clamp((wantBank - s.bank) * 0.1, -1, 1);
  // Trim for the assigned speed, power for the assigned height.
  const level = alphaForLevel(Math.max(a.speed, 60), next.flaps);
  next = { ...next, trim: clamp(level, -2, 12) };
  const vs = verticalSpeed(s);
  // On the glide path, descend at its rate and correct toward it.
  const onPath = g.phase === "final" || g.phase === "short-final";
  const pathRate = onPath ? -5.3 * s.ias : 0;
  const wantVs = clamp(pathRate + (a.altitude - s.alt) * 3, -900, 700);
  let throttle = clamp(s.throttle + (wantVs - vs) * 0.000003, 0, 1);
  let pitch = 0;
  if (
    s.alt < Math.max(40, -vs / 15) &&
    g.phase !== "vectors" &&
    g.phase !== "intercept"
  ) {
    // Flare: idle, and raise the nose to slow the sink.
    throttle = 0;
    pitch = clamp((-150 - vs) * 0.004, -0.2, 0.6);
  }
  return {
    controls: { pitch, roll, brakes: false },
    next: { ...next, throttle },
  };
}

/** Flies a whole scenario with the autopilot; returns the final state. */
function flyApproach(scenario: Scenario): FlightState {
  let s = scenario.start;
  for (let t = 0; t < 3600 && !s.outcome; t += DT) {
    const { controls, next } = autopilot(scenario, s);
    s = step(next, controls, scenario, DT);
  }
  return s;
}

/** Flies 20 emergencies with `overrides`; returns how each one ended. */
function flyMany(overrides: Partial<Conditions>) {
  return Array.from({ length: 20 }, (_, i) => {
    const scenario = createScenario(1000 + i * 7919, overrides);
    const end = flyApproach(scenario);
    return {
      seed: scenario.seed,
      kind: end.outcome?.kind,
      frame: runwayFrame(scenario, end.x, end.y),
      summary: end.outcome?.summary,
    };
  });
}

/** The flights that did not end in `allowed`, logged so a failure says why. */
function failuresOf(
  results: ReturnType<typeof flyMany>,
  allowed: readonly string[],
) {
  const failures = results.filter(
    (result) => !allowed.includes(result.kind ?? "none"),
  );
  if (failures.length > 0) console.log(failures);
  return failures;
}

// Each flyMany run flies a batch of whole approaches, which takes about
// four seconds on a CI runner: close to bun's 5 s default.
setDefaultTimeout(30_000);

describe("the controller's guidance", () => {
  test("a pilot who does what the controller assigns lands safely", () => {
    const results = flyMany(EASY_CONDITIONS);
    expect(failuresOf(results, ["landed"])).toEqual([]);
  });

  test("gusts and dusk do not stop a safe landing", () => {
    const results = flyMany({ ...EASY_CONDITIONS, gusts: 14, time: "dusk" });
    expect(failuresOf(results, ["landed"])).toEqual([]);
  });

  test("a rough engine still has the power to land", () => {
    const results = flyMany({ ...EASY_CONDITIONS, engine: "rough" });
    expect(failuresOf(results, ["landed"])).toEqual([]);
  });

  test("with the engine out, the glide always ends with everyone alive", () => {
    const results = flyMany({ ...EASY_CONDITIONS, engine: "failed" });
    const survivable = ["landed", "hard-landing", "off-runway", "overrun"];
    expect(failuresOf(results, survivable)).toEqual([]);
    const onRunway = results.filter((result) => result.kind === "landed");
    expect(onRunway.length).toBeGreaterThanOrEqual(12);
  });

  test("a steep bank is the first problem", () => {
    const scenario = calm();
    const g = guide(scenario, { ...scenario.start, bank: 50 });
    expect(g.phase).toBe("recover");
    expect(g.issues[0]?.text).toContain("level the wings");
    expect(g.highlight).toBe("yoke");
  });

  test("far from the airport, the controller sends the plane to the gate clean", () => {
    const scenario = calm();
    const g = guide(scenario, scenario.start);
    expect(g.assigned.gearDown).toBe(false);
    expect(g.assigned.flaps).toBe(0);
    expect(g.assigned.altitude).toBe(2000);
  });

  test("with the engine out, the controller never assigns a power setting", () => {
    const scenario = createScenario(11, { engine: "failed" });
    const g = guide(scenario, scenario.start);
    expect(g.issues.every((issue) => issue.control !== "throttle")).toBe(true);
    expect(g.assigned.speed).toBe(80);
  });

  test("low over the ground, the controller never asks for a turn back", () => {
    const scenario = calm();
    const low = { ...scenario.start, alt: 150 };
    const g = guide(scenario, low);
    expect(
      Math.abs(turnBetween(low.heading, g.assigned.heading)),
    ).toBeLessThanOrEqual(20);
  });
});

describe("conditions", () => {
  test("a failed engine gives no power, a rough one only part", () => {
    const failed = createScenario(5, { engine: "failed" });
    const rough = createScenario(5, { engine: "rough" });
    const full = { ...failed.start, throttle: 1 };
    expect(enginePower(full, failed)).toBe(0);
    expect(enginePower(full, rough)).toBeLessThanOrEqual(ROUGH_POWER);
    expect(enginePower(full, rough)).toBeGreaterThan(0.4);
  });

  test("gusts bump a plane that would otherwise fly straight", () => {
    const smooth = calm();
    const gusty = { ...smooth, conditions: { ...EASY_CONDITIONS, gusts: 12 } };
    // The largest bank over 20 seconds: gusts sway the wings back and forth.
    const widest = (scenario: Scenario) => {
      let s = scenario.start;
      let most = 0;
      for (let t = 0; t < 20; t += DT) {
        s = step(s, HANDS_OFF, scenario, DT);
        most = Math.max(most, Math.abs(s.bank));
      }
      return most;
    };
    expect(widest(smooth)).toBeLessThan(1);
    expect(widest(gusty)).toBeGreaterThan(2);
  });

  test("overrides fix conditions without changing the rest of the scenario", () => {
    const drawn = createScenario(99);
    const easy = createScenario(99, EASY_CONDITIONS);
    expect(easy.conditions).toEqual(EASY_CONDITIONS);
    expect(easy.airport).toBe(drawn.airport);
    expect(easy.runwayHeading).toBe(drawn.runwayHeading);
  });
});
