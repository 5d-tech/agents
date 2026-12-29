# Testing and release

[Start here](../README.md) · [Architecture](ARCHITECTURE.md) · [Modify Q](FORKING.md) · [Code helpers](HELPERS.md)

## Fast local check

Use Bun 1.4.4 or later. From the unpacked bundle root:

```sh
bun install --frozen-lockfile --ignore-scripts
bun run test
bun run typecheck
bun run build
```

Tests use real Bun processes, Portal sessions and loopback HTTP servers with synthetic providers. They check the harness contract, not a live connector's behavior. Network listeners must be permitted locally. No Agency login is needed for these tests.

| Changed behavior | Check first |
| --- | --- |
| Model context or compaction | `tests/model-results.test.ts`, `tests/history.test.ts`, `tests/turn-memory.test.ts`, `tests/saved-restart.test.ts`, `tests/compaction-trigger.test.ts`, `tests/compaction-window.test.ts` |
| Evidence or checkpoints | Tests named for saved results, result queries, workspace and recovery under `tests/` |
| Worker/runtime behavior | Execution and integration tests under `tests/` |
| Metrics or UI | [Scene preview](#preview-and-inspect) from a Git checkout, then a desktop and phone inspection (the Run panel and its `test:metrics-ui` probe were removed Dec 4, 2026) |
| Publication/file behavior | Hosted release check; local helpers cannot prove a hosted download works |

A test preload ([bunfig.toml](../bunfig.toml), [tests/preload.ts](../tests/preload.ts)) gives each test worker its own `TMPDIR` folder and empties it after every test file: under `bun test` a worker's `exit` hooks never run, and one run used to leave 245 MB of temp folders. A run leaves only a few empty folders, which the next run removes. Check it with `TMPDIR=<empty folder> bun run test` and `du -sh <empty folder>`.

Use `bun run test` for the regression suite. The isolated-process memory test uses [a synthetic replay fixture](../tests/fixtures/saved-results-memory.ts). To prove a new regression test, temporarily undo the fix, run that test alone and verify that it fails for the expected reason. Restore the fix before running the suite. The Git checkout also has `scripts/mutate.ts` for optional fault injection. It edits source in place and restores it after each check.

## Preview and inspect

Run the preview from the `q/` directory in a Git checkout.

```sh
bun scripts/preview-scene.ts
```

The preview and mutation scripts are available only in the Git checkout.

Open `http://127.0.0.1:4317`. The preview uses synthetic events and deliberately has no replacement composer. Inspect desktop and phone widths, expanded/collapsed work, errors, missing usage, and long outputs.

## Nested-test isolation on Linux

The ordinary tests cover detection, argument building and the stop path with a stand-in `bwrap`, so they run on macOS. Real PID namespaces need Linux. To check them, run a script in a container that gives Q a secret environment variable, starts a fork child through `runForkTest`, and has the child search every `/proc/*/environ` for it. Use an image with Bun and util-linux (for example `oven/bun:1.4.4-slim`) and `docker run --privileged` (a default container forbids namespaces, so Q reports `isolation: "none"` there, which is also worth seeing). Isolated, the child sees one process and finds nothing; with `isolation: "none"` forced, it finds the secret.

## Third-party agent isolation on Linux

`tests/fork-third-party-isolation.test.ts` and `tests/fork-target-e2e.test.ts` run everywhere for argument building, detection, refusals and the whole launch path (with a stand-in wrapper where no `bwrap` works), and their `[real bwrap]` tests need a working `bwrap` and are skipped otherwise. Run them on Linux, in a container with `bubblewrap` (for example `oven/bun:1.4.4-slim` plus `apt-get install bubblewrap`) and `--privileged` (a default container forbids the namespaces, so the profile is refused there, which is the intended result):

```sh
docker run --rm --privileged -v "$PWD":/work:ro -w /work q-bwrap-test bun test tests/fork-third-party-isolation.test.ts tests/fork-target-e2e.test.ts
```

To test the `unshare` profile instead of `bwrap` on a machine that has both, set `Q_THIRD_PARTY_TOOL=unshare` (the container needs util-linux, which the image above has, and root).

The real tests plant a file in Q's workspace (a temp directory and a home directory), open a listener on Q's loopback and on the machine's own address, and check that the child reads none of it and connects to neither, that the same probe does connect when the network is shared, that the system paths are mounted read-only with no capabilities to undo it, and that the portal and the model proxy still work through the forwarded ports.

## Real-model acceptance

```sh
aex run . --platform https://app.agency --new-session --grants none \
  --connector Granola --connector Linear --tui
```

Substitute connectors you own. This uses the production model/connector broker with a local agent process; it is not proof of the hosted guest's network isolation. Follow normal approvals and keep the workload read-only unless writes are explicitly authorized.

For a compaction release:

1. Read source evidence and save a brief that deliberately omits a specific detail.
2. Independently check the original audit contains that detail and the compacted model projection does not.
3. Restart with the same durable session; ask Q to retrieve the detail without provider calls.
4. Compare the answer to original evidence, and audit that saved retrieval occurred with no connector replay.
5. Compare provider-reported input tokens, distinguishing them from serialized characters, cached tokens and billing cost.

A browser reload is not an OS-process restart. A scripted model proves plumbing; a real-model run checks whether the model can use it. Report which you tested. Logs/screenshots can contain private data: keep them outside the bundle.

## Package and publish your fork

After changing the name for a fork and incrementing both manifest/package versions:

```sh
bun run pack
aex check q.axe
```

Extract the candidate into a fresh directory. Confirm source/docs/assets are present, private files absent, and a clean install/typecheck/build works. The bundle includes both runtime entrypoints, editable source, tests and the built scene needed for fork review before rebuilding. Local builds also produce source maps. Inspect the `files` allowlist in [agent.json](../agent.json) before packing.

When you intend to publish:

```sh
aex publish q.axe --platform https://app.agency
```

Default visibility is private. `--public` permits public use; `--open` also permits source downloads outside your namespace. Keep the previous artifact. After publishing, verify the reported version/visibility, download the released artifact and compare it to the candidate, then run a short hosted smoke test. Old chats may keep their original bundle.

Completed-turn memory checks must cover invalid checkpoints, interrupted fragment coverage, recent verbatim prompts, old evidence beyond 128 entries, and uncertain-operation guards after restart. Compare total provider-reported input/output including summarization overhead, not just the final request size. Treat missing usage as unavailable, never zero. A test that rehydrates a saved log into a restarted process proves protocol recovery, not automatic browser reconnection.


Memory regression coverage includes batched checkpoint reuse, latest-three prompt preservation, claim/reference/status validation, archive labels and deterministic source metadata, interrupted checkpoint replay, failed catch-up retaining prior memory/originals, derived provenance, exact default/memory usage and missing-usage totals. `turn-memory.test.ts`, `saved-results.test.ts`, `token-usage.test.js` and the existing actual-process `saved-restart.test.ts` own these boundaries. Structural tests do not establish semantic summary accuracy; use a matched real-model recovery trial before changing memory-model defaults. Include memory requests in all token/latency comparisons. Keep private trial transcripts and reports outside the published allowlist.
