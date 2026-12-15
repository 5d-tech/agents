"""Build the book art from /Designs (blank pages, both bindings).

    .venv/bin/python app/scripts/book/build_book.py [--debug DIR]

Writes app/src/components/book/assets/ and
app/src/components/book/layout.generated.ts.

- open_<binding>.png: the flat open book (final-pngs/exec-d1f65014...) cut from
  its grey background, with the sample text erased so the pages can be
  written on. The ink is found as pixels much darker than the local median of
  the parchment, and filled from the parchment around it (normalized blur)
  plus a little grain.
- closed_<binding>.png: the closed books from final-pngs/books-closed-and-open,
  cut from their beige background. They fly in from the shelf when a book
  opens.
- turn_<binding>.png: the turning leaf from the page-turn pose sheet,
  frames 02 Lift, 03 Rise, 04 Cross and 05 Lower, in a strip. The sheet draws
  the book in perspective, so only the leaf is used: each is cut out along a
  hand-traced outline, its text erased (the outline kept), and stretched from
  the frame's book (page top to page bottom, cover edge to cover edge) onto
  the flat book's. Frames are taller than the book: the leaf rises above it.
- The art is red. The green Lore Library binding is the red cover recoloured
  (luminance kept), since the flat open book only exists in red.
"""

import argparse
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage as ndi

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scholar'))
from build_sprites import downscale, save_png, write_generated_ts  # noqa: E402

ROOT = Path(__file__).resolve().parents[3]
FINAL = ROOT / 'Designs/final-pngs'
OUT = ROOT / 'app/src/components/book/assets'

OPEN = FINAL / 'exec-d1f65014-00da-4587-a244-7087f463c6ff.png'
CLOSED = FINAL / 'books-closed-and-open.png'

# Source px per sprite px.
OPEN_FACTOR = 2.0
CLOSED_FACTOR = 2.0

# Writing areas on the open book, in source px: (x0, y0, x1, y1). Ink inside
# these is erased; the same rects (as fractions) place the text fields.
PAGES = {
    'left': (128, 32, 712, 1024),
    'right': (782, 32, 1368, 1024),
}
# Inside each page: the title band and the page-number band, as rows.
TITLE_ROWS = (40, 112)
NUMBER_ROWS = (992, 1020)

# The closed books on their sheet: (x0, y0, x1, y1), generous.
CLOSED_BOXES = {
    'red': (0, 70, 520, 460),
    'green': (0, 555, 520, 960),
}

TURN_SHEET = ROOT / 'Designs/pose-sheets-and-face-textures/book-page-turn-pose-sheet.png'
# Each frame: its cell on the sheet, the book in it (cover left, page top,
# cover right, page bottom, in cell px) and the leaf outline (cell px).
TURN_FRAMES = [
    ((512, 425, 1024, 690), (13, 47, 499, 192),
     [(258, 50), (420, 33), (433, 35), (450, 57), (470, 140), (407, 187), (377, 197), (258, 192)]),
    ((1024, 425, 1536, 690), (10, 47, 498, 192),
     [(258, 50), (380, 0), (387, 13), (415, 108), (320, 187), (258, 187)]),
    ((0, 688, 512, 952), (12, 47, 503, 202),
     [(250, 3), (270, 0), (293, 47), (302, 100), (290, 150), (273, 200), (267, 213), (253, 213), (252, 50)]),
    ((512, 688, 1024, 952), (14, 47, 498, 202),
     [(170, 0), (200, 3), (250, 47), (253, 50), (250, 213), (127, 133), (140, 83)]),
]
# Sprite px above the book the strip leaves for the rising leaf.
TURN_HEADROOM = 150

GREEN = np.array([0.42, 0.78, 0.62])  # tint for the recoloured cover


def rgba(path):
    return np.asarray(Image.open(path).convert('RGBA')).copy()


def cut_background(im, tolerance, shadow=False):
    """Clear everything connected to the image border whose colour is close
    to the border's median colour. With `shadow`, also clear the darker,
    same-hue drop shadow under the book."""
    rgb = im[..., :3].astype(int)
    border = np.concatenate([rgb[0], rgb[-1], rgb[:, 0], rgb[:, -1]])
    bg = np.median(border, 0)
    near = np.abs(rgb - bg).sum(-1) < tolerance
    if shadow:
        # A shadow is the background colour scaled down: same proportions.
        lum = rgb.sum(-1) / max(bg.sum(), 1)
        expected = bg[None, None, :] * lum[..., None]
        near |= (np.abs(rgb - expected).sum(-1) < 26) & (lum > 0.45)
    lab, _ = ndi.label(near)
    edge = set(np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]]))) - {0}
    out = im.copy()
    out[np.isin(lab, list(edge)), 3] = 0
    # Drop specks left in the background, keep the book.
    lab, n = ndi.label(out[..., 3] > 0)
    sizes = ndi.sum(np.ones_like(lab), lab, range(1, n + 1))
    out[(lab != np.argmax(sizes) + 1), 3] = 0
    return out


def erase_ink(im, rect, rng):
    x0, y0, x1, y1 = rect
    page = im[y0:y1, x0:x1, :3].astype(float)
    lum = page @ [0.3, 0.59, 0.11]
    paper = ndi.median_filter(lum, size=21)
    ink = lum < paper - 28
    ink = ndi.binary_dilation(ink, iterations=2)
    keep = (~ink).astype(float)
    filled = np.empty_like(page)
    for c in range(3):
        num = ndi.gaussian_filter(page[..., c] * keep, 7)
        den = ndi.gaussian_filter(keep, 7)
        filled[..., c] = num / np.maximum(den, 1e-3)
    grain = rng.normal(0, 3.5, lum.shape)[..., None]
    page[ink] = np.clip(filled + grain, 0, 255)[ink]
    im[y0:y1, x0:x1, :3] = page.astype(np.uint8)


