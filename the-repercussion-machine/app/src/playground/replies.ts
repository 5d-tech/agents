import type { ScholarExpression } from "../components/scholar_avatar";

/**
 * Canned replies for the mockup. There is no agent behind the playground;
 * these only exist to show how he talks, in the voice of SOUL.md.
 */
export interface Reply {
  expression: ScholarExpression;
  text: string;
}

export const GREETING: Reply = {
  expression: "neutral",
  text: "State the addition. I will tell you what the world must pay for it.",
};

const KEYED: [RegExp, Reply][] = [
  [
    /iron|mine|metal|ore|steel/i,
    {
      expression: "stern",
      text: "If one faction holds the only iron in the north, every army south of the river becomes its customer. That is not a footnote. It is the political structure.\n\nTwo obligations follow. The mine must be defensible, or someone has already taken it. And the smiths who work it hold leverage the League cannot ignore.",
    },
  ],
  [
    /magic|spell|mana|arcane/i,
    {
      expression: "skeptical",
      text: "Magic that costs nothing removes every reason to build a bridge, dig a well or train a physician. The canon has all three.\n\nGive it a price — fatigue, scarcity, a debt that comes due — and the existing institutions survive. Without one, they do not.",
    },
  ],
  [
    /king|queen|throne|empire|crown|ruler/i,
    {
      expression: "grave",
      text: "A new ruler is coherent. A ruler without enemies is not.\n\nThe houses that lost the succession still own land and soldiers. Name what keeps them kneeling, or the world will name it for you, and it will be war.",
    },
  ],
  [
    /river|sea|water|lake|flood/i,
    {
      expression: "surprised",
      text: "You have given the river a second source. Only one of them is in the canon.\n\nThe smallest repair is to make the second a tributary that joins below the falls. The trade towns keep their history and the map gains a valley.",
    },
  ],
  [
    /dragon|beast|monster/i,
    {
      expression: "concerned",
      text: "A creature that size eats. The canon does not yet say what.\n\nIf it is cattle, the herding provinces either pay tribute or hunt it. Either choice leaves marks on their laws, their songs and their borders.",
    },
  ],
  [
    /god|faith|church|temple|relig/i,
    {
      expression: "serene",
      text: "There is no contradiction if these accounts occupy different scopes. A priesthood may teach one creation while the scholars of the coast record another.\n\nThe tension is useful. Keep both.",
    },
  ],
];

const FALLBACK: Reply[] = [
  {
    expression: "neutral",
    text: "The proposal is coherent. The timeline is not.\n\nIf this happened in the second age, the treaty you described in the third could not have been signed. Move one of them, and tell me which.",
  },
  {
    expression: "smile",
    text: "This holds, but it creates two obligations. I will name them once you tell me who benefits first.",
  },
  {
    expression: "skeptical",
    text: "That conclusion is possible, not required. What else must be true for it to follow?",
  },
  {
    expression: "grave",
    text: "The world can absorb this change. It cannot ignore it.",
  },
];

let turn = 0;

export function replyTo(question: string): Reply {
  for (const [pattern, reply] of KEYED)
    if (pattern.test(question)) return reply;
  return FALLBACK[turn++ % FALLBACK.length];
}

/** Suggestions for the empty composer. */
export const PROMPTS = [
  "What if the Ashen League controls the only iron mine in the north?",
  "Magic in my world has no cost. Is that a problem?",
  "A new queen takes the throne after the war.",
];
