// Basic strategy and count-based deviations, computed from the real hand and
// the real shoe. Charts are for a multi-deck shoe (4–8 decks) with the
// engine's rule switches applied: S17/H17, double after split, late
// surrender. Deviations are the Illustrious 18 plays that apply under these
// rules plus the "Fab 4" surrenders, indexed on the true count truncated
// toward zero.

import { type CardCode, cardValue, rankOf } from "./cards.ts";
import { handValue, isPair } from "./hand.ts";
import type { Rules } from "./rules.ts";

export type PlayerAction = "hit" | "stand" | "double" | "split" | "surrender";

export interface AvailableActions {
  hit: boolean;
  stand: boolean;
  double: boolean;
  split: boolean;
  surrender: boolean;
}

/** Chart codes: H hit, S stand, D double/else hit, Ds double/else stand,
 * P split, Ph split with DAS else hit, Rh surrender/else hit,
 * Rs surrender/else stand, Rp surrender/else split. */
type Code = "H" | "S" | "D" | "Ds" | "P" | "Ph" | "Rh" | "Rs" | "Rp";

/** A strategy chart: one row per total (or pair value), one column per
 * dealer up card. */
interface Chart {
  readonly [row: number]: readonly Code[] | undefined;
}

/** The code in `chart` at `row` and `col`. Every caller asks for a row the
 * chart has, so a miss is a bug in the chart. */
function cell(chart: Chart, row: number, col: number): Code {
  const code = chart[row]?.[col];
  if (code === undefined) throw new Error(`no chart cell ${row}/${col}`);
  return code;
}

/** Columns: dealer up 2,3,4,5,6,7,8,9,T,A. */
const HARD: Chart = {
  8: ["H", "H", "H", "H", "H", "H", "H", "H", "H", "H"],
  9: ["H", "D", "D", "D", "D", "H", "H", "H", "H", "H"],
  10: ["D", "D", "D", "D", "D", "D", "D", "D", "H", "H"],
  11: ["D", "D", "D", "D", "D", "D", "D", "D", "D", "H"],
  12: ["H", "H", "S", "S", "S", "H", "H", "H", "H", "H"],
  13: ["S", "S", "S", "S", "S", "H", "H", "H", "H", "H"],
  14: ["S", "S", "S", "S", "S", "H", "H", "H", "H", "H"],
  15: ["S", "S", "S", "S", "S", "H", "H", "H", "Rh", "H"],
  16: ["S", "S", "S", "S", "S", "H", "H", "Rh", "Rh", "Rh"],
  17: ["S", "S", "S", "S", "S", "S", "S", "S", "S", "S"],
};

const SOFT: Chart = {
  13: ["H", "H", "H", "D", "D", "H", "H", "H", "H", "H"],
  14: ["H", "H", "H", "D", "D", "H", "H", "H", "H", "H"],
  15: ["H", "H", "D", "D", "D", "H", "H", "H", "H", "H"],
  16: ["H", "H", "D", "D", "D", "H", "H", "H", "H", "H"],
  17: ["H", "D", "D", "D", "D", "H", "H", "H", "H", "H"],
  18: ["S", "Ds", "Ds", "Ds", "Ds", "S", "S", "H", "H", "H"],
  19: ["S", "S", "S", "S", "S", "S", "S", "S", "S", "S"],
  20: ["S", "S", "S", "S", "S", "S", "S", "S", "S", "S"],
};

/** Keyed by the pair's card value (1 = aces, 10 = tens). */
const PAIRS: Chart = {
  1: ["P", "P", "P", "P", "P", "P", "P", "P", "P", "P"],
  2: ["Ph", "Ph", "P", "P", "P", "P", "H", "H", "H", "H"],
  3: ["Ph", "Ph", "P", "P", "P", "P", "H", "H", "H", "H"],
  4: ["H", "H", "H", "Ph", "Ph", "H", "H", "H", "H", "H"],
  6: ["Ph", "P", "P", "P", "P", "H", "H", "H", "H", "H"],
  7: ["P", "P", "P", "P", "P", "P", "H", "H", "H", "H"],
  8: ["P", "P", "P", "P", "P", "P", "P", "P", "P", "P"],
  9: ["P", "P", "P", "P", "P", "S", "P", "P", "S", "S"],
  10: ["S", "S", "S", "S", "S", "S", "S", "S", "S", "S"],
};

