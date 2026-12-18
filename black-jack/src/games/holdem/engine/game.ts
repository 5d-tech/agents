// The Texas Hold'em game: six seats (the player is seat 0, bottom right;
// seats run clockwise), the button, blinds, four betting rounds, all-ins
// and side pots, the showdown. No-limit: a bet or raise can be anything
// from the minimum up to the whole stack.
//
// Nothing here is random at run time: each hand's deck comes from the
// game's seed and the hand number, and each opponent decision from the seed
// and the action count, so the agent rebuilds any game from its log (only
// the player's actions are in it) and tests can pin exact hands.
//
// A hand runs until the player must act or it ends: opponents act inside
// the same call, and their actions come back as events for the dealer's
// callouts and the table's motion.

import { type CardCode, standardDeck } from "../../../shared/cards.ts";
import { seededRandom, shuffleInPlace } from "../../../shared/rng.ts";
import { type BotStyle, decide, REGULARS } from "./bots.ts";
import { evaluate, type HandValue } from "./evaluate.ts";
import { type Award, awardPots, buildPots, type Pot } from "./pots.ts";
import type { HoldemRules } from "./rules.ts";

export const YOU = 0;
export const STREETS = ["preflop", "flop", "turn", "river"] as const;
export type Street = (typeof STREETS)[number];
export type ActionName = "fold" | "check" | "call" | "bet" | "raise" | "allin";

export interface Player {
  name: string;
  /** null for the player. */
  bot: BotStyle | null;
  stack: number;
  rebuys: number;
}

export interface SeatState {
  cards: CardCode[];
  cardIds: string[];
  /** Chips in front of the seat this street. */
  bet: number;
  /** Chips the seat put in this hand. */
  total: number;
  folded: boolean;
  allIn: boolean;
  /** Acted since the bet last changed. */
  acted: boolean;
  /** The full-raise count when it last acted (it may raise again only after
   * a new full raise). */
  actedAtRaise: number;
  last: { action: ActionName | "blind"; to: number } | null;
}

export interface ActionRecord {
  seat: number;
  street: Street;
  action: ActionName;
  /** The seat's bet this street after the action. */
  to: number;
  /** Chips the action put in. */
  added: number;
}

export interface ShownHand {
  seat: number;
  value: HandValue;
}

export interface HandResult {
  pots: Pot[];
  awards: Award[];
  /** Hands turned up at showdown (none when everyone else folded). */
  shown: ShownHand[];
  /** Your stack change over the hand. */
  yourNet: number;
  uncontested: boolean;
}

export interface Hand {
  number: number;
  button: number;
  smallBlindSeat: number;
  bigBlindSeat: number;
  deck: CardCode[];
  position: number;
  board: CardCode[];
  boardIds: string[];
  street: Street;
  seats: SeatState[];
  currentBet: number;
  /** The size of the last full raise (the minimum next raise). */
  minRaise: number;
  fullRaises: number;
  toAct: number | null;
  log: ActionRecord[];
  showdown: boolean;
  result: HandResult | null;
  yourStackBefore: number;
}

export interface HoldemGame {
  seed: string;
  rules: HoldemRules;
  players: Player[];
  handNumber: number;
  button: number;
  hand: Hand | null;
  /** waiting: between hands; playing: a hand waits for the player. */
  phase: "waiting" | "playing" | "gameOver";
  stats: { hands: number; won: number; biggestPot: number };
}

export type HoldemEvent =
  /** An opponent short of the big blind tops up to the buy-in. */
  | { kind: "rebuy"; seat: number; stack: number; added: number }
  | { kind: "handStart"; number: number; button: number }
  | { kind: "blind"; seat: number; amount: number; which: "small" | "big" }
  | { kind: "hole"; seat: number; cardIds: string[] }
  | { kind: "act"; record: ActionRecord }
  | { kind: "street"; street: Street; cards: CardCode[]; cardIds: string[] }
  | { kind: "collect"; pot: number }
  | { kind: "showdown"; shown: ShownHand[] }
  | { kind: "award"; seat: number; amount: number; pot: number; hand?: string }
  | { kind: "yourTurn" }
  | { kind: "gameOver" };

