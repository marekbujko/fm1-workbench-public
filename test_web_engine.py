"""The web app's Engine on the unit: the MIDI the page sends (tools/web_engine.cjs runs app/engine.js, play.js,
clock.js, kalimba.js and organ.js in Node and writes it out, message by message) played to an FM-1 on FM-1+VA and
listened to.

  lfo      the LFO's speed after a voice switch and after an edit: the rate of a note's vibrato against the speed the
           voice has. And the same switch sent the way it went out before (the parameter, then the controller of
           exactly that value), which the unit takes no notice of
  arp      the arpeggiator at 1/16 and 1/32, the whole chord on every step, strummed seventh chords: does every note
           sound, when, and is the unit silent at the end
  clock    sixteen notes with a MIDI clock under them (Start, 24 pulses a beat, Stop) and the same notes without:
           do the notes move, and does the unit play anything of its own
  additive a wave's recipe as sine partials, six to a voice, a note struck once for each voice (Engine.layers): the
           harmonics' levels against the recipe, how long after the first voice the last one starts, a chord of
           four such notes, and whether every voice ends with its key
  grains   a cloud of short notes with its own voice changes (Grains.player): heard, grain for grain as the
           Software FM-1 plays the same messages, and silent when the keys are up
  voices   what the kalimba and organ makers make: C4 for a second on the unit and on the Software FM-1 (as FM-1+VA),
           by loudness contour, spectrum, level and release, as test_soft_parity.py compares the library's voices

Parameter changes, notes, controllers and clock messages only, never a dump. At the end the selected preset is
selected again and the voice the unit held is put back.

    python test_web_engine.py      -> dumps/web_engine.json
"""
import json, pathlib, subprocess, sys, time, wave
import numpy as np, mido
import fm1_readback as rb
from fm1 import in_port, out_port, recording, SR

ROOT = pathlib.Path(__file__).resolve().parent
OUT = ROOT / 'dumps'; OUT.mkdir(exist_ok=True)
LEAD = 0.3                                   # the stream's time 0, seconds into a take
hz = lambda n: 440 * 2 ** ((n - 69) / 12)
param_msg = lambda p, v: [0xF0, 0x43, 0x10, (p >> 7) & 3, p & 127, v, 0xF7]
cc76 = lambda x: round(x * 127 / 99)


def software(events, seconds, tag):
    """The Software FM-1 as FM-1+VA playing [[ms, bytes]]: its sound."""
    ev = [{'t': t, 'b': b} for t, b in events if b[0] < 0xF8] + [{'t': seconds * 1000 - 400, 'b': [0xB0, 123, 0]}]   # the last only sets the length
    evp, wav = OUT / f'web_engine_{tag}.json', OUT / f'web_engine_{tag}.wav'
    evp.write_text(json.dumps(ev))
    subprocess.run(['node', str(ROOT / 'speech' / 'web_speak.cjs'), json.dumps({'eventsIn': str(evp), 'wav': str(wav), 'sr': SR, 'raw': True, 'profile': 'va'})],
                   check=True, capture_output=True)
    with wave.open(str(wav)) as w:
        x = np.frombuffer(w.readframes(w.getnframes()), '<i2').astype(float) / 32768
    evp.unlink(); wav.unlink()
    return x


def tone(x, f, t0, dur):
    """Amplitude of one frequency over a window."""
    s = x[max(0, int(t0 * SR)):int((t0 + dur) * SR)]
    if len(s) < 32: return 0.0
    w = np.hanning(len(s))
    return float(np.abs(np.sum(s * w * np.exp(-2j * np.pi * f * np.arange(len(s)) / SR))) / (w.sum() / 2))


def track(x, f, hop=0.002, win=0.012):
    n, h = int(win * SR), int(hop * SR)
    w = np.hanning(n); c = w * np.exp(-2j * np.pi * f * np.arange(n) / SR)
    e = np.array([np.abs(np.sum(x[s:s + n] * c)) / (w.sum() / 2) for s in range(0, len(x) - n, h)])
    return e, np.arange(len(e)) * hop + win / 2


