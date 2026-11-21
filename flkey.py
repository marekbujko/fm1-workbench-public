"""Play the FM-1 from a Novation FLkey (or another MIDI keyboard) plugged into the same computer.

Both are USB devices, so the computer has to pass the keyboard on. This passes on:

  keys, pads      notes from any channel, on the FM-1's MIDI channel. A note-on with velocity 0 becomes a real
                  note-off (the workbench never ends a note the other way, FINDINGS.md)
  wheels, pedal   pitch bend, mod wheel (CC 1), sustain (CC 64), channel aftertouch, program changes
  knobs 1-8       the FLkey's Custom pot mode sends CC 21-28; each becomes the controller KNOBS names:
                    voice   brightness, feedback, attack, decay, sustain, release, LFO speed, LFO pitch depth
                            (FM-1+VA's controllers on the MIDI channel; M-VAVE's firmware has none)
                    fx      filter cutoff and resonance, reverb decay and mix, delay rate and mix, chorus mix,
                            phaser mix (Effect channel, either firmware); a knob switches its effect on

and nothing else. FM-1+VA reads CC 85-119 on its MIDI channel as its own knobs and buttons (REC, PLAY, and Erase
Preset behind EDIT), CC 24-31 and 52-57 as Virtual Analog settings, and a voice dump overwrites a stored preset,
so a controller the keyboard happens to send must not reach the unit as it is.

With --speech the pads speak instead: each says a phrase from a bank in speech_banks.json, and two of the FLkey's
buttons (BANK_BUTTONS) step through the banks. The phrases are compiled when this starts by the workbench's speech engine
(app/speech.js, run in Node as speech/web_speak.cjs does). A phrase is a voice per 20 ms, so it takes the unit over:
the keys and the pedal wait while it plays, and on FM-1+VA the voice the unit held is read first and sent back
after. A pad pressed during a phrase replaces it. Which pad sends what is asked once (--learn-pads asks again) and
kept in .flkey.local.json, which is git-ignored: it belongs to the keyboard, not to the phrases.

The workbench's engines keep the unit's transpose neutral and shift the notes they send, so a library voice with
a transpose (half of them, mostly an octave down) plays that much off from a keyboard: --transpose -12, or the
FLkey's Octave buttons. In FL Studio with the FM-1 Controller plugin on the selected channel the keyboard already
plays the unit; running this as well would play every note twice.

    python flkey.py                      # until Ctrl-C
    python flkey.py --speech             # the pads say the phrases of speech_banks.json
    python flkey.py --knobs fx           # the knobs on the effects
    python flkey.py --monitor            # also print what the keyboard sends and what becomes of it
    python flkey.py --from Launchkey     # another keyboard, by part of its port name
"""
import argparse, json, pathlib, queue, signal, subprocess, tempfile, threading, time

import mido

import fm1, fm1_readback as rb

ROOT = pathlib.Path(__file__).resolve().parent
BANKS = ROOT / 'speech_banks.json'
LOCAL = ROOT / '.flkey.local.json'              # {"pads": [[channel, note], ...]} as learn_pads found them

CH, FX_CH = 0, 1                 # the FM-1's MIDI and Effect channels as it ships (1 and 2)
KNOB_CCS = list(range(21, 29))   # the FLkey's eight pots in Custom mode, left to right
PASS_CCS = (1, 64)               # mod wheel, sustain pedal
# one FLkey button was seen to send CC 107 on channel 16; 106 is taken to be its neighbour. "bank_buttons" in the
# banks file replaces these.
BANK_BUTTONS = {'channel': 16, 'previous': 106, 'next': 107}

# knob -> (name, channel, controller, highest value); the knob's 0-127 is scaled to 0..highest
KNOBS = {
    'voice': [('brightness', CH, 74, 127), ('feedback', CH, 71, 127), ('attack', CH, 73, 127), ('decay', CH, 75, 127),
              ('sustain', CH, 70, 127), ('release', CH, 72, 127), ('LFO speed', CH, 76, 127),
              ('LFO pitch depth', CH, 77, 127)],
    'fx': [('filter cutoff', FX_CH, 2, 107), ('filter resonance', FX_CH, 3, 10), ('reverb decay', FX_CH, 6, 100),
           ('reverb mix', FX_CH, 7, 100), ('delay rate', FX_CH, 10, 100), ('delay mix', FX_CH, 11, 100),
           ('chorus mix', FX_CH, 19, 100), ('phaser mix', FX_CH, 23, 100)],
}
# a phrase's settings as the workbench's Speech tab opens with them; a bank or a phrase may set character, pitch, speed
SPEECH = dict(tone='grammar', base=45, speed=1, accent=3, bright=54, design='fixedfm', smooth='soft', diph='sweep',
              diphEdge=0.15, ch=CH, fxCh=FX_CH)


