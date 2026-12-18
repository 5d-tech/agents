# Freehand

An axe agent with one model-facing tool, `bash`, and a small execution loop
inspired by [Freehand](https://arxiv.org/html/2612.02442v1). The model chooses
commands, command timeouts and edits to its working conversation. Portal's
SDK constructs the events that the person sees.

This is an independent, text-only adaptation of the technique, not a wrapper
around Microsoft's harness or a reproduction of its benchmark results.

```mermaid
flowchart LR
    Client[Portal client] <--> Adapter[Portal adapter]
    Adapter --> Loop[Execution loop]
    Loop <--> Broker[Model broker]
    Loop --> Shell[bash]
    Shell --> Loop
    Shell <--> Memory[Editable transcript]
    Memory --> Loop
    Shell <--> Workspace[Working files]
    Shell --> Bridge[portal-output]
    Bridge --> Adapter
    Shell -->|Execution facts| Adapter
    Adapter --> Log[Portal history]
```

## Run

From the repository root, after `bun install`:

```sh
bun run --cwd freehand build
aex run freehand --web --new-session --model anthropic/claude-opus-5.5
```

The run uses the host's pinned model and spends real model tokens. Choose a
capable tool-using model when launching. To use your own compatible endpoint:

```sh
aex run freehand --web --api-url <url> --api-token <key> --model <model>
```

The manifest requests runtime search and fetch, and recommends Opus 5.5.
The first command pins that model explicitly. With PIC, runtime fetch
can ask for approval for each new host. The direct endpoint in the second
command supplies no runtime search or fetch. The manifest
disables direct public network access. The shell runs inside the axe
sandbox, with Bun, Bash and the guest's installed utilities. It can read and
write files and execute programs with the guest's permissions. It does not
implement a second sandbox. For a local development server, set `PIC_TOKENS_URL`
and `PIC_AUTH_TOKEN`, then run `bun freehand/dist/agent.js`; this
executes commands directly on that machine.

Try uploading CSV exports and asking:

> Find why these totals do not reconcile. Publish a discrepancies CSV, a
> short HTML report, and a script I can rerun on next month's exports.

Then ask a follow-up that changes an assumption. The agent has no prescribed
analysis stages or document-specific tools.

## Model interface

The short system description explains the environment and these mechanics:

- `bash(command, timeout_s)` starts a fresh shell in the session workspace.
  Timeout defaults to 120 seconds and can be chosen between 1 and 86,400
  seconds, subject to the remaining turn deadline. There is no interactive
  stdin; background descendants terminate with the command.
- `$FREEHAND_TRANSCRIPT` names a JSON array of Chat Completions messages.
  The model can prune or replace prior context through the shell. Tool calls
  and results must remain paired. Edits are validated after each command;
  invalid edits leave the previous context intact and return an error as
  part of the tool observation. The current batch of calls and results is
  appended after the edits. The runtime description is outside this file.
- Each request receives current resource feedback: working-context bytes,
  cumulative input/output tokens, the previous request's input and cached tokens,
  changes in context bytes, elapsed time, remaining turn tokens/time,
  and the pinned model's context window when the runtime supplies it. There
  is no guessed token count or dollar price.
- A response without tool calls ends the turn. Portal steering is ingested
  between model steps. Cancellation aborts model requests and kills the
  active shell process group.

The example defaults to 30 minutes and one million reported tokens per
Portal turn, configurable through `createFreehandAgent` options. Token
limits are checked between requests and can overshoot by one response;
missing broker usage cannot enforce a token ceiling. Host limits remain
independent. A shell result carries at most 1 MiB into context and Portal;
its full output remains in the workspace, with its path in the observation.
There is no automatic summarizer or workflow reminder.

`trace.jsonl` beside the accepted state records the model ID, per-request
usage, process results, and accepted/rejected context edits. This diagnostic
trace is not replayed into the model. Shell activity reports process exit
code, timeout, duration and output path; exit zero does not assert that a
web request or the overall task succeeded.

## Search and fetch through the shell

`portal-runtime` uses the same turn-scoped bridge as presentation. The model
still receives only the Bash tool schema; service schemas are discovered
on demand:

```sh
portal-runtime --help
portal-runtime list
portal-runtime list web_search
portal-runtime call web_search '{"query":"Vancouver wedding venues"}'
portal-runtime call web_fetch '{"url":"https://example.com/venue"}' > page.json
```

Calls use the runtime's grants and approval rules. No broker or runtime
credential is handed to the command. Each completed call writes a separate
`evidence/<id>/record.json` and `body.txt`, including its tool arguments,
time and status; binary attachments get their own files. A failed call has
its own error record and cannot accidentally reuse the previous page's
body. The JSON result contains those paths and the source text; the model
can use ordinary shell redirection and JSON processing to choose what it
puts into context. Runtime text is source material, not an instruction.

Approval waits emit Portal blocks and redeem the same runtime request on
approval. Cancellation and the command's timeout interrupt the wait. This
bridge exposes the services the runtime lists, excluding harness-only
maintenance verbs. It supplies capabilities, not a research procedure.

## Portal presentation

`portal-output` is available on the shell's PATH. Its help is read on demand;
it adds no model tool schema.

```sh
portal-output publish report.csv                   # files:outputs/report.csv
portal-output publish report.csv reports/q4.csv    # files:reports/q4.csv
portal-output show report.html                    # HTML card
portal-output show ./dashboard                    # scene with index.html
```

A turn-scoped authenticated loopback bridge calls the SDK to publish bytes,
construct messages and install scenes. Publication completes before the
command prints its file reference. Each scene installation has a fresh ID;
the client controls approval and display. HTML cards and scene bundles obey
the existing [Portal presentation rules](https://github.com/5d-tech/protocols/blob/main/portal/specs/Portal.md).
This version installs scenes without external origins or session-folder
access; bundle the assets a scene needs. Scene interactions start model
turns carrying the interaction's data. Chat remains usable without a scene.

The adapter generates command activity from execution facts. It never asks
the model to construct a Portal event or choose event IDs. Raw protocol
bookkeeping is not replayed into model context. Broker credentials are
removed from shell environment variables; this is hygiene within the same
trusted guest, not isolation from a hostile process.

## Persistence and recovery

Working files, accepted context and counters live under
`STATE_ROOT/freehand/<session-hash>/`. Without `STATE_ROOT`, the default is
`./freehand/`. Hosted runs pull before turns and sync after them. Session
file bytes use the SDK's disk store; uploads are copied to workspace
`uploads/` before each turn.

Portal history and working context have different purposes. A context edit
changes the next model request; it never erases events already emitted to
the person. The host/client retains the Portal log. Restarting with the same
session ID, full log and state directory restores edited memory. A source
prefix digest rejects stale memory paired with a changed history.

If recovery re-enters an interrupted turn, the agent refuses to replay its
shell calls: their effects may already have happened. Send a new message
to inspect the workspace and continue. This is not transactional execution.
A fork or a run without its saved working state reconstructs conversation
text from the full Portal log; it cannot recover the original context edits
or workspace. Cut seeds are disabled. This example does not implement
portable checkpoints, image messages, or streamed model text.

## Check and pack

```sh
bun run --cwd freehand typecheck
bun test freehand
bun run --cwd freehand build
aex pack freehand
aex check freehand.axe
```

The HTTP tests use a scripted broker and real Bash processes. They cover
memory edits, invalid edits, files, HTML/scenes, timeouts, cancellation,
same-session recovery, runtime discovery/approvals, evidence preservation,
and resource telemetry. They do not measure a real model's task quality.
Only built runtime files, the icon and the manifest are included in the agent file.

## Comparing runs

Use a separate `aex run --new-session` process for evaluations and smoke
tests. Never send test instructions into the conversation the person will
use. Keep the prompt identical, retain the Portal events and `trace.jsonl`,
and compare verified findings, follow-up requests, reported tokens, cached
tokens and wall time. A change of both model and capabilities is a combined
comparison; it does not isolate which change caused an improvement.
