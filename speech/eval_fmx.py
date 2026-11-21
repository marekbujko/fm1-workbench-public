"""Does any FMX mode make the FM-1's speech easier to recognise? Whisper's word score on the 24 phrases (95 words),
the speech engine's events played through each FMX setup (speech/fmx_speak.cjs) at 48 kHz, as the page plays them.

    python speech/eval_fmx.py                 # every setup
    python speech/eval_fmx.py clean stack     # only the setups whose name has one of these words
    python speech/eval_fmx.py --lag           # the lag sweep (what helped), five runs a setup

The speech engine and the software FM-1 are deterministic, so a setup always gives the same sound. Whisper is not
steady, though: a few milliseconds of silence in front can change what it hears. So every setup is scored three times,
with 0, 13 and 29 ms of silence in front (five times in the lag sweep); a difference between two setups counts only
when it is larger than that spread. Results: dumps/fmxspeech/results.json (results_lag.json), written up in FINDINGS.md.
"""
import json, pathlib, re, subprocess, sys, tempfile
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent)); sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))
import resynth as R
from eval_designs import PHRASES

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / 'dumps' / 'fmxspeech'; OUT.mkdir(parents=True, exist_ok=True)
PADS = [0, 13, 29]
U = lambda n, **k: {'mode': 'unison', 'count': n, 'detune': 8, **k}
ROOM = lambda **k: {'w': 10, 'd': 8, 'listener': [5, 2], 'mics': 'ortf', 'refl': 0.5, 'damp': 0.4, 'order': 1, 'arrange': 'arc', **k}
SETUPS = {
    'one FM-1 at 22 kHz (the eval so far)': {'sr': 22050, 'fmx': None},
    'one FM-1': {'fmx': None},
    'one engine, clean x2': {'fmx': {'count': 1, 'clean': 2}},
    'one engine, clean x4': {'fmx': {'count': 1, 'clean': 4}},
    'unison 4, no detune (the same sound: Whisper\'s own spread)': {'fmx': U(4, detune=0)},
    'unison 2, detune 8': {'fmx': U(2)},
    'unison 4, detune 8': {'fmx': U(4)},
    'unison 8, detune 8': {'fmx': U(8)},
    'unison 4, detune 25': {'fmx': U(4, detune=25)},
    'unison 4, detune 8, clean x2': {'fmx': U(4, clean=2)},
    'unison 4, lag 12 ms': {'fmx': U(4, lag=12)},
    'unison 4, lag 30 ms': {'fmx': U(4, lag=30)},
    'stack octaves (4)': {'fmx': U(4, detune=0, stack='octaves')},
    'stack octaves (4), tilt 200%': {'fmx': U(4, detune=0, stack='octaves', tilt=2)},
    'stack harmonics (4)': {'fmx': U(4, detune=0, stack='harmonics')},
    'stack harmonics (4), tilt 200%': {'fmx': U(4, detune=0, stack='harmonics', tilt=2)},
    'stack harmonics (4), clean x2': {'fmx': U(4, detune=0, stack='harmonics', clean=2)},
    'stack odd harmonics (4)': {'fmx': U(4, detune=0, stack='odd')},
    'stack organ stops (6)': {'fmx': U(6, detune=0, stack='organ')},
    'stack sub octave (2): the voice and its octave below, half as loud': {'fmx': U(2, detune=0, stack='sub')},
    'stack sub octave (2), as loud': {'fmx': U(2, detune=0, stack='sub', tilt=0)},
    'stack sub octave (4), lag 20 ms': {'fmx': U(4, detune=0, stack='sub', lag=20)},
    'stack sub octave (4), lag 20 ms, as loud': {'fmx': U(4, detune=0, stack='sub', lag=20, tilt=0)},
    'rotate 4': {'fmx': {'mode': 'rotate', 'count': 4}},
    'room: 4 in an arc, open air': {'fmx': U(4, room=ROOM(order=0))},
    'room: 4 in an arc, one bounce': {'fmx': U(4, room=ROOM())},
    'room: 4 in an arc, two bounces, bare walls': {'fmx': U(4, room=ROOM(order=2, refl=0.85, damp=0.1))},
}


