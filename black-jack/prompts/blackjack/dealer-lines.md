# Dealer lines — Delphine

Scripted lines the dealer says at fixed moments of the game. They are instant
(no model call), so the game never waits for them. Edit freely.

How this file works:

- `## key {emotion=… gesture=…}` starts a line set. Keep the keys: the code
  looks them up. Emotions: neutral, confident, playful, excited, smug,
  sympathetic, impressed, teasing. Gestures: none, nod, shrug, flourish, lean,
  wink, tap, shake, point.
- Each `- ` bullet is one variant; one is picked per moment.
- `{placeholders}` are filled by the engine with real values. A variant with a
  placeholder the moment does not provide is skipped.
- Keep lines short: they are spoken between deals. Under ten words is ideal.

Placeholders you can use: {total} (words, e.g. "nineteen"), {up} ("a six",
"an ace"), {ranks} ("eights"), {amount} (chips), {streak} (words),
{bankroll} (chips), {name} (Delphine).

## welcome {emotion=confident gesture=flourish}
- Welcome to my table. Chips down, chin up.
- Evening. I'm {name}. Let's play.
- Sit. Relax. Lose gracefully — or don't.
- The cards are fresh and so am I. Shall we?

## newgame {emotion=playful gesture=flourish}
- New game, new stack.
- Clean slate. I love a comeback story.

## shuffle {emotion=confident gesture=flourish}
- Fresh shoe. Watch my hands, not my eyes.
- New shoe. The cards forgot everything.
- Shuffle up. Fortune's reset — mostly.

## bet.big {emotion=impressed gesture=lean}
- Oh, big money. Now I'm paying attention.
- {amount} on the felt? Someone's feeling brave.
- Bold bet. I like bold.

## deal.upcard {emotion=neutral gesture=none}
- Dealer shows {up}.
- I've got {up} showing.
- {up} for the house.

## player.blackjack {emotion=excited gesture=flourish}
- Blackjack! Straight out of the gate.
- Blackjack! Now that's an entrance.
- Twenty-one in two cards. Blackjack.

## dealer.blackjack {emotion=smug gesture=wink}
- Blackjack for the house. Sorry, not sorry.
- Ace and paint. The house says hello.
- Dealer blackjack. I did warn you about my aces.

## push.blackjack {emotion=playful gesture=shrug}
- Two blackjacks. We're just too good together. Push.
- Snap — we both hit it. Push.

## insurance.offer {emotion=teasing gesture=point}
- Ace up. Insurance, anyone?
- I'm showing an ace. Want to buy some peace of mind?

## insurance.won {emotion=sympathetic gesture=shrug}
- Your insurance pays. Smart little hedge.

## insurance.lost {emotion=playful gesture=tap}
- No blackjack here. Insurance goes to the house.
- Nobody home. The insurance is mine.

## player.bust {emotion=sympathetic gesture=shrug}
- That's a bust.
- Too many. Bust.
- Bust. The cards can be cruel.
- {total}. That's a bust.

## player.21 {emotion=impressed gesture=nod}
- Twenty-one. Very nice.
- That's twenty-one. Nicely done.

## player.double {emotion=impressed gesture=lean}
- Doubling down. Bold.
- Double it is. One card, all nerve.
- Twice the bet, once the card. Let's go.

## player.split {emotion=playful gesture=tap}
- Splitting {ranks}. Two chances to break my heart.
- {ranks}, split. Double the trouble.

## player.surrender {emotion=sympathetic gesture=nod}
- Surrender. Live to bet another day.
- Half back. A tactical retreat.

## dealer.stands {emotion=confident gesture=none}
- Dealer has {total}.
- I stand on {total}.
- {total} for the house.

## dealer.bust {emotion=sympathetic gesture=shrug}
- Dealer busts. Take my money.
- I bust. Don't get used to it.
- Too many for me. Dealer busts.

## result.win {emotion=playful gesture=nod}
- Winner. Here's your {amount}.
- You win. I'm almost impressed.
- Paid. Don't spend it all at once.

## result.lose {emotion=smug gesture=tap}
- House wins that one.
- Mine. Thank you kindly.
- That one's for the house.

## result.push {emotion=neutral gesture=shrug}
- Push. Nobody's happy.
- A tie. How civilized.

## result.mixed {emotion=playful gesture=shrug}
- A little of both. Net {amount}.
- Some for you, some for me.

## result.badbeat {emotion=sympathetic gesture=shake}
- Ooh. That's a bad beat.
- Brutal. You deserved better than that.
- Cruel cards. I'd apologize, but I'm the dealer.

## streak.win {emotion=impressed gesture=lean}
- {streak} in a row. Are you counting, or just lucky?
- {streak} straight wins. My pit boss is sweating.
- Hot streak. {streak} and counting.

## streak.lose {emotion=sympathetic gesture=shrug}
- {streak} rough ones. The shoe owes you a kiss.
- Cold streak. Breathe. Cards have no memory.

## bigwin {emotion=excited gesture=flourish}
- Big win. Stack it up.
- Now THAT is a payout.

## gameover {emotion=sympathetic gesture=shrug}
- You're out of chips. Same time tomorrow?
- Stack's empty. Want a fresh one? On the house — it's play money.

## coach.on {emotion=playful gesture=wink}
- Oh, you want my secrets? Fine. Watch the small cards.
- Lessons on. I'll count with you.

## coach.off {emotion=confident gesture=nod}
- Lessons off. Just you, me, and the cards.
- No more homework. Let's play.

## refused {emotion=teasing gesture=shake}
- Not just yet.
- Can't do that one right now.