function column(upcard: CardCode): number {
  const value = cardValue(upcard);
  return value === 1 ? 9 : value - 2;
}

/** The chart code with the H17 changes applied. */
function chartCode(
  cards: readonly CardCode[],
  upcard: CardCode,
  rules: Rules,
  usePairs: boolean,
): Code {
  const col = column(upcard);
  const up = cardValue(upcard);
  const h17 = rules.dealerHitsSoft17;
  const [first] = cards;
  if (usePairs && first && isPair(cards)) {
    const pairValue = cardValue(first);
    if (PAIRS[pairValue]) {
      if (h17 && pairValue === 8 && up === 1) return "Rp";
      return cell(PAIRS, pairValue, col);
    }
  }
  const { total, soft } = handValue(cards);
  if (soft && total >= 13 && total <= 20) {
    if (h17 && total === 18 && up === 2) return "Ds";
    if (h17 && total === 19 && up === 6) return "Ds";
    return cell(SOFT, total, col);
  }
  if (soft && total >= 21) return "S";
  if (soft) return "H"; // soft 12: two aces that could not be split
  if (h17 && up === 1) {
    if (total === 11) return "D";
    if (total === 15) return "Rh";
    if (total === 17) return "Rs";
  }
  return cell(HARD, Math.min(17, Math.max(8, total)), col);
}

function resolve(
  code: Code,
  can: AvailableActions,
  rules: Rules,
): PlayerAction {
  switch (code) {
    case "H":
      return "hit";
    case "S":
      return "stand";
    case "D":
      return can.double ? "double" : "hit";
    case "Ds":
      return can.double ? "double" : "stand";
    case "P":
      return "split";
    case "Ph":
      return rules.doubleAfterSplit ? "split" : "hit";
    case "Rh":
      return can.surrender ? "surrender" : "hit";
    case "Rs":
      return can.surrender ? "surrender" : "stand";
    case "Rp":
      return can.surrender ? "surrender" : "split";
  }
}

/** Basic strategy for one decision, respecting what is allowed right now. */
export function basicStrategy(
  cards: readonly CardCode[],
  upcard: CardCode,
  can: AvailableActions,
  rules: Rules,
): PlayerAction {
  if (can.split)
    return resolve(chartCode(cards, upcard, rules, true), can, rules);
  return resolve(chartCode(cards, upcard, rules, false), can, rules);
}

/** One index play. `atOrAbove`: take `action` when TC >= index;
 * `below`: take `action` when TC < index. */
export interface Deviation {
  id: string;
  label: string;
  index: number;
  when: "atOrAbove" | "below";
  action: PlayerAction;
}

interface DeviationRule extends Deviation {
  /** Only overrides these basic plays (e.g. a stand index applies only when
   * surrender is not available and basic says hit). Absent = any. */
  replaces?: readonly PlayerAction[];
  matches(
    total: number,
    soft: boolean,
    pairOf: number | undefined,
    up: number,
  ): boolean;
}

