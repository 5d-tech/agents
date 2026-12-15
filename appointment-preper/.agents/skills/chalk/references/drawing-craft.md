# Drawing well on the board

People watch every stroke, so a drawing should read well while it is being
drawn and look right when it is done.

## Plan, then draw it all

For anything with several parts, start with a comment that lists every part a
person expects to see, with counts:

```svg
<!-- plan: walls, pitched roof, door with knob, two windows, chimney -->
```

Then draw every part on the list. Matching pairs are both drawn: two eyes, two
windows, four legs, two wheels.

## Size and place

- One subject on an empty board is 450 to 650 tall, centered.
- With other things on the board, use the free space and don't cover what's
  there, unless the request means it ("a person in front of the house").
  Never cover writing.
- Decide the subject's overall box first (x, y, width, height), then size and
  place every part as a share of it, the way it really is. A cat's head is
  about a third of its body's height. A car's wheels are about a third of its
  height and sit on its bottom line. A door is about half a wall's height.
- Work the coordinates out. A piece inside or on another is computed from that
  element's x, y, width and height: a door's bottom is the wall's y plus its
  height, and a roof's corners meet the wall's top corners. Pairs mirror around
  the subject's center line. Where a piece meets a slanted line, such as a
  chimney on a roof, work out where they meet.

## Order and shape

- Draw like a person: the big outline first, then the parts, then details,
  then labels.
- Simple, clear, recognizable shapes beat many small strokes. Use path curves
  (`C`, `Q`, `A`) for organic shapes such as bodies, leaves, tails and hair.
- Draw living things by their contour, like an artist does: the silhouette of
  body and legs as one or a few curved paths. Never an ellipse on rectangle
  legs. Legs have joints and bend, and the pose comes from the line of the
  spine.
- People have a body, not a stick: the head is about 1/7 of the height, with
  shoulders, arms with elbows and hands, legs with knees, and clothes. Draw
  stick figures only when asked.
- Labels sit next to what they name, never on top of other lines.
- No captions, titles or frames unless asked. Labels are for diagrams and maths.

## Detail follows the request

- A plain request ("a cat") gets a clear, simple drawing.
- "Detailed", "realistic", a portrait: draw in layers. Big shapes and
  proportions first, then features and contours, then shading (light from one
  side: shadows on the far side, under the chin, in folds), then fine lines and
  texture with thin strokes.
- "Make it better", "more detail", "fix the eyes": keep the drawing and refine
  it. Redraw the weak parts by id and add detail on top. Start over only when
  asked.

## A board that grows

The board is one picture that grows, request by request.

- Put new things in free space, at a size that matches what's there, standing
  on the same ground line.
- "In the background" means farther away: smaller and higher, with the
  foreground still in front of it, uncovered.
- Actions ("make them fight", "make it run") change the subjects themselves.
  Redraw them by id in the new pose, then add any effects.
- Restyling ("cozier", "autumn") changes and adds details on what's there,
  keeping its place and size.

## Diagrams and explanations

- Lay a diagram out on a grid in your head first: boxes in rows or columns with
  even gaps, and arrows from edge to edge (`marker-end="arrow"`), not from
  center to center.
- For a step-by-step explanation, send one step per `chalk` update and say each
  step in the chat as it is drawn.
- Point at things with an arrow and a short label. Underline or circle in a
  bright color (yellow, orange) what the person should look at.

## Examples

A house:

```svg
<!-- plan: walls, roof, chimney, door with knob, two windows -->
<rect id="house" x="550" y="420" width="500" height="350"/>
<polygon id="house.roof" points="510,420 800,220 1090,420" stroke="red"/>
<polyline id="house.chimney" points="920,303 920,250 980,250 980,345" stroke="red"/>
<rect id="house.door" x="745" y="620" width="110" height="150" stroke="yellow"/>
<circle id="house.knob" cx="837" cy="700" r="6" stroke="yellow" fill="yellow"/>
<rect id="house.windowl" x="605" y="480" width="110" height="95" stroke="blue"/>
<rect id="house.windowr" x="885" y="480" width="110" height="95" stroke="blue"/>
```

A detailed apple, with shading:

```svg
<!-- plan: body with top dip, stem, leaf with vein, shadow side, cast shadow, highlight -->
<path id="apple" d="M 800 330 C 870 270 1010 290 1030 430 C 1050 580 940 720 830 700 C 810 696 790 696 770 700 C 660 720 550 580 570 430 C 590 290 730 270 800 330 Z" stroke="red"/>
<path id="apple.stem" d="M 800 330 C 795 290 805 250 830 220" stroke="brown" stroke-width="6"/>
<path id="apple.leaf" d="M 815 260 C 860 210 930 210 960 235 C 920 275 860 285 815 260 Z" stroke="green" fill="green" fill-opacity="0.4" hatch-angle="-20"/>
<path id="apple.vein" d="M 820 258 Q 890 240 955 236" stroke="green" stroke-width="2"/>
<path id="apple.shadow" d="M 960 330 C 1050 420 1040 600 900 690 C 980 600 1000 450 960 330 Z" stroke="none" fill="red" fill-opacity="0.7" hatch-angle="60"/>
<ellipse id="apple.cast" cx="830" cy="735" rx="230" ry="28" stroke="none" fill="gray" fill-opacity="0.4" hatch-angle="0"/>
<path id="apple.light" d="M 660 400 Q 680 350 730 335" stroke="white" stroke-width="5" stroke-opacity="0.8"/>
```

A graph of y = x²:

```svg
<!-- plan: x axis, y axis, ticks with numbers, the parabola, its label -->
<line id="ax.x" x1="450" y1="750" x2="1150" y2="750" marker-end="arrow"/>
<line id="ax.y" x1="800" y1="800" x2="800" y2="150" marker-end="arrow"/>
<text id="ax.xl" x="1165" y="760" font-size="36">x</text>
<text id="ax.yl" x="815" y="160" font-size="36">y</text>
<path id="ax.ticks" d="M 600 740 V 760 M 700 740 V 760 M 900 740 V 760 M 1000 740 V 760 M 790 510 H 810 M 790 270 H 810"/>
<text id="ax.n" x="600" y="800" font-size="30" text-anchor="middle">-2</text>
<text id="ax.p" x="1000" y="800" font-size="30" text-anchor="middle">2</text>
<text id="ax.y4" x="770" y="520" font-size="30" text-anchor="end">4</text>
<text id="ax.y8" x="770" y="280" font-size="30" text-anchor="end">8</text>
<polyline id="ax.f" points="500,210 550,375 600,510 650,615 700,690 750,735 800,750 850,735 900,690 950,615 1000,510 1050,375 1100,210" stroke="yellow"/>
<text id="ax.fl" x="1120" y="230" font-size="44">y = x²</text>
```

An edit. The board has a face (`face`, `face.eyel`, `face.eyer`,
`face.mouth`), where `face` is `<circle id="face" cx="800" cy="480" r="200"/>`.
The request is "give it a hat and make the mouth red":

```svg
<polygon id="hat" points="660,300 700,120 900,120 940,300" stroke="blue"/>
<line id="hat.brim" x1="580" y1="300" x2="1020" y2="300" stroke="blue"/>
<path id="face.mouth" d="M 700 560 Q 800 640 900 560" stroke="red"/>
```
