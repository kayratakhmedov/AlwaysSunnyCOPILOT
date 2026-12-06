"""Meters for things an agent cannot see or hear: motion and voice.

    python3 tools/av_meter.py motion <video> --cuts <shots.md> [--crop W:H:X:Y] [--out file.md]
        Per shot: how many NEW pictures per second the viewer gets (a still
        frame repeated = 0; smooth AI video ≈ 24–30; hand animation "on twos"
        ≈ 12), how much changes per new picture, and the biggest jump (jerk).

    python3 tools/av_meter.py voice <audio-or-video> [--out plot.png] [--from S] [--to S]
        Pitch (the melody of the voice) and loudness over time, drawn as a
        picture, plus numbers: pitch range in semitones, share of voiced time,
        pauses. A flat "announcer" voice shows as a flat line, an acted voice
        as hills and jumps.

Free and local: ffmpeg, numpy and Pillow.
"""
import argparse
import re
import statistics
import subprocess
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"


def font(size):
    try:
        return ImageFont.truetype(FONT, size)
    except OSError:
        return ImageFont.load_default()


# ---------- motion ----------

def frame_diffs(video, crop):
    vf = (f"crop={crop}," if crop else "") + "signalstats,metadata=print:key=lavfi.signalstats.YDIF"
    res = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-i", str(video), "-an", "-vf", vf, "-f", "null", "-"],
                         capture_output=True, text=True)
    times = [float(t) for t in re.findall(r"pts_time:([0-9.]+)", res.stderr)]
    vals = [float(v) for v in re.findall(r"lavfi\.signalstats\.YDIF=([0-9.]+)", res.stderr)]
    n = min(len(times), len(vals))
    return np.array(times[:n]), np.array(vals[:n])


def read_cuts(md):
    rows = re.findall(r"^\|\s*(\d+)\s*\|\s*([0-9.]+)\s*\|\s*([0-9.]+)\s*\|", Path(md).read_text(encoding="utf8"), re.M)
    return [(int(a), float(b), float(c)) for a, b, c in rows]


def motion(args):
    t, d = frame_diffs(args.video, args.crop)
    shots = read_cuts(args.cuts)
    new_thr = args.new_threshold
    lines = [f"# Движение: {Path(args.video).name}", "",
             f"Новый рисунок = кадр, отличный от предыдущего больше чем на {new_thr} (YDIF, 0–255). Кадры у склеек отброшены.", "",
             "| # | Начало | Длина | Новых рисунков в секунду | Средняя смена за рисунок | Самый резкий скачок | Неподвижно, % |",
             "|---|---|---|---|---|---|---|"]
    totals = []
    for n, s, e in shots:
        m = (t > s + 0.08) & (t < e - 0.08)
        if m.sum() < 3:
            continue
        dd = d[m]
        dur = max(t[m][-1] - t[m][0], 1e-6)
        new = dd > new_thr
        rate = new.sum() / dur
        mean_change = float(dd[new].mean()) if new.any() else 0.0
        jerk = float(dd.max())
        still = 100.0 * (1 - new.mean())
        totals.append((e - s, rate, mean_change))
        lines.append(f"| {n} | {s:.2f} | {e - s:.2f} | {rate:.1f} | {mean_change:.2f} | {jerk:.1f} | {still:.0f} |")
    if totals:
        w = sum(x[0] for x in totals)
        lines += ["", f"Взвешенно по времени: новых рисунков {sum(x[0] * x[1] for x in totals) / w:.1f}/с, "
                      f"смена за рисунок {sum(x[0] * x[2] for x in totals) / w:.2f}."]
    text = "\n".join(lines) + "\n"
    if args.out:
        Path(args.out).write_text(text, encoding="utf8")
    print(text)


# ---------- voice ----------

def load_audio(path, sr=16000):
    raw = subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-i", str(path), "-vn", "-ac", "1", "-ar", str(sr),
                          "-f", "f32le", "-"], capture_output=True, check=True).stdout
    return np.frombuffer(raw, dtype=np.float32).copy(), sr


