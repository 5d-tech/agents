# Black Jack — with Delphine

A blackjack agent on Portal. You play in a Scene: a 3D table, with
Delphine, an animated dealer, standing behind it. She deals, flips, pays,
and talks out loud through the browser's text-to-speech. Switch on **Teach
me to count** and she teaches Hi-Lo card counting on the table while you
play. Leave it off and the game shows nothing about counting. All chips are
play money.

Blackjack is one table in Delphine's small card room. The scene opens on
the **floor**, where you pick a table: blackjack, **Texas Hold'em** (a
no-limit ring game against five engine opponents) or **baccarat** (Punto
Banco). Every table keeps its game while you are at another. Counting is
still the agent's headline, so it keeps its name.

## The casino

Each game is its own compartment, so it can change without touching the
others:

| Game | Engine and module | Prompts | House rules | Scene |
|---|---|---|---|---|
| Blackjack | `src/games/blackjack` (engine, coach, LLM teacher, dealer) | `prompts/blackjack` | `docs/rules/blackjack.md` | `app/src/games/blackjack` |
| Texas Hold'em | `src/games/holdem` (engine, opponents, `table.ts`) | `prompts/holdem` | `docs/rules/holdem.md` | `app/src/games/holdem` |
| Baccarat | `src/games/baccarat` (engine, `table.ts`) | `prompts/baccarat` | `docs/rules/baccarat.md` | `app/src/games/baccarat` |

- **One contract for a new table.** Hold'em and baccarat implement
  `GameModule` (`src/casino/module.ts`): commands with their own prefix
  (`ph.`, `bc.`), a seeded start recorded in a notice, `reduce()`, a public
  view, the engine's facts for chat, and a rules sheet. To add a game, give
  it a folder in `src/games`, implement the contract, list it in
  `src/casino/tables.ts`, and give it a page in `app/src/games` and a store
  in `app/src/casino/host.ts`. Blackjack predates the contract and keeps
  its own path through `src/agent/brain.ts` (the coach and the teacher).
- **Sitting down.** `casino.switch { game }` is a logged scene command; a
  table's first visit starts its game with a seed notice. The log fold
  (`src/agent/state.ts`) rebuilds every table and the seat, so reload,
  resume and fork return you to the same hands at every table.
- **The model's context holds one table.** Away from blackjack, a chat
  answer gets Delphine (`prompts/casino/persona.md`), the table's chat
  notes, **its house rules printed from the engine** (`sheet.ts` in each
  game, so the words can't disagree with the play), its live facts, and
  one line per other table. Chat history starts at the last switch, so a
  conversation about one game never fills the context at another. The
  model never sees a Hold'em opponent's cards before a showdown.
- **The engines decide.** As at blackjack, every card, bet, payout and
  opponent decision is seeded code. Hold'em opponents are styles
  (`src/games/holdem/engine/bots.ts`: looseness, aggression, bluff) that
  decide from a seeded equity estimate and the price to call; those are the
  knobs for smarter, more personal opponents later.
- **Shared parts.** Cards and the seeded RNG (`src/shared`), Delphine's
  speech types, line library and fact guard (`src/shared/delphine.ts`,
  `src/dealer`); in the scene, Delphine's 3D model (`app/src/delphine`), the
  studio (`app/src/stage`), the table kit the three tables are built from
  (`app/src/threejs_components/tableKit`), and the floor, HUD, chips and
  table store (`app/src/casino`).
- **Teaching is blackjack's.** Hold'em and baccarat have no coach or
  teacher yet.

## Blackjack

```
            ┌───────────────── agent (custom harness, Bun) ──────────────────┐
 scene      │  brain.ts ── Portal turns (protocols SDK)                    │
 command ──►│     │                                                         │
 bj.deal    │     ▼                                                         │
            │  table.ts ── reduce(command) ──► engine/  (pure, seeded,      │
            │     │                            deterministic: shoe, hands,   │
            │     │                            payouts, Hi-Lo count)         │
            │     ├──► coach/   (stages, checks, scaffolding; reads engine)  │
            │     └──► dealer/  director: engine events ─► cues + lines      │
            │                     (prompts/blackjack/*.md)                   │
            │  view.ts ── public TableView (no hole card, no shoe, no seed)  │
 bj.state ◄─┤  one `custom` event per command: state + cue timeline          │
 bj.say   ◄─┤  idle output after the turn: optional model banter (guarded)   │
            └────────────────────────────────────────────────────────────────┘
 scene (Vite + React, app/): renders ONLY from bj.state. Cue timeline → card
 deals and flips, chip moves, dealer gestures, voice queue → speech + captions.
```

## The rules this follows

- **The engine decides the game.** Shuffling, dealing, totals, splits,
  doubles, payouts, dealer play and the count are deterministic code in
  `src/games/blackjack/engine` (`docs/rules/blackjack.md`). The model never supplies a fact. Without
  model access, the game and the coaching still work completely.
- **State is structured.** The scene renders only from `TableView`
  (`src/games/blackjack/contract/view.ts`, the one contract file both sides import). That
  includes phase, hands, bankroll, shoe, counts, coach stage and progress,
  checks, and the dealer's cues. A spoken line is a cue with text, emotion,
  gesture, channel and an interrupt flag. The scene never reads the words to
  decide anything.
- **Durable and replayable.** Each game's seed is recorded once (a
  `blackjack.game` notice). Every turn rebuilds the session by folding the
  log through the same `reduce()` (`src/agent/state.ts`), so resume, fork
  and reload reproduce the exact shoe. The scene replays history with no
  motion and no voice.
