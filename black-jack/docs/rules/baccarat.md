# Baccarat house rules (Punto Banco)

All of these are computed by the engine (`src/games/baccarat/engine`), never
by the model. Defaults are in `src/games/baccarat/engine/rules.ts`
(`DEFAULT_RULES`); `bc.newGame` can override some (`resolveRules` clamps
every value). The model reads these rules as a sheet printed from the
engine (`src/games/baccarat/sheet.ts`), so the words and the play agree.

| Rule | Default | Notes |
|---|---|---|
| Decks | 8 | 1–8 |
| Burn | After each shuffle | The first card is turned up; that many cards are burned (tens and pictures burn 10). |
| Cut card | 16 cards from the end | The coup finishes; the shoe is reshuffled before the next one. |
| Card values | A = 1, 2–9 face, T J Q K = 0 | A hand's total is the last digit of the sum. |
| Natural | 8 or 9 on two cards, either side | Both sides stand. |
| Player hand | Draws on 0–5, stands on 6–7 | |
| Banker hand | Draws on 0–5 when the Player stood; otherwise the tableau | Banker 3 draws unless the Player's third card is 8; 4 on 2–7; 5 on 4–7; 6 on 6–7; 7 stands; 0–2 always draw. |
| Player bet | 1 to 1 | Pushes on a tie. |
| Banker bet | 0.95 to 1 (5% commission) | Pushes on a tie. |
| Tie | 8 to 1 | |
| Player Pair, Banker Pair | 11 to 1 | First two cards of that hand the same rank. |
| Bets | Player, Banker, Tie 10–1,000; pairs 5–1,000; steps of 5 | Starting chips 1,000. Below 10, the game is over. |

The tableau test (`tests/baccarat/engine.test.ts`) checks every coup of 40
shoes against the printed tableau, typed in by hand.
