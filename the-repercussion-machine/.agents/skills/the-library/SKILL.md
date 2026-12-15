---
name: the-library
description: >-
  Keeps every book of both shelves under $STATE_ROOT/library with one script:
  restoring the study, saving a red book the creator closed, writing a book,
  finding a free book and reading the canon. Use at the start of a
  conversation, for every book.save, and whenever you write or read a book.
---

# The library

Every book is one file under `$STATE_ROOT/library`, kept for this creator
from one conversation to the next. One script does all the work:

```sh
bun .agents/skills/the-library/scripts/library.ts <command>
```

| Command | Does | Prints |
|---|---|---|
| `restore` | reads both shelves | `{"send": [...]}` |
| `save <shelf> <book>` | writes the book JSON given on stdin (`{ title?, pages, cue? }`); empty pages remove it | `{"send": [...]}` |
| `next-free <shelf>` | finds the lowest empty book | `{"book": n}`, or `null` when full |
| `canon [shelf]` | every book on a shelf (default `repercussion`) as text, with "Title, p. N" headings | text |
| `read <shelf> <book>` | one book | its JSON, or `null` |

**`send`** is the list of `update_scene` calls to make: pass each entry's
`name` and `data` exactly as printed, in order.

**`cue`** is the `study.cue` script that goes with the book (`{ id, cues }`).
It is printed last, after the book, so it can never open the book before
the book exists. Never send that cue separately.

**Errors** go to stderr with a non-zero exit: a bad shelf or book number,
malformed pages, or a book over 60 KB (continue it in the next free book, as
"The Iron League II"). Fix the input and run it again.

## Restore (start of a conversation)

Run `restore` and send every call it prints.

## Save a red book (scene input `book.save`)

1. Pipe the input's `{ title, pages }` to `save repercussion <book>`, with a
   quoted heredoc so the creator's text passes through unchanged, and the
   nod as its `cue` (`scholar-direction/examples/saved-nod.json`).
2. Send what it prints. Nothing else: do not open the book (they have just
   closed it) and do not analyse it unless they ask.
3. Reply in a few words: "Shelved: The Iron League."

## Write your own book

Find the book with `next-free lore`, then pipe `{ title, pages, cue }` to
`save lore <n>`, where the cue presents the book (verdict, `gesture`,
`open`), and send what it prints. The Lore Library is yours alone: never
change a red book to make a report fit. Revise your own books when asked.

Page bodies are Markdown, with TeX math between `$` (inline) or `$$` (on
its own lines); the study typesets them. Keep the creator's text exactly as
written.

If `bun` is missing, read `references/format.md` and do the same by hand.
