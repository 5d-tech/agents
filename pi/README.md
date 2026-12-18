# Pi coding harness over Portal (axe agent)

The Pi coding harness (`@earendil-works/pi-coding-agent`) proxied over Portal
and packaged as an axe agent. It keeps Pi's built-in coding tools (`read`,
`bash`, `edit`, `write`, `codemode`), compaction, and default system prompt, routes model
requests through the axe model broker (`PIC_TOKENS_URL` / `PIC_AUTH_TOKEN`), and
exposes the MCP tools available through the selected PIC profile (`memory_search`, `memory_capture`,
`web_search`, `web_fetch`, `schedule_resume`, and any connected MCP services).

## Build, check, and run

From the repository root, after `bun install`:

```sh
bun --filter @agency/pi-example build
aex pack pi -o pi/pi.axe
aex check pi/pi.axe
aex run pi/pi.axe
```

To work on a local directory inside the sandbox, pass `--workspace`:

```sh
aex run pi --workspace .
```

Or point it at any OpenAI-compatible endpoint without a runtime:

```sh
aex run pi --api-url <openai-compatible-url> --api-token "$KEY" --model <model>
```

## Test

```sh
bun --filter @agency/pi-example test
bun --filter @agency/pi-example typecheck
```
