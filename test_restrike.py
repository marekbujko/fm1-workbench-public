"""A key struck again while it still sounds: does the FM-1 add a second voice or start the first one again, and what
does one note-off release? Measured from the USB audio with a sustained 110 Hz sine (A2), every note-on a whole
number of periods after the first so that the voices add up (two: +6 dB).

  same     note-on, note-on (same key), note-off, note-off: the level after each
  eight    eight note-ons on one key, then eight note-offs: the level after each
  octave   the same pitch from another key: A3 with the carrier's ratio halved, next to A2 (two voices, two keys)
  which    two voices on one key that sound different (the carrier's ratio doubled before the second note-on):
           which one does the first note-off release?

Parameter changes and notes only. Every note-on gets its own note-off (one note-off releases one voice), and the
selected preset is selected again at the end, which drops the test voice.

    python test_restrike.py      -> dumps/restrike.json
"""
import json, pathlib, time
import numpy as np, mido
import dx7, fm1_readback as rb
from fm1 import in_port, out_port, recording, SR

OUT = pathlib.Path(__file__).resolve().parent / 'dumps'
KEY, HZ = 45, 110.0
PERIOD = 1 / HZ


def load(o, v):
    """Whole voice as parameter changes (never a dump)."""
    d = dx7.vced_list(v)[:155] + [63]
    for p in list(range(145)) + [155]:
        o.send(mido.Message('sysex', data=[0x43, 0x10, (p >> 7) & 3, p & 127, d[p]]))
    time.sleep(0.05)


def sine_voice(fc=1):
    v = dx7.init_voice('STRIKE', ALG=31, FB=0, LFD=0, LPMD=0, LAMD=0)
    for n in range(1, 7):
        v['ops'][n].update(OL=0, R1=99, R2=99, R3=99, R4=99, L1=99, L2=99, L3=99, L4=0, DT=7, FC=1, FF=0, KVS=0, AMS=0)
    v['ops'][1].update(OL=90, FC=fc)
    return v


def run(o, steps, gap=0.4):
    """steps: MIDI messages, or None for a pause of ten periods. The level (dB re the first) in the 0.2 s before the
    next step, for each step."""
    marks = []
    with recording(len(steps) * gap + 2) as rec:
        time.sleep(0.3); t0 = time.perf_counter()
        for k, m in enumerate(steps):
            at = k * round(gap / PERIOD) * PERIOD            # a whole number of periods apart
            while time.perf_counter() - t0 < at: pass
            if m is not None: o.send(m)
            marks.append(0.3 + at)
        time.sleep(gap + 0.2)
    x = rec['audio']; lv = []
    for at in marks:
        s = x[int((at + gap - 0.22) * SR):int((at + gap - 0.02) * SR)]
        lv.append(20 * np.log10(np.sqrt(np.mean(s ** 2)) + 1e-9))
    return [round(float(v - lv[0]), 1) if v > -85 else None for v in lv], round(float(lv[0]), 1)


