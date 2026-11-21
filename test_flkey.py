"""Check of flkey.py, which plays the FM-1 from an FLkey or another MIDI keyboard.

  rules      what the bridge passes on, what it makes of the knobs and what it drops; which port it takes for the
             keyboard. No hardware.
  speech     the pads that speak, without hardware: which messages are a pad's or a bank button's; what waits while
             a phrase has the unit; what a phrase may hold; the banks file; a phrase compiled by the speech engine
             (needs Node); the speaker's order of things, played into a list: a phrase, a phrase cut by another,
             the voice sent back once at the end
  hardware   (--hw, FM-1+VA) a keyboard that is not there: a virtual MIDI port, connected to the unit by
             flkey.connect and played while the unit's USB audio is recorded and its edit buffer read back
    notes      a key, a pad on channel 10 and a note ended by a note-on with velocity 0 sound at their pitch and stop
    wheel      the pitch wheel bends a held note
    knobs      feedback, LFO speed and LFO pitch depth arrive in the edit buffer; brightness sets the modulator's
               level, also after 257 values a millisecond apart; attack, sustain and release shape the note
    fx         the effects layout: a knob switches its effect on, and the cutoff knob takes the top off the sound
    dropped    CC 85-119, Virtual Analog controllers, SysEx and polyphonic aftertouch from the keyboard do not reach
               the unit
    release    what the bridge sends when it stops ends a note the pedal holds
    learn      the pads are asked for in order
    speech     a pad says its phrase over a held key, on a voice with a transpose: the key ends, the phrase lasts as
               long as planned and its loudness follows the Software FM-1's render of the same phrase, a key pressed
               meanwhile stays silent, the unit holds its voice again afterwards and a key plays it; a phrase cut by
               another pad, by a bank's phrase and by stopping leaves nothing sounding

Parameter changes, notes and controllers only, never a dump. The selected preset is selected again at the end, which
drops the test voice and puts the preset's effects back.

    python test_flkey.py            # rules
    python test_flkey.py --hw       # rules and hardware -> dumps/flkey.json
"""
import json, pathlib, shutil, subprocess, sys, tempfile, threading, time, wave
import numpy as np, mido
import dx7, flkey, fm1_readback as rb
from flkey import CH, FX_CH

OUT = pathlib.Path(__file__).resolve().parent / 'dumps'
res, ok = {}, True


def check(label, good, detail=''):
    global ok
    ok &= bool(good)
    res[label] = {'ok': bool(good), 'detail': str(detail)}
    print(f"{'ok  ' if good else 'FAIL'} {label}" + (f': {detail}' if detail != '' else ''))


def M(*a, **kw):
    return mido.Message(*a, **kw)


