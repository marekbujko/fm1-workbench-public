"""What can retune a single note on the FM-1, measured from its USB audio.

A note takes its parameters when it starts (FINDINGS.md), so anything that moves the pitch and is set just before a
note-on retunes that note alone, chords included. Two candidates:

  peg      the four pitch-EG levels moved together away from 50: cents per step, at several keys
  detune   every operator's detune moved together away from 7: cents per step, at several keys
  grid     the tuning the app uses (nearest key + pitch-EG steps + detune steps) on a set of targets: the error left

Parameter changes and notes only. The selected preset is selected again at the end, which drops the test voice.

    python test_microtuning.py      -> dumps/microtuning.json
"""
import json, pathlib, sys, time
import numpy as np, mido
import dx7, fm1_readback as rb
from fm1 import in_port, out_port, recording, SR
from test_pitch_bend import load, sine_voice, hilbert

OUT = pathlib.Path(__file__).resolve().parent / 'dumps'
KEYS = (33, 45, 57, 69, 81, 93)
PEG = (130, 131, 132, 133)              # PL1..PL4
DETUNE = [20 + 21 * i for i in range(6)]   # DT of the six operators, in VCED order


def param(o, p, v):
    o.send(mido.Message('sysex', data=[0x43, 0x10, (p >> 7) & 3, p & 127, v]))


def hz(x):
    """Frequency of a steady sine: slope of its phase over the middle of the note."""
    peak = np.abs(x).max()
    live = np.flatnonzero(np.abs(x) > 0.3 * peak)
    a, b = live[0] + int(0.08 * SR), live[-1] - int(0.05 * SR)
    phase = np.unwrap(np.angle(hilbert(x[a:b])))
    return float(np.polyfit(np.arange(len(phase)), phase, 1)[0] * SR / (2 * np.pi))


def play(o, key, setup=lambda: None, secs=0.5):
    with recording(seconds_max=secs + 2) as rec:
        time.sleep(0.2); setup(); time.sleep(0.03)
        o.send(mido.Message('note_on', note=key, velocity=100)); time.sleep(secs)
        o.send(mido.Message('note_off', note=key)); time.sleep(0.25)
    x = rec['audio']
    return hz(x[:, 0] if x.ndim > 1 else x)


def cents(f, ref):
    return 1200 * np.log2(f / ref)


def tune(target):
    """Mirror of app/tuning.js `split`: nearest key, pitch-EG steps and detune steps for a pitch in MIDI notes."""
    best = None
    for k in range(-4, 5):
        key = round(target - 0.375 * k)
        err = (target - key) * 100 - 37.5 * k
        if best is None or abs(err) < abs(best[2]) - 1e-9 or (abs(abs(err) - abs(best[2])) < 1e-9 and abs(k) < abs(best[1])):
            best = (key, k, err)
    return best


def main():
    res = {}
    with out_port() as o, in_port() as i:
        ident = rb.identify(o, i)
        slot0 = rb.current_preset(o, i, ident) if ident and ident['va'] else None
        res['firmware'] = ident and ident['name']
        v = sine_voice()
        load(o, v)
        base = {key: play(o, key) for key in KEYS}
        res['base_cents_from_equal'] = {key: round(cents(f, 440 * 2 ** ((key - 69) / 12)), 2) for key, f in base.items()}
        print('base', res['base_cents_from_equal'])

        res['peg'] = {}
        for key in (45, 69, 93):
            row = {}
            for k in (-6, -4, -3, -2, -1, 1, 2, 3, 4, 6):
                f = play(o, key, lambda: [param(o, p, 50 + k) for p in PEG])
                row[k] = round(cents(f, base[key]), 2)
            [param(o, p, 50) for p in PEG]
            res['peg'][key] = row
            print('peg', key, row)

        res['detune'] = {}
        for key in KEYS:
            row = {}
            for d in (-7, -5, -3, -2, -1, 1, 2, 3, 5, 7):
                f = play(o, key, lambda: [param(o, p, 7 + d) for p in DETUNE])
                row[d] = round(cents(f, base[key]), 2)
            [param(o, p, 7) for p in DETUNE]
            res['detune'][key] = row
            print('detune', key, row)

        if slot0 is not None:                    # select another preset and come back: drops the test voice
            o.send(mido.Message('program_change', channel=0, program=(slot0 + 1) % 128)); time.sleep(0.3)
            o.send(mido.Message('program_change', channel=0, program=slot0)); time.sleep(0.3)
    OUT.mkdir(exist_ok=True)
    (OUT / 'microtuning.json').write_text(json.dumps(res, indent=1))


if __name__ == '__main__':
    sys.exit(main())
