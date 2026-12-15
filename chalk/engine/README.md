# @agency/chalk

The chalk engine: SVG elements in, handwriting out. The Blackboard agent
([`../black-board-agent`](../black-board-agent)) builds on it.

| Module | What |
|---|---|
| `svg` | SVG elements cut out of streaming text as each one completes, and parsed into statements: draw, erase, clear, live controls. |
| `ink` | One element → chalk ops in board pixels: shapes, paths, transforms, dashes, arrowheads, hatched fills, handwriting. `tex` goes through a `TexRenderer` that the caller provides. |
| `drawing` | The board by id: draw or replace, erase with pieces (`house` takes `house.*`), clear. Each statement returns what changed. |
| `strokes` | The stroke planner: ops → the cursor's strokes and timing, with the single-stroke font (`font.json`). |
| `surface` | What the chalk is drawn on: a black, green or white board, or clear (no background, over the scene's page), and the inks each one shows. |
| `anchor` | Marks pinned to page elements on a clear surface (`target="#email"`): the shape drawn around an element's box, and where a mark's origin is. |
| `canvas/board` | Browser only: the board on a canvas (redrawn sharply on resize) and the animator that plays strokes with a visible cursor, live speeds, pause and resume. |
| `raster` | The board as a PNG drawn from the same strokes, with an optional grid. No browser, no native code. |
| `canvas/player` | Board changes (a draw, an erase, a live control) → the animator's steps, live or instantly on replay. Every board on screen draws through it. |
| `embed/` | The board component behind `window.Chalk`: one board per page, shown in an overlay over the scene (small, large, full; frameless over the whole page when clear) or in an element the scene gives it. It moves pinned marks with their elements. Built into the chalk skill's `assets/chalk.js`. |
| `ops`, `commands`, `json`, `num` | The low-level op language and live controls, the instant chat commands (`faster`, `stop`…), readers for untrusted JSON, and number helpers. |

The board is 1600 × 900 board pixels, with the origin at top left and y pointing
down. A view scales it to fit. A clear surface instead counts in the CSS pixels
of the area it covers.

Import a module by its path: `@agency/chalk/ink`, `@agency/chalk/canvas/board`.

```sh
bun test && bun run typecheck
bun run build              # src/embed → ../skills/chalk/assets/chalk.js (a test checks it is current)
bun dev/embed-check.ts out # the component in Chrome (installed, or $CHROME_PATH), on dev/demo/*.html, with screenshots
bun run font               # vendor/fonts/EMSReadability.svg → src/font.json
```

The single-stroke font is "EMS Readability" by Sheldon B. Michaels, under the SIL Open
Font License 1.1; see [`vendor/fonts/NOTICE.md`](vendor/fonts/NOTICE.md).
