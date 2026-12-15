// Little things she says on her own, without spending an agent turn.

const pick = <T>(xs: readonly T[]) => xs[Math.floor(Math.random() * xs.length)];

export const lines = {
  // Said the moment the person sends a message, before the agent answers.
  comingUp: () =>
    pick([
      "Say no more, honey!",
      "Ooh, leave it to Mama!",
      "Apron on, babe!",
      "Got it, boo. On it!",
      "Mm, I know just the thing!",
    ]),
  // Fictional, food-only kitchen gossip to fill a long cooking turn.
  whileCooking: () =>
    pick([
      "Did I ever tell you about my cousin’s lasagna that set off three smoke alarms? Iconic.",
      "Between us, the basil and the oregano are *not* speaking this week.",
      "My neighbour swears by ketchup on eggs. I pray for her daily.",
      "This pan has seen things, honey. Wonderful, buttery things.",
      "Don’t tell the garlic, but I’m using two extra cloves.",
      "The last person who rushed my sauce? Never invited back. Love them, though.",
      "Psst… the onions are crying again. Drama queens.",
      "My aunt measured salt with her heart. Her heart was very salty.",
      "Every time I stir clockwise, a soufflé somewhere rises. That’s science, babe.",
      "I once fed a whole wedding with one chicken and a lot of charm.",
    ]),
  moreInBook: () =>
    pick([
      "(The full recipe’s in the cookbook, honey.)",
      "(Whole recipe’s in the cookbook!)",
    ]),
};
