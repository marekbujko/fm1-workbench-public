// Node self-test for the additive voice maker (additive.js) and the stacked notes that play its voices
// (Engine.layers): the recipes, the analysis of a recording, the envelopes it chooses, what the Engine sends for a
// stacked note, and the sound of it on the Software FM-1.
//   node app/test_additive.cjs
const fs = require('fs'), vm = require('vm'), assert = require('assert');
let now = 1000, worker = null;
const ctx = {
  performance: { now: () => now }, console,
  Worker: class { constructor() { worker = this; } postMessage() {} }, URL: { createObjectURL: () => '' }, Blob: class {},
};
vm.createContext(ctx);
for (const f of ['dx7.js', 'fm1-synth.js', 'tuning.js', 'unit.js', 'additive.js', 'engine.js']) vm.runInContext(fs.readFileSync(__dirname + '/' + f, 'utf8'), ctx);
vm.runInContext('this.DX7 = DX7; this.FM1Core = FM1Core; this.Additive = Additive; this.Engine = Engine;', ctx);
const { DX7, FM1Core, Additive, Engine } = ctx;
const same = (a, b, msg) => assert.strictEqual(JSON.stringify(a), JSON.stringify(b), msg);
const near = (got, want, tol, msg) => assert.ok(Math.abs(got - want) <= tol, `${msg}: ${(+got).toFixed(3)}, wanted ${want}`);
const SR = 44100, hz = n => 440 * Math.pow(2, (n - 69) / 12);
const level = (out, f, t0, dur) => {                        // one frequency over a window (Goertzel, Hann), in dB
  const n = Math.round(dur * SR), s = Math.round(t0 * SR), c = 2 * Math.cos(2 * Math.PI * f / SR);
  let a = 0, b = 0;
  for (let i = 0; i < n; i++) { const x = out[s + i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / n)) + c * a - b; b = a; a = x; }
  return 10 * Math.log10((a * a + b * b - c * a * b) / (n * n / 16) + 1e-30);
};

// ---- the rates it chooses are the Software FM-1's: one operator dying away at rate R, and coming in at rate R
function one(set, secs = 1.5, off = null) {
  const v = DX7.initVoice('RATE'); v.g.ALG = 31; set(v.ops[0]);
  const core = new FM1Core(SR), out = new Float32Array(Math.round(secs * SR));
  core.buf.set(DX7.toVced(v)); core.buf[155] = 63;
  core.queue([0x90, 69, 100], 0);
  if (off != null) core.queue([0x80, 69, 0], Math.round(off * SR));
  core.render(out, 0);
  return out;
}
for (const r of [35, 45, 55, 65]) {
  const o = one(op => Object.assign(op, { R1: 99, R2: r, L2: 0, L3: 0 })), want = Additive.fallDb(Additive.speedOf(r));
  const t1 = 0.03, t2 = Math.min(1.2, t1 + 30 / want), got = (level(o, 440, t1, 0.02) - level(o, 440, t2, 0.02)) / (t2 - t1);   // its first 30 dB: the floor is 73 dB down
  near(got / want, 1, 0.08, `rate ${r} falls ${want.toFixed(0)} dB a second`);
  assert.strictEqual(Additive.rateForFall(want), [...Array(100).keys()].find(x => Additive.speedOf(x) === Additive.speedOf(r)), 'and is the rate chosen for that fall');
}
for (const r of [40, 50, 60]) {
  const o = one(op => Object.assign(op, { R1: r })), want = Additive.riseMs(Additive.speedOf(r)), full = level(o, 440, 1.2, 0.1);
  let t = 0;
  while (t < 1 && level(o, 440, t, 0.01) < full - 1) t += 0.002;
  near(t * 1000 / want, 1, 0.35, `rate ${r} is up in ${want.toFixed(0)} ms`);
}
same([0, 99, Additive.rateForRise(0)], [Additive.rateForFall(0), Additive.rateForRise(0.5), 99], 'a level that holds, an attack at once');

