"""Copy the tables of other FM-1 firmwares' engines into the Software FM-1's ports of them (app/cz.js, app/cas.js),
number for number, so the ports render what the firmware renders (app/test_cz.cjs, app/test_cas.cjs check it).

    python tools/fw_tables.py CZ_TABLES_H CAS_TABLES_H

CZ_TABLES_H is firmware/src/cz_tables.h of fm1-cz, CAS_TABLES_H firmware/src/cas_tables.h of CAS I/O TONE for the FM-1.
The table block of each .js (between the /*TABLES*/ markers) is rewritten; nothing else is.
"""
import re
import sys
from pathlib import Path

APP = Path(__file__).resolve().parent.parent / 'app'


def arrays(header):
    text = Path(header).read_text(encoding='utf-8')
    defs = {m.group(1): int(m.group(2)) for m in re.finditer(r'#define\s+(\w+)\s+(\d+)u?', text)}
    out = {}
    for m in re.finditer(r'static const (\w+) (\w+)\[(\d+)\][^=]*=\s*\{(.*?)\};', text, re.S):
        ctype, name, n, body = m.groups()
        body = re.sub(r'/\*.*?\*/', '', body, flags=re.S)
        vals = [int(x.strip().rstrip('uU'), 0) for x in body.split(',') if x.strip()]
        assert len(vals) == int(n), (name, len(vals), n)
        out[name] = (ctype, vals)
    return defs, out


def js_array(ctype, vals, indent='    '):
    kind = {'int16_t': 'Int16Array', 'uint32_t': 'Uint32Array', 'uint16_t': 'Uint16Array', 'int32_t': 'Int32Array'}[ctype]
    lines, cur = [], ''
    for v in vals:
        s = str(v) + ', '
        if len(cur) + len(s) > 116:
            lines.append(indent + cur.rstrip())
            cur = ''
        cur += s
    if cur:
        lines.append(indent + cur.rstrip().rstrip(','))
    return kind + '.from([\n' + '\n'.join(lines) + '])'


def rewrite(js, block):
    p = APP / js
    s = p.read_text(encoding='utf-8')
    start = s.index('/*TABLES*/')
    end = s.index('/*TABLES*/', start + 1) + len('/*TABLES*/') if s.count('/*TABLES*/') > 1 else start + len('/*TABLES*/')
    p.write_text(s[:start] + '/*TABLES*/\n' + block + '\n  /*TABLES*/' + s[end:], encoding='utf-8', newline='\n')
    print('wrote', p)


def main(cz_h, cas_h):
    defs, a = arrays(cz_h)
    rewrite('cz.js', '  // fm1-cz firmware/src/cz_tables.h (made there by tools/gen_cz_tables.py)\n'
            '  const CZ_T = {\n    SUB: %d,\n    SIN: %s,\n    INC: %s,\n    SLOPE: [%s,\n      %s,\n      %s],\n  };'
            % (defs['CZ_SUB'], js_array(*a['CZ_SIN']), js_array(*a['CZ_INC']),
               js_array(*a['CZ_SLOPE_DCO'], indent='      '), js_array(*a['CZ_SLOPE_DCW'], indent='      '),
               js_array(*a['CZ_SLOPE_DCA'], indent='      ')))
    _, a = arrays(cas_h)
    rewrite('cas.js', '  // CAS I/O TONE firmware/src/cas_tables.h\n'
            '  const CAS_T = {\n    SIN: %s,\n    TANH: %s,\n    INC_TOP: %s,\n  };'
            % (js_array(*a['CAS_SIN']), js_array(*a['CAS_TANH']), js_array(*a['CAS_INC_TOP'])))


if __name__ == '__main__':
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2])
