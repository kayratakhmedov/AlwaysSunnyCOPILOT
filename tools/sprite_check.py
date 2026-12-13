"""Check a hero's sprite files against the sprite brief (tz-sprites-chatgpt.md).

  python3 tools/sprite_check.py cast/packs/P08        # prints a report, exit 1 on a defect

Drop-in: put the files in cast/packs/<ID>/portrait/<view>/<emotion>.png and
cast/packs/<ID>/gesture/<view>/<gesture>.png, then run
`python3 tools/cast_pack_index.py`. The index records every sprite with its
defects; the studio uses only sprites with none (server/castPack.ts), the
rest of the time it keeps cutting heads from emotions.png.

Names: the brief's emotion names, or the explicit aliases in ALIASES
(neutral, sadness, anger, surprise, fear, speaking, skepticism, discontent —
the names of the 2026-12-13 pilot pack). Anything else is a typo.

What is checked, automatically and for free:
  * the name: a known view and emotion (or alias) or gesture;
  * the canvas: RGBA with a real alpha channel, upright, short side >= 1024 px.
    The brief's 1536x2048 is preferred; another upright canvas is a warning,
    because the studio measures the head on every sprite (face_box);
  * left, right and top edges transparent; 60 px of air above the head;
  * the bottom: a figure cut by the bottom edge is the brief; a portrait that
    floats above it is a warning (the studio uses only its head), a gesture
    that floats is a defect;
  * the cut-out edge (tools/alpha_edge.py): a cream or white halo, crumbs;
    holes only on portraits (between an arm and the body is transparent);
  * the head: found from the alpha (top of the hair or hat down to the neck,
    the narrowest row above the shoulders); its square must be >= 300 px,
    and every front portrait of a hero keeps the head in the same place
    (within 10 %) and size (within 15 %), so emotions cut together without a
    jump. The studio cuts every emotion with one box: the median (face_box).
  * holes: gaps in the hair or between the arms are a warning; a hole in the
    middle half of the face square is a defect.
Not checked here (needs eyes): the likeness, five fingers.
"""
import json
import os
import statistics
import sys

import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import alpha_edge  # noqa: E402

W, H = 1536, 2048
MIN_SHORT_SIDE = 1024
ASPECT_RANGE = (1.1, 1.5)
MIN_FACE_PX = 300
FACE_TOLERANCE = 0.10
FACE_SIZE_TOLERANCE = 0.15
PORTRAIT_VIEWS = ["front", "q3_l", "q3_r"]
PROFILE_VIEWS = ["profile_l", "profile_r"]
EMOTIONS = ["joy", "sad", "angry", "surprised", "afraid", "calm", "talking", "skeptical", "explaining", "displeased"]
# Explicit aliases: a name a pack may use -> the brief's emotion. Nothing is guessed.
ALIASES = {
    "neutral": "calm", "sadness": "sad", "anger": "angry", "surprise": "surprised",
    "fear": "afraid", "speaking": "talking", "skepticism": "skeptical", "discontent": "displeased",
}
GESTURE_VIEWS = ["front", "q3_l", "q3_r"]
GESTURES = ["neutral", "explain", "point", "count", "shrug", "arms_crossed", "hand_on_chest", "hand_to_head", "hold_card"]
BOTTOM_MIN_SHARE = 0.35
TOP_AIR_PX = 60
WHITE = (255, 255, 255)


def expected():
    names = [f"portrait/{v}/{e}.png" for v in PORTRAIT_VIEWS for e in EMOTIONS]
    names += [f"portrait/{v}/calm.png" for v in PROFILE_VIEWS]
    names += [f"gesture/{v}/{g}.png" for v in GESTURE_VIEWS for g in GESTURES]
    return names


def canonical(rel):
    """The brief's name for a file name that may use an alias (portrait/front/neutral.png -> .../calm.png)."""
    parts = rel.split("/")
    if parts[0] == "portrait" and len(parts) == 3:
        stem = parts[2][:-4] if parts[2].endswith(".png") else parts[2]
        if stem in ALIASES:
            return f"portrait/{parts[1]}/{ALIASES[stem]}.png"
    return rel