if __name__ == '__main__':
    on = lambda k=KEY: mido.Message('note_on', note=k, velocity=100)
    off = lambda k=KEY: mido.Message('note_off', note=k)
    res = {}
    with out_port() as o, in_port() as i:
        ident = rb.identify(o, i); slot = rb.current_preset(o, i, ident) if ident and ident['va'] else None
        print('unit:', ident and ident['name'], '| selected preset', slot)
        try:
            load(o, sine_voice())
            lv, ref = run(o, [on(), on(), off(), off(), None])
            print(f'same key: one note {ref} dBFS; after a second note-on {lv[1]} dB; after one note-off {lv[2]}; after the second {lv[3]}; later {lv[4]}   (None: silent)')
            res['same'] = lv
            lv, _ = run(o, [on()] * 8 + [off()] * 8 + [None])
            print('eight note-ons on one key, level after each (dB re one):', lv[:8])
            print('   then eight note-offs, level after each:', lv[8:16], '| later', lv[16])
            print('   (two voices in step: +6.0, three +9.5, four +12.0, six +15.6, eight +18.1)')
            res['eight'] = lv
            # the same pitch from the key an octave up: ratio 0.5 (coarse 0)
            lv1, ref = run(o, [on(), None, off(), None])
            o.send(mido.Message('sysex', data=[0x43, 0x10, 0, dx7.param_index(1, 'FC'), 0])); time.sleep(0.05)
            lv2, ref2 = run(o, [on(KEY + 12), None, off(KEY + 12), None])
            print(f'A2 at ratio 1: {ref} dBFS; A3 at ratio 0.5: {ref2} dBFS (the same 110 Hz from another key)')
            # one voice on each key: A1 at ratio 1, then the ratio halved and A2 added
            o.send(mido.Message('sysex', data=[0x43, 0x10, 0, dx7.param_index(1, 'FC'), 1])); time.sleep(0.05)
            half = mido.Message('sysex', data=[0x43, 0x10, 0, dx7.param_index(1, 'FC'), 0])
            steps = [on(), half, on(KEY + 12), off(), off(KEY + 12), None]
            marks = []
            with recording(6) as rec:
                time.sleep(0.3); t0 = time.perf_counter()
                at = 0
                for k, m in enumerate(steps):
                    at = {0: 0, 1: 0.2, 2: round(0.4 / PERIOD) * PERIOD, 3: 0.8, 4: 1.2, 5: 1.6}[k]
                    while time.perf_counter() - t0 < at: pass
                    if m is not None: o.send(m)
                    marks.append(0.3 + at)
                time.sleep(0.6)
            x = rec['audio']
            lvl = lambda a, b: round(float(20 * np.log10(np.sqrt(np.mean(x[int(a * SR):int(b * SR)] ** 2)) + 1e-9)), 1)
            a, b2, c, d = lvl(0.45, 0.65), lvl(0.85, 1.05), lvl(1.25, 1.45), lvl(1.7, 1.9)
            print(f'two keys, one pitch: A2 alone {a} dBFS; with A3 at half the ratio {round(b2 - a, 1)} dB more; A2 released {round(c - a, 1)}; both released {d} dBFS')
            res['octave'] = {'one': a, 'both': b2, 'second_only': c, 'after': d}
            # which voice a note-off releases: the first at 110 Hz, the second (ratio 2) at 220 Hz, on one key
            ratio = lambda fc: mido.Message('sysex', data=[0x43, 0x10, 0, dx7.param_index(1, 'FC'), fc])
            o.send(ratio(1)); time.sleep(0.05)
            with recording(5) as rec:
                time.sleep(0.3)
                for m, wait in ((on(), 0.2), (ratio(2), 0.2), (on(), 0.4), (off(), 0.5), (off(), 0.4)): o.send(m); time.sleep(wait)
            x = rec['audio']
            def tone(a, b, hz):
                seg = x[int(a * SR):int(b * SR)]; w = np.exp(-2j * np.pi * hz * np.arange(len(seg)) / SR) * np.hanning(len(seg))
                return round(float(20 * np.log10(abs(np.sum(seg * w)) / np.hanning(len(seg)).sum() * 2 + 1e-9)), 1)
            both = (tone(0.8, 1.05, 110), tone(0.8, 1.05, 220)); left = (tone(1.25, 1.55, 110), tone(1.25, 1.55, 220))
            kept = ('the second (newest): a note-off releases the oldest voice on the key' if left[1] > left[0] + 20 else
                    'the first (oldest): a note-off releases the newest voice on the key' if left[0] > left[1] + 20 else 'unclear')
            print(f'two different voices on one key: 110 Hz {both[0]} dBFS and 220 Hz {both[1]} dBFS; after one note-off 110 Hz {left[0]}, 220 Hz {left[1]}: left sounding is {kept}')
            res['which'] = {'both': both, 'after_one_off': left}
        finally:
            for k in (KEY, KEY + 12):                         # a note-off releases one voice: as many as were struck
                for _ in range(16): o.send(off(k)); time.sleep(0.002)
            if slot is not None: o.send(mido.Message('program_change', program=slot)); time.sleep(0.1)
    OUT.mkdir(exist_ok=True); (OUT / 'restrike.json').write_text(json.dumps(res, indent=1))
