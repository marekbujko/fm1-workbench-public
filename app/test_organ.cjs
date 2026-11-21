// Node self-test for the drawbar organ (organ.js): which operator plays which drawbar, on one FM-1 and on two, and
// the voice as sound from the Software FM-1: a sine a drawbar, 3 dB a step, held while the key is, the percussion.
//   node app/test_organ.cjs
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const ctx = { console, performance };
vm.createContext(ctx);
for (const f of ['dx7.js', 'fm1-synth.js', 'organ.js']) vm.runInContext(fs.readFileSync(__dirname + '/' + f, 'utf8'), ctx);
vm.runInContext('this.DX7 = DX7; this.FM1Core = FM1Core; this.Organ = Organ;', ctx);
const { DX7, FM1Core, Organ } = ctx;
const same = (a, b, msg) => assert.strictEqual(JSON.stringify(a), JSON.stringify(b), msg);
const within = (x, lo, hi, msg) => assert.ok(x >= lo && x <= hi, `${msg}: ${x.toFixed(2)} is not in ${lo}..${hi}`);

// ---- which operator plays what ----
const ratios = v => v.ops.filter(o => o.OL > 0).map(o => (o.FC || 0.5) * (1 + o.FF / 100));
let r = Organ.voices({ bars: '888000000' });
same([r.voices.length, r.silent, ratios(r.voices[0]), r.voices[0].g.ALG, r.voices[0].name], [1, [], [0.5, 1.5, 1], 31, 'ORG 888000'], "16', 5 1/3' and 8' on algorithm 32");
r = Organ.voices({ bars: '888888888' });
same([r.voices.length, r.silent, ratios(r.voices[0])], [1, [6, 7, 8], [0.5, 1.5, 1, 2, 3, 4]], 'one FM-1: six drawbars, the rest silent');
r = Organ.voices({ bars: '123456788' });
same([r.silent, ratios(r.voices[0])], [[0, 1, 2], [2, 3, 4, 5, 6, 8]], 'the quietest are the ones left out');
r = Organ.voices({ bars: '888888888' }, 2);
same([r.voices.length, r.silent, ratios(r.voices[0]), ratios(r.voices[1])], [2, [], [0.5, 1.5, 1, 2, 3, 4], [5, 6, 8]], 'a second engine takes the three that are over');
same(Organ.voices({ bars: '888000000' }, 2).voices.length, 1, 'no second voice when six operators are enough');
r = Organ.voices({ bars: '888888888', perc: '3s' }, 2);
same([ratios(r.voices[1]), r.silent], [[5, 6, 3], []], "percussion takes the place of the 1' drawbar");
r = Organ.voices({ bars: '888888888', perc: '2f' });
same([ratios(r.voices[0]), r.silent], [[0.5, 1.5, 1, 2, 3, 2], [5, 6, 7]], 'one FM-1 with percussion: five drawbars and the percussion');
same(Organ.voices({ bars: '000000000' }).voices[0].ops.map(o => o.OL), [0, 0, 0, 0, 0, 0], 'nothing out, nothing sounds');
same(Organ.clean({ bars: '88x', perc: 'loud', vib: 9 }), { bars: [8, 8, 0, 0, 0, 0, 0, 0, 0], perc: 'off', vib: 0 });
same(Organ.clean({ bars: [9, -1, 4.4] }).bars, [8, 0, 4, 0, 0, 0, 0, 0, 0]);
same([0, 1, 2, 3].map(vib => Organ.voices({ vib }).voices[0].g.LPMD), [0, 14, 26, 39], 'vibrato: the LFO to the pitch, a little more each setting');
for (const [, bars] of Organ.PRESETS) for (const v of Organ.voices({ bars, perc: '2f', vib: 3 }, 2).voices) same(DX7.toVced(DX7.clampVoice(DX7.clone(v))), DX7.toVced(v), bars + ': every value is in its range');
assert.ok(Organ.made(Organ.voices().voices[0]) && Organ.made(Organ.voices({ bars: '888888888' }, 2).voices[1]) && !Organ.made(DX7.initVoice()));

// ---- on the Software FM-1 ----
const SR = 44100, hz = k => 440 * Math.pow(2, (k - 69) / 12);
// The engines' voices each on its own FM-1, added up: what two layered engines sound like.
function render(opts, { key = 60, secs = 1.2, off = null, engines = 1, vel = 100 } = {}) {
  const out = new Float32Array(Math.round(SR * secs));
  for (const v of Organ.voices(opts, engines).voices) {
    const core = new FM1Core(SR), one = new Float32Array(out.length);
    core.buf.set(DX7.toVced(v)); core.buf[155] = 63;
    core.queue([0x90, key, vel], 0);
    if (off != null) core.queue([0x80, key, 0], Math.round(off * SR));
    core.render(one, 0);
    for (let i = 0; i < out.length; i++) out[i] += one[i];
  }
  return out;
}
function level(out, f, t0, dur) {                          // one frequency over a window (Goertzel, Hann), in dB
  const n = Math.round(dur * SR), s = Math.round(t0 * SR), c = 2 * Math.cos(2 * Math.PI * f / SR);
  let a = 0, b = 0;
  for (let i = 0; i < n; i++) { const x = out[s + i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / n)) + c * a - b; b = a; a = x; }
  return 10 * Math.log10((a * a + b * b - c * a * b) / (n * n / 16) + 1e-30);
}
const peak = out => 20 * Math.log10(out.reduce((m, x) => Math.max(m, Math.abs(x)), 0));
const f0 = hz(60), MULT = Organ.BARS.map(b => b[1]);

