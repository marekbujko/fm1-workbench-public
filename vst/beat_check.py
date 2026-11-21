"""Do the beat-linked volume effects land on the beat on the real FM-1?

    cd vst && cargo build --release --examples && cd ..
    python vst/beat_check.py [--stock]

Runs examples/beat_play (the plugin's own functions and MIDI sender) while recording the FM-1's
USB audio. One note is held from beat 0, so the dips of a duck every quarter note should sit on
multiples of the beat. Reported per run: how deep the dips are, and where their lowest points
fall relative to the beat grid. --stock skips the FM-1+VA master volume runs.
"""
import os
import subprocess
import sys
import time
from pathlib import Path

import numpy as np
import sounddevice as sd

SR = 44100
BUILD = Path(__file__).parent / "target" / "release" / "examples"
os.environ.setdefault("FM1_WORKBENCH", str(Path(__file__).resolve().parent.parent))


def audio_in():
    found = [(i, sd.query_hostapis(d["hostapi"])["name"]) for i, d in enumerate(sd.query_devices())
             if "FM-1" in d["name"] and d["max_input_channels"] > 0]
    if not found:
        sys.exit("No audio input containing 'FM-1'.")
    return next((i for i, api in found if api == "MME"), found[0][0])


def run(device, *args):
    chunks = []
    with sd.InputStream(samplerate=SR, channels=2, device=device, dtype="float32", callback=lambda d, f, t, s: chunks.append(d.copy())):
        done = subprocess.run([BUILD / "beat_play", *map(str, args)], capture_output=True, text=True, encoding="utf-8")
        time.sleep(0.3)
    if done.returncode != 0:
        sys.exit(f"beat_play failed: {done.stderr.strip()[:300]}")
    return np.concatenate(chunks).mean(axis=1), done.stdout.strip()


def envelope_db(x, ms=2.0):
    w = int(SR * ms / 1000)
    return np.array([10 * np.log10(np.mean(x[i:i + w] ** 2) + 1e-12) for i in range(0, len(x) - w, w)]), ms


def analyse(x, tempo, seconds, kind):
    """Depth of the dips and where they sit: for a duck the lowest point of each dip relative to
    its beat; for a gate the mid-point (6 dB below full) of each opening relative to its step."""
    e, ms = envelope_db(x)
    onset = int(np.argmax(e > np.percentile(e, 95) - 30))   # the note starts on beat 0
    e = e[onset:onset + int(seconds * 1000 / ms)]
    top = np.percentile(e, 98)
    beat = 60.0 / tempo * 1000 / ms                         # one beat in envelope frames
    depth, offsets = [], []
    if kind == "gate":                                      # "Eighths": open on every other sixteenth
        period = beat / 2
        loud = e > top - 6
        rises = np.flatnonzero(loud[1:] & ~loud[:-1]) + 1
        for r in rises:
            if r > period / 2:
                offsets.append((r - round(r / period) * period) * ms)
        for k in range(1, int(len(e) / period)):
            lo = int(k * period - period / 2)
            depth.append(top - e[lo:lo + int(period)].min())
    else:
        for k in range(1, int(len(e) / beat)):              # skip beat 0: the note's own onset
            centre = int(k * beat)
            lo, hi = max(0, centre - int(beat / 2)), min(len(e), centre + int(beat / 2))
            low = lo + int(np.argmin(e[lo:hi]))
            depth.append(top - e[low]); offsets.append((low - centre) * ms)
    return dict(top=float(top), depth=float(np.median(depth)), offsets=offsets)


def main():
    device = audio_in()
    runs = [("trim", 120, 4, 0.5)]
    if "--stock" not in sys.argv:
        runs = [("duck", 120, 4, 1.0), ("duck", 90, 4, 1.0), ("gate", 120, 4, 0.5)] + runs
    for kind, tempo, seconds, period in runs:
        for naive in ((False, True) if tempo == 120 and kind != "trim" else (False,)):
            args = [kind, tempo, seconds] + (["naive"] if naive else [])
            x, log = run(device, *args)
            r = analyse(x, tempo, seconds, kind)
            offs = np.array(r["offsets"])
            what = "openings reach half level" if kind == "gate" else "lowest point"
            print(log)
            print(f"   full level {r['top']:.1f} dBFS, dips {r['depth']:.1f} dB deep; {what} {np.median(offs):+.0f} ms from the beat "
                  f"(from {offs.min():+.0f} to {offs.max():+.0f}, {len(offs)} of them)", flush=True)
            time.sleep(0.5)


if __name__ == "__main__":
    main()
