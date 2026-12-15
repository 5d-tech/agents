// Projects the private table state into the public TableView the scene
// renders. What the player could not see at a real table stays out: the hole
// card before it is turned, the shoe order, and the game seed. Teaching data
// is included only when the coach overlay is on.

import { coachView, halfDeck } from "./coach/coach.ts";
import type {
  CardFace,
  CoachView,
  Cue,
  HandView,
  ResultView,
  TableView,
} from "./contract/view.ts";
import { type CardCode, hiLoTag } from "./engine/cards.ts";
import {
  availableActions,
  betRange,
  canTakeInsurance,
  cutCardReached,
  decksRemaining,
  type RoundResult,
} from "./engine/game.ts";
import { handValue, isNatural } from "./engine/hand.ts";
import { rulesSummary } from "./engine/rules.ts";
import type { TableState } from "./table.ts";
import { teachView } from "./teacher/state.ts";

const CHIPS = [5, 25, 100, 500];

function face(card: CardCode, id: string, tags: boolean): CardFace {
  return tags ? { id, code: card, tag: hiLoTag(card) } : { id, code: card };
}

export function tableView(
  table: TableState,
  cues: Cue[] = [],
  refused?: TableView["refused"],
): TableView {
  const game = table.game;
  if (!game) throw new Error("a table view needs a game in progress");
  // The LLM teacher, when running, replaces the scripted coach's overlay.
  const teach = teachView(table.teach, game);
  const coach: CoachView | null = teach ? null : coachView(table.coach, game);
  const tags = teach
    ? teach.aids.tags
    : !!coach &&
      (coach.show.tags !== "off" ||
        (coach.lastCheck !== undefined && !coach.lastCheck.correct));
  const dealerCards = game.dealer.cards;
  const holeHidden = dealerCards.length >= 2 && !game.dealer.holeRevealed;
  const visibleDealer = holeHidden ? dealerCards.slice(0, 1) : dealerCards;
  const dealerValue = handValue(visibleDealer);
  const can = availableActions(game);
  const range = betRange(game);
  const single = game.hands.length === 1;
  const total = game.shoe.cards.length;
  const view: TableView = {
    v: 1,
    seq: table.seq,
    gameId: table.gameId ?? "",
    phase: game.phase,
    round: game.round,
    bankroll: game.bankroll,
    lastBet: game.lastBet,
    dealer: {
      cards: dealerCards.map((card, i) =>
        i === 1 && holeHidden
          ? { id: game.dealer.ids[i] ?? "", code: null }
          : face(card, game.dealer.ids[i] ?? "", tags),
      ),
      total: dealerCards.length ? dealerValue.total : null,
      soft: dealerValue.soft,
      holeHidden,
      blackjack: !holeHidden && isNatural(dealerCards),
      bust: !holeHidden && dealerValue.bust,
    },
    hands: game.hands.map((hand, i) => {
      const value = handValue(hand.cards);
      const view: HandView = {
        cards: hand.cards.map((card, j) => face(card, hand.ids[j] ?? "", tags)),
        bet: hand.bet,
        total: value.total,
        soft: value.soft,
        blackjack: single && !hand.fromSplit && isNatural(hand.cards),
        bust: value.bust,
        doubled: hand.doubled,
        fromSplit: hand.fromSplit,
        active: game.phase === "playerTurn" && i === game.activeHand,
        done: hand.done,
      };
      if (hand.outcome) view.outcome = hand.outcome;
      if (hand.payout !== undefined) view.payout = hand.payout;
      return view;
    }),
    activeHand: game.activeHand,
    can: { ...can, insurance: canTakeInsurance(game), deal: range !== null },
    betRange: range,
    insurance: game.insurance ? { ...game.insurance } : null,
    result: game.result ? resultView(game.result) : null,
    rules: {
      summary: rulesSummary(game.rules),
      decks: game.rules.decks,
      minBet: game.rules.minBet,
      maxBet: game.rules.maxBet,
      betUnit: game.rules.betUnit,
      blackjackPays: game.rules.blackjackPays,
      lateSurrender: game.rules.lateSurrender,
      hitsSoft17: game.rules.dealerHitsSoft17,
      doubleAfterSplit: game.rules.doubleAfterSplit,
    },
    chips: CHIPS.filter(
      (c) => c >= game.rules.betUnit && c <= game.rules.maxBet,
    ),
    shoe: {
      index: game.shoe.index,
      cardsLeft: total - game.shoe.position,
      total,
      decksLeftApprox: halfDeck(decksRemaining(game)),
      dealtFraction: game.shoe.position / total,
      cutFraction: game.shoe.cutAt / total,
      cutReached: cutCardReached(game),
    },
    stats: { ...game.stats },
    prefs: { ...table.prefs },
    coach,
    teach,
    history: publicHistory(
      table,
      !!teach || !!coach,
      !!teach?.ask || !!coach?.check,
    ),
    cues,
  };
  if (refused) view.refused = refused;
  return view;
}

function resultView(result: RoundResult): ResultView {
  const view: ResultView = {
    round: result.round,
    net: result.net,
    wagered: result.wagered,
    returned: result.returned,
    dealerTotal: result.dealerTotal,
    dealerBust: result.dealerBust,
    dealerBlackjack: result.dealerBlackjack,
    hands: result.hands.map((h) => ({ ...h })),
  };
  if (result.insurance) view.insurance = { ...result.insurance };
  return view;
}

/** The round log for the scene. Counts only while teaching, and the newest
 * round's counts stay hidden while a question about them is waiting. */
function publicHistory(
  table: TableState,
  teaching: boolean,
  asking: boolean,
): TableView["history"] {
  const last = table.history.length - 1;
  return table.history.map((r, i) => {
    const { count, ...rest } = r;
    const record = {
      ...rest,
      hands: r.hands.map((h) => ({ ...h, cards: [...h.cards] })),
      dealer: { ...r.dealer, cards: [...r.dealer.cards] },
    };
    return teaching && count && !(asking && i === last)
      ? { ...record, count: { ...count } }
      : record;
  });
}