def rules():
    b = flkey.Bridge()
    check('a key', b.translate(M('note_on', note=60, velocity=100)) == [M('note_on', channel=CH, note=60, velocity=100)]
          and b.translate(M('note_off', note=60)) == [M('note_off', channel=CH, note=60)])
    check('a pad on channel 10 plays on the MIDI channel',
          b.translate(M('note_on', channel=9, note=36, velocity=90)) == [M('note_on', channel=CH, note=36, velocity=90)])
    check('note-on with velocity 0 becomes a note-off',
          b.translate(M('note_on', channel=9, note=36, velocity=0)) == [M('note_off', channel=CH, note=36)])
    check('a note-off for a key that is not down is dropped', b.translate(M('note_off', note=61)) == [])
    t = flkey.Bridge(transpose=-12)
    check('transpose', t.translate(M('note_on', note=60, velocity=1)) == [M('note_on', channel=CH, note=48, velocity=1)]
          and t.translate(M('note_off', note=60)) == [M('note_off', channel=CH, note=48)]
          and t.translate(M('note_on', note=5, velocity=1)) == [] and t.translate(M('note_off', note=5)) == [])
    same = [M('pitchwheel', channel=3, pitch=-2000), M('aftertouch', channel=3, value=77), M('program_change', channel=3, program=9),
            M('control_change', channel=3, control=1, value=5), M('control_change', channel=3, control=64, value=127)]
    check('wheels, pedal, aftertouch and program change go to the MIDI channel',
          all(b.translate(m) == [m.copy(channel=CH)] for m in same))
    got = [b.translate(M('control_change', control=c, value=127)) for c in flkey.KNOB_CCS]
    check('voice knobs', got == [[M('control_change', channel=CH, control=c, value=127)] for c in (74, 71, 73, 75, 70, 72, 76, 77)])
    f = flkey.Bridge('fx')

    def fx(c, v):
        return [(m.channel, m.control, m.value) for m in f.translate(M('control_change', control=c, value=v))]
    got = [fx(21, 127), fx(21, 0), fx(22, 127), fx(24, 127), fx(23, 64), fx(28, 127)]
    check('fx knobs: scaled, and an effect is switched on by its first knob only', got == [
        [(FX_CH, 0, 1), (FX_CH, 2, 107)], [(FX_CH, 2, 0)], [(FX_CH, 3, 10)], [(FX_CH, 4, 1), (FX_CH, 7, 100)],
        [(FX_CH, 6, 50)], [(FX_CH, 20, 1), (FX_CH, 23, 100)]], got)
    # every controller from every channel, both layouts: only these may ever go to the unit
    allowed = {CH: {1, 64} | {k[2] for k in flkey.KNOBS['voice']}, FX_CH: set(range(24))}
    leaks = []
    for layout in flkey.KNOBS:
        for ch in range(16):
            x = flkey.Bridge(layout)
            for c in range(128):
                for v in (0, 64, 127):
                    out = x.translate(M('control_change', channel=ch, control=c, value=v))
                    leaks += [(layout, ch, c, m) for m in out if m.type != 'control_change' or m.control not in allowed[m.channel]]
                    if c not in flkey.KNOB_CCS and c not in flkey.PASS_CCS and out:
                        leaks.append((layout, ch, c, out))
    check("no other controller gets through (CC 85-119 are FM-1+VA's own buttons)", not leaks, leaks[:3])
    other = [M('sysex', data=[0x43, 0x00, 0x00, 0x01, 0x1B]), M('polytouch', note=60, value=9), M('songpos', pos=1), M('start'),
             M('stop'), M('clock')]
    check('SysEx, polyphonic aftertouch and transport are dropped', all(b.translate(m) == [] for m in other))
    h = flkey.Bridge()
    for n in (60, 64):
        h.translate(M('note_on', note=n, velocity=100))
    check('release() lets go of the held notes, the pedal, the mod wheel and the bend', h.release() == [
        M('note_off', channel=CH, note=60), M('note_off', channel=CH, note=64), M('control_change', channel=CH, control=64, value=0),
        M('control_change', channel=CH, control=1, value=0), M('pitchwheel', channel=CH, pitch=0)] and not h.held)

    shared = flkey.Bridge()
    for channel in (0, 9):
        shared.translate(M('note_on', channel=channel, note=60, velocity=100))
    stopped = shared.release()
    check('release() ends both voices when source channels share a hardware key',
          stopped[:2] == [M('note_off', channel=CH, note=60)] * 2 and not shared.held
          and shared.translate(M('note_off', channel=9, note=60)) == [])

    repeated = flkey.Bridge()
    for _ in range(3):
        repeated.translate(M('note_on', note=60, velocity=100))
    first_off = repeated.translate(M('note_off', note=60))
    hushed = repeated.hush()
    check('speech hush ends every remaining repeated note-on after one ordinary release',
          first_off == [M('note_off', channel=CH, note=60)]
          and hushed == [M('note_off', channel=CH, note=60)] * 2
          and repeated.speaking and not repeated.held)

    names, real = None, mido.get_input_names
    mido.get_input_names = lambda: names
    try:
        names = ['IAC Driver Bus 1', 'FLkey 37 FLkey DAW Out', 'FLkey 37 FLkey MIDI Out', 'FM-1']
        a = flkey.keyboard_port()
        names = ['MIDIIN2 (FLkey 37 MIDI) 2', 'FLkey 37 MIDI 1', 'FM-1 Midi 0']
        w = flkey.keyboard_port()
        check("the keyboard is the FLkey's MIDI port, not its DAW port, and never the FM-1",
              (a, w, flkey.keyboard_port('fm-1'), flkey.keyboard_port('midiin2')) ==
              ('FLkey 37 FLkey MIDI Out', 'FLkey 37 MIDI 1', None, 'MIDIIN2 (FLkey 37 MIDI) 2'))
    finally:
        mido.get_input_names = real


class Recorder:
    """An output port that is a list."""

    def __init__(self):
        self.log = []

    def send(self, m):
        self.log.append(m)


