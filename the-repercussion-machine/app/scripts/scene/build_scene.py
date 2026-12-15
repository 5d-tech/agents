"""Build the study scene's art from /Designs at scene resolution (960x540).

    .venv/bin/python app/scripts/scene/build_scene.py

Writes app/src/components/scene/assets/ and
app/src/components/scene/layout.generated.ts (image sizes).

- The background is 1.41:1. It is made 16:9 by trimming 20px off the top and
  40px off the bottom, repeating a lamp-free strip of the brick wall (the
  bookshelf stands in front of it) and stretching only the flagstone floor,
  which hides stretching well. Then it is box-filtered to 960x540.
- Both bookshelves are cut from their matte and scaled to SHELF_HEIGHT.
- Every book on a shelf is found from the cream label on its spine and grown
  out to the dark shelf back around it. Those rects (relative to the shelf's
  top-left) make the books clickable.
Shares the downscale/palette helpers with the Scholar's sprite build.
"""

import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage as ndi

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scholar'))
from build_sprites import (  # noqa: E402
    apply_palette,
    clean_matte,
    downscale,
    rgba,
    save_png,
    write_generated_ts,
)

ROOT = Path(__file__).resolve().parents[3]
FINAL = ROOT / 'Designs/final-pngs'
OUT = ROOT / 'app/src/components/scene/assets'

BACKGROUND = FINAL / 'exec-55c9bde5-e72c-4c03-8e50-b0794fbe3188.png'
SHELVES = {
    'repercussion': FINAL / 'mechanical-bookshelf.png',
    'lore': FINAL / 'exec-24dd61b5-6d51-408c-8b82-a72bb6b4f3d7.png',
}

SCENE = (960, 540)
TRIM_TOP, TRIM_BOTTOM = 20, 40
WALL_BASE = 818  # row where the wall meets the floor, after trimming
WALL_STRIP_X = 815  # start of the repeated strip: its ends match column for column
SHELF_HEIGHT = 404
BG_COLOURS = 96
SHELF_COLOURS = 64


def widen(bg):
    bg = bg[TRIM_TOP:bg.shape[0] - TRIM_BOTTOM]
    h, w = bg.shape[:2]
    width = round(h * SCENE[0] / SCENE[1])
    strip = slice(WALL_STRIP_X, WALL_STRIP_X + width - w)
    wall = bg[:WALL_BASE]
    wall = np.concatenate([wall[:, :strip.stop], wall[:, strip], wall[:, strip.stop:]], 1)
    floor = np.asarray(Image.fromarray(bg[WALL_BASE:]).resize((width, h - WALL_BASE), Image.LANCZOS))
    return np.concatenate([wall, floor], 0)


def find_books(sprite):
    """Rects [x, y, w, h] of all 64 books, row by row.

    The books stand on an 8x8 grid. Their cream spine labels give the grid:
    label centres are clustered into 8 columns and 8 rows (stray highlights on
    the brass frame don't repeat, so they drop out). Each book then grows from
    its label while most of the row or column across it is lit (the shelf
    back is dark), and every book takes the size the clean ones agree on.
    """
    rgb = sprite[..., :3].astype(int)
    lit = (rgb @ [0.3, 0.59, 0.11] >= 48) & (sprite[..., 3] > 0)
    cream = (rgb[..., 0] > 190) & (rgb[..., 1] > 160) & (rgb[..., 2] > 110) & (sprite[..., 3] > 0)
    lab, _ = ndi.label(cream)
    centres = []
    for sl in ndi.find_objects(lab):
        h, w = sl[0].stop - sl[0].start, sl[1].stop - sl[1].start
        if 5 <= w <= 16 and 3 <= h <= 10:
            centres.append(((sl[1].start + sl[1].stop) / 2, (sl[0].start + sl[0].stop) / 2))

    def grid(values):
        groups = []
        for v in sorted(values):
            if groups and v - groups[-1][-1] <= 6:
                groups[-1].append(v)
            else:
                groups.append([v])
        groups = sorted(groups, key=len, reverse=True)[:8]
        return sorted(round(float(np.median(g))) for g in groups)

    cols = grid([c[0] for c in centres])
    rows = grid([c[1] for c in centres])

    grown = []
    for cy in rows:
        for cx in cols:
            left, right, top, bottom = cx - 2, cx + 2, cy - 2, cy + 2
            while lit[top:bottom + 1, left - 1].mean() > 0.5:
                left -= 1
            while lit[top:bottom + 1, right + 1].mean() > 0.5:
                right += 1
            while lit[top - 1, left:right + 1].mean() > 0.5:
                top -= 1
            while lit[bottom + 1, left:right + 1].mean() > 0.5:
                bottom += 1
            grown.append((cx - left, cy - top, right - left + 1, bottom - top + 1))

    # The books are all one size, but shading inside a spine or a shelf board
    # behind it can stop or leak the growth. Take size and offset from the
    # books measuring the most common plausible height, and apply them to
    # every slot.
    # Plausible heights fill 55-85% of the gap between shelves.
    spacing = float(np.median(np.diff(rows)))
    heights = np.array([g[3] for g in grown if 0.55 * spacing <= g[3] <= 0.85 * spacing])
    common = np.bincount(heights).argmax()
    good = [g for g in grown if abs(g[3] - common) <= 1]
    dx, dy, w, h = (int(round(float(np.median([g[i] for g in good])))) for i in range(4))
    return [[cx - dx, cy - dy, w, h] for cy in rows for cx in cols]


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    layout = {}

    bg = widen(rgba(BACKGROUND))
    small = downscale(Image.fromarray(bg), bg.shape[1] / SCENE[0])
    small = apply_palette(small, quantizer(small, BG_COLOURS))
    save_png(small[..., :3], OUT / 'study.png')
    layout['study'] = {'size': [small.shape[1], small.shape[0]], 'wallBase': round(WALL_BASE * SCENE[1] / bg.shape[0])}

    for name, path in SHELVES.items():
        art = Image.fromarray(clean_matte(rgba(path)))
        art = art.crop(art.getbbox())
        sprite = downscale(art, art.height / SHELF_HEIGHT)
        sprite = apply_palette(sprite, quantizer(sprite, SHELF_COLOURS))
        save_png(sprite, OUT / f'{name}_shelf.png')
        books = find_books(sprite)
        assert len(books) == 64, f'{name}: found {len(books)} books, expected 8x8'
        layout[name] = {'size': [sprite.shape[1], sprite.shape[0]], 'books': books}

    write_generated_ts(
        OUT.parent / 'layout.generated.ts',
        '// Generated by app/scripts/scene/build_scene.py. Do not edit.',
        'ART',
        layout,
    )
    print(json.dumps(layout))


def quantizer(im, colours):
    pixels = im[im[..., 3] > 0][:, :3]
    strip = Image.fromarray(pixels.reshape(1, -1, 3))
    return strip.quantize(colours, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)


if __name__ == '__main__':
    main()