def recolour_green(im):
    """Red leather and red ink to green; gold, parchment and dark edges stay."""
    rgb = im[..., :3].astype(float)
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    red = (r > g * 1.9) & (r > b * 1.6) & (im[..., 3] > 0)
    lum = rgb @ [0.3, 0.59, 0.11]
    tinted = lum[..., None] * GREEN / (GREEN @ [0.3, 0.59, 0.11])
    out = im.copy()
    out[red, :3] = np.clip(tinted[red], 0, 255).astype(np.uint8)
    return out


def quantize(im, colours=64):
    pixels = im[im[..., 3] > 0][:, :3]
    pal = Image.fromarray(pixels.reshape(1, -1, 3)).quantize(colours, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
    rgb = Image.fromarray(im[..., :3]).quantize(palette=pal, dither=Image.Dither.NONE).convert('RGB')
    return np.concatenate([np.asarray(rgb), im[..., 3:]], -1)


def turn_frames(open_size):
    """The leaf frames, mapped onto the flat open book (sprite px)."""
    from PIL import ImageDraw

    sheet = rgba(TURN_SHEET)
    w, h = open_size
    page_top = round(PAGES['left'][1] / OPEN_FACTOR)
    page_bottom = round(PAGES['left'][3] / OPEN_FACTOR)
    rng = np.random.default_rng(3)
    frames = []
    for (x0, y0, x1, y1), (bl, bt, br, bb), outline in TURN_FRAMES:
        cell = sheet[y0:y1, x0:x1].copy()
        mask = Image.new('L', (cell.shape[1], cell.shape[0]), 0)
        ImageDraw.Draw(mask).polygon(outline, fill=255)
        mask = np.asarray(mask) > 0
        # Erase text inside the leaf, but not its inked outline.
        inner = ndi.binary_erosion(mask, iterations=4)
        ys, xs = np.where(inner)
        box = (xs.min(), ys.min(), xs.max() + 1, ys.max() + 1)
        sub = cell[box[1]:box[3], box[0]:box[2]].copy()
        before = sub.copy()
        erase_ink(sub, (0, 0, sub.shape[1], sub.shape[0]), rng)
        keep = inner[box[1]:box[3], box[0]:box[2]]
        before[keep] = sub[keep]
        cell[box[1]:box[3], box[0]:box[2]] = before
        cell[..., 3] = np.where(mask, 255, 0)
        # Book box in the cell -> flat book (with headroom above).
        sx = w / (br - bl)
        sy = (page_bottom - page_top) / (bb - bt)
        big = Image.fromarray(cell).resize((round(cell.shape[1] * sx), round(cell.shape[0] * sy)), Image.LANCZOS)
        frame = Image.new('RGBA', (w, h + TURN_HEADROOM))
        frame.alpha_composite(big, (round(-bl * sx), round(TURN_HEADROOM + page_top - bt * sy)))
        a = np.asarray(frame).copy()
        a[..., 3] = np.where(a[..., 3] >= 128, 255, 0)
        frames.append(a)
    return frames


def frac(v, total):
    return round(v / total, 5)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--debug', type=Path)
    args = parser.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    rng = np.random.default_rng(7)

    book = cut_background(rgba(OPEN), 40)
    for rect in PAGES.values():
        erase_ink(book, rect, rng)
    h, w = book.shape[:2]

    layout = {'open': {'size': None, 'pages': {}}, 'closed': {}}
    for binding, art in (('red', book), ('green', recolour_green(book))):
        sprite = quantize(downscale(Image.fromarray(art), OPEN_FACTOR), 96)
        save_png(sprite, OUT / f'open_{binding}.png')
        layout['open']['size'] = [sprite.shape[1], sprite.shape[0]]
        if args.debug:
            args.debug.mkdir(parents=True, exist_ok=True)
            Image.fromarray(art).save(args.debug / f'open_{binding}_full.png')

    for side, (x0, y0, x1, y1) in PAGES.items():
        layout['open']['pages'][side] = {
            # Fractions of the book image: x, y, w, h.
            'rect': [frac(x0, w), frac(y0, h), frac(x1 - x0, w), frac(y1 - y0, h)],
            'title': [frac(TITLE_ROWS[0] - y0, y1 - y0), frac(TITLE_ROWS[1] - y0, y1 - y0)],
            'number': [frac(NUMBER_ROWS[0] - y0, y1 - y0), frac(NUMBER_ROWS[1] - y0, y1 - y0)],
        }

    leaves = turn_frames(layout['open']['size'])
    strip = np.concatenate(leaves, 1)
    for binding, art in (('red', strip), ('green', recolour_green(strip))):
        save_png(quantize(art, 96), OUT / f'turn_{binding}.png')
    layout['turn'] = {'frames': len(leaves), 'size': [leaves[0].shape[1], leaves[0].shape[0]], 'headroom': TURN_HEADROOM}

    sheet = rgba(CLOSED)
    for binding, (x0, y0, x1, y1) in CLOSED_BOXES.items():
        art = cut_background(sheet[y0:y1, x0:x1], 34, shadow=True)
        ys, xs = np.where(art[..., 3] > 0)
        art = art[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
        sprite = quantize(downscale(Image.fromarray(art), CLOSED_FACTOR), 64)
        save_png(sprite, OUT / f'closed_{binding}.png')
        layout['closed'][binding] = {'size': [sprite.shape[1], sprite.shape[0]]}

    write_generated_ts(
        OUT.parent / 'layout.generated.ts',
        '// Generated by app/scripts/book/build_book.py. Do not edit.',
        'ART',
        layout,
    )
    print(json.dumps(layout))


if __name__ == '__main__':
    main()
