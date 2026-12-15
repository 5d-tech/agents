# pengpt

An agent that cannot speak. A language model reads what the person says,
but its only voice is [PenGPT](https://greydanus.github.io/2026/11/12/pengpt/),
Sam Greydanus's small transformer that holds a pen: the agent answers in
handwriting and small drawings, stroke by stroke, on a page.

- **The thinking model** (the `default` alias, through the model broker)
  gets the conversation and two tools: `pengpt`, which asks PenGPT to write
  some text by hand or to draw what a short caption describes, and `clear`,
  which wipes the page. It has no other tools, and its own text is never
  shown. Its prompt ([SYSTEM.md](SYSTEM.md)) says what PenGPT is and what it
  cannot do: it writes only the words it is given, about half of them
  perfectly legibly, and it draws one familiar thing from a caption that it
  reads as a bag of words.
- **PenGPT runs inside the agent.** Its weights (82 MB: the handwriting
  model, the drawing model, and the small text tower that reads a caption)
  are packed into the agent file, and inference is plain TypeScript in the
  agent's process with one small WebAssembly kernel. Nothing is asked of a
  model service to write or draw. A sentence takes about half a second and a
  drawing a few seconds on a laptop.
- **The page is a scene.** It gets finished strokes, as `custom` events,
  and inks each one along its length. It holds no model and no weights. In
  a chat with no scene (the person declined it, or the client shows none)
  the same strokes go into the chat as pictures.

## Layout

| Path | What |
|---|---|
| `agent.json` | The manifest. Ships `dist/agent.js`, `dist/page.html` and `weights/pengpt.npz`. |
| `SYSTEM.md` | The thinking model's prompt, inlined into the bundle at build time. |
| `src/pen/` | PenGPT's inference, a TypeScript port of the code of PenGPT's web demo: `npz.ts` (the weights file), `kernel.ts` (int8 matrix products, in WebAssembly SIMD), `pen.ts` (the decoder both models share), `words.ts` (the text tower that reads a caption), `engine.ts` (`write` and `draw`, as strokes). |
| `src/agent.ts` | The Portal server's turns: the opening greeting, the tool loop, the two tools, the conversation rebuilt from the log. |
| `src/model.ts` | The thinking model's call and its tool definitions. |
| `src/page.ts` | The page's events, and a page as SVG for a chat with no scene. |
| `src/scene/` | The scene: `shell.htm` and `main.ts`. |
| `scripts/` | `weights.ts` (fetches the weights, pinned by SHA-256), `build.ts` (scene and agent into `dist/`), `sample.ts` (the pen by hand, to SVG), `preview.ts` (the scene as a standalone page). |
| `tests/` | `pen.test.ts` (the port against PenGPT's own fixture), `engine.test.ts` (the real weights), `agent.test.ts` (the agent over HTTP with a scripted model and pen). |

## Commands

```sh
bun install            # at the repository root
bun run build          # fetches weights/pengpt.npz (once), then dist/page.html and dist/agent.js
bun test && bun run typecheck
bun scripts/sample.ts write "The quick brown fox" > fox.svg
bun scripts/sample.ts draw "a teapot with a face" 3 > teapot.svg
bun scripts/preview.ts # dist/preview.html: the page with no host and no thinking model
bun run start          # the agent on :4770 (OPENROUTER_API_KEY for the thinking model)
aex run . --web        # in a sandbox, with the selected PIC profile
aex pack . && aex check pengpt.axe
```

The weights are not in git. `bun run build` fetches them from PenGPT's
release into `weights/`, where `aex pack` picks them up, so build before
you pack. The agent file is about 80 MB.

## The page's events

| Event | Data | Meaning |
|---|---|---|
| `pen.word` | `{run, ink, width, strokes}` | One written word. Words of one `run` (one `pengpt` call) flow as a paragraph. |
| `pen.stroke` | `{run, points}` | One stroke of a drawing. Drawings made one after another sit in a row. |
| `pen.clear` | `{}` | A clean page. |

Coordinates are integers, a thousandth of a PenGPT unit each: a word starts
at x = 0 on the baseline y = 0, and a drawing fits the square from -620 to
620.

## What comes from PenGPT

The models, the method and the inference code are Sam Greydanus's
([greydanus/pengpt](https://github.com/greydanus/pengpt), Apache 2.0); see
[NOTICE](NOTICE). `tests/pen.test.ts` holds the port to PenGPT's own
fixture: a tiny model and the tokens its numpy pen samples from it.
