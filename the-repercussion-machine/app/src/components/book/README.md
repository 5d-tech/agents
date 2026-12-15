# OpenBook: a book you can write in

A book opened to a two-page spread, filling its parent. Each page has a
title, an ornamental rule, a body and a page number, and you can type in all
of them.

```tsx
<div style={{ position: 'relative' }}>   {/* the area the book may cover */}
  <OpenBook
    binding="red"                 // 'red' (Repercussion Machine) | 'green' (Lore Library)
    label="The Lore Library · shelf 1, book 6"
    pages={pages}                 // BookPage[]: { title, body }
    onPagesChange={setPages}
    readOnly={false}              // true: read only, no "New page"
    single={false}                // true: one page at a time, for a phone
    page={1}                      // the page it opens at (1-based)
    from={rect}                   // optional screen rect it flies in from
    onClose={() => setOpen(false)}
    ref={handle}                  // handle.close() closes it, with the animation
  />
</div>
```

- **Size:** it covers its positioned parent, dims it, and fits the spread
  inside with room for the page controls. The parent decides how much of the
  page that is, so the playground puts it over the scene and the chat stays
  free.
- **Opening:** the closed book flies from `from` to the middle in stepped
  frames, the cover folds, and the spread unfolds from the spine. Closing
  plays it backwards, then calls `onClose`. Esc, the Close button, or a click
  outside the book closes it.
- **Pages:** every page is its own writing, with its own title and body. A
  body longer than the page scrolls inside it. **＋ New page** (in the bar,
  or on the empty right page of an odd-length book) adds a page, flips to it
  and puts the cursor in its title. ◂ ▸ flip between spreads.
- **Flip:** the leaf from the page-turn pose sheet (lift, rise, cross,
  lower) plays over the spread at 80ms a frame, mirrored when turning back.
  The page being uncovered shows its new contents at once; the page the leaf
  lands on changes when it lands.
- Writing persists through `onPagesChange`; storage is the caller's job (the
  playground uses localStorage, the app sends it to the agent).
- **One page at a time:** `single` shows one page of the spread, with text
  of at least 16px. Next and previous move a page (sliding across a spread,
  turning the leaf between spreads), a swipe turns, the bar counts single
  pages, Close moves to the top corner, and the book does not take focus
  when it opens. On a screen held sideways the bar stands beside the book.
- **Read-only:** `readOnly` keeps the pages from being edited and hides
  "New page". The app opens The Lore Library's books this way: only the
  Scholar writes there.
- `prefers-reduced-motion` skips the flights and turns.
- Typeface: Crimson Pro (loaded by the page), falling back to Georgia. Text
  sizes are container units of the spread, so they scale with the book.

## Art

`assets/` and `layout.generated.ts` are generated from `/Designs/final-pngs`:

```bash
.venv/bin/python app/scripts/book/build_book.py [--debug DIR]
```

The open book is `exec-d1f65014…png` with its sample text erased. Ink is found
as pixels much darker than the parchment around them and filled from that
parchment. The closed books come from `books-closed-and-open.png`, cut from
their background and shadow. The flat open book only exists in red, so the
green binding is a luminance-keeping recolour of its red leather.

The flip comes from `book-page-turn-pose-sheet.png`. Its book is drawn in
perspective, so only the leaf is used. The script traces each leaf outline
by hand (`TURN_FRAMES` in the script), erases the text while keeping the
inked edge, and stretches the frame's pages onto the flat book's pages,
leaving headroom for the leaf rising above it. If you redraw the sheet,
update those outlines. A flat-view turn sheet would need only boxes, not
outlines.