def vibrato_hz(x, t0, t1, f0, band=0.25):
    """The rate at which a partial near f0 goes up and down in pitch between t0 and t1."""
    s = x[int(t0 * SR):int(t1 * SR)]
    spec = np.fft.fft(s); f = np.fft.fftfreq(len(s), 1 / SR)
    spec[(f < f0 * (1 - band)) | (f > f0 * (1 + band))] = 0                    # the analytic signal of that partial
    ph = np.unwrap(np.angle(np.fft.ifft(spec * 2)))
    inst = np.diff(ph) * SR / (2 * np.pi)
    inst = inst[int(0.05 * SR):-int(0.05 * SR)]
    inst = inst - inst.mean()
    n = 1 << 20
    mag = np.abs(np.fft.rfft(inst * np.hanning(len(inst)), n))
    lo = int(1.0 * n / SR)
    return (lo + int(np.argmax(mag[lo:int(60 * n / SR)]))) * SR / n, float(inst.max() - inst.min())


def frames_db(x, hop=441):
    n = len(x) // hop
    return 10 * np.log10(np.array([np.mean(x[i * hop:(i + 1) * hop] ** 2) for i in range(n)]) + 1e-20)


def bands(x):
    seg = x[int(0.02 * SR):int(0.32 * SR)]         # third-octave bands of the note's first 0.3 s (a short tine is gone after that)
    spec = np.abs(np.fft.rfft(seg * np.hanning(len(seg)))) ** 2
    f = np.fft.rfftfreq(len(seg), 1 / SR)
    cs = 50 * 2 ** (np.arange(0, 28) / 3)
    return 10 * np.log10(np.array([spec[(f >= c / 2 ** (1 / 6)) & (f < c * 2 ** (1 / 6))].sum() for c in cs]) + 1e-20)