export function newGame(seed: string, rules: HoldemRules): HoldemGame {
  const players: Player[] = [
    { name: "You", bot: null, stack: rules.buyIn, rebuys: 0 },
    ...REGULARS.slice(0, rules.seats - 1).map((bot) => ({
      name: bot.name,
      bot,
      stack: rules.buyIn,
      rebuys: 0,
    })),
  ];
  const first = Math.floor(seededRandom(`${seed}#button`)() * players.length);
  return {
    seed,
    rules,
    players,
    handNumber: 0,
    // The first hand moves the button on by one.
    button: (first + players.length - 1) % players.length,
    hand: null,
    phase: "waiting",
    stats: { hands: 0, won: 0, biggestPot: 0 },
  };
}

function seatsCount(game: HoldemGame): number {
  return game.players.length;
}

function nextSeat(game: HoldemGame, from: number): number {
  return (from + 1) % seatsCount(game);
}

export function potTotal(hand: Hand): number {
  return hand.seats.reduce((sum, s) => sum + s.total, 0);
}

function inHand(hand: Hand): number[] {
  return hand.seats.flatMap((s, i) => (s.folded ? [] : [i]));
}

function canActSeats(hand: Hand): number[] {
  return hand.seats.flatMap((s, i) => (s.folded || s.allIn ? [] : [i]));
}

/** The next seat after `from` that can still act, or null. */
function nextToAct(game: HoldemGame, hand: Hand, from: number): number | null {
  let seat = from;
  for (let i = 0; i < seatsCount(game); i++) {
    seat = nextSeat(game, seat);
    const s = hand.seats[seat];
    if (s && !s.folded && !s.allIn) return seat;
  }
  return null;
}

function put(
  game: HoldemGame,
  hand: Hand,
  seat: number,
  amount: number,
): number {
  const player = game.players[seat];
  const s = hand.seats[seat];
  if (!player || !s) return 0;
  const added = Math.min(amount, player.stack);
  player.stack -= added;
  s.bet += added;
  s.total += added;
  if (player.stack === 0) s.allIn = true;
  return added;
}

/** A card off the deck and its id (`<hand>.<position>`). */
export interface DrawnCard {
  card: CardCode;
  id: string;
}

function draw(hand: Hand): DrawnCard {
  const card = hand.deck[hand.position];
  if (card === undefined) throw new Error("the deck ran out");
  const id = `${hand.number}.${hand.position}`;
  hand.position += 1;
  return { card, id };
}

/** What the seat to act may do. */
export interface Legal {
  fold: boolean;
  check: boolean;
  call: boolean;
  /** Chips a call puts in (all in when short). */
  callAmount: number;
  raise: boolean;
  /** Bet or raise to at least this (this street's total), unless all in. */
  minRaiseTo: number;
  /** All in: this street's total if the whole stack goes in. */
  maxRaiseTo: number;
}

export function legal(game: HoldemGame, seat: number): Legal | null {
  const hand = game.hand;
  if (!hand || hand.toAct !== seat || hand.result) return null;
  const s = hand.seats[seat];
  const player = game.players[seat];
  if (!s || !player) return null;
  const toCall = Math.max(0, hand.currentBet - s.bet);
  const maxRaiseTo = s.bet + player.stack;
  const others = canActSeats(hand).filter((i) => i !== seat).length;
  const reopened = !s.acted || s.actedAtRaise < hand.fullRaises;
  const minRaiseTo = Math.min(
    maxRaiseTo,
    hand.currentBet === 0
      ? game.rules.bigBlind
      : hand.currentBet + hand.minRaise,
  );
  return {
    fold: toCall > 0,
    check: toCall === 0,
    call: toCall > 0,
    callAmount: Math.min(toCall, player.stack),
    raise: reopened && others > 0 && maxRaiseTo > hand.currentBet,
    minRaiseTo,
    maxRaiseTo,
  };
}

/** Starts the next hand: rebuys, the button, blinds, hole cards; then the
 * opponents act until it is the player's turn or the hand ends. */
