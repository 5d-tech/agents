# Fridge-Forge

Big Mama turns what is in your fridge into dinner, in her animated kitchen.
The person says what they have and how long they can cook; she takes the
order, cooks in the kitchen scene, and writes the recipe into a cookbook,
with a real photo of the dish.

Fridge-Forge is a Pi agent with its own Portal harness
(`entrypoint: bun dist/agent.js`), so that it can use **two models at once**:

| Lane | Model alias | What it does |
| --- | --- | --- |
| Opening | none | Installs the kitchen scene, posts the first order ticket and says hello. No model call, so the first screen is instant. |
| Main (`harness/src/session.ts`) | `default` | A Pi agent session: every message, the `order` and `dish` updates, the short reply. Tools: `update_scene` (kitchen-only, accepts object or JSON-string data), `scene_view`, and the runtime's own tools (web search, memory). Pi's coding tools are off; reasoning effort is low. |
| Fast (`harness/src/gossip.ts`) | `fast` (optional; falls back to `default`) | Plain harness code, not an agent loop. One cached news search plus one short completion per line. Pushes `gossip` lines into the scene **while the main lane works** (from 4 s into a turn, up to 3 lines), and answers the scene's idle `gossip` input without the main model. |
| Photos (`harness/src/dishPhoto.ts`) | `eyes` (optional) | Finds an openly licensed photo of each finished dish on Openverse; a vision model picks the one that shows the dish. When none does, it takes the closest (something similar, or what goes into it), and the cookbook page says it is not the actual dish. Without a vision model, the best-scored photo wins. No photo found: the page has none. |

The aliases are declared in `agent.json` under `runtime.model`.

## Session files

The agent sends no binary content in events (Portal.md, "Files"):

- When the opening installs the scene, it publishes two binaries as session
  files: the kitchen picture, and Rive's runtime gzipped
  (`kitchen/rive.wasm.gz`, 0.9 MB instead of 2.3 MB). A scene host gzips
  text but not wasm, so the scene fetches it from `files/kitchen/` and
  unpacks it itself. The scene's JS and CSS are inside its `index.html`
  (about 610 KB, sent inline in the `setScene`, under the 1 MiB that a
  bundle may carry), so the browser loads the scene in two rounds of
  requests, not three. On Agency each session file is one `agrt files
  publish`, one at a time, before the `setScene` that names it, and every
  scene request is fetched fresh, so fewer and smaller files are what make
  the kitchen appear sooner. The scene marks `chef-ready` in the browser's
  Performance panel when she first shows.
- The greeting goes out before the scene, so the chat answers at once.
- Each dish photo is published as `photos/<id>.jpg` before the `dish`
  update that names it. The scene declares `fileAccess: ["photos/",
  "kitchen/"]` and loads the photo at `files/photos/<id>.jpg`.
- The server's file store is `FilesRootStore` over the host's `FILES_ROOT`,
  publishing each file with `agrt files publish`; on a local run without
  one, a folder in the temp directory.

## Files

```
agent.json, SOUL.md, SYSTEM.md, icon.png   the bundle
.agents/skills/      fridge-forge-scene (the kitchen's contract, read by the
                     main lane) and kitchen-gossip (read by the fast lane)
app/                 the kitchen scene: React and Rive, built into scene/kitchen
                     and scene/rive.wasm.gz
harness/src/         server.ts (entry), fridge-forge.ts (the Portal server),
                     session.ts, gossip.ts, dishPhoto.ts, prompt.ts, paths.ts
harness/tests/       the built harness against a fake broker, runtime and Openverse
scripts/             build-agent.ts: bundles the harness with Pi's image resizer
```

The instructions stay as Markdown in the bundle: the main lane reads
`SOUL.md`, `SYSTEM.md` and the `fridge-forge-scene` skill; the fast lane reads
`SOUL.md` and the `kitchen-gossip` skill.

## Build, test, run

The scene in `app/` is outside the Bun workspace and builds with pnpm. Run
`bun install` at the repository root first.

```sh
./build.sh                 # scene + harness + tests
bun run typecheck
bun test harness           # builds its own harness copy; uses scene/ if built
aex run . --chat           # try it
```

`./build.sh` writes `scene/` and `dist/` (both ignored). Run it before
`aex run`, `aex pack` or `aex publish`. The harness logs timings and outcomes
to stderr (`fridge-forge: …`), never prompts, text or credentials.
