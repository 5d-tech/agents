"""Build the Scholar's low-res sprite sheets from the art in /Designs.

    python3 -m venv .venv && .venv/bin/pip install 'pillow>=12.1.0' numpy scipy
    .venv/bin/python app/scripts/scholar/build_sprites.py [--debug DIR]

Everything the runtime needs is written to
app/src/components/scholar_avatar/sprites/ (PNGs) and
app/src/components/scholar_avatar/rig.generated.ts (rects, anchors, slices).

How it works
------------
1. The 16 heads on the expression sheet are cut out, cleaned of the red matte
   fringe and aligned to head 0 (cross-correlation on the inner face).
2. For each pose that can emote (the front "stand" pose and the dialogue
   portrait) the inner face of every head is pasted onto the base art at full
   resolution, so all 16 composites share hair, beard and body.
3. Every composite is box-filtered down to the sprite grid (3.125x for the
   full body) and the whole set is quantized to one shared 64-colour palette.
4. Only three bands differ between composites: brows, eyes and mouth. Those
   bands are cropped into a face atlas; the runtime layers them over the body.
5. The idle sheet's six front-facing poses (hands behind the back x3, arms
   at sides, hands clasped, hand on chin) get the same face rig. Each head is
   found by an FFT template match of head 0's inner face, and each figure is
   scaled to the stand pose's height.
6. The A-pose's arms are cut off at the shoulder (a line from the outer
   shoulder to the armpit) and pre-rotated about the shoulder. ARM_ANGLES[0]
   hangs them at his sides, which is his resting stance; the smaller angles
   lift them back toward the A-pose for gestures while he talks.
"""

import argparse
import json
import subprocess
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as ndi

ROOT = Path(__file__).resolve().parents[3]


def write_generated_ts(path, header, name, value):
    """Write a generated TypeScript module, formatted by the repository's Biome
    so the file passes the format check as written."""
    path.write_text(
        f'{header}\nexport const {name} = {json.dumps(value, indent=2)} as const;\n'
    )
    subprocess.run(['bunx', 'biome', 'format', '--write', str(path)], cwd=ROOT, check=True)

DESIGNS = ROOT / 'Designs'
OUT = ROOT / 'app/src/components/scholar_avatar/sprites'

FACE_SHEET = DESIGNS / 'pose-sheets-and-face-textures/avatar-face-expressions.png'
POSE_SHEET = DESIGNS / 'pose-sheets-and-face-textures/avatar-pose-reference.png'
FINAL = DESIGNS / 'final-pngs/red-robed-avatar.png'
IDLE_SHEET = DESIGNS / 'pose-sheets-and-face-textures/avatar-idle-pose-reference.png'

# The idle sheet: name -> cell (x0, y0, x1, y1) holding one figure. The three
# `behind_*` figures are near-identical takes, used as fidget frames.
IDLE_POSES = {
    'behind_a': (0, 0, 360, 720),
    'behind_b': (360, 0, 690, 720),
    'behind_c': (690, 0, 1024, 720),
    'sides': (0, 720, 360, 1536),
    'clasped': (360, 720, 690, 1536),
    'chin': (690, 720, 1024, 1536),
}
IDLE_PAD = 8  # source px around each figure

PALETTE_SIZE = 64
HEAD_CELL = 400  # aligned heads live on a 400x400 grid

# Face bands on the 400 grid (head 0 coordinates).
FACE_X = (112, 222)
BANDS = {
    'brow': (106, 131),
    'eyes': (131, 156),
    'mouth': (166, 218),
}
MOUTH_X = (134, 206)
# Ellipse that carries a head's inner face onto the base art.
FACE_ELLIPSE = (116, 100, 254, 230)

# Where head 0 sits on the A-pose (bottom right of the pose sheet): scale and
# origin of the 400 grid in pose sheet pixels. Found with a brute-force
# scale/offset search on the inner face (scale 0.40..0.70, 1px steps).
STAND_HEAD_FIT = (0.64, 641, 678)

