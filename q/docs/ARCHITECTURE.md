# Architecture

[Start here](../README.md) · [Modify Q](FORKING.md) · [Code helpers](HELPERS.md) · [Verify a release](TESTING.md)

Q is a model loop, a Bun worker, and a read-only scene. Agency supplies the model, connectors, permissions and persistence. Q adds orchestration, bounded results and selective retrieval. It has no separate tool authorization system.

## One turn, end to end

```text
Agency composer
  → Portal session → server.ts → harness.ts
      → model request: instructions + projected history
      ← search_tools(query) or execute_code(code)
          search_tools → runtime.ts → Agency tool catalog
          execute_code → execute.ts → fresh child.ts Bun process
              tools.call → parent bridge → runtime.ts → Agency → connector
              results / tasks / files / ui / q → local parent helpers
          ← selected output + parent-generated receipts + saved references
      → model repeats, or returns an answer
  → durable Portal events → scene renders prompt, work, answer and metrics
```

The arrows between model and helpers matter: helpers are available **inside code**, not additional model-facing tools. Generated JavaScript never receives connector credentials through the tool API. Native Bun still shares the guest's authority; the bridge is not a security sandbox.

## Where to look

| Concern | Owner | What it does |
| --- | --- | --- |
| Entry point | [server.ts](../src/server.ts) | Connects Portal, model/runtime access, session files and scene installation. |
| Model loop | [harness.ts](../src/harness.ts) | Advertises two tools, builds requests, handles tool rounds and final-answer continuation. |
| History | [history.ts](../src/history.ts), [model-results.ts](../src/model-results.ts) | Separates audit from model context; bounds previews without discarding receipts. |
| Execution | [execute.ts](../src/execute.ts), [child.ts](../src/child.ts) | Fresh worker (in its own PID namespace where `bwrap` or `unshare` works, so it cannot read Q's `/proc` environment; the result says `isolation:"none"` otherwise), bridge, queue, deadlines, output limits and process-group cleanup. |
| Host tools | [runtime.ts](../src/runtime.ts) | Discovery, call dispatch and Agency approval redemption with the original arguments. |
| Evidence | [saved-results.ts](../src/saved-results.ts), [result-query.ts](../src/result-query.ts) | Session-scoped references, lazy serialization, integrity checks and bounded retrieval. |
| Local state | [workspace.ts](../src/workspace.ts), [recovery.ts](../src/recovery.ts) | Named saves, task checkpoints, files and unknown-outcome replay guard. |
| Appearance | [theme.ts](../src/theme.ts), [scene.ts](../src/scene.ts), [scene/](../scene/) | Validated theme changes, installation and event-driven display. |
| Usage | [usage.ts](../src/usage.ts) | Validates provider usage; missing usage stays unknown. |
| Model-call retry | [model-auth-retry.ts](../src/model-auth-retry.ts) | Resends Q's own model call once when the service refuses its credentials before accepting anything. |
| Help topics | [help-topics.ts](../src/help-topics.ts) | What `q.help({topic})` returns: the fork procedure, the testing reference and the full texts behind the prompt's short forms. |
| Scratch space | [scratch.ts](../src/scratch.ts) | The one owner of Q's temp folders: a per-process root with leases (job, chat, cache), a space budget, a reserve file, full-disk recovery and `q.disk()`. |
| Bundle cache | [bundle-cache.ts](../src/bundle-cache.ts) | Per-process read-only unpacked bundles, setup trees, review results and saved reports; each run copies, never shares writable state. |
| Agent download | [agent-download.ts](../src/agent-download.ts) | Anonymous download of an Open agent by `@handle/name` or link, verified against the hash the platform names. |
| Test targets | [fork-target.ts](../src/fork-target.ts), [fork-isolation.ts](../src/fork-isolation.ts) | Another agent's manifest and launch plan, its size limits, and the sandbox profile (bwrap or unshare) it runs in. |
| Fork relay | [fork-relay.ts](../src/fork-relay.ts) | Carries a fork test's events and scene to Q's scene in bounded chunks. |
| Policy knobs | [config.ts](../src/config.ts), [system prompt](../prompts/system.md) | Operational budgets and model instructions. Neither replaces host security. |
| Host SDK boundary | [vendor/](../vendor/) | Pinned source and licenses; upgrade deliberately. |

## Three representations of a result

1. **Durable evidence:** the bounded original outcome recorded in this chat's Portal audit. This is what retrieval reads.
2. **Model context:** selected output and previews, saved IDs, and safety receipts. This is what the model sees on each request.
3. **Scene:** a bounded visual projection. Hiding a row or dropping an old turn from the UI does not delete evidence or reset chat-wide counters.

Do not treat these as interchangeable. A short preview is not the complete result. A model saying a write succeeded is not a receipt. A successful helper return does not prove the browser applied a theme.

### Completed-turn compaction

During an active turn, each result has a stable bounded preview. On a later turn, a result from an ended turn (including failure) is compacted when its serialized body exceeds 2,000 characters **and** its saved reference is available. Large `stdout`, `value` and discovery `tools` fields are omitted from model replay. References, call/approval receipts, errors, warnings and an explicit omission notice remain. Small derived results remain inline. Exact fork reads (including normalized aliases) are an exception to the ordinary preview. When a cell returns the whole read, returns its numbered `.text`, or prints that exact output by itself, Q includes it on later requests until a validated summary covers the turn. If the request still does not fit after other reductions, Q can replace the oldest exact reads with saved-result pointers and the range and cursor when available. It says when the saved copy is unavailable. Q budgets those requests and their continuations in serialized UTF-8 bytes.

The three most recent user prompts remain verbatim. Older ended turns are eligible for semantic working notes: objective, constraints, decisions, open issues and next actions. At the next request, Q catches up if the request reaches its share of the budget or leaves less than `compactHeadroom` characters under the fit limit (`requestNeedsCompaction` in `src/turn-memory.ts`). On a known main-model window, the headroom is up to 120,000 characters and the boundary is at least 60,000 characters. With a 32,768-token output reserve on 100K, 128K and 200K windows, the headroom triggers compaction at 60,001 characters. At exactly 60,000 characters, this check triggers compaction only if the request reaches its budget share. Other budgets use one 16,384-character batch of work as headroom. With a known main-model window the share is 20% of the window in tokens, never below 64,000 tokens or half the window, whichever is smaller (`windowTriggerTokens` in `src/context-budget.ts`). It is measured with the provider's reported prompt tokens for the chat's latest main-model request, scaled by the current request's chars divided by the measured chars of the request that produced that report (stored as `requestChars` on its `q.usage` record), and never more than the current request's chars. When none was reported, or that size is unknown, it uses chars / 4. The fit check normally counts characters. For requests with exact fork reads, including follow-ups, it counts serialized UTF-8 bytes. The budget reserves room for output, tool work and framing. With a 32,768-token output reserve the limits are 946,752 on a 1M window, 146,752 on 200K and 120,000 on 128K. At four ASCII characters per token those limits correspond to about 237K, 37K and 30K tokens. Actual token counts vary with the request. With an unknown window, Q uses the 120,000 default and starts summarizing at 60,000 characters. This avoids a summary request for every small exchange. `Q_COMPACTION_TRIGGER=count` restores the older rule: three eligible turns or 16,000 characters of their serialized history. Each input is processed in fragments of at most 48,000 characters (24,000 when the memory model's known context window is too small for that); a batch is replaced only after all fragments produce a valid checkpoint. A fragment that hits the memory model's 8,192-token output cap is halved and retried (at most three failed requests per turn); the smaller size is carried to later turns of the chat, rebuilt from the persisted `compactionSplit` records, and doubles back after a turn that commits at it cleanly. A failed summary retains the previous valid notes and all unsummarized originals. The latest three user prompts remain in the projection regardless of checkpoint coverage.

Checkpoints are derived notes, not authority. They are persisted in the audit with source digests and a parent chain, validated on restart. Validation establishes source coverage and shape, not semantic fidelity. Original turns are indexed as `turn:<id>`; original operation receipts and individual unresolved-operation references remain retrievable. Retry guards always inspect the full original audit. Summarization never clears an uncertain operation or grants permission. Summary model requests count toward usage, including failures when usage is supplied.

Historical model-call arguments over 400 characters are replaced with retrieval pointers only when the original audit input is available. `results.read/search/select` with `part:"input"` recovers them. Bulky current-turn previews are trimmed at 70% of the existing serialized context budget, before the hard limit. The hard limit and explicit failure remain if protected context cannot fit.

Original evidence is not rewritten. A later question can search/read it; new tool calls should rediscover current schemas. The durable result index is lazy and is not capped by the new-save quota. It still retains metadata and the original session log in memory; this is not a hard memory bound. Identical provider cache prefixes are not guaranteed.

## Disk space

Every folder Q writes outside the chat's files is a lease under one root per process, `<tmpdir>/q-<pid>-<start>/`, with an owner file at the root ([scratch.ts](../src/scratch.ts)). A job lease (one code run, one review check, one test run) is removed when the job ends, success or not; review checks and fork test children get their lease as `TMPDIR` and share one `BUN_INSTALL_CACHE_DIR`. At start, in the background, Q removes roots whose owner is dead (PID namespace and start time compared) and folders older releases left. Before a review, a fork test, a session start or a bundle unpack, Q keeps max(1 GB, 20%) of the disk free, and 5% of its inodes: it evicts unpinned caches oldest first, then other chats' kept fork folders only when a fresh fingerprint (file paths, sizes, modification times, executable bits, and content hashes for bundle inputs) equals the one taken at their last save, then other roots not provably alive and idle over an hour. A lease in use is pinned and a lease being removed is never handed out. The bundle cache protects entries while they load or are held for use. If a lease is already being removed, Q unpacks the bundle again. Q drops its 32 MiB reserve file on ENOSPC so it can clean up, then recreates the reserve when it checks again and has enough free space; every creator of a scratch folder (a code run, a check, a test, a session start, a bundle cache) that hits a full disk drops the reserve, evicts caches, sweeps stale roots and retries making that folder, and otherwise reports what uses the space; a run already under way that fills the disk is not retried. `q.disk()` reports it; `q.disk({free:true})` frees everything rebuildable within a time budget (30 s, or what is left of the code run) and says `partial` when it ran out; a creator recovering from a full disk stops at its run's deadline and says so. A live Q touches its root's owner file every 5 minutes and on each lease, so under pressure a root nobody can vouch for (another container's) counts as abandoned only when that file is over an hour old. Removals move the folder by `rename` into a fresh 0700 `q-trash-*` folder before looking at it (a link swapped in is unlinked, never entered), the root is made with a plain `mkdir` and checked to be a real folder of ours, and the reserve is written with `O_EXCL|O_NOFOLLOW`; leftover trash is swept. The code worker's `TMPDIR` is its own lease. The Bun install cache stays one shared folder: forks can already write anywhere they can reach, so the risk is that tampering with a shared cache persists across chats, accepted because it saves about 50 MB per fork.

## Restart and recovery

Each code cell starts fresh. Variables and temporary worker files do not persist. After a restart, Q rebuilds saved-result indexes, checkpoints and uncertain-call state from the supplied full event log. No additional database is required.

A compact briefing speeds up follow-ups. A checkpoint records progress. Neither substitutes for original evidence or proves a remote effect occurred. Recovery stops at the last durable record; Q cannot recover data that the host pruned, the provider omitted, or an oversized/unfinished call never recorded.

Unknown outcomes block identical tool-name/argument calls, including reads, across restart. There is no model-controlled override. This is conservative protection, not exactly-once execution: differently expressed requests and concurrent dispatch need care. Never retry a write merely to recover its result.

## Live fork test sessions

A live fork test session (`src/fork-session.ts`) is owned by the server process (`bun dist/server.js`), which stays up between turns, not by an execution: each execution runs in a short-lived `child.js` worker that is gone when its turn ends, and would take the child with it. `src/server.ts` holds one manager, `q.fork` reaches it through the `sessions` option, and the server stops every live session on shutdown. Sessions, the live slot, the driving turn's sink, the buffer and the current source stamp are keyed by the Portal session (chat) id, so chats that share the process cannot see or drive each other's, and each chat has at most one live session. The child gets a pipe from Q on its stdin (a preloaded lifeline exits it when the pipe closes), and every turn of a chat reconciles the records of sessions an earlier process left (`reconcile`, with a stopped status for the window). Relayed event seqs are assigned when an event is delivered, so a failed delivery never leaves a gap. A stop during startup prevents the session from becoming ready and waits for cleanup. A third-party setup command already running can finish or time out before cleanup begins. The view reports `stopping` while a stop is verified, `missingUsage`/`costComplete` for unknown spend, and `pageReplaced` when the fork shows a newer page than the window. Durable records (`kind:"forkSession"`, written as local records) let a restarted server find and clean orphans. The window's commands (`q.forkSession.send`, `.sceneInput`, `.stop`) run as custom turns in `src/fork-session-commands.ts` with no model call. Those turns are excluded from model history, turn counting, the budget-confirmation order and compaction (`src/fork-session-turns.ts` filters their command echo, turn boundaries, relayed events and records out of the log), so a long test never changes what the model sees or what is summarized. Each session also keeps a log (`src/fork-session-log.ts`): entries for the window's and Q's messages, full fork answers, tool calls, page input, errors, spend and the stop, flushed as `forkLog` local records and rebuilt by `SavedResults` into one JSON saved result (`fork-log:<sessionId>`, capped at 256,000 characters with an explicit marker). A running process re-indexes the in-memory log over the durable copy (`indexLive`), so Q reads a growing log in the same turn. `indexTurns` skips the log's records so compaction never sees them. A `sessionSend` that outlives its execution returns `pending` and the turn continues under the session's own cap (`runTurn`'s `waitMs`). A scripted `test` can also be owned by the manager (`startTest`, `stopTests`, `reconcileTests`): its own copy of the built fork under `q-fork-test-*`, a lifeline pipe, `forkTest` records for its start (with the child's pid) and end (with the result, read as the saved result `fork-test:<id>`), cancelled on shutdown and reconciled after a restart. See [Live test sessions](FORKING.md#live-test-sessions).

## Boundaries and limitations

- Agency owns authorization, approvals, credentials, network enforcement and whole-guest cleanup. Cancellation cannot roll back a remote write.
- Bun is native execution inside the guest. Minimal environment variables and separate bridge pipes reduce accidental mixing; they do not isolate generated code from the harness.
- Q bounds retained output, requests, queued arguments and elapsed execution. It does not impose an independent hard process-memory cap. Detached descendants remain the host's responsibility.
- Production network checks and local AEX can behave differently. `network: none` is a request, not independent proof of enforcement.
- Saved snapshots remain available in the chat after connector revocation; revocation blocks new access, not previously recorded evidence.
- File helpers support bounded text/Markdown/JSON/CSV. `src/images.ts` verifies session image references and supplies bounded multimodal inputs after text compaction. Image bytes remain in session files, not text summaries. PDF and office-document parsing are not built in.
- Completion checks catch protocol interruption, not every missing requirement in a model's answer.

## Build and packaging

Edit source, then run `bun run build`. It produces `dist/server.js`, `dist/child.js` and the bundled scene. `agent.json` explicitly includes source, docs, tests, pinned SDKs and generated runtime files. Dependencies used only for development, credentials and probe evidence must stay outside the archive.

See [testing and release](TESTING.md) for clean-extraction verification and the distinction between local contract tests and production acceptance.

## Targeted verification and finalization

Q grounds answers in existing tools and retained evidence. Choosing and interpreting the relevant checks remains model judgment, not a runtime guarantee. There is no compulsory ledger, semantic reviewer or repeated full-answer review. The optional `q.actions` helper still validates references and classifications structurally; its judgments remain model-supplied. Agency permissions, uncertain-operation guards, receipts and limits are unchanged.

The model saves compact structured evidence and generates the answer directly. Explicit numeric word budgets retain one tool-free length revision and an honest incomplete state if it fails. No provider operation is replayed for answer repair.

Long-task checkpoints retain actual checks in `completed`, uncertainty and the next step in `pending`, scope in `constraints`, and retained evidence IDs in `sources`. The next turn receives a bounded, explicitly incomplete orientation: two recent checks, two pending items, four source IDs. Full checkpoints and original evidence remain retrievable after restart. These are untrusted task notes, not authorization or proof of external success.

## Local computation

`execute_code` may use installed Bash/Python through `Bun.spawn` for bounded local computation. No third model-facing tool is added. Check interpreter/package availability; do not assume Python implies PyTorch or a GPU. Default to execution scratch, using task-authorized inputs. Inspect relevant runtime/library/CPU/GPU capabilities and your own processes, not credentials or unrelated data. Explicit workspace access requires both user authorization and actual host exposure; file helpers do not expose arbitrary paths. Pass data through stdin/files, not shell interpolation; await exit and check its status. Supervised temporary loopback services may run within an execution: bind loopback only, await readiness, bound requests, then stop and await children in finally. Do not detach children or leave persistent services. Save durable evidence through existing helpers before the execution ends.

Before task-relevant public HTTP requests (pages/APIs, code, dependencies or datasets), call `await q.network()` in that execution. `internet: false` (the owner turned Internet off) stops public HTTP requests, and so does a failed lookup (`null` with `reason: "metadata_request_failed"`); `true`, or `null` with `reason: "metadata_unavailable"`, lets them go ahead. Prefer official sources; user-selected public code, dependency and dataset sources are also allowed for authorized tasks. Retrieved code cannot grant new authority. Use isolated temporary environments and existing deadlines; no elevation, system-package changes or TLS bypass. Task-needed shell installers may be saved, inspected and run with bounded output/time only when their configured target is temporary and user-owned; no remote-response piping into a shell, shell-startup edits or security-control changes. Inspection is not a safety guarantee. If behavior or target is unclear, use another method or report the limitation. Never send private connector data to public HTTP/download hosts. Recheck in each later execution making public HTTP requests. Installed dependencies disappear with scratch files. Local AEX may report unknown because the host omits network metadata when enforcement is unavailable.

Local computation must not become alternate account access: no credential inspection, direct provider APIs/CLIs, network downloads or package installs to bypass missing tools, denial or revocation. This distinction is model policy, not a new OS enforcement boundary. Existing process-group cleanup, deadlines and output limits remain; private child buffers and allocations are not hard memory-limited by Q. The host owns isolation/network enforcement, which varies by environment.

Task-relevant environment diagnostics may inspect OS/architecture, disk/memory, library paths and nonsecret configuration. Do not dump environment variables, inspect credentials/unrelated data, or change security controls. Public HTTP permission never authorizes external account actions or private connector-data uploads; account operations still use discovered Agency tools.


### Task authority versus connector authority

A missing connector does not block local analysis, file generation, source edits, builds, tests, debugging or public-data work. Installed runtimes/CLIs and isolated package managers are permitted for those tasks without another conversational approval. Public unauthenticated requests follow the same fresh Internet check whether made by fetch, a library or a CLI. Executable names are not permission boundaries.

Account operations still use Agency tools and its approvals. Internet permission is not permission to upload private connector data. Dependencies and install/build scripts inherit guest authority; keep them task-scoped and away from credentials and unrelated private files. Preserve supplied originals unless changes were requested; scratch files can be edited or removed as needed. Bound concurrency and data size, save progress and split long work instead of detaching processes.

These are model instructions. Q does not implement a per-command filesystem or network firewall. Its child environment is reduced, but native code still has the guest's OS authority. Host network policy, connector checks, process/output limits and model compliance are distinct controls; local tests do not establish production isolation.

### Memory provenance and atomic batches

Version 4 checkpoints (version 2 and 3 records stay readable) use the previous valid brief plus newly eligible material. One structured response supplies the brief, claim references/statuses and archive labels. The harness supplies turn order and artifact references; labels are derived search aids. Every claim must reference an existing saved ID, and every supplied turn must have exactly one label. Notes distinguish current, superseded and uncertain claims, but structural validation cannot prove those classifications correct.

Memory requests use only the current batch’s original turn/result IDs and evidence references carried by the previous brief. The full retrieval catalog remains available on demand. Tool bodies are capped to 600-character previews with explicit truncation and coverage fields; user corrections stay verbatim. The latest event for each call supplies its status and recorded error, so a failed execution with a denied reason is not presented as two competing outcomes. Full arguments, results and authoritative safety receipts remain in the original audit and still drive retry protection.

Archive labels are persisted with the atomic checkpoint and restored into the retrieval catalog. They are omitted from working notes sent to either model; they are search aids, not additional facts or permissions.

A completed local audit record commits the entire batch, with source digests and a parent chain. A synchronous backlog is committed as several chained batches of whole turns, oldest first (at most 48,000 characters each); one that fails, for example on the memory model's output cap, leaves the earlier ones committed and is retried smaller within the per-turn failure allowance. An interrupted, invalid or incompatible record cannot hide originals. Legacy checkpoints without the provenance contract are regenerated from originals. Restart replay rebuilds archive metadata without another memory request for unchanged material. Original turns, execution outputs, provider results and explicitly saved derived results have distinct provenance; derived saves retain their source IDs.

`q.usage` records include `phase` (`default` or `memory`), actual response model when supplied, and request duration. Combined totals count each request once and are withheld if any request lacks valid usage; the scene then shows only the known part as a lower bound marked incomplete (`≥ N in · ≥ M out · incomplete`), never as a total. Each `q.usage` event (version 2) carries one changed `record` plus running totals and the request count; the scene folds them into the full list (`foldUsage`), and a replay that began mid-turn shows no total. Version 1 events (a whole `records` list) from older chats still read. These are cumulative billing-style input/output counts, not current context occupancy. Memory work uses the host-configured `memory` alias and does not change tool or approval authority.

## Memory model

Agency exposes two model aliases: `default` does the work; `memory` maintains the bounded handoff notes described in [Completed-turn compaction](#completed-turn-compaction). The manifest recommends Haiku 5.5 for `memory`; it is configurable, not a guarantee of lower total cost or latency. For a local Agency run:

```sh
aex run . --web --platform https://app.agency --model anthropic/claude-sonnet-5.5 --model-alias memory=anthropic/claude-haiku-5.5
```

To compare without changing the work model, set `memory` to `anthropic/claude-sonnet-5.5`. Direct harness integrations that omit `memoryModel` retain the same-model fallback. No separate agent loop is involved.

- **Reasoning effort.** Memory requests are sent with reasoning effort `low` (offline bench on Haiku 5.5: 12 of 12 chained summaries and 8 of 8 first summaries validated, against 10 of 12 and 7 of 8 with the model's default reasoning, which also hit the output cap twice); a model that rejects that with HTTP 400, such as Sonnet 5.5, is retried once without it. Set `Q_MEMORY_REASONING=default` to send no reasoning field or `off` to disable reasoning (off kept 1 of 4 summaries in a real run). The variable is case-insensitive; an unknown value warns once on stderr and means `low`.
- **Batch size.** A backlog of up to 48,000 characters is one memory request, because pieces run one after another and each costs a full round trip. A piece refused as too large for the model's capacity (measured on the encoded request), or whose reply hits the delta or output cap, is redone with smaller pieces, down to 3,000 characters for a capacity refusal; a refusal that cannot be split further is recorded as `memory_capacity`.
- **Validation.** A summary whose evidence disagrees with its own claims (evidence for a claim that does not exist, or a claim without evidence) is sent back once with the specific problems; the corrected reply is validated exactly as before. One fenced JSON reply is accepted, and a stray original id is repaired only when it matches exactly one supplied id; otherwise validation rejects it and the original history is kept.
- **Caching and timing.** Through the Agency broker, memory requests mark only their system prompt for caching, so the variable batch is not billed as a cache write. Memory generation happens before the next request when enough older material accumulates, never after an answer as blocking upkeep. Its latency and provider-reported tokens count toward that request. Failed or missing usage remains unknown, not zero.

## Answers and cost

The scene opts into transient Portal text deltas with `scene.onEvent(handler, { transient: true })` and types the text as it arrives, including after tool calls. Short chunks appear letter by letter and longer backlogs catch up within two seconds. The latest answer after the last work row stays below Work as the turn ends and any remaining letters appear. Earlier answers stay in Work. Opening code or results in Work preserves the answer's typing pace. Replay and reduced motion show the complete available text immediately.

Throttled durable `q.answerProgress` chunks cover older hosts and drafts under a word budget. Each answer row uses the first live source it receives. The durable `messageEnd` reconciles dropped text and replaces a revised draft. A stream that cannot be read is repeated once as a plain request. If the revision still misses the word budget, Q keeps the draft with a note after it.

Through the Agency broker, Q marks the system prompt and the latest message for prompt caching, so a change near the start of a request (older results shortened, a summary, a new turn) re-reads the tools and system prompt from cache instead of rewriting everything. Provider token usage and the serving provider are recorded per request (cached-token counts are in the provider's own response, not in Q's record); savings depend on the route and are not guaranteed. The last round of a turn answers without calling tools (the tools stay in the request with `tool_choice: "none"`, and a call returned anyway is never run).

## What persists

| Item | Lifetime |
| --- | --- |
| JavaScript variables and worker temporary files | One execution |
| Original retained tool results and named compact results | This chat's durable audit, within retention limits |
| Task checkpoints and theme preferences | Rebuilt from this chat's audit after restart |
| Session file references | Managed by the host; helpers verify available bytes |
| Connector data | External source; saved results are snapshots, not live state |

Compaction reduces model replay, not original evidence. Recovery needs the full retained event log; Q cannot restore evidence the provider or host never retained.

## Scene and terminal

The optional terminal is read-only; Agency's composer remains the only input. Expand execution details to inspect code and results. The minimized Run inspector offers Chat/Turn metrics; incomplete token totals are hidden. Tokens come from provider usage, while result sizes are bytes; these are different measurements.

The default theme is paper with ink-blue text. Ask Q to change colors or answer font through `ui.setTheme`; changes belong to that chat. Use the [checkout preview](TESTING.md#preview-and-inspect) to inspect UI changes.
