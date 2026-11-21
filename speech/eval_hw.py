"""Speech on the FM-1 itself: what the unit's own effects and its spare voices add, scored with Whisper on the 24
phrases (95 words), the web app's speech events played on the unit and its USB audio recorded.

    python speech/eval_hw.py                       # every setup, two runs each
    python speech/eval_hw.py --runs 3 voices sub   # only the setups whose name has one of these words
    python speech/eval_hw.py --first 3 voices      # a quick look: the first three phrases only (nothing is saved)

Two kinds of setup:
  effects   the unit's chorus (one copy about 5 ms late), reverb (reflections from 35 ms on) and delay (113 ms and up),
            by controllers on the effects' channel; measured by test_fx_response.py
  layers    more notes for every 20 ms note of the speech, which one unit can do because a key holds several voices
            (test_restrike.py). They are the app's own (Speech.toEvents in app/speech.js: voices, lag, sub): the note
            struck again a few milliseconds later, which is what FMX's Lag does with several engines, and the note on
            the key an octave below (the voice's formants are fixed-frequency operators, so only its pitch drops: an
            octave subharmonic). "tight" sends each note's parameter changes just before it, as the layers need,
            without adding notes. Two layers have a sound of their own (soft, nasal): the unit's voice is switched
            to the layer's just before its note and back before the next speech note, as the sequencer plays a kit.

"as the app plays it" setups use what the Speech tab uses when nothing is touched (the Natural character: soft joins,
gliding diphthongs); the others the engine's plain note chain, as the other speech evals do. "4 ms ticks" sends the
messages as the browser does for the hardware: in bursts every 4 ms, in order.

The unit differs from run to run by up to 10 words (16 with its long effects on), so a difference between two setups
counts only when it is larger than that.

Parameter changes, notes and effect controllers only. The effects are switched off again after each setup, every
note-on has its own note-off (a note-off releases one voice, the oldest on its key), and the selected preset is
selected again at the end. Results: dumps/hwspeech/results.json; the recordings stay there too.
"""
import json, math, pathlib, re, subprocess, sys, time
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent)); sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))
import resynth as R
from eval_designs import PHRASES

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / 'dumps' / 'hwspeech'; OUT.mkdir(parents=True, exist_ok=True)
CHORUS = lambda mix: [(16, 1), (17, 0), (18, 0), (19, mix)]                      # a still copy 5 ms late
REVERB = lambda typ, decay, mix: [(4, 1), (5, typ), (6, decay), (7, mix)]
DELAY = lambda mix, decay=0: [(8, 1), (9, decay), (10, 127), (11, mix)]          # 113 ms, the shortest
APP = {'character': 'natural', 'opts': {'diph': 'sweep', 'diphEdge': 0.15}}      # the Speech tab untouched
SETUPS = {
    'as it is': {},
    'tight: parameter changes just before their note': {'opts': {'tight': True}},
    '2 voices a note (lag 20 ms)': {'opts': {'voices': 2}},
    '4 voices a note (lag 20 ms)': {'opts': {'voices': 4}},
    'sub: an octave below, as loud': {'opts': {'sub': True}},
    '2 voices a note and the sub': {'opts': {'voices': 2, 'sub': True}},
    'as the app plays it': {**APP},
    'as the app plays it, 2 voices a note': {**APP, 'opts': {**APP['opts'], 'voices': 2}},
    'as the app plays it, 2 voices a note, 4 ms ticks': {**APP, 'opts': {**APP['opts'], 'voices': 2}, 'tick': 4},
    'as the app plays it, 2 voices a note and the sub': {**APP, 'opts': {**APP['opts'], 'voices': 2, 'sub': True}},
    'as the app plays it, the sub': {**APP, 'opts': {**APP['opts'], 'sub': True}},
    # which of the app's two defaults stands in the way of more voices: the soft joins or the gliding diphthongs?
    'the app with sync joins, 2 voices a note': {**APP, 'opts': {**APP['opts'], 'smooth': 'sync', 'voices': 2}},
    'the app with note-chain diphthongs, 2 voices a note': {'character': 'natural', 'opts': {'voices': 2}},
    'the app with sync joins and note-chain diphthongs, 2 voices a note': {'character': 'natural', 'opts': {'smooth': 'sync', 'voices': 2}},
    # what the Speech tab does when more voices or the sub are chosen (sync joins, note-chain diphthongs), sent as the browser sends
    'the Speech tab with 2 voices a note, 4 ms ticks': {'character': 'natural', 'opts': {'smooth': 'sync', 'voices': 2}, 'tick': 4},
    'the Speech tab with the sub, 4 ms ticks': {'character': 'natural', 'opts': {'smooth': 'sync', 'sub': True}, 'tick': 4},
    '4 voices a note, lag 16 ms': {'opts': {'voices': 4, 'lag': 16}},
    '4 voices a note, lag 12 ms': {'opts': {'voices': 4, 'lag': 12}},
    '4 voices a note and the sub': {'opts': {'voices': 4, 'sub': True}},
    # layers with a sound of their own (the unit's voice is switched between notes, as the sequencer plays a kit)
    'soft tone 80': {'opts': {'soft': 80}},
    'soft tone 86': {'opts': {'soft': 86}},
    'soft tone 92': {'opts': {'soft': 92}},
    # (the nasal resonance was first tried at level 88; the engine's is 99, the "8 dB louder" ones)
    'nasal resonance on m, n, ng': {'opts': {'nasal': 'nasals', 'nasalLevel': 88}},
    'nasal resonance under every voiced note': {'opts': {'nasal': 'all', 'nasalLevel': 88}},
    'nasal resonance on m, n, ng, 8 dB louder': {'opts': {'nasal': 'nasals', 'nasalLevel': 99}},
    'nasal resonance under every voiced note, 8 dB louder': {'opts': {'nasal': 'all', 'nasalLevel': 99}},
    'soft tone 86 with the nasal resonance on m, n, ng': {'opts': {'soft': 86, 'nasal': 'nasals', 'nasalLevel': 88}},
    '2 voices a note with the soft tone 86': {'opts': {'voices': 2, 'soft': 86}},
    '2 voices a note with the nasal resonance on m, n, ng': {'opts': {'voices': 2, 'nasal': 'nasals', 'nasalLevel': 88}},
    '2 voices a note with the soft tone 86 and the nasal resonance': {'opts': {'voices': 2, 'soft': 86, 'nasal': 'nasals', 'nasalLevel': 88}},
    'chorus, one copy 5 ms late, as loud': {'fx': CHORUS(64)},
    'chorus, the copy quieter': {'fx': CHORUS(32)},
    'reverb type 1, shortest, mix 64': {'fx': REVERB(1, 0, 64)},
    'reverb type 1, shortest, mix 100': {'fx': REVERB(1, 0, 100)},
    'reverb type 2, shortest, mix 64': {'fx': REVERB(2, 0, 64)},
    'delay 113 ms, one echo, quieter': {'fx': DELAY(32)},
    'delay and reverb (delay 113 ms quieter, reverb type 1 shortest mix 64)': {'fx': DELAY(32) + REVERB(1, 0, 64)},
    'chorus and reverb (copy 5 ms as loud, reverb type 1 shortest mix 64)': {'fx': CHORUS(64) + REVERB(1, 0, 64)},
    '4 voices a note and reverb type 1 shortest mix 64': {'opts': {'voices': 4}, 'fx': REVERB(1, 0, 64)},
}