export function startHand(game: HoldemGame): HoldemEvent[] {
  if (game.phase !== "waiting") return [];
  const events: HoldemEvent[] = [];
  game.players.forEach((p, seat) => {
    if (p.bot && p.stack < game.rules.bigBlind && game.rules.opponentsRebuy) {
      const added = game.rules.buyIn - p.stack;
      p.stack = game.rules.buyIn;
      p.rebuys += 1;
      events.push({ kind: "rebuy", seat, stack: p.stack, added });
    }
  });
  game.handNumber += 1;
  game.button = nextSeat(game, game.button);
  const number = game.handNumber;
  const deck = shuffleInPlace(
    standardDeck(),
    seededRandom(`${game.seed}#hand${number}`),
  );
  const smallBlindSeat = nextSeat(game, game.button);
  const bigBlindSeat = nextSeat(game, smallBlindSeat);
  const hand: Hand = {
    number,
    button: game.button,
    smallBlindSeat,
    bigBlindSeat,
    deck,
    position: 0,
    board: [],
    boardIds: [],
    street: "preflop",
    seats: game.players.map(() => ({
      cards: [],
      cardIds: [],
      bet: 0,
      total: 0,
      folded: false,
      allIn: false,
      acted: false,
      actedAtRaise: -1,
      last: null,
    })),
    currentBet: game.rules.bigBlind,
    minRaise: game.rules.bigBlind,
    fullRaises: 0,
    toAct: null,
    log: [],
    showdown: false,
    result: null,
    yourStackBefore: game.players[YOU]?.stack ?? 0,
  };
  game.hand = hand;
  game.phase = "playing";
  events.push({ kind: "handStart", number, button: game.button });
  for (const [seat, which, size] of [
    [smallBlindSeat, "small", game.rules.smallBlind],
    [bigBlindSeat, "big", game.rules.bigBlind],
  ] as const) {
    const amount = put(game, hand, seat, size);
    const s = hand.seats[seat];
    if (s) s.last = { action: "blind", to: s.bet };
    events.push({ kind: "blind", seat, amount, which });
  }
  // Two cards each, one at a time, starting left of the button.
  for (let round = 0; round < 2; round++) {
    let seat = smallBlindSeat;
    for (let i = 0; i < seatsCount(game); i++) {
      const { card, id } = draw(hand);
      const s = hand.seats[seat];
      if (s) {
        s.cards.push(card);
        s.cardIds.push(id);
      }
      seat = nextSeat(game, seat);
    }
  }
  for (let seat = 0; seat < seatsCount(game); seat++) {
    const s = hand.seats[seat];
    if (s) events.push({ kind: "hole", seat, cardIds: [...s.cardIds] });
  }
  hand.toAct = nextToAct(game, hand, bigBlindSeat);
  advance(game, events);
  return events;
}

/** Why the player's action can't be taken, or undefined when it can. */
export function actionProblem(
  game: HoldemGame,
  action: string,
  to: number | undefined,
): string | undefined {
  if (game.phase !== "playing") return "not-playing";
  const can = legal(game, YOU);
  if (!can) return "not-your-turn";
  if (action === "fold") return can.fold ? undefined : "check-instead";
  if (action === "check") return can.check ? undefined : "cannot-check";
  if (action === "call") return can.call ? undefined : "nothing-to-call";
  if (action === "allin") return undefined;
  if (action === "raise") {
    if (!can.raise) return "cannot-raise";
    if (to === undefined || !Number.isFinite(to)) return "raise-amount";
    if (to >= can.maxRaiseTo) return undefined;
    if (to < can.minRaiseTo) return "raise-too-small";
    if (to % game.rules.chipUnit !== 0) return "raise-unit";
    return undefined;
  }
  return "unknown-action";
}

/** The player acts (checked with actionProblem); the hand then runs on
 * until it is their turn again or it ends. */
export function playerAct(
  game: HoldemGame,
  action: "fold" | "check" | "call" | "raise" | "allin",
  to?: number,
): HoldemEvent[] {
  const events: HoldemEvent[] = [];
  apply(game, YOU, action, to, events);
  advance(game, events);
  return events;
}

