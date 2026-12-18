// What a controller would ask of the pilot right now, worked out from the
// flight state alone. The model words the radio call; this module decides
// what the call is about, so the coaching stays correct whatever the model
// says: the phase of the approach, the heading, altitude and speed to fly,
// the flaps and gear, the problems in order of urgency, and the one control
// the cockpit should highlight.

import {
  AIM_POINT,
  angleOfAttack,
  clamp,
  FLAP_DEGREES,
  FLAP_LIMIT,
  type FlightState,
  GEAR_LIMIT,
  glidePathAltitude,
  NM,
  type RunwayFrame,
  runwayFrame,
  type Scenario,
  STALL_ALPHA,
  stallWarning,
  turnBetween,
  verticalSpeed,
  wrap360,
} from "./flight.ts";

/** Where the flight is in the approach. */
export type Phase =
  | "recover"
  | "vectors"
  | "intercept"
  | "final"
  | "short-final"
  | "flare"
  | "rollout"
  | "done";

/** A cockpit control the scene can make flash. */
export type Control =
  | "yoke"
  | "throttle"
  | "trim"
  | "flaps"
  | "gear"
  | "brakes"
  | "radio";

/** What the controller assigns: fly this, configure like this. */
export interface Assigned {
  heading: number;
  altitude: number;
  speed: number;
  flaps: number;
  gearDown: boolean;
}

/** One problem the pilot should fix, with the control that fixes it. */
export interface Issue {
  text: string;
  control: Control;
}

/** The controller's picture of the flight. */
export interface Guidance {
  phase: Phase;
  assigned: Assigned;
  issues: Issue[];
  highlight: Control | null;
  frame: RunwayFrame;
}

/** Distance from the threshold, nm, where the plane joins the centerline. */
const GATE_NM = 6;
/** Highest altitude the controller descends the plane to before the gate. */
const PATTERN_ALTITUDE = 2000;

/** Works out the controller's picture of `state`. */
export function guide(scenario: Scenario, state: FlightState): Guidance {
  const frame = runwayFrame(scenario, state.x, state.y);
  const assigned = landAhead(state, assign(scenario, state, frame));
  const phase = phaseOf(scenario, state, frame, assigned);
  const issues = issuesOf(scenario, state, frame, assigned, phase);
  return {
    phase,
    assigned,
    issues,
    highlight: issues[0]?.control ?? null,
    frame,
  };
}

/** Height below which the controller never asks for a turn back. */
const NO_TURN_BACK = 300;

/** Low over the ground, a big turn is more dangerous than landing long or
 * short: keep the wings nearly level and land ahead. */
function landAhead(state: FlightState, assigned: Assigned): Assigned {
  if (state.onGround || state.alt >= NO_TURN_BACK) return assigned;
  const turn = turnBetween(state.heading, assigned.heading);
  if (Math.abs(turn) <= 20) return assigned;
  return {
    ...assigned,
    heading: Math.round(wrap360(state.heading + Math.sign(turn) * 20)),
  };
}

/** True when the plane is placed to turn onto the centerline. */
function onIntercept(frame: RunwayFrame): boolean {
  const lateralNm = Math.abs(frame.lateral) / NM;
  return (
    frame.approachNm > 2 && lateralNm < 1.5 && frame.approachNm > lateralNm * 2
  );
}

/** True when the plane is lined up close in, or over the runway itself:
 * from here it lands rather than turning away. */
function onFinal(scenario: Scenario, frame: RunwayFrame): boolean {
  return (
    frame.approachNm <= 2 &&
    frame.along < scenario.runwayLength - 1000 &&
    Math.abs(frame.lateral) < 0.25 * NM
  );
}

/** The heading that makes good `track` over the ground in the wind. */
function headingForTrack(
  scenario: Scenario,
  state: FlightState,
  track: number,
): number {
  const speed = Math.max(state.ias, 60);
  // Gusts blow on top of the steady wind; on average, half their strength.
  const wind = scenario.windKnots + scenario.conditions.gusts / 2;
  const crosswind =
    wind * Math.sin(((scenario.windFrom - track) * Math.PI) / 180);
  const crab = (Math.asin(clamp(crosswind / speed, -0.5, 0.5)) * 180) / Math.PI;
  return Math.round(wrap360(track + crab));
}