# The full body is about 240 sprite px tall: the scene is 960x540 and the
# bookshelves stand about 1.7x his height.
POSES = {
    # name: (source, crop box in source px, downscale factor)
    'stand': (POSE_SHEET, (500, 688, 980, 1442), 3.125),
    'ponder': (FINAL, (185, 20, 830, 1520), 6.25),
    'profile': (POSE_SHEET, (118, 690, 368, 1440), 3.125),
}
PORTRAIT_CROP = (52, 14, 292, 254)  # on the 400 grid
PORTRAIT_FACTOR = 2.5

# Rows (sprite px, top of crop = 0) used by the runtime for motion.
#   head: rows that bob with the head while talking
#   breath: rows that rise on the in-breath (everything above the belt)
SLICES = {
    'stand': {'head': 40, 'breath': 94},
    'ponder': {'head': 54, 'breath': 106},
    'profile': {'head': 42, 'breath': 94},
}
# Hand-placed eyelids for the poses that cannot use the expression sheet:
# (x, y, w, h) in sprite px, painted with the surrounding skin tone.
LIDS = {
    'ponder': [(46, 21, 6, 4), (54, 20, 7, 3)],
    'profile': [(51, 23, 6, 3)],
}

# Degrees each arm is turned in toward the body, from rest (arms at his sides)
# to the open-handed A-pose of the reference sheet.
ARM_ANGLES = [22, 17, 12, 7, 2]

EXPRESSIONS = [
    'neutral', 'open', 'wide', 'round',
    'smile', 'laugh', 'serene', 'closed',
    'pondering', 'concerned', 'stern', 'surprised',
    'worried', 'angry', 'skeptical', 'grave',
]


def rgba(path):
    return np.asarray(Image.open(path).convert('RGBA'))


def clean_matte(im):
    """Binary alpha, minus the red/yellow matte fringe around the outside.

    Red is only stripped near the silhouette: lips and the inside of the
    mouth are red too and must survive.
    """
    im = im.copy()
    rgb = im[..., :3].astype(int)
    solid = im[..., 3] >= 128
    near_edge = ndi.distance_transform_edt(solid) <= 5
    red = (rgb[..., 0] > 140) & (rgb[..., 1] < 90) & (rgb[..., 2] < 90) & (rgb[..., 0] - rgb[..., 1] > 100)
    yellow = (rgb[..., 0] > 200) & (rgb[..., 1] > 180) & (rgb[..., 2] < 80)
    keep = solid & ~((red | yellow) & near_edge)
    keep = ndi.binary_opening(keep, iterations=1) | (keep & ~near_edge)
    im[..., 3] = np.where(keep, 255, 0)
    return im


def components(im, n):
    lab, count = ndi.label(im[..., 3] > 0)
    sizes = ndi.sum(np.ones_like(lab), lab, range(1, count + 1))
    order = np.argsort(sizes)[::-1][:n]
    return [ndi.find_objects((lab == i + 1).astype(int))[0] for i in order]


def gray(im):
    return (im[..., :3].astype(float) @ [0.3, 0.59, 0.11]) * (im[..., 3] > 0)


def cut_heads():
    sheet = clean_matte(rgba(FACE_SHEET))
    slices = components(sheet, 16)
    slices.sort(key=lambda sl: (round(sl[0].start / 300), sl[1].start))
    pad = 40
    heads = []
    for sl in slices:
        h, w = sl[0].stop - sl[0].start, sl[1].stop - sl[1].start
        cell = np.zeros((HEAD_CELL, HEAD_CELL, 4), np.uint8)
        cell[pad:pad + h, pad:pad + w] = sheet[sl]
        heads.append(cell)

    ref = gray(heads[0])
    rows, cols = slice(100, 260), slice(110, 250)
    aligned = []
    for head in heads:
        g = gray(head)
        best = None
        for dy in range(-30, 31):
            for dx in range(-30, 31):
                shifted = np.roll(np.roll(g, dy, 0), dx, 1)
                d = np.abs(ref[rows, cols] - shifted[rows, cols]).mean()
                if best is None or d < best[0]:
                    best = (d, dx, dy)
        aligned.append(np.roll(np.roll(head, best[2], 0), best[1], 1))
    return aligned


