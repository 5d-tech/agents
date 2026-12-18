# The board's SVG

Standard SVG, one element per line, on a board 1600 wide and 900 tall
(`viewBox="0 0 1600 900"`): x right, y down, center 800 450. Each element is
drawn in chalk as soon as the board receives it. Every element needs a unique
`id`. Anything the board doesn't know is skipped.

## Elements

```svg
<circle id="sun" cx="1300" cy="170" r="80" stroke="yellow"/>
<ellipse id="egg" cx="400" cy="500" rx="90" ry="120"/>
<rect id="house" x="550" y="420" width="500" height="350"/>          rx="20" rounds the corners
<line id="l1" x1="100" y1="800" x2="400" y2="800"/>
<polyline id="zig" points="100,100 150,50 200,100"/>
<polygon id="tri" points="700,600 800,420 900,600"/>
<path id="cat.tail" d="M 1000 600 C 1100 580 1120 480 1060 440"/>    any curve: M L H V C S Q T A Z, relative too
<text id="t1" x="200" y="150" font-size="48">Hello</text>
```

**Text** is handwritten in a single-stroke font. `x y` is the start of the
baseline. `text-anchor="middle"` centers it on x and `"end"` ends it there.
`font-size` 36 to 60 suits labels and words. The font has ASCII and
`° ± ² ³ · ½ × ÷`, so write simple maths as text: `x² + y² = r²`,
`F = m × a`, `½ b × h`.

## Attributes

| Attribute | What it does |
|---|---|
| `stroke` | The color: `white` (default), `yellow`, `orange`, `red`, `pink`, `purple`, `blue`, `green`, `gray`, `brown`, `black`, or `#rrggbb`. On a black or green board a color too dark to see becomes white. On a white board the colors are deeper, the default is black, and a color too light to see becomes black. On a clear surface the default is red and every color is drawn as given. |
| `stroke-width` | Default 4. Use 1 or 2 for fine detail such as hair, wrinkles and texture, and 6 to 10 for emphasis. |
| `stroke-opacity` | `0.5` gives lighter chalk, for soft or far-away lines. |
| `stroke-dasharray` | `"10 8"` draws dashed lines, for hidden edges, orbits and guides. |
| `marker-end`, `marker-start` | `"arrow"` puts an arrowhead on that end of a line, polyline or path. |
| `transform` | `rotate(30 800 450)`, `translate(…)`, `scale(…)`, `matrix(…)`. |
| `fill` | Shades a closed shape with chalk hatching (see below). |
| `target`, `origin`, `pad` | Clear surface only: pins the element to an element of the page (see below). |

## Shading

Chalk can't fill, so it hatches:

- `fill="<color>"` hatches a closed shape.
- `fill-opacity` sets how dark: 0.2 light, 0.5 medium (the default for a
  plain fill), 0.8 and above dark and cross-hatched.
- `hatch-angle="20"` turns the strokes. Vary the angle between areas and
  follow the form.
- `hatch="cross"` cross-hatches.
- `stroke="none"` with a fill shades with no outline. Draw a shadow as its
  own path over the area it darkens, such as `face.shadow` under the
  cheekbone.

Shade forms and shadows, not backgrounds. A big hatched sky or wall reads as
noise on a blackboard.

## Pinned to the page

On a clear surface (`"surface": "clear"`) the numbers are CSS pixels of the
page, and `target="<CSS selector>"` pins an element to the first element of
the page that the selector matches. The mark moves with it and hides while
it is gone.

```svg
<rect id="box" target="#total"/>                                     a box around it
<ellipse id="loop" target="#email" stroke="orange"/>                 a loop around it
<circle id="ring" target=".avatar" pad="10"/>                        a circle around it
<line id="under" target="#submit" stroke="blue"/>                    a line under it
<text id="note" target="#email" origin="right" x="16" y="7" font-size="20">here</text>
<path id="arrow" target="#submit" d="M -90 -50 Q -50 -50 -8 -8" marker-end="arrow"/>
```

A `rect`, `ellipse`, `circle` or `line` with no geometry takes its shape from
the element's box, and `pad` is the room around it (default 6). Any other
element, or one with geometry, is placed from the box's top-left corner, or
from the point `origin` names: `top-left`, `top`, `top-right`, `left`,
`center`, `right`, `bottom-left`, `bottom`, `bottom-right`. Negative numbers
go left of it or above it.

## Ids and editing

- Name the pieces of one thing `thing.piece`: `house.door`, `face.eyel`.
- Send an element again with the same id to change it: the old one is wiped
  and the new one drawn. Moving or resizing is the same element with new
  coordinates.
- `<erase id="sun"/>` erases an element. Several ids go in one attribute:
  `<erase id="sun cloud"/>`. Erasing `house` also erases every `house.*`
  piece.
- `<clear/>` wipes the board. To start over, send it first, then the new
  drawing.
- **Redo**: when a new drawing replaces one on the board ("another try",
  "instead", "no, a …"), erase the old one first, or clear the board if it is
  the only thing there. Never draw a new version on top of the old one.
- Sending an element again exactly as it is does nothing.

## Comments and controls

- `<!-- plan: walls, roof, door with knob, two windows -->` is a comment and
  draws nothing. Use it to plan (see drawing-craft.md).
- `<speed value="faster"/>`: also `slower`, `normal`, or a number such as `2`.
  Add `for="text"` or `for="shapes"` to change one kind of stroke only.
- `<stop/>` pauses the pen where it is, and `<resume/>` carries on.

Controls act at once, even in the middle of a stroke, so put them before the
drawing in the same `svg`.