/** The heading that steers onto the centerline: toward a point on it a
 * little ahead, a gentle intercept far out and a firm correction close in. */
function centerlineHeading(
  scenario: Scenario,
  state: FlightState,
  frame: RunwayFrame,
): number {
  const lookahead = clamp((frame.approachNm * NM) / 2, 1500, NM);
  const correction = clamp(
    (Math.atan2(frame.lateral, lookahead) * 180) / Math.PI,
    -35,
    35,
  );
  return headingForTrack(scenario, state, scenario.runwayHeading - correction);
}

/** A point on the ground, in feet east and north of the threshold. */
interface GroundPoint {
  x: number;
  y: number;
}

/** The heading that makes good the track from the plane to `point`. */
function headingToward(
  scenario: Scenario,
  state: FlightState,
  point: GroundPoint,
): number {
  const track =
    (Math.atan2(point.x - state.x, point.y - state.y) * 180) / Math.PI;
  return headingForTrack(scenario, state, track);
}

/** A point on the extended centerline `nm` out, `offset` ft to one side. */
function centerlinePoint(
  scenario: Scenario,
  nm: number,
  offset: number,
): GroundPoint {
  const r = (scenario.runwayHeading * Math.PI) / 180;
  return {
    x: -nm * NM * Math.sin(r) + offset * Math.cos(r),
    y: -nm * NM * Math.cos(r) - offset * Math.sin(r),
  };
}

/** The heading, altitude, speed and configuration to fly now. */
function assign(
  scenario: Scenario,
  state: FlightState,
  frame: RunwayFrame,
): Assigned {
  const runway = scenario.runwayHeading;
  if (state.onGround)
    return {
      heading: runway,
      altitude: 0,
      speed: 0,
      flaps: 3,
      gearDown: true,
    };
  if (scenario.conditions.engine === "failed")
    return assignGlide(scenario, state, frame);
  if (onIntercept(frame) || onFinal(scenario, frame)) {
    const u = frame.approachNm;
    const glide = glidePathAltitude(u);
    return {
      heading: centerlineHeading(scenario, state, frame),
      altitude: Math.round(Math.min(PATTERN_ALTITUDE, glide) / 50) * 50,
      speed: u < 2.5 ? 70 : u < 4.5 ? 80 : 90,
      flaps: u < 2.5 ? 3 : u < 4 ? 2 : u < GATE_NM + 1 ? 1 : 0,
      gearDown: u < GATE_NM + 1,
    };
  }
  // Fly to a gate on the extended centerline, a mile off to the plane's side,
  // so the plane meets the centerline at an angle it can turn through.
  const side = frame.lateral >= 0 ? 1 : -1;
  return {
    heading: headingToward(
      scenario,
      state,
      centerlinePoint(scenario, GATE_NM, side * NM),
    ),
    altitude: PATTERN_ALTITUDE,
    speed: 100,
    flaps: 0,
    gearDown: false,
  };
}

/** Feet a powerless glide covers per foot of height, with a margin for turns. */
const GLIDE_RATIO = 8.5;
/** The farthest gate a glide aims for, nm out on the centerline. */
const GLIDE_GATE_NM = 4;
/** Best glide speed, clean, in knots. */
export const GLIDE_SPEED = 80;

/**
 * With the engine out, height is the only fuel. The controller picks a gate
 * on the centerline as far out as the height allows, which spends spare
 * height on the way, and on final uses flaps and gear to steepen the glide
 * when high. Too low for any gate, it heads straight for the runway.
 */