def face_mask(size):
    m = Image.new('L', (HEAD_CELL, HEAD_CELL), 0)
    ImageDraw.Draw(m).ellipse(FACE_ELLIPSE, fill=255)
    return m.resize((size, size), Image.NEAREST)


def paste_faces(base, heads, scale, ox, oy, keep=None):
    """One composite per head: base art with that head's inner face.

    `keep` (a bool mask over `base`) marks pixels the face must not cover,
    such as a hand raised to the chin.
    """
    size = round(HEAD_CELL * scale)
    mask = face_mask(size)
    if keep is not None:
        full = Image.new('L', base.size, 0)
        full.paste(mask, (ox, oy))
        full = np.asarray(full).copy()
        full[keep] = 0
        mask = Image.fromarray(full).crop((ox, oy, ox + size, oy + size))
    out = []
    for head in heads:
        im = base.copy()
        im.paste(Image.fromarray(head).resize((size, size), Image.LANCZOS), (ox, oy), mask)
        out.append(im)
    return out


def hand_over_face(art, scale, ox, oy):
    """Skin below the mouth: on these poses the chin is under the beard, so
    any skin there is a hand. Grown by 2px so its outline survives too."""
    rgb = art[..., :3].astype(int)
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    skin = (r > 150) & (g > 80) & (b < 150) & (r - b > 60) & (r - g > 20) & (art[..., 3] > 0)
    below = np.zeros_like(skin)
    below[max(0, oy + int(208 * scale)):] = True
    hand = skin & below
    lab, n = ndi.label(hand)
    if not n:
        return None
    sizes = ndi.sum(hand, lab, range(1, n + 1))
    big = np.isin(lab, [i + 1 for i, v in enumerate(sizes) if v > 40])
    return ndi.binary_dilation(big, iterations=2)


def downscale(im, factor):
    """Premultiplied box filter to the sprite grid, then binary alpha."""
    w, h = im.size
    size = (round(w / factor), round(h / factor))
    a = np.asarray(im).astype(float) / 255
    a[..., :3] *= a[..., 3:4]
    small = np.stack([
        np.asarray(Image.fromarray((a[..., c] * 255).astype(np.uint8)).resize(size, Image.BOX))
        for c in range(4)
    ], -1).astype(float)
    alpha = small[..., 3:4]
    colour = np.where(alpha > 0, small[..., :3] / np.maximum(alpha, 1) * 255, 0)
    return np.concatenate([np.clip(colour, 0, 255), np.where(alpha >= 110, 255, 0)], -1).astype(np.uint8)


def build_palette(images):
    pixels = np.concatenate([im[im[..., 3] > 0][:, :3] for im in images])
    strip = Image.fromarray(pixels.reshape(1, -1, 3))
    return strip.quantize(PALETTE_SIZE, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)


def apply_palette(im, palette):
    rgb = Image.fromarray(im[..., :3]).quantize(palette=palette, dither=Image.Dither.NONE).convert('RGB')
    return np.concatenate([np.asarray(rgb), im[..., 3:]], -1)


def grid_to_sprite(v, origin, scale, crop_origin, factor):
    return (origin + v * scale - crop_origin) / factor


def band_rects(scale, ox, oy, crop, factor):
    """Face band rects in sprite px for a 400-grid head placed at (ox, oy)."""
    def rect(x0, x1, y0, y1):
        sx0 = int(np.floor(grid_to_sprite(x0, ox, scale, crop[0], factor)))
        sx1 = int(np.ceil(grid_to_sprite(x1, ox, scale, crop[0], factor)))
        sy0 = int(np.floor(grid_to_sprite(y0, oy, scale, crop[1], factor)))
        sy1 = int(np.ceil(grid_to_sprite(y1, oy, scale, crop[1], factor)))
        return [sx0, sy0, sx1 - sx0, sy1 - sy0]
    return {
        'brow': rect(*FACE_X, *BANDS['brow']),
        'eyes': rect(*FACE_X, *BANDS['eyes']),
        'mouth': rect(*MOUTH_X, *BANDS['mouth']),
    }