class Bridge:
    """Turns what the keyboard sends into what the FM-1 gets. No ports here, so it can be checked without either."""

    def __init__(self, knobs='voice', transpose=0, pads=(), buttons=None):
        self.knobs, self.transpose = KNOBS[knobs], transpose
        self.held = {}           # (channel, note) as played -> every outstanding key sent to the FM-1
        self.fx_on = set()       # effects a knob has switched on (by their on/off controller)
        self.pads = {}           # (channel, note) -> pad, for the pads that speak; two pads with one note are the first
        for n, p in enumerate(pads):
            self.pads.setdefault(tuple(p), n)
        self.buttons = buttons or {}        # (channel, controller) -> bank step
        self.speaking = False    # a phrase has the unit: keys, pedal and program changes wait
        self.pedal = 0

    def pad(self, m):
        """What a message means to the pads that speak: ('pad', n) for a press, ('bank', step) for a bank button,
        ('', None) for the rest of theirs (releases, their aftertouch), None for a message that is not theirs."""
        if m.type in ('note_on', 'note_off', 'polytouch') and (m.channel, m.note) in self.pads:
            return ('pad', self.pads[(m.channel, m.note)]) if m.type == 'note_on' and m.velocity > 0 else ('', None)
        if m.type == 'control_change' and (m.channel, m.control) in self.buttons:
            return ('bank', self.buttons[(m.channel, m.control)]) if m.value >= 64 else ('', None)
        return None

    def translate(self, m):
        """One message from the keyboard -> the messages for the FM-1; an empty list for what is not passed on."""
        if m.type == 'control_change' and m.control == 64:
            self.pedal = m.value
        if self.speaking and (m.type == 'program_change' or m.type == 'note_on' and m.velocity > 0
                              or m.type == 'control_change' and m.control == 64):
            return []
        if m.type == 'note_on' and m.velocity > 0:
            key = m.note + self.transpose
            if not 0 <= key <= 127:
                return []
            self.held.setdefault((m.channel, m.note), []).append(key)
            return [mido.Message('note_on', channel=CH, note=key, velocity=m.velocity)]
        if m.type in ('note_on', 'note_off'):
            source = (m.channel, m.note)
            keys = self.held.get(source)
            if not keys:
                return []
            key = keys.pop(0)
            if not keys:
                del self.held[source]
            return [mido.Message('note_off', channel=CH, note=key)]
        if m.type == 'pitchwheel':
            return [mido.Message('pitchwheel', channel=CH, pitch=m.pitch)]
        if m.type == 'aftertouch':
            return [mido.Message('aftertouch', channel=CH, value=m.value)]
        if m.type == 'program_change':
            return [mido.Message('program_change', channel=CH, program=m.program)]
        if m.type == 'control_change' and m.control in PASS_CCS:
            return [mido.Message('control_change', channel=CH, control=m.control, value=m.value)]
        if m.type == 'control_change' and m.control in KNOB_CCS:
            _, ch, cc, top = self.knobs[KNOB_CCS.index(m.control)]
            out = []
            if ch == FX_CH and cc - cc % 4 not in self.fx_on:      # each effect's four controllers start at its switch
                self.fx_on.add(cc - cc % 4)
                out.append(mido.Message('control_change', channel=FX_CH, control=cc - cc % 4, value=1))
            return out + [mido.Message('control_change', channel=ch, control=cc, value=round(m.value * top / 127))]
        return []

    def hush(self):
        """A phrase is about to take the unit: what ends the keys' notes and lifts the pedal first. Every phrase sets
        the transpose, and a transpose that changes under a held note leaves it hanging (FINDINGS.md)."""
        out = self.release_keys()
        self.speaking = True
        return out + ([mido.Message('control_change', channel=CH, control=64, value=0)] if self.pedal else [])

    def resume(self):
        """The phrases are over: the pedal again, if a foot is still on it."""
        self.speaking = False
        return [mido.Message('control_change', channel=CH, control=64, value=self.pedal)] if self.pedal else []

    def release(self):
        """What lets go of everything this bridge started: its notes, the pedal, the bend, the mod wheel."""
        out = self.release_keys()
        return out + [mido.Message('control_change', channel=CH, control=64, value=0),
                      mido.Message('control_change', channel=CH, control=1, value=0),
                      mido.Message('pitchwheel', channel=CH, pitch=0)]

    def release_keys(self):
        """Every forwarded note-on needs its own note-off, even when several sources share a key."""
        out = [mido.Message('note_off', channel=CH, note=k)
               for k in sorted(k for keys in self.held.values() for k in keys)]
        self.held.clear()
        return out


