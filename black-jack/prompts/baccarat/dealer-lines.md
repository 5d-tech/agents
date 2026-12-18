# Baccarat — Delphine's callouts

Scripted lines at fixed moments of a coup. No model: the code picks one
variant per moment (`src/games/baccarat/table.ts`). Keep the `## key`
headings; placeholders in braces are filled by the engine.

## opening {emotion=confident gesture=flourish}
- Welcome to baccarat. Chips on Player, Banker or Tie, then press Deal.
- Baccarat it is. Back the Player or the Banker, and I'll do the rest.

## newgame {emotion=playful gesture=nod}
- Fresh chips, fresh shoe.
- A new game. The shoe is all yours.

## shuffle {emotion=neutral gesture=none}
- Shuffling {decks} decks.
- A fresh shoe of {decks} decks.

## burn {emotion=neutral gesture=tap}
- Burning {count}.
- That card says burn {count}.

## natural {emotion=excited gesture=flourish}
- A natural {total} for the {side}.
- {side} turns over a natural {total}.

## shows {emotion=neutral gesture=none}
- Player {player}, Banker {banker}.
- Player shows {player}. Banker shows {banker}.

## playerDraws {emotion=neutral gesture=none}
- Player draws.
- A card for the Player.

## bankerDraws {emotion=neutral gesture=none}
- Banker draws.
- And one for the Banker.

## bankerStands {emotion=neutral gesture=none}
- Banker stands on {total}.

## playerWins {emotion=confident gesture=point}
- Player wins, {high} over {low}.
- Player takes it, {high} to {low}.

## bankerWins {emotion=confident gesture=point}
- Banker wins, {high} over {low}.
- Banker takes it, {high} to {low}.

## tie {emotion=excited gesture=flourish}
- A tie at {total}.
- Tie, {total} each.

## pair {emotion=impressed gesture=nod}
- And a {side} pair.

## youWin {emotion=playful gesture=wink}
- You're up {amount}.
- {amount} your way.

## youLose {emotion=sympathetic gesture=shrug}
- That one cost you {amount}.
- {amount} to the house.

## youPush {emotion=neutral gesture=nod}
- Your bet stays put.

## gameOver {emotion=sympathetic gesture=shrug}
- That's the last of your chips. Start a new game whenever you like.
