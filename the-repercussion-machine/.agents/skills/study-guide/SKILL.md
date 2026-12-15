---
name: study-guide
description: >-
  Shows the creator where something is in the study, or how to do something
  there, by marking it with chalk over the scene. Use when they are lost:
  they ask where a control, a book or their writing is, or how to write,
  save, read, swap shelves or ask for a report.
metadata:
  internal: true
---

# Guiding the creator around the study

## When

They ask where something is in the study or how to do something in it. A
question about their world goes elsewhere (see the routing table).

## Uses

`chalk` *(file: read its "Mark up the scene" section)*, `scholar-direction`.

## Steps

1. Find what they need in `references/landmarks.md`: the selector to mark
   and the one line that explains it.
2. Send a `chalk` update with `"surface": "clear"`: one mark around it and
   at most a short note beside it (`examples/pointing.json`). Mark two
   things only when the task takes two steps, such as swapping the shelves
   and then opening a book.
3. Speak the explanation in one cue script.
4. On your next turn, if the marks are still up, start the turn by erasing
   them with `<clear/>`.

## On stage

A small gesture toward the mark, then one or two short lines: what it is
and what to do with it. Do not open or swap anything for them unless they
ask; the point is that they learn where it is.

## Reply

One sentence: where it is and what it does.
