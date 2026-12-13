#!/usr/bin/env python3
"""Room sounds of places, synthesised with FFmpeg: free, no licence questions, loopable.

    python3 tools/make_ambience.py [--out sound/library] [--seconds 30] [--only hospital,stadium]

Each file is 24 kHz mono, without words or music, and loops seamlessly (every
periodic event divides the length; noise has no seam). The studio brings it to
the bed level itself (AMBIENCE_TARGET_MEAN_DB) and ducks it under the voice.
These are honest stand-ins: a real recording (Freesound CC0, a phone in a real
clinic or stadium) replaces a file of the same name without code changes.
"""
import argparse
import subprocess
from pathlib import Path

# FFmpeg lavfi graphs; {d} is the length in seconds. Every periodic event divides 30 s.
RECIPES = {
    # Ward room tone and a heart monitor: a soft 1 kHz beep every second.
    "hospital": (
        "anoisesrc=color=brown:amplitude=0.12:d={d}:seed=11,lowpass=f=500,volume=0.8[room];"
        "anoisesrc=color=pink:amplitude=0.03:d={d}:seed=12,highpass=f=2500,lowpass=f=6000[air];"
        "aevalsrc='0.05*sin(2*PI*1000*t)*lt(mod(t\\,1)\\,0.09)*(1-mod(t\\,1)/0.09)':s=24000:d={d}[beep];"
        "[room][air][beep]amix=inputs=3:normalize=0"
    ),
    # A crowd in the stands: band-limited noise that swells and falls, under a low rumble.
    "stadium": (
        "anoisesrc=color=pink:amplitude=0.35:d={d}:seed=21,bandpass=f=900:width_type=h:w=1400,"
        "volume='0.55+0.3*sin(2*PI*t/15)+0.15*sin(2*PI*t/6)':eval=frame[crowd];"
        "anoisesrc=color=brown:amplitude=0.25:d={d}:seed=22,lowpass=f=180[rumble];"
        "[crowd][rumble]amix=inputs=2:normalize=0"
    ),
    # Air conditioning hum, a keyboard far away (soft clicks in bursts), paper now and then.
    "office": (
        "anoisesrc=color=brown:amplitude=0.1:d={d}:seed=31,lowpass=f=300[hvac];"
        "aevalsrc='0.03*sin(2*PI*100*t)':s=24000:d={d}[hum];"
        "anoisesrc=color=white:amplitude=0.25:d={d}:seed=32,highpass=f=1800,"
        "volume='lt(mod(t*9.0\\,1)\\,0.12)*gt(sin(2*PI*t/5)\\,0.3)*0.35':eval=frame[keys];"
        "anoisesrc=color=pink:amplitude=0.2:d={d}:seed=33,bandpass=f=3000:width_type=h:w=3000,"
        "volume='gt(mod(t\\,10)\\,7.2)*lt(mod(t\\,10)\\,7.8)*0.5':eval=frame[paper];"
        "[hvac][hum][keys][paper]amix=inputs=4:normalize=0"
    ),
    # Light traffic: a low rumble and cars that pass every 7.5 s, birds-free and wordless.
    "street": (
        "anoisesrc=color=brown:amplitude=0.18:d={d}:seed=41,lowpass=f=350[rumble];"
        "anoisesrc=color=pink:amplitude=0.25:d={d}:seed=42,bandpass=f=700:width_type=h:w=900,"
        "volume='0.15+0.6*pow(sin(PI*t/7.5)\\,6)':eval=frame[cars];"
        "[rumble][cars]amix=inputs=2:normalize=0"
    ),
}


def make(tag: str, out: Path, seconds: int) -> Path:
    dest = out / f"ambience_{tag}.wav"
    graph = RECIPES[tag].format(d=seconds) + f",atrim=0:{seconds},afade=t=in:d=0.02,afade=t=out:st={seconds - 0.02}:d=0.02,aresample=24000[out]"
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-filter_complex", graph, "-map", "[out]", "-ac", "1", "-ar", "24000", "-c:a", "pcm_s16le", str(dest)], check=True)
    return dest


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="sound/library")
    ap.add_argument("--seconds", type=int, default=30)
    ap.add_argument("--only", default="")
    a = ap.parse_args()
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    tags = [t for t in a.only.split(",") if t] or list(RECIPES)
    for t in tags:
        print(make(t, out, a.seconds))


if __name__ == "__main__":
    main()