def pitch_track(x, sr, hop=0.01, fmin=70, fmax=450, yin_threshold=0.15):
    """YIN pitch tracker (de Cheveigné & Kawahara, 2002) in plain numpy."""
    h = int(sr * hop)
    tau_min, tau_max = int(sr / fmax), int(sr / fmin)
    w = 2 * tau_max  # integration window
    n = w + tau_max
    nfft = 1 << int(np.ceil(np.log2(n + w)))
    f0, rms, conf = [], [], []
    for i in range(0, len(x) - n, h):
        fr = x[i:i + n].astype(np.float64)
        fr = fr - fr.mean()
        rms.append(float(np.sqrt(np.mean(fr[:w] ** 2)) + 1e-9))
        a = np.fft.rfft(fr[:w], nfft)
        b = np.fft.rfft(fr, nfft)
        r = np.fft.irfft(np.conj(a) * b, nfft)[:tau_max + 1]
        sq = np.concatenate([[0.0], np.cumsum(fr ** 2)])
        e0 = sq[w]
        et = sq[np.arange(tau_max + 1) + w] - sq[np.arange(tau_max + 1)]
        d = e0 + et - 2 * r
        d[0] = 0
        cum = np.cumsum(d[1:])
        dn = np.ones_like(d)
        dn[1:] = d[1:] * np.arange(1, tau_max + 1) / np.maximum(cum, 1e-12)
        cand = np.where(dn[tau_min:] < yin_threshold)[0]
        if len(cand) == 0:
            f0.append(np.nan)
            conf.append(float(dn[tau_min:].min()))
            continue
        t = cand[0] + tau_min
        while t + 1 <= tau_max and dn[t + 1] < dn[t]:
            t += 1
        if 1 <= t < tau_max:
            p, q, s = dn[t - 1], dn[t], dn[t + 1]
            den = p - 2 * q + s
            t = t + (0.5 * (p - s) / den if den else 0)
        f0.append(sr / t)
        conf.append(float(q) if 1 <= int(t) < tau_max else 0.0)
    f0, rms = np.array(f0), np.array(rms)
    db = 20 * np.log10(rms)
    audible = db[db > -100]
    gate = (np.percentile(audible, 90) - 30) if len(audible) else 0
    f0[db < gate] = np.nan
    # octave errors: fold everything into ±1 octave of a running median
    v = f0[~np.isnan(f0)]
    if len(v):
        med = np.median(v)
        f0 = np.where(f0 > med * 1.9, f0 / 2, f0)
        f0 = np.where(f0 < med / 1.9, f0 * 2, f0)
    # drop isolated single frames
    keep = f0.copy()
    for i in range(len(f0)):
        if np.isnan(f0[i]):
            continue
        nb = f0[max(0, i - 2):i + 3]
        if np.sum(~np.isnan(nb)) < 3:
            keep[i] = np.nan
    voiced = ~np.isnan(keep)
    return np.arange(len(keep)) * hop, keep, db, voiced


def voice(args):
    x, sr = load_audio(args.audio)
    if args.start or args.end:
        a = int((args.start or 0) * sr)
        b = int(args.end * sr) if args.end else len(x)
        x = x[a:b]
    t, f0, db, voiced = pitch_track(x, sr)
    t = t + (args.start or 0)
    v = f0[~np.isnan(f0)]
    if len(v) < 20:
        print("Голос почти не найден.")
        return
    semis = 12 * np.log2(v / np.median(v))
    p5, p95 = np.percentile(semis, [5, 95])
    # pauses: runs of unvoiced >= 0.25 s inside speech
    pauses, run = [], 0
    for flag in voiced:
        if not flag:
            run += 1
        else:
            if run * 0.01 >= 0.25:
                pauses.append(run * 0.01)
            run = 0
    # pitch movement: mean absolute change between voiced 100 ms steps, in semitones
    step = 10
    vv = f0[::step]
    vv = vv[~np.isnan(vv)]
    moves = np.abs(np.diff(12 * np.log2(vv))) if len(vv) > 2 else np.array([0.0])
    moves = moves[moves < 7]
    stats = {
        "медиана высоты, Гц": f"{np.median(v):.0f}",
        "размах высоты (5–95%), полутонов": f"{p95 - p5:.1f}",
        "движение мелодии, полутонов за 0,1 с": f"{moves.mean():.2f}",
        "доля звучащего голоса, %": f"{100 * voiced.mean():.0f}",
        "пауз ≥0,25 с": f"{len(pauses)}, средняя {statistics.mean(pauses):.2f} с" if pauses else "0",
        "размах громкости звучащего (10–90%), дБ": f"{np.percentile(db[db > -100], 90) - np.percentile(db[db > -100], 10):.1f}",
    }
    for k, val in stats.items():
        print(f"{k}: {val}")
    if args.out:
        draw_voice(args.out, t, f0, db, np.median(v), args.title or Path(args.audio).name, stats, args.marks)