// ---- recipes
const saw = Additive.recipe('saw', 12);
same(saw.partials.map(p => p.ratio), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
near(saw.partials[3].db, 20 * Math.log10(1 / 4), 1e-9, 'a saw: harmonic n at 1/n');
same(Additive.recipe('square', 6).partials.map(p => p.ratio), [1, 3, 5, 7, 9, 11], 'a square: the odd harmonics');
same(Additive.recipe('pulse25', 9).partials.map(p => p.ratio), [1, 2, 3, 5, 6, 7, 9, 10, 11], 'a pulse of 25 %: every fourth harmonic is missing');
same(Additive.recipe('pulse12', 8).partials.map(p => p.ratio), [1, 2, 3, 4, 5, 6, 7, 9], 'a pulse of 12.5 %: every eighth');
near(Additive.recipe('triangle', 3).partials[1].db, 20 * Math.log10(1 / 9), 1e-9, 'a triangle: odd harmonics at 1/n squared');

// ---- voices: six partials each, the loudest in the first, all on algorithm 32
let vs = Additive.voices(saw, { voices: 2, name: 'SAW' });
assert.strictEqual(vs.length, 2);
same(vs.map(v => [v.g.ALG, v.name.trim()]), [[31, 'ADD SAW  1'], [31, 'ADD SAW  2']]);
same(vs[0].ops.map(o => o.FC), [1, 2, 3, 4, 5, 6]); same(vs[1].ops.map(o => o.FC), [7, 8, 9, 10, 11, 12]);
assert.ok(Additive.made(vs[0]) && !Additive.made(DX7.initVoice()));
const amps = vs.flatMap(v => v.ops.map(o => Math.pow(10, (o.OL - 99) * 0.7526 / 20)));
near(amps.reduce((a, b) => a + b, 0), 1, 0.06, 'all twelve together are as loud as one operator at full level');
assert.strictEqual(Additive.voices(saw, { voices: 1 }).length, 1, 'one voice: the six loudest');
assert.strictEqual(Additive.voices(Additive.recipe('saw', 24), { voices: 9 }).length, 4, 'four voices at most');
// an operator's pitch: coarse, fine and detune, within a cent or so on FM-1+VA (0.9 cents a step)
for (const ratio of [1, 2.76, 5.404, 8.933, 13.34, 0.5, 0.75, 31.4]) {
  const v = Additive.voices({ partials: [{ ratio, db: 0, attackMs: 0, fall1: 0, knee: null, fall2: 0 }] }, { voices: 1 }), o = v[0].ops[0];
  const got = (o.FC || 0.5) * (1 + o.FF / 100) * Math.pow(2, (o.DT - 7) * 0.9 / 1200);
  near(1200 * Math.log2(got / ratio), 0, 0.5, `a partial at ${ratio} times the note, in cents`);
}

// ---- a stacked note through the Engine: one note-on for each voice, after that voice's changes
const sent = [];
Engine.out = { send: (bytes, t) => sent.push([+(t || now).toFixed(2), [...bytes]]) };
Engine.timing = 'timestamp';
const tick = to => { while (now < to) { now = Math.min(to, now + 5); if (worker && worker.onmessage) worker.onmessage(); } };
const kinds = () => sent.map(m => m[1][0] === 0xF0 ? 'p' : (m[1][0] & 0xF0) === 0x90 ? 'on' : (m[1][0] & 0xF0) === 0x80 ? 'off' : 'cc');
const vced = vs.map(v => DX7.toVced(v));
Engine.setVoice(vced[0], 0); sent.length = 0;
Engine.layers = vced;
let id = Engine.note(60, 100, now + 10, null, true);
let k = kinds(), firstOn = k.indexOf('on'), secondOn = k.lastIndexOf('on');
assert.strictEqual(k.filter(x => x === 'on').length, 2, 'two voices, two note-ons');
assert.strictEqual(firstOn, 0, 'the first voice is in the unit already: its note-on goes at once');
assert.ok(k.slice(1, secondOn).every(x => x === 'p') && secondOn === 13, 'then the second voice\'s changes (the pitches and levels of six operators), then its note-on');
assert.ok(k.slice(secondOn + 1).every(x => x === 'p') && k.length - secondOn - 1 === secondOn - 1, 'and the first voice\'s changes again, for the next note');
const lateMs = sent[secondOn][0] - sent[0][0];
assert.ok(lateMs > 1.5 && lateMs < 25, `the second voice is ${lateMs.toFixed(1)} ms after the first`);
same([sent[0][1][1], sent[secondOn][1][1]], [60, 60], 'the same key');
sent.length = 0; Engine.noteOff(60, now + 500, id);
same(kinds(), ['off', 'off'], 'the note let go: a note-off for each voice');
// struck again while it sounds: the old note's two offs first
sent.length = 0;
id = Engine.note(62, 100, now + 600, null, true); const id2 = Engine.note(62, 100, now + 700, null, true);
k = kinds();
same([k.filter(x => x === 'on').length, k.filter(x => x === 'off').length], [4, 2]);
sent.length = 0; Engine.noteOff(62, now + 800, id); same(kinds(), [], 'the off of the note that was struck again is not sent twice');
Engine.noteOff(62, now + 800, id2); same(kinds(), ['off', 'off']);
// a gate ends every voice too; a drum hit is not stacked
sent.length = 0; Engine.note(64, 100, now + 900, 50, true); tick(now + 1200);
same([kinds().filter(x => x === 'on').length, kinds().filter(x => x === 'off').length], [2, 2], 'a note with a length');
sent.length = 0; Engine.hit(vced[0], 40, 100, now + 10, 30); tick(now + 300);
same([kinds().filter(x => x === 'on').length, kinds().filter(x => x === 'off').length], [1, 1], 'a drum hit plays its own voice once');
Engine.layers = null; sent.length = 0; Engine.note(65, 100, now + 10, null, true);
same(kinds().filter(x => x === 'on').length, 1, 'no stack: one note-on');
Engine.panic();

// ---- the sound of it: the Engine's messages into the Software FM-1
function play(layers, note, secs, hold) {
  const core = new FM1Core(SR), out = new Float32Array(Math.round(secs * SR)), t0 = now;
  core.profile = 'va';                                           // a step of detune is 0.9 cents, as the voices were made for
  Engine.out ={ send: (bytes, t) => core.queue([...bytes], Math.round(((t || now) - t0) / 1000 * SR)) };
  Engine.forgetDevice(); Engine.layers = layers;
  Engine.setVoice(layers[0], now);
  const id = Engine.note(note, 100, now + 20, null, true);
  Engine.noteOff(note, now + hold * 1000, id);
  Engine.layers = null;
  core.render(out, 0);
  return out;
}
let o = play(vced, 57, 1.2, 0.8);                               // A3, 220 Hz
for (let n = 1; n <= 12; n++) near(level(o, 220 * n, 0.2, 0.4) - level(o, 220, 0.2, 0.4), 20 * Math.log10(1 / n), 1.2, `the saw's harmonic ${n} against its first, dB`);
assert.ok(level(o, 220 * 13, 0.2, 0.4) < level(o, 220, 0.2, 0.4) - 45, 'and nothing above the twelfth');
assert.ok(level(o, 220, 1.05, 0.1) < level(o, 220, 0.3, 0.1) - 40, 'the key let go: both voices end');
o = play(Additive.voices(Additive.recipe('pulse25', 12), { voices: 2 }).map(v => DX7.toVced(v)), 57, 1, 0.8);
assert.ok(level(o, 880, 0.2, 0.4) < level(o, 220, 0.2, 0.4) - 40 && level(o, 1760, 0.2, 0.4) < level(o, 220, 0.2, 0.4) - 40, 'a 25 % pulse: no fourth or eighth harmonic');
near(level(o, 440, 0.2, 0.4) - level(o, 220, 0.2, 0.4), 20 * Math.log10(Math.sin(Math.PI / 2) / 2 / Math.sin(Math.PI / 4)), 1.2, 'its second harmonic');

// ---- a recording: partials found, their levels and how they die away
function tone(parts, secs, f0) {                             // parts: [ratio, level, dB a second, attack s]
  const x = new Float32Array(Math.round(secs * SR));
  for (const [ratio, a, fall, att = 0.002] of parts) for (let i = 0; i < x.length; i++) {
    const t = i / SR;
    x[i] += a * Math.min(1, t / att) * Math.pow(10, -fall * t / 20) * Math.sin(2 * Math.PI * f0 * ratio * t + ratio);
  }
  return x;
}
// held harmonics, with silence in front
const heldParts = [[1, 1], [2, 0.5], [3, 0.7], [4, 0.1], [5, 0.3], [6, 0.05], [8, 0.2]].map(([r, a]) => [r, a, 0]);
const held = new Float32Array(SR * 1.5); held.set(tone(heldParts, 1.2, 196), Math.round(0.2 * SR));
let an = Additive.analyse(held, SR, { count: 8 });
near(an.f0, 196, 0.3, 'the pitch of a held tone');
for (const [r, a] of heldParts) {
  const p = an.partials.find(q => Math.abs(q.ratio - r) < 0.02);
  assert.ok(p, 'harmonic ' + r + ' is found');
  near(p.db, 20 * Math.log10(a), 0.6, `harmonic ${r}, dB`);
  assert.ok(p.fall1 === 0 && p.fall2 === 0, `harmonic ${r} holds`);
}
assert.strictEqual(an.partials.length, 7, 'and nothing that is not there');
near(Additive.analyse(held, SR, { note: 55 }).f0, 196, 0.3, 'told its key (G3), the partial there is the pitch');
// a bell: partials that are no multiples, each dying at its own speed
const bellParts = [[1, 1, 12], [2.76, 0.8, 25], [5.404, 0.6, 45], [8.933, 0.35, 80], [13.34, 0.2, 140]];
an = Additive.analyse(tone(bellParts, 2.5, 220), SR, { count: 6 });
near(an.f0, 220, 0.5, 'a bell: its lowest partial is the note');
for (const [r, a, fall] of bellParts) {
  const p = an.partials.find(q => Math.abs(q.ratio / r - 1) < 0.01);
  assert.ok(p, 'the partial at ' + r + ' is found');
  near(p.db, 20 * Math.log10(a), 1.5, `partial ${r}, dB`);
  near(p.fall1 / fall, 1, 0.15, `partial ${r} dies at ${fall} dB a second`);
}
// a slow swell, and a strike that drops to a level and stays
an = Additive.analyse(tone([[1, 1, 0, 0.25]], 1.5, 330), SR);
near(an.partials[0].attackMs, 190, 60, 'a swell of a quarter of a second, to 3 dB under its top');
const knee = new Float32Array(SR * 2);
for (let i = 0; i < knee.length; i++) { const t = i / SR; knee[i] = Math.pow(10, -Math.min(20, 100 * t) / 20) * Math.sin(2 * Math.PI * 330 * t); }
an = Additive.analyse(knee, SR);
near(an.partials[0].knee, 20, 2.5, 'a strike that falls 20 dB'); near(an.partials[0].fall1, 100, 20, 'at 100 dB a second'); assert.strictEqual(an.partials[0].fall2, 0, 'and then holds');
assert.throws(() => Additive.analyse(new Float32Array(SR), SR), /silent/);

// ---- there and back: the bell, made into two voices, played stacked, heard again
const bell = Additive.analyse(tone(bellParts, 2.5, 220), SR, { count: 6 });
const bellVoices = Additive.voices(bell, { voices: 2, name: 'BELL' });
same([bellVoices.length, bellVoices[0].ops.filter(o => o.OL).length], [1, 5], 'five partials: one voice is enough');
o = play([DX7.toVced(bellVoices[0])], 57, 2.4, 2.2);
const again = Additive.analyse(o, SR, { count: 6 });
for (const [r, a, fall] of bellParts) {
  const p = again.partials.find(q => Math.abs(q.ratio * again.f0 / 220 / r - 1) < 0.004);
  assert.ok(p, `the voice's partial at ${r} is where the bell's is`);
  near(p.db - again.partials.find(q => Math.abs(q.ratio * again.f0 / 220 - 1) < 0.004).db, 20 * Math.log10(a), 2, `its level, dB`);
  near(p.fall1 / fall, 1, 0.3, `and it dies at ${fall} dB a second`);
}

console.log('additive: recipes, the analysis of a recording, envelopes, stacked notes through the Engine and their sound on the Software FM-1 all pass');
