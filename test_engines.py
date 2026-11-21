"""FM-1+VA's Virtual Analog and 8-Bit engines from the web app (app/unit.js, Engine.setUnit), on the unit.

  erase     the button presses the web app sends (tools/web_engine.cjs: FX, EDIT, down to Erase Preset, the question,
            the engine) make the unit's working preset a plain one on that engine: read back from its record
  va        every Virtual Analog setting sent as the app sends it is what the unit then holds; the four waves by
            their harmonics; the filter's cutoff in Hz against the app's scale (the resonant peak of a low saw);
            the filter's four types; Sub and Noise
  8bit      the keys of the four parts as the app has them: nothing under the drums, twelve drums and the bass at
            the key's pitch, the lead an octave under it, a key over the lead taken down; a bar of the kit's drums
            sent as the drum sequencer sends an 8-Bit kit, every hit heard and no voice sent
  stored    nothing was: the selected preset selected again is the stored one, as it was read before

Controllers, notes and program changes only. SAVE has no controller, so nothing here can store anything on the
unit; the working preset it makes is dropped at the end by selecting the preset again.

    python test_engines.py      -> dumps/engines.json
"""
import json, pathlib, subprocess, sys, time
import numpy as np, mido
import fm1_readback as rb
from fm1 import in_port, out_port, recording, SR

ROOT = pathlib.Path(__file__).resolve().parent
OUT = ROOT / 'dumps'; OUT.mkdir(exist_ok=True)
LEAD = 0.3
hz = lambda n: 440 * 2 ** ((n - 69) / 12)


def spectrum(x, t0, t1):
    s = x[int(t0 * SR):int(t1 * SR)]
    return np.abs(np.fft.rfft(s * np.hanning(len(s)))) / (len(s) / 4), np.fft.rfftfreq(len(s), 1 / SR)


def harmonic(spec, f, f0, n):
    """Level of harmonic n of f0, dB (the strongest bin within 3 % of it)."""
    band = (f > f0 * n * 0.97) & (f < f0 * n * 1.03)
    return float(20 * np.log10(spec[band].max() + 1e-12))


