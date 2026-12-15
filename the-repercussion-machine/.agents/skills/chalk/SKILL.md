---
name: chalk
description: Draw or write inside the scene, live, stroke by stroke with a visible cursor, by sending SVG with update_scene("chalk", …), on a chalk board (black, green or white) or straight over the scene's own UI with no board at all. Use when a sketch, diagram, map, graph or worked example would explain something better than words, or to point at part of the scene (circle a field, underline a button, add a note beside it), and the scene includes chalk.js. Also covers adding the board to a scene of any kind.
metadata:
  internal: true
---

# Chalk

A chalk board that opens inside the scene you already show. You send SVG
elements; the board draws them in chalk, one stroke at a time, with a cursor
the person watches, like a teacher at a board. It opens over the scene's own
UI (small, large, or the whole page), or sits in a place the scene made for it,
and goes away when you are done. The scene stays as it was.

The board can also be clear: no board at all, just marks drawn over the
scene's own UI, pinned to its elements. Use that to point at part of the
scene (see [Mark up the scene](#mark-up-the-scene)).

This skill builds on the `scenes` skill (`show_scene`, `update_scene`,
`scene_view`). Its rules apply here too.

## Is there a board?

There is a board only when the scene loads `chalk.js` and calls
`Chalk.attach`. Assume it is there when you built the scene with it (see
[Add the board to a scene](#add-the-board-to-a-scene)) or when your own
instructions say the scene has it. Otherwise, a `chalk` update does nothing.

## When to draw

Draw when a picture explains it faster than a paragraph: where something is
(a map, the body, a room), how parts connect (a diagram, a flow, a circuit), a
shape or a graph, a worked example done step by step, or a quick sketch of an
idea. Don't draw what a sentence says just as well, and don't draw decoration.

Say what you will draw in a few words in the chat, then draw. The board shows
up as soon as the first drawing arrives.

## Draw

Call `update_scene` with the name `chalk` and the SVG elements in `svg`, one
element per line:

```json
{
  "name": "chalk",
  "data": {
    "open": "small",
    "svg": "<!-- plan: walls, roof, door, label -->\n<rect id=\"house\" x=\"550\" y=\"380\" width=\"500\" height=\"350\" stroke-width=\"6\"/>\n<polygon id=\"house.roof\" points=\"510,380 800,180 1090,380\" stroke=\"red\" stroke-width=\"6\"/>\n<rect id=\"house.door\" x=\"745\" y=\"580\" width=\"110\" height=\"150\" stroke=\"yellow\" stroke-width=\"6\"/>\n<text id=\"house.label\" x=\"800\" y=\"840\" font-size=\"72\" text-anchor=\"middle\">home</text>"
  }
}
```

- **The board** is 1600 wide and 900 tall, like `viewBox="0 0 1600 900"`:
  x to the right, y down, center 800 450. Keep 40 from the edges. It is black,
  and you draw in chalk colors. `"surface": "green"` makes it green, and
  `"surface": "white"` a whiteboard, where the colors are deeper and the
  default is black.
- **Plain SVG elements**, each with a unique `id`: `circle`, `ellipse`, `rect`,
  `line`, `polyline`, `polygon`, `path`, `text`. Write no `<svg>` wrapper, no
  code fences, and nothing else in `svg`.
- **Colors** (`stroke`): white (default), yellow, orange, red, pink, purple,
  blue, green, gray, brown.
- **Text** is handwritten: `<text id="t" x="800" y="840" font-size="48"
  text-anchor="middle">My house</text>`. `y` is the baseline. Write maths as
  text too (`x² + y² = r²`, `a × b ÷ 2`): the handwriting has ASCII and
  `° ± ² ³ · ½ × ÷`.
- **Edit by id.** Send an element again with the same id to change it. Name
  the pieces of one thing `thing.piece` (`house.door`), so that
  `<erase id="house"/>` also erases every `house.*` piece. `<clear/>` wipes
  the board. Send only what changes, never the whole board again.
- **A new picture replaces the old one.** When you draw something new
  instead of adding to what is there (a close-up, another view, a new
  topic), start the `svg` with `<clear/>`, or erase the old drawing by id.
  Never draw a new picture over the old one.
- **What is on the board** is everything you sent with `chalk`, minus what
  you erased or cleared. Read your earlier `update_scene` calls to know it.
  The board keeps the drawing when it is closed.
- **Big drawings go in parts**: the outline in the first call, then the
  details, a few calls in a row. The person watches the first part being drawn
  while you write the next.

The full element reference, with shading, arrows, dashes and transforms, is
in [references/svg-dialect.md](references/svg-dialect.md). Read
[references/drawing-craft.md](references/drawing-craft.md) before your first
drawing in a conversation: it covers how to plan a drawing, size it, and
order the strokes so it reads well and looks right.

## Mark up the scene

To point at something in the scene itself, such as a field to fill in, a
button, or a number in a table, send `"surface": "clear"`. There is no board
then. The marks are drawn on the page, over the UI, and clicks go through them
to the page. Pin each mark to an element with `target` and a CSS selector:

```json
{
  "name": "chalk",
  "data": {
    "surface": "clear",
    "svg": "<ellipse id=\"hint\" target=\"#email\"/>\n<text id=\"hint.note\" target=\"#email\" origin=\"top-right\" x=\"0\" y=\"-10\" font-size=\"20\" text-anchor=\"end\">your work email</text>"
  }
}
```

- **Around it.** A `rect`, `ellipse` or `circle` with a `target` and no
  geometry is drawn around that element. A `line` with no geometry is drawn
  under it. `pad="12"` leaves more room (the default is 6).
- **Next to it.** With geometry, the numbers are CSS pixels from the
  element's top-left corner, or from the point `origin` names: `top`,
  `top-right`, `right`, `bottom-right`, `bottom`, `bottom-left`, `left`,
  `center`. Use this for a note beside it or an arrow that points at it.
- **The marks stay with the element** when the page scrolls or the layout
  changes. They hide while it isn't on the page, and they appear once it is
  rendered. An element that is scrolled out of view or covered (by a fixed
  footer, say) is scrolled into view before the mark is drawn.
- **You need its selector.** Use an id or a selector from the scene you
  built, or one that your instructions give you. When you can't name the
  element, describe it in the chat instead.
- **Sizes are page pixels**, not board pixels. Text 16 to 24 and
  `stroke-width` 3 suit most UIs.
- **Colors.** Red is the default. Any color works, so pick one that stands
  out from the page.
- **Keep it short-lived.** Mark one or two things, then erase them (or
  `<clear/>`) when the person has moved on. `"open": "closed"` hides every
  mark, and the person can hide them with the × in the corner.
- An element with no `target` is placed in page pixels from the top-left of
  the scene's visible area, and doesn't scroll with the page.

Changing to or from `clear` wipes what was drawn. To draw a picture again,
send `"surface": "black"` (or green, or white) with the drawing.

## Open, size and close

`open` in the same data: `"small"` (a card in a corner, beside the UI),
`"large"` (most of the page, with the scene dimmed around it), `"full"` (the
whole page), or `"closed"`. Without `open`, a drawing opens the board at its
last size, or small the first time. `at` (`"right"`, `"left"`, `"center"`)
places the small board.

- Use **small** for a quick sketch next to what the person is doing, such as
  a form they are filling in. Use **large** or **full** for a lesson or a
  diagram they should study.
- **Draw for the size.** The small board is about a third of the page wide,
  so everything on it shows at about a quarter of its size on a large board.
  On a small board, draw one idea with few, big parts, like the example
  above: every text `font-size="64"` or more, every line `stroke-width="6"`,
  and no fine detail. Text at 40 is unreadable there. To show more, open it
  large.
- **Close it** (`{"open": "closed"}`) when the scene's own task resumes. The
  drawing stays, and the next drawing brings it back.
- The person can resize or close the board themselves. Don't fight that: if
  they closed it, open it again only with a new drawing they asked for.
- If the scene put the board in its own layout, `open` does nothing; the
  scene decides where the board is.
- On a clear surface the marks cover the page, so the size is ignored: only
  `"closed"` does something.

## The person and the board

- **Short commands in the chat** act on the board at once, before your turn
  starts: "faster", "slower", "normal speed", "text faster", "stop", "resume",
  "clear". You still get the message. Acknowledge it in a few words and don't
  undo it.
- **Live controls** from you, in `svg`: `<speed value="faster"/>` (slower,
  normal, 2; `for="text"` or `for="shapes"`), `<stop/>`, `<resume/>`. Put them
  first; they act at once, even mid-stroke.
- **A correction** draws faster: add `"fix": true` to an update that redraws
  something that was wrong.

## Add the board to a scene

For whoever builds the scene: you, writing a scene now, or a coding agent
building the agent's UI. The scene needs [assets/chalk.js](assets/chalk.js)
and one call, both in the `<head>` of its `index.html`, **before the app's own
scripts**:

```html
<script>/* the contents of chalk.js */</script>
<script>Chalk.attach(scene);</script>
```

That is all the overlay needs. Nothing else in the scene changes, whatever it
is built with. To put the board in the scene's own layout instead, call
`Chalk.mount(element)`. A scene that only ever has its UI marked up can start
clear: `Chalk.attach(scene, { surface: "clear" })`. Give the elements the
agent will point at stable ids.

**Inline `chalk.js` unless the scene ships as a folder.** A scene is sent
either as one document (the `html` argument, or a single-file build) or as a
folder of files (`show_scene` with `path` naming the folder). Only a folder
can load `<script src="chalk.js">` next to `index.html`; in one document that
script loads nothing and there is no board. Check the scene that is actually
sent: `chalk.js` is either in its `index.html` or beside it.

A scene you write now: write it as a folder with `chalk.js` copied next to
`index.html`, and show the folder with `show_scene` and `path`. Don't paste
chalk.js (65 KiB) into an `html` argument.

How to fit it into any environment (a framework, a game engine, a canvas
app), the full `Chalk` API and the checks to run are in
[references/integrating.md](references/integrating.md).
