"""Pitch bend, mod wheel and aftertouch on the FM-1, measured from its USB audio.

  range     a held sine, bend to both ends and back: semitones, and how long after the message the pitch moves
  steps     bend values in between: is the bend linear in semitones?
  fixed     a fixed-frequency carrier under bend, alone and next to a ratio carrier in the same voice
  formant   a fixed-frequency carrier with a ratio modulator (the speech voice's layout): bend moves the modulator's
            pitch, and so the sideband spacing, under a carrier that stays put
  ramp      a bend ramp of one message every millisecond: does the pitch glide without steps?
  newnote   a note started while the bend is held; a note after the bend is centred again
  wheels    vibrato from the mod wheel (CC 1), breath (CC 2), foot (CC 4) and channel aftertouch, LFO depth 0 in the voice
  wheel as pitch   with a square LFO at speed 0 the wheel's vibrato is a steady offset: its size, how fast it moves, what
            it does to the formant voice, how long it keeps its sign, and whether a new note starts the LFO again

Parameter changes, notes and controllers only. The bend and the controllers are centred again at the end and the
selected preset is selected again, which drops the test voice.

    python test_pitch_bend.py      -> dumps/pitch_bend.json
"""
import json, pathlib, sys, time
import numpy as np, mido
import dx7, fm1_readback as rb
from fm1 import in_port, out_port, recording, SR

OUT = pathlib.Path(__file__).resolve().parent / 'dumps'
FRAME = 0.002
HALF = 4096          # half the upward bend


def load(o, v):
    """Whole voice as parameter changes (never a dump)."""
    d = dx7.vced_list(v)[:155] + [63]
    for p in list(range(145)) + [155]:
        o.send(mido.Message('sysex', data=[0x43, 0x10, (p >> 7) & 3, p & 127, d[p]]))
    time.sleep(0.05)


def sine_voice(**g):
    """One sine carrier (operator 1), no LFO depth, no velocity sensitivity."""
    v = dx7.init_voice('BEND', **{'ALG': 31, 'FB': 0, 'LFD': 0, 'LPMD': 0, 'LAMD': 0, **g})
    for n in range(1, 7):
        v['ops'][n].update(OL=0, R1=99, R2=99, R3=99, R4=99, L1=99, L2=99, L3=99, L4=0, DT=7, FC=1, FF=0, KVS=0, AMS=0)
    v['ops'][1]['OL'] = 99
    return v