def main():
    res, bad = {}, []
    made = json.loads(subprocess.run(['node', str(ROOT / 'tools' / 'web_engine.cjs')], check=True, capture_output=True, text=True).stdout)

    def check(name, ok, text):
        print(('  ok  ' if ok else ' FAIL ') + f'{name}: {text}')
        res[name] = {'ok': bool(ok), 'result': text}
        if not ok: bad.append(name)

    with out_port() as o, in_port() as i:
        ident = rb.identify(o, i)
        print('firmware:', ident and ident['name'])
        if not ident or not ident['va'] or ident['version'] < 96:
            sys.exit('This check needs FM-1+VA 96 or later.')
        res['firmware'] = ident['name']
        slot0 = rb.current_preset(o, i, ident)
        held = rb.read_edit_buffer(o, i, ident)
        record0 = rb.read_record(o, i, ident)
        stored0 = rb.read_preset(o, i, slot0)
        cc = lambda c, v: (o.send(mido.Message('control_change', channel=0, control=c, value=v)), time.sleep(0.03))

        def quiet():
            for n in range(128): o.send(mido.Message('note_off', note=n))
            time.sleep(0.25)

        def play(events, seconds, record=True):
            """Play [[ms, bytes]] on the unit; the audio from LEAD before its time 0."""
            msgs = [(t / 1000 + LEAD, mido.Message.from_bytes(b)) for t, b in sorted(events, key=lambda e: e[0])]
            with recording(seconds_max=LEAD + seconds + 1) as rec:
                t0 = time.perf_counter()
                for t, m in msgs:
                    while time.perf_counter() - t0 < t: time.sleep(0.0003)
                    o.send(m)
                while time.perf_counter() - t0 < LEAD + seconds: time.sleep(0.005)
            return rec['audio']

        def note(key, secs=0.5, vel=100):
            with recording(seconds_max=secs + 1.2) as rec:
                time.sleep(0.2); o.send(mido.Message('note_on', note=key, velocity=vel)); time.sleep(secs)
                o.send(mido.Message('note_off', note=key)); time.sleep(0.35)
            return rec['audio']
        try:
            check('before', rb.engine_of(record0) == 'fm', f'the working preset is an {rb.engine_of(record0).upper()} one')

            # ---- Virtual Analog: erased by the app's presses, then its sixteen settings as the app sends them
            sc = made['unit_va']
            o.send(mido.Message('program_change', channel=0, program=slot0)); time.sleep(0.5)
            play(sc['events'], sc['seconds'], record=False)
            rec = rb.read_record(o, i, ident)
            name = bytes(rb.read_mem(o, i, rb.edit_addrs(ident)[0] + 145, 10)).decode('ascii', 'replace')
            check('erase to Virtual Analog', rb.engine_of(rec) == 'va' and name.strip() == 'INIT',
                  f"{len([e for e in sc['events'] if e[1][2] == 127 and e[1][1] >= 102])} button presses in {sc['eraseMs']} ms: the working preset is \"{name.strip()}\", {rb.engine_of(rec)}")
            got = rb.va_settings(rec)
            wrong = {k: (v, got[k]) for k, v in sc['kept'].items() if got[k] != v}
            res['va settings'] = {'sent': sc['settings'], 'held': got}
            check('Virtual Analog settings', not wrong, 'all sixteen held as sent' if not wrong else f'sent and held differ: {wrong}')
            # every value of an amount and of a choice: Resonance (CC 71) and Waveform (CC 24)
            amounts = []
            for v in range(0, 128, 3): cc(71, v); time.sleep(0.03); amounts.append(rb.read_record(o, i, ident)[24] - 128)
            ok = amounts == [int(v * 100 / 127 + 0.5) for v in range(0, 128, 3)]
            waves = []
            for v in range(128): cc(24, v); time.sleep(0.02); waves.append(rb.read_record(o, i, ident)[19] - 1)
            check('Virtual Analog scales', ok and waves == [v * 4 // 128 for v in range(128)],
                  'an amount is round(value * 100 / 127); a choice of four is value * 4 >> 7' if ok else str(amounts))

            # the four waves, everything else plain (the filter open)
            for c, v in ((25, 0), (26, 64), (27, 0), (28, 0), (29, 0), (30, 0), (31, 16), (74, 127), (71, 0), (52, 0), (55, 0), (56, 0), (57, 0)): cc(c, v)
            shapes = {}
            for w, wname in enumerate(('Sine', 'Saw', 'Tri', 'Square')):
                cc(24, w * 32 + 16); time.sleep(0.1)
                x = note(48)
                spec, f = spectrum(x, 0.4, 0.65)
                shapes[wname] = [round(harmonic(spec, f, hz(48), n) - harmonic(spec, f, hz(48), 1), 1) for n in range(1, 8)]
            res['waves'] = shapes
            s = shapes
            ok = (max(s['Sine'][1:]) < -30
                  and all(abs(s['Saw'][n - 1] - 20 * np.log10(1 / n)) < 3 for n in range(2, 8))
                  and max(s['Square'][1], s['Square'][3], s['Square'][5]) < -25 and abs(s['Square'][2] + 9.5) < 3 and abs(s['Square'][4] + 14) < 3
                  and max(s['Tri'][1], s['Tri'][3]) < -25 and abs(s['Tri'][2] + 19.1) < 3)
            check('waves', ok, 'harmonics 2 to 7 against the first, dB: ' + '; '.join(f'{k} {v[1:]}' for k, v in shapes.items()))

            # the cutoff's scale: a low saw through LP24 with resonance; the harmonic that stands out most is at the cutoff
            cc(24, 48); cc(31, 48); cc(71, 108)
            cuts = []
            for x, v, want in sc['cutoffs']:                            # a value, its controller value and its Hz, as the app has them
                cc(74, v); time.sleep(0.1)
                held_x = rb.read_record(o, i, ident)[23] - 128
                audio = note(33, 0.6)                                   # A1, 55 Hz
                spec, f = spectrum(audio, 0.4, 0.75)
                lv = np.array([harmonic(spec, f, 55.0, n) + 20 * np.log10(n) for n in range(1, int(9000 / 55))])    # a saw's 1/n taken out
                peak = 55.0 * (1 + int(np.argmax(lv)))
                cuts.append({'value': x, 'held': held_x, 'app_hz': round(want), 'peak_hz': round(peak)})
            res['cutoff'] = cuts
            ok = all(c['held'] == c['value'] and abs(np.log2(c['peak_hz'] / c['app_hz'])) < 0.35 for c in cuts)
            check('cutoff', ok, 'the resonant peak against the app\'s 20 Hz times ten to the 3x/100: ' + ', '.join(f"{c['value']}: {c['peak_hz']} Hz ({c['app_hz']})" for c in cuts))

            # the filter's types on a saw at C3, cutoff 1 kHz (57), no resonance: what is left of the first harmonic and of the 20th
            cc(71, 0); cc(74, 72)
            types = {}
            for k, tname in enumerate(('LP12', 'LP24', 'BP', 'HP')):
                cc(31, k * 32 + 16); time.sleep(0.1)
                spec, f = spectrum(note(48), 0.4, 0.65)
                types[tname] = [round(harmonic(spec, f, hz(48), 1), 1), round(harmonic(spec, f, hz(48), 20) + 26, 1)]      # the 20th as if it were as strong as the first
            res['filter types'] = types
            t = types
            ok = (t['LP24'][1] < t['LP12'][1] - 6 and t['LP12'][1] < t['HP'][1] - 10 and t['HP'][0] < t['LP12'][0] - 12 and t['BP'][0] < t['LP12'][0] - 5 and t['BP'][1] < t['HP'][1])
            check('filter types', ok, 'a saw at C3, cutoff 1 kHz: first harmonic, 20th harmonic (2.6 kHz), dB: ' + ', '.join(f'{k} {v}' for k, v in types.items()))

            # Sub and Noise on a sine
            cc(31, 16); cc(74, 127); cc(24, 16)
            spec, f = spectrum(note(60), 0.4, 0.65); plain = [harmonic(spec, f, hz(60), 1), harmonic(spec, f, hz(48), 1), 20 * np.log10(np.sqrt(np.mean(spec[(f > 3000) & (f < 6000)] ** 2)) + 1e-12)]
            cc(28, 127); spec, f = spectrum(note(60), 0.4, 0.65); sub = harmonic(spec, f, hz(48), 1) - harmonic(spec, f, hz(60), 1)
            cc(28, 0); cc(29, 127); spec, f = spectrum(note(60), 0.4, 0.65); hiss = 20 * np.log10(np.sqrt(np.mean(spec[(f > 3000) & (f < 6000)] ** 2)) + 1e-12)
            cc(29, 0)
            check('sub and noise', sub > -12 and plain[1] - plain[0] < -40 and hiss > plain[2] + 25,
                  f'Sub at 100: the octave below is {sub:+.1f} dB against the note (without it {plain[1] - plain[0]:+.0f}); Noise at 100: 3 to 6 kHz up by {hiss - plain[2]:.0f} dB')

            # ---- back to the stored preset, then 8-Bit by the app's presses, and what its keys play
            o.send(mido.Message('program_change', channel=0, program=slot0)); time.sleep(0.5)
            sc = made['unit_8bit']
            quiet()
            x = play(sc['events'], sc['seconds'])
            rec = rb.read_record(o, i, ident)
            check('erase to 8-Bit', rb.engine_of(rec) == '8bit', f"the working preset is {rb.engine_of(rec)}; {sc['params']} voice parameters were sent with the kit's notes")
            lag = 0.010
            # the bar of drums: each hit heard where it was sent
            # (a drum may still ring when the next is struck: a hit is what rises over the level just before it)
            late, quietest, unheard = [], 0, []
            for t, key in sc['hits']:
                a = int((LEAD + t / 1000 - 0.03) * SR); seg = x[a:a + int(0.16 * SR)]
                env = np.sqrt(np.convolve(seg ** 2, np.ones(88) / 88, 'same'))
                pre, top = float(np.mean(env[int(0.005 * SR):int(0.025 * SR)])), float(env[int(0.03 * SR):].max())
                if top < pre * 1.5 + 1e-5: unheard.append(key); continue
                quietest = min(quietest, 20 * np.log10(top + 1e-12))
                first = int(0.03 * SR) + int(np.argmax(env[int(0.03 * SR):] > pre + 0.3 * (top - pre)))
                late.append((first / SR - 0.03) * 1000)
            res['8bit drums'] = {'start_ms': [round(float(v), 1) for v in late], 'quietest_db': round(float(quietest), 1), 'unheard': unheard}
            check('8-Bit drums', not unheard and quietest > -62 and max(late) < 30,
                  f'twelve hits on keys {sc["hits"][0][1]} to {sc["hits"][-1][1]}: ' + (f'{12 - len(unheard)} heard' if unheard else 'all heard')
                  + f' (the quietest {quietest:.0f} dB), starting {min(late):.0f} to {max(late):.0f} ms after their messages')
            rows = []
            for n in sc['notes']:
                a = int((LEAD + n['t'] / 1000 + lag + 0.03) * SR); seg = x[a:a + int(0.2 * SR)]
                lv = 10 * np.log10(np.mean(seg ** 2) + 1e-20)
                before = x[a - int(0.14 * SR):a - int(0.04 * SR)]            # a drum's tail may still be there: a note is what adds to it
                if lv < 10 * np.log10(np.mean(before ** 2) + 1e-20) + 3: lv = -200.0
                spec = np.abs(np.fft.rfft(seg * np.hanning(len(seg)), 1 << 16)); f = np.fft.rfftfreq(1 << 16, 1 / SR)
                band = (f > 30) & (f < 6000)
                first = f[band][np.argmax(spec[band] > spec[band].max() * 0.3)] if lv > -80 else 0     # its lowest strong partial
                idx = np.where(band)[0]; k = idx[np.argmax(spec[band] > spec[band].max() * 0.3)]
                while lv > -80 and spec[k + 1] > spec[k]: k += 1
                heard = 69 + 12 * np.log2(f[k] / 440) if lv > -80 else None
                rows.append({**n, 'level': round(float(lv), 1), 'heard': None if heard is None else round(float(heard), 2)})
            res['8bit keys'] = rows
            ok = True
            for r in rows:
                want = r['part'] and r['part']['sounds']
                ok &= (r['level'] < -80) if r['part'] is None else (r['heard'] is not None and abs(r['heard'] - want) < 0.3)
            check('8-Bit keys', ok, '; '.join(f"key {r['key']} ({r['what']}): " + ('silent' if r['heard'] is None else f"note {r['heard']:.1f}") for r in rows))
        finally:
            for n in range(128): o.send(mido.Message('note_off', note=n))
            o.send(mido.Message('program_change', channel=0, program=slot0)); time.sleep(0.6)
            same = rb.read_edit_buffer(o, i, ident) == held and rb.read_record(o, i, ident) == record0 and rb.read_preset(o, i, slot0) == stored0
            check('stored', same, f'preset {slot0 + 1} selected again: its voice and record are as they were, and so is what is stored')
    (OUT / 'engines.json').write_text(json.dumps(res, indent=1, default=float))
    checks = [k for k, v in res.items() if isinstance(v, dict) and 'ok' in v]
    print(f'all {len(checks)} checks pass' if not bad else f'FAILED: {bad}')
    sys.exit(1 if bad else 0)


if __name__ == '__main__':
    main()
