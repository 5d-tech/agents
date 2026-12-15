# Texas Hold'em house rules

All of these are computed by the engine (`src/games/holdem/engine`), never
by the model. Defaults are in `src/games/holdem/engine/rules.ts`
(`DEFAULT_RULES`); `ph.newGame` can change the blinds (5/10 or 10/20) and
the buy-in. The model reads these rules as a sheet printed from the engine
(`src/games/holdem/sheet.ts`).

| Rule | Default | Notes |
|---|---|---|
| Game | No-limit ring game | Six seats: the player (seat 0, bottom right) and five engine opponents, clockwise. |
| Blinds | 5 and 10 | No antes. The button moves one seat clockwise each hand. |
| Buy-in | 1,000 | Opponents below the big blind top up to the buy-in before the next hand. At 0, the player's game is over; a new game resets every stack. |
| Deal | Two hole cards each, one at a time from the small blind | One card burned before the flop, the turn and the river. |
| Betting order | Preflop: left of the big blind first, the big blind last (with the option to raise). Later streets: first seat in, left of the button | |
| Bet sizes | Minimum bet = big blind; a raise at least the previous bet or raise in that round; up to the whole stack | Steps of 5, except all in. |
| Short all-in | Does not reopen the betting | Players who already acted may call or fold, not raise. |
| Side pots | One per all-in level | A player wins from each other player at most what they put in. |
| Showdown | Every hand still in is shown | If everyone else folds, the last player wins without showing. |
| Ties | Split; the odd chip goes to the first winner left of the button | Suits never break ties. |

## The opponents

Each is a style in `src/games/holdem/engine/bots.ts`: looseness (how many
hands it plays), aggression (betting and raising instead of calling) and
bluff. A decision deals out the unknown cards many times to estimate its
chance to win against the players still in, discounts it for every bet it
faces, and weighs it against the price to call. Every random draw comes
from the game's seed, the hand and the action count, so the log of the
player's actions replays every hand.

Measured over 1,200 hands with the player checking or folding (hands
played / raised before the flop): Marlowe 20% / 5%, Ines 40% / 18%, Gus
57% / 3%, Priya 31% / 11%, Theo 66% / 26%. 41% of hands reach a showdown;
5% have an all-in.
