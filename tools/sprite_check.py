"""Check the puppet sprite packs using Pillow and NumPy."""
import argparse
import json
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1] / "cast" / "packs"
SIZE = (1536, 2048)
ANGLES = ("front", "q3_l", "q3_r")
EMOTIONS = "joy sad angry surprised afraid calm talking skeptical explaining displeased".split()
VISEMES = "rest a o e f mid".split()
GESTURES = dict(neutral="calm", explain="explaining", point="explaining", count="explaining",
                shrug="skeptical", arms_crossed="skeptical", hand_on_chest="calm",
                hand_to_head="surprised", hold_card="calm")


def expected():
    portraits = {f"{a}/{e}" for a in ANGLES for e in EMOTIONS}
    portraits.update(("profile_l/calm", "profile_r/calm"))
    gestures = {f"{a}/{g}" for a in ANGLES for g in GESTURES}
    bases = {f"portrait/{a}/{e}" for a in ANGLES for e in ("calm", "explaining", "skeptical")}
    bases.update(f"gesture/{key}" for key in gestures)
    return dict(portrait=portraits, gesture=gestures, blink=bases,
                mouth={f"{b}/{v}" for b in bases for v in VISEMES})


def integers(value, n):
    return isinstance(value, list) and len(value) == n and all(type(i) is int for i in value)


def box(value):
    if not integers(value, 4):
        raise ValueError("expected a four-integer box")
    x, y, w, h = value
    if min(x, y) < 0 or min(w, h) < 1 or x+w > SIZE[0] or y+h > SIZE[1]:
        raise ValueError("box outside canvas")
    return x, y, w, h


def bottom_span(mask):
    indices = np.flatnonzero(mask)
    return [int(indices[0]), int(indices[-1])] if len(indices) else []


def component_sizes(mask):
    # Merge overlapping horizontal runs, including diagonal neighbours.
    parent, sizes, previous = [], [], []
    def root(k):
        while parent[k] != k:
            parent[k] = parent[parent[k]]
            k = parent[k]
        return k
    for row in mask:
        edges = np.flatnonzero(np.diff(row, prepend=False, append=False))
        current, first = [], 0
        for left, end in edges.reshape(-1, 2):
            k = len(parent)
            parent.append(k)
            sizes.append(int(end-left))
            while first < len(previous) and previous[first][1] < left:
                first += 1
            j = first
            while j < len(previous) and previous[j][0] <= end:
                other = root(previous[j][2])
                if other != k:
                    parent[other] = k
                    sizes[k] += sizes[other]
                j += 1
            current.append((left, end, k))
        previous = current
    return sorted((sizes[k] for k in range(len(parent)) if parent[k] == k), reverse=True)


