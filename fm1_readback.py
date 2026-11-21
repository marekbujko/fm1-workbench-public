"""Read the FM-1 back over USB MIDI: its firmware, its stored presets and (FM-1+VA) the voice in its edit buffer.

Everything here only reads. The DX7 dump requests and the Universal identity request get no answer from the FM-1
(FINDINGS.md); these messages do:

  identity   F0 00 32 45 00 00 00 40 7F F7, the updater's handshake. M-VAVE's firmware and FM-1+VA both answer with
             their name ("FM-1_015", "FM-1_093"). Numbers up to 19 are M-VAVE's, 20 and up FM-1+VA.
  preset     F0 43 00 7D 10 <slot> <sum> F7 (FM-1+VA): a stored preset as the 128-byte packed DX7 voice and a 59-byte
             record of its effects and settings.
  memory     F0 43 00 7D 11 <address, 5 x 7 bits> <length, 2 x 7 bits> <sum> F7 (FM-1+VA): up to 256 bytes of RAM. The
             edit buffer (155 voice bytes, then the operator switches) and the number of the selected preset are at
             addresses that depend on the build: EDIT_ADDRS.

The FM-1+VA messages are baud girl's (https://baudgirl.com/work/FM-1+VA), as described by Virtual FM-1
(https://github.com/jbschooley/Virtual-FM-1, sync/Fm1Codec.cpp), which also found the FM-1_093 addresses.

    python fm1_readback.py            # firmware, selected preset, and the voice the unit holds
"""
import time

import mido

IDENTITY_QUERY = [0x00, 0x32, 0x45, 0x00, 0x00, 0x00, 0x40, 0x7F]
LAST_STOCK_VERSION = 19
# FM-1+VA build -> (edit buffer, selected preset byte). 97 has them where 93 does (found again on the unit, 2026-10-10).
EDIT_ADDRS = {93: (0x01C10070, 0x01C0FEFA), 97: (0x01C10070, 0x01C0FEFA)}
ENV_ADDRS = {93: 0x01C10141, 97: 0x01C10141}     # FM-1+VA build -> its envelope: on (0 or 64), attack, decay, sustain, release
RAM = (0x01C00000, 0x01C80000)                   # nothing outside this is ever read
STATUS = ['done', 'refused: a value out of range', 'damaged in transit', 'the sequencer is playing']


class ReadbackError(RuntimeError):
    pass


def unpack7(data):
    """The firmware's 7-bit packing: a bitstream, least significant bit first."""
    out, acc, bits = bytearray(), 0, 0
    for b in data:
        acc |= b << bits
        bits += 7
        while bits >= 8:
            out.append(acc & 0xFF)
            acc >>= 8
            bits -= 8
    return bytes(out)


def ysum(body):
    return sum(b ^ 0xFF for b in body) & 0x7F


def parse_identity(data):
    """SysEx data (without F0/F7) -> {'model', 'version', 'name', 'va'}, or None if it is not an identity reply."""
    d = unpack7(data)
    if len(d) != 34 or d[:3] != b'\x00\x59\x11' or int.from_bytes(d[3:6], 'little') != 27:
        return None
    plain = d[6:31]
    sep = plain.find(b'_')
    if sep < 1 or any(c > 0x7F for c in plain[:sep]):
        return None

    def digits(b):
        n = 0
        while n < len(b) and 0x30 <= b[n] <= 0x39:
            n += 1
        return bytes(b[:n]).decode()
    v = digits(plain[sep + 1:]) or digits(bytes((c + 0x30) & 0xFF for c in d[14:34])[sep + 1:])
    if not v:
        return None
    model, version = plain[:sep].decode('ascii'), int(v)
    return {'model': model, 'version': version, 'name': f'{model}_{version:03d}', 'va': version > LAST_STOCK_VERSION}