def speech_rules():
    on = lambda n, ch=0, v=100: M('note_on', channel=ch, note=n, velocity=v)
    b = flkey.Bridge(pads=[(0, 50), (0, 51), (0, 50)], buttons={(15, 106): -1, (15, 107): 1})
    got = [b.pad(m) for m in (on(50), on(51), on(50, v=0), M('note_off', note=51), M('polytouch', note=50, value=9),
                              on(50, ch=2), on(52), M('polytouch', note=52, value=9))]
    check('pads: a press, a release, their aftertouch; a key with a pad\'s note on another channel is a key',
          got == [('pad', 0), ('pad', 1), ('', None), ('', None), ('', None), None, None, None])
    got = [b.pad(M('control_change', channel=c, control=n, value=v)) for c, n, v in ((15, 107, 127), (15, 107, 0), (15, 106, 127), (0, 107, 127), (15, 21, 127))]
    check('pads: the bank buttons, pressed and let go; other controllers are not theirs',
          got == [('bank', 1), ('', None), ('bank', -1), None, None])

    b.translate(on(60, ch=2))
    b.translate(M('control_change', control=64, value=127))
    hush = b.hush()
    check('speaking: first the held keys end and the pedal lifts',
          hush == [M('note_off', channel=CH, note=60), M('control_change', channel=CH, control=64, value=0)] and b.speaking)
    quiet = [b.translate(m) for m in (on(62, ch=2), M('note_off', channel=2, note=60), M('program_change', program=3),
                                      M('control_change', control=64, value=0), M('control_change', control=64, value=90))]
    check('speaking: keys, the pedal and program changes wait', quiet == [[]] * 5)
    check('speaking: the wheels and the knobs do not', b.translate(M('pitchwheel', pitch=100)) == [M('pitchwheel', channel=CH, pitch=100)]
          and b.translate(M('control_change', control=21, value=1)) == [M('control_change', channel=CH, control=74, value=1)])
    back = b.resume()
    check('speaking: afterwards the pedal is down again if a foot is on it, and keys play',
          back == [M('control_change', channel=CH, control=64, value=90)] and not b.speaking and b.translate(on(62, ch=2)) != [])

    ev = flkey.phrase_messages([{'t': 45, 'b': [0xF0, 0x43, 0x10, 0x01, 0x10, 24, 0xF7]}, {'t': 70.5, 'b': [0x90, 57, 110]},
                                {'t': 110.5, 'b': [0x80, 57, 0]}, {'t': 500, 'b': [0xB1, 4, 0]}])
    check('phrases: parameter changes, notes and effect controllers, the first at 0 s',
          [m for _, m in ev] == [flkey.param(144, 24), M('note_on', note=57, velocity=110), M('note_off', note=57, velocity=0),
                                 M('control_change', channel=FX_CH, control=4, value=0)]
          and [round(t, 4) for t, _ in ev] == [0, 0.0255, 0.0655, 0.455])
    refused = 0
    for bad in ([0xF0, 0x43, 0x00, 0x00, 0x01, 0x1B, 0, 0xF7], [0xF0, 0x43, 0x00, 0x7D, 0x04, 0, 0xF7], [0xB0, 105, 127],
                [0xB1, 24, 1], [0xC0, 5], [0xF0, 0x00, 0x32, 0x45, 0, 0, 0xF7]):
        try:
            flkey.phrase_messages([{'t': 0, 'b': bad}])
        except ValueError:
            refused += 1
    check('phrases: a dump, a write message, other controllers and program changes are refused', refused == 6, f'{refused} of 6')

    with tempfile.TemporaryDirectory() as tmp:
        path = pathlib.Path(tmp) / 'banks.json'
        path.write_text(json.dumps({'banks': [{'name': 'A', 'character': 'robot', 'pitch': 50, 'phrases': [
            'Hello world.', None, {'text': 'Goodbye.', 'character': 'giant', 'speed': 80}]}, {'name': 'B', 'phrases': ['Yes.']}]}))
        spec = flkey.load_banks(path)
        got = [spec['banks'][0]['phrases'], spec['banks'][1]['phrases']]
        check('banks: a phrase takes its bank\'s character, pitch and speed unless it has its own; null is a silent pad', got == [
            [{'character': 'robot', 'pitch': 50, 'speed': 100, 'text': 'Hello world.'}, None,
             {'character': 'giant', 'pitch': 50, 'speed': 80, 'text': 'Goodbye.'}],
            [{'character': 'natural', 'pitch': 45, 'speed': 100, 'text': 'Yes.'}]])
        if shutil.which('node'):
            flkey.compile_banks(spec['banks'], say=lambda s: None)
            p = spec['banks'][0]['phrases'][0]
            kinds = {m.type for _, m in p['events']}
            ons = sum(m.type == 'note_on' for _, m in p['events'])
            check('banks: the speech engine compiles a phrase', kinds == {'sysex', 'note_on', 'note_off'} and ons > 20
                  and 0.5 < p['seconds'] < 2 and p['events'][0][0] == 0, f"{ons} notes, {len(p['events'])} messages, {p['seconds']:.2f} s")
        else:
            print('     (no Node: compiling a phrase not checked)')
    shipped = flkey.load_banks()
    check('banks: speech_banks.json has banks of 16 phrases', len(shipped['banks']) >= 1
          and all(len(k['phrases']) == 16 and k['name'] for k in shipped['banks']), [k['name'] for k in shipped['banks']])

    # the speaker, sending into a list. Phrase 1 has a key down twice and an effect to switch off at its end.
    fx_on, fx_off = M('control_change', channel=FX_CH, control=4, value=1), M('control_change', channel=FX_CH, control=4, value=0)
    one = [(0, fx_on), (0, flkey.param(0, 5)), (0.02, on(60)), (0.06, on(60)), (0.30, M('note_off', note=60)),
           (0.34, M('note_off', note=60)), (0.5, fx_off)]
    two = [(0, flkey.param(1, 7)), (0.01, on(62)), (0.05, M('note_off', note=62))]
    voice = [(7 * p) % 100 for p in range(156)]
    restore = [flkey.param(p, voice[p]) for p in range(156)]

    def speaker(bridge, out, said):
        return flkey.Speaker([{'name': 'A', 'phrases': [{'text': 'one', 'events': one}, {'text': 'two', 'events': two}, None]},
                              {'name': 'B', 'phrases': [{'text': 'three', 'events': two}]}], out, bridge, lambda: list(voice), said.append)
    b, out, said = flkey.Bridge(), Recorder(), []
    sp = speaker(b, out, said)
    sp.press(1)
    sp.press(2)                                     # a silent pad
    sp.press(7)                                     # a pad the bank has no phrase for
    time.sleep(0.25)
    done = not b.speaking and out.log == [m for _, m in two] + restore
    sp.close()
    check('speaker: a phrase, then the voice the unit held, and the keys again',
          done and out.log == [m for _, m in two] + restore and said == ['pad 2: two'], f'{len(out.log)} messages')

    b, out, said = flkey.Bridge(), Recorder(), []
    b.translate(on(48, ch=2))
    b.translate(M('control_change', control=64, value=127))
    sp = speaker(b, out, said)
    sp.press(0)
    time.sleep(0.15)                                # both notes of phrase 1 are down
    sp.step(1)
    sp.press(0)
    time.sleep(0.4)
    quiet = b.speaking
    sp.close()
    want = [M('note_off', channel=CH, note=48), M('control_change', channel=CH, control=64, value=0)] + [m for _, m in one[:4]] \
        + [M('note_off', channel=CH, note=60)] * 2 + [fx_off] + [m for _, m in two] + restore \
        + [M('control_change', channel=CH, control=64, value=127)]
    check('speaker: a phrase cut by another pad: its notes end (a key down twice, twice), its effect goes off, the voice '
          'goes back once', out.log == want and not quiet and said == ['pad 1: one', 'bank 2 of 2: B', 'pad 1: three'],
          [str(m) for m in out.log[:8]] if out.log != want else '')
    b, out = flkey.Bridge(), Recorder()
    sp = flkey.Speaker([{'name': 'A', 'phrases': [{'text': 'one', 'events': one}]}], out, b, None, lambda s: None)
    sp.press(0)
    time.sleep(0.15)
    sp.close()
    check('speaker: stopped in a phrase, on a unit that cannot be read: the notes end and nothing is sent back',
          out.log == [m for _, m in one[:4]] + [M('note_off', channel=CH, note=60)] * 2 + [fx_off] and not b.speaking)


