# The Repercussion Machine

The Scholar audits worldbuilding: a creator brings lore, and the Scholar asks
"If this is true, what else must become true?" The creator works in a study,
a React scene with the Scholar, two bookshelves and a side chat. Every book
is kept under `STATE_ROOT`, so the library outlasts the conversation.

It is a Pi agent (`entrypoint: bun dist/agent.js`). The behavior is in
Markdown: `SOUL.md` and the skills in `.agents/skills/`. The code only
serves them:

| Path | What it is |
|---|---|
| `src/prompt.ts` | The system prompt: `SOUL.md`, then each skill that is not `metadata.internal`, whole. The routing table in `repercussion-machine` marks the internal ones *(file)*, and the model reads one when it needs it. |
| `src/agent.ts` | `createAxeAgent` with its modules. Pi's tools and `show_scene` paths resolve against this folder, as the skills expect. |
| `src/server.ts` | The entrypoint: session files, the opening prompt (`OPENING.md`), the server. |
| `.agents/skills/the-library/scripts/library.ts` | The library, which the model runs with `bash`. |
| `app/` | The study scene, built into `.agents/skills/study-scene/assets/scene/` ([app/README.md](app/README.md)). |
| `tests/` | The agent over HTTP on a fake model: the opening, the prompt and the tools. |

The agent first ran on agentist, the managed harness that axe no longer has.
`src/prompt.ts` renders the prompt the way agentist did, so the skills did
not change.

## Build, test, run

The scene is outside the Bun workspace and builds with pnpm. Run
`bun install` at the repository root first.

```sh
bun run build      # the scene (pnpm, in app/), then dist/agent.js
bun run test       # the agent; the scene's tests are in app/
bun run typecheck
aex run the-repercussion-machine --chat   # from the repository root
```

`bun run build` writes `dist/` and the scene folder, both ignored. Run it
before `aex run`, `aex pack` or `aex publish`.
