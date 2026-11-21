"""Hardware check of fm1_readback.py on FM-1+VA: does the unit hold what the workbench believes it sent?

  identity   the firmware name
  voices     random voices over every parameter's whole range, sent as parameter changes in one burst and read back
             at once; the operator switches (parameter 155); the transpose
  cc         FM-1+VA's controllers on the MIDI channel: which edit-buffer value each writes, and how soon
  preset     a program change drops the unsaved edits; the edit buffer then equals the stored preset
  search     find_edit_buffer() finds the address EDIT_ADDRS lists

Only parameter changes, controllers and program changes are sent, never a dump. The preset that was selected is
selected again at the end.

    python test_readback.py [--search]      -> dumps/readback.json
"""
import json, pathlib, random, sys, time
import mido
import dx7, fm1_readback as rb
from fm1 import in_port, out_port

OUT = pathlib.Path(__file__).resolve().parent / 'dumps'
MAXIMA = [dx7.OP_MAX[f] for _ in range(6) for f in dx7.OP_FIELDS] + [dx7.G_MAX[f] for f in dx7.GLOBAL_FIELDS]


def send_voice(o, want):
    for p in list(range(145)) + [155] + list(range(145, 155)):
        o.send(mido.Message('sysex', data=[0x43, 0x10, (p >> 7) & 3, p & 127, want[p]]))


def random_voice(rng, k):
    return [rng.randint(0, m) for m in MAXIMA] + list(f'RDBK {k:04d} '.encode()) + [rng.randint(0, 63)]


def main(search):
    res, ok = {}, True
    rng = random.Random(1)
    with out_port() as o, in_port() as i:
        ident = rb.identify(o, i)
        print('identity:', ident and ident['name'])
        if not ident or not ident['va']:
            sys.exit('This check needs FM-1+VA.')
        res['identity'] = ident['name']
        slot0 = rb.current_preset(o, i, ident)
        try:
            # voices: one burst, read back at once
            bad, times = [], []
            for k in range(12):
                want = random_voice(rng, k)
                send_voice(o, want)
                t = time.perf_counter()
                got = rb.read_edit_buffer(o, i, ident)
                times.append((time.perf_counter() - t) * 1000)
                diff = [(dx7.param_name(p), want[p], got[p]) for p in range(156) if want[p] != got[p]]
                if diff:
                    bad.append((k, diff[:8]))
            res['voices'] = {'sent': 12, 'wrong': len(bad), 'read_ms_max': round(max(times), 1), 'detail': bad}
            ok &= not bad
            print(f"voices: 12 random voices of 156 values, {len(bad)} read back different; read took up to "
                  f"{max(times):.1f} ms" + ''.join(f'\n  voice {k}: {d}' for k, d in bad))

            # FM-1+VA controllers on the MIDI channel: what each one writes, and how soon
            want = random_voice(rng, 99)
            for name, v in (('LFS', 20), ('LFD', 5), ('LPMD', 10), ('FB', 2), ('ALG', 3)):
                want[dx7.param_index(None, name)] = v
            send_voice(o, want)
            time.sleep(0.2)
            before = rb.read_edit_buffer(o, i, ident)
            cc = []

            def watch(label, msg, expect):
                """Send, then read until the edit buffer changes (or for a second)."""
                nonlocal before, ok
                o.send(msg)
                t, changed, ms = time.perf_counter(), {}, None
                while not changed and time.perf_counter() - t < 1.0:
                    after = rb.read_edit_buffer(o, i, ident)
                    changed = {dx7.param_name(p): [before[p], after[p]] for p in range(156) if before[p] != after[p]}
                    ms = round((time.perf_counter() - t) * 1000)
                    time.sleep(0.004)
                before = after
                good = {n: b for n, (a, b) in changed.items()} == expect if expect is not None else True
                ok &= good
                cc.append({'sent': label, 'changed': changed, 'ms': ms if changed else None, 'as_expected': good})
                print(f'{label}: ' + (', '.join(f'{n} {a} -> {b}' for n, (a, b) in changed.items()) + f' after {ms} ms'
                                      if changed else 'no voice value changed') + ('' if good else '   <-- not as expected'))

            def control(c, v):
                return mido.Message('control_change', channel=0, control=c, value=v)
            watch('CC 76 = 81', control(76, 81), {'LFS': 63})
            watch('CC 77 = 64', control(77, 64), {'LPMD': 50})
            watch('CC 78 = 100', control(78, 100), {'LFD': 78})
            watch('CC 71 = 127', control(71, 127), {'FB': 7})
            watch('CC 58 = 64', control(58, 64), {'ALG': 16})
            watch('CC 74 = 0 (brightness)', control(74, 0), None)
            watch('CC 7 = 100 (volume)', control(7, 100), {})
            watch('CC 1 = 127 (mod wheel)', control(1, 127), {})
            watch('pitch bend up', mido.Message('pitchwheel', channel=0, pitch=8191), {})
            # the CC 76 quirk of FINDINGS.md: the controller is compared with the edit buffer, and does nothing when equal
            watch('parameter 137 (LFO speed) = 31', mido.Message('sysex', data=[0x43, 0x10, 1, 137 - 128, 31]), {'LFS': 31})
            watch('CC 76 = 40, which is speed 31 again', control(76, 40), {})
            for m in (control(7, 127), control(1, 0), mido.Message('pitchwheel', channel=0, pitch=0)):
                o.send(m)
            res['cc'] = cc

            # preset: a program change drops the edits
            other = (slot0 + 1) % 128
            o.send(mido.Message('program_change', channel=0, program=other))
            time.sleep(0.3)
            sel = rb.current_preset(o, i, ident)
            edit = rb.read_edit_buffer(o, i, ident)
            stored = dx7.vmem_to_vced(rb.read_preset(o, i, other)[0])
            same = edit[:155] == stored
            res['preset'] = {'selected': other, 'reported': sel, 'edit_equals_stored': same, 'switches': edit[155]}
            ok &= sel == other and same
            print(f'preset: program change to {other + 1} -> unit reports {sel + 1}; edit buffer equals the stored preset: '
                  f'{same}; operator switches {edit[155]:06b}')

            if search:
                t = time.perf_counter()
                hits = rb.find_edit_buffer(o, i)
                res['search'] = {'found': [hex(h) for h in hits], 'seconds': round(time.perf_counter() - t, 1)}
                ok &= hits == [rb.EDIT_ADDRS[ident['version']][0]]
                print(f"search: found {res['search']['found']} in {res['search']['seconds']} s "
                      f"(listed: {rb.EDIT_ADDRS[ident['version']][0]:#x})")
        finally:
            o.send(mido.Message('program_change', channel=0, program=slot0))
            time.sleep(0.3)
            print(f'selected preset {rb.current_preset(o, i, ident) + 1} again (was {slot0 + 1})')
    OUT.mkdir(exist_ok=True)
    (OUT / 'readback.json').write_text(json.dumps(res, indent=1))
    print('PASS' if ok else 'FAIL')
    sys.exit(0 if ok else 1)


if __name__ == '__main__':
    main('--search' in sys.argv)