def parse_reply(data):
    """An FM-1+VA reply -> (kind, status, arg, payload), or None. kind: 0x50 preset, 0x51 memory."""
    if len(data) < 2 or data[0] != 0x7D:
        return None
    buf = unpack7(data)
    if len(buf) < 10 or buf[0] != 0x7D:
        return None
    n = buf[7] | buf[8] << 8
    if len(buf) < 10 + n:
        raise ReadbackError('reply is short')
    if (~sum(buf[:9 + n])) & 0xFF != buf[9 + n]:
        raise ReadbackError('reply checksum wrong')
    return buf[1], buf[2], int.from_bytes(buf[3:7], 'little'), bytes(buf[9:9 + n])


def ask(out, inp, data, parse, timeout=1.0, tries=3):
    """Send a SysEx and wait for the reply `parse` accepts; None if the unit never answers."""
    for _ in range(tries):
        for _ in inp.iter_pending():
            pass
        out.send(mido.Message('sysex', data=data))
        end = time.perf_counter() + timeout
        while time.perf_counter() < end:
            for m in inp.iter_pending():
                if m.type == 'sysex':
                    got = parse(m.data)
                    if got is not None:
                        return got
            time.sleep(0.001)
    return None


def identify(out, inp):
    """Which firmware the unit runs, or None if it does not answer."""
    return ask(out, inp, IDENTITY_QUERY, parse_identity)


def _request(out, inp, body, kind, arg):
    def parse(data):
        r = parse_reply(data)
        return r if r and r[0] == kind and r[2] == arg else None
    r = ask(out, inp, [0x43, 0x00, 0x7D] + body + [ysum(body)], parse, timeout=1.5)
    if r is None:
        raise ReadbackError('no answer (FM-1+VA only; is another program holding the MIDI input?)')
    if r[1]:
        raise ReadbackError(STATUS[r[1]] if r[1] < len(STATUS) else f'refused (status {r[1]})')
    return r[3]


def read_preset(out, inp, slot):
    """Stored preset 0-127 -> (128-byte packed DX7 voice, 59-byte settings record)."""
    d = _request(out, inp, [0x10, slot & 0x7F], 0x50, slot)
    if len(d) != 128 + 59:
        raise ReadbackError(f'preset reply of {len(d)} bytes')
    return d[:128], d[128:]


def read_mem(out, inp, addr, n):
    """n bytes of the unit's RAM."""
    if not (RAM[0] <= addr and addr + n <= RAM[1]):
        raise ReadbackError(f'{addr:#x}+{n} is outside the RAM this module reads')
    data = b''
    for off in range(0, n, 256):
        size = min(256, n - off)
        a = addr + off
        d = _request(out, inp, [0x11] + [(a >> 7 * i) & 0x7F for i in range(5)] + [size & 0x7F, size >> 7], 0x51, a)
        if len(d) != size:
            raise ReadbackError(f'memory reply of {len(d)} bytes, asked for {size}')
        data += d
    return data


def edit_addrs(ident):
    if not ident or not ident['va']:
        raise ReadbackError("only FM-1+VA can be read back; M-VAVE's firmware answers the identity query alone")
    if ident['version'] not in EDIT_ADDRS:
        raise ReadbackError(f"the edit buffer's address is not known for {ident['name']}; find_edit_buffer() looks for it")
    return EDIT_ADDRS[ident['version']]


def read_edit_buffer(out, inp, ident=None):
    """The voice the unit plays now, unsaved edits included: 156 values (VCED 0-154, operator switches at 155)."""
    ident = ident or identify(out, inp)
    d = read_mem(out, inp, edit_addrs(ident)[0], 156)
    if any(x > 99 for x in d[:145]) or d[134] > 31 or d[135] > 7 or not all(0x20 <= c < 0x7F for c in d[145:155]):
        raise ReadbackError('what was read does not look like a DX7 voice')
    return list(d)


def current_preset(out, inp, ident=None):
    """The selected preset, 0-127."""
    ident = ident or identify(out, inp)
    return read_mem(out, inp, edit_addrs(ident)[1], 1)[0]


