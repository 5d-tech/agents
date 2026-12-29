// Every word the scene part says, in one place.
// Lines in the chat are messages, and end without a full stop, as people
// text (! ? and ... stay); the ones locked to choreography (the
// arrival, the reel, the finale) ride in the ops that play them, and the
// scene sets them beside the blob.

import type { JsonObject } from "@portal-protocol/core/v1";
import { NAME_LINES } from "../../name.ts";
import { QUICK_RULES } from "../../quick-reply.ts";

/** A line that ends with their name, if they gave one, with no comma before it: "Nice Sam!". */
const named = (line: string, name: string | undefined, end: string) =>
  `${line}${name ? ` ${name}` : ""}${end}`;

/** A question's suggested answers (stage/chat/reply.js), to pick instead of
 * typing. Each has its own reply, said at once, with no model. */
export type Ask = {
  choices: { id: string; label: string; reply: string }[];
};

/** The scene's own chat, carrying on from Agency's (part 1's lines are
 * there already): what it is, and what to call them. */
export const HELLO = [
  "I'm an agent, which is an intelligent form of software",
  "and Agency is where you can find more like me",
  "What can I call you by the way?",
];
export const NAME_ASK: Ask = {
  choices: [
    {
      id: "skip",
      label: "I'd rather not say for now",
      reply: NAME_LINES.unnamed,
    },
  ],
};

/** Boxed in. */
export const boxed = (name?: string) => [
  `${name ? `So ${name}` : "So"}, I wanted to mention...`,
  "Chat bubbles and a box to type in. It works",
  "But honestly, I feel a little boxed in talking to you like this. Don't you think so?",
];
export const BOXED_ASK: Ask = {
  choices: [
    {
      id: "old",
      label: "yes, chat boxes are getting old!",
      reply: "Glad it's not just me",
    },
    {
      id: "fine",
      label: "nah it looks fine",
      reply: "Fair enough! Humor me, though",
    },
  ],
};

/** The model's quick reply to their answer (at most `words`), and the line
 * if it's late or breaks the rules. Then the part goes on. */
export const ROOMY = {
  task: `You just said you feel a little boxed in, talking in plain chat bubbles, and asked if they think so too. This is their reply. Write a quick reply to it: one short sentence, at most 10 words. Then you'll move on, so this is only the reply.

Rules:
${QUICK_RULES}
- Don't suggest doing anything about it: that comes next.`,
  words: 10,
  fallback: "Either way, I'd like a little more room",
};

/** The crack, after the bubbles fall and the glass cracks.
 *
 * `ask`: the lines that ask for the tap, in the scene's chat, each `wait`
 * seconds after the one before. Someone often taps the crack before they're
 * asked: then the rest of the ask is cut short, and the blob replies at once
 * with the `early` of the line it was about to say (or was still typing).
 * Each reply names the crack, so it's clear what the blob means.
 *
 * `cheers`: after each tap on the crack but the last. Never "Harder"
 * (people would hit their mouse harder), never "Whoops" (nothing went
 * wrong). */
const FOUND = "Oh, you found the crack! I'm trying to give us some more room";
const KEEP = "That's it, keep tapping the crack!";
export const CRACK = {
  ask: [
    { say: "Huh...", wait: 0.5, early: FOUND },
    {
      say: "Sorry about that, I'm trying to give us some more room",
      wait: 1,
      early: FOUND,
    },
    { say: "For the crack that just appeared", wait: 0, early: KEEP },
    { say: "Go ahead and tap it", wait: 0, early: KEEP },
  ],
  cheers: ["Again!", "Keep going!", "Almost there!", "One more!"],
};

/** The other side: the blob's first words, each at its moment. */
export const ARRIVAL = {
  there: "There!",
  scene: "Welcome to a scene.",
  // said as it flies its figure of eight
  freely: "In here, agents can express more freely!",
};

/** The flurry's flashes, typed as JSON as they're written. */
const flashes = (...list: JsonObject[]): JsonObject[] => list;

/** The reel: one sentence across six scenes and a flurry. Every line says
 * it's an agent. `text` is every other word the reel shows, scene by scene
 * (its panels, names, notes and type), as plain text. */
