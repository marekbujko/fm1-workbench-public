"""Checks for the read-back tools of the MCP server, over the real MCP protocol against an FM-1 running FM-1+VA:
 - fm1_identify names the firmware and the selected preset
 - a voice that was sent reads back identical (fm1_init_voice, fm1_load_voice)
 - a change made behind the server's back is noticed (fm1_status), listed and taken over (fm1_read_voice)
 - fm1_program_change reads the preset's voice from the unit; it equals fm1_read_preset
 - the LFO speed follows fm1_set_params (CC 76), also at a speed whose neighbouring controller value is the same speed
 - fm1_pitch_bend bends by the semitones asked for, and fm1_panic centres it
The preset that was selected is selected again at the end."""
import asyncio, json, pathlib, sys, wave
import mido
import numpy as np
from mcp.client.stdio import stdio_client, StdioServerParameters
from mcp.client.session import ClientSession

HERE = pathlib.Path(__file__).parent
sys.path.insert(0, str(HERE.parent))
from test_pitch_bend import FRAME, track  # noqa: E402
from test_velocity_lfo import DEXED_LFO_HZ  # noqa: E402

fails = []


def check(what, ok, detail=''):
    print(f"{'OK  ' if ok else 'FAIL'} {what}" + (f': {detail}' if detail else ''))
    if not ok:
        fails.append(what)


def body(res):
    if res.structured_content is not None:
        b = res.structured_content
        return b.get('result', b) if isinstance(b, dict) and set(b) == {'result'} else b
    txt = [c.text for c in res.content]
    try:
        return json.loads(txt[0])
    except Exception:
        return txt[0] if txt else None


def vibrato_hz(path):
    with wave.open(path) as w:
        x = np.frombuffer(w.readframes(w.getnframes()), '<i2').reshape(-1, 2).mean(axis=1) / 32768
    sr = 44100
    x = x[int(np.argmax(np.abs(x) > 0.1 * np.abs(x).max())) + int(0.2 * sr):][:int(3.4 * sr)]
    f = track(x)
    f = f - f.mean()
    m = np.abs(np.fft.rfft(f * np.hanning(len(f)), 1 << 20))
    return float(np.fft.rfftfreq(1 << 20, FRAME)[8 + int(np.argmax(m[8:len(m) // 2]))])


async def main():
    params = StdioServerParameters(command=sys.executable, args=[str(HERE / 'fm1_mcp.py')])
    async with stdio_client(params) as (r, w), ClientSession(r, w) as s:
        await s.initialize()

        async def call(tool, **args):
            return body(await s.call_tool(tool, args))

        ident = await call('fm1_identify')
        check('fm1_identify', ident.get('can_read_back') is True, json.dumps(ident))
        if not ident.get('can_read_back'):
            sys.exit('These checks need FM-1+VA.')
        start = ident['selected_preset']
        try:
            v = await call('fm1_init_voice', preset='sine')
            check('init voice reads back', v.get('read_back') == 'identical', str(v.get('read_back')))
            hits = await call('fm1_search_voices', query='E.PIANO 1', limit=1)
            hit = hits[0] if isinstance(hits, list) and hits else hits      # a list comes back as one item per voice
            if isinstance(hit, dict) and 'id' in hit:
                v = await call('fm1_load_voice', voice=hit['id'], audition=False)
                check(f"library voice {v.get('loaded')!r} reads back", v.get('read_back') == 'identical',
                      f"{v.get('params_sent')} parameters sent, transpose {v.get('transpose')}: {v.get('read_back')}")
            else:
                print('     (no library: skipping the library voice)')

            # behind the server's back: operator 1's level, straight to the unit
            out = mido.open_output(next(n for n in mido.get_output_names() if 'FM-1' in n))
            out.send(mido.Message('sysex', data=[0x43, 0x10, 0, 121, 77])); out.close()
            await asyncio.sleep(0.1)
            st = await call('fm1_status')
            check('fm1_status notices a change made elsewhere', 'OP1.OL' in str(st.get('voice_on_unit')), str(st.get('voice_on_unit')))
            rv = await call('fm1_read_voice')
            check('fm1_read_voice lists it', rv.get('differs_from_server') == ['OP1.OL'], str(rv.get('differs_from_server')))
            gv = await call('fm1_get_voice', full=True)
            check('and takes it over', gv['params']['OP1.OL'] == 77, f"OP1.OL {gv['params']['OP1.OL']}")

            other = start % 128 + 1
            pc = await call('fm1_program_change', preset=other)
            stored = await call('fm1_read_preset', preset=other)
            gv = await call('fm1_get_voice')
            same = {k: gv[k] for k in ('name', 'algorithm', 'feedback', 'transpose', 'operators')} == \
                   {k: stored[k] for k in ('name', 'algorithm', 'feedback', 'transpose', 'operators')}
            check(f'program change to {other} reads the voice', same, str(pc))

            # LFO speed through CC 76: 19 is a speed whose controller value + 1 is speed 19 again
            await call('fm1_init_voice', preset='sine')
            await call('fm1_set_params', params={'LPMD': 99, 'LPMS': 4, 'LFW': 4, 'LFKS': 0})
            for speed in (70, 19, 62):
                await call('fm1_set_params', params={'LFS': speed})
                rec = await call('fm1_record', seconds=4.4, name=f'readback_lfo_{speed}', play=[{'note': 'A4', 'start': 0, 'dur': 4000}])
                hz, want = vibrato_hz(rec['file']), DEXED_LFO_HZ[speed] * 1.031
                check(f'LFO speed {speed}', abs(hz / want - 1) < 0.04, f'{hz:.2f} Hz, expected {want:.2f}')
            rv = await call('fm1_read_voice', adopt=False)
            check('the unit still holds the voice after the LFO controllers', rv.get('differs_from_server') == [], str(rv.get('differs_from_server')))

            # pitch bend
            await call('fm1_init_voice', preset='sine')
            base = (await call('fm1_measure', note='A4', duration_ms=400))['dominant_hz']
            await call('fm1_pitch_bend', semitones=7)
            bent = (await call('fm1_measure', note='A4', duration_ms=400))['dominant_hz']
            check('pitch bend +7 semitones', abs(12 * np.log2(bent / base) - 7) < 0.1, f'{base} -> {bent} Hz')
            await call('fm1_panic')
            back = (await call('fm1_measure', note='A4', duration_ms=400))['dominant_hz']
            check('fm1_panic centres the bend', abs(12 * np.log2(back / base)) < 0.05, f'{back} Hz')
        finally:
            await call('fm1_panic')
            await call('fm1_program_change', preset=start % 128 + 1)
            print('     ' + str(await call('fm1_program_change', preset=start)))
    print('PASS' if not fails else f'FAIL: {fails}')
    sys.exit(1 if fails else 0)

asyncio.run(main())