def face_box(alpha):
    """[x0, y0, x1, y1] square around the head, measured from the alpha mask, or None."""
    a = alpha >= 128
    h, w = a.shape
    rows = np.where(a.any(axis=1))[0]
    if not rows.size:
        return None
    top = int(rows[0])
    spans = []
    for y in range(h):
        xs = np.where(a[y])[0]
        spans.append((int(xs.min()), int(xs.max())) if xs.size else None)
    width = [(s[1] - s[0]) if s else 0 for s in spans]
    band = width[top: top + max(1, int(0.25 * h))]
    head_w = max(band)
    if head_w <= 0:
        return None
    shoulder = next((y for y in range(top + int(0.15 * h), h) if width[y] > 1.35 * head_w), h - 1)
    lo = top + int(0.2 * h)
    if shoulder - lo < 5:
        return None
    neck = lo + int(np.argmin(width[lo:shoulder]))
    centres = [(spans[y][0] + spans[y][1]) / 2 for y in range(top, neck) if spans[y]]
    cx = float(np.median(centres))
    # The round badge inscribes a circle in this square: leave air so a wide hat and the chin stay inside it.
    side = int(round(1.3 * (neck - top)))
    y0 = max(0, top - int(0.08 * side))
    x0 = int(round(cx - side / 2))
    x0 = min(max(0, x0), max(0, w - side))
    side = min(side, w, h - y0)
    return [x0, y0, x0 + side, y0 + side]


def face_holes(alpha, box):
    """Enclosed transparent holes whose centre falls in the middle half of the face square: '<n> px' list."""
    if not box:
        return "голова не найдена"
    q = (box[2] - box[0]) / 4
    x0, y0, x1, y1 = box[0] + q, box[1] + q, box[2] - q, box[3] - q
    out = []
    for n, border, pix in alpha_edge.components(alpha < 10):
        if border or n < alpha_edge.HOLE_MIN_PX:
            continue
        cy = sum(p[0] for p in pix) / n
        cx = sum(p[1] for p in pix) / n
        if x0 <= cx <= x1 and y0 <= cy <= y1:
            out.append(f"{n} px")
    return ", ".join(out)


def inspect_sprite(path, rel):
    """(defects, warnings, face box or None) of one file."""
    issues, notes = [], []
    kind = rel.split("/")[0]
    name = canonical(rel)
    if name not in expected():
        return [f"имя не по ТЗ: {rel} (ракурс/эмоция или жест с опечаткой?)"], notes, None
    try:
        im = Image.open(path)
    except Exception as err:  # noqa: BLE001
        return [f"файл не читается: {err}"], notes, None
    cw, ch = im.size
    if (cw, ch) != (W, H):
        upright = ASPECT_RANGE[0] <= ch / cw <= ASPECT_RANGE[1]
        if upright and min(cw, ch) >= MIN_SHORT_SIDE:
            notes.append(f"холст {cw}x{ch}, по ТЗ {W}x{H}: принят, голова измерена по альфе")
        else:
            issues.append(f"холст {cw}x{ch}, нужен {W}x{H} (или вертикальный, короткая сторона от {MIN_SHORT_SIDE})")
    if im.mode not in ("RGBA", "LA") and "transparency" not in im.info:
        return issues + ["нет прозрачности (нужен PNG RGBA)"], notes, None
    rgba = np.asarray(im.convert("RGBA")).astype(np.float32)
    a = rgba[..., 3]
    if a.min() > 250:
        return issues + ["фон не прозрачный: альфа везде непрозрачна"], notes, None
    if max(a[0].max(), a[:, 0].max(), a[:, -1].max()) >= 10:
        issues.append("верхний, левый или правый край не прозрачный (фигура обрезана или осталась подложка)")
    share = float((a[-1] >= 128).mean())
    if share < BOTTOM_MIN_SHARE:
        msg = f"низ не срезан краем: фигура касается нижнего края на {share:.0%} ширины (нужно ≥ {BOTTOM_MIN_SHARE:.0%})"
        (notes if kind == "portrait" else issues).append(msg)
    rows = np.where((a >= 128).any(axis=1))[0]
    if rows.size and rows[0] < TOP_AIR_PX:
        issues.append(f"над головой {rows[0]} px, нужно ≥ {TOP_AIR_PX}")
    box = face_box(a) if kind == "portrait" else None
    for bg in (alpha_edge.CREAM, WHITE):
        rep = alpha_edge.report(rgba, bg)
        for msg in rep["issues"]:
            if msg.startswith("дыры"):
                gap = msg.replace("дыры внутри фигуры", "просветы (волосы, руки), не на лице")
                if kind != "portrait" or gap in notes:
                    continue
                # Gaps between strands of hair or between the arms are drawn on purpose;
                # a hole in the middle of the face is a cut-out error.
                on_face = face_holes(a, box)
                if on_face:
                    msg = f"дыра на лице: {on_face} (вырезка задела кожу или глаза)"
                else:
                    notes.append(gap)
                    continue
            if msg not in issues:
                issues.append(msg)
    if kind == "portrait":
        if not box:
            issues.append("голова не найдена по альфе")
        elif box[2] - box[0] < MIN_FACE_PX:
            issues.append(f"голова мелкая: квадрат лица {box[2] - box[0]} px, нужно ≥ {MIN_FACE_PX}")
    return issues, notes, box


