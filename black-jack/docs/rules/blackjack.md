# House rules

All of these are computed by the engine (`src/engine`), never by the model.
Defaults are in `src/engine/rules.ts` (`DEFAULT_RULES`); `bj.newGame` can
override them (`resolveRules` clamps every value, so bad input can't break a
game). The intro page lets the player pick the number of decks.

| Rule | Default | Notes |
|---|---|---|
| Decks | 6 | 1–8 |
| Penetration (cut card) | 75% | 0.5–0.9. The shoe is reshuffled before the first deal after the cut card comes out. |
| Burn | 1 card after each shuffle | Face down, never counted. |
| Dealer soft 17 | Stands (S17) | `dealerHitsSoft17: true` for H17. |
| Blackjack pays | 3:2 | 6:5 and 2:1 are allowed. A two-card 21 after a split is not a blackjack. |
| Dealer peek | Yes (US hole card) | With a ten or an ace up, the dealer checks for blackjack before the player acts. A dealer blackjack takes only the original bet. |
| Insurance | Offered when the dealer shows an ace | Costs half the bet, pays 2:1. "Even money" on a player blackjack is the same bet. |
| Double | Any two cards | `doubleOn: "9-11"` or `"10-11"` restricts it. |
| Double after split | Yes | |
| Split | Any pair of equal value (two ten-value cards are a pair) | Up to 4 hands. |
| Split aces | One card each, no resplit | `resplitAces`, `hitSplitAces` switch this. |
| Surrender | Late surrender | First two cards only, not after a split. Half the bet back. |
| Bets | 10 to 500, in steps of 5 | Starting bankroll 1,000 play chips. Below the minimum, the game is over and "Rebuy" starts a new game. |

If `dealerPeek` is turned off (no-hole-card style), insurance is not offered
and a dealer blackjack found at the end takes every bet on the table,
doubles and splits included.

## Counting conventions (the coach)

- **Hi-Lo tags:** 2–6 are +1, 7–9 are 0, 10/J/Q/K/A are −1.
- **Running count:** every card the player has seen since the shuffle. The
  hole card counts when it is turned over; every round ends with the hole
  card shown, so every round is fully counted. Burned cards never count.
- **Decks remaining:** undealt cards ÷ 52, what a counter reads off the
  discard tray. The overlay shows it to the nearest half deck.
- **True count:** running count ÷ decks remaining. Index plays use it
  truncated toward zero. Count checks accept truncation, rounding, or flooring,
  computed from the exact or the half-deck estimate, since all are taught.
- **Bet ramp:** units = true count − 1, at least 1 and at most 8 units of the
  table minimum.
- **Basic strategy:** multi-deck charts with this table's rules applied
  (`src/engine/strategy.ts`).
- **Deviations (stage 5):** the Illustrious 18 plays that apply to these
  rules plus the Fab 4 surrenders; insurance at true +3.
