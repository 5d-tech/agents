# Self-Modifying Lisp

Teach `evo-lisp` a shortcut in chat, then read the Lisp it wrote. The initial
handler sends prompts to the model. During a turn the model can register a
named tool or replace the handler with a Common Lisp function. The bridge
tests each proposed function against an example in a separate SBCL process
before installing it. A learned tool is available on the next model request,
even in the same turn. A revised chat handler takes effect on the next turn.

## Build and run

From the repository root, install the [workspace tools and aex](https://github.com/5d-tech/protocols/blob/main/INSTALL.md),
then run the following commands. The build uses Bun, `ar` and `tar` to stage
checksum-pinned SBCL runtimes for Linux amd64 and arm64. For an offline build,
set `SBCL_DEB_DIR` to a directory containing `sbcl_2.2.9-1_amd64.deb` and
`sbcl_2.2.9-1_arm64.deb`.

```sh
cd self-modifying-lisp
bun run build
aex pack . -o dist/self-modifying-lisp.axe
aex check dist/self-modifying-lisp.axe
aex run dist/self-modifying-lisp.axe
```

The run uses your default PIC profile. Use `aex setup` for local providers
or `aex login` and `--pic agency` for Agency. Try “Teach yourself to
answer ping with pong. Keep ordinary chat for everything else.” Then send
`ping`. Once the shortcut is installed, Lisp can answer it without a model
call. To try an interactive scene, launch with `--web` and ask the agent to
show one.

| Chat input | What it does |
| --- | --- |
| `!source` | Shows the active handler, registered Lisp tools and built-in tool signatures. |
| `!source tool <name>` | Shows one tool's definition or built-in signature. |
| `!source runtime` | Shows the bundled Lisp dispatcher and TypeScript model loop. |
| `!model <prompt>` | Sends the prompt directly to the model, bypassing the learned handler. |

## Components and session state

- [agent.lisp](agent.lisp) dispatches chat, compiles handlers and keeps the tool registry and `*memory*` in the Lisp heap. A handler and a registered tool can share an implementation through `(call-local-tool "name" input)`.
- [model.ts](model.ts) calls the broker with prior messages, runs candidate tests, offers scenes and reports token usage. It holds the broker credential. The Lisp processes run in the same axe guest with a minimal environment.
- [local.ts](local.ts) serves Portal. After a successful turn it uses [image.ts](image.ts) to collect the completed event log and saves it with the compiled functions in one SBCL core under `STATE_ROOT`. On startup it restores each open session before accepting connections.
- [agent.json](agent.json) declares the agent name, bundled files and model requirement. [build.ts](build.ts) builds the bridge and stages the SBCL runtimes. [start.sh](start.sh) selects the runtime for the guest architecture and starts the bridge.

To continue the latest session from the example directory, run
`aex run dist/self-modifying-lisp.axe --resume`. The card advertises
`hydration: "none"` because the agent restores its own core. A restart
between the end of a turn and the core's rename can lose that turn. Restoring
a core requires the matching SBCL build and CPU architecture.

## Verify locally

From the example directory, run the checks below with a host-native `sbcl`
on `PATH`, or set `SBCL` to its executable and `SBCL_HOME` to its core
directory. The integration test uses a scripted broker and skips when SBCL is
unavailable.

```sh
bun run typecheck
bun test
bun restart-probe.ts
```

[tool-registry.test.ts](tool-registry.test.ts) teaches a tool, revises the
handler, restarts the server and exercises both through Portal. The
[restart probe](restart-probe.ts) uses [revision.lisp](revision.lisp) to
check that a compiled closure, the event log and a retried command's receipt
survive a restart.
