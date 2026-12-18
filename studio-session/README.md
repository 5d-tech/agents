# Studio Session

Make a beat with any artist in history, one instrument at a time. The person
names an artist; the agent researches them in the background, opens a music
studio in the scene in that artist's era and colours, and builds the beat with
them: it suggests a sound, writes a part, and explains each effect in plain
words. The person can edit every note, hit and effect by hand, undo, and
export the beat as an MP3.

Studio Session is a Pi agent with its own Portal harness
(`entrypoint: bun dist/agent.js`). The beat is a document (`harness/src/beat.ts`)
that the harness and the scene both change with the same ops, and it lives only
in the Portal log, so a reload or a new device replays the same song.

| Lane | Model alias | What it does |
| --- | --- | --- |
| Opening | none | A plain greeting that asks who to make a beat with. No model call and no scene. |
| Main (`harness/src/session.ts`) | `default` | A Pi session, in character once the studio opens. Its tools change the beat (`add_track`, `edit_part`, `set_lever`, `set_transport`, …), open the studio, ask with answer buttons, point at things, and undo to an earlier version (`harness/src/tools.ts`). Pi's coding tools are off. |
| Research (`harness/src/research.ts`) | `research` | Searches the web for the artist in the background and writes a profile the main lane reads before its next reply. |
| Design (`harness/src/design.ts`) | `design` | Makes the artist's own palette over the era theme, checked for readable contrast. |
| Why? (`harness/src/why.ts`) | `fast` | Answers "Why?" on a caption in the artist's voice, beside the conversation. |
| Summary (`harness/src/session.ts`) | `summary` | Summarises the older part of a long chat so requests stay small. |

The aliases are declared in `agent.json` under `runtime.model`. A hand edit in
the scene is answered in code, with no model call.

## The scene

`stage/` is plain JavaScript and CSS with no framework, built into one
document, `dist/stage.html` (about 400 KB, under the 1 MiB a bundle may
carry). It has a timeline of tracks, a step grid for drums, a piano roll for
melodic parts, effect levers, thirteen era themes (`stage/themes.css`,
`docs/themes.md`), a guide for first-time users, and a phone layout under
`html.phone`. The audio engine (`stage/audio/`) plays samples and synth
presets with Web Audio and renders the MP3 export in the browser.

## Session files

The agent sends no audio in events (Portal.md, "Files"):

- The sample library is packed by `scripts/pack-kit.ts` into a few FLAC parts
  (`kit/kit-<n>.flac`, `kit/orch-<n>.flac`, each under 4 MB) and an index,
  `kit/index.json`. Publishing one file is one call on the host, so a few large
  files open the studio sooner than fifty small ones.
- `open_studio` publishes the index and the studio's own parts as
  `samples/…` before the `setScene` that reads them; the orchestra's parts
  follow in the background. The scene declares `fileAccess: ["samples/", "sounds/"]`; `sounds/` holds
  recordings an earlier chat saved (live sound search is off in this release,
  `LIVE_SOUNDS` in `harness/src/sounds.ts`).
- The server's file store is `FilesRootStore` over the host's `FILES_ROOT`.

## Samples

`samples/` holds 52 one-shots and 20 multi-sampled instruments (piano,
orchestra, saxophones, voice, bluegrass), stored as lossless FLAC to keep the
repository small. A sample's id keeps its `.wav` name
(`samples/kick/kick-808-short.wav`), which is how beats and the tools name a sound.
Every source and licence is in [`samples/LICENSES.md`](samples/LICENSES.md):
all CC0 except the grand piano, which is CC BY 3.0 and credited there.
`samples/_src/` holds the scripts that cut the library from its upstream
sources.

## Files

```
agent.json, SOUL.md, SYSTEM.md, icon.png   the bundle
.agents/skills/      music-theory, genre-patterns, sound-design and
                     research-artist, read by the main lane (find-sound is
                     listed only when live sounds are on)
harness/src/         server.ts (entry), studio.ts (the Portal server),
                     session.ts, tools.ts, beat.ts, song.ts, versions.ts,
                     research.ts, design.ts, why.ts, samples.ts, …
harness/tests/       the harness against fakes of the broker and runtime
stage/               the scene: index.html, scene.js, ui/, audio/, CSS
samples/             the sample library (FLAC) and its licences
scripts/             pack-kit.ts, build-stage.ts, audio-dev.ts
docs/themes.md       the era themes and when to pick each
```

## Build, test, run

Needs `ffmpeg` on the `PATH` to pack the samples. Run `bun install` at the
repository root first.

```sh
./build.sh                 # kit/ + dist/stage.html + dist/agent.js
bun run typecheck
bun test harness
aex run . --chat           # try it
```

`./build.sh` writes `kit/` and `dist/` (both ignored). Run it before
`aex run`, `aex pack` or `aex publish`. `bun scripts/audio-dev.ts` serves a
page that plays a demo beat through the audio engine, to listen to sound
changes without the agent.
