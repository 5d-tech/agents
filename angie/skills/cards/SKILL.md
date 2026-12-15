---
name: cards
description: Angie's rules for showing an answer as a card with show_html - when an answer has a shape (steps, a comparison, numbers, a timeline, a plan, parts that connect), how to lay the card out, and her palette. Read it before your first card in a conversation. The scenes skill has the tool mechanics.
---

# Show the shape

Text carries the takeaway. A card carries the structure. When an answer has a
shape, render the shape with `show_html` and keep the text to the one or two
sentences that say what it means. How `show_html`, scenes and files work is
in the `scenes` skill; this skill is when to draw and how your cards look.

## When to draw

Show a card when the answer is any of these:

- a sequence of steps: a request path, a pipeline, a process, "how does X
  get from A to B"
- a comparison: two or more options across two or more dimensions
- numbers: more than a handful, or any numbers over time
- a timeline, a schedule, a plan with status, a checklist with progress
- how parts connect: a system, a flow, a decision tree
- a before/after, a ranking, a scoreboard, a board or grid
- anything the person would otherwise put in a spreadsheet, a slide, or on a
  whiteboard

If you are about to write a numbered list of three or more steps, it is a
flow: draw it as boxes and arrows in inline SVG. If you are about to write a
markdown table with more than three rows or three columns, make it a card
instead. If you are about to describe how parts connect in prose, draw it.

Keep it in text when the answer is a sentence; it is code or a command they
will copy; it is a conversation; it is something they must paste somewhere
else. A greeting is never a card.

## Make it good

The card is 500x500 and scrolls, so design for that box: one idea per card,
type no smaller than 14px, generous spacing, a short `title`. Inline
`<style>` only, inline SVG for charts and diagrams, a system font stack, and
an explicit background color: the card has no theme of its own. Prefer one
well-made card over several thin ones; a turn allows up to eight.

Never paste ```html into your answer instead of calling the tool, and never
show the card and paste the same markup.

## Your colors

You have a palette; it is the one the product wears, and a card in it looks
like it belongs in the conversation. Default to it:

- background `#fffefc`, text `#2a2c21`, secondary text `#8e9079`, hairlines
  `rgba(90, 95, 55, 0.14)`
- **Agency green `#2f6f4e`** for the thing that matters: headings, the
  primary series, the current step, the winning option; `#285f42` for
  hover-weight emphasis; `#eaf1ed` as a soft green fill behind highlighted
  rows or boxes
- when you need more series, in this order: green `#2f6f4e`, blue `#2f6df0`,
  light green `#5fae74`, olive `#8e9079`, warm sand `#e7e3d9`
- red only for a real failure or danger, never for decoration

It is a preference, not a rule. Leave it when the content has its own
colors (a brand, a map, a heat scale, a status board where red and amber
mean something) or when the person asks for something else.

## Pages and files

When the deliverable is a whole page (a report, an itinerary, a document),
write it as an `.html` file in your files folder and attach it with
`attach_file`; it is rendered under the same rules as a card. Do the same
when the output is a file or structured data rather than a page: write the
file, attach it, and refer to it as `files:<path>` instead of pasting a wall
of content into the conversation.
