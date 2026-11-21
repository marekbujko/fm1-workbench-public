"""What the FM-1's effects do in time, measured from its USB audio with a click: a 3 kHz sine that is gone in a few
milliseconds, through the chorus, the reverb and the delay at several settings. For each setting: when the copies of
the click arrive and how loud, and how long the tail takes to fall.

  chorus   is it a short delay (how short, how loud a copy), and what do frequency, depth and mix do to it?
  reverb   each type: when the first reflections come, and the time to fall 20 and 40 dB, against decay and mix
  delay    the shortest echo, and how many repeats at decay 0

Parameter changes, notes and effect controllers only (the effects' channel, 2). The effects are switched off again at
the end and the selected preset is selected again, which drops the test voice.

    python test_fx_response.py [chorus] [reverb] [delay]     -> dumps/fx_response.json
"""
import json, pathlib, sys, time
import numpy as np, mido
from scipy.signal import hilbert
import dx7, fm1_readback as rb
from fm1 import in_port, out_port, recording, SR

OUT = pathlib.Path(__file__).resolve().parent / 'dumps'
FX_CH = 1                    # the effects' channel (2), counted from 0
KEY, AT = 91, 0.25           # G6 at ratio 2: 3136 Hz; the click's place in the take, seconds
SWITCHES = (0, 4, 8, 12, 16, 20)


def load(o, v):
    """Whole voice as parameter changes (never a dump)."""
    d = dx7.vced_list(v)[:155] + [63]
    for p in list(range(145)) + [155]:
        o.send(mido.Message('sysex', data=[0x43, 0x10, (p >> 7) & 3, p & 127, d[p]]))
    time.sleep(0.05)


def click_voice():
    """One sine carrier that starts at full level and falls at the fastest rate: a click of a few milliseconds."""
    v = dx7.init_voice('CLICK', ALG=31, FB=0, LFD=0, LPMD=0, LAMD=0)
    for n in range(1, 7):
        v['ops'][n].update(OL=0, R1=99, R2=99, R3=99, R4=99, L1=99, L2=0, L3=0, L4=0, DT=7, FC=1, FF=0, KVS=0, AMS=0)
    v['ops'][1].update(OL=99, FC=2)
    return v


def fx(o, pairs):
    for c, val in pairs: o.send(mido.Message('control_change', channel=FX_CH, control=c, value=val))
    time.sleep(0.08)


def fx_off(o):
    fx(o, [(c, 0) for c in SWITCHES])


def take(o, seconds):
    """One click, recorded. Returns the envelope in dB against the click's own peak, 0.5 ms a step, from the click on."""
    with recording(seconds + 1) as rec:
        time.sleep(AT)
        o.send(mido.Message('note_on', note=KEY, velocity=110)); time.sleep(0.03)
        o.send(mido.Message('note_off', note=KEY)); time.sleep(seconds)
    x = rec['audio']
    env = np.abs(hilbert(x)); step = SR // 2000
    env = env[:len(env) // step * step].reshape(-1, step).max(axis=1)
    k = int(np.argmax(env > env.max() * 0.25))           # the click's start
    return 20 * np.log10(env[k:] / env.max() + 1e-7), float(20 * np.log10(np.abs(x).max() + 1e-9))


def copies(db, floor=-36, within=0.4):
    """Arrivals after the click: local peaks at least 3 ms after it that stand 6 dB above what came just before."""
    out, n = [], int(within * 2000)
    for i in range(6, min(n, len(db) - 3)):
        if db[i] > floor and db[i] >= db[i - 3:i + 4].max() and db[i] - db[max(0, i - 8):i - 1].min() > 6:
            if not out or i - out[-1][0] > 3: out.append((i, db[i]))
    return [(round(i / 2, 1), round(float(d), 1)) for i, d in out]


def falls(db, by):
    """Milliseconds after the click from which the envelope stays more than `by` dB under it."""
    over = np.nonzero(db > -by)[0]
    return round(float(over[-1] / 2), 1) if len(over) else 0.0


def measure(o, name, pairs, seconds=1.2, n=2):
    fx_off(o); fx(o, pairs)
    rows = []
    for _ in range(n):
        db, peak = take(o, seconds)
        rows.append({'peak': round(peak, 1), 'copies': copies(db), 'to20': falls(db, 20), 'to40': falls(db, 40)})
        time.sleep(0.3)
    r = rows[0]
    print(f'  {name:44s} peak {r["peak"]:6.1f} dBFS | -20 dB after {r["to20"]:6.1f} ms, -40 dB after {r["to40"]:6.1f} ms | copies (ms, dB): '
          + '; '.join(' '.join(f'{t:g}@{d:g}' for t, d in x['copies'][:8]) or 'none' for x in rows), flush=True)
    return {'name': name, 'fx': pairs, 'takes': rows}


def chorus(o):
    print('chorus (CC 16 on, 17 frequency, 18 depth, 19 mix):')
    return [measure(o, f'freq {f:3d} depth {d:3d} mix {m:3d}', [(16, 1), (17, f), (18, d), (19, m)], n=3)
            for f, d, m in ((0, 0, 127), (0, 0, 64), (0, 0, 32), (0, 64, 127), (0, 127, 127), (64, 0, 127), (127, 0, 127), (64, 127, 127), (30, 80, 80))]


def reverb(o):
    print('reverb (CC 4 on, 5 type, 6 decay, 7 mix):')
    res = []
    for typ in (0, 1, 2, 3):
        for dec, mix in ((0, 127), (0, 64), (40, 64), (90, 64), (127, 64)):
            res.append(measure(o, f'type {typ} decay {dec:3d} mix {mix:3d}', [(4, 1), (5, typ), (6, dec), (7, mix)], seconds=2.5 if dec > 60 else 1.2, n=1))
    return res


def delay(o):
    print('delay (CC 8 on, 9 decay, 10 rate, 11 mix):')
    return [measure(o, f'decay {dec:3d} rate {rate:3d} mix {mix:3d}', [(8, 1), (9, dec), (10, rate), (11, mix)], seconds=1.5, n=1)
            for dec, rate, mix in ((0, 127, 127), (0, 127, 64), (0, 127, 32), (40, 127, 64), (0, 112, 64), (0, 100, 64))]


if __name__ == '__main__':
    which = [a for a in sys.argv[1:] if not a.startswith('--')] or ['chorus', 'reverb', 'delay']
    res = {}
    with out_port() as o, in_port() as i:
        ident = rb.identify(o, i); slot = rb.current_preset(o, i, ident) if ident and ident['va'] else None
        print('unit:', ident and ident['name'], '| selected preset', slot)
        load(o, click_voice())
        try:
            res['dry'] = measure(o, 'no effect', [], n=3)
            for w in which: res[w] = {'chorus': chorus, 'reverb': reverb, 'delay': delay}[w](o)
        finally:
            fx_off(o)
            for n in range(128): o.send(mido.Message('note_off', note=n))
            if slot is not None: o.send(mido.Message('program_change', program=slot)); time.sleep(0.1)
    OUT.mkdir(exist_ok=True); (OUT / 'fx_response.json').write_text(json.dumps(res, indent=1))
