# ScholarAvatar: the Scholar

The Repercussion Machine's avatar: a 16-bit sprite built from the art in
`/Designs` and drawn on a canvas at its true resolution (about 240px tall, sized for
the 960×540 study in `../scene`).
The canvas is scaled up with nearest-neighbour, so motion lands on the pixel
grid the way it did on the SNES.

```tsx
import { ScholarAvatar, ScholarPortrait, useScholarSpeech } from './components/scholar_avatar'

const speech = useScholarSpeech(line.text)          // typewriter + lip sync

<ScholarAvatar
  ref={handle}            // handle.nod(), handle.startle(), handle.gesture('open')
  pose="auto"             // he picks (default); or 'behind' | 'clasped' | 'chin' | 'sides' | 'stand' | 'ponder' | 'profile'
  expression="stern"      // see below
  viseme={speech.viseme}  // drives the mouth; or talking={true} for auto flap
  facing="right"          // 'left' mirrors the sprite
  motes                   // embers: true = ambient drift, 'surge' = thinking hard
  thought                 // RPG "..." over his head
  pixelScale="fit"        // or a whole number: CSS px per sprite pixel
/>

<ScholarPortrait expression="stern" viseme={speech.viseme} pixelScale={2} />
<p>{speech.shown}</p>
```

`ScholarAvatar` draws on a 192×272 stage (`STAGE_W`, `STAGE_H`) with his
feet centred on row `STAGE_FLOOR_Y` (266). `ScholarPortrait` is 96×96 (`PORTRAIT_W`,
`PORTRAIT_H`) and is meant for the dialogue box.

Both are controlled: props say what he is doing, and the component handles
the timing (blinks, breath, lip flap, head bob, dissolves between poses).

## Playground

`npm run dev`, then open **/playground.html**. It is a separate entry from the
main app (`index.html`, `App.tsx`): the study scene (`../scene`) with the
chat panel (`../chat`). Ask him something and he nods, ponders with the
embers surging, then answers with lip sync. The replies are canned. The
toolbar swaps the bookshelf and opens a controls drawer with every prop
(including the chat side; it sits on the right). Click a book and he nods
and gestures toward the shelf. Source: `src/playground/`.

## What animates

| Behaviour | How |
| --- | --- |
| Breathing | Everything above the belt rises 1px on the in-breath (3.9s cycle) |
| Blinks | Irregular clock (2.4–6.6s); sometimes a double blink. Every pose blinks |
| Talking | Mouth changes at about 8Hz. `useScholarSpeech` picks the shape from the letters; `talking` flaps at random |
| Head | Dips on every third syllable and leans ±1px as he talks; `nod()` is a slow one-shot |
| Stance (`auto`) | Waiting: hands behind his back, shifting between three takes every 6–12s, now and then clasping his hands or putting a hand to his chin for 5–9s. Talking: mostly hands clasped, sometimes behind his back, and an open-handed gesture now and then. Every change dissolves |
| Hands | Gestures play on the `stand` pose, a frame at a time: `small`, `left`, `right` or `open` (both palms out). In `auto`, `gesture()` borrows the stand pose for as long as the gesture lasts |
| Pose change | 4×4 ordered-dither dissolve over 320ms |
| Embers | 1px motes that drift up and twinkle, with an occasional cross spark. Ambient by default in the playground; `'surge'` while he thinks |

## Expressions

These come from `Designs/pose-sheets-and-face-textures/avatar-face-expressions.png`:
`neutral`, `smile`, `laugh`, `serene`, `pondering` (eyes up), `concerned`,
`stern`, `surprised`, `worried`, `angry`, `skeptical`, `grave`.

The everyday poses come from `Designs/.../avatar-idle-pose-reference.png`:
`behind` (three takes), `clasped`, `chin` and `sides`. `stand` is the
reference sheet's A-pose with its arms cut off at the shoulder and
pre-rotated (`ARM_ANGLES` in the build script). Rest hangs them at his sides,
and the top of the range is the open-hands gesture.

Every front-on pose, and the portrait, has all the faces. `ponder` (the
final hero art) and `profile` (side view, for turning to the shelves) have
one face each, and they still blink.

Each face is split into three bands: brows, eyes and mouth. A blink swaps
only the eyes. Talking swaps only the mouth, so a stern face stays stern
while he speaks. Happy and pained moods use their own open mouths (see
`VISEMES` in `face.ts`).

## Files

| File | What |
| --- | --- |
| `ScholarAvatar.tsx` | full-body component and render loop |
| `ScholarPortrait.tsx` | dialogue-box bust |
| `face.ts` | blink and mouth timing, and the expression → sheet-column mapping |
| `arms.ts` | stand-pose arm frames and gestures |
| `director.ts` | what `auto` does: stance while waiting and while talking |
| `useScholarSpeech.ts` | typewriter text with lip sync, plus `visemeForChar` |
| `pixels.ts` | sheet loading, face-band drawing, pixel-scale fitting |
| `rig.generated.ts` | rects, anchors and slice rows (**generated**) |
| `sprites/` | sprite sheets (**generated**) |

## Rebuilding the sprites

When the art in `/Designs` changes:

```bash
python3 -m venv .venv && .venv/bin/pip install 'pillow>=12.1.0' numpy scipy
.venv/bin/python app/scripts/scholar/build_sprites.py --debug /tmp/scholar-debug
```

The script cuts the 16 heads, cleans the red matte fringe and aligns them.
It finds each idle-sheet head by template match, scales each figure to the
stand pose's height, and gives it the faces the same way. It
pastes each inner face onto the A-pose and onto the portrait head. It cuts
the A-pose's arms off along a line from the outer shoulder to the armpit and
renders each arm turned in by every angle in `ARM_ANGLES`. Then it
box-filters everything down to the sprite grid and quantizes it to one shared
64-colour palette. Last, it writes the face and arm atlases and
`rig.generated.ts`.
`--debug` writes zoomed contact sheets you can check. The hand-placed
numbers are at the top of the script: the head fit on the A-pose, the face
bands, the motion slice rows and the eyelid boxes for `ponder` and `profile`.

## Why not Rive

The chef in Fridge-Forge is vector cut-out art authored in Rive. The Scholar
is raster pixel art, and Rive would smooth his pixels. A hand-rolled canvas
keeps the grid intact, adds no runtime dependency, and lets the expression
sheet be used as it is.