def check_pixels(img, relative, entry, notes):
    errors = []
    kind, _, pose = relative.split("/")
    rgba = np.asarray(img)
    alpha = rgba[:, :, 3]
    solid = alpha >= 246
    if alpha[0].any() or alpha[:, 0].any() or alpha[:, -1].any():
        errors.append("nontransparent top or side edge")
    if solid[-1].sum() < SIZE[0]*.35 or entry.get("bottom_span") != bottom_span(solid[-1]):
        errors.append("bottom contact or bottom_span")
    rows = np.flatnonzero(solid.any(axis=1))
    if not len(rows) or rows[0] < 60:
        errors.append("top clearance")
    x, y, w, h = box(entry.get("face_box"))
    eyes, chin = entry.get("eye_line_y"), entry.get("chin_y")
    if type(eyes) is not int or type(chin) is not int or not 0 <= eyes < chin < SIZE[1]:
        raise ValueError("invalid eye_line_y/chin_y")
    if kind == "portrait":
        if abs(eyes-640) > 15 or abs(chin-1060) > 15:
            errors.append("eye or chin height")
        if chin+250 >= SIZE[1] or solid[chin+250].sum() < 2*w:
            errors.append("shoulder width")
        if relative.startswith("portrait/front/"):
            center = entry.get("eyes_center")
            if not integers(center, 2) or abs(center[0]-768) > 20 or center[1] != eyes:
                errors.append("eye centre")
    else:
        if abs(eyes-380) > 20 or entry.get("face") != GESTURES[pose]:
            errors.append("gesture eye height or expression")
        if pose == "hold_card":
            corners = entry.get("card_corners")
            if not isinstance(corners, list) or len(corners) != 4 or not all(
                    integers(p, 2) and 0 <= p[0] < SIZE[0] and 0 <= p[1] < SIZE[1] for p in corners):
                errors.append("card corners")
    # Exterior gaps between a lock of hair and the neck can meet the face rectangle.
    holes = Image.fromarray(np.pad((alpha == 0).astype("uint8"), 1, constant_values=1))
    ImageDraw.floodfill(holes, (0, 0), 2)
    cut = np.asarray(holes)[1+y:1+y+h, 1+x+w//5:1+x+w-w//5]
    if (cut == 1).any():
        errors.append("enclosed transparency inside face")
    fringe = rgba[(alpha >= 10) & (alpha <= 245), :3].astype("int16")
    if len(fringe) and np.mean((np.abs(fringe-[251, 240, 225]) <= 12).all(axis=1)) >= .02:
        errors.append("cream halo")
    yy, xx = np.where((alpha >= 10) & (alpha <= 200))
    if len(yy):
        padded = np.pad(solid, 6)
        near = np.zeros(len(yy), bool)
        for dy in range(-6, 7):
            for dx in range(-6, 7):
                if dx*dx+dy*dy <= 36:
                    near |= padded[yy+6+dy, xx+6+dx]
        if not near.all():
            errors.append("semi-transparent shadow beyond six pixels")
    islands = component_sizes(solid)[1:]
    if any(area > 200 for area in islands) and relative not in str(notes):
        errors.append("detached opaque component over 200 px")
    return errors, chin-eyes


def check_patch(root, kind, key, img, entry):
    x, y, w, h = box(entry.get("box"))
    if img.size != (w, h):
        return ["patch dimensions differ from box"]
    base = key if kind == "blink" else key.rsplit("/", 1)[0]
    with Image.open(root / (base+".png")) as source:
        orig = np.asarray(source.convert("RGBA").crop((x, y, x+w, y+h)), dtype=float)
    patch = np.asarray(img, dtype=float)
    alpha = patch[:, :, 3:4]/255
    ring = (alpha[:, :, 0] > 0) & (alpha[:, :, 0] < 1)
    if not ring.any():
        return ["missing feathered edge"]
    composite = Image.alpha_composite(Image.fromarray(orig.astype("uint8")), img)
    drift = np.abs(np.asarray(composite, dtype=float)[ring]-orig[ring]).mean(axis=0)
    return ["patch seam exceeds tolerance"] if (drift[:3] > 6).any() else []


def check_pack(directory):
    issues = []
    lengths = {"portrait": [], "gesture": []}
    spec = expected()
    files = {p.relative_to(directory).as_posix() for p in directory.rglob("*") if p.is_file()}
    wanted = {"sprites.json", "contact_sheet.jpg"}
    wanted.update(f"{k}/{s}.png" for k in spec for s in spec[k])
    issues.extend(f"missing {p}" for p in sorted(wanted-files))
    issues.extend(f"unexpected {p}" for p in sorted(files-wanted))
    if sum((directory/p).stat().st_size for p in files) > 40_000_000:
        issues.append("pack exceeds 40 MB")
    if "contact_sheet.jpg" in files:
        with Image.open(directory/"contact_sheet.jpg") as sheet:
            sheet.verify()
            if sheet.format != "JPEG" or (directory/"contact_sheet.jpg").stat().st_size > 1_500_000:
                issues.append("contact sheet format or size")
    if "sprites.json" not in files:
        return issues
    data = json.loads((directory/"sprites.json").read_text(encoding="utf-8-sig"))
    if not isinstance(data, dict):
        return issues+["manifest must be an object"]
    if (data.get("id") != directory.parent.name or data.get("canvas") != list(SIZE)
            or data.get("version") != 1 or data.get("emotions") != EMOTIONS or data.get("visemes") != VISEMES):
        issues.append("manifest header")
    for kind, keys in spec.items():
        entries = data.get(kind)
        if not isinstance(entries, dict):
            issues.append(f"missing manifest section {kind}")
            continue
        issues.extend(f"manifest {kind}/{k}: absent or unexpected" for k in sorted(keys ^ entries.keys()))
        for key in sorted(keys & entries.keys()):
            rel = f"{kind}/{key}"
            path = directory/(rel+".png")
            if not path.is_file():
                continue
            try:
                entry = entries[key]
                if not isinstance(entry, dict):
                    raise ValueError("manifest entry must be an object")
                limit = 500_000 if kind in lengths else 40_000
                if path.stat().st_size > limit:
                    issues.append(rel+": file budget exceeded")
                with Image.open(path) as img:
                    if img.format != "PNG" or img.mode != "RGBA":
                        raise ValueError("expected RGBA PNG")
                    if kind in lengths:
                        if img.size != SIZE:
                            raise ValueError("canvas must be 1536x2048")
                        failures, length = check_pixels(img, rel, entry, data.get("notes", ""))
                        lengths[kind].append((rel, length))
                    else:
                        failures = check_patch(directory, kind, key, img, entry)
                    issues.extend(rel+": "+msg for msg in failures)
            except (ValueError, OSError, TypeError, KeyError) as exc:
                issues.append(f"{rel}: {exc}")
    for kind, measurements in lengths.items():
        if measurements:
            low = min(n for _, n in measurements)
            tolerance = .04 if kind == "portrait" else .05
            issues.extend(f"{p}: inconsistent eye-to-chin height" for p, n in measurements
                          if n > low*(1+tolerance))
    return issues


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("character", nargs="?")
    group.add_argument("--all", action="store_true")
    args = parser.parse_args()
    ids = sorted({"P08", "P03"} | {p.parent.name for p in ROOT.glob("*/sprites")}) if args.all else [args.character]
    failed = False
    for ident in ids:
        directory = ROOT/ident/"sprites"
        try:
            issues = check_pack(directory) if directory.is_dir() else ["missing sprites directory"]
        except (ValueError, OSError, TypeError) as exc:
            issues = [str(exc)]
        for issue in issues:
            print(f"{ident}: {issue}")
        if not issues:
            print(f"{ident}: OK")
        failed |= bool(issues)
    return int(failed)


if __name__ == "__main__":
    raise SystemExit(main())
