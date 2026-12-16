# Welcome: notes for coding agents

Welcome is Agency's onboarding agent; `agents/welcome` is version 2.4.3. It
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
- The SDKs Welcome's server is built on:
  [`portal/packages/ts`](https://github.com/5d-tech/packages/tree/main/packages/portal-protocol) (`@portal-protocol/core`)
  and [`portal/packages/ts/src/pi`](https://github.com/5d-tech/packages/tree/main/packages/portal-protocol/src/pi)
  (`@portal-protocol/core/pi`), from the workspace.
- [`axe/specs/`](https://github.com/5d-tech/protocols/blob/main/axe/specs/README.md): `agent.json`, the agent file and
  the PIC APIs; [`axe/packages/agent-core`](https://github.com/5d-tech/packages/tree/main/packages/agent-core) for
  model access and the Pi connection.
- [`cli/README.md`](https://github.com/5d-tech/protocols/blob/main/cli/README.md): `aex`, to run and pack it.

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
- **The two open questions** ("How's it going?", and whether they feel
  boxed in) get the model's own quick reply, held to the rules in
  `onboarding/quick-reply.ts`. No line is said twice in a row
  (`engine/harness/src/stage.ts`).

## Design rules

- **Live, never a video.** Real text, drawn at the device's pixel ratio.
  Make effects cheap rather than lowering the resolution.
- **The blob's words sit beside the blob** and move with it. The bottom
  caption is for the chat and for other voices, such as the globe's.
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

## Rules that are easy to miss

- **Layers.** `engine/` never imports from `onboarding/` or `agents/`;
  `onboarding/` never imports from `agents/` (`scripts/boundary.test.ts`).
- **No test code in the real agent.** The test agents differ from
  `agents/welcome` only in the beat they start from and their handoff.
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
  first.
- **Run logs.** `runs/` may be a link to one folder shared by several
  checkouts (`scripts/setup.sh`): read it, but never archive, move or delete a
  log.
  `bun scripts/runs.ts <agent>` says whether the code changed since a run.
- **Never put notes for coding agents inside an `agents/*` folder.** Each one
  is a bundle.