def keep_band_rows_disjoint(rects):
    """Bands are stacked; never let rounding make them overlap."""
    b, e = rects['brow'], rects['eyes']
    if b[1] + b[3] > e[1]:
        b[3] = e[1] - b[1]
    return rects


def atlas(frames, rects):
    """Columns are expressions, rows are bands (brow, eyes, mouth)."""
    names = ['brow', 'eyes', 'mouth']
    cw = max(rects[n][2] for n in names)
    rows, y = {}, 0
    for n in names:
        rows[n] = y
        y += rects[n][3]
    sheet = np.zeros((y, cw * len(frames), 4), np.uint8)
    for i, frame in enumerate(frames):
        for n in names:
            x, ry, w, h = rects[n]
            sheet[rows[n]:rows[n] + h, i * cw:i * cw + w] = frame[ry:ry + h, x:x + w]
    return sheet, {'cellWidth': cw, 'rows': rows}


def paint_lids(sprite, boxes):
    """Closed-eye copy of a sprite: skin pulled over each eye box.

    Brow and beard sit right next to the eyes, so the lid colour is the
    median of the skin-toned pixels around the box, with a crease on top and
    a dark lash line near the bottom.
    """
    out = sprite.copy()
    for x, y, w, h in boxes:
        around = sprite[y - 3:y + h + 3, x - 3:x + w + 3, :3].reshape(-1, 3).astype(int)
        r, g, b = around.T
        skin = around[(r > g) & (g > b) & (r - b > 70) & (r > 150)]
        lid = np.median(skin, 0)
        crease = (lid * 0.82).astype(np.uint8)
        lash = (lid * 0.45).astype(np.uint8)
        out[y:y + h, x:x + w, :3] = lid.astype(np.uint8)
        out[y, x + 1:x + w - 1, :3] = crease
        out[y + h - 2, x + 1:x + w - 1, :3] = lash
    return out


def lid_patch(sprite, closed, boxes):
    x0 = min(b[0] for b in boxes)
    y0 = min(b[1] for b in boxes)
    x1 = max(b[0] + b[2] for b in boxes)
    y1 = max(b[1] + b[3] for b in boxes)
    return closed[y0:y1, x0:x1], [x0, y0, x1 - x0, y1 - y0]


def foot_anchor(sprite):
    """Centre of the lowest opaque rows: the point between the feet."""
    ys, xs = np.where(sprite[..., 3] > 0)
    bottom = ys.max()
    feet = xs[ys >= bottom - 6]
    return [int(round((feet.min() + feet.max()) / 2)), int(bottom) + 1]


def cut_arms(alpha):
    """Arm masks and shoulder pivots for the A-pose (crop coordinates).

    Each sleeve hangs clear of the robe below the armpit, so the armpit is the
    top of the first background gap between sleeve and body. The cut runs from
    a point on the outer shoulder, 112px above it, down to the armpit.
    """
    solid = alpha >= 128
    h, w = solid.shape
    yy, xx = np.mgrid[0:h, 0:w]
    arms = {}
    for side, (x0, x1) in (('left', (110, 210)), ('right', (270, 380))):
        armpit = None
        for y in range(240, 360):
            row = solid[y, x0:x1]
            xs = np.where(row)[0]
            if not len(xs):
                continue
            gap = np.where(~row[xs.min():xs.max() + 1])[0]
            if len(gap) >= 2:
                armpit = (x0 + xs.min() + int(gap.mean()), y)
                break
        py = armpit[1] - 112
        xs = np.where(solid[py])[0]
        pivot = (int(xs.min()) + 10, py) if side == 'left' else (int(xs.max()) - 10, py)
        cross = (armpit[0] - pivot[0]) * (yy - pivot[1]) - (armpit[1] - pivot[1]) * (xx - pivot[0])
        outside = cross > 0 if side == 'left' else cross < 0
        mask = solid & outside & (yy >= pivot[1] - 40) & (yy < 480)
        lab, n = ndi.label(mask)
        sizes = ndi.sum(mask, lab, range(1, n + 1))
        arms[side] = (lab == np.argmax(sizes) + 1, pivot)
    return arms


