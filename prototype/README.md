# portal.v1 prototype

A standalone agent plus a thin CLI that exercise every protocol feature
end to end.

## Run it

Run `bun install` from the repository root and use that directory for each
command below.

```bash
# Terminal 1 — the agent (fixture brain; see triggers below)
bun prototype/agent.ts --port 4747

# Terminal 2 — the client
bun prototype/client.ts http://localhost:4747 card
bun prototype/client.ts http://localhost:4747 chat "echo hello"
bun prototype/client.ts http://localhost:4747 conformance
```

### The kill-and-rehydrate demo

The agent is a **pure function over the session's event log**. The client persists the durable log to a file; restart
the agent (total amnesia) and the conversation continues via PUT hydration.

```bash
bun prototype/client.ts http://localhost:4747 chat "echo one" --session /tmp/s.json
bun prototype/client.ts http://localhost:4747 chat "count"    --session /tmp/s.json
# → "seen 2 prompts"

# Ctrl-C the agent, start a fresh one, then:
bun prototype/client.ts http://localhost:4747 chat "count"    --session /tmp/s.json
# → "resumed session …" then "seen 3 prompts" — context survived the crash.
```

### Real-model variant (consumes tokens)

`llm-agent.ts` serves the same protocol with an actual model behind
OpenRouter instead of the fixture brain, and exercises **every event type a
brain can drive** with real model traffic. It keeps **no per-session
state**: every turn rebuilds the model's messages array from the durable
event log (prompt echoes = user turns, `messageEnd` content = assistant
turns, terminal tool calls = compact summaries), so the kill-and-rehydrate
demo works identically with a real LLM — including model context.

```bash
OPENROUTER_API_KEY=sk-or-… OPENROUTER_MODEL=openai/gpt-4o-mini \
  bun prototype/llm-agent.ts --port 4748

bun prototype/client.ts http://localhost:4748 chat "what is portal?" --session /tmp/llm.json
# restart llm-agent.ts, then:
bun prototype/client.ts http://localhost:4748 chat "summarize what we discussed" --session /tmp/llm.json
```

Pick a tool-capable model (`openai/gpt-4o-mini`,
`anthropic/claude-3.5-haiku`, …); a reasoning model that streams `reasoning`
through OpenRouter additionally produces `thinkingDelta`s.

| Event type | How the LLM variant produces it |
| --- | --- |
| `textDelta` / `messageStart` / `messageEnd` | streamed completion output |
| `thinkingDelta` | model `reasoning` deltas (model-dependent) |
| `toolCall` pending → inProgress → completed | local tools: `get_current_time`, `calculate`, `attach_artifact` |
| `toolCall` failed (`isError`) | `chat "use calculate on the expression 2+banana"` |
| `request` / respond (elicitation) | the `ask_user` tool — `chat "ask me before deciding" --answer yes` or use `--confirm` to type a decision |
| `notice` | model banner on a session's first turn; tool-loop-limit warning |
| `turnEnd.artifacts` | `chat "produce a haiku as an artifact"` (the `attach_artifact` tool) |
| `turnEnd.usage` | accumulated across the turn's tool loop |
| `stopReason: "declined"` | the literal prompt `/decline` (model-free trigger) |

Steering is incorporated at tool-loop boundaries: `steer` content is
injected as user guidance and a completion that finished while steering
arrived gets one extra round, so guidance lands in the same turn.
Cancellation aborts the upstream completion via the turn signal. Not covered
by `demo.test.ts` — it needs a real key and spends real tokens; the
deterministic `agent.ts` remains the CI surface.

### Forking sessions

A session file is a durable event log, and the agent is a pure function
over logs — so any log (or any prefix of one) can seed a **new** session
via `POST /sessions { events }`. The original is untouched; the fork
diverges from the cut point. Git branches, for conversations:

```bash
# branch an existing conversation at sequence 12 and continue both sides
bun prototype/client.ts http://localhost:4747 fork /tmp/s.json /tmp/branch.json --at 12
bun prototype/client.ts http://localhost:4747 chat "count" --session /tmp/branch.json
bun prototype/client.ts http://localhost:4747 chat "count" --session /tmp/s.json
```

Mid-turn cut points are legal: adoption rolls forward — dangling tool
calls close out as `failed`, the open turn resumes under its original
turnId, and the fork command drains the resumed cascade into the new file
so nothing is lost. The same mechanism is what makes mid-turn crash
revival possible for hosted agents.

### Auth

```bash
bun prototype/agent.ts --token hunter2
bun prototype/client.ts http://localhost:4747 chat "echo hi" --token hunter2
# without --token: 401 + WWW-Authenticate: Bearer
```

## Prompt triggers (fixture brain)

| Prompt | Exercises |
| --- | --- |
| `echo <text>` | streamed transient deltas, losslessness vs messageEnd |
| `slow` | long turn: cancel, steer, mid-turn subscribe catch-up |
| `tool <q>` | toolCall pending → inProgress → completed with input/output |
| `ask` | elicitation `request` → CLI auto-`respond` (`--answer`) |
| `decline` | `turnEnd.stopReason: "declined"` |
| `artifact` | `turnEnd.artifacts` |
| `error` | terminal `turnEnd` with `stopReason: "error"` + ErrorInfo |
| `count` | history-dependent reply — proves hydration preserved context |

## Where each feature is tested

| Feature | Where exercised |
| --- | --- |
| Card at protocol root (hydration mode, auth schemes) | `client.ts card`, conformance |
| Create/close; prompt → full cascade | conformance, `chat` |
| Durable vs transient; catch-up; Last-Event-ID resume; stale cursor 409 | conformance |
| events-mode hydration (kill agent, PUT log, continue) | `demo.test.ts` kill-and-rehydrate (cross-process) |
| Steering, elicitation, cancel race, declined, artifacts | conformance + `demo.test.ts` |
| Command idempotency (duplicate + conflict) | conformance |
| 401 challenge path | `demo.test.ts` bearer auth |
| Conformance suite passes against the prototype | `demo.test.ts` conformance command |

`demo.test.ts` runs agent and client as separate OS processes, so these
features are tested across a real process boundary, not only in memory
(`bun test prototype`).
