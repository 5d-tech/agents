# Q

Q is the Bun agent I use to try changes to how an agent works. The [published Q](https://app.agency/@lucas/q) is open for forks.

## Why I built it

I wanted to describe a change to the agent I was talking to, then see what the change did before publishing it. Q can edit a copy of itself and run that copy in the chat.

Code mode was the first thing I tried. I wanted the model to use code for the part it could do itself, like filtering a long search result. I built checkpoints and compaction so I could return to the original evidence after a long chat.

## Run Q

Install [AEX](https://github.com/5d-tech/protocols/blob/main/INSTALL.md) and sign in to Agency for model access. Open the published version in web chat.

```sh
aex login --platform https://app.agency
aex run @lucas/q --platform https://app.agency --web
```

To run this checkout, use Bun 1.4.4 or later. Start in the repository root.

```sh
bun install
cd q
bun run build
aex run . --platform https://app.agency --web
```

Try asking Q to find issues related to a recent meeting and save a brief with links to the evidence. Then ask it to find a detail from the original results. Attach the connectors you want Q to use when you start the chat.

## Code mode

The model has two tools. `search_tools` finds a tool and gives its TypeScript signature. `execute_code` runs a JavaScript cell in a fresh Bun process. The cell can call several tools, filter the results, and return only what the model needs. Agency handles connector access and approvals.

For example, this cell finds the issue search tools in the current chat and saves the matches for another cell.

```js
const matches = await tools.search("search issues", { limit: 3 });
await q.state.set("issueSearchTools", matches);
return matches;
```

Call a tool by its discovered name with `tools.call(name, args)` or use its typed binding. Q validates the arguments before calling the connector. `print` output appears under the running cell. Use `q.state` for JSON that later cells need, such as a cursor or a count. See the [code helpers](docs/HELPERS.md) for saving results and publishing session files.

## Fork Q from a chat

Ask Q to fork itself and describe a change, such as “Keep a handoff note for research tasks that names the next open question.” Q edits a copy, shows the diff and checks, and runs the fork inside its scene. You can ask for a live test window and talk to the fork yourself.

The automated test runs a smoke prompt and change prompts, 2 by default, up to 50 on request. It runs without connectors and has a default budget of $0.20. You can approve more with no ceiling. Read the recorded answers against the expected behavior.

To publish, connect the Agency MCP, confirm the name and address of the fork, and approve the publish request in Agency. The same flow can start from another open agent. See [forking from chat](docs/FORKING.md#fork-from-a-q-chat).

## Checkpoints and retrieval

Q keeps a chat’s work in the Portal event log. Save a named checkpoint with `tasks.save` when a task reaches a milestone. Q can load it after a restart if the host retained the relevant history.

A separate memory model summarizes older turns. Large results become references in the model’s working context. Q can still use `results.search` and `results.read` to look up the original evidence the host kept. A checkpoint records progress and constraints. Verify any external action against its receipt. See [compaction and recovery](docs/ARCHITECTURE.md#completed-turn-compaction).

## Fork the source locally

Edit `prompts/system.md` for instructions, `src/` for the harness, or `scene/` for the terminal. Change the identity in `agent.json`, then build and pack from `q/`.

```sh
bun run typecheck
bun run test
bun run pack
aex check q.axe
```

The agent file includes editable source and a standalone lockfile. To rebuild an unpacked copy, run `bun install --frozen-lockfile --ignore-scripts` in its root, then `bun run build`. See the [edit map](docs/FORKING.md#what-to-edit) and [testing instructions](docs/TESTING.md).

## What's new in 0.2.65

Completed turns are now summarized by token count on models that report their context window. Q starts summarizing once the request reaches 20% of the main model's window, with a floor of 64,000 tokens or half the window, whichever is smaller. That is 200,000 tokens on a 1M-token model and 64,000 on 128K and 200K models. Q also summarizes once a request leaves less than 120,000 chars of room under the window fit limit described below, but never below 60,000 chars. On 128K, 200K and 100K models that comes first, at 60,000 chars (about 15,000 tokens at 4 chars per token), where 0.2.64 started on 128K and 200K models. Without that headroom those models reached the fit limit before their token share, and one large pasted turn could push the request over it, so earlier turns left the request as pointers instead of being summarized. On a 1M-token model the 20% share comes first. In 0.2.64 the budget was capped at 500,000 chars and summaries started at 250,000 chars, about 60K tokens on a 1M-token model.

The count starts from the prompt tokens the provider reported for the chat's latest main-model request, scaled by how much the request has grown or shrunk since then: reported tokens times the current request's chars divided by the chars of the request that produced the report. Each main-model usage record stores that request's measured size for this. A large prompt pasted into the next turn therefore counts right away, and a history that was just summarized counts for less. The scaled count is never more than the request's chars. When no count was reported, or the earlier request's size was not recorded (records from before 0.2.65), Q estimates chars / 4. The check that a request fits in the window still counts one UTF-8 byte per token and keeps the 120,000-char floor for small windows, so a request can't overflow the window even when the reported count is low. Models with an unknown window keep the 60,000-char trigger.

Each request, including the ones partway through a turn, is capped at 1.25 times the trigger: 250,000 tokens on a 1M-token model, where 0.2.64 capped it at 500,000 chars. The cap is counted at chars / 4, and the window fit check, which counts one byte per token, is always lower, so the fit check is the bound that applies: about 947,000 chars (about 237,000 tokens) on a 1M-token model, 146,752 chars on a 200K model, and the 120,000-char floor on a 128K model. A request over it goes through the same steps as before: older results are cut, then earlier turns become pointers, then the turn's earlier rounds are folded into one note.

A live test session now starts with at most $10, the same total the window's "Add $1" already stopped at. A higher figure is refused with the same message and nothing starts. The fork test panel's note after a test stops at its budget no longer says "(up to $2)": a test's budget has no ceiling once you confirm it. A start above $10 is now refused before Q asks you to confirm it, instead of after.

Fork tests price the `default` alias as Gemini 4 Neon, the model Q recommends, instead of Sonnet 5.5. When the broker reports no cost, a reply that names Neon or names no model is estimated at Google's paid-tier rates: $3 per million input tokens, $15 output and $0.15 cached input. Before, those replies were estimated at Sonnet's $2 and $10, about a third below what Neon costs.

Fork edit reads return up to 50 KB or 2,000 lines, with a line and offset cursor for partial lines. Q keeps exact reads returned or printed by code in later model requests until a summary covers them or the request reaches its hard context limit.

## What's new in 0.2.64

Fixes from a long fork session that read a 17,280-line bundle for 11 turns and never applied an edit:

- **Compaction follows the model's real window.** Q now reads the main model's context window from `rt://info` at the start of each turn. Before, every request was budgeted at the 120,000-char default, so completed turns were summarized once a request passed 60,000 chars (about 15–30K tokens), even on a 1M-token model. A known window now gets a budget of up to 500,000 chars, and summarizing starts at half of it. When a summary does run, it keeps the files inspected with their `path:line` anchors, the edits applied, and the next concrete edit.
- **Large files: search, read the anchor, patch.** `q.fork` `edit` reads now return at most about 6,000 characters, so a read reaches the model whole instead of as a 1,200-char head and 800-char tail. `search` takes `context` (up to 5 lines around each match), centres the snippet on a match inside a long line, and names files too large to scan. Paging through a file over 1,000 lines returns a note to search and patch instead. Offloaded results preview a 2,000-char head (was 1,200). The q.state size error no longer suggests `results.save` (16 KiB) as the place for data over 48 KiB.
- **Auto pauses on read-only churn and skips status questions.** The stall guard now counts fork edits, fork tests, fork reviews, session files and checkpoint changes to completed steps, decisions or status. Saved results, q.state writes, cursor moves and reworded pending steps no longer count. A short status question such as "what have we accomplished?" is answered in one turn and doesn't start a run. The pause note now reads "Auto paused after 2 turns with no edits or build progress. Reply to steer the next step, or turn Auto off."
- **Patches tolerate whitespace and take line numbers.** A `find` that misses its exact text falls back, in order, to the same lines at another indent (the replacement takes the file's indent), lines with outer whitespace ignored, runs of spaces and tabs collapsed, and `\n`/`\t`/`\"` written as two characters. Each step must match once unless `all:true`, and a match much longer than the find text is refused. A full miss names the line where the find text's first distinctive line really is, with the lines around it. `{path, from, to, replace}` replaces lines by number, and `patch` takes one edit as well as a list. The prompt now asks for 1–2 hunks per patch right after each lookup, instead of collecting slices to build one large patch.

## What's new in 0.2.61

Auto mode keeps Q working across turns until the goal is done:

- **Auto toggle and `/auto`.** A rocket button sits just left of the fork button. Click it, or send `/auto` or `/auto on`, to turn Auto on for this chat; it stays on until you click it again or send `/auto off`, including across reloads. `/auto [--max-turns N] <request>` turns Auto on and starts the request (N defaults to 8, clamped to 1–50).
- **Chained turns.** While Auto is on, a request that leaves an active `tasks.save` checkpoint, or runs out of tool rounds, starts the next turn on its own through a short `[Auto mode]` continuation. The chain stops when the checkpoint is complete or blocked, when the turn cap is reached, after two continued turns with no durable progress, when you press Stop, or when you turn Auto off. A quick question answered in one turn does not chain. The original user goal is pinned verbatim into every Auto turn, and the round-14 warning asks for an exact handoff checkpoint.
- **Dark Overclock.** While Auto is on, the scene switches to a dark charcoal theme with an amber lit rocket and an `AUTO` pill that shows `Turn k of N` while turns chain; continued turns show a turn marker and progress dots in Work. Reduced motion skips the ignition sweep.

## What's new in 0.2.60

Nested test windows now show scenes that an agent sends as a bundle of files:

- **Scene bundles in nested tests.** Some agents, such as @agency/croaker, send their scene as files (`entry` plus `files`) instead of one HTML page: a page plus its scripts, styles or images, which may be session files. Before, Q's nested test window showed only a one-file page, so such an agent appeared as its chat alone, even after it used its scene. Q now folds the bundle into one page before showing it: classic scripts and stylesheets are inlined, images, fonts and media become `data:` URLs, and CSS `url()`/`@import` and module imports are rewritten to match. A bundle whose file is missing or doesn't match its pinned hash is still reported as not shown, with the reason. Only the agent's first `setScene` is shown, as before, and a file that the page loads later from its own code by relative URL is not served.
