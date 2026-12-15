# The Repercussion Machine: app

React + TypeScript + Vite. The app is the agent's Portal scene: the study,
the Scholar, the two bookshelves and the side chat.

```bash
pnpm install
pnpm dev            # http://localhost:5173/ (the app, with a dev stub for the agent), /playground.html (the mockup)
pnpm build          # writes the scene into the study-scene skill: ../.agents/skills/study-scene/assets/scene/index.html
pnpm lint           # oxlint, the component boundaries, and the contract check
pnpm test:library   # the-library skill's script, against a temporary STATE_ROOT (needs Bun)
pnpm test:sandbox   # builds, then runs the scene in a sandboxed frame under the scene CSP (needs Bun and Chrome)
pnpm test:mobile    # builds, then runs the phone layout, upright and on its side (needs Bun and Chrome)
pnpm test:desktop DIR            # builds, then compares the desktop layout with frames in DIR
pnpm test:desktop --write DIR    # records those frames (e.g. on main, before a layout change)
pnpm prompt-size    # the agent's always-on prompt, as ../src/prompt.ts renders it (needs Bun)
```

- `index.html` → `src/main.tsx` → `src/App.tsx`: the scene.
- `playground.html` → `src/playground/`: the mockup with canned replies and
  a controls drawer for every prop. It is not built.
- `src/components/`: `scholar_avatar/` (the animated Scholar), `scene/` (the
  study and the bookshelf trapdoor swap), `chat/` (the side panel) and
  `book/` (the open book). Each folder has a README.

## Code draws; skills decide

The agent runs on `../SOUL.md` and the skills in `../.agents/skills/`. The
code here draws what those skills tell it to and nothing more.

| Layer | Where | Holds |
|---|---|---|
| Mockups | `src/components/`, `src/playground/`, `scripts/` (art) | How everything looks and moves. Iterate here first: it costs no model turns |
| Stage | `src/App.tsx`, `src/store.ts`, `src/stage/`, `src/scene/` | Generic glue: it plays cue scripts, keeps the books shown, and sends input. No story text |
| Skills | `../.agents/skills/` | Everything the Scholar knows and decides, the contract, the stage's wording and reactions, and the library script |

The skills are layered. `repercussion-machine` is the orchestrator: the turn
loop, the boundaries and the only routing table. Capabilities
(`cohesion-report`, `repercussion-trace`, `lore-shelving`) stand on
foundations (`study-opening`, `study-scene`, `scholar-direction`,
`canon-reading`, `the-library`) and never on each other. Each fact has one
home, and every SKILL.md uses the same sections (When, Uses, Steps, On stage,
Reply). The agent puts every SKILL.md body into every request
(`../src/prompt.ts`), so bodies stay short and depth goes in each skill's
`references/` and `examples/`, which the model reads only when a body tells
it to. The capabilities are marked `metadata.internal`, so the prompt leaves
them out; the orchestrator's routing table marks them *(file)* and the model
reads the one it needs. A new capability does the same.

What comes from the study-scene skill:

- `references/contract.json`: the event names, inputs, cue keys and allowed
  values. `scripts/contract.mjs` generates `src/contract.generated.ts` from
  it, and `src/contract.ts` checks every list against the component types.
- `assets/stage.json`: the suggestions, shelf notes and bindings, which
  shelves are editable, the report wording, the speaking speed, and the
  Scholar's instant reactions (input, the shelf swap, a picked book), written
  as cues and played without a model turn. Read in at build time by
  `src/stage/config.ts`.
- `assets/scene/`: the build output (git-ignored), which the agent installs
  with `show_scene`.

How the stage works:

- `src/scene/bridge.ts`: the host's `window.scene`, or `devStub.ts` under
  `pnpm dev`. The stub answers with the skills' own `examples/` scripts, so
  the whole flow can be clicked through without a model, and what you see is
  what the model is shown. It is left out of the build.
- `src/store.ts`: subscribes before React renders and rebuilds everything
  from the event log: shelf titles, book contents, and one timeline of what
  the user said and the Scholar's cue scripts. It has one handler per message
  in the contract, and queues book saves while the host is busy.
- `src/stage/useCuePlayer.ts`: plays the timeline in order through one
  performer per action. Cues that arrive live are performed; cues replayed
  from the log are applied at once.

The scene runs in a sandboxed frame on an opaque origin: no network, no
storage, no form submits. Fonts and images are bundled (`src/fonts.ts`), and
nothing is kept in the browser. The agent keeps the books.

