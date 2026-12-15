# black-board-agent

A live blackboard agent: ask it to draw or write, and a visible cursor does it
stroke by stroke, like a Khan Academy lesson. The goal is the most seamless,
lowest-latency drawing agent we can build.

## Layout

| Path | What |
|---|---|
| `agent.json` | Manifest. Custom harness: `entrypoint: bun dist/agent.bundle.js`. Ships `dist/agent.bundle.js` + `dist/board.html`. |
| `src/board/` | This agent's board on top of the chalk engine ([`../engine`](../engine)): `state.ts` (the engine's drawing, rebuilt from the log; undo), `wire.ts` (the board events), `decode.ts` (events read back from the log), `tex.ts` (MathJax, for `tex`), `trace.ts` (a picture traced into chalk strokes). |
| `src/scene/` | The board scene: `main.ts` (bridge: `handleBoardEvent`), `dev.ts` (dev panel: type SVG, Draw / Stream / Instant), `dom.ts` (the page's globals and elements), `timing.ts` (latency readout), `shell.htm`. The canvas and animator are the engine's (`@agency/chalk/canvas/board`). |
| `src/harness/` | The Portal server: `agent.ts` (opening turn installs the board; instant commands; draw, then look and fix), `model.ts` (streaming chat-completions, `draw` / `look` roles), `prompt.ts` (draw and look messages). |
| `SOUL.md`, `SYSTEM.md`, `LOOK.md` | The prompts, inlined into the bundle at build time (LOOK.md is added for looks). |
| `scripts/` | `build.ts` (scene + harness → `dist/`). |
| `dev/shoot.ts` | Headless screenshots of the dev board (samples or saved `.ops` files). |
| `dev/render.ts` | SVG elements → the PNG the model sees when it looks. |
| `dev/eval.ts`, `dev/sheet.ts` | The eval: benchmark cases incl. follow-ups → contact sheet (`evals/<run>/index.html`). |
| `dev/live-check.ts`, `dev/live-e2e.ts` | Live control checks: in the browser (timing mid-stroke) and end to end against the VM. |

## Commands

```sh
bun install            # at the repository root: the Portal SDK comes from the workspace
bun run build          # dist/board.html, dist/board.dev.html, dist/agent.bundle.js
bun run dev:board      # open the board in a browser in dev mode (type SVG, Draw / Stream / Instant)
bun test && bun run typecheck
bun run start          # the harness on :4760
bun run run:local      # build, then aex run (Sonnet 5.5 draws and looks) --web
bun run run:local:fast # the same with DeepSeek V4 Flash drawing, Haiku 5.5 looking
bun run run:eval       # the Sonnet VM on :4761 with no chat (also run:eval:fast, run:eval:haiku), then:
bun dev/eval.ts evals/<run> [baseUrl] [case filter]   # quality + speed + fixes, contact sheet
bun dev/sheet.ts out.png 3 evals/<run>/*.png          # many eval pictures on one sheet
bun dev/trace.ts in.png out.png                       # a picture traced into chalk strokes
bun dev/render.ts board.svg out.png   # what the model sees
bun dev/live-check.ts                 # live controls mid-stroke, after bun run build
```

The `dev/` scripts that open a browser drive the Chrome installed on the
machine, or the one at `$CHROME_PATH`.

## Talking to it while it draws

Instant commands (no model, act mid-stroke; listed in the board's ⓘ button):
`faster`, `slower`, `normal speed`, `text faster`, `shapes slower`, `stop`, `resume`,
`clear`. Any other phrasing goes to the model, which writes control elements
(`<speed value="slower" for="text"/>`, `<stop/>`…) about a second later. Source: `@agency/chalk/commands`.

## How a request is drawn

1. **Draw.** The `default` model (fast, text only) writes plain SVG on a 1600 × 900
   board, one element per line. Each element goes to the board the moment it
   completes, so the first stroke comes as fast as the model's first line.
2. **Look.** When the reply ends, the harness renders the board to a PNG from the
   same strokes the scene draws (`@agency/chalk/raster`, with a coordinate ruler only
   the model sees) and the `vision` model checks it against the request.
3. **Fix.** It answers `<done/>`, or with fixes (redraw by id, erase, add), which
   stream onto the board the same way, so you watch it correct itself. At most two
   looks (`BOARD_LOOKS`). The chalk is still drawing while it looks, so a look
   rarely adds a wait.

```
<!-- plan: walls, roof, door, two windows -->
<rect id="house" x="550" y="420" width="500" height="350"/>
<polygon id="house.roof" points="510,420 800,220 1090,420" stroke="red"/>
<text id="t" x="800" y="840" font-size="48" text-anchor="middle">Home</text>
<tex id="eq" x="800" y="200" font-size="56">E = mc^2</tex>
<path id="cat.tail" d="M 1000 600 C 1100 580 1120 480 1060 440" marker-end="arrow"/>
<erase id="house"/>    (house and every house.* piece)    <clear/>   <say>Done!</say>
```

Supported: circle, ellipse, rect (rx), line, polyline, polygon, path, text, tex;
stroke (chalk palette), fill (hatching), stroke-dasharray, marker-end/start,
stroke-width, transform, font-size, text-anchor. Full reference: `SYSTEM.md`.
