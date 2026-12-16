// The Mayday agent: a Portal server whose session is one cockpit scene.
// The opening turn installs the cockpit with a random emergency. After that,
// the cockpit flies the plane itself and sends the agent radio calls, alerts,
// routine checks and the outcome; the agent answers each with one controller
// call, worked out from the flight state in `guidance.ts` and worded by the
// model in `atc.ts`. Everything the agent needs is rebuilt from the session
// log, so a resumed or forked session carries on where it was.

import {
  isRecord,
  type ModelAccess,
  type ModelFetcher,
  readString,
  say,
} from "@5d-tech/agent-core";
import {
  type AgentEvent,
  type AgentServerOptions,
  type CustomTurnContext,
  type JsonValue,
  OPENING_TURN_ID,
  promptText,
  type SceneRejectedContext,
  type TurnContext,
  type TurnOutputContext,
  type TurnResult,
} from "@portal-protocol/core/v1";
import {
  askController,
  atcMessages,
  fallbackCall,
  type RadioLine,
  type Trigger,
} from "./atc.ts";
import {
  createScenario,
  describeConditions,
  type FlightState,
  type Scenario,
} from "./flight.ts";
import { guide } from "./guidance.ts";
import { type SceneFolder, sceneFilesFor } from "./scene-files.ts";
import {
  atcJson,
  INPUT,
  OUTPUT,
  readAtcCall,
  readFlightState,
  readScenarioField,
  scenarioJson,
} from "./wire.ts";

/** What the agent needs from its host. */
export interface MaydayOptions {
  /** The built cockpit bundle (dist/cockpit), read once at start. Each
   * session publishes its large text the first time it installs the
   * cockpit (src/scene-files.ts). */
  cockpit: SceneFolder;
  /** Model access; without it the controller speaks from the guidance alone. */
  model: ModelAccess | undefined;
  /** A fresh scenario seed. Tests pass a fixed one. */
  newSeed?: () => number;
  fetcher?: ModelFetcher;
}

/** The prompt of the opening turn. */
export const OPENING_PROMPT = "Start the emergency.";

/** Longest radio call the agent accepts from the cockpit. */
const MAX_RADIO_TEXT = 500;

/** The scene that is current at the end of `history`, if any. */
export function currentSceneIn(
  history: readonly AgentEvent[],
): string | undefined {
  let current: string | undefined;
  for (const { payload } of history) {
    if (payload.type === "setScene") current = payload.sceneId;
    if (payload.type === "removeScene" && payload.sceneId === current)
      current = undefined;
  }
  return current;
}

/** The index in `history` of the event that began `sceneId`'s current
 * scenario, and the scenario. */
function scenarioStart(
  history: readonly AgentEvent[],
  sceneId: string,
): { index: number; scenario: Scenario } | undefined {
  let found: { index: number; scenario: Scenario } | undefined;
  history.forEach(({ payload }, index) => {
    const scenario =
      payload.type === "setScene" && payload.sceneId === sceneId
        ? readScenarioField(payload.initialState)
        : payload.type === "custom" &&
            payload.sceneId === sceneId &&
            payload.name === OUTPUT.scenario
          ? readScenarioField(payload.data)
          : undefined;
    if (scenario) found = { index, scenario };
  });
  return found;
}

/** The scenario the cockpit `sceneId` is flying. */
export function scenarioIn(
  history: readonly AgentEvent[],
  sceneId: string,
): Scenario | undefined {
  return scenarioStart(history, sceneId)?.scenario;
}

/** The radio exchange of the current scenario, oldest first. */
export function radioLogIn(
  history: readonly AgentEvent[],
  sceneId: string,
): RadioLine[] {
  const start = scenarioStart(history, sceneId)?.index ?? 0;
  const lines: RadioLine[] = [];
  for (const { payload } of history.slice(start)) {
    if (
      payload.type === "echoCommand" &&
      payload.command.type === "custom" &&
      payload.command.sceneId === sceneId &&
      payload.command.name === INPUT.radio
    ) {
      const text = radioText(payload.command.data);
      if (text) lines.push({ from: "pilot", text });
    }
    if (
      payload.type === "custom" &&
      payload.sceneId === sceneId &&
      payload.name === OUTPUT.atc
    ) {
      const call = readAtcCall(payload.data);
      if (call) lines.push({ from: "atc", text: call.text });
    }
  }
  return lines;
}

/** The flight state the controller last answered, in the current scenario. */
function lastStateIn(
  history: readonly AgentEvent[],
  sceneId: string,
): FlightState | undefined {
  const start = scenarioStart(history, sceneId);
  if (!start) return undefined;
  let state = start.scenario.start;
  for (const { payload } of history.slice(start.index)) {
    if (
      payload.type === "custom" &&
      payload.sceneId === sceneId &&
      payload.name === OUTPUT.atc
    )
      state = readAtcCall(payload.data)?.state ?? state;
  }
  return state;
}

/** The text of a radio input, trimmed and bounded. */
function radioText(data: JsonValue): string | undefined {
  if (!isRecord(data)) return undefined;
  const text = readString(data.text)?.trim();
  return text ? text.slice(0, MAX_RADIO_TEXT) : undefined;
}

/** The text of an alert input. */
function alertText(data: JsonValue): string {
  const kind = isRecord(data) ? readString(data.kind) : undefined;
  return (kind ?? "a problem").slice(0, 200);
}

