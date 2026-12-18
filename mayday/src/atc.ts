// The controller's voice. Each call gives the model the guidance worked out
// in code (phase, targets, problems, the control to find) and the recent
// radio exchange, and asks for one short radio call in plain words. When the
// model cannot answer, `fallbackCall` says the same thing without it.

import {
  firstChoice,
  isRecord,
  type ModelAccess,
  type ModelFetcher,
  postChatCompletion,
  readNumber,
  readString,
} from "@5d-tech/agent-core";
import { type JsonValue, parseJsonText } from "@portal-protocol/core/v1";
import {
  angleOfAttack,
  describeConditions,
  FLAP_DEGREES,
  type FlightState,
  glidePathAltitude,
  inCloud,
  type Scenario,
  verticalSpeed,
} from "./flight.ts";
import type { Control, Guidance } from "./guidance.ts";

/** What made the controller speak. */
export type Trigger =
  | { kind: "radio"; text: string }
  | { kind: "alert"; alert: string }
  | { kind: "check" }
  | { kind: "outcome" };

/** One line of the radio log. */
export interface RadioLine {
  from: "pilot" | "atc";
  text: string;
}

/** Tokens one model call used. */
export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
}

/** What one call to the model gave back. */
export interface AtcReply extends TokenUsage {
  text: string;
}

/** Most radio lines the model sees. */
const LOG_LINES = 12;
/** Longest reply, in tokens. Radio calls are short. */
const MAX_TOKENS = 220;
const TIMEOUT_MS = 30_000;

/** The controller's standing instructions. */
export const SYSTEM_PROMPT = `You are an approach controller talking a frightened passenger through landing a small plane, a Piper Arrow (single engine, retractable gear). The pilot is unconscious. The passenger has never flown. You can see their instruments on your screen.

How you talk:
- Calm, warm and firm. Short sentences. One or two instructions per call, never more.
- Plain words, not jargon. Say "the throttle, the black knob in the middle" rather than "set power". You may use the callsign, but you are talking to a beginner.
- Give numbers they can read off an instrument: "turn left until the heading dial shows 270", "hold 2,500 feet on the altimeter".
- Praise what they do right. Never blame. If something is urgent, say so clearly and first.
- Answer what they asked. If they are scared, reassure them in a few words, then give the next step.
- Under 45 words. No lists, no markdown, no stage directions: only what you say on the radio.

Their cockpit (tell them where things are when they need a control for the first time):
- The window view is at the top. Under it, left to right: airspeed, attitude (artificial horizon), altimeter, heading, vertical speed, and a moving map.
- The yoke is the steering wheel at the bottom left. Drag it, or use the arrow keys: pull back (drag down, or the down arrow) raises the nose, push forward (up arrow) lowers it, turn it left or right (or the left and right arrows) to bank and turn. Let go and it centers.
- The throttle is the black lever right of the yoke: up for more power, down for less (keys + and -).
- Trim is the wheel next to the throttle: "nose up" trim makes the plane settle slower, "nose down" faster (keys [ and ]). Hands off, the plane holds the speed it is trimmed for, so power controls climb and descent.
- The flaps lever has four positions, 0, 10, 20 and 30 degrees (key F lowers, Shift+F raises). Flaps only below 103 knots.
- The gear switch is the round knob with a wheel on it (key G). Three green lights mean the gear is down.
- Brakes: hold the BRAKES button or the B key once on the ground.
- The radio is on the right: they type and press Transmit.
- A control you name in a call flashes in their cockpit, so you can say "the flashing lever".

How to fly the approach, the order you coach it in:
1. Recover: wings level, nose on the horizon, stop any dive or stall first.
2. Vectors: fly the assigned heading and altitude toward the airport.
3. Intercept: turn onto the line of the runway, gear down, flaps 10.
4. Final: flaps 20 then 30, about 70 to 80 knots, follow the glide path. The four lights left of the runway show it: two white and two red is right; more white is too high, more red too low. Power controls the height above or below the path.
5. Short final and flare: over the runway, power to idle, gently raise the nose to slow the sink, and let it settle.
6. Rollout: keep it straight and hold the brakes until it stops.

Some flights are harder, and the facts say so:
- Engine stopped: there is no power, so never mention the throttle. The plane glides; the nose (trim) controls the speed, about 80 knots, and height cannot be won back. When you say "circle", it is to lose spare height. Low down, they land ahead, never turn back.
- Rough engine: only part power; keep their speed up and do not ask for full power climbs.
- Low clouds: in cloud they see nothing outside; tell them to fly by the attitude indicator (the blue and brown ball) and that the ground will appear at the cloud base.
- Gusts: bumps are normal; small, calm corrections.
- Dusk or night: the runway shows as lines of lights; the four glide path lights work the same.

Every message gives you the facts worked out from their instruments: the phase, what to fly, and the problems in order of urgency. Trust those numbers over your own arithmetic. Address the first problem first. If there is nothing wrong, give the next step or a word of encouragement.`;

