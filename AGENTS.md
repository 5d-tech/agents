# Context for coding agents

This repository holds agents built on the Portal and axe protocols, one
folder each: the examples, and Agency's own agents (`angie`, `welcome`).
[README.md](README.md) lists them. `CLAUDE.md` is a link to this file.
`angie/`, `croaker/` and `welcome/` have their own `AGENTS.md`, which adds to
this one and wins where they differ.

The protocols, their specs, the `aex` CLI and the `build-agent` skill are in
[5d-tech/protocols](https://github.com/5d-tech/protocols). The SDKs
(`@portal-protocol/core`, `@axe-protocol/core`, `@5d-tech/agent-core`, `@5d-tech/scene-loop`,
`@pic-protocol/core`) are in [5d-tech/packages](https://github.com/5d-tech/packages)
and come from npm here. A bug in an SDK is fixed there, not patched here.

## Other folders

- `tools/scene-host/`: a local page that hosts a scene, for `bun run dev` in
  the scene-loop agents.
- `tools/scripted-model.ts`: a fake model broker for tests.
- `scripts/`: the anti-slop gate.

## Words

- **Agent file**: the packed agent, a zip with the extension `.axe`.
- **Bundle folder**: the folder of an agent that `aex pack` packs (for
  example `angie/bundle/`).
- **The person**: whoever you are working for. Use it in docs and comments
  instead of "the user".

## Commands and checks

Run from the repository root:

```
bun run format        # Biome writes fixes, then the anti-slop gate runs
bun run typecheck
bun run test
```

**Done means** `format` and `typecheck` pass and the tests of the agent you
changed pass. Say which checks you ran.

## This repository is public

Anyone can read everything pushed here: code, comments, docs and tests, and
also branch names, commit messages, pull request titles and descriptions, and
review replies. Deleting something later doesn't take it back.

- Don't name private repositories, their paths or their code.
- Don't use internal ticket numbers (Linear issue IDs) or links to internal
  trackers, chat or documents, in a branch name either.
- Describe a change by what it does in this repository. When it was made for a
  private project, leave that reason out.

## Conventions

- **Never put contributor docs inside a bundle folder.** `promptFiles` in
  `@5d-tech/agent-core/pi` loads a bundle's `AGENTS.md` as the agent's system prompt,
  and `aex pack` ships every file the `files` allowlist admits. Keep notes
  for coding agents beside the bundle folder, as `angie/AGENTS.md` sits
  beside `angie/bundle/`.
- **Every agent has an `entrypoint`** in its `agent.json`.
- **One SDK version.** Every agent pins the same exact SDK versions; see
  "SDK versions" in the README.
