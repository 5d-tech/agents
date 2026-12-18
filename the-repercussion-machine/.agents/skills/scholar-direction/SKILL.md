---
name: scholar-direction
description: >-
  How to direct the Scholar in the study with study.cue scripts: the cue
  vocabulary (speech, expressions, poses, gestures, the shelf swap, opening
  books) and the rules for staging well. Use whenever you speak in the study,
  which is every turn the scene is shown.
---

# Directing the Scholar

## A script

```json
{ "id": "cue-7", "cues": [
  { "expression": "pondering", "pose": "chin", "thought": true, "say": "Let me read them together." },
  { "gesture": "right" },
  { "open": { "shelf": "lore", "book": 3 } },
  { "expression": "stern", "thought": false, "pose": "auto", "say": "Strained. The League's iron and the Crowns' cavalry cannot both stand as written." }
] }
```

Send it with `update_scene` named `study.cue`. The cues play in order, each
to its end before the next. `id` is any string unique in the conversation.
A cue sets any of the look keys, which hold until changed, and at most one
action.

## Look keys

- `expression`: `neutral`, `serene`, `smile`, `laugh`, `pondering`, `skeptical`, `concerned`, `worried`, `stern`, `grave`, `surprised`, `angry`
- `pose`: `auto`, `behind`, `clasped`, `chin`, `sides`, `stand`, `ponder`, `profile` (`auto` lets him choose; return to it when done)
- `facing`: `right`, `left`
- `thought`: `true`, `false` (the "..." over his head)
- `motes`: `true`, `false`, `"surge"` (embers; `surge` while working hard)

## Actions

- `say`: text. He speaks it, typed out with lip sync; it stays in the side chat
- `gesture`: `small`, `left`, `right`, `open` (`right` points at the shelves)
- `nod`: `true`
- `startle`: `true`
- `shelf`: `repercussion`, `lore` (the shelves swap, about 3 seconds)
- `open`: `{ "shelf", "book", "page"? }` (the book flies out and opens at `page`, default 1; swaps shelf first if needed)
- `close`: `true`
- `wait`: milliseconds, up to 10000

## Rules

- **Short lines.** A `say` is one to three sentences, 60 words at most. Split
  longer speech into several cues. Analysis longer than a few lines goes in a
  book; he speaks the summary.
- **Show the work.** Before a long read, send a short script first:
  `pondering`, `chin`, `thought: true`, `motes: "surge"` and one line. After
  the work, clear `thought`, set `motes` back to `true` and `pose` to `auto`.
- **Point at what you mean.** `gesture: "right"` before opening a book. Open a
  book when you want the creator to read it, not at every mention.
- **End at rest:** `pose` `auto`, `thought` `false`.
- At most one or two scripts a turn, besides the books you write.

Before choosing a face for a finding, read `references/faces.md`. Worked
scripts for common moments are in `examples/`.
