// The blackjack engine: a pure state machine. `applyAction(state, action)`
// returns the next state and the events that happened, or an error and the
// unchanged state. Nothing here is random at run time: the shoe order comes
// from the game seed, so the same seed and the same actions always produce
// the same game. That is what lets the agent rebuild a game from its log and
// what makes the card count provable.
//
// Phases:
//   intro      the opening page is up; `enter` takes the player to the table
//   betting    waiting for a bet; `deal` starts a round
//   insurance  dealer shows an ace; `insurance` take/decline
//   playerTurn the active hand acts: hit, stand, double, split, surrender
//   settled    round over; `deal` starts the next round
//   gameOver   bankroll below the minimum bet; only a new game continues

import { seededRandom, shuffleInPlace } from "../../../shared/rng.ts";
import {
  type CardCode,
  cardValue,
  hiLoTag,
  rankOf,
  standardDeck,
} from "./cards.ts";
import { dealerShouldHit, handValue, isNatural, isPair } from "./hand.ts";
import type { Rules } from "./rules.ts";
import type { AvailableActions, PlayerAction } from "./strategy.ts";

/**
 * The item at `index`. The engine only asks for indexes it has just made or
 * checked (the first hand, the dealer's up card, the next card in the shoe),
 * so a miss is a bug in the engine, not bad input.
 */
function at<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) throw new Error(`engine: nothing at index ${index}`);
  return item;
}

/** One card from the shoe and its id (`<shoe index>.<position>`). */
interface Drawn {
  card: CardCode;
  id: string;
}

export type Phase =
  | "intro"
  | "betting"
  | "insurance"
  | "playerTurn"
  | "settled"
  | "gameOver";

export type Outcome =
  | "blackjack"
  | "win"
  | "push"
  | "lose"
  | "bust"
  | "surrender";

export interface PlayerHand {
  cards: CardCode[];
  /** Stable per-card ids ("shoe.position"), parallel to `cards`. */
  ids: string[];
  bet: number;
  doubled: boolean;
  fromSplit: boolean;
  splitAces: boolean;
  surrendered: boolean;
  done: boolean;
  outcome?: Outcome;
  /** What the hand returned at settlement, stake included. */
  payout?: number;
}

export interface DealerHand {
  cards: CardCode[];
  ids: string[];
  holeRevealed: boolean;
}

export interface Shoe {
  /** 1 for the first shoe of a game, +1 per reshuffle. */
  index: number;
  cards: CardCode[];
  /** Next card to deal. */
  position: number;
  /** The cut card sits before this position; reaching it means shuffle. */
  cutAt: number;
}

export interface CountState {
  /** Hi-Lo running count of every card the player has seen this shoe. */
  running: number;
  /** Cards seen this shoe (face up). */
  seen: number;
  /** Net tag of the cards seen this round, and how many. */
  roundNet: number;
  roundCards: number;
}

export interface Insurance {
  offered: boolean;
  taken: boolean;
  amount: number;
  /** Set at settlement. */
  won?: boolean;
}

export interface HandResult {
  hand: number;
  outcome: Outcome;
  bet: number;
  payout: number;
  total: number;
}

export interface RoundResult {
  round: number;
  hands: HandResult[];
  dealerTotal: number;
  dealerBust: boolean;
  dealerBlackjack: boolean;
  insurance?: { amount: number; won: boolean; payout: number };
  wagered: number;
  returned: number;
  net: number;
}

export interface Stats {
  rounds: number;
  handsWon: number;
  handsLost: number;
  handsPushed: number;
  blackjacks: number;
  /** +n: n rounds won in a row; −n: n lost in a row. Pushes keep it. */
  streak: number;
  biggestWin: number;
  peakBankroll: number;
}

export interface GameState {
  v: 1;
  /** Seed of the whole game; each shoe derives from it. */
  seed: string;
  rules: Rules;
  phase: Phase;
  bankroll: number;
  round: number;
  lastBet: number;
  shoe: Shoe;
  count: CountState;
  dealer: DealerHand;
  hands: PlayerHand[];
  activeHand: number;
  insurance: Insurance | null;
  result: RoundResult | null;
  stats: Stats;
}