function assignGlide(
  scenario: Scenario,
  state: FlightState,
  frame: RunwayFrame,
): Assigned {
  const u = frame.approachNm;
  const toAim = Math.max(500, u * NM + AIM_POINT);
  const angle = (Math.atan2(state.alt, toAim) * 180) / Math.PI;
  const lined =
    u < 3 &&
    frame.along < scenario.runwayLength - (state.alt < 300 ? 0 : 1000) &&
    Math.abs(frame.lateral) < Math.max(0.15, u * 0.25) * NM;
  const hold = Math.round(state.alt / 50) * 50;
  const side = frame.lateral >= 0 ? 1 : -1;
  // Lined up but far too high to make it even with full flaps: circle away
  // from the centerline to lose height, then come back around.
  if (lined && angle > 10 && state.alt > 1200)
    return {
      heading: Math.round(wrap360(state.heading + 40 * side)),
      altitude: hold,
      speed: GLIDE_SPEED,
      flaps: 0,
      gearDown: false,
    };
  if (lined) {
    // Steepen the glide with drag only when there is height to spare.
    const flaps = angle > 6 ? 3 : angle > 5 ? 2 : angle > 4.2 ? 1 : 0;
    return {
      heading: centerlineHeading(scenario, state, frame),
      altitude: hold,
      speed: flaps >= 2 ? 70 : 75,
      flaps: state.alt < 150 ? Math.max(flaps, 1) : flaps,
      gearDown: angle > 4 || state.alt < 700,
    };
  }
  const reach = Math.max(0, state.alt - 300) * GLIDE_RATIO * 0.8;
  // Far too high even for the farthest gate: circle down over it.
  const far = centerlinePoint(scenario, GLIDE_GATE_NM, side * 0.25 * NM);
  const toFar = Math.hypot(far.x - state.x, far.y - state.y);
  if (toFar + GLIDE_GATE_NM * NM + AIM_POINT < reach * 0.6) {
    const circling = toFar < 1.2 * NM;
    return {
      heading: circling
        ? Math.round(wrap360(state.heading + 40 * side))
        : headingToward(scenario, state, far),
      altitude: hold,
      speed: GLIDE_SPEED,
      flaps: 0,
      gearDown: false,
    };
  }
  let gate: GroundPoint | undefined;
  for (let nm = GLIDE_GATE_NM; nm >= 1; nm -= 0.25) {
    const point = centerlinePoint(scenario, nm, side * 0.25 * NM);
    const path =
      Math.hypot(point.x - state.x, point.y - state.y) + nm * NM + AIM_POINT;
    if (path <= reach) {
      gate = point;
      break;
    }
  }
  return {
    heading: headingToward(
      scenario,
      state,
      gate ?? centerlinePoint(scenario, 0, 0),
    ),
    altitude: hold,
    speed: GLIDE_SPEED,
    flaps: 0,
    gearDown: false,
  };
}

/** The phase of the approach. */
function phaseOf(
  scenario: Scenario,
  state: FlightState,
  frame: RunwayFrame,
  assigned: Assigned,
): Phase {
  if (state.outcome) return "done";
  if (state.onGround) return "rollout";
  if (
    Math.abs(state.bank) > 35 ||
    verticalSpeed(state) < -1800 ||
    angleOfAttack(state) > STALL_ALPHA
  )
    return "recover";
  if (state.alt < 60) return "flare";
  const aligned =
    Math.abs(turnBetween(state.heading, assigned.heading)) < 25 &&
    Math.abs(frame.lateral) < 0.4 * NM;
  if (
    aligned &&
    frame.approachNm < 6 &&
    (frame.approachNm > 0 || onFinal(scenario, frame))
  ) {
    if (state.alt < 60) return "flare";
    if (state.alt < 600) return "short-final";
    return "final";
  }
  return onIntercept(frame) ? "intercept" : "vectors";
}