/** Plain words for a control, for the facts block. */
const CONTROL_WORDS = {
  yoke: "the yoke",
  throttle: "the throttle",
  trim: "the trim wheel",
  flaps: "the flaps lever",
  gear: "the gear switch",
  brakes: "the brakes",
  radio: "the radio",
} satisfies Record<Control, string>;

/** The facts block: what the controller sees on the screen right now. */
export function factsFor(
  scenario: Scenario,
  state: FlightState,
  guidance: Guidance,
): string {
  const { frame, assigned } = guidance;
  const vs = Math.round(verticalSpeed(state) / 10) * 10;
  const lines = [
    `Aircraft ${scenario.callsign} ("${scenario.spoken}"), a ${scenario.aircraft}. Destination ${scenario.airport}, runway ${scenario.runway} (heading ${scenario.runwayHeading}°, ${scenario.runwayLength} ft). Wind from ${scenario.windFrom}° at ${scenario.windKnots} knots.`,
    `Conditions: ${describeConditions(scenario.conditions).join(" ") || "Clear, calm, daylight, engine fine."}${inCloud(state, scenario) ? " They are in cloud now and see nothing outside." : ""}`,
    `Phase: ${guidance.phase}.`,
    `Instruments: altitude ${Math.round(state.alt)} ft, airspeed ${Math.round(state.ias)} kt, vertical speed ${vs} ft/min, heading ${Math.round(state.heading)}°, bank ${Math.round(state.bank)}° (${state.bank >= 0 ? "right" : "left"}), pitch ${Math.round(state.pitch)}°, angle of attack ${Math.round(angleOfAttack(state))}°, power ${Math.round(state.throttle * 100)}%, flaps ${FLAP_DEGREES[state.flaps]}°, gear ${state.gearDown ? "down" : "up"}${state.onGround ? ", on the ground" : ""}.`,
    `Position: ${frame.distanceNm.toFixed(1)} nm from the runway threshold, which is at bearing ${Math.round(frame.bearing)}° from the plane. ${frame.approachNm > 0 ? `${frame.approachNm.toFixed(1)} nm out on the approach side` : "past the threshold"}, ${Math.round(Math.abs(frame.lateral))} ft ${frame.lateral >= 0 ? "right" : "left"} of the centerline.${frame.approachNm > 0 && frame.approachNm < 8 ? ` Glide path height here: ${Math.round(glidePathAltitude(frame.approachNm))} ft.` : ""}`,
  ];
  if (guidance.phase !== "done" && guidance.phase !== "rollout")
    lines.push(
      `Assign: heading ${assigned.heading}°, altitude ${assigned.altitude} ft, speed ${assigned.speed} kt, flaps ${FLAP_DEGREES[assigned.flaps]}°, gear ${assigned.gearDown ? "down" : "up"}.`,
    );
  lines.push(
    guidance.issues.length === 0
      ? "Problems: none. The flight is on track."
      : `Problems, most urgent first:\n${guidance.issues.map((issue) => `- ${issue.text}`).join("\n")}`,
  );
  if (guidance.highlight)
    lines.push(
      `${CONTROL_WORDS[guidance.highlight]} is flashing in their cockpit now.`,
    );
  if (state.outcome)
    lines.push(
      `The flight is over: ${state.outcome.kind}, score ${state.outcome.score}/100. ${state.outcome.summary}`,
    );
  return lines.join("\n");
}