export type GameAction =
  | { type: "enter" }
  | { type: "deal"; bet: number }
  | { type: "insurance"; take: boolean }
  | { type: "play"; action: PlayerAction };

export type GameEvent =
  | {
      t: "shuffle";
      shoe: number;
      decks: number;
      reason: "start" | "cut" | "exhausted";
    }
  | { t: "burn"; count: number }
  | { t: "bet"; amount: number }
  | { t: "deal"; to: "player"; hand: number; card: CardCode; id: string }
  | { t: "deal"; to: "dealer"; card: CardCode; id: string; faceDown: boolean }
  | { t: "reveal"; card: CardCode; id: string }
  | { t: "insuranceOffered" }
  | { t: "insurance"; take: boolean; amount: number }
  | { t: "peek"; dealerBlackjack: boolean }
  | { t: "playerBlackjack"; hand: number }
  | { t: "act"; hand: number; action: PlayerAction }
  | { t: "split"; hand: number; newHand: number }
  | {
      t: "handDone";
      hand: number;
      total: number;
      bust: boolean;
      reason:
        | "bust"
        | "stand"
        | "21"
        | "double"
        | "surrender"
        | "splitAces"
        | "blackjack";
    }
  | { t: "activeHand"; hand: number }
  | {
      t: "dealerDone";
      total: number;
      soft: boolean;
      bust: boolean;
      drew: number;
    }
  | { t: "settle"; result: RoundResult }
  | { t: "cutCard" }
  | { t: "gameOver" };

export type GameError =
  | "wrong-phase"
  | "invalid-bet"
  | "insufficient-funds"
  | "not-allowed";

export interface Transition {
  state: GameState;
  events: GameEvent[];
  error?: GameError;
}

/** Builds and shuffles shoe number `index` of the game seeded with `seed`. */
export function buildShoe(seed: string, index: number, rules: Rules): Shoe {
  const cards: CardCode[] = [];
  for (let d = 0; d < rules.decks; d++) cards.push(...standardDeck());
  shuffleInPlace(cards, seededRandom(`${seed}#shoe${index}`));
  return {
    index,
    cards,
    position: 0,
    cutAt: Math.floor(cards.length * rules.penetration),
  };
}

export function newGame(seed: string, rules: Rules): GameState {
  const shoe = buildShoe(seed, 1, rules);
  shoe.position = rules.burnCards;
  return {
    v: 1,
    seed,
    rules,
    phase: "intro",
    bankroll: rules.startingBankroll,
    round: 0,
    lastBet: rules.minBet,
    shoe,
    count: { running: 0, seen: 0, roundNet: 0, roundCards: 0 },
    dealer: { cards: [], ids: [], holeRevealed: false },
    hands: [],
    activeHand: 0,
    insurance: null,
    result: null,
    stats: {
      rounds: 0,
      handsWon: 0,
      handsLost: 0,
      handsPushed: 0,
      blackjacks: 0,
      streak: 0,
      biggestWin: 0,
      peakBankroll: rules.startingBankroll,
    },
  };
}

/** Events a brand-new game starts with (its first shuffle and burn). */
export function openingEvents(state: GameState): GameEvent[] {
  return [
    {
      t: "shuffle",
      shoe: state.shoe.index,
      decks: state.rules.decks,
      reason: "start",
    },
    ...(state.rules.burnCards > 0
      ? [{ t: "burn", count: state.rules.burnCards } as const]
      : []),
  ];
}

// ---------------------------------------------------------------------------
// Derived values
// ---------------------------------------------------------------------------

export function cardsRemaining(state: GameState): number {
  return state.shoe.cards.length - state.shoe.position;
}

/** Decks left in the shoe (undealt cards / 52): what a counter estimates
 * from the discard tray. */
export function decksRemaining(state: GameState): number {
  return cardsRemaining(state) / 52;
}

/** Running count divided by decks remaining. */
export function trueCount(state: GameState): number {
  const decks = Math.max(decksRemaining(state), 0.25);
  return state.count.running / decks;
}