// each drawbar is a sine at its multiple of the note, 3 dB a step (the levels the FM-1 has are 0.75 dB apart)
let out = render({ bars: '876543000' });
const lv = MULT.slice(0, 6).map(m => level(out, f0 * m, 0.2, 0.4));
// (the FM-1's output rolls off the treble a little: allow for it, 1 dB at 3.5 kHz)
lv.slice(1).forEach((l, i) => within(lv[0] - l, 3 * (i + 1) - 0.8, 3 * (i + 1) + 1.2, `drawbar ${i + 2} is ${3 * (i + 1)} dB under the first`));
within(level(out, f0 * 7, 0.2, 0.4) - lv[0], -200, -50, 'and nothing where no drawbar is (7 times the note)');
// all nine on two engines; six on one
out = render({ bars: '888888888' }, { engines: 2 });
MULT.forEach(m => assert.ok(level(out, f0 * m, 0.2, 0.4) > level(out, f0, 0.2, 0.4) - 6, `two engines: the drawbar at ${m} times the note sounds`));
out = render({ bars: '888888888' });
assert.ok([5, 6, 8].every(m => level(out, f0 * m, 0.2, 0.4) < level(out, f0, 0.2, 0.4) - 50), 'one engine: the three upper drawbars are silent');
// held while the key is held, gone when it is let go
out = render({ bars: '888000000' }, { secs: 2.5, off: 2 });
within(level(out, f0, 1.5, 0.4) - level(out, f0, 0.1, 0.4), -0.3, 0.3, 'an organ note does not die away');
within(level(out, f0, 2.06, 0.2) - level(out, f0, 1.5, 0.4), -200, -50, 'and stops with the key');
// however many drawbars are out, a note is about as loud: no louder than one operator at full level
const init = new FM1Core(SR), one = new Float32Array(SR / 2);
init.queue([0x90, 60, 100], 0); init.render(one, 0);
for (const [name, bars] of Organ.PRESETS) within(peak(render({ bars }, { secs: 0.5, engines: 2 })) - peak(one), -6, 0.5, `${name}: the level against the init voice`);
// percussion: a harmonic struck with the key that dies away, fast or slow, while the drawbars hold
const perc = p => { const o = render({ bars: '808000000', perc: p }, { secs: 1.5 }); return [[0.005, 0.04], [0.3, 0.1], [1.0, 0.1]].map(([t, d]) => level(o, f0 * (p[0] === '2' ? 2 : 3), t, d) - level(o, f0, t, d)); };
const p2f = perc('2f'), p3s = perc('3s');
assert.ok(p2f[0] > -8 && p2f[1] < p2f[0] - 20 && p2f[2] < p2f[0] - 50, `2nd, fast: there at the start, 20 dB down after 0.3 s, gone after a second (${p2f.map(x => x.toFixed(0))})`);
assert.ok(p3s[0] > -8 && p3s[1] > p3s[0] - 15 && p3s[2] < p3s[0] - 25, `3rd, slow: still there after 0.3 s, well down after a second (${p3s.map(x => x.toFixed(0))})`);
// vibrato moves the pitch 5.8 times a second (the LFO of M-VAVE's firmware): the note gets a partner that far either
// side of it, a little more for each setting
const side = vib => { const o = render({ bars: '008000000', vib }, { secs: 1.5 }); return Math.max(level(o, f0 + 5.8, 0.3, 1), level(o, f0 - 5.8, 0.3, 1)) - level(o, f0, 0.3, 1); };
const sides = [0, 1, 2, 3].map(side);
assert.ok(sides[0] < -40 && sides[1] > -25 && sides[1] < sides[2] && sides[2] < sides[3] && sides[3] > -10, 'vibrato: ' + sides.map(x => x.toFixed(0)).join(', ') + ' dB beside the note');
// up the keyboard the upper drawbars fade out before they would fold back as wrong notes
for (const key of [96, 108]) {
  const o = render({ bars: '888888888' }, { key, engines: 2, secs: 0.5 }), f = hz(key), own = level(o, f, 0.1, 0.3);
  let stray = -200;
  for (let q = 150; q < 21500; q += 29) if (!MULT.some(m => Math.abs(q - f * m) < 120)) stray = Math.max(stray, level(o, q, 0.1, 0.3));
  assert.ok(stray < own - 45, `key ${key}: nothing but the drawbars (${(stray - own).toFixed(0)} dB against the note)`);
}

console.log('organ: drawbars, the split over two engines, percussion, vibrato and levels on the Software FM-1 all pass');
