"""Check a hero's sprite files against the sprite brief (tz-sprites-chatgpt.md).

  python3 tools/sprite_check.py cast/packs/P08        # prints a report, exit 1 on a defect

Drop-in: put the files in cast/packs/<ID>/portrait/<view>/<emotion>.png and
cast/packs/<ID>/gesture/<view>/<gesture>.png, then run
`python3 tools/cast_pack_index.py`. The index records every sprite with its
defects; the studio uses only sprites with none (server/castPack.ts), the
rest of the time it keeps cutting heads from emotions.png.

What is checked, automatically and for free:
  * the name: a known view and emotion or gesture (a typo is a missing sprite);
  * the canvas: 1536x2048, RGBA with a real alpha channel;
  * top, left and right edges transparent; the figure cut straight by the
    bottom edge over at least 35% of the width; 60 px of air above the head;
  * the cut-out edge (tools/alpha_edge.py): a cream or white halo, crumbs;
    holes only on portraits (between an arm and the body is transparent).
Not checked here (needs eyes): the likeness, five fingers, the head size.
"""
import json
import os
import sys

import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import alpha_edge  # noqa: E402

W, H = 1536, 2048
PORTRAIT_VIEWS = ["front", "q3_l", "q3_r"]
PROFILE_VIEWS = ["profile_l", "profile_r"]
EMOTIONS = ["joy", "sad", "angry", "surprised", "afraid", "calm", "talking", "skeptical", "explaining", "displeased"]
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


def check_sprite(path, rel):
    issues = []
    kind = rel.split("/")[0]
    if rel not in expected():
        return [f"имя не по ТЗ: {rel} (ракурс/эмоция или жест с опечаткой?)"]
    try:
        im = Image.open(path)
    except Exception as err:  # noqa: BLE001
        return [f"файл не читается: {err}"]
    if im.size != (W, H):
        issues.append(f"холст {im.size[0]}x{im.size[1]}, нужен {W}x{H}")
    if im.mode not in ("RGBA", "LA") and "transparency" not in im.info:
        return issues + ["нет прозрачности (нужен PNG RGBA)"]
    rgba = np.asarray(im.convert("RGBA")).astype(np.float32)
    a = rgba[..., 3]
    if a.min() > 250:
        return issues + ["фон не прозрачный: альфа везде непрозрачна"]
    if max(a[0].max(), a[:, 0].max(), a[:, -1].max()) >= 10:
        issues.append("верхний, левый или правый край не прозрачный (фигура обрезана или осталась подложка)")
    share = float((a[-1] >= 128).mean())
    if share < BOTTOM_MIN_SHARE:
        issues.append(f"низ не срезан краем: фигура касается нижнего края на {share:.0%} ширины (нужно ≥ {BOTTOM_MIN_SHARE:.0%})")
    rows = np.where((a >= 128).any(axis=1))[0]
    if rows.size and rows[0] < TOP_AIR_PX:
        issues.append(f"над головой {rows[0]} px, нужно ≥ {TOP_AIR_PX}")
    for bg in (alpha_edge.CREAM, WHITE):
        rep = alpha_edge.report(rgba, bg)
        for msg in rep["issues"]:
            if msg.startswith("дыры") and kind != "portrait":
                continue
            if msg not in issues:
                issues.append(msg)
    return issues


def check_pack(pack_dir):
    """{relative name: [defects]} for every PNG under portrait/ and gesture/."""
    out = {}
    for kind in ("portrait", "gesture"):
        base = os.path.join(pack_dir, kind)
        if not os.path.isdir(base):
            continue
        for dirpath, _, files in os.walk(base):
            for f in sorted(files):
                if not f.lower().endswith(".png"):
                    continue
                full = os.path.join(dirpath, f)
                rel = os.path.relpath(full, pack_dir).replace(os.sep, "/")
                out[rel] = check_sprite(full, rel)
    return dict(sorted(out.items()))


def main(argv):
    if len(argv) != 1:
        print(__doc__)
        return 2
    report = check_pack(argv[0])
    missing = [n for n in expected() if n not in report]
    bad = {k: v for k, v in report.items() if v}
    print(json.dumps({"ok": [k for k, v in report.items() if not v], "defects": bad, "missing": len(missing)}, ensure_ascii=False, indent=1))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
