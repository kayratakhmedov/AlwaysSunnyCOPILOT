"""Edge of a cut-out layer (a prop, a hero sprite): check and clean.

  python3 tools/alpha_edge.py check <in.png> [--bg R,G,B]
  python3 tools/alpha_edge.py clean <in.png> <out.png> [--bg R,G,B]

Background removal (rembg or a colour key) leaves three defects that show on
a dark or busy background:
  * a light fringe — opaque or half-transparent edge pixels still carrying the
    old background colour (a cream or white halo);
  * holes — transparent pixels inside the figure;
  * crumbs — small opaque islands away from the figure.
`check` prints a JSON report and exits 1 on a defect. `clean` removes the
fringe: half-transparent edge pixels are un-mixed from the background colour,
the alpha is eroded by 1 px, and crumbs are dropped. The background colour
defaults to the cream of the studio's sheets.

Pillow and numpy only. The studio calls it from server/layers.ts.
"""
import json
import sys

import numpy as np
from PIL import Image, ImageFilter

CREAM = (251, 240, 225)
HALO_TOLERANCE = 24          # colour distance to the background counted as halo
HALO_MAX_SHARE = 0.02        # share of edge pixels allowed to carry the background
HOLE_MIN_PX = 12             # an enclosed transparent area this big is a hole
CRUMB_MIN_PX = 200           # an island smaller than this (and not the figure) is a crumb
PEEL_MAX_PX = 8               # thickest background fringe the cleaner peels off


def load(path):
    im = Image.open(path).convert("RGBA")
    return np.asarray(im).astype(np.float32)


def edge_ring(alpha):
    """Pixels of the figure that touch transparency (1 px inside the outline), plus half-transparent ones."""
    opaque = alpha >= 128
    a_img = Image.fromarray((opaque * 255).astype(np.uint8))
    inner = np.asarray(a_img.filter(ImageFilter.MinFilter(3))) > 0
    ring = opaque & ~inner
    soft = (alpha > 10) & (alpha < 245)
    return ring | soft


def components(mask):
    """Connected components (4-neighbour) of a boolean mask: list of (size, touches_border, pixels)."""
    h, w = mask.shape
    seen = np.zeros_like(mask, dtype=bool)
    out = []
    ys, xs = np.nonzero(mask)
    for y0, x0 in zip(ys, xs):
        if seen[y0, x0]:
            continue
        stack = [(y0, x0)]
        seen[y0, x0] = True
        pix = []
        border = False
        while stack:
            y, x = stack.pop()
            pix.append((y, x))
            if y in (0, h - 1) or x in (0, w - 1):
                border = True
            for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                ny, nx = y + dy, x + dx
                if 0 <= ny < h and 0 <= nx < w and mask[ny, nx] and not seen[ny, nx]:
                    seen[ny, nx] = True
                    stack.append((ny, nx))
        out.append((len(pix), border, pix))
    return out


def report(rgba, bg):
    alpha = rgba[..., 3]
    rgb = rgba[..., :3]
    ring = edge_ring(alpha)
    dist = np.sqrt(((rgb - np.array(bg, dtype=np.float32)) ** 2).sum(axis=2))
    halo = ring & (dist <= HALO_TOLERANCE)
    ring_n = int(ring.sum())
    halo_share = float(halo.sum()) / ring_n if ring_n else 0.0
    # Holes: transparent regions that do not reach the image border.
    transparent = alpha < 10
    holes = [c for c in components(transparent) if not c[1] and c[0] >= HOLE_MIN_PX]
    # Crumbs: opaque islands other than the largest.
    islands = sorted(components(alpha >= 128), key=lambda c: -c[0])
    crumbs = [c for c in islands[1:] if c[0] < CRUMB_MIN_PX]
    issues = []
    if halo_share > HALO_MAX_SHARE:
        issues.append(f"светлая кайма: {halo_share:.1%} края несёт цвет старого фона (норма ≤ {HALO_MAX_SHARE:.0%})")
    if holes:
        issues.append(f"дыры внутри фигуры: {len(holes)} (самая большая {max(c[0] for c in holes)} px)")
    if crumbs:
        issues.append(f"мусор у фигуры: {len(crumbs)} островков меньше {CRUMB_MIN_PX} px")
    if not (alpha >= 128).any():
        issues.append("фигуры нет: весь слой прозрачный")
    return {"halo_share": round(halo_share, 4), "holes": len(holes), "crumbs": len(crumbs), "issues": issues}


def clean(rgba, bg):
    out = rgba.copy()
    alpha = out[..., 3] / 255.0
    b = np.array(bg, dtype=np.float32)
    # Un-mix half-transparent edge pixels: C = a·F + (1−a)·B  →  F = (C − (1−a)·B) / a.
    soft = (alpha > 0.04) & (alpha < 0.98)
    a = alpha[soft][:, None]
    out[..., :3][soft] = np.clip((out[..., :3][soft] - (1 - a) * b) / a, 0, 255)
    # Erode the alpha by 1 px: the outermost ring still carries the old background.
    a_img = Image.fromarray(out[..., 3].astype(np.uint8))
    out[..., 3] = np.asarray(a_img.filter(ImageFilter.MinFilter(3))).astype(np.float32)
    # Opaque pixels of the outline that are still the background colour go too,
    # peeled layer by layer: a fringe left by background removal is often 2–6 px thick.
    dist = np.sqrt(((out[..., :3] - b) ** 2).sum(axis=2))
    for _ in range(PEEL_MAX_PX):
        hit = edge_ring(out[..., 3]) & (dist <= HALO_TOLERANCE)
        if not hit.any():
            break
        out[..., 3][hit] = 0
    # Crumbs away from the figure.
    islands = sorted(components(out[..., 3] >= 128), key=lambda c: -c[0])
    for size, _, pix in islands[1:]:
        if size < CRUMB_MIN_PX:
            for y, x in pix:
                out[y, x, 3] = 0
    out[..., :3][out[..., 3] == 0] = 0
    return out


def main(argv):
    if len(argv) < 2 or argv[0] not in ("check", "clean"):
        print(__doc__)
        return 2
    bg = CREAM
    if "--bg" in argv:
        bg = tuple(int(v) for v in argv[argv.index("--bg") + 1].split(","))
    rgba = load(argv[1])
    if argv[0] == "check":
        r = report(rgba, bg)
        print(json.dumps(r, ensure_ascii=False))
        return 1 if r["issues"] else 0
    out = clean(rgba, bg)
    Image.fromarray(out.astype(np.uint8), "RGBA").save(argv[2])
    r = report(out, bg)
    print(json.dumps(r, ensure_ascii=False))
    return 1 if r["issues"] else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
