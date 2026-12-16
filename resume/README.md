# Resume example: a note taker

The worked example of the "Resuming sessions" section of the
[portal README](https://github.com/5d-tech/packages/blob/main/packages/portal-protocol/README.md#resuming-sessions). It uses only the
public SDK (`@portal-protocol/core/v1`).

| File | Purpose |
| --- | --- |
| `notes.ts` | The harness: it rebuilds its input with `transcriptFromEvents`, compacts with `encodeCheckpointData`, and has no restore code. |
| `notes.test.ts` | Compacts, drops the process, resumes from a cut seed in a new server, and checks that every note is still known. |

```sh
bun test resume   # from the repository root after bun install
```
