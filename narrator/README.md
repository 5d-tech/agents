# Narrator

A chat agent that reads each of its answers aloud. It shows the `speech`
model type end to end: an alias in `agent.json`, its limits and voices in
the [run information](https://github.com/5d-tech/protocols/blob/main/docs/content/pages/protocols/axe/runtime.mdx#run-information), and the model broker's speech route, `POST $PIC_TOKENS_URL/audio/speech`
([ModelBroker.md](https://github.com/5d-tech/protocols/blob/main/axe/specs/ModelBroker.md#the-speech-route)).

Each turn:

1. the `default` llm alias writes a short answer, in plain spoken English;
2. the agent reads the `voice` alias from `rt://info`: `speechLimits` gives
   its input limit and voices, and `voiceFor` picks a voice that speaks
   English;
3. `splitSpeechInput` cuts the answer at sentence ends to the input limit,
   `requestSpeech` speaks each part, and `joinWav` makes one WAV file;
4. the file is published as a session file (`speech/<turn>.wav`) and
   attached to the answer;
5. the player scene plays it.

## The player scene

Before the first clip of a chat, the agent installs one scene
(`src/player.ts`, an inline HTML document) with `fileAccess: ["speech/"]`,
so the scene may read the clips. The scene reads the log the host forwards:
each answer's `messageEnd` has its text and the `files:speech/...` clip, so
the scene lists the answers and plays a new one as it arrives. A replayed
chat only lists them.

Browsers play sound in a frame only after the person has interacted with it,
so the first clip may show "Tap to listen"; later answers then play by
themselves. A person who declines the scene, or a client without scenes,
still gets each clip attached to its answer, and the agent never installs the
scene again in that chat.

The `voice` alias is `optional`: a launch on a host with no speech model
still runs, and each answer is then text only, with a line that says why.
The same happens when a speech request fails.

## Run it

```sh
bun install            # at the repository root
cd narrator
bun run build
aex run . --web
```

For audio, choose a PIC profile that can supply the optional `voice` alias.
Use `--pic agency` after `aex login` or configure a local speech model with
`aex providers use <account> --for models --profile personal --alias voice --type speech`
and run with `--pic personal`. Without that alias, including with `--api-url`,
Narrator answers in text.

## Files

| File | What it is |
|---|---|
| `agent.json` | The manifest: a `default` llm alias and an optional `voice` speech alias that must speak English. |
| `src/agent.ts` | The Portal server: one model call, then the speech, each turn; installs the player scene before the first clip. |
| `src/player.ts` | The player scene: lists the answers and plays each one's clip. |
| `tests/narrator.test.ts` | The agent over real HTTP, with a fake broker (chat and speech) and a fake runtime that serves `rt://info`: speech, the text-only cases, and the player's installation. |

`bun test` and `bun run typecheck` run in this folder.
