// The scene's reader for ph.state: every field read from JSON, never
// asserted. Returns null for anything that is not a hold'em view.

import {
  type Json,
  readBoolean,
  readNumber,
  readOneOf,
  readRecord,
  readString,
} from "../../shared/json.ts";
import {
  readCard,
  readList,
  readRefusal,
  readTableCue,
} from "../../shared/read-table.ts";
import {
  type HoldemCard,
  type HoldemLegal,
  type HoldemSeatView,
  type HoldemView,
  SEAT_ACTIONS,
  STREET_NAMES,
} from "./contract.ts";

const num = (value: Json | undefined) => readNumber(value) ?? 0;

function readHoldemCard(value: Json): HoldemCard | undefined {
  const raw = readRecord(value);
  const id = readString(raw.id);
  if (!id) return undefined;
  return { id, code: readCard(raw.code) ?? null };
}

function readSeat(value: Json): HoldemSeatView | undefined {
  const raw = readRecord(value);
  const seat = readNumber(raw.seat);
  const name = readString(raw.name);
  if (seat === undefined || !name) return undefined;
  const last = readRecord(raw.last);
  const action = readOneOf(last.action, SEAT_ACTIONS);
  return {
    seat,
    name,
    label: readString(raw.label) ?? "",
    you: readBoolean(raw.you) ?? false,
    stack: num(raw.stack),
    bet: num(raw.bet),
    folded: readBoolean(raw.folded) ?? false,
    allIn: readBoolean(raw.allIn) ?? false,
    inHand: readBoolean(raw.inHand) ?? false,
    button: readBoolean(raw.button) ?? false,
    position: readString(raw.position) ?? "",
    cards: readList(raw.cards, readHoldemCard),
    last: action ? { action, to: num(last.to) } : null,
    shown: readString(raw.shown) ?? null,
    won: num(raw.won),
  };
}

function readLegal(value: Json | undefined): HoldemLegal | null {
  const raw = readRecord(value);
  if (readBoolean(raw.fold) === undefined) return null;
  return {
    fold: readBoolean(raw.fold) ?? false,
    check: readBoolean(raw.check) ?? false,
    call: readBoolean(raw.call) ?? false,
    callAmount: num(raw.callAmount),
    raise: readBoolean(raw.raise) ?? false,
    minRaiseTo: num(raw.minRaiseTo),
    maxRaiseTo: num(raw.maxRaiseTo),
  };
}

export function readHoldemView(value: Json | undefined): HoldemView | null {
  const raw = readRecord(value);
  const gameId = readString(raw.gameId);
  const seq = readNumber(raw.seq);
  const phase = readOneOf(raw.phase, [
    "waiting",
    "playing",
    "gameOver",
  ] as const);
  if (
    raw.v !== 1 ||
    raw.game !== "holdem" ||
    !gameId ||
    seq === undefined ||
    !phase
  )
    return null;
  const you = readRecord(raw.you);
  const blinds = readRecord(raw.blinds);
  const rules = readRecord(raw.rules);
  const stats = readRecord(raw.stats);
  const result = readRecord(raw.result);
  const awards = readList(result.awards, (item) => {
    const a = readRecord(item);
    const seat = readNumber(a.seat);
    if (seat === undefined) return undefined;
    return {
      seat,
      amount: num(a.amount),
      pot: num(a.pot),
      hand: readString(a.hand) ?? null,
    };
  });
  return {
    v: 1,
    game: "holdem",
    seq,
    gameId,
    phase,
    handNumber: num(raw.handNumber),
    street: readOneOf(raw.street, STREET_NAMES) ?? null,
    board: readList(raw.board, readHoldemCard),
    pot: num(raw.pot),
    seats: readList(raw.seats, readSeat),
    toAct: readNumber(raw.toAct) ?? null,
    you: { best: readString(you.best) ?? null, legal: readLegal(you.legal) },
    blinds: { small: num(blinds.small), big: num(blinds.big) },
    rules: {
      summary: readString(rules.summary) ?? "",
      buyIn: num(rules.buyIn),
      chipUnit: num(rules.chipUnit),
    },
    result:
      readNumber(result.yourNet) === undefined
        ? null
        : {
            awards,
            yourNet: num(result.yourNet),
            uncontested: readBoolean(result.uncontested) ?? false,
          },
    stats: {
      hands: num(stats.hands),
      won: num(stats.won),
      biggestPot: num(stats.biggestPot),
    },
    cues: readList(raw.cues, readTableCue),
    refused: readRefusal(raw.refused),
  };
}
