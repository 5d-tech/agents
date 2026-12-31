# Welcome: notes for coding agents

Welcome is Agency's onboarding agent; `agents/welcome` is version 2.7.4. It
follows this repository's rules like any other package (`CONTRIBUTING.md`:
Biome, the anti-slop gate, the comment rules). `README.md` has how it plays,
the layout, setup, build, test and run.

## The platform

Welcome is a harness: an axe agent with its own entrypoint, serving Portal,
whose scene runs inside the host's web app.

- [`portal/specs/Portal.md`](https://github.com/5d-tech/protocols/blob/main/portal/specs/Portal.md) is the
  source of truth. For Welcome: "Sessions", "Subscription and replay",
  "Hydration" (the opening greeting), "Files", and all of "Scenes" (a scene
  installed hidden in the chat view, then shown).
- The SDK Welcome's server is built on, from npm at an exact version:
  [`@portal-protocol/core`](https://github.com/5d-tech/packages/tree/main/packages/portal-protocol)
  and its Pi adapter, [`@portal-protocol/core/pi`](https://github.com/5d-tech/packages/tree/main/packages/portal-protocol/src/pi).
- [`axe/specs/`](https://github.com/5d-tech/protocols/blob/main/axe/specs/README.md): `agent.json`, the agent file and
  the PIC APIs; [`@5d-tech/agent-core`](https://github.com/5d-tech/packages/tree/main/packages/agent-core) for
  model access and the Pi connection.
- [`cli/README.md`](https://github.com/5d-tech/packages/blob/main/cli/README.md): `aex`, to run and pack it.

## Where things are

- **Every word** the scene part says is in
  `onboarding/parts/2-scene/lines.ts`, including the words the reel and the
  finale draw. The chat part's lines are in `onboarding/parts/1-chat/part.ts`.
- **The beats** of the scene part, and the scene input each one waits for,
  are listed at the top of `onboarding/parts/2-scene/part.ts`. The
  choreography of the three agents to play with is in `pushes.ts` beside it.
- **The scene page** is `onboarding/stage/index.html`: the scene's chat
  (`chat/`), the blob's words (`words/`), the break and the arrival
  (`break/`), the reel (`reel/`, one WebGL renderer, a scene per file in
  `reel/scenes/`), air hockey and the globe (`expanse/`), the beatmaker
  (`beat/`), the title drop (`finale/`, its wall's cards in `cards/`), the
  conversation after the welcome (`talk/`) and the sound effects
  (`sound/`). The wormhole's look, shared by the dive and the finale, is
  `break/wormhole.js`.
- **Where a spot on the globe is** comes from `onboarding/place/country.ts`,
  never from the model: each dot on land has its country, and each country has
  words and photos ready, so a card is never empty. `scripts/globe-land.ts`
  makes the dots and their countries; `scripts/country-pages.ts` the words and
  photos (look at the photos after changing `country-titles.ts`). Wikipedia
  turns away a burst of requests: ask for pages together (`placeViews`).
- **The two questions** (what to call them, and whether they feel boxed in)
  are asked in the scene's chat. Agency's own message box glows, with
  suggested answers just over it (`onboarding/stage/chat/reply.js`). The box
  is outside the scene: its height over the scene comes from the safe-area
  inset, its width from Agency's layout. What they type gets the model's own
  quick reply, held to the rules in `onboarding/quick-reply.ts`; a picked
  answer gets a fixed one. `onboarding/name.ts` reads the name. No line is
  said twice in a row (`engine/harness/src/stage.ts`).

## Design rules

- **Live, never a video.** Real text, drawn at the device's pixel ratio.
  Make effects cheap rather than lowering the resolution.
- **The blob's words sit beside the blob** and move with it. The bottom
  caption is for the chat and for other voices, such as the globe's. On a
  phone there's no room beside it: the reel's lines go centred over the blob,
  or where their scene puts them (`phone` in `words.js`).
- **Every reel line says it's an agent** ("an agent that … with you").
- **The break stays calm:** no flashing or bright colours in the wormhole.
  The cheers after a tap on the crack never say "Harder", because people
  would hit their mouse harder.
- **Sound: effects under the picture, music only in the beatmaker.** The
  effects (`onboarding/stage/sound/sfx.js`) are made live in Web Audio,
  rendered ahead of their moment, and sit well under the beatmaker's music
  (their levels are measured, and noted in the file). A mute in the corner.
- **It must not lag on a laptop in headed Chrome.** Headless frame rates
  mislead. What a later moment needs (sounds, the finale's cards) is
  prepared in idle time, while the scene is still hidden.
- **On a phone it must hold little.** An iPhone reloads a page that holds too
  much memory. There the reel holds two scenes at a time and what's over is
  given back; `onboarding/tests/memory.test.ts` has each moment's limit.
  Glows on big words there are shadows, not `filter`: in WebKit those filters
  take hundreds of MB (`onboarding/tests/webkit-memory.test.ts`, on a Mac).

## Rules that are easy to miss

- **Layers.** `engine/` never imports from `onboarding/` or `agents/`;
  `onboarding/` never imports from `agents/` (`scripts/boundary.test.ts`).
- **No test code in the real agent.** The test agents differ from
  `agents/welcome` only in the beat they start from and their handoff.
- **Say nothing until the page is there.** `aex run` starts the session
  before anyone has pressed Connect, so the opening waits for the page
  (`onboarding/watching.ts`). Agency shows its loading screen, not the chat,
  while a scene is on its way and nothing has been said: the scene goes in
  after the card (`PartIO.letSceneIn`).
- **The switch from Agency's chat to the scene must not show.** The scene's
  plain look (`onboarding/stage/chat/chat.css`) puts the messages where
  Agency has them, to the pixel (`onboarding/tests/begin.test.ts` holds the
  numbers; measure again if Agency's chat changes). The card is drawn in the
  page, not in a frame, which would blink. A ripple from the card starts in
  the scene's first frame, with no word from the agent, and covers what
  Agency itself changes; heavy work waits for it (`Chat.calm`).
- **Say nothing to the scene until it's open.** What's sent before
  `part.opened` is replayed to it: drawn at once, not paced. A hidden scene
  can't send, so it's shown first. And it never gets events from before its
  installation: `chat.carry` hands it what was said in Agency's chat.
- **Everything after the chat is one scene installation.** A second
  `setScene` asks the person for approval again.
- **The scene reads no folders.** With no `fileAccess`, a host can start the
  scene without asking, so the director installs it hidden while the chat
  plays. The globe's photos come through scene messages
  (`onboarding/place/send-images.ts`) for this reason.
- **One upload at most.** The build packs the page (scripts and styles,
  compressed, unpacked as it parses) to travel inline in the `setScene`,
  under the bundle's 1 MiB of text, and puts every font in one
  `scene/faces.css`, the scene's only upload. On Agency each upload costs
  about 2 s, and they queue. The build fails if the page grows past
  1,000,000 bytes (`engine/build/build-stage.ts`).
- **Build before you test.** The tests run the built `dist/`:
  `bun scripts/build.ts <agent>`, or `bun run test`, which builds every agent
  first. `aex run` doesn't build either, and a pull leaves `dist/` as it was:
  play Welcome with `bun run run:local`, which builds first.
- **Run logs.** `runs/` may be a link to one folder shared by several
  checkouts (`scripts/setup.sh`): read it, but never archive, move or delete a
  log.
  `bun scripts/runs.ts <agent>` says whether the code changed since a run.
- **Never put notes for coding agents inside an `agents/*` folder.** Each one
  is a bundle.