- **The overlay can't touch the cards.** Coach state lives beside the game
  and only reads it. A test plays the same seed twice, once while toggling
  the coach, peeking and answering checks on every command, and gets the
  same cards and bankroll both times.

## The LLM teacher

With a tool-capable model configured, **Teach me to count** hands the table
to an LLM teacher instead of the scripted course below. The game itself is
still the engine; the teacher reads it and teaches *through the table*:

```
 scene cmd ──► TURN LANE  reduce() → bj.state, ends at once (no model)
                  │ trigger (learner spoke / answered / a round settled …)
                  ▼
              TEACHER LANE  (between turns: the table never waits)
                  tool loop:  table_state · say · mark · board · ask ·
                              pace · aids · focus · clear · pass
                  every call checked (src/games/blackjack/teacher/tools.ts), then applied
                  and sent as idle bj.teach the moment it's made
```

- **What it can do on the table** (`src/shared/teach.ts`): mark cards and
  table areas with labels; open a lesson board (concept or steps, with
  "Got it" / "Explain that"); ask a question the engine grades (a number
  dial or choices); hold the game while it explains (the learner can always
  press Continue); switch card tags and the count chip on and off; set a goal
  banner.
- **Talking with her is part of the table.** An "Ask Delphine" bar sits on
  the rail the whole time you're learning: type anything ("I already know
  how to play", "why is a ten minus one?", "slow down"). Her answers appear
  in a speech bubble beside her, a thought bubble shows while she works,
  and the whole conversation is one click away (History). She starts by
  asking what you already know, and teaches from there.
- **Layout:** the page is a grid of regions (lesson, table, aids, rail) that
  can't overlap; on smaller screens it compacts, and on portrait or very
  narrow screens it stacks. `bun run test:e2e:teacher` checks it at six
  screen sizes.
- **Delphine's speech** sits beside her (or under the lesson when there's no
  room): everything she said on her latest turn, and a big "…" whenever
  she's thinking. Dealer announcements are a small pill on the felt.
