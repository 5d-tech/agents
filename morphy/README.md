# morphy

morphy is an experiment in maximalist generative UI: a Pi agent
(`@earendil-works/pi-coding-agent`) that answers almost everything with an
interface. Every session opens with morphy's canvas, a scene the person
approves once. From then on morphy draws screens on it, patches them, and
reads what the person clicks and types there.

| File | What it does |
|---|---|
| `canvas/` | The canvas: a shell (title bar with screen history, stage, conversation rail), a design system, and components (`m-chart`, `m-table`, `m-tabs`, `m-choice`, `m-stat`, `m-progress`, `m-code`). Built into one document, `dist/canvas.html`. |
| `src/ui-ops.ts` | The canvas protocol: the operations morphy sends (`screen`, `text`, `attr`, `fill`, `replace`, `append`, `prepend`, `remove`, `toast`, `snapshot`), read and applied the same way in the browser and on the server. |
| `src/canvas.ts` | Installs the canvas, the `screen`, `patch`, `toast` and `open_canvas` tools, the screen outline added to each request, and how canvas input reads to the model. |
| `src/screen.ts` | The server's copy of the screen, and its outline. |
| `src/images.ts` | Images for the canvas: `find_images`, and the photos fetched and sent with each change. |
| `src/libraries.ts` | Libraries for canvas scripts (three.js), sent the first time a change uses one. |
| `canvas/libraries/` | The libraries, built into `dist/libraries/`. |
| `src/agent.ts` | How morphy's Pi session is set up: what it may discover, its model, the runtime's tools, the canvas. |
| `src/morphy.ts` | The Portal server: opens each session with the canvas. |
| `src/server.ts` | The entrypoint. |
| `src/designer.ts` | The designer: writes a screen from the model's brief, on the `design` model alias. |
| `SYSTEM.md` | The model's instructions: answer with the canvas, how to work, how to brief the designer. |
| `DESIGN.md` | The designer's instructions: the patterns, the markup reference, images, links and scripts. |

The rest comes from two packages in this repository:

- [`@portal-protocol/core/pi`](https://github.com/5d-tech/packages/tree/main/packages/portal-protocol/src/pi) serves a Pi agent over
  Portal: turns, steering, events, usage, sessions rebuilt from the log,
  the opening turn, and scene input.
- [`@5d-tech/agent-core/pi`](https://github.com/5d-tech/packages/tree/main/packages/agent-core) connects Pi to the
  PIC APIs: the model broker as a Pi model provider, and the runtime's tools
  (RT) as a Pi MCP server.

## The canvas

- **One scene per session.** The canvas is installed in the opening turn,
  before the person types, with no model call. The person approves it once.
  morphy changes it with `ui` custom events. A chat keeps the canvas it was
  installed with, so a chat begun on an older morphy has an older canvas:
  at the first change after an update, morphy installs the current canvas
  in its place (the person approves it again) and draws the screen on it
  again, with its images and libraries. A hash of the canvas document is
  its version.
- **The designer.** The model does not write screens. It sends a brief to
  `draw` (what to make, what the person said, what its tools found), and
  a second model, the `design` alias (anthropic/claude-haiku-5.5, which
  writes markup quickly), writes the screen from `DESIGN.md`. `draw`
  returns at once, so the model replies in the chat while the designer
  writes; the turn ends once the screen is on the canvas. The designer's
  answer streams: the screen so far, cut at its last complete tag, goes
  onto the canvas as `part` operations (at most one per 600 ms and 800
  bytes) and the canvas adds only the new nodes. Scripts run and
  components (`m-*`) appear only once they are complete. A change to the
  screen is a `draw` too: the designer starts from the current screen and
  can answer with only the elements that change (`{"change":true}`), each
  replacing the element with its id; sections, lists, rows and other
  regions get ids (`section-1`, `li-4`) so it can. A failed drawing is told
  to the model, which answers once more. One `draw` per turn. The model
  still makes small changes itself with `patch` and `toast`, and thinks at
  `minimal` effort since it only talks, searches and briefs. Without model
  access for `design`, the model gets `screen` and writes screens itself.
- **Design.** Every screen names a pattern (immersive, editorial,
  dashboard, matrix, gallery, decision, steps, timeline, poster, split,
  custom), and can set a mood (a palette and typefaces: paper, ink, night,
  forest, sunset, mono; screens are light unless the person asks for dark) and a layout (column, wide, narrow, full). The tool
  points out a pattern used twice in a row. The design system has
  compositions beyond cards (bands, overlays, columns, timelines, steps,
  masonry, bento grids, tiles, comparison tables) and display type.
- **Escape hatch.** Layout `bare` gives a screen the whole stage without the
  design system's styles: the model writes its own HTML, CSS and scripts.
- **Scripts.** The scene is already a sandbox, so the canvas runs the
  model's scripts as they are. A script loads three.js with
  `await morphy.use("three")`; morphy sends a library to a conversation the
  first time it is used. `morphy.loop` runs an animation until its element
  leaves the page, and `morphy.action` sends an action. Scripts wait while a
  reopened conversation replays; an error shows a banner with a "Fix it"
  button. When a new screen replaces the stage, the canvas removes the
  listeners the scripts added outside the stage (`window`, `document`, the
  body, media queries) and the `on…` handlers they set there, disconnects
  their observers, and cancels their timers and animation frames
  (`canvas/src/screen-scope.ts`), so an earlier screen's code cannot run, or
  fail, on a later one. The orb puts back its canvas and its touch target if
  a script removes them.
- **Patches.** `screen` draws a new screen; `patch` changes elements by id,
  down to one element's text (`text`) or one attribute (`attr`, which also
  sets what a form control shows). The server keeps a copy of the screen and
  tries every change on it first: a patch to an id that does not exist is
  refused before it is sent. Every 25 operations, morphy also sends the whole
  screen, so reopening a session replays less; the live canvas skips it, as
  it shows that screen already.
- **Reasoning effort.** With the designer, each model request asks for
  `minimal` effort (Gemini refuses `none` when tools are sent). Without it, each asks for `medium`, and one that follows
  only successful patches and toasts asks for `low`, so the model does not
  think at length after each small change.
- **The outline.** Each model request ends with a short outline of the
  current screen (`<canvas_screen>`: its title, and each element with an id).
  It is added by a Pi extension and never stored, so it is always current,
  and the model can patch by id after compaction.
- **Input.** The person types in the chat app's own composer, below the
  scene. Text sent by a `data-say` button reaches the model as the person's
  own words. A `data-action` button reaches it as "The person used `name` on the
  canvas", with its value and the named fields around it. `data-say` buttons
  send text as if typed. Sorting, filtering, tabs and selection run in the
  canvas without a turn.
- **Links.** An `https` or `mailto` link, in a screen or a chat reply, opens
  in a new tab after the person agrees in the chat app (`scene.openLink`).
  The canvas sends the request itself (`canvas/src/links.ts`), so it can say
  why a link did not open, and it stops asking after the app blocks links.
  A link the app cannot open (a relative path, `http:`) is refused on the
  canvas; in a chat reply it becomes plain text. Scripts use `morphy.open`.
- **Working state.** The title bar shows when morphy is working, and which
  tool it is running. A button pressed meanwhile is queued and sent when
  morphy is free.
- **Images.** The canvas loads nothing from the network, so an `<img>` with
  a web URL would stay empty. Before a change is sent, morphy fetches each
  image in it (at most 1.5 MB, 10 seconds) and publishes the bytes as a
  session file, `images/<id>.<ext>` (`src/images.ts`). The canvas declares
  `fileAccess: ["images/"]`, and the `<img>` reads `files/images/<id>.<ext>`
  relative to the canvas. No image bytes go into the event log. Each image
  is published once per session, also across a canvas upgrade. An image
  that cannot be fetched is hidden, and the tool tells the model; one whose
  file does not load is hidden too, and loaded again when the host forwards
  a `fileAdded` for its file. `find_images` searches
  Openverse for openly licensed photos, several queries at once, and
  returns their credits, so the model never has to guess a URL. An image
  that failed is not fetched again in the same drawing.
- **Memory.** One memory of every chat that shares the state folder, in
  `$STATE_ROOT/morphy/memory` (`src/memory/`, plan in
  `plans/2026-10-08-morphy-memory.md`). On a host that keeps state per
  chat (every new Agency chat), that is one chat; moving the cross-chat
  part to RT memory waits for a way to list memories (5D-782). Each turn becomes an entry; the
  `summary` model alias (deepseek/deepseek-v4.1-flash) writes a 512-byte
  line for it and merges old lines in pairs, oldest first. Each request
  starts with a 64–128 KB view that covers everything, then the chat's
  latest turns word for word; `zoom` opens a line back up. Pi's compaction
  is off. Every file is written once, so two chats at once never write the
  same path. Every 20 turns a Portal checkpoint keeps the canvas's state,
  so a long chat is rebuilt, or resumed from a cut seed, without its whole
  log. The markup of drawn screens is left out of every request
  (`src/context.ts`) and of the log's tool input.
- **Saved screens.** Every screen is saved under its title in
  `$STATE_ROOT/morphy/screens`, and saved again after each patch
  (`src/saved.ts`). The runtime keeps that folder for the person, so a new
  chat's welcome page lists their recent screens, and `saved_screens` and
  `open_screen` bring one back. Images keep their URL in `data-src`, so a
  reopened screen fetches them again.
- **Field values.** What the person types and ticks on a screen goes out
  as `state` input a second after the last change, or at once before an
  action (`src/fields.ts`). morphy saves it without the model
  (`ownInput` in `src/morphy.ts`): the values go into its copy of the
  screen and the saved screen, and the turn records one `save_state` tool
  call. The outline lists them for the model. The input's echo stays in
  the log, so the canvas puts the values back after replay. A field is
  matched by id, else by its place and kind; password fields are not kept.
- **Without the canvas.** If the person declines it, morphy answers in the
  chat with `show_html` cards, and `open_canvas` installs it again on request.

## How it uses the runtime

- **Model.** In a sandbox, requests go to the broker and name the `default`
  alias, and the broker serves whatever model the launch pinned. The
  context window and output limit come from `rt://info`. With `aex run
  --api-url`, morphy sends `TOKENS_MODEL`. On a laptop with
  `OPENROUTER_API_KEY` set, it calls OpenRouter with `TOKENS_MODEL`, or with
  the first `recommended` model in `agent.json`. Without `rt://info` it
  assumes a 128k window.
- **Sessions.** The card says `hydration: "events"`. Each Portal session
  keeps a Pi session in memory. If the process does not hold a session, for
  example after a restart, morphy rebuilds the Pi session from the turns in
  the log.
- **Compaction.** Pi's defaults apply. Pi summarizes older turns when the
  context is within 16k tokens of the window, and keeps the most recent 20k.
  morphy shows a notice while it runs.
- **MCP.** Pi's MCP extension sees the runtime as the server `rt`. Its
  transport (`runtime-mcp.ts`) does not speak MCP itself: it answers Pi's
  handshake, and sends `tools/list` and `tools/call` to @5d-tech/agent-core's
  `RuntimeTools`, which speaks the runtime's stateless profile. @5d-tech/agent-core
  leaves out tools the runtime reserves for the harness, such as
  `compact_context`. Runtime tools such as `memory_search` and `web_search`
  are declared to the model directly. Connector tools (`mcp_3p_*`) are
  deferred behind Pi's `tool_search`.
- **Reminders.** `agent.json` requests `schedule: ["resume"]`, so a host
  that grants it lists `schedule_resume`, `list_scheduled_resumes` and
  `cancel_scheduled_resume` (RuntimeMCP.md, "Scheduled resumes"). The grant
  is chosen at launch and cannot be requested during a chat, so a chat
  launched without it has no reminder tools. No morphy code declares the
  tools: Pi declares whatever `tools/list` returns, and `SYSTEM.md` names
  them for the model. A reminder arrives as a
  prompt with a `trigger` sender, which the Pi server does not pass to the
  model, so `SYSTEM.md` tells the model to recognize the first line Agency
  puts on a scheduled prompt (`[Scheduled resume run, …]`). Pi has no
  `skip_turn`, so every reminder turn ends with a reply.
- **Approvals.** When a call needs the owner's approval, the model gets a
  tool error telling the user to approve it in the host's app (@5d-tech/agent-core's
  text names Agency today). @5d-tech/agent-core keeps the
  approval's state, and the same call made again redeems it.
