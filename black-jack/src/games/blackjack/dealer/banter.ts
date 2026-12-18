// Optional model banter: after a notable moment, ask the model for one extra
// in-character line and deliver it to the scene as a `bj.say` event BETWEEN
// turns. The turn that produced the moment has already ended, so the game
// never waits for the model. A slow, failed, or unfaithful answer (see
// guard.ts) is simply dropped.

import type { ChatMessage, Complete } from "../../../agent/model.ts";
import { guardLine } from "../../../dealer/guard.ts";
import {
  type Json,
  type JsonRecord,
  parseJson,
  readOneOf,
  readRecord,
  readString,
} from "../../../shared/json.ts";
import {
  EMOTIONS,
  type Emotion,
  GESTURES,
  type Gesture,
  type SayEvent,
  type TableView,
} from "../contract/view.ts";
import type { Moment } from "../table.ts";

export interface BanterPrompts {
  persona: string;
  banter: string;
}

/** The facts the model may use: the public table, condensed. */
export function banterFacts(view: TableView, moment: Moment): JsonRecord {
  const facts: JsonRecord = {
    moment: moment.kind,
    round: view.round,
    phase: view.phase,
    bankroll: view.bankroll,
    streak: view.stats.streak,
    roundsPlayed: view.stats.rounds,
    blackjacks: view.stats.blackjacks,
    hands: view.hands.map((h) => ({
      total: h.total,
      bet: h.bet,
      outcome: h.outcome ?? null,
      doubled: h.doubled,
      split: h.fromSplit,
    })),
    dealer: {
      total: view.dealer.total,
      bust: view.dealer.bust,
      blackjack: view.dealer.blackjack,
    },
  };
  if (view.result) facts.net = view.result.net;
  if (view.coach) {
    const coach: JsonRecord = {
      stage: view.coach.stage,
      stageName: view.coach.stageName,
    };
    if (view.coach.counts) {
      coach.runningCount = view.coach.counts.running;
      coach.trueCount = view.coach.counts.trueIndex;
    }
    facts.coach = coach;
  }
  return facts;
}

/** A banter line the model wrote, checked and ready to say. */
export interface BanterLine {
  line: string;
  emotion: Emotion;
  gesture: Gesture;
}

export function parseBanter(
  text: string,
  facts: Json | undefined,
): BanterLine | undefined {
  const json = /\{[\s\S]*\}/.exec(text)?.[0];
  const raw = readRecord(json ? parseJson(json) : undefined);
  const candidate = readString(raw.line) ?? (json ? "" : text);
  const line = guardLine(candidate, facts);
  if (!line) return undefined;
  const emotion = readOneOf(raw.emotion, EMOTIONS) ?? "playful";
  const gesture = readOneOf(raw.gesture, GESTURES) ?? "none";
  return { line, emotion, gesture };
}

export interface BanterRequest {
  sessionId: string;
  sceneId: string;
  view: TableView;
  moment: Moment;
}

export interface Banter {
  request(req: BanterRequest): Promise<SayEvent | undefined>;
}

/**
 * `emit` publishes the line (the brain passes the server's idle `custom`).
 * At most one request per session is in flight; others are skipped.
 */
export function createBanter(
  complete: Complete,
  prompts: BanterPrompts,
  emit: (sessionId: string, sceneId: string, say: SayEvent) => void,
  options: { timeoutMs?: number; everyRounds?: number } = {},
): Banter {
  const inFlight = new Set<string>();
  const timeoutMs = options.timeoutMs ?? 6000;
  const everyRounds = options.everyRounds ?? 4;
  return {
    async request({ sessionId, sceneId, view, moment }) {
      const due =
        moment.notable ||
        (moment.kind === "round" && view.round % everyRounds === 0);
      if (!due || inFlight.has(sessionId)) return undefined;
      inFlight.add(sessionId);
      try {
        const facts = banterFacts(view, moment);
        const messages: ChatMessage[] = [
          {
            role: "system",
            content: `${prompts.persona}\n\n${prompts.banter}`,
          },
          { role: "user", content: JSON.stringify(facts) },
        ];
        const text = await complete(messages, {
          timeoutMs,
          maxTokens: 120,
          temperature: 1,
        });
        const parsed = parseBanter(text, facts);
        if (!parsed) return undefined;
        const say: SayEvent = {
          gameId: view.gameId,
          round: view.round,
          seq: view.seq,
          id: `banter:${view.gameId}:${view.seq}`,
          text: parsed.line,
          emotion: parsed.emotion,
          gesture: parsed.gesture,
          channel: "banter",
        };
        emit(sessionId, sceneId, say);
        return say;
      } catch {
        // Banter is garnish: a model fault or a replaced scene drops it.
        return undefined;
      } finally {
        inFlight.delete(sessionId);
      }
    },
  };
}