- **The lesson panel** (left) is the one place to look: the goal, a short
  summary of the current point, and **Now**: the one thing to do next (her
  question, a hold with Continue, her next step, or the game's next move).
- **Side aids** (right, visibly secondary): cheat sheets, hand history and
  the counting aids.
- **New words come with their meaning.** Glossary terms (Hi-Lo, running
  count, true count…) are underlined wherever she uses them; tap one for a
  plain definition (`src/shared/glossary.ts`, the same text she's given).
- **Keep in your head.** When she wants you to remember something across
  hands (the running count), the lesson panel says so and reminds you as
  cards come out; she can't quiz you on it until she's asked you to track it.
- **She always answers.** When you're waiting on her, a run that produces
  nothing gets one nudge and then an honest fallback; a wrong answer shows
  the engine's working at once. Teacher runs are logged to stderr.
- **Hand history:** every settled round of the game, with its cards, result
  and (while learning) how the count moved. It's part of the game state, so
  it survives a reload; the newest round's count hides while a question
  about it is waiting.
- **Cheat sheets:** card values and how blackjack works from
  the start; running count, true count, betting, the strategy chart and
  index plays unlock as she teaches them, and she can bring one up. Every
  value on them is computed from the engine and this table's rules.
- **Counting aids are yours to switch.** The counting-aids panel has
  a switch for card tags, this round's count, the running count and the
  true count: show it, or keep it in your head. She sets them as the lesson
  needs until you flip one; then it's your choice and she can't change it.
- **Facts come from the engine, not the model's memory.** The prompt carries
  a core sheet generated from the engine (`src/games/blackjack/teacher/sheet.ts`). The
  teacher never types a live number: it writes `{{count.running}}` and the
  engine fills it in. Typed counts and numbers that aren't facts are refused
  and sent back to the model with the reason. The count can't be revealed
  while a question about it is waiting.
- **Durable:** teach ops are logged; the fold (`src/agent/state.ts`)
  rebuilds the teaching layer, so reload and resume show the same table.
- **Model:** the `teacher` alias (`agent.json`, `tool_use`). On a laptop it
  uses the same endpoint as the dealer with `TEACHER_MODEL` (default
  `anthropic/claude-sonnet-4.5`). `BLACKJACK_TEACHER=off` keeps the scripted
  course. Without model access the scripted course teaches, as before.

## The counting course (scripted; used when there is no teacher model)

| Stage | Skill | On the table | Check between hands |
|---|---|---|---|
| 1 | Card values | +1 / 0 / −1 tags on each card as it lands; a "this round" counter | Net tag of the round |
| 2 | Running count | Tags fade; the dealer calls the count; the running count shows at full help | Running count |
| 3 | True count | Decks left (to the half deck), true count at full help | True count (sometimes running) |
| 4 | Strategy & betting | The book play glows on the action button; the "Count bet" chip | True count / bet units |
| 5 | Deviations | Index plays light up blue ("Deviation"); insurance at +3 | Mixed |

- **Moving up:** 4 right out of the last 5 checks moves you to the next
  stage. Stage 4 also needs 8 of your last 10 decisions to match basic
  strategy. The pips let you jump to any stage.
- **Help fades on its own:** with help on **Auto**, scaffolding drops as
  your accuracy rises. **More help**, **Less** and **Off** override it.
- **Checks are optional:** deal again and the check is skipped. **Peek**
  reveals the count once per round. A wrong answer shows the working ("+2
  before this round, −1 this round → +1") and keeps the tags up so you can
  see where it went wrong.
- **The numbers are real:** every count and expected answer comes from the
  real shoe. `tests/blackjack/count.test.ts` checks the running and true count
  at every step of thousands of random rounds, against an independent
  witness that tracks only what was shown.

## Run it

Needs Bun ≥ 1.3 and Node ≥ 22. The agent is a package of this repository's
Bun workspace and uses the Portal SDK from it
([`portal/packages/ts`](https://github.com/5d-tech/packages/tree/main/packages/portal-protocol)); the scene app in
`app/` is not a workspace package and has its own npm install.

```sh
bun install                    # at the repository root: the workspace, SDK included
(cd app && npm install)        # the scene app's own deps
bun run build                  # app -> dist/scene, agent -> dist/agent.bundle.js
bun run test                   # engine, count verification, coach, dealer, agent over HTTP
```

To run in the platform's local sandbox:

```sh
bun run run:platform --yes      # builds both bundles, then runs aex run . --yes
```

`aex run .` and `aex pack .` package the files already on disk; they do not
run the build. The generated `dist/` directory is ignored by Git, so a fresh
checkout needs the dependency installs above and a build before using those
commands directly. If startup reports `Module not found
"dist/agent.bundle.js"`, run `bun run build` and retry `aex run . --yes`.
The `run:platform` and `pack` scripts rebuild first to keep the agent and scene
in sync with the source.

To play locally without the platform:

```sh
PORT=4760 bun dist/agent.bundle.js     # the agent (scripted dealer)
bun dev/host.ts                        # a scene host built on the SDK
open http://localhost:4770             # approve the table, pick a card
```

To work on the UI without an agent, run `cd app && npm run dev`. A stub
runs the real table reducer in the page.

For model banter and chat, set `OPENROUTER_API_KEY` (or `MODEL_BASE_URL` and
`MODEL_API_KEY`) before starting the agent. In a sandbox the platform sets
`PIC_TOKENS_URL` and `PIC_AUTH_TOKEN`, and the agent uses the `default` alias.

To test end to end in a real Chromium (Playwright, with a software GPU):

```sh
bun run test:e2e           # scripted coach: builds, starts agent + dev host, plays
bun run test:e2e:teacher   # LLM teacher, driven by a stub tool-calling model
```

Screenshots land in `tests/e2e/shots`. Set `CHROME_PATH` if Chromium isn't at
the Linux default (`teacher.mjs` also finds Google Chrome on macOS). In
headless macOS Chrome, Playwright mouse clicks into the scene iframe don't
register, so `teacher.mjs` clicks from inside the frame; `run.mjs` still uses
mouse clicks and fails its coach steps on macOS for that reason.

To pack: `bun run pack` then `aex check` on the agent file it writes. The
pack script builds first; the `files` allowlist ships `dist/`, `prompts/`
(every table's folder) and the icon.

## Layout

```
agent.json            manifest: custom entrypoint, files allowlist
prompts/casino/       Delphine (persona.md, every table) and the floor's chat notes
prompts/<game>/       each table's callouts and chat notes (blackjack also: coach,
                      teacher, banter; README inside)
docs/rules/           each table's house rules
src/agent/            Portal brain, history fold + cache, model client, prompts, entrypoint
src/agent/scene-files.ts  the built scene read once; each session publishes its large
                      text (the JS) as session files at its first install
src/casino/           the GameModule contract, the table registry, the casino scene
                      contract (floor, switch), its views and the per-table chat context
src/games/blackjack/  engine/ coach/ teacher/ dealer/ contract/, table.ts, view.ts
src/games/holdem/     engine/ (evaluator, game, pots, opponents), contract, table, sheet
src/games/baccarat/   engine/ (coup, game, rules), contract, table, sheet
src/dealer/           Delphine's line library, line picker and fact guard (every table)
src/shared/           cards, seeded rng, JSON readers, Delphine's speech types, table cues
app/                  the scene: Vite + React + three.js
app/src/casino/       the host (one window.scene subscriber), floor, HUD, chips, table store
app/src/games/<game>/ each table's page
app/src/threejs_components/  tableKit (half-moon and oval slabs, cloth), BlackJackTable,
                      BaccaratTable, PokerTable, DealerModel
dev/                  a scene host built on the SDK, for local runs and e2e
tests/blackjack       engine, count verification, strategy, coach, dealer
tests/holdem          the evaluator against a brute-force witness; chips, pots, replay
tests/baccarat        coups against the printed tableau; pay table, chips, reshuffles
tests/agent           the real agent over HTTP with the real SDK client (casino.test.ts:
                      switching, both new tables, the model's context)
tests/e2e             Chromium end-to-end through the dev host
```

## Voice

The voice follows croaker's pattern (browser `speechSynthesis`, after a click
inside the frame) and adds a few things:

- **A priority queue.** Callouts rank above coach lines, which rank above
  banter. Interrupt lines cut in for "Blackjack!" and "Bust", and stale
  lines are dropped.
- **Lip sync from the speech events.** The jaw follows `onstart`/`onend`,
  with a watchdog in case `onend` never fires.
- **Character in the delivery.** Rate and pitch change with emotion, and the
  voice is picked from a preference list.
- **Captions.** They run on the same queue, so a muted or voiceless browser
  still sees her talk.

The card click on the opening page unlocks speech. A reload never re-speaks
history.
