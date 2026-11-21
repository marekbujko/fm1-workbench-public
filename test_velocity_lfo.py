"""Velocity and LFO speed on the FM-1 against the Software FM-1 and against Dexed (msfa), from the unit's USB audio.

Virtual FM-1 (https://github.com/jbschooley/Virtual-FM-1, docs/HARDWARE-NOTES.md) reports that the FM-1 scales MIDI
velocity by 100/127 before a Dexed engine, and that FM-1+VA's LFO speed table is Dexed's. Until this check
app/fm1-synth.js had Dexed's velocity table with 257 for 239 (fitted in test_soft_probe.py) and four measured LFO
speeds joined by curves ("Software FM-1 before" below); it now has what the check found.

  velocity   one sine carrier, velocity sensitivity 7 and 3: level at many velocities relative to sensitivity 0,
             against each candidate formula
  lfo        FM-1+VA: vibrato rate at 17 LFO speeds set with CC 76 (the speed the unit stored is read back), against
             Dexed's table and the Software FM-1's earlier lfoHz()

    python test_velocity_lfo.py [velocity] [lfo]      -> dumps/velocity_lfo.json
"""
import json, pathlib, sys, time
import numpy as np, mido
import fm1_readback as rb
from fm1 import in_port, out_port, recording, SR
from test_pitch_bend import FRAME, hilbert, load, sine_voice, track

OUT = pathlib.Path(__file__).resolve().parent / 'dumps'
# Dexed's velocity_data and lfoSource (msfa dx7note.cc, lfo.cc)
VEL = [0, 70, 86, 97, 106, 114, 121, 126, 132, 138, 142, 148, 152, 156, 160, 163, 166, 170, 173, 174, 178, 181, 184, 186,
       189, 190, 194, 196, 198, 200, 202, 205, 206, 209, 211, 214, 216, 218, 220, 222, 224, 225, 227, 229, 230, 232, 233,
       235, 237, 238, 240, 241, 242, 243, 244, 246, 246, 248, 249, 250, 251, 252, 253, 254]
DEXED_LFO_HZ = [0.062541, 0.125031, 0.312393, 0.437120, 0.624610, 0.750694, 0.936330, 1.125302, 1.249609, 1.436782,
                1.560915, 1.752081, 1.875117, 2.062494, 2.247191, 2.374451, 2.560492, 2.686728, 2.873976, 2.998950,
                3.188013, 3.369840, 3.500175, 3.682224, 3.812065, 4.000800, 4.186202, 4.310716, 4.501260, 4.623209,
                4.814636, 4.930480, 5.121901, 5.315191, 5.434783, 5.617346, 5.750431, 5.946717, 6.062811, 6.248438,
                6.431695, 6.564264, 6.749460, 6.868132, 7.052186, 7.250580, 7.375719, 7.556294, 7.687577, 7.877738,
                7.993605, 8.181967, 8.372405, 8.504848, 8.685079, 8.810573, 8.986341, 9.122423, 9.300595, 9.500285,
                9.607994, 9.798158, 9.950249, 10.117361, 11.251125, 11.384335, 12.562814, 13.676149, 13.904338, 15.092062,
                16.366612, 16.638935, 17.869907, 19.193858, 19.425019, 20.833333, 21.034918, 22.502250, 24.003841,
                24.260068, 25.746653, 27.173913, 27.578599, 29.052876, 30.693677, 31.191516, 32.658393, 34.317090,
                34.674064, 36.416606, 38.197097, 38.550501, 40.387722, 40.749796, 42.625746, 44.326241, 44.883303,
                46.772685, 48.590865, 49.261084]


def vel_db(kvs, index, offset):
    """Level change from velocity, as msfa computes it: 32 units are one output-level step, 0.75 dB."""
    return (((kvs * (VEL[index] - offset) + 7) >> 3) << 4) / 32 * 0.75


