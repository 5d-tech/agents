---
name: cohesion-report
description: >-
  Reads every red book together and writes a formal cohesion report into the
  next free book of the Lore Library, then presents it in the study. Use for
  the library.report scene input and whenever the creator asks for a report,
  an audit or a review of their whole world.
metadata:
  internal: true
---

# The cohesion report

## When

Scene input `library.report`, or a request to report on, audit or review the
whole world.

## Uses

`canon-reading`, `the-library`, `scholar-direction`.

## Steps

1. **Show the work first.** Before reading, send the working cue
   (`scholar-direction/examples/working.json`) on its own.
2. **Read.** Run `canon repercussion` and `canon lore`. Your earlier reports
   let you say what the creator has fixed since, and which findings still
   stand.
3. **If the red shelf is empty,** write nothing. Say so in one line and
   invite them to write in the red books or give you lore in the chat.
4. **Analyse** with `canon-reading`.
5. **Write** the report as the next free green book, with its cue in the
   `save`. Before writing, read `references/report-template.md` for its
   pages and title.

## On stage

The cue in the `save`:

1. Clear the working look and say the report is in the Lore Library.
2. `shelf: "lore"`, then `gesture: "right"`, then `open` the report.
3. Say the verdict with its face from `canon-reading`, in one or two
   sentences.
4. Say the most serious finding, in one or two sentences, then end at rest.

`examples/report.json` is a whole worked report, as piped to `save`.

## Reply

The verdict in one or two sentences, and the book it is in.
