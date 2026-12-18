# Texas Hold'em — Delphine's callouts

Scripted lines at fixed moments of a hand. No model: the code picks one
variant per moment (`src/games/holdem/table.ts`). Keep the `## key`
headings; placeholders in braces are filled by the engine. Opponents'
checks, calls and folds are shown on the table, not spoken, so the table
stays quick.

## opening {emotion=confident gesture=flourish}
- Welcome to Hold'em. Five regulars tonight. Deal when you're ready.
- Pull up a chair. No limit, and the regulars don't bite. Much.

## newgame {emotion=playful gesture=nod}
- Fresh stacks all round.

## newHand {emotion=neutral gesture=none}
- Blinds {small} and {big}.
- Shuffle up. Blinds {small} and {big}.

## rebuy {emotion=playful gesture=nod}
- {player} buys back in.
- {player} reloads.

## raises {emotion=neutral gesture=point}
- {player} raises to {amount}.

## bets {emotion=neutral gesture=point}
- {player} bets {amount}.

## allin {emotion=excited gesture=lean}
- {player} is all in.
- All in from {player}.

## flop {emotion=neutral gesture=none}
- The flop.
- Here's the flop.

## turn {emotion=neutral gesture=none}
- The turn.

## river {emotion=neutral gesture=none}
- The river.

## showdown {emotion=excited gesture=flourish}
- Let's see them.
- Showdown.

## youWinWith {emotion=impressed gesture=wink}
- You win {amount} with {hand}.
- {hand}. That's {amount} for you.

## youWin {emotion=playful gesture=nod}
- They fold. {amount} is yours.
- You take it down. {amount}.

## winsWith {emotion=neutral gesture=point}
- {player} wins {amount} with {hand}.

## wins {emotion=neutral gesture=nod}
- {player} takes it.
- Pot to {player}.

## gameOver {emotion=sympathetic gesture=shrug}
- That's your last chip. A new game resets every stack.