export function cutCardReached(state: GameState): boolean {
  return state.shoe.position >= state.shoe.cutAt;
}

/** The dealer's face-up card, if dealt. */
export function dealerUpcard(state: GameState): CardCode | undefined {
  return state.dealer.cards[0];
}

/** What the active hand may do now. All false outside the player's turn. */
export function availableActions(state: GameState): AvailableActions {
  const none = {
    hit: false,
    stand: false,
    double: false,
    split: false,
    surrender: false,
  };
  if (state.phase !== "playerTurn") return none;
  const hand = state.hands[state.activeHand];
  if (!hand || hand.done) return none;
  const rules = state.rules;
  const twoCards = hand.cards.length === 2;
  const { total } = handValue(hand.cards);
  const canAfford = state.bankroll >= hand.bet;
  const doubleTotalOk =
    rules.doubleOn === "any" ||
    (rules.doubleOn === "9-11" && total >= 9 && total <= 11) ||
    (rules.doubleOn === "10-11" && total >= 10 && total <= 11);
  const splitAcesLocked = hand.splitAces && !rules.hitSplitAces;
  const pairOfAces = isPair(hand.cards) && rankOf(at(hand.cards, 0)) === "A";
  return {
    hit: !splitAcesLocked,
    stand: true,
    double:
      twoCards &&
      canAfford &&
      doubleTotalOk &&
      !splitAcesLocked &&
      (!hand.fromSplit || rules.doubleAfterSplit),
    split:
      twoCards &&
      isPair(hand.cards) &&
      canAfford &&
      state.hands.length < rules.maxHands &&
      (!hand.splitAces || (pairOfAces && rules.resplitAces)),
    surrender:
      rules.lateSurrender &&
      twoCards &&
      state.hands.length === 1 &&
      !hand.fromSplit,
  };
}

export function canTakeInsurance(state: GameState): boolean {
  const hand = state.hands[0];
  return (
    state.phase === "insurance" && !!hand && state.bankroll >= hand.bet / 2
  );
}

/** Bets the player may place now: [min, max] in bet units, or null. */
export function betRange(
  state: GameState,
): { min: number; max: number } | null {
  if (state.phase !== "betting" && state.phase !== "settled") return null;
  const max = Math.min(
    state.rules.maxBet,
    Math.floor(state.bankroll / state.rules.betUnit) * state.rules.betUnit,
  );
  if (max < state.rules.minBet) return null;
  return { min: state.rules.minBet, max };
}

// ---------------------------------------------------------------------------
// Transitions
// ---------------------------------------------------------------------------

export function applyAction(
  previous: GameState,
  action: GameAction,
): Transition {
  const state = structuredClone(previous);
  const events: GameEvent[] = [];
  const fail = (error: GameError): Transition => ({
    state: previous,
    events: [],
    error,
  });

  switch (action.type) {
    case "enter": {
      if (state.phase !== "intro") return fail("wrong-phase");
      state.phase = "betting";
      return { state, events };
    }
    case "deal": {
      if (state.phase !== "betting" && state.phase !== "settled")
        return fail("wrong-phase");
      const range = betRange(state);
      if (!range) return fail("insufficient-funds");
      const bet = action.bet;
      if (
        Number(bet) !== bet ||
        !Number.isFinite(bet) ||
        bet % state.rules.betUnit !== 0
      )
        return fail("invalid-bet");
      if (bet < range.min || bet > state.rules.maxBet)
        return fail("invalid-bet");
      if (bet > range.max) return fail("insufficient-funds");
      startRound(state, bet, events);
      return { state, events };
    }
    case "insurance": {
      if (state.phase !== "insurance") return fail("wrong-phase");
      const hand = at(state.hands, 0);
      const take = action.take && canTakeInsurance(state);
      const amount = take ? hand.bet / 2 : 0;
      state.bankroll -= amount;
      state.insurance = { offered: true, taken: take, amount };
      events.push({ t: "insurance", take, amount });
      afterInsurance(state, events);
      return { state, events };
    }
    case "play": {
      if (state.phase !== "playerTurn") return fail("wrong-phase");
      const can = availableActions(state);
      if (!can[action.action]) return fail("not-allowed");
      play(state, action.action, events);
      return { state, events };
    }
  }
}