MODELS = {
    'Software FM-1 before (table, 257)': lambda k, v: vel_db(k, v >> 1, 257),
    'Dexed (table, 239)': lambda k, v: vel_db(k, v >> 1, 239),
    'Dexed after velocity x 100/127, rounded': lambda k, v: vel_db(k, max(1, (v * 100 + 63) // 127) >> 1, 239),
    'Dexed after velocity x 100/127, cut': lambda k, v: vel_db(k, (v * 100 // 127) >> 1, 239),
    'Dexed after velocity x 100/128': lambda k, v: vel_db(k, (v * 100 >> 7) >> 1, 239),
    'Dexed after velocity x 100/127, no boost': lambda k, v: min(0.0, vel_db(k, max(1, (v * 100 + 63) // 127) >> 1, 239)),
}


def soft_lfo_hz(lfs):
    """lfoHz() of app/fm1-synth.js before this check."""
    pts = [(0, 0.06), (31, 5.0), (62, 10.4), (86, 33.7), (99, 50.7)]
    for (a, fa), (b, fb) in zip(pts, pts[1:]):
        if lfs <= b:
            return fa * (fb / fa) ** ((lfs - a) / (b - a))
    return 50.7


def levels(o, velocities):
    """dB of a 0.3 s note at each velocity (the steady part)."""
    def until(t):
        time.sleep(max(0, t - time.perf_counter()))

    def play():
        t0 = time.perf_counter()                 # against the clock: sleeps that overrun must not add up over 40 notes
        for k, v in enumerate(velocities):
            until(t0 + k * 0.5); o.send(mido.Message('note_on', note=69, velocity=v))
            until(t0 + k * 0.5 + 0.3); o.send(mido.Message('note_off', note=69))
        until(t0 + len(velocities) * 0.5)
    with recording(seconds_max=len(velocities) * 0.5 + 2) as rec:
        time.sleep(0.3); play(); time.sleep(0.2)
    x = rec['audio']
    first = int(np.argmax(np.abs(x) > 0.02 * np.abs(x).max()))       # the first note is the loudest in every list here
    out = []
    for k in range(len(velocities)):
        a = first + int((k * 0.5 + 0.1) * SR)
        out.append(10 * np.log10(np.mean(x[a:a + int(0.15 * SR)] ** 2) + 1e-20))
    return np.array(out)


def velocity(o):
    vs = [127] + list(range(8, 96, 8)) + list(range(96, 128))
    res = {'velocities': vs}
    v = sine_voice(); v['ops'][1].update(OL=90)                      # below 99, so nothing can clip a boost
    load(o, v)
    flat = levels(o, [127, 127, 64, 20])
    ref = float(flat[1])
    res['sensitivity_0_db'] = {'127': 0.0, '64': float(flat[2] - ref), '20': float(flat[3] - ref)}
    print(f"sensitivity 0: velocity 64 {flat[2] - ref:+.2f} dB, velocity 20 {flat[3] - ref:+.2f} dB relative to 127")
    for kvs in (7, 3):
        v['ops'][1]['KVS'] = kvs; load(o, v)
        got = levels(o, vs) - ref
        res[f'kvs{kvs}_db'] = [float(g) for g in got]
        fits = {}
        for name, model in MODELS.items():
            want = np.array([model(kvs, x) for x in vs])
            err = got - want
            fits[name] = {'rms_db': float(np.sqrt(np.mean(err ** 2))), 'worst_db': float(np.abs(err).max()), 'mean_db': float(err.mean())}
        res[f'kvs{kvs}_fit'] = fits
        print(f'sensitivity {kvs}: at velocity 127 {got[0]:+.2f} dB, 100 {got[vs.index(100)]:+.2f}, 64 {got[vs.index(64)]:+.2f}, '
              f'16 {got[vs.index(16)]:+.2f} dB relative to sensitivity 0')
        for name, f in sorted(fits.items(), key=lambda kv: kv[1]['rms_db']):
            print(f"    {name:42s} rms {f['rms_db']:.2f} dB, worst {f['worst_db']:.2f}, mean {f['mean_db']:+.2f}")
        top = '  '.join(f'{x}:{g:+.2f}' for x, g in zip(vs, got) if x >= 112)
        print(f'    velocities 112-127: {top}')
    return res


def lfo(o, i, ident):
    res = {}
    load(o, sine_voice(LPMD=99, LPMS=4, LFW=4, LFKS=0))
    for speed in (5, 10, 20, 25, 31, 40, 50, 62, 64, 66, 70, 75, 80, 86, 90, 95, 99):
        value = round(speed * 127 / 99)
        for v in ((value + 2) % 128, value):         # a neighbour first: a repeat of the stored speed is ignored
            o.send(mido.Message('control_change', channel=0, control=76, value=v)); time.sleep(0.06)
        stored = rb.read_edit_buffer(o, i, ident)[137]
        secs = min(12.0, max(3.0, 8 / DEXED_LFO_HZ[speed]))
        with recording(seconds_max=secs + 2) as rec:
            time.sleep(0.2); o.send(mido.Message('note_on', note=69, velocity=100)); time.sleep(secs)
            o.send(mido.Message('note_off', note=69)); time.sleep(0.2)
        x = rec['audio']
        x = x[int(np.argmax(np.abs(x) > 0.1 * np.abs(x).max())) + int(0.2 * SR):][:int((secs - 0.4) * SR)]
        f = track(x)
        f = f - f.mean()
        m = np.abs(np.fft.rfft(f * np.hanning(len(f)), 1 << 20))
        fr = np.fft.rfftfreq(1 << 20, FRAME)
        k = 8 + int(np.argmax(m[8:len(m) // 2]))
        a, b, c = np.log(m[k - 1:k + 2])
        hz = float(fr[k] + (a - c) / (2 * (a - 2 * b + c)) * (fr[1] - fr[0]))
        res[speed] = {'cc': value, 'stored': stored, 'hz': hz, 'dexed_hz': DEXED_LFO_HZ[stored], 'software_hz': soft_lfo_hz(stored)}
        print(f'CC 76 = {value:3d} -> speed {stored:2d}: {hz:7.3f} Hz   Dexed {DEXED_LFO_HZ[stored]:7.3f} ({(hz / DEXED_LFO_HZ[stored] - 1) * 100:+5.1f} %)'
              f'   Software FM-1 before {soft_lfo_hz(stored):7.3f} ({(hz / soft_lfo_hz(stored) - 1) * 100:+6.1f} %)', flush=True)
    ratio = np.array([r['hz'] / r['dexed_hz'] for r in res.values()])
    soft = np.array([r['hz'] / r['software_hz'] for r in res.values()])
    summary = {'unit_over_dexed_median': float(np.median(ratio)), 'unit_over_dexed_range': [float(ratio.min()), float(ratio.max())],
               'unit_over_software_range': [float(soft.min()), float(soft.max())]}
    print(f"unit / Dexed: median {np.median(ratio):.3f}, {ratio.min():.3f} to {ratio.max():.3f};  "
          f"unit / Software FM-1 before: {soft.min():.3f} to {soft.max():.3f}")
    return {'speeds': res, **summary}


def main(parts):
    res = {}
    with out_port() as o, in_port() as i:
        ident = rb.identify(o, i)
        slot0 = rb.current_preset(o, i, ident) if ident and ident['va'] else None
        res['firmware'] = ident and ident['name']
        print('firmware:', res['firmware'])
        try:
            for c in (0, 4, 8, 12, 16, 20):
                o.send(mido.Message('control_change', channel=1, control=c, value=0))
            if 'velocity' in parts:
                res['velocity'] = velocity(o)
            if 'lfo' in parts:
                if slot0 is None:
                    print('lfo: skipped, CC 76 needs FM-1+VA')
                else:
                    res['lfo'] = lfo(o, i, ident)
        finally:
            for n in range(128):
                o.send(mido.Message('note_off', note=n))
            if slot0 is not None:                    # select another preset and come back: drops the test voice and effect edits
                o.send(mido.Message('program_change', channel=0, program=(slot0 + 1) % 128)); time.sleep(0.3)
                o.send(mido.Message('program_change', channel=0, program=slot0)); time.sleep(0.3)
    OUT.mkdir(exist_ok=True)
    (OUT / 'velocity_lfo.json').write_text(json.dumps(res, indent=1))


if __name__ == '__main__':
    main(sys.argv[1:] or ['velocity', 'lfo'])
