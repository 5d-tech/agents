# Drive Codex App Server over Portal

This example starts a local Codex App Server over stdio and translates its
JSON-RPC messages into Portal events. One App Server process serves the
bridge's threads across turns. It streams text deltas and tool events, accepts
steering during a turn, and interrupts the Codex turn when a client cancels.
The bridge serves both `/portal.v1` and the AgentRPC alias `/agentrpc.v1`.

## Build and run an axe bundle

From the repository root, after `bun install`:

```sh
bun --filter @agency/codex-example build
bun --filter aex-cli build
node cli/dist/aex.mjs pack codex -o codex/dist/codex.axe
node cli/dist/aex.mjs check codex/dist/codex.axe
node cli/dist/aex.mjs run codex/dist/codex.axe
```

The build verifies and stages Codex CLI 0.172.0 for Linux x64 and arm64. To
build offline, set `CODEX_ARCHIVE_DIR` to a directory containing the official
`codex-0.172.0-linux-x64.tgz` and `codex-0.172.0-linux-arm64.tgz` npm archives.

In an axe run, the bridge binds the runtime's `HOST` and `PORT`, stores Codex
history under `STATE_ROOT/codex`, and uses the mounted project when launched
with `--workspace <dir>`. The bundle sends
`PIC_AUTH_TOKEN` only to the broker at `PIC_TOKENS_URL`. Use `aex setup` for
local providers or `aex login` and `--pic agency` for Agency. For inference
alone, pass `--api-url` and `--model` for a Chat
Completions-compatible endpoint. The bundled Codex process uses a private
loopback Responses adapter, so it starts without a Codex login or an OpenAI
API key. This adapter supports streaming text and tool calls.

## Run the standalone bridge

From the repository root, run `bun install` and make sure a recent Codex CLI
is on your PATH and signed in. The example was verified with Codex CLI 0.172.0.

```sh
# Terminal 1
bun codex/agent.ts
```

The bridge listens on `127.0.0.1:4749` and uses the current directory as the
workspace. Pass `--cd <dir>` to choose a different workspace or `--port <port>`
to change the listener. Codex defaults to a read-only sandbox. Pass
`--sandbox workspace-write` to let it edit the workspace.

```sh
# Terminal 2
bun --filter aex-cli build
node cli/dist/aex.mjs chat http://127.0.0.1:4749
```

Ask Codex to inspect the repository. While a turn is active, type
`/steer Focus on the Portal SDK` to redirect it, or press Esc to interrupt.
Enter on an ordinary draft queues a follow-up. Use `/tool N` to inspect a call.

## Resume a saved thread over AgentRPC

```sh
base=http://127.0.0.1:4749/agentrpc.v1
session="$(mktemp -d)/session.json"
bun prototype/client.ts "$base" chat "Find the Portal spec and give me its path." --session "$session"
bun prototype/client.ts "$base" chat "Summarize the protocol root section of that spec." --session "$session"
```

Restart the bridge between commands to test recovery. The Portal log saves
the Codex thread ID and Codex keeps the thread history on disk. Resume uses
the same Codex home. Portal forks share the underlying Codex thread, which
can run only one turn at a time.

## Approve commands interactively

Start the bridge with `--approvals` to use Codex's on-request approval
policy. The bridge forwards command and file approvals as Portal requests.
Use the prototype client with `--confirm` to see the proposed action and
type `accept` or `decline` when Codex requests approval.

```sh
bun prototype/client.ts http://127.0.0.1:4749 chat "Inspect this workspace." --confirm
```

Pass `--token <bearer>` on the bridge and the prototype client to require
authentication on session routes. Use trusted local clients, since session
access lets the client drive your Codex installation.

[Codex App Server protocol](https://learn.chatgpt.com/docs/app-server)
