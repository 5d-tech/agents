// Pots at the end of a hand. Every chip a player put in this hand is in a
// pot. Each all-in level starts a side pot: a player can win from each other
// player at most what they put in themselves. A pot goes to the best hand
// among the players still in it; a tie splits it, and an odd chip goes to
// the first winner left of the button.

export interface Pot {
  amount: number;
  /** Seats still in the hand who can win this pot. */
  eligible: number[];
}

/** The pots from each seat's total contribution this hand. */
export function buildPots(
  contributed: readonly number[],
  folded: readonly boolean[],
): Pot[] {
  const live = contributed
    .map((c, seat) => ({ c, seat }))
    .filter(({ c, seat }) => c > 0 && !folded[seat]);
  const levels = [...new Set(live.map(({ c }) => c))].sort((a, b) => a - b);
  const pots: Pot[] = [];
  let previous = 0;
  for (const level of levels) {
    let amount = 0;
    for (const c of contributed)
      amount += Math.min(c, level) - Math.min(c, previous);
    const eligible = live.filter(({ c }) => c >= level).map(({ seat }) => seat);
    const last = pots[pots.length - 1];
    if (last && last.eligible.join() === eligible.join()) last.amount += amount;
    else pots.push({ amount, eligible });
    previous = level;
  }
  // Chips a folded player put in above every live player's total.
  const counted = pots.reduce((sum, p) => sum + p.amount, 0);
  const total = contributed.reduce((sum, c) => sum + c, 0);
  const last = pots[pots.length - 1];
  if (last && total > counted) last.amount += total - counted;
  return pots;
}

export interface Award {
  seat: number;
  amount: number;
  /** Which pot (0 = main) this came from. */
  pot: number;
}

/**
 * Who wins each pot. `scores[seat]` is the seat's hand score (higher
 * wins), or undefined for a seat with no hand to show (folded). Seats are
 * numbered clockwise; `button` decides who gets an odd chip.
 */
export function awardPots(
  pots: readonly Pot[],
  scores: readonly (number | undefined)[],
  button: number,
): Award[] {
  const seats = scores.length;
  const awards: Award[] = [];
  pots.forEach((pot, index) => {
    const contenders = pot.eligible.filter((s) => scores[s] !== undefined);
    if (contenders.length === 0) return;
    const best = Math.max(...contenders.map((s) => scores[s] ?? -1));
    // Winners in order from the first seat left of the button.
    const winners = contenders
      .filter((s) => scores[s] === best)
      .sort(
        (a, b) =>
          ((a - button - 1 + seats * 2) % seats) -
          ((b - button - 1 + seats * 2) % seats),
      );
    const share = Math.floor(pot.amount / winners.length);
    let odd = pot.amount - share * winners.length;
    for (const seat of winners) {
      const extra = odd > 0 ? 1 : 0;
      odd -= extra;
      awards.push({ seat, amount: share + extra, pot: index });
    }
  });
  return awards;
}