def phrase_messages(events):
    """The speech engine's events [{t (ms), b (bytes)}] as [(seconds, message)], the first at 0. Only what a phrase
    is made of gets through: single parameter changes, notes, the Effect channel's controllers. Never a dump."""
    out = []
    for e in events:
        b = e['b']
        if b[0] == 0xF0:
            if len(b) != 7 or b[1] != 0x43 or b[2] & 0xF0 != 0x10:
                raise ValueError(f'a phrase may only hold single parameter changes, not SysEx {bytes(b[:6]).hex(" ")}')
            m = mido.Message('sysex', data=b[1:-1])
        else:
            m = mido.Message.from_bytes(b)
            if m.type not in ('note_on', 'note_off') and not (m.type == 'control_change' and m.channel == FX_CH and m.control < 24):
                raise ValueError(f'a phrase may not hold {m}')
        out.append((e['t'] / 1000, m))
    return [(t - out[0][0], m) for t, m in out]     # an empty list stays one


def load_banks(path=BANKS):
    """speech_banks.json -> its contents, every phrase as {'text', 'character', 'pitch', 'speed'} or None (a silent pad)."""
    spec = json.loads(pathlib.Path(path).read_text())
    for bank in spec['banks']:
        base = {'character': bank.get('character', 'natural'), 'pitch': bank.get('pitch', SPEECH['base']), 'speed': bank.get('speed', 100)}
        bank['phrases'] = [None if not p else {**base, **(p if isinstance(p, dict) else {'text': p})} for p in bank['phrases']]
    return spec


def compile_banks(banks, say=print):
    """Give every phrase its messages ('events', (seconds, message) pairs) and its length ('seconds'): one run of
    Node over the workbench's own speech engine, as speech/web_speak.cjs does for the speech tests."""
    phrases = [p for bank in banks for p in bank['phrases'] if p]
    with tempfile.TemporaryDirectory() as tmp:
        jobs = [{'text': p['text'], 'character': p['character'], 'events': f'{tmp}/{n}.json',
                 'opts': {**SPEECH, 'base': p['pitch'], 'speed': p['speed'] / 100}} for n, p in enumerate(phrases)]
        try:
            r = subprocess.run(['node', str(ROOT / 'speech' / 'web_speak.cjs'), json.dumps(jobs)], capture_output=True, text=True)
        except FileNotFoundError:
            raise SystemExit('The phrases are compiled by Node (https://nodejs.org), which was not found.')
        if r.returncode:
            raise SystemExit('The speech engine failed:\n' + r.stderr.strip()[-800:])
        for p, job, info in zip(phrases, jobs, json.loads(r.stdout)):
            p['events'] = phrase_messages(json.loads(pathlib.Path(job['events']).read_text()))
            p['seconds'] = p['events'][-1][0] if p['events'] else 0
            for note in info['lint']:
                if note['k'] == 'guess':
                    say(f"  {p['text']!r}: {note['m']}")
    return banks


def param(p, v):
    return mido.Message('sysex', data=[0x43, 0x10 | CH, (p >> 7) & 3, p & 127, v & 127])


