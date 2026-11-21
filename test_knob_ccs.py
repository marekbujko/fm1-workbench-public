"""FM-1+VA's knob controllers on the unit, against the web app's model of them (app/dx7.js, app/fm1-synth.js).

  feedback    CC 71, every value: the feedback the unit then holds (read back)
  algorithm   CC 58, every value: the algorithm it then holds; a note that is sounding keeps the one it has
  brightness  CC 74 on random voices: the six output levels read back, against DX7.brighten; heard on a sounding note
  envelope    CC 73 / 75 / 70 / 72, FM-1+VA's own envelope: what the unit keeps of them, and the loudness curve of a
              plain sine against the Software FM-1 playing the same messages: attack, decay, sustain, release, two
              notes at once, each knob moved under a note, the first of the four arriving under a held note and
              after one, and the preset selected again, which switches it off

Parameter changes, controllers, program changes and reads only, never a dump. At the end the selected preset is
selected again and the voice the unit held is put back.

    python test_knob_ccs.py      -> dumps/knob_ccs.json
"""
import json, pathlib, random, subprocess, sys, time, wave
import numpy as np, mido
import dx7, fm1_readback as rb
from fm1 import in_port, out_port, recording, SR

ROOT = pathlib.Path(__file__).resolve().parent
OUT = ROOT / 'dumps'; OUT.mkdir(exist_ok=True)
P = dx7.param_index
LEAD = 0.3                                   # the first note, seconds into a take
hz = lambda n: 440 * 2 ** ((n - 69) / 12)
half_up = lambda x: int(x + 0.5)


def sine(r4=99, alg=31, ops=None):
    """Voice as 156 values: operator 1 a plain sine (or `ops`: {operator: (level, coarse)}), envelopes instant."""
    v = [0] * 156
    for op in range(1, 7):
        lv, fc = (ops or {1: (99, 1)}).get(op, (0, 1))
        for f, x in (('R1', 99), ('R2', 99), ('R3', 99), ('R4', r4), ('L1', 99), ('L2', 99), ('L3', 99), ('OL', lv), ('FC', fc), ('DT', 7), ('BP', 39)):
            v[P(op, f)] = x
    for p, x in ((126, 99), (127, 99), (128, 99), (129, 99), (130, 50), (131, 50), (132, 50), (133, 50), (134, alg), (136, 1), (137, 35), (141, 1), (143, 3), (144, 24)):
        v[p] = x
    v[145:155] = list(b'KNOB TEST ')
    v[155] = 63
    return v


PARAMS = list(range(145)) + [155]
param_msg = lambda p, v: [0xF0, 0x43, 0x10, (p >> 7) & 3, p & 127, v, 0xF7]


def software(voice, events, seconds, tag):
    """The Software FM-1 as FM-1+VA playing `voice` and `events` [(seconds, bytes)]: its sound."""
    ev = [{'t': 0, 'b': param_msg(p, voice[p])} for p in PARAMS]
    ev += [{'t': round(t * 1000, 3), 'b': list(b)} for t, b in sorted(events, key=lambda e: e[0])]
    ev.append({'t': seconds * 1000 - 400, 'b': [0xB0, 123, 0]})                 # only sets the length of the render
    evp, wav = OUT / f'knob_ccs_{tag}.json', OUT / f'knob_ccs_{tag}.wav'
    evp.write_text(json.dumps(ev))
    subprocess.run(['node', str(ROOT / 'speech' / 'web_speak.cjs'), json.dumps({'eventsIn': str(evp), 'wav': str(wav), 'sr': SR, 'raw': True, 'profile': 'va'})],
                   check=True, capture_output=True)
    with wave.open(str(wav)) as w:
        x = np.frombuffer(w.readframes(w.getnframes()), '<i2').astype(float) / 32768
    evp.unlink(); wav.unlink()
    return x


def brighten_js(cases):
    """app/dx7.js's DX7.brighten for [(algorithm 0-31, six levels, [values])]: the six levels after the values."""
    js = ("const {DX7} = require(%s)(['dx7.js']); const out = JSON.parse(process.argv[1]).map(([a, l, vs]) => vs.reduce((x, v) => DX7.brighten(a, x, v), l));"
          "console.log(JSON.stringify(out));") % json.dumps(str(ROOT / 'speech' / 'webload.cjs'))
    return json.loads(subprocess.run(['node', '-e', js, json.dumps(cases)], check=True, capture_output=True, text=True).stdout)