/** Counts a card the player has just been shown. A card from a shoe that
 * ran dry mid-round (its id names an older shoe) belongs to the discards of
 * that shoe, not to the new one, so it does not enter the new count. */
function see(state: GameState, card: CardCode, id: string): void {
  if (!id.startsWith(`${state.shoe.index}.`)) return;
  const tag = hiLoTag(card);
  state.count.running += tag;
  state.count.seen += 1;
  state.count.roundNet += tag;
  state.count.roundCards += 1;
}

function shuffle(
  state: GameState,
  reason: "cut" | "exhausted",
  events: GameEvent[],
): void {
  state.shoe = buildShoe(state.seed, state.shoe.index + 1, state.rules);
  state.count.running = 0;
  state.count.seen = 0;
  events.push({
    t: "shuffle",
    shoe: state.shoe.index,
    decks: state.rules.decks,
    reason,
  });
  const burn = Math.min(state.rules.burnCards, state.shoe.cards.length);
  state.shoe.position = burn;
  if (burn > 0) events.push({ t: "burn", count: burn });
}

/** Takes the next card. A shoe that runs dry mid-round is replaced (only
 * possible with a single deck at deep penetration). */
function draw(state: GameState, events: GameEvent[]): Drawn {
  if (state.shoe.position >= state.shoe.cards.length)
    shuffle(state, "exhausted", events);
  const position = state.shoe.position;
  const card = at(state.shoe.cards, position);
  state.shoe.position += 1;
  return { card, id: `${state.shoe.index}.${position}` };
}

function dealToPlayer(
  state: GameState,
  handIndex: number,
  events: GameEvent[],
): void {
  const { card, id } = draw(state, events);
  const hand = at(state.hands, handIndex);
  hand.cards.push(card);
  hand.ids.push(id);
  see(state, card, id);
  events.push({ t: "deal", to: "player", hand: handIndex, card, id });
}

function dealToDealer(
  state: GameState,
  faceDown: boolean,
  events: GameEvent[],
): void {
  const { card, id } = draw(state, events);
  state.dealer.cards.push(card);
  state.dealer.ids.push(id);
  if (!faceDown) see(state, card, id);
  events.push({ t: "deal", to: "dealer", card, id, faceDown });
}

function revealHole(state: GameState, events: GameEvent[]): void {
  if (state.dealer.holeRevealed) return;
  const card = state.dealer.cards[1];
  const id = state.dealer.ids[1];
  if (card === undefined || id === undefined) return;
  state.dealer.holeRevealed = true;
  see(state, card, id);
  events.push({ t: "reveal", card, id });
}

function startRound(state: GameState, bet: number, events: GameEvent[]): void {
  if (cutCardReached(state)) shuffle(state, "cut", events);
  state.round += 1;
  state.lastBet = bet;
  state.bankroll -= bet;
  state.count.roundNet = 0;
  state.count.roundCards = 0;
  state.result = null;
  state.insurance = null;
  state.activeHand = 0;
  state.dealer = { cards: [], ids: [], holeRevealed: false };
  state.hands = [
    {
      cards: [],
      ids: [],
      bet,
      doubled: false,
      fromSplit: false,
      splitAces: false,
      surrendered: false,
      done: false,
    },
  ];
  events.push({ t: "bet", amount: bet });
  dealToPlayer(state, 0, events);
  dealToDealer(state, false, events);
  dealToPlayer(state, 0, events);
  dealToDealer(state, true, events);

  const up = at(state.dealer.cards, 0);
  if (rankOf(up) === "A" && state.rules.insurance && state.rules.dealerPeek) {
    state.phase = "insurance";
    state.insurance = { offered: true, taken: false, amount: 0 };
    events.push({ t: "insuranceOffered" });
    return;
  }
  afterInsurance(state, events);
}

/** After the insurance decision (or when none was offered): the peek, the
 * naturals, then the player's turn. */
