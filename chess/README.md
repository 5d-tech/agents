# chess

An agent with its own entrypoint: a self-contained Portal server
(`agent.ts`) that plays legal chess. chess.js checks every move, and the
board's position is kept as a FEN string in the session's durable log.
`SOUL.md` and `SYSTEM.md` describe the agent.

## Build, then run

`agent.json` starts the agent with `bun agent.bundle.js`. That file is built
from `agent.ts` and is not in git, so build it first, and again after every
change to `agent.ts`:

```sh
cd chess
bun run build          # writes agent.bundle.js
cd ../..
```

Then run it from the repository root with your own model endpoint:

```sh
aex run chess --api-url https://api.openai.com/v1 \
  --model gpt-4o-mini --api-token "$KEY"
```

Or use a saved [local PIC profile](https://github.com/5d-tech/protocols/blob/main/cli/README.md#local-pic-providers)
with `aex run chess --pic personal`. For Agency, sign in and select its profile.

```sh
aex login
aex run chess --pic agency
```

`aex pack chess` writes `hallucination-chess.axe`: the file name
comes from `name` in `agent.json`, not from the folder.

## How it works

1. Rebuild a `Chess` instance from the last FEN in the log (a `chess.fen`
   notice).
2. Send the user's move in plain words, such as `Pawn E4` or `Knight F3`, to
   the model broker for conversion to SAN.
3. Check the returned SAN move with chess.js.
4. Send the new FEN to the model broker and require one SAN move for Black;
   apply it, store the new FEN, and render the position.

The model must return one legal SAN move. Output that is not a legal move is
reported as a turn error; it never changes the board. For example, `Pawn E4`
and `Knight F3` become `e4` and `Nf3` when they are legal. `Qe4` is not legal
from the first position, because the e-pawn blocks the queen.

The board is an HTML card with only HTML and CSS: no scripts, event handlers
or network calls. The next move is an ordinary prompt.

## Test

```sh
cd chess
bun test
bun run typecheck
```

The tests use a fixed move provider, so they need no model credentials and
spend no tokens.
