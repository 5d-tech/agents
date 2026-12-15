# Croaker

An agent that is a character: Croaker, a blobby green frog drawn with
three.js in a live 3D scene beside the chat. The person tells him what to
do, pokes him, or drives him from the scene's panel; the model answers with
a short **performance** (a list of steps) and the scene plays it.

Croaker is a scene app on `@5d-tech/scene-loop`
(`axe/packages/scene-loop`): state, views and events, with code answering
the scene and the model called only for what needs judgment. Read the
build-agent skill's `scene-app.md` for the model.

## Layout

```
agent.json            manifest: entrypoint "bun dist/agent.js", files allowlist
icon.png
src/
  app.ts              the app: state, the pose view, the events, the turns
  main.ts             entry point: reads three.js, serveApp, Bun.serve
  protocol.ts         the steps the scene can play, their checks, the pose they leave
  prompt.ts           the system prompt = the contract with the scene
  scene.html          the scene: the character, the island, the step player, the panel
vendor/three.iife.min.js  three.js 0.186.1 + OrbitControls as one classic script (vendor/README.md)
tests/                testApp from @5d-tech/scene-loop/testing, with a scripted model
dist/agent.js         BUILD OUTPUT (gitignored)
```

## How it works

| Input | Who answers | What happens |
|---|---|---|
| The scene opens (`ready`) | code | the first time, returns the hello performance |
| A panel button, a key, the color picker, the hat menu (`perform`) | code | checks the steps, moves the pose, cues the scene to play them |
| A chat message | the model | a turn; it calls `perform` and answers in the chat |
| A poke on the character (`poke`) | the model | a turn on `*pokes your <part>*` |

- **The pose** (color, hat, mood, where he stands) is each chat's session
  state. The `pose` view gives it to the scene, which applies it at once
  when it opens, and to the model, in a few words, at every turn.
- **A performance** is at most 12 steps: `animate` (wave, jump, hop, dance,
  spin, flip, nod, shake, wiggle, sleep), `mood` (7 faces), `say` (a speech
  bubble), `walk` (x, z in -1..1), `look`, `color`, `hat` (5 hats), `wait`.
  `protocol.ts` drops unknown steps and clamps every number. Every
  performance, the model's and the panel's, goes through the one `perform`
  event, so the pose and what the model knows never drift from the scene.
- **The scene plays steps in order** from one queue. A performance arrives
  as the `perform` cue: live, never replayed.
- **three.js** (about 590 KB) is an asset of the scene (`assets` in
  `app.ts`), so the scene is a bundle. Before it installs the scene, the
  kit publishes three.js once to the chat as `scene/three.iife.min.js`.
  The bundle names that exact version, and the document loads it with
  `<script src="three.iife.min.js">`. The host serves it from its own copy,
  so the scene draws Croaker in the chat's pose as soon as it opens, even
  while the agent is still starting. Only the hello waits for `ready`.
- **The runtime's tools** (`turns.runtime`): the model can call
  `show_tools` and `use_tool` to look things up, when the run has a
  runtime.
- **A shell** (`turns.shell`, in a sandbox): for "dance every ten seconds",
  the model writes one command that prints `perform` events, and the loop
  plays them.
- **Voice** (off by default; a browser speaks only after a click in the
  frame) reads each bubble aloud with the browser's `speechSynthesis`.

Limits: the pose is session state in memory, so a restarted agent greets
the chat again in the default pose. The model sees the pose, not the steps
the panel played.

## Run it

In a clone, run `bun install` at the repository root first. In the kit,
run `bun install` in `croaker`. From `croaker`, build and
start the agent with your selected PIC profile.

```sh
bun run build                 # writes dist/agent.js
aex run .
```

Use `aex login` for Agency or `aex setup` to connect your own providers.
For a one-time override, run `aex run . --pic personal` with a saved profile
named `personal`. Press Ctrl+] to open the scene. If Chromium is missing, run
`aex scenes install` and retry. You can also launch the web client with
`aex run . --web`.

For standalone development, set `OPENROUTER_API_KEY` and run `bun run start`.
That starts the agent on port 8080 without a sandbox.

The default model is a fast one: a performance is a few small choices, and
the person waits for each reply.