- **Timing.** Each turn logs where its time goes, in lines that start with
  `morphy timing:` (`src/timing.ts`): each model request (sent, thinking,
  text, each tool call written, tokens in and out), each tool run, each
  image fetch, and a breakdown when the turn ends. Under `aex run` they are
  in the sandbox's `logs/exec.log`.

- **Skills.** morphy ships its own
  [`cards` skill](.agents/skills/cards/SKILL.md),
  not the repository's generic
  [`scenes` skill](https://github.com/5d-tech/protocols/blob/main/bundle-skills/scenes/SKILL.md). morphy removes
  `show_scene`, `update_scene` and `remove_scene` (a new scene would replace
  the canvas), and the generic skill tells the model to call them. A model
  that did so got "Tool show_scene not found" and told the person that
  scenes were not available. The `cards` skill covers `show_html` and says
  that the canvas is morphy's scene. Builds before 0.6.2 copied the generic
  skill to `.agents/skills/scenes/`; delete that folder if your checkout
  still has it, or `aex pack` ships it.

## Build and run

```sh
cd morphy
bun run build                     # dist/canvas.html, dist/agent.js and Photon's wasm
cd ../..
aex run morphy --chat    # opens the index's web app (Agency by default), which shows the canvas
```

In a Kitty graphics terminal, `aex run morphy` also shows
the canvas. Press Ctrl+] to switch between chat and the scene. If Chromium
is missing, run `aex scenes install` and retry.