## Chalk

The scene carries the `chalk` skill's board (`../.agents/skills/chalk/`), so
the Scholar can mark up the study when the creator is lost
(`study-guide`). `index.html` attaches it in `<head>`, before the app, and
starts it clear: marks over the study, no board. The build inlines
`chalk.js` from the skill (`inlineChalk` in `vite.config.ts`); under
`pnpm dev`, `src/scene/bridge.ts` attaches it to the dev stub.

The Scholar points by selector, so the controls have stable ids (`#report`,
`#shelf-swap`, `#chat-input`, `#book-close`, …) and shelf books have
`data-book`. The list it works from is
`../.agents/skills/study-guide/references/landmarks.md`: rename or move a
control and update that list with it. The skill is a copy of
`chalk/skills/chalk/`, marked internal; copy it again when the
engine changes.

## On a phone

A phone gets its own layout; the desktop layout does not change. The one
switch is `src/mobile.ts`: a coarse pointer (touch) on a screen under 760px
wide or 500px tall. A desktop browser has a fine pointer, so a narrow
window keeps the desktop layout. When it matches, `.app` gains
`app-mobile` and `app-portrait` or `app-landscape`, and the components get
props that default to their desktop behaviour: `ChatPanel` `mobile` (and
`side="bottom"` upright) and `OpenBook` `single`. Every rule for the phone
sits under those classes.

- **Upright:** the toolbar, the scene, and the chat underneath. The scene
  opens on the room: the window, the Scholar and the shelf, the last two
  moved left of their desktop spots (`PORTRAIT` in `App.tsx`, `shelfX` on
  `StudyScene`). A tap on the shelf zooms to it, where a book is big enough
  for a finger; **Back to the room** zooms out. **Books** lists the shelf's
  books by title.
- **Both:** a book's tap target is its whole cell on the shelf.
- **On its side:** the desktop arrangement with a narrower chat.
- **Both:** the full conversation and an open book cover the screen, above
  the keyboard (`visualViewport`) and clear of the notch (safe areas). A
  book shows one page at a time with 16px text; swipe or use the arrows.
  Inputs are 16px, so iOS does not zoom, and controls are at least 44px.

To try it, open `pnpm dev` in Chrome's device mode (it reports a coarse
pointer). Keep `pnpm test:desktop` green: record the frames before a layout
change and compare after it. The frames depend on the machine's fonts, so
keep them out of the repo (`../docs/` is ignored).

## Adding to the study

Try an addition in the playground first. When you like it, promote it. The
compiler and `pnpm lint` stop a half-promoted change.

| You add | Where it lands |
|---|---|
| A look or action for the Scholar (a gesture, a prop) | the component prop → `contract.json` (`cue.look` or `cue.actions`) → `node scripts/contract.mjs` → its reader in `src/contract.ts` and its performer in `App.tsx` (both fail to compile until added) → its line in `scholar-direction`'s SKILL.md (`pnpm lint` fails until added) |
| Something new on screen that the agent fills (a map, a timeline) | a component → a message in `contract.json` `send` → its handler in `src/store.ts` (fails to compile until added) → a row in `study-scene`'s SKILL.md |
| A button or input the creator sends | the component → an input in `contract.json` `receive` → how it reads in the chat (`ECHOES` in `src/store.ts`) and its dev-stub answer → a row in the `repercussion-machine` routing table, usually pointing at a new capability skill |
| A new kind of analysis | a new capability skill folder, plus one routing row. No code |
| New wording, suggestions or an instant reaction | `assets/stage.json` only (rebuild the scene) |

Check the prompt size after adding to a skill (`pnpm prompt-size`).

## Components don't import each other

Each folder in `src/components/` is self-contained. It imports only from
itself and from packages, takes its data through props, and reports back
through callbacks. A page (`src/App.tsx`, `src/playground/`) composes them
and owns the state that connects them. For example, the chat gets the
Scholar's portrait as a prop, and the page maps a clicked shelf book to an
`OpenBook`. Any component can be moved, swapped or used alone.

`pnpm lint` enforces this: `scripts/check-boundaries.mjs` fails on any import
that leaves a component's folder, and on any reference to `Designs/`.

- `scripts/`: Python scripts that rebuild the sprites, the scene and the book
  art from `/Designs` (see the component READMEs), and the boundary check.
