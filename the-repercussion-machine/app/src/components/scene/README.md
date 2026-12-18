# StudyScene: the Scholar's study

The 960×540 pixel scene: the background art, a lamp flicker, and the
bookshelf, with a trapdoor swap between the two shelves.

```tsx
<StudyScene shelf="repercussion" scale={1.5} onSwap={(phase, to) => {}}>
  {/* overlays in scene pixels × scale, e.g. the Scholar at SCHOLAR_SPOT */}
</StudyScene>
```

- `shelf`: `'repercussion'` (the main one) or `'lore'` (The Lore Library).
  Changing it runs the swap. The shelf rumbles and its beacon flashes, the
  hatch under it slides open, and it sinks out of sight. The floor shakes,
  dust kicks up, the other shelf rises with a small overshoot, and the hatch
  closes. The whole swap takes 2.6s.
- `onSwap(phase, to)`: `rumble`, `open`, `drop`, `thud`, `rise`, `close`,
  `settled`. The playground uses `rumble` and `settled` to make the Scholar
  turn and watch.
- `instant`: while true, a change of `shelf` cuts to the new shelf with no
  swap and no `onSwap` calls (for restoring a saved view).
- `titles`: the books that hold writing, as `{ [shelf]: { [index]: title } }`.
  Their spine labels glow, and the title is the tooltip and part of the
  accessible name. Books not listed are empty.
- `selectedBook` / `onBookClick(index, rect)`: the books are clickable (`rect` is
  the book on screen). Index 0
  is the top-left book, numbered row by row, 8 per shelf (`BOOKS_PER_ROW`).
  Hovering or focusing a book lifts it with a gold edge. The selected book
  gets a tug, then stands pulled out of the shelf with two sparks circling
  it. Nothing opens yet. The shelf is a single tab stop, and the arrow keys
  move between books. Books can't be clicked during a swap.
- `scale`: CSS px per scene pixel. Any value works. The playground snaps it
  to whole device pixels when that costs little room (`fitScale`).
- Screen shake moves the children too, so the Scholar shakes with the room.
- `shelfX`: where the shelf stands, its centre in scene pixels. It defaults
  to `SHELF_SPOT.x`; the phone layout moves the shelf left to show more of
  the room.

`SCHOLAR_SPOT` and `SHELF_SPOT` (in `layout.ts`) are where each stands:
`x` is the centre and `floorY` is the row their feet are on. The Scholar
stands right of the window, so he hides little of the view.

## Art

`assets/` and `layout.generated.ts` are generated from `/Designs/final-pngs`:

```bash
.venv/bin/python app/scripts/scene/build_scene.py
```

The background is 1.41:1. To make it 16:9, the script trims 20px from the
top and 40px from the bottom. It then repeats a strip of brick wall whose two
ends match column for column (`WALL_STRIP_X`), so the join can't be seen
above the shelf. Only the flagstone floor is stretched. The shelves are
scaled to 404px, about 1.7× the Scholar. Book rects (`BOOKS`, relative to
the shelf's top-left) come from the cream spine labels. The labels give the
8×8 grid, and every book takes the size the cleanly measured ones agree on.
The script stops with an error if it doesn't find exactly 64.
