---
name: study-scene
description: >-
  The Scholar's study as a scene: how to install it and bring it back, the
  three update_scene messages (study.shelf, study.book, study.cue) and the
  three scene inputs (book.save, chat.ask, library.report). Use before your
  first update_scene in a conversation and whenever a payload's shape is in
  doubt.
---

# The study scene

The scene is a stage. It draws only what you send and reports what the
creator does. Nothing happens in it unless you send it.

## Install it once

Call `show_scene` with `path` `.agents/skills/study-scene/assets/scene` (the
folder that holds its `index.html`) and `title` `The Repercussion Machine`.

Never call `show_scene` again in the same conversation: it asks for approval
again and starts the study from nothing. If the creator set the scene aside
and wants it back, call `scene_view` with `view` `scene`.

## What you send with `update_scene`

Every payload is JSON under 60 KB. Pass `data` as the object itself, never
as a string of JSON. Page bodies are Markdown with TeX math
(`$…$`, `$$…$$`), typeset by the study; raw HTML shows as text. `say` lines
are plain text. Books are numbered 1 to 64 on each shelf.

| Name | Data | Effect |
|---|---|---|
| `study.shelf` | `{ shelf, books: [{ book, title }] }` | Replaces which books on that shelf hold writing |
| `study.book` | `{ shelf, book, title, pages: [{ title, body }] }` | Replaces one book; `pages: []` removes it |
| `study.cue` | `{ id, cues: [...] }` | Plays a script; see `scholar-direction` |

You rarely build `study.shelf` or `study.book` yourself: `the-library`'s
script prints them ready to send.

## What you receive

Scene input arrives as a message that starts "Scene input" with a name and
JSON data. Each one starts a turn. The routing table in
`repercussion-machine` says which skill handles it.

| Name | Data | Meaning |
|---|---|---|
| `book.save` | `{ book, title, pages }` | The creator closed a red book they changed |
| `chat.ask` | `{ text }` | The creator wrote in the side chat |
| `library.report` | `{}` | The creator pressed "Request a cohesion report" |

The exact contract, every key and every allowed value, is in
`references/contract.json`. Read it only when a payload's shape is in doubt.