def hilbert(x):
    """Analytic signal (what scipy.signal.hilbert returns)."""
    n = len(x)
    h = np.zeros(n)
    h[0] = 1
    h[1:(n + 1) // 2] = 2
    if n % 2 == 0:
        h[n // 2] = 1
    return np.fft.ifft(np.fft.fft(x) * h)


def bend(o, v):
    o.send(mido.Message('pitchwheel', channel=0, pitch=v))


def take(fn, secs):
    with recording(seconds_max=secs + 1) as rec:
        time.sleep(0.25); fn(); time.sleep(0.15)
    return rec['audio']


def onset(x):
    """Seconds to the first sample above a tenth of the peak."""
    return int(np.argmax(np.abs(x) > 0.1 * np.abs(x).max())) / SR


def track(x):
    """Pitch of a single sine, one value (Hz) per FRAME."""
    inst = np.diff(np.unwrap(np.angle(hilbert(x)))) * SR / (2 * np.pi)
    k = int(FRAME * SR)
    return np.convolve(inst, np.ones(k) / k, 'valid')[::k]


def semis(f, ref):
    return 12 * np.log2(np.maximum(f, 1) / ref)


def peak(x, lo, hi):
    """Strongest partial between lo and hi Hz, interpolated."""
    w = x * np.hanning(len(x))
    m = np.abs(np.fft.rfft(w, 1 << 18))
    f = np.fft.rfftfreq(1 << 18, 1 / SR)
    band = np.flatnonzero((f >= lo) & (f <= hi))
    k = band[np.argmax(m[band])]
    a, b, c = np.log(m[k - 1:k + 2] + 1e-12)
    return float(f[k] + (a - c) / (2 * (a - 2 * b + c)) * (f[1] - f[0]))


def held(o, note, events, tail=0.3):
    """Note on, then (seconds after the note-on, function) events, then note off. Returns the audio from the onset."""
    def play():
        t0 = time.perf_counter()
        o.send(mido.Message('note_on', note=note, velocity=100))
        for t, fn in events:
            time.sleep(max(0, t0 + t - time.perf_counter())); fn()
        o.send(mido.Message('note_off', note=note)); time.sleep(tail)
    x = take(play, events[-1][0] + tail + 0.5)
    return x[int(onset(x) * SR):]


def at(x, t0, t1):
    return x[int(t0 * SR):int(t1 * SR)]


def main():
    res = {}
    with out_port() as o, in_port() as i:
        ident = rb.identify(o, i)
        slot0 = rb.current_preset(o, i, ident) if ident and ident['va'] else None
        res['firmware'] = ident and ident['name']
        print('firmware:', res['firmware'])
        try:
            for c in (0, 4, 8, 12, 16, 20):
                o.send(mido.Message('control_change', channel=1, control=c, value=0))
            bend(o, 0)

            # range and delay: +max at 1 s, -max at 2 s, centre at 3 s
            load(o, sine_voice())
            x = held(o, 69, [(1.0, lambda: bend(o, 8191)), (2.0, lambda: bend(o, -8192)), (3.0, lambda: bend(o, 0)), (3.6, lambda: None)])
            f = track(x)
            t = np.arange(len(f)) * FRAME
            ref = float(np.median(f[(t > 0.3) & (t < 0.9)]))
            up, down, back = (float(np.median(semis(f[(t > a) & (t < b)], ref))) for a, b in ((1.4, 1.9), (2.4, 2.9), (3.3, 3.55)))
            s = semis(f, ref)
            first = t[(t > 0.9) & (s > up * 0.1)][0] - 1.0
            done = t[(t > 0.9) & (s > up * 0.9)][0] - 1.0
            res['range'] = {'hz': ref, 'up_semitones': up, 'down_semitones': down, 'back_semitones': back,
                            'ms_to_10pct': round(first * 1000, 1), 'ms_to_90pct': round(done * 1000, 1)}
            print(f"range: A4 at {ref:.1f} Hz; bend +8191 -> {up:+.2f} st, -8192 -> {down:+.2f} st, centre -> {back:+.3f} st; "
                  f"the pitch starts moving {first * 1000:.0f} ms after the message and is there at {done * 1000:.0f} ms")

            # steps
            values = [1024, 2048, 4096, 6144, 8191, -2048, -4096, -8192]
            ev = [(0.5 + 0.4 * k, (lambda v=v: bend(o, v))) for k, v in enumerate(values)] + [(0.5 + 0.4 * len(values), lambda: bend(o, 0))]
            x = held(o, 69, ev)
            f = track(x); t = np.arange(len(f)) * FRAME
            ref = float(np.median(f[(t > 0.2) & (t < 0.45)]))
            steps = {v: float(np.median(semis(f[(t > 0.5 + 0.4 * k + 0.15) & (t < 0.5 + 0.4 * k + 0.38)], ref))) for k, v in enumerate(values)}
            res['steps'] = steps
            print('steps: ' + ', '.join(f'{v:+d} -> {s:+.2f} st' for v, s in steps.items()))

            # fixed-frequency carrier alone
            v = sine_voice(); v['ops'][1].update(MODE=1, FC=2, FF=64)          # 100 Hz x 10^0.64 = 436.5 Hz
            load(o, v)
            x = held(o, 69, [(0.8, lambda: bend(o, HALF)), (1.6, lambda: bend(o, 0)), (1.9, lambda: None)])
            f0, f1 = peak(at(x, 0.2, 0.75), 200, 2000), peak(at(x, 1.0, 1.55), 200, 2000)
            res['fixed_alone'] = {'hz': f0, 'bent_hz': f1, 'semitones': float(semis(f1, f0))}
            print(f"fixed carrier alone: {f0:.1f} Hz, with bend +{HALF} {f1:.1f} Hz ({semis(f1, f0):+.3f} st)")

            # ratio and fixed carriers side by side (algorithm 32): A2 = 110 Hz and a fixed 1000 Hz
            v = sine_voice(); v['ops'][2].update(OL=99, MODE=1, FC=3, FF=0)
            load(o, v)
            x = held(o, 45, [(0.8, lambda: bend(o, HALF)), (1.6, lambda: bend(o, 0)), (1.9, lambda: None)])
            r0, r1 = peak(at(x, 0.2, 0.75), 60, 400), peak(at(x, 1.0, 1.55), 60, 400)
            c0, c1 = peak(at(x, 0.2, 0.75), 600, 2500), peak(at(x, 1.0, 1.55), 600, 2500)
            res['side_by_side'] = {'ratio_semitones': float(semis(r1, r0)), 'fixed_semitones': float(semis(c1, c0)),
                                   'ratio_hz': [r0, r1], 'fixed_hz': [c0, c1]}
            print(f"side by side: ratio carrier {r0:.1f} -> {r1:.1f} Hz ({semis(r1, r0):+.2f} st), "
                  f"fixed carrier {c0:.1f} -> {c1:.1f} Hz ({semis(c1, c0):+.3f} st)")

            # the speech layout: fixed carrier (1514 Hz) modulated by a ratio operator at the note's pitch (algorithm 1, 2>1)
            v = sine_voice(ALG=0); v['ops'][1].update(MODE=1, FC=3, FF=18); v['ops'][2].update(OL=60)   # carrier strongest
            load(o, v)
            x = held(o, 45, [(0.8, lambda: bend(o, HALF)), (1.6, lambda: bend(o, 0)), (1.9, lambda: None)])
            car0, car1 = peak(at(x, 0.2, 0.75), 1000, 3500), peak(at(x, 1.0, 1.55), 1000, 3500)
            sb0, sb1 = peak(at(x, 0.2, 0.75), car0 + 40, car0 + 400), peak(at(x, 1.0, 1.55), car1 + 40, car1 + 400)
            res['formant'] = {'carrier_hz': [car0, car1], 'spacing_hz': [sb0 - car0, sb1 - car1],
                              'spacing_semitones': float(semis(sb1 - car1, sb0 - car0))}
            print(f"formant voice: carrier {car0:.1f} -> {car1:.1f} Hz; sideband spacing {sb0 - car0:.1f} -> {sb1 - car1:.1f} Hz "
                  f"({semis(sb1 - car1, sb0 - car0):+.2f} st)")

            # ramp: centre to +max over 400 ms, a message every millisecond
            load(o, sine_voice())
            ramp = [(0.5 + 0.001 * k, (lambda k=k: bend(o, min(8191, round(8191 * k / 400))))) for k in range(401)]
            x = held(o, 69, ramp + [(1.3, lambda: bend(o, 0)), (1.6, lambda: None)])
            f = track(x); t = np.arange(len(f)) * FRAME
            ref = float(np.median(f[(t > 0.2) & (t < 0.45)]))
            s = semis(f, ref)
            top = float(np.median(s[(t > 1.0) & (t < 1.25)]))
            glide = (t > 0.5) & (t < 0.95)
            d = np.diff(s[glide]) * 100
            res['ramp'] = {'top_semitones': top, 'largest_step_cents_per_2ms': float(np.abs(d).max()),
                           'ideal_step_cents_per_2ms': top * 100 * FRAME / 0.4, 'backward_frames': int((d < -10).sum())}
            print(f"ramp: 0 -> {top:+.2f} st in 400 ms; largest step between 2 ms frames {np.abs(d).max():.1f} cents "
                  f"(an ideal glide moves {top * 100 * FRAME / 0.4:.1f}); frames that moved backwards: {res['ramp']['backward_frames']}")

            # a note started under a held bend, and one after centring
            def under():
                bend(o, HALF); time.sleep(0.2)
                o.send(mido.Message('note_on', note=69, velocity=100)); time.sleep(0.5); o.send(mido.Message('note_off', note=69)); time.sleep(0.3)
                bend(o, 0); time.sleep(0.2)
                o.send(mido.Message('note_on', note=69, velocity=100)); time.sleep(0.5); o.send(mido.Message('note_off', note=69)); time.sleep(0.2)
            x = take(under, 2.2)
            x = x[int(onset(x) * SR):]
            a, b = peak(at(x, 0.15, 0.45), 200, 2000), peak(at(x, 1.15, 1.45), 200, 2000)
            res['newnote'] = {'under_bend_semitones': float(semis(a, b)), 'after_centre_hz': b}
            print(f"new note under a held bend: {semis(a, b):+.2f} st; after centring: {b:.1f} Hz")

            # wheels: vibrato with the voice's own LFO depth at 0
            load(o, sine_voice(LPMS=7, LFS=35))
            wheels = {}
            sends = {'nothing': None, 'mod wheel CC 1': mido.Message('control_change', channel=0, control=1, value=127),
                     'breath CC 2': mido.Message('control_change', channel=0, control=2, value=127),
                     'foot CC 4': mido.Message('control_change', channel=0, control=4, value=127),
                     'aftertouch': mido.Message('aftertouch', channel=0, value=127)}
            for name, msg in sends.items():
                x = held(o, 69, [(0.3, (lambda m=msg: m and o.send(m))), (2.3, lambda: None)])
                for m in (mido.Message('control_change', channel=0, control=1, value=0), mido.Message('control_change', channel=0, control=2, value=0),
                          mido.Message('control_change', channel=0, control=4, value=0), mido.Message('aftertouch', channel=0, value=0)):
                    o.send(m)
                f = track(x); t = np.arange(len(f)) * FRAME
                s = semis(f[(t > 0.6) & (t < 2.2)], float(np.median(f[(t > 0.1) & (t < 0.28)]))) * 100
                e = np.abs(hilbert(at(x, 0.6, 2.2)))
                wheels[name] = {'vibrato_cents_pp': float(np.percentile(s, 99) - np.percentile(s, 1)),
                                'level_db_pp': float(20 * np.log10(np.percentile(e, 99) / max(np.percentile(e, 1), 1e-9)))}
                time.sleep(0.3)
            res['wheels'] = wheels
            print('wheels (vibrato peak to peak, level swing): ' + '; '.join(f"{n} {w['vibrato_cents_pp']:.0f} cents, {w['level_db_pp']:.1f} dB" for n, w in wheels.items()))

            # the mod wheel as a pitch control: a square LFO at speed 0 keeps one sign for seconds, so the wheel's
            # vibrato depth is a steady offset
            def wheel(v):
                o.send(mido.Message('control_change', channel=0, control=1, value=v))

            def slow_square(v):
                load(o, v)
                for speed in (4, 0):        # only CC 76 reaches the running LFO, and not when it repeats the stored speed
                    o.send(mido.Message('control_change', channel=0, control=76, value=speed)); time.sleep(0.05)
            square = dict(LFW=3, LFS=0, LPMS=7, LFKS=1)
            slow_square(sine_voice(**square))
            values = [0, 32, 64, 96, 127, 0]
            x = held(o, 69, [(0.4 + 0.5 * k, (lambda v=v: wheel(v))) for k, v in enumerate(values)] + [(0.4 + 0.5 * len(values), lambda: None)])
            f = track(x); t = np.arange(len(f)) * FRAME
            s = semis(f, float(np.median(f[(t > 0.1) & (t < 0.35)]))) * 100
            cents = [float(np.median(s[(t > 0.5 + 0.5 * k) & (t < 0.85 + 0.5 * k)])) for k in range(len(values))]
            spread = max(float(np.percentile(w, 95) - np.percentile(w, 5)) for w in (s[(t > 0.5 + 0.5 * k) & (t < 0.85 + 0.5 * k)] for k in range(len(values))))
            reach = float(t[(t > 0.85) & (np.abs(s) > 0.9 * abs(cents[1]))][0] - 0.9) * 1000
            res['wheel_pitch'] = {'values': values, 'cents': cents, 'cents_per_step': cents[4] / 127, 'spread_cents': spread, 'ms_to_90pct': round(reach, 1)}
            print('wheel as pitch (square LFO, speed 0): ' + ', '.join(f'{v} -> {c:+.0f}' for v, c in zip(values, cents))
                  + f' cents; {cents[4] / 127:+.2f} cents a step, steady within {spread:.0f} cents, there {reach:.0f} ms after the message')

            v = sine_voice(ALG=0, **square); v['ops'][1].update(MODE=1, FC=3, FF=18); v['ops'][2].update(OL=60)
            slow_square(v)
            x = held(o, 45, [(0.8, lambda: wheel(127)), (1.6, lambda: wheel(0)), (1.9, lambda: None)])
            car0, car1 = peak(at(x, 0.2, 0.75), 1000, 3500), peak(at(x, 1.0, 1.55), 1000, 3500)
            sb0, sb1 = peak(at(x, 0.2, 0.75), car0 + 40, car0 + 400), peak(at(x, 1.0, 1.55), car1 + 40, car1 + 400)
            res['wheel_formant'] = {'carrier_hz': [car0, car1], 'spacing_hz': [sb0 - car0, sb1 - car1],
                                    'spacing_semitones': float(semis(sb1 - car1, sb0 - car0))}
            print(f"wheel on the formant voice: carrier {car0:.1f} -> {car1:.1f} Hz; sideband spacing {sb0 - car0:.1f} -> {sb1 - car1:.1f} Hz "
                  f"({semis(sb1 - car1, sb0 - car0):+.2f} st)")

            # how long the offset keeps its sign, and whether a note after silence starts the LFO again
            slow_square(sine_voice(**square))
            wheel(64); time.sleep(0.3)

            def long_note():
                o.send(mido.Message('note_on', note=69, velocity=100)); time.sleep(10.0); o.send(mido.Message('note_off', note=69)); time.sleep(0.5)
                o.send(mido.Message('note_on', note=69, velocity=100)); time.sleep(1.0); o.send(mido.Message('note_off', note=69)); time.sleep(0.2)
            x = take(long_note, 12.5)
            x = x[int(onset(x) * SR):]
            wheel(0)
            f = track(x); t = np.arange(len(f)) * FRAME
            s = semis(f, 440.0) * 100
            first = float(np.median(s[(t > 0.2) & (t < 0.6)]))
            hold = (t > 0.1) & (t < 9.7)
            flips = [float(a) for a in t[hold][:-1][np.diff(np.sign(s[hold])) != 0]]
            flips = [a for k, a in enumerate(flips) if k == 0 or a - flips[k - 1] > 0.5]
            before, after = float(np.median(s[(t > 9.2) & (t < 9.8)])), float(np.median(s[(t > 10.7) & (t < 11.3)]))
            res['wheel_hold'] = {'offset_cents': first, 'flips_s': flips, 'before_release_cents': before, 'new_note_cents': after}
            print(f"wheel held at 64: {first:+.0f} cents from the note-on (the wheel was set before it); the sign flips at "
                  + (', '.join(f'{a:.2f}' for a in flips) or 'no time') + f" s; {before:+.0f} cents before the release at 10 s, "
                  f"and a new note after silence starts at {after:+.0f} cents")
        finally:
            bend(o, 0)
            o.send(mido.Message('control_change', channel=0, control=1, value=0))
            for n in range(128):
                o.send(mido.Message('note_off', note=n))
            if slot0 is not None:                    # select another preset and come back: drops the test voice and effect edits
                o.send(mido.Message('program_change', channel=0, program=(slot0 + 1) % 128)); time.sleep(0.3)
                o.send(mido.Message('program_change', channel=0, program=slot0)); time.sleep(0.3)
    OUT.mkdir(exist_ok=True)
    (OUT / 'pitch_bend.json').write_text(json.dumps(res, indent=1))


if __name__ == '__main__':
    main()
