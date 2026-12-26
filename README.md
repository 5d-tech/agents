# Agents

Example agents for the [Portal and axe protocols](https://github.com/5d-tech/protocols),
and Agency's own agents (`angie`, `welcome`): axe agents and standalone
Portal examples, one folder each. They are built on the SDKs from
[5d-tech/packages](https://github.com/5d-tech/packages), installed from npm.

For axe agents, install `aex` using
[INSTALL.md](https://github.com/5d-tech/protocols/blob/main/INSTALL.md), run
`bun install` once, and run commands from the repository root:

```sh
(cd chess && bun run build)
aex pic list
aex run chess
```

Use `aex setup` to [configure your own providers](https://github.com/5d-tech/packages/blob/main/cli/README.md#local-pic-providers)
or `aex login` for Agency. Choose a profile for one run with `--pic personal`
or `--pic agency`. For inference alone, you can pass `--api-url` and `--model`.

| Agent | What it shows |
|---|---|
| [Frame Foundry](blender/) | Create versioned Blender projects with Python, orbit and play them on device, and export with WebGPU or Blender Cycles. |
| [`desktop/`](desktop/) | A retro desktop: the primary model designs apps, delegates implementation to a fast model, and operates existing apps; apps, data and recent chat context persist across sessions. Built on the scene kit's core (`createSceneKit`) without Pi. |
| [`narrator/`](narrator/) | A chat agent that reads each answer aloud: a `speech` model alias, its voices and limits from `rt://info`, and the broker's speech route through `@5d-tech/agent-core` (`requestSpeech`, `splitSpeechInput`, `joinWav`). The WAV is a session file attached to the answer, and a player scene plays it. |
| [`chess/`](chess/) | A custom entrypoint: a self-contained Portal server that uses chess.js for legality and keeps a FEN string as durable state. |
| [`morphy/`](morphy/) | A thin Portal shim in front of a full Pi coding-agent session: Pi's tools, compaction and MCP client, connected to the PIC model broker and RT. Its canvas scene shows images that the agent publishes as session files. |
| [`q/`](q/) | A Bun agent that runs JavaScript against connected tools, keeps checkpoints and evidence across turns, and edits and tests a fork of itself from chat. |
| [`freehand/`](freehand/) | A custom shell loop with model-edited working context, resource feedback, and a shell-accessible Portal presentation bridge. |
| [`one-file/`](one-file/) | Four agents of one file each, to start from: `echo.ts` (a Portal server with no model), `chat.ts` (the model broker, with the conversation rebuilt from the log), `pi.ts` (a Pi coding agent from `createAxeAgent`) and `scene.ts` (a scene app from `sceneApp()`). |
| [`angie/`](angie/) | Agency's general assistant as an @5d-tech/agent-core assembly (`createAxeAgent`) with every module of `@5d-tech/agent-core/pi`: memory recall, the user summary, approvals, files, scenes, `decide`, `web_fetch`, budgets and Pi's compaction. Her bundle is in `angie/bundle/`. |
| [`welcome/`](welcome/) | Agency's onboarding agent: a Pi harness that scripts the onboarding in code, from Agency's chat into one scene. The chat breaks open into a 3D world, then a reel of six agents on one WebGL renderer, air hockey, a globe with live look-ups, a beatmaker and a title drop, with the model answering what the person types. |
| [`tally/`](tally/) | The smallest scene-loop app (`@5d-tech/scene-loop`): a counter whose buttons are code and whose model uses the same events as tools. With a shell, the model writes one command that drives it (`__EVENT=` lines), so "add the Fibonacci numbers every 5 seconds" is one model call. |
| [`duet/`](duet/) | A scene-loop app with no chat: a piano that the person and the model both play with one event. The person plays the opening of a tune and the model plays the next phrase. The sound is made in the scene; the agent keeps the tune. The docs build it in "Give it a world". |
| [`cube/`](cube/) | A scene-loop app: a cube on a 3D plane that the keys and the model drive with the same events, and the model reads the cube's pose. |
| [`assistant/`](assistant/) | A scene-loop app: to-dos and reminders in a file, timers derived from state, background model calls on a `fast` alias, and the runtime's tools from a task. |
| [`triage/`](triage/) | A scene-loop app: a to-do inbox where a decision model (Jev) routes free text; code acts when it is sure, and the model answers the rest. |
| [`croaker/`](croaker/) | A character in a 3D scene, on `@5d-tech/scene-loop`: a frog whose panel and keys are code, while a chat message or a poke is a model turn that performs with the same `perform` event. three.js reaches the scene as a session file. |
| [`mayday/`](mayday/) | A scene-first agent: a cockpit simulator that flies the plane in the browser while the agent, as air traffic control, talks the person down. |
| [`chalk/`](chalk/) | The chalk engine and what is built on it. Its agent, [`black-board-agent/`](chalk/black-board-agent/), is a custom entrypoint that streams the model's output into a scene as it arrives: the model writes SVG one element per line, each element is drawn in chalk the moment it completes, and a vision model then looks at a picture of the board and fixes it. |
| [`pengpt/`](pengpt/) | An agent that cannot speak: a language model answers only through [PenGPT](https://greydanus.github.io/2026/11/12/pengpt/), a small pen model that writes by hand and draws. The model's two tools are `pengpt` and `clear`; PenGPT's weights are packed into the agent file and its inference runs in the agent's process, in TypeScript and one WebAssembly kernel; a scene inks the strokes. |
| [`black-jack/`](black-jack/) | A custom entrypoint that keeps the games in code: deterministic engines for blackjack, Texas Hold'em and baccarat drive a 3D scene bundle, and the model only adds the dealer's banter and chat (with only the current table's rules in its context) and, at blackjack, an optional card-counting teacher that works through tools. |
| [`fridge-forge/`](fridge-forge/) | A Pi harness with two model lanes: the main model cooks a recipe while a fast model pushes gossip into an animated kitchen scene, and each finished dish gets a real, credited photo (or the closest one, marked as such), published as a session file the scene reads. |
| [`the-repercussion-machine/`](the-repercussion-machine/) | A Pi agent built as a composition of skills: an orchestrator over capabilities and foundations, with a library script and the scene's contract inside the skills, all in the system prompt as its first harness (agentist) rendered them. It traces what else must become true when new lore enters a fictional world, in a React scene built from `app/`, and points at the study's controls in chalk. |
| [`appointment-preper/`](appointment-preper/) | A Pi agent built around one prebuilt React scene: June walks a person through getting ready for a doctor's visit by sending the whole state with `update_scene`, and marks the scene's own controls with the chalk skill for someone who can't find them. |
| [`studio-session/`](studio-session/) | A Pi agent with its own harness and five model lanes: the main model plays an artist and builds a beat with the person one instrument at a time, while background lanes research the artist, design their studio's colours and answer "Why?" on a caption. The beat is a document that the scene and the harness change with the same ops, kept only in the Portal log; the sample library is packed into a few FLAC session files. |
| [`horse/`](horse/) | A scene-loop app: an AI that believes it is a horse lives one day at a time in a tile world that a model designs as it explores. Each hour is a model turn driven by a timer from state; it has needs and moods, talks with creatures that are agents of their own, keeps a diary and a name, questions its world, and can redesign its own body. |
| [`buffer/`](buffer/) | A coding agent with a Vim scene for the terminal. It edits a mounted project, writes replies to an output buffer, and shares named tabs with range comments. |
| [`bank-auth/`](bank-auth/) | **A remote Portal server**, not an agent file. Portal is plain HTTP, so any web server that speaks it is an agent a client can talk to; this one is a bank's agent that signs users in mid-conversation, with a better-auth authorization server and a host. It runs as one server at a public URL (through ngrok) for clients to integrate against, and with `bun`, not `aex`. |
| [`codex/`](codex/) | A Portal bridge to Codex App Server with live text, tools, and steering. Run it standalone or pack it as an axe agent that uses the host's model broker. |
| [`painter/`](painter/) | The smallest agent with an image model: an `image` model alias (`art`) beside the text alias, and @5d-tech/agent-core's `generate_image` tool, whose parameters come from the alias's request schema in `rt://info`. It makes pictures from a description and edits uploads; each picture is a session file. |
| [`pi/`](pi/) | The Pi coding harness (`read`, `bash`, `edit`, `write`, compaction) proxied over Portal and packaged as an axe agent, using the axe model broker for tokens and exposing the axe runtime's MCP tools. |
| [`prototype/`](prototype/) | A standalone fixture agent, a model-backed variant, and a command-line Portal client. |
| [`self-modifying-lisp/`](self-modifying-lisp/) | `evo-lisp` compiles new Common Lisp tools and revises its chat handler during a conversation. An SBCL image keeps the compiled functions and Portal history together across restarts. |
| [`resume/`](resume/) | A note taker that compacts its event log and resumes in a fresh server from a checkpoint and subsequent events. |

`chess`, `blender`, `narrator`, `one-file`, `q`, `freehand`, `tally`, `duet`, `cube`, `assistant`, `triage`, `croaker`, `morphy`, `angie`, `welcome`, `mayday`, `chalk/black-board-agent`,
`black-jack`, `fridge-forge`, `appointment-preper`, `the-repercussion-machine`, `horse`, `buffer`, `studio-session`, `self-modifying-lisp`, `pengpt` and `painter` need a build before `aex run` or `aex pack` can use them. Run
`bun run build` in the agent's folder. Use `bun run build:<name>` for
`one-file` and `bun run build:all` for `welcome`.
`black-jack` also needs `npm install` in its `app/` folder first, because its
scene is a Vite app outside the Bun workspace. `fridge-forge` also needs pnpm, for its scene in `app/`; its `build.sh`
builds both. So do `appointment-preper` and `the-repercussion-machine`, whose `bun run build` builds both. `studio-session` also needs ffmpeg, to pack its samples. `pengpt`'s build fetches PenGPT's weights (82 MB) from its release. `self-modifying-lisp` stages two checksum-pinned SBCL runtimes. Frame Foundry stages a slimmed Linux archive, its shared libraries and zstd at build time. Each README has the steps.

The skill for the coding agent that builds an agent (a brief, mockups,
React and Bevy scene scaffolds, a scene bridge, a pre-ship check) is
[`.agents/skills/build-agent`](https://github.com/5d-tech/protocols/blob/main/.agents/skills/build-agent/SKILL.md). The
skills a finished agent ships are in [`.agents/bundle-skills/`](https://github.com/5d-tech/protocols/tree/main/.agents/bundle-skills).

Run `bun run typecheck` and `bun test` inside an agent's folder, or from the
repository root for all of them.

## SDK versions

Every agent pins the SDK packages to one exact version. To move to a new
release, change the versions in every `package.json` that names
`@portal-protocol/core`, `@axe-protocol/core`, `@5d-tech/agent-core`, `@5d-tech/scene-loop` or
`@pic-protocol/core`, run `bun install`, and run the checks. To try an SDK change before
it is published, run `bun run pack:npm` in a packages checkout and point this
repository's `overrides` at the tarballs in its `dist/npm/`, without
committing that.

## Session files

Binary content goes between an agent and a client as session files, never as
base64 in an event (Portal.md, "Files"). `morphy` shows the pattern for an
agent with its own server:

- The server has a file store (`files` option of `createPiAgentServer` or
  `createAgentServer`).
- The agent publishes the bytes with `publishFile` (`morphy/src/images.ts`)
  before the event that uses them.
- The scene declares `fileAccess: ["images/"]` and reads
  `files/images/<id>.<ext>` by relative URL; `scene.onFileAdded` tells it of
  each new file (`morphy/canvas/src/main.ts`).

A scene bundle holds text only. `black-jack` publishes its scene's images,
models and large scripts as session files and names them in the bundle with
pinned `files:` references (`black-jack/src/agent/scene-files.ts`).

In text, a file is `files:<path>`, for example
`![Chart](files:renders/chart.png)`. The skills in
[`.agents/skills/`](https://github.com/5d-tech/protocols/tree/main/.agents/skills) tell an agent's model and a coding
agent the same.
