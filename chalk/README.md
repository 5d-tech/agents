# chalk

Chalk turns SVG into handwriting: each element is drawn stroke by stroke, with a
visible cursor, the way a teacher draws on a board. This folder holds the engine
and the two things built on it.

| Path | What |
|---|---|
| [`black-board-agent/`](black-board-agent/) | Blackboard, an agent whose whole scene is a chalk board. It streams the model's SVG onto the board as it is written, then looks at a picture of the board and fixes it. |
| [`engine/`](engine/) | `@agency/chalk`, the engine as a library: the SVG parser, the ink, the stroke planner and its single-stroke font, the animated board, and the rasterizer that renders a board as a picture. |
| [`skills/chalk/`](skills/chalk/) | The `chalk` skill, for any agent that wants to draw: a board that opens inside the agent's own scene (over its UI, small to full page, or in a place the scene makes for it), or no board at all, with marks pinned to the scene's own elements. It covers the SVG it takes, how to draw well with it, and how to add the board to a scene of any kind. `assets/chalk.js` is built from `engine/`. |

The agent and the skill build from the same engine, so a change to the engine reaches
both. Features are tried in the agent first and go into the skill once they hold up.
Typeset maths, for example, stays in the agent for now.

Each folder is its own package in the Bun workspace (`chalk/*` in the root
`package.json`). Run `bun run build`, `bun test` and `bun run typecheck` inside it.