class Speaker:
    """Says the pads' phrases on the unit, from a thread of its own. `read` returns the unit's edit buffer (FM-1+VA),
    or is None when the unit cannot be read; the voice it returned before the first phrase goes back after the last."""

    def __init__(self, banks, out, bridge, read=None, say=print):
        self.banks, self.out, self.bridge, self.read, self.say = banks, out, bridge, read, say
        self.bank, self.saved = 0, None
        self.lock = threading.Lock()                # one sender at a time: this thread and the keyboard's
        self.jobs = queue.Queue()                   # phrases asked for; None ends the thread
        self.thread = threading.Thread(target=self.run, daemon=True)
        self.thread.start()

    def press(self, pad):
        bank = self.banks[self.bank]
        phrase = bank['phrases'][pad] if pad < len(bank['phrases']) else None
        if phrase and phrase['events']:
            self.say(f"pad {pad + 1}: {phrase['text']}")
            self.jobs.put(phrase['events'])

    def step(self, by):
        self.bank = (self.bank + by) % len(self.banks)
        self.say(f"bank {self.bank + 1} of {len(self.banks)}: {self.banks[self.bank]['name']}")

    def run(self):
        while (events := self.jobs.get()) is not None:
            self.begin()
            self.play(events)
            if self.jobs.empty():
                self.end()
        if self.bridge.speaking:
            self.end()

    def begin(self):
        with self.lock:
            if self.bridge.speaking:                # a pad during a phrase: the unit is already taken
                return
            if self.read:
                try:
                    self.saved = self.read()
                except rb.ReadbackError as e:
                    self.read = None
                    self.say(f"the unit's voice could not be read ({e}): it will not be put back after a phrase")
            for m in self.bridge.hush():
                self.out.send(m)

    def play(self, events):
        """Send the phrase on time. Returns early when another phrase (or the end) is asked for, after ending the
        notes that sound and sending what the phrase had left for the effects (it switches off the ones it used)."""
        t0, down = time.perf_counter(), {}          # key -> note-ons without their note-off yet
        for n, (t, m) in enumerate(events):
            while (wait := t0 + t - time.perf_counter()) > 0 and self.jobs.empty():
                if wait > 0.003:                    # the last 2 ms are spun: the notes of a vowel are phase-aligned
                    time.sleep(min(wait - 0.002, 0.005))
            if not self.jobs.empty():
                with self.lock:
                    for key in sorted(down):        # a vowel's notes overlap: a key can be down twice, and
                        for _ in range(down[key]):  # each note-off ends one of them
                            self.out.send(mido.Message('note_off', channel=CH, note=key))
                    for _, rest in events[n:]:
                        if rest.type == 'control_change':
                            self.out.send(rest)
                return
            with self.lock:
                self.out.send(m)
            if m.type in ('note_on', 'note_off'):
                down[m.note] = max(0, down.get(m.note, 0) + (1 if m.type == 'note_on' else -1))

    def end(self):
        with self.lock:
            if self.saved is not None:              # sounding notes keep their voice, so the tail is not disturbed
                for p in range(156):
                    self.out.send(param(p, self.saved[p]))
                self.saved = None
            for m in self.bridge.resume():
                self.out.send(m)

    def close(self):
        self.jobs.put(None)
        self.thread.join(3)


def keyboard_port(part=None):
    """The keyboard's input port: the one whose name contains `part`, or the FLkey's MIDI port. The FLkey's second
    port (DAW) is FL Studio's control surface and is left alone."""
    names = [n for n in mido.get_input_names() if 'FM-1' not in n]      # never the unit's own keys back into it
    if part:
        return next((n for n in names if part.lower() in n.lower()), None)
    return next((n for n in names if 'flkey' in n.lower() and 'daw' not in n.lower() and 'MIDIIN2' not in n), None)


def learn_pads(keyboard, count=16, say=print):
    """Ask for every pad once, in order -> [[channel 1-16, note], ...]. Nothing is sent to the FM-1 meanwhile."""
    say(f'Which pad sends what? Press the {count} pads one at a time: the top row from left to right, then the bottom row.')
    pads = []
    with mido.open_input(keyboard) as port:
        while len(pads) < count:
            for m in port.iter_pending():
                if m.type == 'note_on' and m.velocity > 0 and len(pads) < count:
                    pads.append([m.channel + 1, m.note])
                    same = pads.index(pads[-1]) + 1
                    say(f'  pad {len(pads)}: channel {m.channel + 1}, note {m.note}'
                        + (f' - the same as pad {same}: it will say what pad {same} says' if same < len(pads) else ''))
            time.sleep(0.005)
    return pads


def connect(keyboard, out, bridge, monitor=False, say=print, speaker=None):
    """Open the keyboard and pass what it sends through `bridge` to `out`. Returns the input port: close it to stop."""
    lock, dropped = speaker.lock if speaker else threading.Lock(), set()

    def on_message(m):
        if m.type in ('clock', 'active_sensing'):
            return
        act = bridge.pad(m) if speaker else None
        if act:
            if act[0] == 'pad':
                speaker.press(act[1])
            elif act[0] == 'bank':
                speaker.step(act[1])
            if monitor:
                say(f'{str(m):58s} -> ' + {'pad': f'pad {(act[1] or 0) + 1}', 'bank': 'bank button'}.get(act[0], 'the pads, not passed on'))
            return
        with lock:
            sent = bridge.translate(m)
            for s in sent:
                out.send(s)
        if monitor:
            say(f'{str(m):58s} -> ' + ('; '.join(str(s) for s in sent) or 'not passed on'))
        elif not sent and m.type not in ('note_on', 'note_off') and not bridge.speaking:
            kind = f'CC {m.control}' if m.type == 'control_change' else m.type.replace('_', ' ')
            if kind not in dropped:
                dropped.add(kind)
                say(f'not passed on: {kind} (--monitor shows every message)')
    return mido.open_input(keyboard, callback=on_message)