def rotate_arm(art, mask, pivot, degrees):
    arm = art.copy()
    arm[~mask] = 0
    # Premultiplied, so the edges don't pick up a dark fringe.
    return Image.fromarray(arm).convert('RGBa').rotate(degrees, resample=Image.BICUBIC, center=pivot).convert('RGBA')


def arm_atlas(frames):
    """One row per arm, one cell per angle; each frame cropped to its pixels."""
    cells = {side: [] for side in frames}
    cw = ch = 0
    for side, sprites in frames.items():
        for sprite in sprites:
            ys, xs = np.where(sprite[..., 3] > 0)
            box = (xs.min(), ys.min(), xs.max() + 1, ys.max() + 1)
            cells[side].append((sprite[box[1]:box[3], box[0]:box[2]], box))
            cw = max(cw, box[2] - box[0])
            ch = max(ch, box[3] - box[1])
    sheet = np.zeros((ch * len(cells), cw * len(ARM_ANGLES), 4), np.uint8)
    rects = {}
    for r, (side, items) in enumerate(cells.items()):
        rects[side] = []
        for c, (pix, (x0, y0, x1, y1)) in enumerate(items):
            sheet[r * ch:r * ch + (y1 - y0), c * cw:c * cw + (x1 - x0)] = pix
            # [atlas x, atlas y, w, h, sprite x, sprite y]
            rects[side].append([int(v) for v in (c * cw, r * ch, x1 - x0, y1 - y0, x0, y0)])
    return sheet, rects


def fit_head(head, art):
    """Scale and 400-grid origin that put `head`'s inner face on `art`'s head.

    Sum-of-squared-differences template match, via FFT, over the top 30% of
    the figure for scales 0.40 to 0.79.
    """
    from scipy.signal import fftconvolve

    def grey(a):
        return a[..., :3].astype(float) @ [0.3, 0.59, 0.11]

    region = grey(art[:int(art.shape[0] * 0.3)])
    best = None
    for scale in np.arange(0.40, 0.80, 0.01):
        size = int(HEAD_CELL * scale)
        small = np.asarray(Image.fromarray(head).resize((size, size), Image.LANCZOS))
        r0, r1, c0, c1 = (int(v * scale) for v in (110, 250, 125, 245))
        t = grey(small)[r0:r1, c0:c1]
        # Mean squared difference at every offset, comparable across scales.
        ssd = fftconvolve(region ** 2, np.ones_like(t), mode='valid') - 2 * fftconvolve(region, t[::-1, ::-1], mode='valid')
        ssd = (ssd + (t ** 2).sum()) / t.size
        y, x = np.unravel_index(np.argmin(ssd), ssd.shape)
        if best is None or ssd[y, x] < best[0]:
            best = (ssd[y, x], round(float(scale), 2), int(x - c0), int(y - r0))
    return best[1:]