const DEVIATIONS: readonly DeviationRule[] = [
  {
    id: "16v10",
    label: "16 vs 10: stand at 0+",
    index: 0,
    when: "atOrAbove",
    action: "stand",
    replaces: ["hit"],
    matches: (t, s, p, u) => !s && t === 16 && u === 10 && p !== 8,
  },
  {
    id: "15v10",
    label: "15 vs 10: stand at +4",
    index: 4,
    when: "atOrAbove",
    action: "stand",
    replaces: ["hit"],
    matches: (t, s, _p, u) => !s && t === 15 && u === 10,
  },
  {
    id: "TTv5",
    label: "10,10 vs 5: split at +5",
    index: 5,
    when: "atOrAbove",
    action: "split",
    matches: (_t, _s, p, u) => p === 10 && u === 5,
  },
  {
    id: "TTv6",
    label: "10,10 vs 6: split at +4",
    index: 4,
    when: "atOrAbove",
    action: "split",
    matches: (_t, _s, p, u) => p === 10 && u === 6,
  },
  {
    id: "10v10",
    label: "10 vs 10: double at +4",
    index: 4,
    when: "atOrAbove",
    action: "double",
    matches: (t, s, p, u) => !s && t === 10 && u === 10 && p !== 5,
  },
  {
    id: "12v3",
    label: "12 vs 3: stand at +2",
    index: 2,
    when: "atOrAbove",
    action: "stand",
    matches: (t, s, p, u) => !s && t === 12 && u === 3 && p === undefined,
  },
  {
    id: "12v2",
    label: "12 vs 2: stand at +3",
    index: 3,
    when: "atOrAbove",
    action: "stand",
    matches: (t, s, p, u) => !s && t === 12 && u === 2 && p === undefined,
  },
  {
    id: "11vA",
    label: "11 vs ace: double at +1",
    index: 1,
    when: "atOrAbove",
    action: "double",
    matches: (t, s, _p, u) => !s && t === 11 && u === 1,
  },
  {
    id: "9v2",
    label: "9 vs 2: double at +1",
    index: 1,
    when: "atOrAbove",
    action: "double",
    matches: (t, s, _p, u) => !s && t === 9 && u === 2,
  },
  {
    id: "10vA",
    label: "10 vs ace: double at +4",
    index: 4,
    when: "atOrAbove",
    action: "double",
    matches: (t, s, p, u) => !s && t === 10 && u === 1 && p !== 5,
  },
  {
    id: "9v7",
    label: "9 vs 7: double at +3",
    index: 3,
    when: "atOrAbove",
    action: "double",
    matches: (t, s, _p, u) => !s && t === 9 && u === 7,
  },
  {
    id: "16v9",
    label: "16 vs 9: stand at +5",
    index: 5,
    when: "atOrAbove",
    action: "stand",
    replaces: ["hit"],
    matches: (t, s, p, u) => !s && t === 16 && u === 9 && p !== 8,
  },
  {
    id: "13v2",
    label: "13 vs 2: hit below −1",
    index: -1,
    when: "below",
    action: "hit",
    matches: (t, s, _p, u) => !s && t === 13 && u === 2,
  },
  {
    id: "12v4",
    label: "12 vs 4: hit below 0",
    index: 0,
    when: "below",
    action: "hit",
    matches: (t, s, p, u) => !s && t === 12 && u === 4 && p === undefined,
  },
  {
    id: "12v5",
    label: "12 vs 5: hit below −2",
    index: -2,
    when: "below",
    action: "hit",
    matches: (t, s, p, u) => !s && t === 12 && u === 5 && p === undefined,
  },
  {
    id: "12v6",
    label: "12 vs 6: hit below −1",
    index: -1,
    when: "below",
    action: "hit",
    matches: (t, s, p, u) => !s && t === 12 && u === 6 && p === undefined,
  },
  {
    id: "13v3",
    label: "13 vs 3: hit below −2",
    index: -2,
    when: "below",
    action: "hit",
    matches: (t, s, _p, u) => !s && t === 13 && u === 3,
  },
  // Fab 4 surrenders.
  {
    id: "14v10R",
    label: "14 vs 10: surrender at +3",
    index: 3,
    when: "atOrAbove",
    action: "surrender",
    matches: (t, s, p, u) => !s && t === 14 && u === 10 && p !== 7,
  },
  {
    id: "15v10R",
    label: "15 vs 10: hit, don't surrender, below 0",
    index: 0,
    when: "below",
    action: "hit",
    replaces: ["surrender"],
    matches: (t, s, _p, u) => !s && t === 15 && u === 10,
  },
  {
    id: "15v9R",
    label: "15 vs 9: surrender at +2",
    index: 2,
    when: "atOrAbove",
    action: "surrender",
    matches: (t, s, _p, u) => !s && t === 15 && u === 9,
  },
  {
    id: "15vAR",
    label: "15 vs ace: surrender at +1",
    index: 1,
    when: "atOrAbove",
    action: "surrender",
    matches: (t, s, _p, u) => !s && t === 15 && u === 1,
  },
];

