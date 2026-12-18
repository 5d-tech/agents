// The director turns what the engine did (GameEvents) and what the coach did
// into a timeline of cues for the scene: deals, flips, chips, gestures, and
// the dealer's spoken callouts. It decides WHEN the dealer talks and WHICH
// line set fits; the words come from the line library (prompts/blackjack/*.md).
//
// Every number in a spoken line comes from the engine's state or events.

import {
  countWords,
  type LineLibrary,
  line,
  money,
  numberWords,
} from "../../../dealer/lines.ts";
import type { CheckOutcome, Decision, PendingCheck } from "../coach/coach.ts";
import { STAGES } from "../coach/curriculum.ts";
import type { Channel, CoachView, Cue, Stage } from "../contract/view.ts";
import { rankOf, rankPlural, rankWithArticle } from "../engine/cards.ts";
import type { GameEvent, GameState, RoundResult } from "../engine/game.ts";
import { trueCount } from "../engine/game.ts";
import { handValue } from "../engine/hand.ts";
import { indexCount } from "../engine/strategy.ts";

export const DEALER_NAME = "Delphine";

export class CueBuilder {
  readonly cues: Cue[] = [];
  #sayCount = 0;
  readonly library: LineLibrary;
  readonly seedKey: string;

  constructor(library: LineLibrary, seedKey: string) {
    this.library = library;
    this.seedKey = seedKey;
  }

  push(cue: Cue): void {
    this.cues.push(cue);
  }

  /** Adds a spoken line from the library; silently nothing if the key or a
   * placeholder is missing. */
  say(
    key: string,
    channel: Channel,
    vars: Record<string, string | number> = {},
    interrupt = false,
  ): boolean {
    const picked = line(
      this.library,
      key,
      `${this.seedKey}#${this.#sayCount}`,
      { name: DEALER_NAME, ...vars },
    );
    if (!picked) return false;
    this.#sayCount += 1;
    const cue: Extract<Cue, { k: "say" }> = {
      k: "say",
      id: `${this.seedKey}:${this.#sayCount}`,
      text: picked.text.charAt(0).toUpperCase() + picked.text.slice(1),
      emotion: picked.emotion,
      gesture: picked.gesture,
      channel,
    };
    if (interrupt) cue.interrupt = true;
    this.cues.push(cue);
    return true;
  }
}

function isBadBeat(state: GameState, result: RoundResult): boolean {
  if (result.hands.length !== 1) return false;
  const hand = result.hands[0];
  if (!hand || hand.outcome !== "lose") return false;
  if (result.dealerBlackjack) return hand.total >= 20;
  const dealerStart = handValue(state.dealer.cards.slice(0, 2)).total;
  return hand.total >= 19 && state.dealer.cards.length > 2 && dealerStart <= 16;
}

export interface DirectorContext {
  before: GameState;
  after: GameState;
  events: GameEvent[];
  coach: CoachView | null;
}