def idle_poses(heads, height):
    """Each idle figure with all 16 faces, at `height` sprite px tall."""
    sheet = clean_matte(rgba(IDLE_SHEET))
    poses = {}
    for name, (x0, y0, x1, y1) in IDLE_POSES.items():
        ys, xs = np.where(sheet[y0:y1, x0:x1, 3] > 0)
        crop = (x0 + xs.min() - IDLE_PAD, y0 + ys.min() - IDLE_PAD, x0 + xs.max() + 1 + IDLE_PAD, y0 + ys.max() + 1 + IDLE_PAD)
        art = sheet[crop[1]:crop[3], crop[0]:crop[2]]
        scale, ox, oy = fit_head(heads[0], art)
        factor = (crop[3] - crop[1] - 2 * IDLE_PAD) / height
        keep = hand_over_face(art, scale, ox, oy)
        frames = [downscale(im, factor) for im in paste_faces(Image.fromarray(art), heads, scale, ox, oy, keep)]
        rects = keep_band_rows_disjoint(band_rects(scale, ox, oy, (0, 0), factor))
        h = frames[0].shape[0]
        slices = {
            # Down to just under the mouth, and down to the belt.
            'head': int(round((oy + 235 * scale) / factor)),
            'breath': int(round(h * 0.39)),
        }
        poses[name] = (frames, rects, slices)
    return poses


def save_png(arr, path):
    """Writes the art as a palette PNG with its exact colors when it has 256
    or fewer, which is about a third the size of RGB or RGBA. The scene
    inlines every image, so the bytes decide how fast it opens."""
    im = Image.fromarray(arr)
    rgba_im = im.convert('RGBA')
    colors = rgba_im.getcolors(256)
    if colors is None:
        im.save(path, optimize=True)
        return
    colors = [c for _, c in colors]
    index = {c: i for i, c in enumerate(colors)}
    pal = Image.new('P', im.size)
    pal.putdata([index[c] for c in rgba_im.get_flattened_data()])
    pal.putpalette([v for c in colors for v in c[:3]])
    if im.mode == 'RGBA':
        pal.save(path, optimize=True, transparency=bytes(c[3] for c in colors))
    else:
        pal.save(path, optimize=True)