/** The index plays in use, as short labels ("16 vs 10: stand at 0+"). */
export const DEVIATION_LABELS: readonly string[] = DEVIATIONS.map(
  (d) => d.label,
);

/** True count as index plays read it: truncated toward zero. */
export function indexCount(trueCount: number): number {
  return Math.trunc(trueCount);
}

export interface Recommendation {
  /** The play to make with deviations applied (when `useDeviations`). */
  action: PlayerAction;
  /** The count-neutral basic-strategy play. */
  basic: PlayerAction;
  /** The index play that changed the decision, if one did. */
  deviation?: Deviation;
  /** Short reason for the coach: "Hard 16 vs 10". */
  situation: string;
}

function situationLabel(cards: readonly CardCode[], upcard: CardCode): string {
  const up = rankOf(upcard);
  const upName = up === "A" ? "ace" : String(cardValue(upcard));
  const [first] = cards;
  if (first && isPair(cards)) {
    const v = cardValue(first);
    const pairName = v === 1 ? "A,A" : v === 10 ? "10,10" : `${v},${v}`;
    return `${pairName} vs ${upName}`;
  }
  const { total, soft } = handValue(cards);
  return `${soft ? "Soft" : "Hard"} ${total} vs ${upName}`;
}

export function recommend(
  cards: readonly CardCode[],
  upcard: CardCode,
  can: AvailableActions,
  rules: Rules,
  trueCount: number,
  useDeviations: boolean,
): Recommendation {
  const basic = basicStrategy(cards, upcard, can, rules);
  const situation = situationLabel(cards, upcard);
  if (!useDeviations) return { action: basic, basic, situation };
  const tc = indexCount(trueCount);
  const { total, soft } = handValue(cards);
  const [first] = cards;
  const pairOf = first && isPair(cards) ? cardValue(first) : undefined;
  const up = cardValue(upcard);
  for (const rule of DEVIATIONS) {
    if (!rule.matches(total, soft, pairOf, up)) continue;
    const triggered =
      rule.when === "atOrAbove" ? tc >= rule.index : tc < rule.index;
    if (!triggered || !can[rule.action] || rule.action === basic) continue;
    if (rule.replaces && !rule.replaces.includes(basic)) continue;
    const { matches: _m, replaces: _r, ...deviation } = rule;
    return { action: rule.action, basic, deviation, situation };
  }
  return { action: basic, basic, situation };
}

/** Insurance is a bet on the hole card; take it at TC +3 or more. */
export const INSURANCE_INDEX = 3;
export function shouldInsure(trueCount: number): boolean {
  return indexCount(trueCount) >= INSURANCE_INDEX;
}

/**
 * A simple 1–8 bet ramp: units = true count − 1 (truncated), at least one
 * unit (the table minimum) and at most eight. The amount is capped by the
 * table maximum and the bankroll and rounded down to the bet unit; it is 0
 * when the bankroll cannot cover the minimum.
 */
export function betUnitsFor(trueCount: number): number {
  return Math.min(8, Math.max(1, indexCount(trueCount) - 1));
}

/** A bet in units of the table minimum, and in chips. */
export interface SuggestedBet {
  units: number;
  amount: number;
}

export function suggestedBet(
  trueCount: number,
  rules: Rules,
  bankroll: number,
): SuggestedBet {
  const units = betUnitsFor(trueCount);
  const raw = Math.min(units * rules.minBet, rules.maxBet, bankroll);
  const floored = Math.floor(raw / rules.betUnit) * rules.betUnit;
  return { units, amount: floored >= rules.minBet ? floored : 0 };
}
