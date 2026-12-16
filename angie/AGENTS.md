# Angie on the Pi framework

Angie is Agency's general assistant. This folder runs her on
`@5d-tech/agent-core/pi` (`createAxeAgent`) with every module on. It is PR 8 of
[the framework plan](https://github.com/5d-tech/protocols/blob/main/plans/2026-11-01-agency-agent-framework.md). She
used to run on agentist, Agency's managed harness, which axe no longer has:
every agent file now brings its own entrypoint.

These notes are for coding agents and contributors. They stay out of
`bundle/`: the agent file ships every file the `files` allowlist admits.

## Layout

| Path | What it is |
|---|---|
| `bundle/` | The agent file's contents. `aex pack angie/bundle` packs it. |
| `bundle/agent.json` | The manifest: today's Angie's grants, with `network: "*"` for `web_fetch`, and `entrypoint` and `env.requires` for Bun. |
| `bundle/SOUL.md`, `bundle/SYSTEM.md` | Who she is and how she works, ported from silver. `promptFiles` joins them, SOUL first. |
| `bundle/OPENING.md` | The prompt she answers to open each new session (the old harness's `messageFirst.prompt`). |
| `bundle/dist/`, `bundle/skills/` | Built by `bun run build`; not in git. `skills/scenes` is a copy of `bundle-skills/scenes`; the rest are copies of `skills/`. |
| `skills/` | Angie's own skills, copied into the bundle by the build. `cards` holds when she draws a card, how it looks and her palette; SYSTEM.md keeps a short trigger that names it. |
| `src/angie.ts` | The assembly: the modules, in order. |
| `src/server.ts` | The entrypoint: reads the bundle, the session files, the publish spool. |
| `tests/` | The assembly over HTTP on a scripted model and a fake runtime, and the conformance suite. |

## Build and run

```sh
cd angie
bun run build       # bundle/dist/agent.js and bundle/skills/
bun test
aex run bundle --grants shared
```

`bun src/server.ts` runs her from source; it finds `bundle/` beside `src/`.

## What differs from the Angie that ran on agentist

- **Tool names.** Pi's MCP client names the runtime's tools
  `mcp__rt__<tool>` (RuntimeMCP.md, "Tool names in a client"), and Pi's file
  tools are `read`, `write` and `edit`. SYSTEM.md and the check-in prompt in
  `agent.json` use these names.
- **Connectors** wait behind `tool_search` instead of being declared in every
  request.
- **Approvals.** A gated call ends the turn with a pending result; the
  outcome comes in a new turn once the owner decides (the `runtimeTools()`
  module). agentist's `confirmation_required` is gone from the prompt.
- **Workspace.** Her working directory is `STATE_ROOT`, not the bundle
  root: the host restores it before she starts and saves it after each
  turn, so what she builds outlives the sandbox, and her bundle stays as
  packed. On Agency a chat has its own state (`rt://info` scope `chat`);
  only chats from before per-chat state share one per person and agent.
  `context()` names the workspace and both folders in a Workspace section,
  in the words that fit the scope. A local run without `STATE_ROOT` works
  in the bundle root. Pi's file tools are not confined to the workspace, so
  SYSTEM.md no longer says they are, and its opening no longer says the
  event log is the only state kept between turns.
- **Memory recall** runs before every turn but her own continuations. It
  searches with the prompt's text, except for the opening and the 9:00
  check-in: their prompts are the same long text every time, so they search
  with a standing query (what the person is working on, what she promised,
  what is coming up). See `recallQuery` in @5d-tech/agent-core.
- **`network: "*"`.** `web_fetch` reaches any public host, so the manifest
  says so. agentist's Angie declared nothing (`"none"`).
- **Compaction** is Pi's own, on real token counts, kept in the log as an
  Portal checkpoint (`compaction()`).
- **`decide`** is present when `rt://info` names an available `systemone`
  alias. Angie's manifest declares none, as today.

The product decisions behind the prompts are in silver's
`apps/angie-v2/AGENTS.md`; keep them when you edit the prompt files here.