/** Applies one action for `seat` and moves the turn on. */
function apply(
  game: HoldemGame,
  seat: number,
  wanted: "fold" | "check" | "call" | "raise" | "allin",
  to: number | undefined,
  events: HoldemEvent[],
): void {
  const hand = game.hand;
  const s = hand?.seats[seat];
  const player = game.players[seat];
  if (!hand || !s || !player) return;
  const can = legal(game, seat);
  if (!can) return;
  let action: ActionName = wanted;
  let added = 0;
  if (wanted === "fold") {
    s.folded = true;
  } else if (wanted === "check") {
    action = "check";
  } else if (wanted === "call") {
    added = put(game, hand, seat, can.callAmount);
    if (s.allIn) action = "allin";
  } else {
    const target =
      wanted === "allin" || !can.raise
        ? wanted === "allin"
          ? can.maxRaiseTo
          : hand.currentBet
        : Math.min(
            can.maxRaiseTo,
            Math.max(can.minRaiseTo, to ?? can.minRaiseTo),
          );
    const before = hand.currentBet;
    added = put(game, hand, seat, Math.max(0, target - s.bet));
    if (s.bet > before) {
      const raisedBy = s.bet - before;
      // A full raise reopens the betting; a short all-in does not.
      if (raisedBy >= hand.minRaise) {
        hand.minRaise = raisedBy;
        hand.fullRaises += 1;
      }
      hand.currentBet = s.bet;
      for (const [i, other] of hand.seats.entries())
        if (i !== seat && !other.folded && !other.allIn) other.acted = false;
      action = s.allIn ? "allin" : before === 0 ? "bet" : "raise";
    } else action = s.allIn ? "allin" : added > 0 ? "call" : "check";
  }
  s.acted = true;
  s.actedAtRaise = hand.fullRaises;
  s.last = { action, to: s.bet };
  const record: ActionRecord = {
    seat,
    street: hand.street,
    action,
    to: s.bet,
    added,
  };
  hand.log.push(record);
  events.push({ kind: "act", record });
  hand.toAct = nextToAct(game, hand, seat);
}

function roundComplete(hand: Hand): boolean {
  return hand.seats.every(
    (s) => s.folded || s.allIn || (s.acted && s.bet === hand.currentBet),
  );
}

/** Opponents act; streets turn; the hand ends. Stops at the player's turn. */
function advance(game: HoldemGame, events: HoldemEvent[]): void {
  const hand = game.hand;
  if (!hand) return;
  for (let guard = 0; guard < 400; guard++) {
    if (inHand(hand).length === 1) {
      settle(game, events, false);
      return;
    }
    if (roundComplete(hand)) {
      if (hand.street === "river") {
        settle(game, events, true);
        return;
      }
      nextStreet(game, hand, events);
      continue;
    }
    const seat = hand.toAct;
    if (seat === null) {
      // Nobody can act but bets are unequal: cannot happen; end safely.
      settle(game, events, true);
      return;
    }
    if (seat === YOU) {
      events.push({ kind: "yourTurn" });
      return;
    }
    botAct(game, hand, seat, events);
  }
  throw new Error("the hand did not finish");
}

function nextStreet(game: HoldemGame, hand: Hand, events: HoldemEvent[]): void {
  events.push({ kind: "collect", pot: potTotal(hand) });
  const index = STREETS.indexOf(hand.street);
  const street = STREETS[index + 1] ?? "river";
  hand.street = street;
  draw(hand); // burn
  const count = street === "flop" ? 3 : 1;
  const cards: CardCode[] = [];
  const ids: string[] = [];
  for (let i = 0; i < count; i++) {
    const { card, id } = draw(hand);
    cards.push(card);
    ids.push(id);
  }
  hand.board.push(...cards);
  hand.boardIds.push(...ids);
  for (const s of hand.seats) {
    s.bet = 0;
    s.acted = false;
    s.actedAtRaise = -1;
    if (!s.folded && !s.allIn) s.last = null;
  }
  hand.currentBet = 0;
  hand.minRaise = game.rules.bigBlind;
  hand.fullRaises = 0;
  events.push({ kind: "street", street, cards, cardIds: ids });
  // With one or no player able to bet, the rest of the board just runs out.
  hand.toAct =
    canActSeats(hand).length > 1 ? nextToAct(game, hand, hand.button) : null;
  if (hand.toAct === null) for (const s of hand.seats) s.acted = true;
}