export const REEL = {
  lead: "Imagine an agent that…",
  scenes: [
    "plans your trip,",
    "trains with you,",
    "plays with you,",
    "tells you stories,",
    "builds with you,",
    "designs with you,",
  ],
  flurryLead: "or one that…",
  flurry: ["cooks.", "teaches.", "paints.", "composes.", "argues.", "dreams."],
  end: "anything, really.",
  text: {
    // 1 · the coast: the trip's panels, and the map's names (by place)
    coast: {
      flight: "Fri 08:40",
      city: "Lisbon",
      weather: "24°",
      stay: "Alfama · 2 nights",
      places: {
        viana: "Viana do Castelo",
        braga: "Braga",
        aveiro: "Aveiro",
        coimbra: "Coimbra",
        figueira: "Figueira da Foz",
        leiria: "Leiria",
        nazare: "Nazaré",
        peniche: "Peniche",
        santarem: "Santarém",
        sintra: "Sintra",
        cascais: "Cascais",
        almada: "Almada",
        setubal: "Setúbal",
        evora: "Évora",
        porto: "Porto",
        lisbon: "Lisbon",
        ocean: "Atlantic Ocean",
        tagus: "Tagus",
      },
    },
    // 2 · the ring
    ring: { reps: "Squats", heart: "Heart", done: "20 min, done" },
    // 3 · the crossword: its grid ([word, column, row, across]), and the clue
    // the blob solves (an across word of the grid)
    crossword: {
      grid: [
        ["MOON", 0, 0, false],
        ["ORBIT", 0, 1, true],
        ["STAR", 4, 0, false],
        ["RING", 4, 3, true],
      ] satisfies [string, number, number, boolean][],
      clue: "2 across",
      hint: "A path around a planet",
      answer: "Orbit",
    },
    // 4 · the storybook
    story: {
      head: "Chapter Two",
      title: "The River",
      body: [
        "The river knew the way home, even when Mo didn't. So Mo followed it: past the mill, under the old stone bridge, through the reeds where the herons stood like question marks, until the lights of the valley came on, one by one.",
        "“Follow the water,” the miller had said, “and it will bring you down to people.” Mo hadn't believed him. But the river kept its word, bend after bend, and by the time the first stars were out, there was woodsmoke on the wind, and a window lit on the hill.",
      ],
      folios: ["27", "28"],
      note: "Chapter 2 · The river",
    },
    // 5 · the house: the plan's rooms and measures, and the panels
    house: {
      rooms: ["Living", "Kitchen", "Bed 1", "Bed 2", "Bed 3", "Bath"],
      width: "12.40 m",
      depth: "9.00 m",
      scale: "Ground floor · 1:100",
      size: "3 bed · 112 m²",
      light: "South light",
    },
    // 6 · the poster
    poster: {
      word: "FORM",
      ask: "Bolder?",
      done: "Bolder",
      title: "Design Week",
      info: "14 – 19 Nov · Hall 3 · Free entry",
      issue: "No. 07",
      foot: "Type · Grid · Colour",
    },
    // the flurry: the words in each flash
    flurry: flashes(
      {
        kicker: "In your fridge",
        found: ["tomato", "2 eggs", "pepper", "½ onion", "feta"],
        title: "Shakshuka",
        note: "20 min · one pan",
      },
      {
        problem: "A ball is thrown at 20 m/s, 45°. How far does it go?",
        attempt: ["R = 2v² sin 90° / g", "= 2 × 400 × 1 / 9.8", "R ≈ 82 m ?"],
        fix: ["R = v² sin 90° / g", "= 400 / 9.8"],
        answer: "R ≈ 41 m",
        axes: ["x (m)", "y (m)"],
      },
      {
        note: "make it glow",
        yours: "yours",
        mixed: "mixed from them",
        title: "Evening tide",
      },
      {
        hum: "your hum · 0:06",
        title: "Nocturne in E♭",
        tempo: "Andante",
      },
      // argues.: no words of its own; the chamber carries it
      {},
      {
        kicker: "Last night, you said",
        said: ["a boat", "grandmother's kitchen", "rain falling upward"],
      },
    ),
  },
};

/** The interactive agents, each with the line that leads into it. */
export const HOCKEY = {
  // carries on from the arrival's last line ("…agents can express more freely!")
  interactive: "and they're interactive!",
  puck: "I'll be the puck!",
  // after a win only; a loss gets nothing
  nice: (name?: string) => named("Nice", name, "!"),
};
export const GLOBE = {
  explore: "Let's explore the world with an agent!",
  intro: "I am the globe explorer!",
  pick: "Drag me around, and pick any place you like! Scroll to zoom in.",
  /** On a phone there's nothing to scroll: that word is shown as another. */
  onPhone: { Scroll: "Pinch" },
};
export const BEAT = {
  create: "We can get creative with an agent!",
};

/** Out of the beatmaker, back in the blob's world, before the reel. */
export const NO_BOUNDS = "An Agency agent has no bounds!";

/** The title drop: the wall, the subjects on the way out of the wormhole, the
 * logo, and back in to the room for the last line. */
export const finale = (name?: string) => ({
  lines: [
    "By now you can probably feel it.",
    "A scene is a blank canvas.",
    "Whatever an agent needs it to be.",
  ],
  // named on the way out, each lighting its own cards (the cards' `cat`);
  // the last lights them all
  categories: [
    "Gaming",
    "Music",
    "Science",
    "Film",
    "Art",
    "Sports",
    "Food",
    "Travel",
    "Nature",
    "Story",
    "Anything",
  ],
  mark: "Agency",
  // back in the room, after the logo: the blob's last lines (**word**: lit),
  // and where to go next: Agency's own buttons. The scene fills in
  // {click} and {sidebar} by its width: "click" and "the sidebar", or on a
  // phone (where the sidebar is a menu) "tap" and "the menu".
  welcome: [
    named("With that, I welcome you to **Agency**", name, "!"),
    "To see what's out there, {click} **Agents** in {sidebar}.",
    "Or {click} **Random** to try a random agent.",
  ],
});

/** After the welcome: the invitation to ask, as the conversation's first
 * message. From then on the conversation is a trail in the room
 * (stage/talk/). */
export const TALK = {
  // the panel that rises out of the waves: Agency's Agents and Random
  // pages, a button each. A row's `url` is a path on the host, not a full
  // URL, so it works on every deployment of Agency; the host opens it in
  // the same tab with no question (Portal.md, "Host pages").
  panel: {
    title: "Explore agents",
    body: "Where to next?",
    rows: [
      {
        icon: "agents",
        label: "Agents",
        hint: "Every agent on Agency",
        url: "/agents",
      },
      {
        icon: "random",
        label: "Random",
        hint: "Try one at random",
        url: "/random",
      },
    ],
  },
  // the first message of the conversation, a bubble of its own
  ask: "If you have any questions about Agency, feel free to ask away!",
};