function afterInsurance(state: GameState, events: GameEvent[]): void {
  const up = at(state.dealer.cards, 0);
  const upValue = cardValue(up);
  const dealerNatural = isNatural(state.dealer.cards);
  if (state.rules.dealerPeek && (upValue === 1 || upValue === 10)) {
    events.push({ t: "peek", dealerBlackjack: dealerNatural });
    if (dealerNatural) {
      const hand = at(state.hands, 0);
      hand.done = true;
      revealHole(state, events);
      settle(state, events);
      return;
    }
  }
  const hand = at(state.hands, 0);
  if (isNatural(hand.cards)) {
    hand.done = true;
    events.push({ t: "playerBlackjack", hand: 0 });
    events.push({
      t: "handDone",
      hand: 0,
      total: 21,
      bust: false,
      reason: "blackjack",
    });
    revealHole(state, events);
    settle(state, events);
    return;
  }
  state.phase = "playerTurn";
  state.activeHand = 0;
  events.push({ t: "activeHand", hand: 0 });
}

function finishHand(
  state: GameState,
  index: number,
  reason: Extract<GameEvent, { t: "handDone" }>["reason"],
  events: GameEvent[],
): void {
  const hand = at(state.hands, index);
  hand.done = true;
  const value = handValue(hand.cards);
  events.push({
    t: "handDone",
    hand: index,
    total: value.total,
    bust: value.bust,
    reason,
  });
}

function play(
  state: GameState,
  action: PlayerAction,
  events: GameEvent[],
): void {
  const index = state.activeHand;
  const hand = at(state.hands, index);
  events.push({ t: "act", hand: index, action });
  switch (action) {
    case "hit": {
      dealToPlayer(state, index, events);
      const value = handValue(hand.cards);
      if (value.bust) finishHand(state, index, "bust", events);
      else if (value.total === 21) finishHand(state, index, "21", events);
      break;
    }
    case "stand":
      finishHand(state, index, "stand", events);
      break;
    case "double": {
      state.bankroll -= hand.bet;
      hand.bet *= 2;
      hand.doubled = true;
      dealToPlayer(state, index, events);
      const value = handValue(hand.cards);
      finishHand(state, index, value.bust ? "bust" : "double", events);
      break;
    }
    case "split": {
      state.bankroll -= hand.bet;
      const aces = rankOf(at(hand.cards, 0)) === "A";
      const moved = at(hand.cards, 1);
      const movedId = at(hand.ids, 1);
      hand.cards.length = 1;
      hand.ids.length = 1;
      const newIndex = index + 1;
      state.hands.splice(newIndex, 0, {
        cards: [moved],
        ids: [movedId],
        bet: hand.bet,
        doubled: false,
        fromSplit: true,
        splitAces: aces,
        surrendered: false,
        done: false,
      });
      hand.fromSplit = true;
      hand.splitAces = aces;
      events.push({ t: "split", hand: index, newHand: newIndex });
      dealToPlayer(state, index, events);
      settleSplitDraw(state, index, events);
      break;
    }
    case "surrender": {
      hand.surrendered = true;
      finishHand(state, index, "surrender", events);
      break;
    }
  }
  if (hand.done) advance(state, events);
}

/** After a split hand gets its second card: split aces stop (unless they
 * pair again and may resplit); a 21 stops. */
function settleSplitDraw(
  state: GameState,
  index: number,
  events: GameEvent[],
): void {
  const hand = at(state.hands, index);
  if (hand.splitAces && !state.rules.hitSplitAces) {
    const canResplit =
      state.rules.resplitAces &&
      isPair(hand.cards) &&
      state.hands.length < state.rules.maxHands;
    if (!canResplit) finishHand(state, index, "splitAces", events);
    return;
  }
  if (handValue(hand.cards).total === 21)
    finishHand(state, index, "21", events);
}