def events_for(setup, tag):
    """The app's events for every phrase with the setup's speech options (app/speech.js in Node)."""
    jobs = [{'text': ph + '.', 'opts': setup.get('opts', {}), 'events': str(OUT / f'ev_{tag}_{re.sub(chr(92) + "W+", "_", ph)}.json'),
             **({'character': setup['character']} if 'character' in setup else {})} for ph in PHRASES]
    r = subprocess.run(['node', str(ROOT / 'speech' / 'web_speak.cjs'), json.dumps(jobs)], capture_output=True, text=True)
    if r.returncode: raise SystemExit(r.stderr[-2000:])
    return {ph: json.loads(pathlib.Path(j['events']).read_text()) for ph, j in zip(PHRASES, jobs)}


def play(o, events, wav, tail=0.9, tick=0):
    """The events on the unit (busy-wait timing) while its USB audio is recorded. Returns the peak in dBFS."""
    import mido, numpy as np
    from fm1 import recording, SR as HW_SR
    from scipy.signal import resample_poly
    at = (lambda t: max(0, math.ceil((t - 0.7) / tick)) * tick) if tick else (lambda t: t)       # the browser's dispatcher
    msgs = [(at(e['t']) / 1000, mido.Message('sysex', data=e['b'][1:-1]) if e['b'][0] == 0xF0 else mido.Message.from_bytes(e['b'])) for e in events]
    with recording(seconds_max=msgs[-1][0] + tail + 1) as rec:
        time.sleep(0.2); t0 = time.perf_counter()
        for t, m in msgs:
            while time.perf_counter() - t0 < t: pass
            o.send(m)
        time.sleep(tail)
    x = rec['audio']
    R.write_wav(wav, resample_poly(x, R.SR, HW_SR))
    return float(20 * np.log10(np.abs(x).max() + 1e-9))