def main():
    res, bad = {}, []
    made = json.loads(subprocess.run(['node', str(ROOT / 'tools' / 'web_engine.cjs')], check=True, capture_output=True, text=True).stdout)

    def check(name, ok, text):
        print(('  ok  ' if ok else ' FAIL ') + f'{name}: {text}')
        res[name] = {'ok': bool(ok), 'result': text}
        if not ok: bad.append(name)

    def note(name, text):
        print(f'      {name}: {text}'); res[name] = {'result': text}

    with out_port() as o, in_port() as i:
        ident = rb.identify(o, i)
        print('firmware:', ident and ident['name'])
        if not ident or not ident['va']:
            sys.exit('This check needs FM-1+VA.')
        res['firmware'] = ident['name']
        slot0 = rb.current_preset(o, i, ident)
        held = rb.read_edit_buffer(o, i, ident)

        def quiet():
            for n in range(128): o.send(mido.Message('note_off', note=n))
            time.sleep(0.3)

        def play(events, seconds):
            """Play [[ms, bytes]] on the unit, recording from LEAD before its time 0."""
            quiet()
            msgs = [(t / 1000 + LEAD, mido.Message.from_bytes(b)) for t, b in sorted(events, key=lambda e: e[0])]
            with recording(seconds_max=LEAD + seconds + 1) as rec:
                t0 = time.perf_counter()
                for t, m in msgs:
                    while time.perf_counter() - t0 < t: time.sleep(0.0003)
                    o.send(m)
                while time.perf_counter() - t0 < LEAD + seconds: time.sleep(0.005)
            return rec['audio']
        try:
            for c in (0, 4, 8, 12, 16, 20): o.send(mido.Message('control_change', channel=1, control=c, value=0))
            time.sleep(0.1)

            # ---- the LFO's speed
            for name in ('lfo', 'lfo_before'):
                sc = made[name]
                x = play(sc['events'], sc['seconds'])
                got = [vibrato_hz(x, LEAD + n['t'] / 1000 + 0.25, LEAD + n['t'] / 1000 + 1.55, hz(69)) for n in sc['notes']]
                rows = [f"speed {n['lfs']}: {g[0]:.2f} Hz ({n['hz']:.2f})" for n, g in zip(sc['notes'], got)]
                res[name + ' rates'] = [{'speed': n['lfs'], 'voice_hz': n['hz'], 'unit_hz': g[0], 'swing_hz': g[1]} for n, g in zip(sc['notes'], got)]
                if name == 'lfo':
                    ok = all(abs(g[0] / n['hz'] - 1) < 0.06 for n, g in zip(sc['notes'], got))
                    check('LFO speed', ok, "the vibrato's rate after a voice, after another, after an edit, against the voice's: " + ', '.join(rows))
                else:
                    taken = [abs(g[0] / n['hz'] - 1) < 0.06 for n, g in zip(sc['notes'], got)]
                    note('LFO speed, as it was sent before', ', '.join(rows) + ('; the unit followed' if all(taken) else '; the unit kept the rate it had'))

            # ---- the arpeggiator and the chord keys
            lag = 0.010
            for name in ('arp_16_at_120', 'arp_32_at_180', 'arp_repeat_16_at_150', 'strummed_chords'):
                sc = made[name]
                x = play(sc['events'], sc['seconds'])
                ons, win = sc['ons'], min(0.03, sc['gateMs'] / 1000)
                lv = np.array([tone(x, hz(k), LEAD + t / 1000 + lag + 0.003, win) for t, k in ons])
                ref = float(np.median(lv))
                missing = [(t, k) for (t, k), v in zip(ons, lv) if v < 0.3 * ref]
                # when each note starts: the first moment its pitch is at half the level it reaches (not for a key
                # that is still sounding from its last note)
                late = []
                for n, (t, k) in enumerate(ons):
                    if any(k2 == k and 0 < t - t2 < 160 for t2, k2 in ons[:n]): continue
                    a = int((LEAD + t / 1000 - 0.03) * SR)
                    e, te = track(x[a:a + int(0.1 * SR)], hz(k))
                    if e.max() < 0.3 * ref: continue
                    late.append((te[np.argmax(e > e.max() / 2)] - 0.03) * 1000)
                end = 20 * np.log10(np.sqrt(np.mean(x[-int(0.3 * SR):] ** 2)) / (ref / np.sqrt(2)) + 1e-9)
                late = np.array(late)
                spread = f'starting {late.mean():.1f} ms after the message, {late.min():.1f} to {late.max():.1f}' if len(late) else 'none timed'
                res[name + ' data'] = {'notes': len(ons), 'missing': missing, 'start_ms': [round(float(v), 1) for v in late], 'end_db': round(float(end), 1)}
                check(name.replace('_', ' '), not missing and end < -40 and (not len(late) or late.max() - late.min() < 12),
                      f"{len(ons)} notes, a step every {sc['stepMs']:.1f} ms: {len(ons) - len(missing)} sound, {spread}; {end:.0f} dB at the end")

            # ---- a MIDI clock under the notes
            takes = {name: play(made[name]['events'], made[name]['seconds']) for name in ('clock_none', 'clock')}
            ons = made['clock']['ons']
            starts, levels = {}, {}
            for name, x in takes.items():
                st, lv = [], []
                for t, k in ons:
                    a = int((LEAD + t / 1000 - 0.03) * SR)
                    e, te = track(x[a:a + int(0.1 * SR)], hz(k))
                    st.append((te[np.argmax(e > e.max() / 2)] - 0.03) * 1000); lv.append(20 * np.log10(e.max() + 1e-9))
                starts[name], levels[name] = np.array(st), np.array(lv)
            moved = starts['clock'] - starts['clock_none']
            moved = moved - np.median(moved)                         # the two takes do not start at the same sample
            louder = levels['clock'] - levels['clock_none']
            # Anything the unit played of its own (its sequencer, set going by Start) would add to the take as a whole
            # and would sound in the pause after the last note, while the clock still runs.
            db = lambda x, t0, t1: 10 * np.log10(np.mean(x[int((LEAD + t0) * SR):int((LEAD + t1) * SR)] ** 2) + 1e-20)
            last = ons[-1][0] / 1000
            whole = float(db(takes['clock'], 0.2, last + 0.2) - db(takes['clock_none'], 0.2, last + 0.2))
            pause = float(db(takes['clock'], last + 0.35, last + 0.5) - db(takes['clock'], 0.3, last + 0.1))
            res['clock data'] = {'moved_ms': [round(float(v), 2) for v in moved], 'level_db': [round(float(v), 2) for v in louder], 'whole_db': round(whole, 2), 'pause_db': round(pause, 1)}
            check('clock under the notes', np.abs(moved).max() < 3 and np.abs(louder).max() < 1.5 and abs(whole) < 1 and pause < -40,
                  f"{made['clock']['pulses']} pulses with Start and Stop: the 16 notes start within {np.abs(moved).max():.1f} ms of where they do without, "
                  f"levels within {np.abs(louder).max():.1f} dB; the unit plays nothing of its own (the take {whole:+.1f} dB against the one without, {pause:.0f} dB in the pause after the notes)")

            # ---- additive: stacked notes
            def harm(x, f0, n, t0, dur=0.4):
                return 20 * np.log10(tone(x, f0 * n, t0, dur) + 1e-12)
            for name in ('additive_saw_12', 'additive_pulse25_18', 'additive_square_6'):
                sc = made[name]
                x = play(sc['events'], sc['seconds'])
                worst, above, tails, rows = 0.0, -200.0, [], []
                top = max(r for r, _ in sc['harmonics'])
                for nt in sc['notes']:
                    f0, t0 = hz(nt['key']), LEAD + nt['t'] / 1000 + lag + 0.15
                    base = harm(x, f0, sc['harmonics'][0][0], t0) - sc['harmonics'][0][1]
                    got = [round(harm(x, f0, r, t0) - base, 1) for r, _ in sc['harmonics']]
                    worst = max(worst, max(abs(g - db) for g, (_, db) in zip(got, sc['harmonics'])))
                    missing = [n for n in range(1, int(top) + 3) if n not in [r for r, _ in sc['harmonics']]]
                    above = max(above, max(harm(x, f0, n, t0) - base for n in missing))
                    off = LEAD + (nt['t'] + nt['secs'] * 1000) / 1000 + lag
                    tails.append(20 * np.log10(tone(x, f0, off + 0.25, 0.2) + 1e-12) - 20 * np.log10(tone(x, f0, t0, 0.4) + 1e-12))
                    rows.append(got)
                ons = sc['ons']; spread = max(t for t, k in ons if k == ons[0][1] and t < ons[0][0] + 100) - ons[0][0]
                res[name + ' data'] = {'recipe': sc['harmonics'], 'unit': rows, 'above_db': round(float(above), 1), 'tail_db': [round(float(v), 1) for v in tails]}
                check(name.replace('_', ' '), worst < 2.5 and above < -30 and max(tails) < -45,
                      f"{sc['voices']} voice{'s' if sc['voices'] > 1 else ''} a note, the last {spread:.1f} ms after the first: {len(sc['harmonics'])} partials within {worst:.1f} dB of the recipe, "
                      f"the harmonics it leaves out {above:.0f} dB under the first, and {max(tails):.0f} dB a quarter of a second after the key")
            sc = made['additive_chord']
            x = play(sc['events'], sc['seconds'])
            t0 = LEAD + max(n['t'] for n in sc['notes']) / 1000 + lag + 0.2
            lv = [20 * np.log10(tone(x, hz(n['key']), t0, 0.5) + 1e-12) for n in sc['notes']]
            off = LEAD + max(n['t'] + n['secs'] * 1000 for n in sc['notes']) / 1000 + lag
            after = [20 * np.log10(tone(x, hz(n['key']), off + 0.3, 0.3) + 1e-12) - l for n, l in zip(sc['notes'], lv)]
            res['additive chord data'] = {'levels_db': [round(float(v), 1) for v in lv], 'after_db': [round(float(v), 1) for v in after]}
            check('additive chord', max(lv) - min(lv) < 3 and max(after) < -45,
                  f"four notes of two voices each, {len(sc['ons'])} note-ons: their fundamentals within {max(lv) - min(lv):.1f} dB of each other, and all {max(after):.0f} dB or lower once the keys are up")

            # ---- grains: a cloud, against the Software FM-1 playing the same messages
            sc = made['grains']
            x, s = play(sc['events'], sc['seconds']), software(sc['events'], sc['seconds'] + 0.4, 'grains')
            first, last = sc['ons'][0][0] / 1000, sc['ons'][-1][0] / 1000
            hop = 220
            eh = np.array([np.sqrt(np.mean(x[k:k + hop] ** 2)) for k in range(int((LEAD + lag + first) * SR), int((LEAD + lag + last) * SR), hop)])
            es = np.array([np.sqrt(np.mean(s[k:k + hop] ** 2)) for k in range(int(first * SR), int(last * SR), hop)])
            n = min(len(eh), len(es))
            best = max(float(np.corrcoef(eh[max(0, d):n + min(0, d)], es[max(0, -d):n - max(0, d)])[0, 1]) for d in range(-3, 4))
            cloud = 20 * np.log10(np.sqrt(np.mean(x[int((LEAD + first + 0.2) * SR):int((LEAD + last) * SR)] ** 2)) + 1e-12)
            end = 20 * np.log10(np.sqrt(np.mean(x[-int(0.3 * SR):] ** 2)) + 1e-12)
            res['grains data'] = {'grains': len(sc['ons']), 'correlation': round(best, 3), 'cloud_db': round(float(cloud), 1), 'end_db': round(float(end), 1)}
            check('grains', best > 0.75 and end < cloud - 45,
                  f"{len(sc['ons'])} grains of {sc['length']} ms, {sc['density']} a second, each with its voice changes: the unit's loudness, 5 ms by 5 ms, goes with the Software FM-1's (correlation {best:.2f}); "
                  f"{end - cloud:.0f} dB when the keys are up")

            # ---- the makers' voices against the Software FM-1
            ON, HOLD, TAIL = 0.3, 1.0, 2.0
            rows = []
            for name, v in made['voices'].items():
                ev = [[0, param_msg(p, v[p] if p < 155 else 63)] for p in list(range(145)) + [155]]
                for p, c in ((137, 76), (138, 78)):              # as the Engine sends them on FM-1+VA
                    ev += [[0, [0xB0, c, cc76(v[p] + 1 if v[p] < 99 else v[p] - 1)]], [0, [0xB0, c, cc76(v[p])]]]
                ev += [[ON * 1000, [0x90, 60, 100]], [(ON + HOLD) * 1000, [0x80, 60, 0]]]
                seconds = ON + HOLD + TAIL
                time.sleep(2.0)                                  # a tine that rings on is still heard under the next voice
                hw, sw = play(ev, seconds), software(ev, seconds + 0.4, 'voice')
                # from the note-on in both: the unit's audio is `lag` behind its message
                h, s = hw[int((LEAD + ON + lag) * SR):], sw[int(ON * SR):]
                n = min(len(h), len(s)); h, s = h[:n], s[:n]
                eh, es = frames_db(h), frames_db(s)
                keep = (eh > eh.max() - 40) | (es > es.max() - 40)
                env = float(np.mean(np.abs((eh - eh.max()) - (es - es.max()))[keep]))
                bh, bs = bands(h), bands(s)
                kb = (bh > bh.max() - 40) | (bs > bs.max() - 40)
                spec = float(np.mean(np.abs((bh - bh.max()) - (bs - bs.max()))[kb]))
                rms = lambda x: 10 * np.log10(np.mean(x[:int(0.5 * SR)] ** 2) + 1e-20)
                row = {'voice': name, 'env': env, 'spec': spec, 'level': float(rms(h) - rms(s))}
                if 'vibrato' in name:
                    rate, _ = vibrato_hz(hw, LEAD + ON + 0.2, LEAD + ON + 0.95, hz(60))
                    rate_s, _ = vibrato_hz(sw, ON + 0.2, ON + 0.95, hz(60))
                    row['vibrato'] = [rate, rate_s]
                rows.append(row)
            off = float(np.median([r['level'] for r in rows]))
            res['voices'] = rows
            for r in rows:
                lv = r['level'] - off
                extra = f", vibrato {r['vibrato'][0]:.2f} Hz ({r['vibrato'][1]:.2f})" if 'vibrato' in r else ''
                ok = r['env'] < 3 and r['spec'] < 4 and abs(lv) < 3 and ('vibrato' not in r or abs(r['vibrato'][0] / r['vibrato'][1] - 1) < 0.06)
                check('voice: ' + r['voice'], ok, f"loudness contour {r['env']:.1f} dB from the Software FM-1's, spectrum {r['spec']:.1f} dB, level {lv:+.1f} dB against the others{extra}")
        finally:
            o.send(mido.Message.from_bytes([0xFC]))
            for n in range(128): o.send(mido.Message('note_off', note=n))
            o.send(mido.Message('program_change', channel=0, program=slot0)); time.sleep(0.4)
            for p in list(range(145)) + [155] + list(range(145, 155)): o.send(mido.Message('sysex', data=[0x43, 0x10, (p >> 7) & 3, p & 127, held[p]]))
            time.sleep(0.3)
            back = rb.read_edit_buffer(o, i, ident) == held and rb.current_preset(o, i, ident) == slot0
            print(f"the unit is {'as it was' if back else 'NOT as it was'}: preset {rb.current_preset(o, i, ident) + 1}")
    (OUT / 'web_engine.json').write_text(json.dumps(res, indent=1, default=float))
    checks = [k for k, v in res.items() if isinstance(v, dict) and 'ok' in v]
    print(f'all {len(checks)} checks pass' if not bad else f'FAILED: {bad}')
    sys.exit(1 if bad else 0)


if __name__ == '__main__':
    main()
