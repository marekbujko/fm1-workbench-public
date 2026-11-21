// Reference renders from the web app's Software FM-1 (app/fm1-synth.js) for the Kotlin port's parity test.
//   node android/tools/make_synth_vectors.cjs  ->  android/app/src/test/resources/synth_vectors.json
//   node android/tools/make_synth_vectors.cjs --refresh  -> re-render the saved events without the local voice library
const fs = require('fs'), path = require('path');
const ctx = require('../../speech/webload.cjs')(['dx7.js', 'fm1-synth.js']);
const { FM1Core, DX7 } = ctx;
const dst = path.join(__dirname, '../app/src/test/resources/synth_vectors.json');
const saved = process.argv.includes('--refresh') ? JSON.parse(fs.readFileSync(dst, 'utf8')) : null;
const SR = saved ? saved.sr : 22050, LEN = saved ? saved.len : SR;   // 1 s per scenario
const lib = saved ? null : JSON.parse(fs.readFileSync(path.join(__dirname, '../../app/library/index.json'), 'utf8')).voices;
const vced = i => DX7.toVced(DX7.fromVmem([...Buffer.from(lib[i][3], 'base64')]));
const dump = d => [0xF0, 0x43, 0x00, 0x00, 0x01, 0x1B, ...d, (128 - (d.reduce((a, x) => a + x, 0) & 127)) & 127, 0xF7];
const params = d => d.map((x, p) => DX7.paramSysex(p, x));
const ev = (ms, b) => ({ f: Math.round(ms / 1000 * SR), b });

