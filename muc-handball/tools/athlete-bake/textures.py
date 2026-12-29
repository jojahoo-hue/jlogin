"""Texture baking: skin atlases (with the eye texture packed into an unused area) and the hair atlas."""

import os

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

from parts import EYE_RECT

HAIR_ATLAS = (1024, 1152)  # width, height in pixels
HAIR_TILE = 512
HAIR_TILES = {'afro01': (0, 0), 'braid01': (1, 0), 'ponytail01': (0, 1), 'short04': (1, 1)}
STRIP_SLOTS = {'brow0': 0, 'brow1': 1, 'brow2': 2, 'lashes': 3}  # 256 x 128 slots under the tiles
PAD = 4


def hair_rect(name):
    """Rectangle (u0, v0, u1, v1) of a hair tile in the atlas (v up), padding excluded."""
    w, h = HAIR_ATLAS
    col, row = HAIR_TILES[name]
    x0, y0 = col * HAIR_TILE + PAD, row * HAIR_TILE + PAD
    x1, y1 = (col + 1) * HAIR_TILE - PAD, (row + 1) * HAIR_TILE - PAD
    return (x0 / w, 1 - y1 / h, x1 / w, 1 - y0 / h)


def strip_rect(slot):
    w, h = HAIR_ATLAS
    i = STRIP_SLOTS[slot]
    x0, y0 = i * 256 + PAD, 2 * HAIR_TILE + PAD
    x1, y1 = (i + 1) * 256 - PAD, h - PAD
    return (x0 / w, 1 - y1 / h, x1 / w, 1 - y0 / h)


def srgb_to_linear(c):
    c = np.asarray(c, dtype=np.float64)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def linear_to_srgb(c):
    c = np.clip(np.asarray(c, dtype=np.float64), 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)