function botAct(
  game: HoldemGame,
  hand: Hand,
  seat: number,
  events: HoldemEvent[],
): void {
  const player = game.players[seat];
  const s = hand.seats[seat];
  const can = legal(game, seat);
  if (!player?.bot || !s || !can) return;
  const random = seededRandom(
    `${game.seed}#hand${hand.number}#act${hand.log.length}`,
  );
  const decision = decide(
    player.bot,
    {
      hole: s.cards,
      board: hand.board,
      opponents: inHand(hand).length - 1,
      pot: potTotal(hand),
      toCall: can.callAmount,
      stack: player.stack,
      currentBet: hand.currentBet,
      minRaiseTo: can.raise ? can.minRaiseTo : undefined,
      bet: s.bet,
      bigBlind: game.rules.bigBlind,
      chipUnit: game.rules.chipUnit,
      preflop: hand.street === "preflop",
      raises: hand.log.filter(
        (r) =>
          r.street === hand.street &&
          (r.action === "bet" || r.action === "raise" || r.action === "allin"),
      ).length,
    },
    random,
  );
  let action = decision.action;
  // Never fold when checking is free.
  if (action === "fold" && can.check) action = "check";
  if (action === "check" && !can.check) action = "fold";
  if (action === "call" && can.check) action = "check";
  apply(
    game,
    seat,
    action,
    decision.action === "raise" ? decision.to : undefined,
    events,
  );
}

function settle(
  game: HoldemGame,
  events: HoldemEvent[],
  showdown: boolean,
): void {
  const hand = game.hand;
  if (!hand) return;
  if (hand.seats.some((s) => s.bet > 0))
    events.push({ kind: "collect", pot: potTotal(hand) });
  // Everyone all in before the river: deal the rest of the board.
  if (showdown) {
    while (hand.board.length < 5) {
      const index = STREETS.indexOf(hand.street);
      const street = STREETS[index + 1] ?? "river";
      hand.street = street;
      draw(hand);
      const count = street === "flop" ? 3 : 1;
      const cards: CardCode[] = [];
      const ids: string[] = [];
      for (let i = 0; i < count; i++) {
        const next = draw(hand);
        cards.push(next.card);
        ids.push(next.id);
      }
      hand.board.push(...cards);
      hand.boardIds.push(...ids);
      events.push({ kind: "street", street, cards, cardIds: ids });
    }
  }
  const live = inHand(hand);
  const shown: ShownHand[] = showdown
    ? live.map((seat) => ({
        seat,
        value: evaluate([...(hand.seats[seat]?.cards ?? []), ...hand.board]),
      }))
    : [];
  hand.showdown = showdown;
  if (showdown) events.push({ kind: "showdown", shown });
  const pots = buildPots(
    hand.seats.map((s) => s.total),
    hand.seats.map((s) => s.folded),
  );
  const scores = hand.seats.map((_, seat) => {
    if (!live.includes(seat)) return undefined;
    if (!showdown) return 0;
    return shown.find((h) => h.seat === seat)?.value.score;
  });
  const awards = awardPots(pots, scores, hand.button);
  for (const a of awards) {
    const player = game.players[a.seat];
    if (player) player.stack += a.amount;
    const name = shown.find((h) => h.seat === a.seat)?.value.name;
    events.push(
      name === undefined
        ? { kind: "award", seat: a.seat, amount: a.amount, pot: a.pot }
        : {
            kind: "award",
            seat: a.seat,
            amount: a.amount,
            pot: a.pot,
            hand: name,
          },
    );
  }
  for (const s of hand.seats) s.bet = 0;
  const you = game.players[YOU];
  const yourNet = (you?.stack ?? 0) - hand.yourStackBefore;
  hand.result = { pots, awards, shown, yourNet, uncontested: !showdown };
  hand.toAct = null;
  game.stats.hands += 1;
  if (awards.some((a) => a.seat === YOU && a.amount > 0) && yourNet > 0)
    game.stats.won += 1;
  game.stats.biggestPot = Math.max(game.stats.biggestPot, potTotal(hand));
  game.phase = you && you.stack <= 0 ? "gameOver" : "waiting";
  if (game.phase === "gameOver") events.push({ kind: "gameOver" });
}
