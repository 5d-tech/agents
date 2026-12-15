// The core sheet: the facts of THIS table, always in the teacher's prompt.
// It is generated from the engine, so it can't drift from what the game and
// the grading actually do. When the model's memory of blackjack disagrees
// with this sheet, the sheet wins.

import { GLOSSARY } from "../contract/glossary.ts";
import { hiLoTag, RANKS } from "../engine/cards.ts";
import { type Rules, rulesSummary } from "../engine/rules.ts";
import {
  betUnitsFor,
  DEVIATION_LABELS,
  INSURANCE_INDEX,
} from "../engine/strategy.ts";

function rankName(rank: string): string {
  return rank === "T" ? "10" : rank;
}

export function coreSheet(rules: Rules): string {
  const tagRows = (["+1", "0", "−1"] as const).map((label) => {
    const value = label === "+1" ? 1 : label === "0" ? 0 : -1;
    const ranks = RANKS.filter((r) => hiLoTag(`${r}S`) === value)
      .map(rankName)
      .sort((a, b) => (a === "A" ? 1 : 0) - (b === "A" ? 1 : 0));
    return `- ${ranks.join(", ")}: ${label}`;
  });
  const ramp = [1, 2, 3, 4, 5, 6]
    .map(
      (tc) =>
        `true +${tc} → ${betUnitsFor(tc)} unit${betUnitsFor(tc) === 1 ? "" : "s"}`,
    )
    .join(", ");
  return `# This table's facts (generated from the game engine)

## House rules
${rulesSummary(rules)}. ${rules.decks} decks, reshuffled at the cut card (${Math.round(rules.penetration * 100)}% dealt). ${rules.burnCards} card burned after each shuffle, never shown, never counted. Bets ${rules.minBet} to ${rules.maxBet}. Dealer ${rules.dealerHitsSoft17 ? "hits" : "stands on"} soft 17. Blackjack pays ${rules.blackjackPays === 1.5 ? "3:2" : rules.blackjackPays === 1.2 ? "6:5" : "2:1"}. Insurance costs half the bet and pays 2:1.${rules.lateSurrender ? " Late surrender: give up half the bet on the first two cards." : ""}

## Hand values
Number cards are worth their number, 10/J/Q/K are worth 10, an ace is 1 or 11. A hand with an ace counted as 11 is "soft". Over 21 is a bust.

## Hi-Lo card counting, exactly as this table grades it
Tags:
${tagRows.join("\n")}
A full deck adds up to 0.
- Running count: the sum of the tags of every card seen since the shuffle. The dealer's hole card counts only once it is turned over. Burned cards never count. It resets to 0 at each new shoe.
- Decks left: undealt cards ÷ 52, estimated to the nearest half deck.
- True count: running count ÷ decks left, rounded toward zero (+2.8 → +2, −1.6 → −1).
- Bet sizing: units = true count − 1, at least 1 and at most 8 units of the minimum bet (${ramp}).
- Insurance is worth taking only at true count +${INSURANCE_INDEX} or more.
- Index plays used at this table (true count rounded toward zero): ${DEVIATION_LABELS.join("; ")}.

Basic strategy for any hand comes from the engine: call \`table_state\`, which includes the book play when it's the learner's turn. Don't recite strategy from memory.

## Glossary (introduce each term with this meaning; the learner can tap these words on screen to see the same definition)
${GLOSSARY.map((t) => `- **${t.term}**: ${t.definition}`).join("\n")}
`;
}