class Tap:
    """The FM-1's output port, with a record of what the bridge sent to it."""

    def __init__(self, port):
        self.port, self.log = port, []

    def send(self, m):
        self.log.append(m)
        self.port.send(m)


def load(o, v):
    """Whole voice as parameter changes (never a dump)."""
    d = dx7.vced_list(v) + [63]
    for p in range(156):
        o.send(flkey.param(p, d[p]))
    time.sleep(0.1)


def hardware():
    from fm1 import in_port, out_port, recording, rms_db, seg, pitch_hz, centroid_hz

    with out_port() as o, in_port() as i:
        ident = rb.identify(o, i)
        if not ident or not ident['va']:
            sys.exit('The hardware part needs FM-1+VA.')
        slot0, base = rb.current_preset(o, i, ident), rb.read_edit_buffer(o, i, ident)
        try:
            key = mido.open_output('FLkey test MIDI', virtual=True)      # shows up among the inputs, as a keyboard would
        except NotImplementedError:
            sys.exit('The hardware part needs virtual MIDI ports (macOS, Linux).')
        time.sleep(0.3)
        tap, bridge = Tap(o), flkey.Bridge('voice')
        port = flkey.connect(flkey.keyboard_port('FLkey test'), tap, bridge, say=lambda s: None)
        t0 = 0

        def k(*a, wait=0.03, **kw):
            key.send(M(*a, **kw))
            time.sleep(wait)

        def knob(n, v):
            k('control_change', control=flkey.KNOB_CCS[n - 1], value=v, wait=0.12)

        def note(n=69, on=0.5, tail=0.7, ch=0, vel0=False):
            """Play a note from the keyboard; returns when it started and ended, in seconds of the recording."""
            t = time.time() - t0
            k('note_on', channel=ch, note=n, velocity=100, wait=on)
            t1 = time.time() - t0
            k('note_on', channel=ch, note=n, velocity=0) if vel0 else k('note_off', channel=ch, note=n)
            time.sleep(tail)
            return t, t1

        def level(a, t):
            return float(rms_db(seg(a, t, t + 0.02)))

        try:
            for c in (0, 4, 8):                                                     # filter, reverb, delay off: no tails
                o.send(M('control_change', channel=FX_CH, control=c, value=0))
            # notes and the wheel, on a sine
            load(o, dx7.init_voice('FLKEY SINE', ALG=31, ops={1: dict(OL=99)}))
            with recording(30) as rec:
                t0 = time.time()
                time.sleep(0.3)
                takes = {'a key (A4)': (note(), 440.0), 'a pad on channel 10 (A3)': (note(57, ch=9), 220.0),
                         'a note ended by velocity 0': (note(vel0=True), 440.0)}
                tb = time.time() - t0
                k('note_on', note=69, velocity=100, wait=0.3)
                k('pitchwheel', pitch=4096, wait=0.4)
                k('pitchwheel', pitch=0, wait=0.1)
                k('note_off', note=69, wait=0.4)
            a = rec['audio']
            for label, ((t, t1), hz) in takes.items():
                f, on, off = pitch_hz(seg(a, t + 0.15, t + 0.45)), level(a, t + 0.3), level(a, t1 + 0.4)
                check(f'notes: {label} sounds at its pitch and stops', abs(f - hz) < 1.5 and on > -70 and off < on - 40,
                      f'{f:.1f} Hz, {on:.1f} dBFS, {off:.1f} dBFS 0.4 s after it ended')
            st = 12 * np.log2(pitch_hz(seg(a, tb + 0.45, tb + 0.7)) / pitch_hz(seg(a, tb + 0.05, tb + 0.3)))
            check('wheel: half the upward bend is +6 semitones', abs(st - 6) < 0.1, f'{st:+.2f}')

            # stopping: the bridge lets go of a note the pedal holds
            with recording(10) as rec:
                t0 = time.time()
                time.sleep(0.3)
                k('control_change', control=64, value=127)
                k('note_on', note=69, velocity=100, wait=0.3)
                k('note_off', note=69)
                k('note_on', note=69, velocity=100, wait=0.3)
                k('pitchwheel', pitch=2000, wait=0.3)
                port.close()
                t1 = time.time() - t0
                for m in bridge.release():
                    o.send(m)
                time.sleep(0.6)
            a = rec['audio']
            on, off = level(a, t1 - 0.1), level(a, t1 + 0.5)
            check('release: stopping ends a note the pedal holds', on > -70 and off < on - 40, f'{on:.1f} dBFS, then {off:.1f}')
            bridge = flkey.Bridge('voice')
            port = flkey.connect(flkey.keyboard_port('FLkey test'), tap, bridge, say=lambda s: None)

            # knobs, on a carrier with one modulator and a slow release of its own
            load(o, dx7.init_voice('FLKEY KNOB', ALG=0, ops={1: dict(OL=99, R4=45), 2: dict(OL=80)}))
            for n, v in ((2, 127), (7, 81), (8, 64)):
                knob(n, v)
            k('note_on', note=69, velocity=100)
            for v in list(range(128)) + list(range(127, -1, -1)) + [100]:           # a knob turned fast, on a held note
                key.send(M('control_change', control=flkey.KNOB_CCS[0], value=v))
                time.sleep(0.001)
            k('note_off', note=69, wait=0.3)
            got = rb.read_edit_buffer(o, i, ident)
            v = {n: got[dx7.param_index(None, n)] for n in ('FB', 'LFS', 'LPMD')}
            check('knobs: feedback 127, LFO speed 81, LFO pitch depth 64 are in the edit buffer',
                  v == {'FB': 7, 'LFS': 63, 'LPMD': 50}, v)
            lv = got[dx7.param_index(2, 'OL')], got[dx7.param_index(1, 'OL')]
            check('knobs: brightness at 100 after a fast sweep: modulator level 78, carrier untouched', lv == (78, 99), lv)
            with recording(40) as rec:
                t0 = time.time()
                time.sleep(0.3)
                env = {}
                for label, n, v in (('attack 127', 3, 127), ('attack 0', 3, 0), ('sustain 0', 5, 0), ('sustain 127', 5, 127),
                                    ('release 127', 6, 127), ('release 0', 6, 0)):
                    knob(n, v)
                    env[label] = note()
            a = rec['audio']
            e = {label: (level(a, t + 0.01), level(a, t + 0.4), level(a, t1 + 0.25)) for label, (t, t1) in env.items()}
            check('knobs: attack slows the start of the note', e['attack 127'][0] < e['attack 0'][0] - 20,
                  f"first 30 ms {e['attack 127'][0]:.1f} against {e['attack 0'][0]:.1f} dBFS")
            check('knobs: sustain sets the level the note holds', e['sustain 0'][1] < e['sustain 127'][1] - 10,
                  f"{e['sustain 0'][1]:.1f} against {e['sustain 127'][1]:.1f} dBFS")
            check("knobs: release at 0 cuts the voice's own release short", e['release 0'][2] < e['release 127'][2] - 30,
                  f"0.25 s after the key: {e['release 0'][2]:.1f} against {e['release 127'][2]:.1f} dBFS")

            # the effects layout (the filter's type is set here, directly: no knob has it)
            port.close()
            fx_tap, fx = Tap(o), flkey.Bridge('fx')
            port = flkey.connect(flkey.keyboard_port('FLkey test'), fx_tap, fx, say=lambda s: None)
            o.send(M('control_change', channel=FX_CH, control=1, value=0))
            with recording(20) as rec:
                t0 = time.time()
                time.sleep(0.3)
                cut = {}
                for v in (127, 20):
                    knob(1, v)
                    cut[v] = note()[0]
            a = rec['audio']
            c = {v: (level(a, t + 0.3), centroid_hz(seg(a, t + 0.15, t + 0.45))) for v, t in cut.items()}
            sent = [(m.channel, m.control, m.value) for m in fx_tap.log if m.type == 'control_change']
            check('fx: the cutoff knob switches the filter on once and sets the cutoff',
                  sent == [(FX_CH, 0, 1), (FX_CH, 2, 107), (FX_CH, 2, 17)], sent)
            check('fx: a low cutoff takes the top off the sound', c[20][0] < c[127][0] - 10 and c[20][1] < c[127][1],
                  f'{c[20][0]:.1f} dBFS, centroid {c[20][1]:.0f} Hz, against {c[127][0]:.1f} dBFS, {c[127][1]:.0f} Hz')

            # what must not get through
            before, n = rb.read_edit_buffer(o, i, ident), len(fx_tap.log)
            for c in list(range(85, 120)) + [29, 30, 31] + list(range(52, 59)) + [0, 7, 32, 120, 123]:
                key.send(M('control_change', control=c, value=127))
                time.sleep(0.002)
            k('sysex', data=[0x43, 0x10, 0x00, 0x00, 0x00])                        # a parameter change: operator 6's first rate
            k('polytouch', note=60, value=100, wait=0.3)
            check('dropped: nothing was sent for 50 other controllers, a SysEx and polyphonic aftertouch',
                  len(fx_tap.log) == n, fx_tap.log[n:n + 3])
            check('dropped: the unit has the same voice and preset', rb.read_edit_buffer(o, i, ident) == before
                  and rb.current_preset(o, i, ident) == slot0)

        finally:
            port.close()
            key.close()
            for m in bridge.release():
                o.send(m)
            o.send(M('program_change', channel=CH, program=slot0))
            time.sleep(0.4)
            now = rb.read_edit_buffer(o, i, ident)
            for p in (p for p in range(156) if now[p] != base[p]):                  # edits that were unsaved at the start
                o.send(M('sysex', data=[0x43, 0x10, (p >> 7) & 3, p & 127, base[p]]))
            time.sleep(0.2)
            back = rb.read_edit_buffer(o, i, ident) == base and rb.current_preset(o, i, ident) == slot0
            check(f'the unit is as it was: preset {slot0 + 1} and its voice', back)