/** Cues for one engine transition. */
export function directGame(cues: CueBuilder, ctx: DirectorContext): void {
  const { before, after, events, coach } = ctx;
  const minBet = after.rules.minBet;
  let initialDeals = 0;
  let dealerBlackjackSaid = false;
  let playerBlackjack = false;
  let dealerBust = false;
  let anyPlayerBust = false;
  const startOfRound = events.some((e) => e.t === "bet");

  for (const event of events) {
    switch (event.t) {
      case "shuffle":
        cues.push({ k: "shuffle", shoe: event.shoe });
        if (event.reason !== "start") {
          cues.say("shuffle", "callout");
          if (coach) cues.say("count.shuffle", "coach");
        }
        break;
      case "burn":
        cues.push({ k: "burn" });
        break;
      case "bet": {
        const bankrollBefore = before.bankroll;
        if (
          event.amount > minBet &&
          (event.amount >= minBet * 5 || event.amount >= bankrollBefore * 0.25)
        )
          cues.say("bet.big", "callout", { amount: money(event.amount) });
        break;
      }
      case "deal": {
        const deal: Extract<Cue, { k: "deal" }> =
          event.to === "dealer"
            ? { k: "deal", to: "dealer", cardId: event.id }
            : { k: "deal", to: event.hand, cardId: event.id };
        if (event.to === "dealer" && event.faceDown) deal.faceDown = true;
        cues.push(deal);
        if (startOfRound && initialDeals < 4) {
          initialDeals += 1;
          if (initialDeals === 4) afterInitialDeal(cues, after, events, coach);
        }
        break;
      }
      case "reveal":
        cues.push({ k: "flip", cardId: event.id });
        break;
      case "insuranceOffered":
        cues.say("insurance.offer", "callout");
        if (coach?.insuranceHint)
          cues.say(
            coach.insuranceHint.take ? "insurance.take" : "insurance.decline",
            "coach",
            { true: countWords(coach.insuranceHint.trueIndex) },
          );
        break;
      case "insurance":
        break;
      case "peek":
        cues.push({ k: "gesture", gesture: "tap" });
        if (event.dealerBlackjack) {
          const naturalPush = after.result?.hands[0]?.outcome === "push";
          cues.say(
            naturalPush ? "push.blackjack" : "dealer.blackjack",
            "callout",
            {},
            true,
          );
          dealerBlackjackSaid = true;
          if (after.insurance?.taken) cues.say("insurance.won", "callout");
        } else if (before.phase === "insurance" && after.insurance?.taken) {
          cues.say("insurance.lost", "callout");
        }
        break;
      case "playerBlackjack":
        playerBlackjack = true;
        cues.say("player.blackjack", "callout", {}, true);
        break;
      case "act":
        if (event.action === "double") cues.say("player.double", "callout");
        if (event.action === "surrender")
          cues.say("player.surrender", "callout");
        break;
      case "split": {
        const card = after.hands[event.hand]?.cards[0];
        cues.push({ k: "split", hand: event.hand });
        if (card)
          cues.say("player.split", "callout", {
            ranks: rankPlural(rankOf(card)),
          });
        break;
      }
      case "handDone":
        if (event.bust) {
          anyPlayerBust = true;
          cues.say(
            "player.bust",
            "callout",
            { total: numberWords(event.total) },
            true,
          );
        } else if (event.reason === "21") {
          cues.say("player.21", "callout");
        }
        break;
      case "dealerDone": {
        const live = after.hands.some(
          (h) => !h.surrendered && !handValue(h.cards).bust,
        );
        if (!live) break;
        dealerBust = event.bust;
        cues.push({ k: "beat", ms: 250 });
        cues.say(event.bust ? "dealer.bust" : "dealer.stands", "callout", {
          total: numberWords(event.total),
        });
        break;
      }
      case "settle":
        directSettle(cues, after, event.result, {
          dealerBlackjackSaid,
          playerBlackjack,
          dealerBust,
          anyPlayerBust,
        });
        break;
      case "gameOver":
        cues.say("gameover", "callout");
        break;
      default:
        break;
    }
  }
}

function afterInitialDeal(
  cues: CueBuilder,
  after: GameState,
  events: GameEvent[],
  coach: CoachView | null,
): void {
  const up = after.dealer.cards[0];
  const settledAtOnce = events.some(
    (e) => e.t === "playerBlackjack" || (e.t === "peek" && e.dealerBlackjack),
  );
  if (up && !settledAtOnce && after.phase !== "insurance")
    cues.say("deal.upcard", "callout", { up: rankWithArticle(rankOf(up)) });
  // At full scaffolding in the counting stages, the dealer calls the count.
  if (
    coach &&
    coach.level === 3 &&
    (coach.stage === 2 || coach.stage === 3) &&
    coach.counts &&
    after.round % 2 === 0
  )
    cues.say("count.callout", "coach", {
      running: countWords(coach.counts.running),
    });
}