`agent.json` ships `SYSTEM.md`, `dist/`, `.agents/` and `skills/`. Run
`bun run build` before `aex pack` or `aex run`. Add skills under
`.agents/skills/` or `skills/`. morphy loads only its own skills, and never
the ones in the user's home or the working directory.

## Check

```sh
bun run typecheck
bun test
```

- `tests/morphy.test.ts` runs morphy end to end over HTTP against a fake
  model broker and a fake runtime: the runtime tools and approvals, and the
  canvas (installation, `screen` and `patch`, a refused patch, canvas input,
  the outline, a rebuilt session, images and `find_images`, and saved
  screens shared by sessions with one state folder).
- `tests/saved.test.ts` checks the saved-screen store, and
  `tests/fields.test.ts` how field values find their fields.
- `tests/canvas.test.ts` runs the canvas in a simulated browser (happy-dom):
  ui operations, cleaning, components, the rail, actions with fields, and
  queued input, and images that do not load.

## Known gaps

- With `FILES_ROOT` (or `ARTIFACTS_ROOT`) set, `src/server.ts` writes the
  canvas's images there with @5d-tech/agent-core's `FilesRootStore` and gives each one to
  the host with its publish command (`agrt files publish`, axe/specs/agency.md
  "Session files") before the `fileAdded`. A local run has no files folder;
  the images are then in a `DiskFileStore` in the temp folder and do not
  leave that machine.
- With a files folder, the model has `publish_file` (from
  `@portal-protocol/core/pi`), so a file it writes into `FILES_ROOT` is announced
  before a message names it, and the file notes of a prompt give local paths
  (`FilesRootStore.localPath`). Morphy also follows the host's publish spool
  (`followPublishSpool` from `@5d-tech/agent-core`, with the `PiAgentServer`), so
  a file that the host's watcher publishes from `FILES_ROOT` gets its
  `fileAdded` too, though only after the watcher runs: a message that names
  such a file before then shows a broken reference.

- Turns that draw a big screen take 25–35 seconds, and the model usually
  draws it in one `screen` call instead of a skeleton first, so the person
  waits with nothing to see.
- The guest image has no `python3`; the model finds that out by trying.

- MCP tools are listed once, when a session starts. A grant approved during
  a chat appears only in a new session. Pi has no hook to list tools again
  each turn, and RuntimeMCP.md asks for that.
- The `bash` tool passes its whole environment to child processes,
  including `PIC_AUTH_TOKEN` and its compatibility alias.
- Rebuilding from the log drops Pi's compaction summary. A long session
  rebuilt after a restart is compacted again on its next turn.
- Pi's default prompt points to Pi's docs in `node_modules`. The bundle does
  not include those docs.
- `rt://info` is read once, when the process starts. A model limit that
  changes during a run is not picked up.