def check_sprite(path, rel):
    return inspect_sprite(path, rel)[0]


def inspect_pack(pack_dir):
    """Every PNG under portrait/ and gesture/: defects, warnings, aliases and the hero's face box.

    {"sprites": {file: [defects]}, "warnings": {file: [...]}, "files": {brief name: file},
     "face_box": [x0, y0, x1, y1] of the front portraits (median) or None}
    """
    sprites, warnings, files, boxes = {}, {}, {}, {}
    for kind in ("portrait", "gesture"):
        base = os.path.join(pack_dir, kind)
        if not os.path.isdir(base):
            continue
        for dirpath, _, names in os.walk(base):
            for f in sorted(names):
                if not f.lower().endswith(".png"):
                    continue
                full = os.path.join(dirpath, f)
                rel = os.path.relpath(full, pack_dir).replace(os.sep, "/")
                issues, notes, box = inspect_sprite(full, rel)
                name = canonical(rel)
                if name in files and files[name] != rel:
                    issues.append(f"два файла на одну эмоцию: {files[name]} и {rel}")
                else:
                    files[name] = rel
                sprites[rel] = issues
                if notes:
                    warnings[rel] = notes
                if box and rel.startswith("portrait/front/"):
                    boxes[rel] = box
    face = None
    if boxes:
        face = [int(statistics.median(b[i] for b in boxes.values())) for i in range(4)]
        side = face[2] - face[0]
        face[3] = face[1] + side
        for rel, b in boxes.items():
            # Position (top of the head, centre) must match closely; the measured size is noisier
            # (a hand at the chin or a loose strand moves the neck), so it gets a wider margin.
            off = max(abs((b[0] + b[2]) / 2 - (face[0] + face[2]) / 2), abs(b[1] - face[1]))
            size = abs((b[2] - b[0]) - side)
            if off > FACE_TOLERANCE * side or size > FACE_SIZE_TOLERANCE * side:
                sprites[rel].append(f"голова не на месте или другого размера, чем у остальных эмоций (сдвиг {off:.0f} px, размер ±{size:.0f} px при квадрате {side} px)")
    return {"sprites": dict(sorted(sprites.items())), "warnings": dict(sorted(warnings.items())),
            "files": {k: v for k, v in sorted(files.items()) if k != v}, "face_box": face}


def check_pack(pack_dir):
    """{relative name: [defects]} for every PNG under portrait/ and gesture/."""
    return inspect_pack(pack_dir)["sprites"]


def main(argv):
    if len(argv) != 1:
        print(__doc__)
        return 2
    rep = inspect_pack(argv[0])
    report = rep["sprites"]
    have = {canonical(k) for k in report}
    missing = [n for n in expected() if n not in have]
    bad = {k: v for k, v in report.items() if v}
    print(json.dumps({"ok": [k for k, v in report.items() if not v], "defects": bad, "missing": len(missing),
                      "warnings": rep["warnings"], "aliases": rep["files"], "face_box": rep["face_box"]}, ensure_ascii=False, indent=1))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
