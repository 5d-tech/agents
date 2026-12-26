# Welcome

Agency's onboarding agent. It starts as a plain chat, then breaks the chat open into a scene and shows a new person what an agent with a scene can be: three agents to play with (air hockey, a globe, a beatmaker), a reel of many more, and a title drop.

**Status:** `agents/welcome` is version 2.6.1.

## How it plays

1. **Agency's chat.** "Welcome to Agency!", and a card with Agency's wordmark over the waves. Meanwhile the scene loads, hidden.
2. **The scene's own chat.** The scene opens on a chat in Agency's plain look, with both messages already in it, so nothing seems to change; then a ripple spreads from the card and leaves it in a look of its own. Welcome says what it is and asks what it can call them, then says it feels boxed in and asks if they think so too. At each question Agency's message box glows, with answers to pick just over it. The model reads and answers what they type. A name they give is used from then on.
3. **The break.** The person taps the chat: the bubbles fall and the glass cracks. They tap the crack until the chat shatters, a wormhole opens and the view goes through it.
4. **The arrival.** Waves, stars and the blob, which flies a figure of eight over the whole view: "Welcome to a scene. In here, agents can express more freely!"
5. **Three agents to play with.** Air hockey, with the blob as the puck. A globe the blob dissolves into: the person picks a place, and the globe looks it up live on Wikipedia and the web. A beatmaker, with sound, where the blob leaves them to it: they make a beat, and its robot flies in and amplifies it, twice.
6. **The reel.** The blob comes back: "An Agency agent has no bounds!" Then one sentence across six scenes on one WebGL renderer ("Imagine an agent that… plans your trip, trains with you, plays with you, tells you stories, builds with you, designs with you"), then a flurry of six more.
7. **The title drop.** A wall of scenes, and the blob's last lines. Then the camera pulls back out of the wormhole as subjects flash, each lighting its own scenes on the wall, until "Anything" lights them all; outside, the mark is drawn in light.
8. **Where next.** A panel rises with two buttons, Agents and Random, that open Agency's Agents page or a random agent. The blob stays to answer questions about Agency, and links Agency's developer docs when they ask about building agents.
9. **Playing again.** When they ask, the blob opens air hockey (now with a score), the globe or the beatmaker (with their beat) again, on its own; "Back to chat" or Esc brings them back. The tour doesn't start over.

Typing while the tour plays never stops it: the first time, the blob answers a reaction or says a question will wait (only a small note in the reel and the title drop, which never pause); after that, a small note. The model answers what was kept once the tour is over.