const scenarios = saved ? Object.fromEntries(Object.entries(saved.scenarios).map(([name, s]) =>
  [name, s.events.map(([f, ...b]) => ({ f, b }))])) : {
  init_a4: [ev(0, [0x90, 69, 100]), ev(500, [0x80, 69, 0])],
  // the sustain pedal holds a released note's envelopes, the pitch envelope's too, until it goes up
  sustain_pedal: (() => {
    const v = DX7.toVced(DX7.initVoice('PEDAL')); v[126] = v[127] = v[128] = 99; v[129] = 60; v[130] = v[131] = v[132] = 40; v[133] = 60;
    return [...params(Array.from(v)).map(m => ev(0, m)), ev(1, [0x90, 69, 100]), ev(50, [0xB0, 64, 127]), ev(100, [0x80, 69, 0]),
      ev(150, [0x90, 76, 100]), ev(200, [0x80, 76, 0]), ev(600, [0xB0, 64, 0])];
  })(),
  // the output's 20 Hz high-pass on low notes
  low_notes: [ev(0, [0x90, 24, 100]), ev(300, [0x90, 31, 100]), ev(800, [0x80, 24, 0]), ev(800, [0x80, 31, 0])],
  brass_chord: [ev(0, dump(vced(0))), ev(10, [0x90, 60, 100]), ev(10, [0x90, 64, 90]), ev(10, [0x90, 67, 80]), ev(600, [0x80, 60, 0]), ev(600, [0x80, 64, 0]), ev(600, [0x80, 67, 0])],
  epiano_vel: [ev(0, dump(vced(10))), ev(10, [0x90, 57, 40]), ev(250, [0x90, 69, 127]), ev(500, [0x80, 57, 0]), ev(700, [0x80, 69, 0])],
  steel_drum: [ev(0, dump(vced(26))), ev(10, [0x90, 62, 100]), ev(400, [0x80, 62, 0])],
  // param diffs between notes (voice switching like the drum sequencer / speech)
  switching: (() => {
    const out = [], a = vced(21), b = vced(25);                // MARIMBA, TUB BELLS
    out.push(...params(a).map(m => ev(0, m)));
    for (let k = 0; k < 8; k++) {
      const v = k % 2 ? b : a, prev = k % 2 ? a : b;
      if (k) v.forEach((x, p) => { if (x !== prev[p]) out.push(ev(k * 110 + 1, DX7.paramSysex(p, x))); });
      out.push(ev(k * 110 + 2, [0x90, 60 + k, 100]), ev(k * 110 + 90, [0x80, 60 + k, 0]));
    }
    return out;
  })(),
  fx_chain: [ev(0, dump(vced(13))), ...[[0, 1], [1, 0], [2, 70], [3, 4], [4, 1], [6, 70], [7, 40], [8, 1], [10, 20], [11, 40], [12, 1], [13, 40],
    [16, 1], [18, 60], [19, 50], [20, 1], [22, 60], [23, 50]].map(([c, v]) => ev(0, [0xB1, c, v])),
    ev(10, [0x90, 60, 100]), ev(300, [0x80, 60, 0])],
  va_lfo_volume: [ev(0, dump((() => { const d = vced(23); d[137] = 70; d[139] = 60; d[142] = 0; return d; })())),
    ev(1, [0xB0, 7, 64]), ev(10, [0x90, 69, 100]), ev(400, [0xB0, 76, 100]), ev(900, [0x80, 69, 0])],
  // FM-1+VA's knob controllers on a voice made here (algorithm 1, four modulators): brightness before the note and
  // on it, feedback on it, the algorithm under it (for the note that follows)
  va_knobs: (() => {
    const v = DX7.initVoice('KNOBS');
    [[1, 80, 2], [2, 90, 1], [3, 60, 3], [4, 50, 1], [5, 70, 2]].forEach(([i, ol, fc]) => { v.ops[i].OL = ol; v.ops[i].FC = fc; });
    return [...params(DX7.toVced(v)).map(m => ev(0, m)), ev(2, [0xB0, 74, 100]), ev(10, [0x90, 60, 100]), ev(200, [0xB0, 71, 127]),
      ev(400, [0xB0, 74, 20]), ev(500, [0xB0, 58, 90]), ev(650, [0x80, 60, 0]), ev(700, [0x90, 64, 100]), ev(900, [0x80, 64, 0])];
  })(),
  // FM-1+VA's envelope over a voice with a slow release of its own: set before the note; sustain and decay moved
  // under it; the release; a second note whose attack is cut short; a program change under it, which switches it off
  va_envelope: (() => {
    const v = DX7.initVoice('ENV'); v.ops[0].R4 = 30; v.ops[1].OL = 70; v.ops[1].R4 = 30;
    return [...params(DX7.toVced(v)).map(m => ev(0, m)), ev(1, [0xB0, 73, 20]), ev(2, [0xB0, 75, 30]), ev(3, [0xB0, 70, 64]), ev(4, [0xB0, 72, 20]),
      ev(10, [0x90, 60, 100]), ev(250, [0xB0, 70, 20]), ev(300, [0xB0, 75, 0]), ev(420, [0xB0, 70, 100]), ev(480, [0x80, 60, 0]),
      ev(600, [0xB0, 73, 100]), ev(610, [0x90, 67, 100]), ev(700, [0xB0, 73, 0]), ev(820, [0xC0, 0]), ev(900, [0x80, 67, 0])];
  })(),
  // ...and coming on under notes: one held (it starts from the attack) and one let go (its release starts)
  va_envelope_on: (() => {
    const v = DX7.initVoice('ENV ON'); v.ops[0].R4 = 25;
    return [...params(DX7.toVced(v)).map(m => ev(0, m)), ev(10, [0x90, 60, 100]), ev(20, [0x90, 72, 100]), ev(200, [0x80, 72, 0]),
      ev(350, [0xB0, 73, 30]), ev(360, [0xB0, 72, 25]), ev(700, [0x80, 60, 0])];
  })(),
};
// The high-pass must precede the soft limiter: loud distortion otherwise overshoots full scale.
scenarios.loud_fx = [...[[12, 1], [13, 100], [14, 100], [15, 100]].map(([c, v]) => ev(0, [0xB1, c, v])),
  ev(1, [0x90, 24, 127]), ev(400, [0x80, 24, 0]), ev(500, [0x90, 60, 127]), ev(900, [0x80, 60, 0])];
const profile = { va_lfo_volume: 'va', va_knobs: 'va', va_envelope: 'va', va_envelope_on: 'va' };

const out = {};
for (const [name, events] of Object.entries(scenarios)) {
  const c = new FM1Core(SR); c.profile = saved?.scenarios[name]?.profile || profile[name] || 'stock';
  events.forEach(e => c.queue(e.b, e.f));
  const buf = new Float32Array(LEN), blk = new Float32Array(128);
  for (let f = 0; f < LEN; f += 128) { c.render(blk, f); buf.set(blk.subarray(0, Math.min(128, LEN - f)), f); }
  const rms = [];
  for (let i = 0; i + 220 <= LEN; i += 220) { let s = 0; for (let k = i; k < i + 220; k++) s += buf[k] * buf[k]; rms.push(+(10 * Math.log10(s / 220 + 1e-20)).toFixed(4)); }
  out[name] = { profile: c.profile, events: events.map(e => [e.f, ...e.b]), rms, head: Array.from(buf.subarray(0, 3000), x => +x.toFixed(7)) };
}
fs.writeFileSync(dst, JSON.stringify({ sr: SR, len: LEN, scenarios: out }));
console.log('wrote', dst, Object.keys(out).length, 'scenarios');