def read_envelope(out, inp, ident=None):
    """FM-1+VA's own envelope (CC 73/75/70/72): [on, attack, decay, sustain, release], the four as 0-100. It is
    [0, 0, 0, 100, 0] until one of the controllers arrives, and again after a preset is selected."""
    ident = ident or identify(out, inp)
    if not ident or ident['version'] not in ENV_ADDRS:
        raise ReadbackError(f"the envelope's address is not known for {ident['name'] if ident else 'this unit'}")
    d = read_mem(out, inp, ENV_ADDRS[ident['version']], 5)
    return [1 if d[0] else 0, *d[1:]]


def read_record(out, inp, ident=None):
    """The 59 bytes after the voice in the edit buffer: the working preset's effects, its Virtual Analog settings
    (FM-1+VA 96 and later) and its envelope, as a stored preset's record has them."""
    ident = ident or identify(out, inp)
    return list(read_mem(out, inp, edit_addrs(ident)[0] + 156, 59))


def engine_of(record):
    """Which engine a preset's record is for: 'fm', 'va' or '8bit' (FM-1+VA 96 and later; read off the unit on 97:
    a Virtual Analog preset keeps 128 + its resonance in byte 24, an 8-Bit one 255, an FM one an effect's value)."""
    return '8bit' if record[24] == 255 else 'va' if record[24] >= 128 else 'fm'


def va_settings(record):
    """A Virtual Analog preset's settings from its record (FM-1+VA 97): amounts 0-100, choices from 0."""
    amount = lambda k: record[k] - 128
    return {'wave': record[19] - 1, 'super': record[20], 'detune': record[21], 'drift': record[22], 'cutoff': amount(23), 'res': amount(24),
            'fenv': amount(25), 'ftype': record[26] & 3, 'ktrack': (record[26] >> 2) & 3, 'sub': amount(45), 'noise': amount(46), 'fvel': amount(47),
            'pwm': amount(48), 'fshape': amount(49), 'lfocut': amount(50), 'fdecay': amount(51)}


def find_edit_buffer(out, inp, marker=b'RDBK\x7e\x21\x7e\x21\x7e\x21'):
    """Find the edit buffer on a build EDIT_ADDRS does not list: name the voice `marker` with parameter changes
    (an unsaved edit; selecting a preset drops it) and look for it in RAM, which takes about five seconds. The unit
    keeps the name in more than one place, so a place counts only if a changed parameter shows up before it."""
    def param(p, v):
        out.send(mido.Message('sysex', data=[0x43, 0x10, (p >> 7) & 3, p & 127, v]))
    for i, c in enumerate(marker[:10]):
        param(145 + i, c)
    time.sleep(0.2)
    hits = []
    for a in range(RAM[0], RAM[1], 0x4000):
        block = read_mem(out, inp, a, min(0x4000 + 16, RAM[1] - a))     # overlap, so a name across two blocks is found
        k = block.find(marker[:10])
        while k >= 0:
            if a + k - 145 not in hits:
                hits.append(a + k - 145)
            k = block.find(marker[:10], k + 1)
    for v in (37, 73):                                                  # operator 6's first envelope rate
        param(0, v)
        time.sleep(0.05)
        hits = [h for h in hits if h >= RAM[0] and read_mem(out, inp, h, 1)[0] == v]
    return hits


if __name__ == '__main__':
    from fm1 import in_port, out_port
    import dx7
    with out_port() as o, in_port() as i:
        ident = identify(o, i)
        if not ident:
            raise SystemExit('The FM-1 did not answer the identity query.')
        print(f"firmware {ident['name']} ({'FM-1+VA' if ident['va'] else 'M-VAVE'})")
        if ident['va']:
            slot = current_preset(o, i, ident)
            e = read_edit_buffer(o, i, ident)
            name = bytes(e[145:155]).decode('ascii', 'replace')
            print(f'preset {slot + 1}, edit buffer "{name}", algorithm {e[134] + 1}, feedback {e[135]}, '
                  f'operators on {e[155]:06b}')
            print('  ' + '  '.join(f'{dx7.param_name(p)} {e[p]}' for p in (dx7.param_index(n, 'OL') for n in range(1, 7))))