def save(arr, name):
    save_png(arr, OUT / name)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--debug', type=Path, help='write zoomed previews here')
    args = parser.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)

    heads = cut_heads()

    # Stand: the A-pose with all 16 faces, arms cut off to be drawn separately.
    src, crop, factor = POSES['stand']
    scale, ox, oy = STAND_HEAD_FIT
    stand_full = [np.asarray(im.crop(crop)) for im in paste_faces(Image.fromarray(rgba(src)), heads, scale, ox, oy)]
    arms = cut_arms(stand_full[0][..., 3])
    no_arms = arms['left'][0] | arms['right'][0]
    stand = []
    for art in stand_full:
        body = art.copy()
        body[no_arms, 3] = 0
        stand.append(downscale(Image.fromarray(body), factor))
    stand_rects = keep_band_rows_disjoint(band_rects(scale, ox, oy, crop, factor))
    arm_frames = {
        side: [downscale(rotate_arm(stand_full[0], mask, pivot, a if side == 'left' else -a), factor) for a in ARM_ANGLES]
        for side, (mask, pivot) in arms.items()
    }

    # Idle poses, at the stand pose's height.
    ys = np.where(stand[0][..., 3] > 0)[0]
    idle = idle_poses(heads, ys.max() - ys.min() + 1)

    # Portrait: head 0 with all 16 faces, framed for a dialogue box.
    base_head = Image.fromarray(heads[0])
    portrait_full = paste_faces(base_head, heads, 1.0, 0, 0)
    portrait = [downscale(im.crop(PORTRAIT_CROP), PORTRAIT_FACTOR) for im in portrait_full]
    portrait_rects = keep_band_rows_disjoint(band_rects(1.0, 0, 0, PORTRAIT_CROP, PORTRAIT_FACTOR))

    # Poses without an expression rig.
    singles = {}
    for name in ('ponder', 'profile'):
        src, crop, factor = POSES[name]
        singles[name] = downscale(Image.fromarray(clean_matte(rgba(src))).crop(crop), factor)

    idle_bodies = [frames[0] for frames, _, _ in idle.values()]
    palette = build_palette(stand + portrait + list(singles.values()) + arm_frames['left'] + idle_bodies)
    stand = [apply_palette(im, palette) for im in stand]
    idle = {n: ([apply_palette(f, palette) for f in frames], rects, sl) for n, (frames, rects, sl) in idle.items()}
    arm_frames = {side: [apply_palette(f, palette) for f in frames] for side, frames in arm_frames.items()}
    portrait = [apply_palette(im, palette) for im in portrait]
    singles = {k: apply_palette(v, palette) for k, v in singles.items()}

    rig = {'expressions': EXPRESSIONS, 'poses': {}}

    save(stand[0], 'stand.png')
    face, layout = atlas(stand, stand_rects)
    save(face, 'stand_face.png')
    arm_sheet, arm_rects = arm_atlas(arm_frames)
    save(arm_sheet, 'stand_arms.png')
    rig['poses']['stand'] = {
        'image': 'stand.png',
        'size': [stand[0].shape[1], stand[0].shape[0]],
        'anchor': foot_anchor(stand[0]),
        'slices': SLICES['stand'],
        'face': {'image': 'stand_face.png', 'rects': stand_rects, **layout},
        'arms': {'image': 'stand_arms.png', 'angles': ARM_ANGLES, **arm_rects},
    }

    for name, (frames, rects, slices) in idle.items():
        save(frames[0], f'{name}.png')
        face, layout = atlas(frames, rects)
        save(face, f'{name}_face.png')
        rig['poses'][name] = {
            'image': f'{name}.png',
            'size': [frames[0].shape[1], frames[0].shape[0]],
            'anchor': foot_anchor(frames[0]),
            'slices': slices,
            'face': {'image': f'{name}_face.png', 'rects': rects, **layout},
        }

    for name, sprite in singles.items():
        save(sprite, f'{name}.png')
        patch, rect = lid_patch(sprite, paint_lids(sprite, LIDS[name]), LIDS[name])
        save(patch, f'{name}_blink.png')
        rig['poses'][name] = {
            'image': f'{name}.png',
            'size': [sprite.shape[1], sprite.shape[0]],
            'anchor': foot_anchor(sprite),
            'slices': SLICES[name],
            'blink': {'image': f'{name}_blink.png', 'rect': rect},
        }

    save(portrait[0], 'portrait.png')
    face, layout = atlas(portrait, portrait_rects)
    save(face, 'portrait_face.png')
    rig['portrait'] = {
        'image': 'portrait.png',
        'size': [portrait[0].shape[1], portrait[0].shape[0]],
        'face': {'image': 'portrait_face.png', 'rects': portrait_rects, **layout},
    }

    write_generated_ts(
        OUT.parent / 'rig.generated.ts',
        '// Generated by app/scripts/scholar/build_sprites.py. Do not edit.',
        'RIG',
        rig,
    )

    if args.debug:
        args.debug.mkdir(parents=True, exist_ok=True)
        sets = [('stand', stand), ('portrait', portrait)] + [(n, f) for n, (f, _, _) in idle.items()]
        for name, frames in sets:
            z = 4
            h, w = frames[0].shape[:2]
            sheet = Image.new('RGBA', (w * 8, h * 2), (40, 32, 30, 255))
            for i, f in enumerate(frames):
                sheet.alpha_composite(Image.fromarray(f), ((i % 8) * w, (i // 8) * h))
            sheet.resize((sheet.width * z // 2, sheet.height * z // 2), Image.NEAREST).save(args.debug / f'{name}_all.png')
        for name, sprite in singles.items():
            closed = paint_lids(sprite, LIDS[name])
            pair = np.concatenate([sprite, closed], 1)
            bg = Image.new('RGBA', (pair.shape[1], pair.shape[0]), (40, 32, 30, 255))
            bg.alpha_composite(Image.fromarray(pair))
            bg.crop((0, 0, pair.shape[1], 90)).resize((pair.shape[1] * 6, 540), Image.NEAREST).save(args.debug / f'{name}_lids.png')

    print('wrote', OUT.relative_to(ROOT))
    print(json.dumps(rig['poses']['stand']['face']['rects']), json.dumps(rig['portrait']['face']['rects']))


if __name__ == '__main__':
    main()