def draw_voice(out, t, f0, db, ref, title, stats, marks):
    W, H = 1600, 620
    img = Image.new("RGB", (W, H), "white")
    g = ImageDraw.Draw(img)
    left, right = 70, W - 20
    t0, t1 = float(t[0]), float(t[-1])
    X = lambda s: left + (s - t0) / max(t1 - t0, 1e-6) * (right - left)
    # loudness panel
    top1, bot1 = 60, 200
    lo, hi = np.percentile(db, 5), np.percentile(db, 99.5)
    g.text((10, top1), "громк.", fill="gray", font=font(13))
    pts = [(X(tt), bot1 - (min(max(d, lo), hi) - lo) / max(hi - lo, 1e-6) * (bot1 - top1)) for tt, d in zip(t[::3], db[::3])]
    g.line(pts, fill=(150, 150, 150), width=1)
    # pitch panel, semitones around the median, -12..+12
    top2, bot2 = 230, 560
    mid = (top2 + bot2) / 2
    for s in (-12, -6, 0, 6, 12):
        y = mid - s / 12 * (bot2 - top2) / 2
        g.line([(left, y), (right, y)], fill=(230, 230, 230))
        g.text((10, y - 8), f"{s:+d} пт", fill="gray", font=font(13))
    prev = None
    for tt, f in zip(t, f0):
        if np.isnan(f):
            prev = None
            continue
        s = 12 * np.log2(f / ref)
        p = (X(tt), mid - max(-12, min(12, s)) / 12 * (bot2 - top2) / 2)
        if prev:
            g.line([prev, p], fill=(20, 60, 200), width=3)
        prev = p
    for sec in range(int(t0), int(t1) + 1):
        g.text((X(sec) - 6, bot2 + 8), str(sec), fill="gray", font=font(12))
    for m in marks or []:
        tm, _, label = m.partition(":")
        x = X(float(tm))
        g.line([(x, top1), (x, bot2)], fill=(220, 80, 80), width=1)
        g.text((x + 3, top2 - 2), label, fill=(200, 40, 40), font=font(13))
    g.text((left, 10), title, fill="black", font=font(20))
    g.text((left, 34), " · ".join(f"{k}: {v}" for k, v in list(stats.items())[1:4]), fill=(60, 60, 60), font=font(14))
    img.save(out)
    print(out)


def main():
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    m = sub.add_parser("motion")
    m.add_argument("video")
    m.add_argument("--cuts", required=True)
    m.add_argument("--crop")
    m.add_argument("--new-threshold", type=float, default=0.6)
    m.add_argument("--out")
    v = sub.add_parser("voice")
    v.add_argument("audio")
    v.add_argument("--out")
    v.add_argument("--title")
    v.add_argument("--from", dest="start", type=float)
    v.add_argument("--to", dest="end", type=float)
    v.add_argument("--mark", dest="marks", action="append", help="время:подпись, например 15.4:Смотри")
    a = ap.parse_args()
    if a.cmd == "motion":
        motion(a)
    else:
        voice(a)


if __name__ == "__main__":
    sys.exit(main())