function advance(state: GameState, events: GameEvent[]): void {
  for (let i = state.activeHand + 1; i < state.hands.length; i++) {
    const hand = at(state.hands, i);
    if (hand.done) continue;
    state.activeHand = i;
    events.push({ t: "activeHand", hand: i });
    if (hand.cards.length === 1) {
      dealToPlayer(state, i, events);
      settleSplitDraw(state, i, events);
    }
    if (!hand.done) return;
  }
  dealerTurn(state, events);
}

function dealerTurn(state: GameState, events: GameEvent[]): void {
  revealHole(state, events);
  const live = state.hands.some(
    (h) => !h.surrendered && !handValue(h.cards).bust,
  );
  let drew = 0;
  if (live) {
    while (dealerShouldHit(state.dealer.cards, state.rules.dealerHitsSoft17)) {
      dealToDealer(state, false, events);
      drew += 1;
    }
  }
  const value = handValue(state.dealer.cards);
  events.push({
    t: "dealerDone",
    total: value.total,
    soft: value.soft,
    bust: value.bust,
    drew,
  });
  settle(state, events);
}

function settle(state: GameState, events: GameEvent[]): void {
  const dealer = handValue(state.dealer.cards);
  const dealerBlackjack = isNatural(state.dealer.cards);
  const single = state.hands.length === 1;
  const results: HandResult[] = state.hands.map((hand, index) => {
    const value = handValue(hand.cards);
    const natural = single && !hand.fromSplit && isNatural(hand.cards);
    let outcome: Outcome;
    let payout: number;
    if (hand.surrendered) {
      outcome = "surrender";
      payout = hand.bet / 2;
    } else if (value.bust) {
      outcome = "bust";
      payout = 0;
    } else if (natural && dealerBlackjack) {
      outcome = "push";
      payout = hand.bet;
    } else if (natural) {
      outcome = "blackjack";
      payout = hand.bet + hand.bet * state.rules.blackjackPays;
    } else if (dealerBlackjack) {
      outcome = "lose";
      payout = 0;
    } else if (dealer.bust || value.total > dealer.total) {
      outcome = "win";
      payout = hand.bet * 2;
    } else if (value.total === dealer.total) {
      outcome = "push";
      payout = hand.bet;
    } else {
      outcome = "lose";
      payout = 0;
    }
    hand.outcome = outcome;
    hand.payout = payout;
    hand.done = true;
    return { hand: index, outcome, bet: hand.bet, payout, total: value.total };
  });
  let insurance: RoundResult["insurance"];
  if (state.insurance?.taken) {
    const won = dealerBlackjack;
    const payout = won ? state.insurance.amount * 3 : 0;
    state.insurance.won = won;
    insurance = { amount: state.insurance.amount, won, payout };
  }
  const wagered =
    results.reduce((sum, r) => sum + r.bet, 0) + (insurance?.amount ?? 0);
  const returned =
    results.reduce((sum, r) => sum + r.payout, 0) + (insurance?.payout ?? 0);
  const net = returned - wagered;
  state.bankroll += returned;
  const result: RoundResult = {
    round: state.round,
    hands: results,
    dealerTotal: dealer.total,
    dealerBust: dealer.bust,
    dealerBlackjack,
    insurance,
    wagered,
    returned,
    net,
  };
  state.result = result;

  const stats = state.stats;
  stats.rounds += 1;
  for (const r of results) {
    if (r.outcome === "win" || r.outcome === "blackjack") stats.handsWon += 1;
    else if (r.outcome === "push") stats.handsPushed += 1;
    else stats.handsLost += 1;
    if (r.outcome === "blackjack") stats.blackjacks += 1;
  }
  if (net > 0) stats.streak = stats.streak > 0 ? stats.streak + 1 : 1;
  else if (net < 0) stats.streak = stats.streak < 0 ? stats.streak - 1 : -1;
  stats.biggestWin = Math.max(stats.biggestWin, net);
  stats.peakBankroll = Math.max(stats.peakBankroll, state.bankroll);

  state.phase = "settled";
  events.push({ t: "settle", result });
  if (cutCardReached(state)) events.push({ t: "cutCard" });
  if (betRange(state) === null) {
    state.phase = "gameOver";
    events.push({ t: "gameOver" });
  }
}