Everything after the chat is one scene installation. The scene reads no folders (the globe's photos come through scene messages), so a host can start it without asking.

## Layout

```
engine/       general parts: harness (stage ops, the scene bundle, creation checks), stage (scene kit:
              mood, camera, world, presence, captions; three.js and matter.js), build (inlines a scene page)
onboarding/   Welcome: the two parts (chat, scene), the director, the handoff, the server, the place
              look-up, the beatmaker's arranger, the scene page (stage/), prompts, cards and assets
agents/       each folder is one bundle:
  welcome/         the whole onboarding
  welcome-scene/   from the scene's own chat         (test agent)
  welcome-reel/    the reel, then the title drop      (test agent)
  welcome-push/    the three agents to play with      (test agent, from onboarding/handoffs/sample.json)
  welcome-finale/  the title drop                     (test agent)
scripts/      setup, build, the globe's land data, run logs, and the layer boundary test
runs/         event logs of runs, one folder per agent (not in git)
```

`engine/` never imports from `onboarding/` or `agents/`, and `onboarding/` never imports from `agents/`. `scripts/boundary.test.ts` checks this.

## Setup

Needs [Bun](https://bun.sh). Welcome is a member of this repository's Bun workspace, so `bun install` at the repository root installs it. Its SDKs (`@portal-protocol/core`, `@portal-protocol/core/pi`, `@5d-tech/agent-core`) come from npm at exact versions; their source is in [5d-tech/packages](https://github.com/5d-tech/packages). Pi's packages are pinned to 1.0.4, the version `@5d-tech/agent-core` uses.

```bash
./scripts/setup.sh    # makes ./runs (or links it to $RUNS_DIR), then installs the workspace
```

## Build, test, run

```bash
bun run run:local                         # build Welcome, then play it in a web chat, in a microVM
bun scripts/build.ts welcome              # one agent (or several): agents/<name>/dist/
bun run build:all                         # every agent
bun run test                              # builds every agent, then runs ./engine ./onboarding ./agents ./scripts
bun run typecheck
aex run agents/welcome --chat             # play what's already in dist/, without building
aex pack agents/welcome -o welcome.axe && aex check welcome.axe
```

`bun run run:local` always builds first, and passes any flags you add to `aex run` (for example `--new-session`). `aex run` on its own uses what's in `dist/`, which git ignores, so build again after every change and every pull; `agents/welcome/dist/build.json` says which commit it was built from. Each agent's `build.json` names its scene's entry page and the folders copied into `dist/`. Each agent's `src/server.ts` becomes `dist/agent.js`. A bundle ships `dist/**`.

After the welcome, Welcome answers questions about Agency, everyday or technical, from the public docs site (`docs/content/pages` in 5d-tech/protocols, the pages its navigation lists) and the protocols repository's own guides (README, INSTALL, CONTRIBUTING, the `portal/` and `axe/` READMEs and spec indexes; `REPO_FILES`). Each packed page starts with its online link, and an answer from a page ends with that link, which the talk panel shows as a clickable link. `bun scripts/docs.ts` packs them from a protocols checkout beside this repository, or the one `PROTOCOLS` names, into `onboarding/reference/`, which the build copies to `dist/docs/`. It cuts a few passages about Agency's internals, and fails if anything internal-looking is left. Run it again when the docs change; `onboarding/tests/docs.test.ts` fails while the copy is out of date, and skips that check when it finds no checkout.

Welcome's key art on Agency (the wide image on its agent page) is `onboarding/listing/key-art.png`, the chat's Agency card at 1920 × 1080: `bun scripts/key-art.ts` draws it from `scripts/poster.ts`. Agency takes it in the agent's edit page (Look, Key art), not from the bundle.

The icon (`onboarding/assets/icon.png`, the bundle's `dist/icon.png`) is WELCOME in the Agency logo's letters, cream on Agency's orange, over the stage's waves. `bun scripts/icon.ts` draws it, and the same picture at 96 px for the scene chat's avatar (`onboarding/stage/chat/avatar.png`).

`WELCOME_PACE` in the agent's environment speeds up the lines Welcome paces in Agency's own chat: 2 is twice as fast.

The browser tests run the built scene in headless Chrome. On a machine with no GPU, Chrome draws WebGL in software, so the tests that need a GPU skip themselves there.

## Run logs

When a run goes wrong, or is worth keeping, download its event log (`.jsonl`) and drop it in `runs/<agent>/` (for example `runs/welcome/`). Keep the file name as it is.

```bash
bun scripts/runs.ts              # every run, newest first: when it ran, what it was built from, and whether that's outdated
bun scripts/runs.ts welcome      # one agent's runs
bun scripts/runs.ts --archive    # also move the outdated ones into runs/<agent>/archive/
```

Every build stamps `dist/stage.html` with its agent, commit, branch, whether it had uncommitted changes, and when it was built. The stamp lands in the log with the scene. A run is **outdated** when the agent's inputs changed after its build. The inputs are `engine/`, `onboarding/` (for the Welcome agents), `agents/<name>/`, the build script and the lockfile. A change counts if it was committed after the stamped commit, or edited and still uncommitted but saved after the build. A log with no stamp (no scene yet, or built before stamps) is judged by when it ran instead.