def run(o, name, setup, runs):
    import mido
    tag = re.sub(r'\W+', '', name)[:44]; scores, heard, peaks = [], {}, []
    events = events_for(setup, tag); fx = setup.get('fx', [])
    notes = sum(e['b'][0] & 0xF0 == 0x90 for ev in events.values() for e in ev)
    for c in (0, 4, 8, 12, 16, 20): o.send(mido.Message('control_change', channel=1, control=c, value=0))
    for c, v in fx: o.send(mido.Message('control_change', channel=1, control=c, value=v))
    time.sleep(0.2)
    try:
        for r in range(runs):
            got = 0
            for ph in PHRASES:
                wav = OUT / f'fm1_{tag}_{r}_{re.sub(chr(92) + "W+", "_", ph)}.wav'
                peaks.append(play(o, events[ph], wav, tail=1.3 if fx else 0.9, tick=setup.get('tick', 0)))
                h = R.whisper(wav); a, n = R.score(ph, h); got += a
                heard.setdefault(ph, []).append([h, a, n])
            scores.append(got)
    finally:
        for c in (0, 4, 8, 12, 16, 20): o.send(mido.Message('control_change', channel=1, control=c, value=0))
        for k in sorted({e['b'][1] for ev in events.values() for e in ev if e['b'][0] & 0xF0 == 0x90}):      # in case a run was cut short
            for _ in range(8): o.send(mido.Message('note_off', note=k)); time.sleep(0.0005)
    total = sum(R.score(ph, ph)[1] for ph in PHRASES)
    print(f'{name:72s} {sum(scores) / len(scores):5.1f} /{total}   (runs {scores}) | {notes} notes | peak {max(peaks):.1f} dBFS', flush=True)
    return {'name': name, 'setup': setup, 'scores': scores, 'mean': sum(scores) / len(scores), 'total': total, 'notes': notes, 'peak': max(peaks), 'heard': heard}


if __name__ == '__main__':
    import mido, fm1, fm1_readback as rb
    args = sys.argv[1:]
    runs = int(args[args.index('--runs') + 1]) if '--runs' in args else 2
    first = int(args[args.index('--first') + 1]) if '--first' in args else 0
    if first: PHRASES[:] = PHRASES[:first]
    want = [a.lower() for k, a in enumerate(args) if not a.startswith('--') and (k == 0 or args[k - 1] not in ('--runs', '--first'))]
    todo = [(n, s) for n, s in SETUPS.items() if not want or any(w in n.lower() for w in want)]
    f = OUT / 'results.json'
    res = {r['name']: r for r in json.loads(f.read_text())} if f.exists() else {}
    with fm1.out_port() as o, fm1.in_port() as i:
        ident = rb.identify(o, i); slot = rb.current_preset(o, i, ident) if ident and ident['va'] else None
        print('unit:', ident and ident['name'], '| selected preset', slot, flush=True)
        try:
            for n, s in todo:
                r = run(o, n, s, runs)
                if not first: res[n] = r; f.write_text(json.dumps(list(res.values()), indent=1))
        finally:
            if slot is not None: o.send(mido.Message('program_change', program=slot)); time.sleep(0.1)
    base = res.get('as it is')
    if base and not first:
        print(f'\nagainst the unit as it is ({base["mean"]:.1f}, runs {base["scores"]}):')
        for r in sorted(res.values(), key=lambda r: -r['mean']): print(f'  {r["mean"] - base["mean"]:+5.1f}  {r["name"]}  {r["scores"]}')
