// The words of blackjack and counting, defined once, plainly. Used by:
//   - the teacher's core sheet (src/games/blackjack/teacher/sheet.ts): she introduces a term
//     with this definition, so it's the same every time
//   - the scene (app/src/games/blackjack/Terms.tsx): the term is highlighted wherever
//     it appears in her words or the lesson, and tapping it shows this
//
// Definitions are for someone who has never counted cards. Keep them to one
// or two short sentences, and make sure they match the engine's rules.

export interface Term {
  term: string;
  /** Other spellings that mean the same thing (matched case-insensitively). */
  aliases?: string[];
  /** When set, ONLY these phrases are highlighted on screen (for words that
   * also mean ordinary things, like "hard" or "push"). */
  match?: string[];
  definition: string;
}

export const GLOSSARY: readonly Term[] = [
  {
    term: "Hi-Lo",
    aliases: ["Hi-Lo count", "Hi Lo", "High-Low"],
    definition:
      "The most common card-counting system. Every card gets a small value (its tag): low cards +1, middle cards 0, high cards −1. Adding up the tags tells you whether the cards still to come are richer in high cards or low ones.",
  },
  {
    term: "tag",
    aliases: ["tags", "Hi-Lo tag"],
    definition:
      "The value a card adds to the count: 2–6 are +1, 7–9 are 0, and tens, faces and aces are −1.",
  },
  {
    term: "running count",
    definition:
      "Your total of the tags of every card you've seen since the shuffle, kept in your head across every hand. It starts at 0 with each new shoe.",
  },
  {
    term: "true count",
    definition:
      "The running count divided by the number of decks still left to deal. It tells you how strong the count really is, since +6 means more with 1 deck left than with 6.",
  },
  {
    term: "round count",
    aliases: ["round's count", "round net", "net of the round"],
    definition:
      "The total of the tags of just this round's cards: yours and the dealer's.",
  },
  {
    term: "shoe",
    definition:
      "The box the dealer deals from, holding several decks shuffled together.",
  },
  {
    term: "decks left",
    aliases: ["decks remaining"],
    definition:
      "How many decks are still in the shoe, estimated from how tall the discard tray is, to the nearest half deck.",
  },
  {
    term: "discard tray",
    definition:
      "Where used cards go after each round. Its height shows how much of the shoe has been dealt.",
  },
  {
    term: "basic strategy",
    definition:
      "The mathematically best way to play each hand (hit, stand, double, split or surrender), based only on your cards and the dealer's up card.",
  },
  {
    term: "index play",
    aliases: ["index plays", "deviation", "deviations"],
    definition:
      "A change to basic strategy that's right only when the true count is high or low enough.",
  },
  {
    term: "soft hand",
    match: ["soft hand", "soft hands", "soft total", "soft 17"],
    definition:
      "A hand with an ace counted as 11, like A + 6 (soft 17). It can't bust on the next card, because the ace can drop to 1.",
  },
  {
    term: "hard hand",
    match: ["hard hand", "hard hands", "hard total"],
    definition: "A hand with no ace, or with an ace that has to count as 1.",
  },
  {
    term: "bust",
    match: ["bust", "busts", "busted"],
    definition: "Going over 21. You lose the hand straight away.",
  },
  {
    term: "push",
    match: ["a push", "it's a push", "pushes"],
    definition: "A tie with the dealer. Your bet comes back.",
  },
  {
    term: "blackjack",
    match: ["a blackjack", "natural"],
    definition:
      "An ace and a ten-value card as your first two cards: an automatic 21, paid at a better rate than a normal win.",
  },
  {
    term: "double down",
    match: ["double down", "doubling down", "doubled down"],
    definition: "Double your bet and take exactly one more card.",
  },
  {
    term: "split",
    match: ["split", "splitting"],
    definition:
      "Turn two cards of the same value into two separate hands, each with its own bet.",
  },
  {
    term: "surrender",
    definition:
      "Give up your hand on your first two cards and get half your bet back.",
  },
  {
    term: "insurance",
    definition:
      "A side bet offered when the dealer shows an ace: it pays 2:1 if the dealer has blackjack.",
  },
  {
    term: "up card",
    aliases: ["upcard"],
    definition:
      "The dealer's face-up card. The other one (the hole card) stays face down until the dealer plays.",
  },
  {
    term: "hole card",
    definition:
      "The dealer's face-down card. Count it only once it's turned over.",
  },
  {
    term: "burn card",
    aliases: ["burned card"],
    definition:
      "A card taken off the top after a shuffle and never shown, so it never counts.",
  },
  {
    term: "betting unit",
    match: ["betting unit", "betting units", "units"],
    definition:
      "The basic size of a bet (here, the table minimum). Counters bet more units when the true count is high.",
  },
];

/** The phrases to highlight for each term. */
export function phrasesFor(t: Term): string[] {
  return t.match ?? [t.term, ...(t.aliases ?? [])];
}