/** Builds the server options for the Mayday agent. */
export function maydayAgent(
  options: MaydayOptions,
): Pick<
  AgentServerOptions,
  | "name"
  | "description"
  | "capabilities"
  | "openingPrompt"
  | "runTurn"
  | "runCustomTurn"
  | "onSceneRejected"
> {
  const newSeed =
    options.newSeed ?? (() => Math.floor(Math.random() * 2 ** 31));

  /** Installs a cockpit with a new emergency and introduces it. The
   * session's first install publishes the cockpit's session files first. */
  async function install(ctx: TurnOutputContext): Promise<void> {
    const scenario = createScenario(newSeed());
    const files = await sceneFilesFor(options.cockpit, ctx);
    ctx.setScene({
      sceneId: ctx.newSceneId(),
      title: "Mayday",
      entry: "index.html",
      files,
      initialState: { scenario: scenarioJson(scenario) },
    });
    say(
      ctx,
      [
        `You're in the right seat of a ${scenario.aircraft}, ${scenario.callsign}. The pilot has slumped over and the autopilot just clicked off.`,
        ...describeConditions(scenario.conditions),
        `Press **Take the controls**, then call for help on the radio. Approach control at ${scenario.airport} is listening.`,
      ].join(" "),
    );
  }

  /** One controller call: guidance from the state, words from the model. */
  async function answer(
    ctx: TurnOutputContext,
    sceneId: string,
    scenario: Scenario,
    state: FlightState,
    trigger: Trigger,
  ): Promise<TurnResult | undefined> {
    const guidance = guide(scenario, state);
    let text = fallbackCall(scenario, guidance, trigger);
    let usage = { inputTokens: 0, outputTokens: 0 };
    if (options.model) {
      try {
        const reply = await askController(
          options.model,
          atcMessages(
            scenario,
            state,
            guidance,
            trigger,
            radioLogIn(ctx.history, sceneId),
          ),
          ctx.signal,
          options.fetcher,
        );
        text = reply.text;
        usage = {
          inputTokens: reply.inputTokens,
          outputTokens: reply.outputTokens,
        };
      } catch (error) {
        if (ctx.signal.aborted) throw error;
        const reason = error instanceof Error ? error.message : String(error);
        ctx.notice(
          "mayday.model",
          `The controller fell back: ${reason}`,
          "warning",
        );
      }
    }
    ctx.custom(
      sceneId,
      OUTPUT.atc,
      atcJson({
        text,
        phase: guidance.phase,
        highlight: guidance.highlight,
        assigned: guidance.assigned,
        state,
      }),
    );
    say(ctx, text);
    return { usage };
  }

  return {
    name: "mayday",
    description:
      "Land a small plane after the pilot passes out, talked down by an air traffic controller.",
    capabilities: ["scene.v1"],
    openingPrompt: OPENING_PROMPT,

    async runTurn(ctx: TurnContext) {
      const sceneId = currentSceneIn(ctx.history);
      const scenario = sceneId ? scenarioIn(ctx.history, sceneId) : undefined;
      if (ctx.turnId === OPENING_TURN_ID || !sceneId || !scenario) {
        await install(ctx);
        return undefined;
      }
      // A chat message with the cockpit open is a radio call from the last
      // state the controller saw.
      ctx.setSceneView(sceneId, "scene");
      const text = promptText(ctx).trim().slice(0, MAX_RADIO_TEXT);
      const state = lastStateIn(ctx.history, sceneId) ?? scenario.start;
      return await answer(ctx, sceneId, scenario, state, {
        kind: "radio",
        text: text || "(silence)",
      });
    },

    async runCustomTurn(ctx: CustomTurnContext) {
      const { sceneId, name, data } = ctx.input;
      const scenario = scenarioIn(ctx.history, sceneId);
      if (!scenario) {
        say(ctx, "That cockpit has no emergency loaded.");
        return undefined;
      }
      if (name === INPUT.restart) {
        const next = createScenario(newSeed());
        ctx.custom(sceneId, OUTPUT.scenario, { scenario: scenarioJson(next) });
        say(
          ctx,
          [
            `New emergency: ${next.callsign}, near ${next.airport}.`,
            ...describeConditions(next.conditions),
            "Press **Take the controls** when you're ready, then call for help.",
          ].join(" "),
        );
        return undefined;
      }
      const state =
        (isRecord(data) ? readFlightState(data.state) : undefined) ??
        lastStateIn(ctx.history, sceneId) ??
        scenario.start;
      const trigger: Trigger | undefined =
        name === INPUT.radio
          ? { kind: "radio", text: radioText(data) ?? "(silence)" }
          : name === INPUT.alert
            ? { kind: "alert", alert: alertText(data) }
            : name === INPUT.check
              ? { kind: "check" }
              : name === INPUT.outcome
                ? { kind: "outcome" }
                : undefined;
      if (!trigger) {
        say(
          ctx,
          `The cockpit sent an input this agent does not know: ${name}.`,
        );
        return undefined;
      }
      return await answer(ctx, sceneId, scenario, state, trigger);
    },

    onSceneRejected(ctx: SceneRejectedContext) {
      if (ctx.currentSceneId !== ctx.input.sceneId) return;
      ctx.removeScene(ctx.input.sceneId);
    },
  };
}
