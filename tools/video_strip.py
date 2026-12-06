"""Film strip of a local video, for an agent that sees images but not video.

ffmpeg finds the exact cuts; for every shot the first, middle and last frames
are put in a column with the shot number, time, length and the words heard
during it (from an .srt next to the video, or --srt). Output: sheet_NN.png
(8 shots per sheet) and shots.md with the cut list and simple statistics.

    python3 tools/video_strip.py <video.mp4> [--out DIR] [--srt FILE] [--threshold 0.3]

Free and local: needs ffmpeg/ffprobe and Pillow.
"""
import argparse
import re
import statistics
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

THUMB_W = 180
PER_SHEET = 8
FONT_PATHS = [
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/Library/Fonts/Arial Unicode.ttf",
    "C:/Windows/Fonts/arial.ttf",
]


def font(size):
    for p in FONT_PATHS:
        if Path(p).exists():
            return ImageFont.truetype(p, size)
    return ImageFont.load_default()


def probe(video):
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
         "stream=width,height:format=duration", "-of", "default=nw=1", str(video)],
        capture_output=True, text=True, check=True).stdout
    vals = dict(line.split("=", 1) for line in out.strip().splitlines() if "=" in line)
    return float(vals["duration"]), int(vals["width"]), int(vals["height"])


def cuts(video, threshold):
    res = subprocess.run(
        ["ffmpeg", "-hide_banner", "-nostats", "-i", str(video), "-an", "-vf",
         f"select='gt(scene,{threshold})',showinfo", "-f", "null", "-"],
        capture_output=True, text=True)
    return [float(m) for m in re.findall(r"pts_time:([0-9.]+)", res.stderr)]


def srt_lines(path):
    if not path or not Path(path).exists():
        return []
    text = Path(path).read_text(encoding="utf8", errors="replace")
    items = []
    for block in re.split(r"\n\s*\n", text.strip()):
        m = re.search(r"(\d+):(\d+):(\d+)[,.](\d+)\s*-->\s*(\d+):(\d+):(\d+)[,.](\d+)", block)
        if not m:
            continue
        g = [int(x) for x in m.groups()]
        start = g[0] * 3600 + g[1] * 60 + g[2] + g[3] / 1000
        end = g[4] * 3600 + g[5] * 60 + g[6] + g[7] / 1000
        words = " ".join(block.splitlines()[2:]).strip()
        items.append((start, end, words))
    return items


def frame(video, t, path, w):
    subprocess.run(
        ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-ss", f"{max(t, 0):.3f}", "-i", str(video),
         "-frames:v", "1", "-vf", f"scale={w}:-2", str(path)],
        check=True)
    return Image.open(path).convert("RGB")


def wrap(draw, text, fnt, width):
    lines, line = [], ""
    for word in text.split():
        test = (line + " " + word).strip()
        if draw.textlength(test, font=fnt) <= width:
            line = test
        else:
            if line:
                lines.append(line)
            line = word
    if line:
        lines.append(line)
    return lines


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("video")
    ap.add_argument("--out")
    ap.add_argument("--srt")
    ap.add_argument("--threshold", type=float, default=0.3)
    a = ap.parse_args()
    video = Path(a.video).resolve()
    out = Path(a.out or video.with_suffix("").as_posix() + "_strip")
    out.mkdir(parents=True, exist_ok=True)
    srt = a.srt or next((str(p) for p in [video.with_suffix(".srt"), video.parent / "subtitles-ru.srt"] if p.exists()), None)
    words = srt_lines(srt)

    duration, w, h = probe(video)
    bounds = [0.0] + [c for c in cuts(video, a.threshold) if 0.2 < c < duration - 0.2] + [duration]
    shots = [(bounds[i], bounds[i + 1]) for i in range(len(bounds) - 1)]
    lengths = [e - s for s, e in shots]

    thumb_h = round(THUMB_W * h / w)
    f_small, f_label = font(13), font(15)
    label_h = 150
    md = [f"# {video.name}", "",
          f"Длина {duration:.1f} с, планов {len(shots)}, медиана {statistics.median(lengths):.2f} с, "
          f"самый длинный {max(lengths):.2f} с, самый короткий {min(lengths):.2f} с.",
          f"Склейки найдены ffmpeg (порог сцены {a.threshold}). Субтитры: {Path(srt).name if srt else 'нет'}.", "",
          "| # | Начало | Конец | Длина | Слова за план |", "|---|---|---|---|---|"]

    for sheet_no in range(0, len(shots), PER_SHEET):
        batch = shots[sheet_no:sheet_no + PER_SHEET]
        sheet = Image.new("RGB", (len(batch) * (THUMB_W + 8) + 8, 3 * (thumb_h + 6) + label_h + 12), "white")
        draw = ImageDraw.Draw(sheet)
        for col, (s, e) in enumerate(batch):
            n = sheet_no + col + 1
            x = 8 + col * (THUMB_W + 8)
            for row, t in enumerate([s + 0.04, (s + e) / 2, e - 0.06]):
                img = frame(video, t, out / f"tmp_{n}_{row}.png", THUMB_W)
                sheet.paste(img.resize((THUMB_W, thumb_h)), (x, 6 + row * (thumb_h + 6)))
            heard = " ".join(t for (ws, we, t) in words if ws < e and we > s)
            y = 3 * (thumb_h + 6) + 8
            draw.text((x, y), f"#{n}  {s:.1f}–{e:.1f}  ({e - s:.1f} с)", fill="black", font=f_label)
            for i, line in enumerate(wrap(draw, heard, f_small, THUMB_W)[:7]):
                draw.text((x, y + 20 + i * 16), line, fill=(40, 40, 160), font=f_small)
            md.append(f"| {n} | {s:.2f} | {e:.2f} | {e - s:.2f} | {heard} |")
        name = out / f"sheet_{sheet_no // PER_SHEET + 1:02d}.png"
        sheet.save(name)
        print(name)
    for p in out.glob("tmp_*.png"):
        p.unlink()
    (out / "shots.md").write_text("\n".join(md) + "\n", encoding="utf8")
    print(out / "shots.md")
    print(md[2])


if __name__ == "__main__":
    sys.exit(main())