def track(x, f, hop=0.005, win=0.02):
    """Amplitude of one frequency over time: (values, their times)."""
    n, h = int(win * SR), int(hop * SR)
    w = np.hanning(n); c = w * np.exp(-2j * np.pi * f * np.arange(n) / SR)
    e = np.array([np.abs(np.sum(x[s:s + n] * c)) / (w.sum() / 2) for s in range(0, len(x) - n, h)])
    return e, np.arange(len(e)) * hop + win / 2


def main():
    res, bad = {}, []

    def check(name, ok, text):
        print(('  ok  ' if ok else ' FAIL ') + f'{name}: {text}')
        res[name] = {'ok': bool(ok), 'result': text}
        if not ok: bad.append(name)

    with out_port() as o, in_port() as i:
        ident = rb.identify(o, i)
        print('firmware:', ident and ident['name'])
        if not ident or not ident['va']:
            sys.exit('This check needs FM-1+VA.')
        res['firmware'] = ident['name']
        slot0 = rb.current_preset(o, i, ident)
        held = rb.read_edit_buffer(o, i, ident)
        has_env = ident['version'] in rb.ENV_ADDRS

        param = lambda p, v: o.send(mido.Message('sysex', data=[0x43, 0x10, (p >> 7) & 3, p & 127, v]))
        cc = lambda c, v, ch=0: o.send(mido.Message('control_change', channel=ch, control=c, value=v))
        read = lambda: rb.read_edit_buffer(o, i, ident)
        levels = lambda: [read()[P(op, 'OL')] for op in range(1, 7)]

        def load(v):
            for p in PARAMS: param(p, v[p])
            time.sleep(0.15)

        def quiet():
            for n in range(128): o.send(mido.Message('note_off', note=n))
            time.sleep(0.3)

        def env_off():
            """The envelope off: the selected preset selected again (which also brings its voice and effects back)."""
            o.send(mido.Message('program_change', channel=0, program=slot0)); time.sleep(0.4)
            for c in (0, 4, 8, 12, 16, 20): cc(c, 0, ch=1)
            time.sleep(0.05)

        def take(voice, events, seconds, before=(), reselect=False):
            """Play `events` [(seconds, bytes)] on the unit, recording. `before`: controllers sent ahead of the take;
            `reselect`: the preset is then selected again, and the voice sent again."""
            load(voice); quiet()
            for c, v in before: cc(c, v)
            if before: time.sleep(0.2)
            if reselect: env_off(); load(voice)
            events = sorted(events, key=lambda e: e[0])
            with recording(seconds_max=seconds + 1) as rec:
                t0 = time.perf_counter()
                for t, b in events:
                    while time.perf_counter() - t0 < t: time.sleep(0.0005)
                    o.send(mido.Message.from_bytes(b))
                while time.perf_counter() - t0 < seconds: time.sleep(0.005)
            quiet()
            return rec['audio']

        N = lambda n, t: (LEAD + t, [0x90, n, 100])
        F = lambda n, t: (LEAD + t, [0x80, n, 0])
        C = lambda c, v, t: (LEAD + t, [0xB0, c, v])
        try:
            env_off()

            # ---- feedback and algorithm, every value
            load(sine())
            got = []
            for v in range(128): cc(71, v); time.sleep(0.05); got.append(read()[135])
            check('feedback', got == [half_up(v * 7 / 127) for v in range(128)], 'CC 71 gives round(value * 7 / 127) for every value' if got == [half_up(v * 7 / 127) for v in range(128)] else str(got))
            got = []
            for v in range(128): cc(58, v); time.sleep(0.05); got.append(read()[134])
            check('algorithm', got == [v >> 2 for v in range(128)], 'CC 58 gives value >> 2 for every value' if got == [v >> 2 for v in range(128)] else str(got))

            # ---- brightness: random algorithms, levels, operator switches and three values in a row
            rng = random.Random(74)
            cases = [(rng.randrange(32), [rng.choice([0, 99, rng.randrange(100), rng.randrange(100)]) for _ in range(6)], [rng.randrange(128) for _ in range(3)], rng.choice([63, 63, rng.randrange(64)]))
                     for _ in range(48)]
            want, got = brighten_js([c[:3] for c in cases]), []
            for alg, lv, values, mask in cases:
                param(134, alg); param(155, mask)
                for op, l in zip(range(1, 7), lv): param(P(op, 'OL'), l)
                time.sleep(0.06)
                for v in values: cc(74, v); time.sleep(0.07)
                got.append(levels())
            wrong = [(c, g, w) for c, g, w in zip(cases, got, want) if g != w]
            res['brightness cases'] = [{'algorithm': c[0] + 1, 'levels': c[1], 'values': c[2], 'switches': c[3], 'unit': g, 'app': w} for c, g, w in zip(cases, got, want)]
            check('brightness', not wrong, f'{len(cases)} voices: the unit holds what DX7.brighten gives' if not wrong else f'{len(wrong)} of {len(cases)} differ, first {wrong[0]}')

            # ---- what is heard: 2 > 1 (level 70), by the harmonics from the 4th up against the first three (dB)
            pair = sine(alg=0, ops={1: (99, 1), 2: (70, 2)})

            def upper(x, t):
                s = x[int(t * SR):int((t + 0.3) * SR)]; w = np.hanning(len(s)); k = np.arange(len(s))
                pw = lambda h: np.abs(np.sum(s * w * np.exp(-2j * np.pi * h * hz(60) * k / SR))) ** 2
                return 10 * np.log10((sum(pw(h) for h in range(4, 13)) + 1e-12) / (sum(pw(h) for h in range(1, 4)) + 1e-12))
            heard = {}
            for name, c, v in (('brightness 0', 74, 0), ('brightness 127', 74, 127), ('algorithm 32', 58, 124)):
                ev = [N(60, 0), C(c, v, 0.8), F(60, 1.6), N(60, 1.8), F(60, 2.6)]
                hw, sw = take(pair, ev, LEAD + 3.0), software(pair, ev, LEAD + 3.0, 'heard')
                heard[name] = {k: [round(float(upper(x, LEAD + lag + t)), 1) for t in (0.3, 1.1, 2.1)] for k, x, lag in (('unit', hw, 0.01), ('software', sw, 0))}
            res['heard'] = heard
            for name, h in heard.items():
                u, s = h['unit'], h['software']
                moved = abs(u[1] - u[0]) > 6
                agree = (abs(s[1] - s[0]) > 6) == moved and all(abs(a - b) < 6 or (a < -40 and b < -40) for a, b in zip(u, s))
                check('heard: ' + name, agree and moved == (name != 'algorithm 32'),
                      f"upper harmonics before, after on the same note, on the next note: unit {u}, software {s} dB; the sounding note {'moves' if moved else 'stays'}")

            # ---- the envelope: what the unit keeps
            if has_env:
                got = {}
                for c, k in ((73, 1), (75, 2), (70, 3), (72, 4)):
                    row = []
                    for v in range(0, 128): cc(c, v); time.sleep(0.06); row.append(rb.read_envelope(o, i, ident)[k])   # a controller is taken up to 45 ms late
                    got[c] = row
                ok = all(got[c] == [half_up(v * 100 / 127) for v in range(128)] for c in got)
                check('envelope values', ok and rb.read_envelope(o, i, ident)[0] == 1, 'CC 73, 75, 70, 72 give round(value * 100 / 127) for every value, and switch it on' if ok else str(got))
                env_off()
                check('envelope off', rb.read_envelope(o, i, ident) == [0, 0, 0, 100, 0], f'after the preset is selected again: {rb.read_envelope(o, i, ident)}')

            # ---- the envelope: loudness curves against the Software FM-1. Both as fractions of the same note with the
            # envelope off; the unit's audio is shifted by how late its plain note starts.
            ev = [N(60, 0), F(60, 1.0)]
            hw, sw = take(sine(), ev, LEAD + 1.5), software(sine(), ev, LEAD + 1.5, 'off')
            (eh, th), (es, ts) = track(hw, hz(60)), track(sw, hz(60))
            full_h, full_s = float(np.median(eh[(th > LEAD + 0.3) & (th < LEAD + 0.9)])), float(np.median(es[(ts > LEAD + 0.3) & (ts < LEAD + 0.9)]))
            lag = float(th[np.argmax(eh > full_h / 2)] - ts[np.argmax(es > full_s / 2)])
            res['lag_ms'] = round(lag * 1000, 1)
            print(f'the unit\'s audio is {lag * 1000:.0f} ms behind the message')

            def compare(name, before, events, seconds, voice=None, notes=(60,), tol=(0.1, 0.012), reselect=False, late=False, other=None):
                """`late`: the take has controllers under a note. The unit takes a controller up some time after its
                message (up to 45 ms), the software at once: the software plays them 0 to 50 ms late and the delay
                that fits best is the one compared. `other`: (what it is, events) the unit may also sound like.
                `tol`: the largest difference at any moment and the mean difference, as fractions of the full level."""
                voice = voice or sine()
                hw = take(voice, events, LEAD + seconds, before, reselect)
                grid = np.arange(LEAD - 0.05, LEAD + seconds - 0.1, 0.002)
                th_eh = [track(hw, hz(n), hop=0.002) for n in notes]
                best = None
                for which, delay in [(w, d / 1000) for w in ((events, other[1]) if other else (events,)) for d in (range(0, 51, 5) if late else (0,))]:
                    played = [(t + delay if b[0] == 0xB0 and t > LEAD else t, b) for t, b in which]
                    sw = software(voice, [(0.01 * k, [0xB0, c, v]) for k, (c, v) in enumerate(before)] + ([(0.1, [0xC0, slot0])] if reselect else []) + played,
                                  LEAD + seconds, 'env')
                    ts_es = [track(sw, hz(n), hop=0.002) for n in notes]
                    # where a take starts in its recording varies by a few milliseconds: the shift that fits this one best
                    fit = lambda d: sum(float(np.mean(np.abs(np.interp(grid + d, th, eh) / full_h - np.interp(grid, ts, es) / full_s))) for (eh, th), (es, ts) in zip(th_eh, ts_es))
                    shift = min(np.arange(lag - 0.02, lag + 0.02, 0.001), key=fit)
                    worst = mean = 0.0
                    curves = {}
                    for n, (eh, th), (es, ts) in zip(notes, th_eh, ts_es):
                        a, b = np.interp(grid + shift, th, eh) / full_h, np.interp(grid, ts, es) / full_s
                        # an edge the two reach a few milliseconds apart is not a difference in level
                        edge = np.min([np.abs(a - np.interp(grid + d, ts, es) / full_s) for d in np.arange(-0.008, 0.0081, 0.002)], axis=0)
                        worst, mean = max(worst, float(edge.max())), max(mean, float(np.mean(np.abs(a - b))))
                        curves[str(n)] = {'unit': [round(float(v), 3) for v in a[::25]], 'software': [round(float(v), 3) for v in b[::25]]}
                    if best is None or mean < best[1]: best = (worst, mean, delay, shift, curves, which is not events)
                worst, mean, delay, shift, curves, second = best
                res.setdefault('curves', {})[name] = {'step_s': 0.05, 'from_s': -0.05, 'shift_ms': round(float(shift) * 1000), 'controller_ms': round(delay * 1000), **curves}
                check('envelope: ' + name, worst <= tol[0] and mean <= tol[1],
                      f'largest difference {worst:.3f} of full, mean {mean:.3f}' + (f' (controller taken up after about {delay * 1000:.0f} ms)' if late else '')
                      + (f'; this time {other[0]}' if second else ''))
                env_off()

            E = lambda a, d, s, r: ((73, a), (75, d), (70, s), (72, r))
            note = lambda secs: [N(60, 0), F(60, secs)]
            compare('attack 10', E(13, 0, 127, 0), note(0.6), 1.0)
            compare('attack 50', E(64, 0, 127, 0), note(1.0), 1.4)
            compare('attack 100', E(127, 0, 127, 0), note(1.4), 1.8)
            compare('decay 0 to sustain 0', E(0, 0, 0, 0), note(0.6), 1.0)
            compare('decay 25 to sustain 0', E(0, 32, 0, 0), note(0.8), 1.2)
            compare('decay 100 to sustain 0', E(0, 127, 0, 0), note(1.4), 1.8)
            compare('decay 100 to sustain 50', E(0, 127, 64, 0), note(1.4), 1.8)
            compare('sustain 10', E(0, 20, 13, 0), note(0.8), 1.2)
            compare('sustain 75', E(0, 20, 95, 0), note(0.8), 1.2)
            compare('attack 50, decay 50, sustain 50, release 50', E(64, 64, 64, 64), note(1.4), 3.0, voice=sine(r4=15))
            compare('release 0', E(0, 0, 127, 0), note(0.5), 1.0, voice=sine(r4=15))
            compare('release 50', E(0, 0, 127, 64), note(0.5), 2.0, voice=sine(r4=15))
            compare('release 100', E(0, 0, 127, 127), note(0.5), 3.0, voice=sine(r4=15))
            compare('release 50 from sustain 10', E(0, 0, 13, 64), note(0.5), 2.0, voice=sine(r4=15))
            compare('release 50 from the middle of attack 100', E(127, 0, 127, 64), note(0.4), 2.0, voice=sine(r4=15))
            compare('release 100 on a voice that ends at once', E(0, 0, 127, 127), note(0.5), 1.0)
            compare('one for each note: E5 1 s after C4, attack 100', E(127, 0, 127, 0), [N(60, 0), N(76, 1.0), F(60, 2.2), F(76, 2.2)], 2.6, notes=(60, 76))
            # a knob moved under a note
            mid = dict(late=True)
            slow = sine(r4=15)
            compare('sustain 100, 0 from 0.6 s, 100 from 1.1 s', E(0, 32, 127, 0), [N(60, 0), C(70, 0, 0.6), C(70, 127, 1.1), F(60, 1.6)], 2.0, **mid)
            compare('attack 0, 100 from 0.6 s (the note is past its attack)', E(0, 0, 127, 0), [N(60, 0), C(73, 127, 0.6), F(60, 1.4)], 1.8, **mid)
            compare('attack 25, 100 from 0.1 s', E(32, 0, 127, 0), [N(60, 0), C(73, 127, 0.1), F(60, 1.4)], 1.8, **mid)
            compare('attack 100, 25 from 0.3 s', E(127, 0, 127, 0), [N(60, 0), C(73, 32, 0.3), F(60, 1.2)], 1.6, **mid)
            compare('decay 25, 100 from 0.15 s', E(0, 32, 0, 0), [N(60, 0), C(75, 127, 0.15), F(60, 1.4)], 1.8, **mid)
            compare('decay 100 to sustain 0, sustain 50 from 0.3 s', E(0, 127, 0, 0), [N(60, 0), C(70, 64, 0.3), F(60, 1.4)], 1.8, **mid)
            compare('decay 100, 0 from 0.3 s, then the release (50)', E(0, 127, 0, 64), [N(60, 0), C(75, 0, 0.3), F(60, 1.5)], 2.9, voice=slow, **mid)
            compare('sustain 100, 0 from 0.6 s, then the release (50)', E(0, 0, 127, 64), [N(60, 0), C(70, 0, 0.6), F(60, 1.2)], 2.6, voice=slow, **mid)
            compare('release 50, 100 from 0.3 s into it', E(0, 0, 127, 64), [N(60, 0), F(60, 0.5), C(72, 127, 0.8)], 3.0, voice=slow, **mid)
            compare('the first of the four under a held note (sustain 127 at 0.6 s)', (), [N(60, 0), C(70, 127, 0.6), F(60, 1.4)], 1.8, **mid)
            # The unit switches the envelope on and takes the knob's value in two steps, and a held note can fall
            # between them: most times it starts the new attack from nothing, sometimes it is past an attack of 0.
            compare('the first of the four under a held note (attack 100 at 0.6 s), then a second note', (), [N(60, 0), C(73, 127, 0.6), F(60, 1.2), N(60, 1.4), F(60, 2.6)], 3.0,
                    other=('the note was taken as past its attack', [N(60, 0), C(70, 127, 0.6), C(73, 127, 0.6), F(60, 1.2), N(60, 1.4), F(60, 2.6)]), **mid)
            compare('the first of the four after the key went up (release 100, 0.2 s after)', (), [N(60, 0), F(60, 0.5), C(72, 127, 0.7)], 3.2, voice=slow, **mid)
            compare('the first of the four after the key went up (release 50, 0.2 s after)', (), [N(60, 0), F(60, 0.5), C(72, 64, 0.7)], 2.2, voice=slow, **mid)
            compare('the preset selected again in between: off', E(64, 64, 0, 64), note(0.7), 1.2, reselect=True)
        finally:
            for n in range(128): o.send(mido.Message('note_off', note=n))
            o.send(mido.Message('program_change', channel=0, program=slot0)); time.sleep(0.4)
            for p in PARAMS + list(range(145, 155)): param(p, held[p])
            time.sleep(0.3)
            back = rb.read_edit_buffer(o, i, ident) == held and rb.current_preset(o, i, ident) == slot0
            print(f"the unit is {'as it was' if back else 'NOT as it was'}: preset {rb.current_preset(o, i, ident) + 1}" + (f', envelope {rb.read_envelope(o, i, ident)}' if has_env else ''))
    (OUT / 'knob_ccs.json').write_text(json.dumps(res, indent=1))
    checks = [k for k, v in res.items() if isinstance(v, dict) and 'ok' in v]
    print(f'all {len(checks)} checks pass' if not bad else f'FAILED: {bad}')
    sys.exit(1 if bad else 0)


if __name__ == '__main__':
    main()