def main():
    ap = argparse.ArgumentParser(description='Play the FM-1 from an FLkey or another MIDI keyboard.')
    ap.add_argument('--from', dest='source', metavar='NAME', help='part of the keyboard port name (default: the FLkey)')
    ap.add_argument('--knobs', choices=sorted(KNOBS), help='what the eight knobs control (default: voice on FM-1+VA, else fx)')
    ap.add_argument('--transpose', type=int, default=0, metavar='N', help='shift the notes by N semitones')
    ap.add_argument('--speech', nargs='?', const=BANKS, type=pathlib.Path, metavar='FILE',
                    help=f'the pads say the phrases of a banks file (default: {BANKS.name})')
    ap.add_argument('--learn-pads', action='store_true', help='--speech, and ask again which pad sends what')
    ap.add_argument('--monitor', action='store_true', help='print every message from the keyboard and what was sent')
    a = ap.parse_args()

    keyboard = keyboard_port(a.source)
    if not keyboard:
        raise SystemExit(f"No {'port named ' + repr(a.source) if a.source else 'FLkey'} among the MIDI inputs: "
                         + ', '.join(mido.get_input_names()))
    spec = None
    if a.speech or a.learn_pads:
        path = a.speech or BANKS
        spec = load_banks(path)
        local = json.loads(LOCAL.read_text()) if LOCAL.is_file() else {}
        if a.learn_pads or not local.get('pads'):
            try:
                local['pads'] = learn_pads(keyboard)
            except KeyboardInterrupt:
                raise SystemExit('\nstopped; no pads kept')
            LOCAL.write_text(json.dumps(local, indent=1) + '\n')
            print(f'kept in {LOCAL.name}; --learn-pads asks again')
        spec['pads'] = local['pads']
        print(f"compiling {sum(1 for b in spec['banks'] for p in b['phrases'] if p)} phrases ...")
        compile_banks(spec['banks'])

    with fm1.out_port() as out:
        try:
            inp = fm1.in_port()
        except Exception:
            inp = None                              # no answer to be had: another program holds the unit's MIDI input
        ident = rb.identify(out, inp) if inp else None
        layout = a.knobs or ('voice' if ident and ident['va'] else 'fx')
        buttons = {**BANK_BUTTONS, **spec.get('bank_buttons', {})} if spec else {}
        bridge = Bridge(layout, a.transpose, [(c - 1, n) for c, n in spec['pads']] if spec else (),
                        {(buttons['channel'] - 1, buttons['previous']): -1, (buttons['channel'] - 1, buttons['next']): 1} if spec else None)
        print(f"{keyboard} -> {fm1.MIDI_OUT} ({ident['name'] if ident else 'firmware did not answer'})")
        print(f'knobs ({layout}): ' + ', '.join(f'{i + 1} {k[0]}' for i, k in enumerate(bridge.knobs)))
        if layout == 'voice' and not (ident and ident['va']):
            print("these are FM-1+VA's controllers; on M-VAVE's firmware use --knobs fx")
        speaker = None
        if spec:
            can_read = bool(ident and ident['va'])
            speaker = Speaker(spec['banks'], out, bridge, (lambda: rb.read_edit_buffer(out, inp, ident)) if can_read else None)
            print(f"pads: bank 1 of {len(spec['banks'])}, {spec['banks'][0]['name']}; CC {buttons['previous']} and {buttons['next']} "
                  f"on channel {buttons['channel']} step through the banks")
            if not can_read:
                print("this firmware cannot be read back: after a phrase the unit keeps the phrase's last voice until a preset is selected")
        print('Ctrl-C to stop.')

        def stop(*_):
            raise KeyboardInterrupt
        for s in ('SIGTERM', 'SIGHUP'):
            if hasattr(signal, s):
                signal.signal(getattr(signal, s), stop)
        port = connect(keyboard, out, bridge, a.monitor, speaker=speaker)
        try:
            while True:
                time.sleep(1)
        except KeyboardInterrupt:
            pass
        finally:
            port.close()
            if speaker:
                speaker.close()
            for m in bridge.release():
                out.send(m)
            if inp:
                inp.close()
            print('\nstopped: notes released, pedal up, bend centred, mod wheel 0')


if __name__ == '__main__':
    main()
