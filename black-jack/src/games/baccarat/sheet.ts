// The house rules of this baccarat table, printed for the model from the
// rules in play and from the engine's own drawing functions. It is always in
// the model's context while the player sits here, so it answers from this
// table's rules, never from what it remembers about baccarat elsewhere.

import { bankerDraws, playerDraws } from "./engine/coup.ts";
import type { BaccaratRules } from "./engine/rules.ts";

function ratio(commission: number): string {
  if (commission === 0) return "1 to 1 (no commission)";
  return `${(1 - commission).toFixed(2)} to 1 (a ${Math.round(commission * 100)}% commission on Banker wins)`;
}

/** "draws on 0–5", built from the engine's function. */
function range(totals: number[]): string {
  if (totals.length === 0) return "never";
  const first = totals[0];
  const last = totals[totals.length - 1];
  return first === last ? `${first}` : `${first}–${last}`;
}

/** The Banker's tableau row for each total, read from the engine. */
function tableauRows(): string[] {
  const rows: string[] = [];
  for (let banker = 0; banker <= 7; banker++) {
    const draws: number[] = [];
    for (let third = 0; third <= 9; third++)
      if (bankerDraws(banker, third)) draws.push(third);
    const text =
      draws.length === 10
        ? "always draws"
        : draws.length === 0
          ? "always stands"
          : `draws when the Player's third card is ${draws.join(", ")}`;
    rows.push(`  - Banker ${banker}: ${text}`);
  }
  return rows;
}

export function baccaratSheet(rules: BaccaratRules): string {
  const playerDrawTotals = [0, 1, 2, 3, 4, 5, 6, 7].filter(playerDraws);
  const bankerAloneTotals = [0, 1, 2, 3, 4, 5, 6, 7].filter((t) =>
    bankerDraws(t, undefined),
  );
  return [
    "Game: Punto Banco baccarat. The player bets; nobody makes a choice after the bet. The engine deals and settles every coup.",
    `Shoe: ${rules.decks} decks. After a shuffle the first card is turned up and that many cards are burned (tens and pictures burn 10). The cut card is ${rules.cutCardFromEnd} cards from the end; the shoe is reshuffled before the coup after it comes out.`,
    "Card values: aces 1, two to nine at face value, tens and pictures 0. A hand's total is the last digit of the sum (7 + 8 = 15 counts 5).",
    "Deal: Player, Banker, Player, Banker. A natural (8 or 9 on two cards) on either side: both stand.",
    `Player hand: draws on ${range(playerDrawTotals)}, stands on 6–7.`,
    `Banker hand when the Player stood: draws on ${range(bankerAloneTotals)}, stands on 6–7.`,
    "Banker hand when the Player drew a third card:",
    ...tableauRows(),
    "Higher total wins; equal totals are a tie.",
    `Pays: Player 1 to 1. Banker ${ratio(rules.bankerCommission)}. Tie ${rules.tiePays} to 1, and Player and Banker bets push on a tie. Player Pair and Banker Pair (first two cards of that hand the same rank) ${rules.pairPays} to 1.`,
    `Bets: Player, Banker and Tie ${rules.minBet} to ${rules.maxBet}; pairs ${rules.betUnit} to ${rules.maxBet}; in steps of ${rules.betUnit}. Starting chips ${rules.startingBankroll}, play money. Below ${rules.minBet} chips the game is over.`,
    `House edge on these rules: Banker about ${rules.bankerCommission === 0.05 ? "1.06%" : "varies"}, Player about 1.24%, Tie about ${rules.tiePays === 8 ? "14.4%" : "4.8%"}.`,
  ].join("\n");
}