def _uv_mask(size, uv, tris, grow):
    img = Image.new('L', (size, size), 0)
    d = ImageDraw.Draw(img)
    px = uv[:, 0] * size
    py = (1 - uv[:, 1]) * size
    for a, b, c in tris:
        d.polygon([(px[a], py[a]), (px[b], py[b]), (px[c], py[c])], fill=255, outline=255)
    for _ in range(grow // 2):
        img = img.filter(ImageFilter.MaxFilter(5))
    return np.asarray(img) > 0


def bake_skin(src_png, eye_png, uv, tris, face_vertices, out_base, sizes=(2048, 1024), quality=88):
    """Writes <out_base>-<size>.jpg. Unused areas are flattened to the mean skin colour (smaller files,
    no dark bleeding in the mipmaps); the eye texture goes into EYE_RECT.
    face_vertices: mask of the vertices of the face and limbs used to measure the mean skin colour."""
    img = Image.open(src_png).convert('RGB')
    size = img.size[0]
    rgb = np.asarray(img).astype(np.float64) / 255.0
    used = _uv_mask(size, uv, tris, 24)
    # Mean skin colour: pixels under the measured vertices' triangles, hair and shadows excluded.
    sel_tris = tris[face_vertices[tris].all(axis=1)]
    measure = _uv_mask(size, uv, sel_tris, 0)
    lin = srgb_to_linear(rgb)
    lum = lin @ np.array([0.2126, 0.7152, 0.0722])
    med = np.median(lum[measure])
    good = measure & (lum > 0.55 * med) & (lum < 1.8 * med)
    mean_lin = lin[good].mean(axis=0)
    fill = linear_to_srgb(mean_lin)
    out = rgb.copy()
    out[~used] = fill
    res = Image.fromarray((out * 255 + 0.5).astype(np.uint8))
    # Eyes.
    eye = Image.open(eye_png).convert('RGB')
    u0, v0, u1, v1 = EYE_RECT
    x0, x1 = int(round(u0 * size)), int(round(u1 * size))
    y0, y1 = int(round((1 - v1) * size)), int(round((1 - v0) * size))
    pad = 8
    big = eye.resize((x1 - x0 + 2 * pad, y1 - y0 + 2 * pad), Image.LANCZOS)
    inner = eye.resize((x1 - x0, y1 - y0), Image.LANCZOS)
    res.paste(big, (x0 - pad, y0 - pad))
    res.paste(inner, (x0, y0))
    files = {}
    for s in sizes:
        im = res if s == size else res.resize((s, s), Image.LANCZOS)
        path = f'{out_base}-{s}.jpg'
        im.save(path, 'JPEG', quality=quality, optimize=True, progressive=True)
        files[str(s)] = os.path.basename(path)
    return files, [float(x) for x in mean_lin]


def _grey_alpha(path, size):
    im = Image.open(path).convert('RGBA')
    a = np.asarray(im).astype(np.float64) / 255.0
    lum = srgb_to_linear(a[..., :3]) @ np.array([0.2126, 0.7152, 0.0722])
    alpha = a[..., 3]
    wsum = alpha.sum()
    mean = (lum * alpha).sum() / max(wsum, 1e-9)
    lum = np.clip(lum * (0.2 / max(mean, 1e-6)), 0, 1)  # normalised: mean linear luminance 0.2
    # Bleed the luminance of opaque pixels into transparent ones (no dark fringes when filtered).
    g = linear_to_srgb(lum)
    g = np.where(alpha > 0.02, g, linear_to_srgb(0.2))
    out = np.dstack([g, g, g, alpha])
    res = Image.fromarray((out * 255 + 0.5).astype(np.uint8), 'RGBA')
    return res.resize(size, Image.LANCZOS)


def _crop_box(im, margin=6):
    a = np.asarray(im)[..., 3]
    ys, xs = np.where(a > 8)
    return (max(int(xs.min()) - margin, 0), max(int(ys.min()) - margin, 0),
            min(int(xs.max()) + margin + 1, im.size[0]), min(int(ys.max()) + margin + 1, im.size[1]))


def strip_crop(path):
    """Used rectangle (u0, v0, u1, v1; v up) of an eyebrow or eyelash texture."""
    im = Image.open(path).convert('RGBA')
    x0, y0, x1, y1 = _crop_box(im)
    return (x0 / im.size[0], 1 - y1 / im.size[1], x1 / im.size[0], 1 - y0 / im.size[1])


def bake_hair_atlas(dist, hair_names, strip_sources, out_path, quality=84):
    """Greyscale hair, eyebrow and eyelash textures in one atlas with alpha (WebP).
    strip_sources: {slot: png path} for the eyebrow and eyelash slots."""
    w, h = HAIR_ATLAS
    atlas = Image.new('RGBA', (w, h), (118, 118, 118, 0))
    for name in hair_names:
        folder = os.path.join(dist, 'hair', name)
        tex = [f for f in os.listdir(folder) if f.endswith('_diffuse.png')][0]
        col, row = HAIR_TILES[name]
        inner = HAIR_TILE - 2 * PAD
        im = _grey_alpha(os.path.join(folder, tex), (inner, inner))
        atlas.paste(im, (col * HAIR_TILE + PAD, row * HAIR_TILE + PAD))
    for slot, path in strip_sources.items():
        im = Image.open(path).convert('RGBA')
        x0, y0, x1, y1 = _crop_box(im)
        crop = im.crop((x0, y0, x1, y1))
        arr = np.asarray(crop).astype(np.float64) / 255.0
        g = np.full(arr.shape[:2], float(linear_to_srgb(0.2)))
        out = np.dstack([g, g, g, arr[..., 3]])
        crop = Image.fromarray((out * 255 + 0.5).astype(np.uint8), 'RGBA')
        i = STRIP_SLOTS[slot]
        crop = crop.resize((256 - 2 * PAD, 128 - 2 * PAD), Image.LANCZOS)
        atlas.paste(crop, (i * 256 + PAD, 2 * HAIR_TILE + PAD))
    atlas.save(out_path, 'WEBP', quality=quality, method=6)