function directSettle(
  cues: CueBuilder,
  after: GameState,
  result: RoundResult,
  said: {
    dealerBlackjackSaid: boolean;
    playerBlackjack: boolean;
    dealerBust: boolean;
    anyPlayerBust: boolean;
  },
): void {
  for (const hand of result.hands) {
    const amount = hand.payout - hand.bet;
    if (hand.outcome === "push")
      cues.push({ k: "chips", dir: "push", hand: hand.hand, amount: hand.bet });
    else if (amount > 0)
      cues.push({ k: "chips", dir: "pay", hand: hand.hand, amount });
    else
      cues.push({
        k: "chips",
        dir: "collect",
        hand: hand.hand,
        amount: hand.bet - hand.payout,
      });
  }
  if (result.insurance) {
    cues.push(
      result.insurance.won
        ? {
            k: "chips",
            dir: "pay",
            hand: "insurance",
            amount: result.insurance.payout - result.insurance.amount,
          }
        : {
            k: "chips",
            dir: "collect",
            hand: "insurance",
            amount: result.insurance.amount,
          },
    );
  }

  const outcomes = new Set(result.hands.map((h) => h.outcome));
  const single = result.hands.length === 1;
  if (single) {
    const outcome = result.hands[0]?.outcome;
    if (outcome === "win" && !said.dealerBust)
      cues.say("result.win", "callout", { amount: money(result.net) });
    else if (outcome === "lose" && !said.dealerBlackjackSaid)
      cues.say(
        isBadBeat(after, result) ? "result.badbeat" : "result.lose",
        "callout",
      );
    else if (outcome === "push" && !said.dealerBlackjackSaid)
      cues.say("result.push", "callout");
  } else if (outcomes.size > 1) {
    cues.say("result.mixed", "callout", { amount: money(result.net) });
  } else if (outcomes.has("win") && !said.dealerBust) {
    cues.say("result.win", "callout", { amount: money(result.net) });
  } else if (outcomes.has("lose") && !said.dealerBlackjackSaid) {
    cues.say("result.lose", "callout");
  }

  const streak = after.stats.streak;
  if (streak >= 3 && (streak === 3 || streak === 5 || streak >= 7))
    cues.say("streak.win", "callout", { streak: numberWords(streak) });
  else if (streak <= -3 && (streak === -3 || streak === -5))
    cues.say("streak.lose", "callout", { streak: numberWords(-streak) });
  if (result.net >= after.rules.minBet * 5 && !said.playerBlackjack)
    cues.say("bigwin", "callout");
}

/** Coach cues for a check that was just asked (after a round settles). */
export function directCheckAsked(cues: CueBuilder, check: PendingCheck): void {
  cues.say(`check.ask.${check.kind}`, "coach");
}

/** Coach cues for an answered check. */
export function directCheckAnswered(
  cues: CueBuilder,
  outcome: CheckOutcome,
  game: GameState,
  coach: CoachView | null,
): void {
  cues.push({
    k: "coach",
    effect: outcome.correct ? "checkRight" : "checkWrong",
  });
  if (outcome.correct)
    cues.say(
      outcome.streak >= 3 ? "check.right.streak" : "check.right",
      "coach",
    );
  else
    cues.say("check.wrong", "coach", {
      expected:
        outcome.kind === "betUnits"
          ? numberWords(outcome.expected)
          : countWords(outcome.expected),
    });
  if (outcome.stageUp) {
    cues.push({ k: "coach", effect: "stageUp" });
    const to = outcome.stageUp.to;
    cues.say("stage.up", "coach", {
      stage: numberWords(to),
      stagename: STAGES[to].name.toLowerCase(),
    });
    cues.say(`stage.intro.${to}`, "coach");
  } else if (coach?.bet && game.phase !== "gameOver") {
    const tc = indexCount(trueCount(game));
    if (tc >= 2)
      cues.say("bet.press", "coach", {
        true: countWords(tc),
        units: numberWords(coach.bet.units),
      });
    else if (tc <= -1) cues.say("bet.cold", "coach");
  }
}

export function directDecision(
  cues: CueBuilder,
  decision: Decision | null,
  coach: CoachView | null,
): void {
  if (!decision || !coach || coach.show.strategy === "off" || coach.stage < 4)
    return;
  if (!decision.agreed)
    cues.say("decision.disagree", "coach", {
      recommended: decision.recommended,
      situation: decision.situation,
    });
  else if (decision.deviation) {
    cues.push({ k: "coach", effect: "deviation" });
    cues.say("decision.deviation", "coach", { label: decision.deviation });
  }
}

export function directCoachToggle(
  cues: CueBuilder,
  enabled: boolean,
  stage: Stage,
): void {
  if (enabled) {
    cues.say("coach.on", "coach");
    cues.say(`stage.intro.${stage}`, "coach");
  } else {
    cues.say("coach.off", "callout");
  }
}

export function directReveal(cues: CueBuilder, game: GameState): void {
  cues.push({ k: "coach", effect: "countPulse" });
  cues.say("reveal", "coach", {
    running: countWords(game.count.running),
    true: countWords(indexCount(trueCount(game))),
  });
}