def contour(x, sr, hop=0.01):
    """Loudness per 10 ms, in dB under the loudest, cut off 40 dB down."""
    n = int(hop * sr)
    e = np.sqrt((x[:len(x) // n * n].reshape(-1, n) ** 2).mean(axis=1)) + 1e-9
    return np.maximum(20 * np.log10(e / e.max()), -40)


def hardware_speech():
    from fm1 import in_port, out_port, recording, rms_db, seg, pitch_hz, SR
    if not shutil.which('node'):
        sys.exit('The speech part needs Node.')
    with out_port() as o, in_port() as i, tempfile.TemporaryDirectory() as tmp:
        ident = rb.identify(o, i)
        slot0, base = rb.current_preset(o, i, ident), rb.read_edit_buffer(o, i, ident)
        key = mido.open_output('FLkey test MIDI', virtual=True)
        time.sleep(0.3)
        name = flkey.keyboard_port('FLkey test')

        def k(*a, wait=0.03, **kw):
            key.send(M(*a, **kw))
            time.sleep(wait)

        def pad(n, wait):
            """A pad as the FLkey sends it: channel 1, aftertouch, a note-on with velocity 0 at the end."""
            k('note_on', channel=0, note=n, velocity=120)
            k('polytouch', channel=0, note=n, value=80)
            k('note_on', channel=0, note=n, velocity=0, wait=wait)

        def level(a, t, d=0.02):
            return float(rms_db(seg(a, t, t + d)))

        # the pads asked for, the third sending what the first sends
        said = []

        def three():
            time.sleep(0.4)
            for n in (50, 51, 50):
                pad(n, 0.1)
        threading.Thread(target=three, daemon=True).start()
        pads = flkey.learn_pads(name, 3, said.append)
        check('learn: the pads in the order they were pressed, and one that sends what another sends is named',
              pads == [[1, 50], [1, 51], [1, 50]] and 'the same as pad 1' in said[-1], pads)

        path = pathlib.Path(tmp) / 'banks.json'
        path.write_text(json.dumps({'banks': [{'name': 'A', 'phrases': ['Hello world.', 'One, two, three, four.']},
                                              {'name': 'B', 'character': 'robot', 'phrases': ['Goodbye.']}]}))
        banks = flkey.compile_banks(flkey.load_banks(path)['banks'], say=lambda s: None)
        hello = banks[0]['phrases'][0]
        wav = f'{tmp}/hello.wav'                    # the same phrase by the Software FM-1
        subprocess.run(['node', str(flkey.ROOT / 'speech' / 'web_speak.cjs'), json.dumps(
            {'text': hello['text'], 'character': 'natural', 'opts': flkey.SPEECH, 'wav': wav})], check=True, capture_output=True)
        with wave.open(wav) as w:
            soft, soft_sr = np.frombuffer(w.readframes(w.getnframes()), '<i2') / 32768, w.getframerate()

        tap, said = Tap(o), []
        bridge = flkey.Bridge('voice', pads=[(c - 1, n) for c, n in pads], buttons={(15, 106): -1, (15, 107): 1})
        speaker = flkey.Speaker(banks, tap, bridge, lambda: rb.read_edit_buffer(o, i, ident), said.append)
        port = flkey.connect(name, tap, bridge, say=said.append, speaker=speaker)
        try:
            for c in (0, 4, 8):                                                     # filter, reverb, delay off: no tails
                o.send(M('control_change', channel=FX_CH, control=c, value=0))
            # a sine an octave down by its transpose: the voice a phrase must not leave a key hanging on, and must put back
            load(o, dx7.init_voice('FLKEY TRNP', ALG=31, TRNP=12, ops={1: dict(OL=99)}))
            voice = rb.read_edit_buffer(o, i, ident)
            with recording(30) as rec:
                t0 = time.time()
                time.sleep(0.3)
                tk = time.time() - t0
                k('note_on', channel=2, note=69, velocity=100, wait=0.4)            # a key, held
                tp = time.time() - t0
                pad(50, 0.3)
                k('note_on', channel=2, note=100, velocity=100, wait=0.1)           # a key during the phrase
                k('note_on', channel=2, note=100, velocity=0)
                k('note_on', channel=2, note=69, velocity=0)                        # the held key let go
                time.sleep(hello['seconds'] + 0.3)
                te = time.time() - t0
                after, speaking = rb.read_edit_buffer(o, i, ident), bridge.speaking
                ta = time.time() - t0
                k('note_on', channel=2, note=69, velocity=100, wait=0.4)
                k('note_on', channel=2, note=69, velocity=0, wait=0.4)
            a = rec['audio']
            f0, f1 = pitch_hz(seg(a, tk + 0.1, tk + 0.35)), pitch_hz(seg(a, ta + 0.1, ta + 0.35))
            body = seg(a, tp, tp + hello['seconds'] + 0.4)
            loud = np.flatnonzero(contour(body, SR) > -30)
            lasted = (loud[-1] - loud[0] + 1) * 0.01
            check('speech: a pad says its phrase, for as long as planned', abs(lasted - hello['seconds']) < 0.25,
                  f"{lasted:.2f} s of sound, planned {hello['seconds']:.2f} s; said: {said}")
            hw, sw = contour(body, SR), contour(soft, soft_sr)
            r = max(float(np.corrcoef(hw[max(0, d):][:n], sw[max(0, -d):][:n])[0, 1]) for d in range(-15, 16)
                    for n in [min(len(hw) - max(0, d), len(sw) - max(0, -d))])
            check("speech: its loudness follows the Software FM-1's render of the phrase", r > 0.6, f'correlation {r:.2f}')
            check('speech: the key that was held ended, and nothing sounds after the phrase', level(a, te - 0.15, 0.1) < level(a, tk + 0.2) - 40,
                  f'{level(a, te - 0.15, 0.1):.1f} dBFS, the key was at {level(a, tk + 0.2):.1f}')
            check('speech: a key pressed during the phrase stays silent', not any(m.type == 'note_on' and m.note == 100 for m in tap.log))
            check('speech: afterwards the unit holds its voice again, transpose and all', after == voice and not speaking,
                  [dx7.param_name(p) for p in range(156) if after[p] != voice[p]][:8])
            check('speech: and a key plays it as before', abs(f0 - 220) < 1 and abs(f1 - 220) < 1, f'{f0:.1f} Hz before, {f1:.1f} Hz after')

            said.clear()
            with recording(30) as rec:
                t0 = time.time()
                time.sleep(0.3)
                pad(51, 0.4)                                                        # cut by the other pad
                pad(50, hello['seconds'] + 0.5)
                tq = [time.time() - t0]
                k('control_change', channel=15, control=107, value=127)             # the next bank
                k('control_change', channel=15, control=107, value=0)
                pad(50, banks[1]['phrases'][0]['seconds'] + 0.5)
                tq.append(time.time() - t0)
                pad(51, 0.2)                                                        # that bank has one phrase
                k('control_change', channel=15, control=106, value=127)             # back
                pad(51, 0.4)
                port.close()                                                        # stopping in a phrase
                speaker.close()
                for m in bridge.release():
                    o.send(m)
                time.sleep(0.6)
                tq.append(time.time() - t0)
            a = rec['audio']
            lv = [level(a, t - 0.2, 0.15) for t in tq]
            check('speech: a phrase cut by a pad, a phrase of the next bank, and stopping in a phrase leave nothing sounding',
                  max(lv) < -90, ', '.join(f'{x:.0f}' for x in lv) + ' dBFS')
            check('speech: the pads and the bank buttons did what was asked', said == [
                'pad 2: One, two, three, four.', 'pad 1: Hello world.', 'bank 2 of 2: B', 'pad 1: Goodbye.', 'bank 1 of 2: A',
                'pad 2: One, two, three, four.'], said)
            check('speech: stopped in a phrase, the unit still gets its voice back', rb.read_edit_buffer(o, i, ident) == voice
                  and not speaker.thread.is_alive())
        finally:
            port.close()
            speaker.close()
            key.close()
            for n in range(128):
                o.send(M('note_off', channel=CH, note=n))
            o.send(M('program_change', channel=CH, program=slot0))
            time.sleep(0.4)
            now = rb.read_edit_buffer(o, i, ident)
            for p in (p for p in range(156) if now[p] != base[p]):                  # edits that were unsaved at the start
                o.send(flkey.param(p, base[p]))
            time.sleep(0.2)
            back = rb.read_edit_buffer(o, i, ident) == base and rb.current_preset(o, i, ident) == slot0
            check(f'after the speech part the unit is as it was: preset {slot0 + 1} and its voice', back)


if __name__ == '__main__':
    rules()
    speech_rules()
    if '--hw' in sys.argv:
        hardware()
        hardware_speech()
        OUT.mkdir(exist_ok=True)
        (OUT / 'flkey.json').write_text(json.dumps(res, indent=1))
    print('PASS' if ok else 'FAIL')
    sys.exit(0 if ok else 1)