/** What the controller is answering, for the model. */
function triggerText(trigger: Trigger, scenario: Scenario): string {
  switch (trigger.kind) {
    case "radio":
      return `The passenger transmits: "${trigger.text}"`;
    case "alert":
      return `No transmission. Your screen flags: ${trigger.alert}. Call them about it now.`;
    case "check":
      return "No transmission. A routine look at their progress: give the next instruction, or a short check-in if all is well.";
    case "outcome":
      return `The flight has ended. Speak to them as the controller who just watched it: what happened, a word about how they did, and that help is on its way to the ${scenario.airport} runway. Then say they can press Fly again for a new emergency.`;
  }
}

/** The chat messages for one call. */
export function atcMessages(
  scenario: Scenario,
  state: FlightState,
  guidance: Guidance,
  trigger: Trigger,
  log: readonly RadioLine[],
): { role: "system" | "user"; content: string }[] {
  const recent = log.slice(-LOG_LINES);
  const history =
    recent.length === 0
      ? "No radio calls yet. This is first contact: introduce yourself as the approach controller."
      : recent
          .map(
            (line) =>
              `${line.from === "atc" ? "You" : "Passenger"}: ${line.text}`,
          )
          .join("\n");
  return [
    { role: "system", content: SYSTEM_PROMPT },
    {
      role: "user",
      content: `Radio so far:\n${history}\n\nWhat your screen shows:\n${factsFor(scenario, state, guidance)}\n\n${triggerText(trigger, scenario)}\n\nReply with your radio call only.`,
    },
  ];
}

/** Asks the model for one radio call. Throws when the model fails. */
export async function askController(
  access: ModelAccess,
  messages: { role: "system" | "user"; content: string }[],
  signal: AbortSignal,
  fetcher?: ModelFetcher,
): Promise<AtcReply> {
  const body = await postChatCompletion(
    access,
    { messages, max_tokens: MAX_TOKENS, temperature: 0.6 },
    { signal, timeoutMs: TIMEOUT_MS, fetcher },
  );
  const parsed = parseJsonText(body);
  const text = readString(firstChoice(parsed)?.message.content)?.trim();
  if (!text) throw new Error("the model gave no radio call");
  return { text: cleanCall(text), ...usageOf(parsed) };
}

/** The token counts of a completion body, zero when it has none. */
function usageOf(body: JsonValue | undefined): TokenUsage {
  const usage = isRecord(body) ? body.usage : undefined;
  if (!isRecord(usage)) return { inputTokens: 0, outputTokens: 0 };
  return {
    inputTokens: readNumber(usage.prompt_tokens) ?? 0,
    outputTokens: readNumber(usage.completion_tokens) ?? 0,
  };
}

/** Strips quotes and labels a model sometimes wraps a radio call in. */
export function cleanCall(text: string): string {
  return text
    .replace(/^(ATC|Approach|Controller)\s*:\s*/iu, "")
    .replace(/^"(.*)"$/su, "$1")
    .trim();
}

/** The call to make when the model is not available: the facts, plainly. */
export function fallbackCall(
  scenario: Scenario,
  guidance: Guidance,
  trigger: Trigger,
): string {
  const name = scenario.callsign;
  if (trigger.kind === "outcome")
    return "The flight is over. Stay where you are; help is on the way.";
  const issue = guidance.issues[0];
  if (issue) return `${name}, ${issue.text}.`;
  const { assigned } = guidance;
  return `${name}, you're doing well. Fly heading ${assigned.heading}, hold ${assigned.altitude} feet, ${assigned.speed} knots.`;
}
