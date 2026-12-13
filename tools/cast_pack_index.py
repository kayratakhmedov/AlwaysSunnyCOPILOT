"""Index the character packs once: where each view and each emotion sits on the
sheets, the main colours of the costume and a height for the Blender mannequin.

  python3 tools/cast_pack_index.py            # writes cast/pack_index.json

Sheets (all 42 heroes, 1536x1024):
  packs/<ID>/turnaround.png — four full-body views in equal columns:
      front, three-quarter, side, back;
  packs/<ID>/emotions.png   — seven faces: four on the top row, three centred
      below: joy, sad, angry, surprised / afraid, calm, talking.

The studio crops the boxes from this index at run time (ffmpeg), so the
crops are not stored in git. Rerun after a sheet changes.

Sprites (tz-sprites-chatgpt.md): packs/<ID>/portrait/<view>/<emotion>.png and
packs/<ID>/gesture/<view>/<gesture>.png are checked by tools/sprite_check.py
and listed under "sprites" with their defects. The studio takes a hero's head
from portrait/front/<emotion>.png when it has no defects; files named by an
alias (neutral.png for calm, see sprite_check.ALIASES) are listed under
"sprite_files", and the head square measured on the front portraits under
"sprite_face_box".
"""
import json
import os
import statistics
import sys

from PIL import Image

from sprite_check import inspect_pack

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
VIEWS = ["front", "three_quarter", "side", "back"]
EMOTIONS = ["joy", "sad", "angry", "surprised", "afraid", "calm", "talking"]

# Not in the cards; needed for the mannequin height (and matches the voice map).
FEMALE = {
    "MASHA", "MADINA", "P01", "P03", "P05", "P07", "P09", "P11",
    "G01", "G03", "G05", "G07", "MK01", "MK03", "MK05", "MK06",
    "UN01", "UN03", "UN05", "OF01", "OF04", "ST02", "ST03",
}


def height_m(age, female):
    if age is None:
        age = 30
    if age <= 9:
        return 1.30
    if age <= 10:
        return 1.38
    if age <= 13:
        return 1.52
    if age <= 15:
        return 1.62 if female else 1.66
    if age <= 17:
        return 1.62 if female else 1.74
    if age >= 65:
        return 1.56 if female else 1.68
    return 1.63 if female else 1.76


def background(img):
    w, h = img.size
    corners = [img.getpixel((x, y)) for x, y in ((4, 4), (w - 5, 4), (4, h - 5), (w - 5, h - 5))]
    return tuple(int(statistics.median(c[i] for c in corners)) for i in range(3))


def tight_box(img, cell, bg, pad=12, thr=48):
    """Bounding box of everything that is not paper inside the cell."""
    x0, y0, x1, y1 = cell
    sub = img.crop(cell)
    w, h = sub.size
    px = sub.load()
    xs, ys = [], []
    step = 2
    for y in range(0, h, step):
        for x in range(0, w, step):
            r, g, b = px[x, y]
            if abs(r - bg[0]) + abs(g - bg[1]) + abs(b - bg[2]) > thr:
                xs.append(x)
                ys.append(y)
    if not xs:
        return list(cell)
    bx0, bx1 = max(0, min(xs) - pad), min(w, max(xs) + pad)
    by0, by1 = max(0, min(ys) - pad), min(h, max(ys) + pad)
    return [x0 + bx0, y0 + by0, x0 + bx1, y0 + by1]


def median_colour(img, box, bg):
    x0, y0, x1, y1 = [int(v) for v in box]
    px = img.load()
    cols = []
    for y in range(y0, y1, 2):
        for x in range(x0, x1, 2):
            c = px[x, y]
            if abs(c[0] - bg[0]) + abs(c[1] - bg[1]) + abs(c[2] - bg[2]) > 60:
                cols.append(c)
    if not cols:
        return None
    return [round(statistics.median(c[i] for c in cols) / 255, 3) for i in range(3)]


def colours(img, box, bg):
    """Hair, top and bottom colours from the front view (a centre strip)."""
    x0, y0, x1, y1 = box
    w, h = x1 - x0, y1 - y0
    cx0, cx1 = x0 + w * 0.3, x0 + w * 0.7
    return {
        "hair": median_colour(img, (cx0, y0 + h * 0.005, cx1, y0 + h * 0.03), bg),
        "top": median_colour(img, (cx0, y0 + h * 0.25, cx1, y0 + h * 0.38), bg),
        "bottom": median_colour(img, (cx0 + w * 0.05, y0 + h * 0.68, cx1 - w * 0.05, y0 + h * 0.8), bg),
    }


def main():
    index = json.load(open(os.path.join(ROOT, "cast/index.json"), encoding="utf8"))
    out = {"version": 1, "views": VIEWS, "emotions": EMOTIONS, "characters": {}}
    for entry in index["characters"]:
        card = json.load(open(os.path.join(ROOT, "cast", entry["card"]), encoding="utf8"))
        cid = card["id"]
        pack = entry.get("pack") or card.get("animator", {}).get("pack")
        if not pack:
            print(f"{cid}: no pack", file=sys.stderr)
            continue
        turn = Image.open(os.path.join(ROOT, "cast", pack["turnaround"])).convert("RGB")
        emo = Image.open(os.path.join(ROOT, "cast", pack["emotions"])).convert("RGB")
        tw, th = turn.size
        ew, eh = emo.size
        tbg, ebg = background(turn), background(emo)
        col = tw // 4
        views = {v: tight_box(turn, (i * col, 0, (i + 1) * col, th), tbg) for i, v in enumerate(VIEWS)}
        ecol = ew // 4
        cells = [(i * ecol, 0, (i + 1) * ecol, eh // 2) for i in range(4)]
        cells += [(ecol // 2 + j * ecol, eh // 2, ecol // 2 + (j + 1) * ecol, eh) for j in range(3)]
        emotions = {e: tight_box(emo, c, ebg) for e, c in zip(EMOTIONS, cells)}
        female = cid in FEMALE
        out["characters"][cid] = {
            "turnaround": pack["turnaround"],
            "emotions_sheet": pack["emotions"],
            "views": views,
            "emotions": emotions,
            "gender": "female" if female else "male",
            "height_m": height_m(card.get("age_years"), female),
            "colours": colours(turn, views["front"], tbg),
        }
        # Sprites from the sprite brief (portrait/, gesture/): each with its defects; the studio uses the clean ones.
        rep = inspect_pack(os.path.join(ROOT, "cast", os.path.dirname(pack["turnaround"])))
        sprites = rep["sprites"]
        if sprites:
            out["characters"][cid]["sprites"] = sprites
            # Files named by an alias (neutral.png for calm): the brief's name -> the file.
            if rep["files"]:
                out["characters"][cid]["sprite_files"] = rep["files"]
            # One head square for all front portraits of the hero, measured on the sprites.
            if rep["face_box"]:
                out["characters"][cid]["sprite_face_box"] = rep["face_box"]
            bad = {k: v for k, v in sprites.items() if v}
            print(f"{cid}: спрайтов {len(sprites)}, с изъянами {len(bad)}", file=sys.stderr)
            for k, v in bad.items():
                print(f"  {k}: {'; '.join(v)}", file=sys.stderr)
        print(cid, out["characters"][cid]["colours"], out["characters"][cid]["height_m"])
    with open(os.path.join(ROOT, "cast/pack_index.json"), "w", encoding="utf8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)


if __name__ == "__main__":
    main()