/** The problems with the flight, the most urgent first. */
function issuesOf(
  scenario: Scenario,
  state: FlightState,
  frame: RunwayFrame,
  assigned: Assigned,
  phase: Phase,
): Issue[] {
  if (phase === "done") return [];
  const issues: Issue[] = [];
  const vs = verticalSpeed(state);
  const gliding = scenario.conditions.engine === "failed";
  if (phase === "rollout") {
    if (state.throttle > 0.05 && !gliding)
      issues.push({
        text: "power is still on: pull it to idle",
        control: "throttle",
      });
    if (state.ias > 1)
      issues.push({
        text: "still rolling: hold the brakes",
        control: "brakes",
      });
    return issues;
  }
  if (stallWarning(state))
    issues.push({
      text: `stall warning: angle of attack ${Math.round(angleOfAttack(state))}° (stall at ${STALL_ALPHA}°), speed ${Math.round(state.ias)} kt. Lower the nose${gliding ? "" : " and add power"}`,
      control: "yoke",
    });
  if (Math.abs(state.bank) > 30)
    issues.push({
      text: `banked ${Math.round(Math.abs(state.bank))}° ${state.bank > 0 ? "right" : "left"}: level the wings`,
      control: "yoke",
    });
  if (vs < -1500 && phase !== "flare")
    issues.push({
      text: `descending fast, ${Math.round(-vs)} ft/min: raise the nose gently${gliding ? "" : " and reduce power"}`,
      control: "yoke",
    });
  if (state.flaps > 0 && state.ias > FLAP_LIMIT)
    issues.push({
      text: `${Math.round(state.ias)} kt is too fast for flaps (limit ${FLAP_LIMIT} kt)`,
      control: "throttle",
    });
  if (phase === "flare") {
    if (state.throttle > 0.1 && !gliding)
      issues.push({
        text: "power to idle for the touchdown",
        control: "throttle",
      });
    if (vs < -400)
      issues.push({
        text: `sinking ${Math.round(-vs)} ft/min near the ground: raise the nose a little`,
        control: "yoke",
      });
    return issues;
  }
  if (!state.gearDown && assigned.gearDown)
    issues.push({
      text:
        state.ias > GEAR_LIMIT
          ? `gear should come down once below ${GEAR_LIMIT} kt`
          : "the landing gear is still up",
      control: state.ias > GEAR_LIMIT ? "throttle" : "gear",
    });
  if (state.flaps !== assigned.flaps && state.ias <= FLAP_LIMIT + 5)
    issues.push({
      text: `flaps are ${FLAP_DEGREES[state.flaps]}°, set ${FLAP_DEGREES[assigned.flaps]}°`,
      control: "flaps",
    });
  const turn = turnBetween(state.heading, assigned.heading);
  if (Math.abs(turn) > 15)
    issues.push({
      text: `heading ${Math.round(state.heading)}°, needs ${assigned.heading}°: turn ${turn > 0 ? "right" : "left"} ${Math.round(Math.abs(turn))}°`,
      control: "yoke",
    });
  const altitudeError = state.alt - assigned.altitude;
  const tolerance = phase === "final" || phase === "short-final" ? 150 : 400;
  if (gliding) issues.push(...glideIssues(state, frame));
  else if (Math.abs(altitudeError) > tolerance)
    issues.push({
      text: `${Math.round(state.alt)} ft, ${Math.round(Math.abs(altitudeError))} ft ${altitudeError > 0 ? "too high" : "too low"}: ${altitudeError > 0 ? "reduce power to descend" : "add power to climb"}`,
      control: "throttle",
    });
  const speedError = state.ias - assigned.speed;
  if (Math.abs(speedError) > 12)
    issues.push({
      text: `${Math.round(state.ias)} kt, should be ${assigned.speed} kt: trim ${speedError > 0 ? "nose up" : "nose down"}`,
      control: "trim",
    });
  if (frame.approachNm < 0 && phase === "vectors" && !gliding)
    issues.push({
      text: "past the airport: turning back around for the approach",
      control: "yoke",
    });
  return issues;
}

/** With the engine out: is the plane too low or too high for the runway? */
function glideIssues(state: FlightState, frame: RunwayFrame): Issue[] {
  const reach = Math.max(0, state.alt - 300) * GLIDE_RATIO;
  const distance = frame.distanceNm * NM + AIM_POINT;
  if (reach < distance * 0.9)
    return [
      {
        text: `low for a glide: ${(reach / NM).toFixed(1)} nm of gliding left, ${frame.distanceNm.toFixed(1)} nm to the runway. Flaps and gear up, hold ${GLIDE_SPEED} kt, head straight for it`,
        control: "trim",
      },
    ];
  const toAim = Math.max(500, frame.approachNm * NM + AIM_POINT);
  const angle = (Math.atan2(state.alt, toAim) * 180) / Math.PI;
  if (frame.approachNm > 0 && frame.approachNm < 3 && angle > 8)
    return [
      {
        text: "high on final: full flaps and the gear down to steepen the glide",
        control: "flaps",
      },
    ];
  return [];
}