# What helped in the first table was delayed copies (unison with Lag, the room's reflections): how long, how many,
# and with what else. (Lags past the control's 40 ms are for finding where it stops helping.)
LAG = {
    'one FM-1': {'fmx': None},
    'unison 4, lag 20 ms': {'fmx': U(4, lag=20)},
    'unison 4, lag 30 ms': {'fmx': U(4, lag=30)},
    'unison 4, lag 40 ms': {'fmx': U(4, lag=40)},
    'unison 4, lag 60 ms': {'fmx': U(4, lag=60)},
    'unison 4, lag 90 ms': {'fmx': U(4, lag=90)},
    'unison 2, lag 30 ms': {'fmx': U(2, lag=30)},
    'unison 2, lag 40 ms': {'fmx': U(2, lag=40)},
    'unison 8, lag 30 ms': {'fmx': U(8, lag=30)},
    'unison 8, lag 40 ms': {'fmx': U(8, lag=40)},
    'unison 4, lag 30 ms, no detune': {'fmx': U(4, lag=30, detune=0)},
    'unison 4, lag 40 ms, no detune': {'fmx': U(4, lag=40, detune=0)},
    'unison 4, lag 30 ms, organ stops': {'fmx': U(4, lag=30, detune=0, stack='organ')},
    'room: 4 in an arc, one bounce, lag 30 ms': {'fmx': U(4, lag=30, room=ROOM())},
}


def node(jobs):
    with tempfile.NamedTemporaryFile('w', suffix='.json', delete=False) as f:
        json.dump(jobs, f)
    r = subprocess.run(['node', str(ROOT / 'speech' / 'fmx_speak.cjs'), '@' + f.name], capture_output=True, text=True)
    pathlib.Path(f.name).unlink()
    if r.returncode: raise SystemExit(r.stderr[-2000:])


def run(name, setup):
    tag = re.sub(r'\W+', '', name)[:40]
    scores, heard = [], {}
    for pad in PADS:
        jobs = [{'text': ph + '.', 'wav': str(OUT / f'{tag}_{pad}_{re.sub(chr(92) + "W+", "_", ph)}.wav'), 'sr': setup.get('sr', 48000),
                 'pad': pad, 'fmx': setup['fmx']} for ph in PHRASES]
        node(jobs)
        got = 0
        for ph, j in zip(PHRASES, jobs):
            h = R.whisper(j['wav']); m, n = R.score(ph, h); got += m
            heard.setdefault(ph, []).append([h, m, n])
        scores.append(got)
    total = sum(R.score(ph, ph)[1] for ph in PHRASES)
    print(f'{name:60s} {sum(scores) / len(scores):5.1f} /{total}   (runs {scores})', flush=True)
    return {'name': name, 'scores': scores, 'mean': sum(scores) / len(scores), 'total': total, 'heard': heard}


if __name__ == '__main__':
    sweep = '--lag' in sys.argv
    if sweep: PADS[:] = [0, 7, 13, 21, 29]
    want = [a.lower() for a in sys.argv[1:] if not a.startswith('--')]
    res = [run(n, s) for n, s in (LAG if sweep else SETUPS).items() if not want or any(w in n.lower() for w in want)]
    (OUT / ('results_lag.json' if sweep else 'results.json')).write_text(json.dumps(res, indent=1))
    base = next((r for r in res if r['name'] == 'one FM-1'), None)
    if base:
        spread = max(max(r['scores']) - min(r['scores']) for r in res)
        print(f'\nagainst one FM-1 ({base["mean"]:.1f}); the largest spread of one setup over its {len(PADS)} runs is {spread} words')
        for r in sorted(res, key=lambda r: -r['mean']):
            print(f'  {r["mean"] - base["mean"]:+5.1f}  {r["name"]}')
