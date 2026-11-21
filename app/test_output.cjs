// Node self-test for what comes out: the Software FM-1's output stage (the unit's 20 Hz high-pass) and its sustain
// pedal, and the Engine changing outputs while notes are held or queued.
//   node app/test_output.cjs
const fs = require('fs'), vm = require('vm'), assert = require('assert');
let clock = 1000;
const workers = [];
const ctx = {
  performance: { now: () => clock }, console,
  Worker: class { constructor() { workers.push(this); } postMessage() {} }, URL: { createObjectURL: () => '' }, Blob: class {},
};
vm.createContext(ctx);
for (const f of ['dx7.js', 'fm1-synth.js', 'tuning.js', 'engine.js']) vm.runInContext(fs.readFileSync(__dirname + '/' + f, 'utf8'), ctx);
vm.runInContext('this.DX7 = DX7; this.FM1Core = FM1Core; this.FM1T = FM1T; this.Engine = Engine;', ctx);
const { DX7, FM1Core, FM1T, Engine } = ctx;
const same = (a, b, msg) => assert.strictEqual(JSON.stringify(a), JSON.stringify(b), msg);
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, msg + ': ' + a.toFixed(3) + ' against ' + b.toFixed(3));

// ---- the Software FM-1 ----
const SR = 48000, at = t => Math.round(t * SR);
const init = Array.from(DX7.toVced(DX7.initVoice()));
function render(vced, events, len) {
  const core = new FM1Core(SR);
  core.buf.set(vced); core.buf[155] = 63;
  events.forEach(([t, m]) => core.queue(m, at(t)));
  const out = new Float32Array(at(len)), blk = new Float32Array(128);
  for (let f = 0; f < out.length; f += 128) { core.render(blk, f); out.set(blk.subarray(0, Math.min(128, out.length - f)), f); }
  return { core, out };
}
const rms = (x, a, b) => { let s = 0; for (let i = a; i < b; i++) s += x[i] * x[i]; return Math.sqrt(s / (b - a)); };
const dB = x => 20 * Math.log10(x);
const N = (n, v = 100) => [0x90, n, v], F = n => [0x80, n, 0], PEDAL = v => [0xB0, 64, v];

// The pedal holds a released note where the key would have: its envelopes stay at their third level (the init voice:
// full) until the pedal goes up, and then release.
let r = render(init, [[0, N(69)], [0.05, PEDAL(127)], [0.1, F(69)]], 1);
near(dB(rms(r.out, at(0.9), at(1)) / rms(r.out, at(0.02), at(0.05))), 0, 0.1, 'the pedal holds the note');
assert.ok(r.core.voices.length === 1 && r.core.voices[0].held && r.core.voices[0].ops[1].ix === 3, 'held on the pedal, not released');
r = render(init, [[0, N(69)], [0.05, PEDAL(127)], [0.1, F(69)], [0.5, PEDAL(0)]], 1);
assert.ok(r.core.voices.length === 0 && r.out.slice(-1000).every(x => x === 0), 'the pedal up releases it, and silence is zeros');
// a pitch envelope is held at its third level too (L3 30, L4 70: the release would go up a fifth or so)
const peg = init.slice(); peg[126] = peg[127] = peg[128] = 99; peg[129] = 60; peg[130] = peg[131] = peg[132] = 30; peg[133] = 70;
r = render(peg, [[0, N(69)], [0.05, PEDAL(127)], [0.1, F(69)]], 0.6);
same([r.core.voices[0].peg.ix, r.core.voices[0].peg.level], [3, FM1T.PLV[30]], 'the pitch envelope waits at its third level');
// Panic (the output's reset) lets the pedal go as well
r.core.voices = []; r.core.q = []; r.core.sustain = false;

// The output's high-pass is the unit's: a first-order 20 Hz one (the init voice's sine, low notes against note 60).
const level = n => rms(render(init, [[0, N(n)]], 1.5).out, at(0.5), at(1.5));
const mid = level(60);
for (const n of [21, 24, 28, 33]) {
  const f = 440 * Math.pow(2, (n - 69) / 12);
  near(dB(level(n) / mid), -10 * Math.log10(1 + (20 / f) ** 2), 0.1, 'note ' + n + ' at ' + f.toFixed(1) + ' Hz');
}
// It takes out the slow offset a feedback operator makes beating against its carrier a few detune steps away
// (algorithm 5: operator 6, feedback 7, modulates the carrier 5; detune 11 against 7).
const fb = init.slice(), OL = n => (6 - n) * 21 + 16, DT = n => (6 - n) * 21 + 20;
fb[134] = 4; fb[135] = 7;
for (const n of [1, 2, 3, 4]) fb[OL(n)] = 0;
fb[OL(5)] = 99; fb[OL(6)] = 70; fb[DT(6)] = 11;
function offset(hz) {
  const was = FM1T.OUT_HP_HZ;
  FM1T.OUT_HP_HZ = hz;                                       // 0: the filter passes everything
  const out = render(fb, [[0, N(57)]], 3).out;
  FM1T.OUT_HP_HZ = was;
  let worst = 0;
  for (let a = at(0.5); a + at(0.1) <= out.length; a += at(0.05)) {
    let s = 0; for (let i = a; i < a + at(0.1); i++) s += out[i];
    worst = Math.max(worst, Math.abs(s / at(0.1)));
  }
  return dB(worst / rms(out, at(0.5), out.length));
}
const without = offset(0), withHp = offset(20);
assert.ok(without > -10 && withHp < -20 && without - withHp > 18, 'the feedback offset: ' + without.toFixed(1) + ' dB of the signal without the high-pass, ' + withHp.toFixed(1) + ' with it');

// Loud distortion drives the soft limiter close to full scale. A high-pass after it used to overshoot to 1.82 on
// note 24 and 1.20 on note 60, leaving the audio device to hard-clip. Low notes and release transients stay bounded.
for (const note of [24, 60, 69]) {
  const effects = [[12, 1], [13, 100], [14, 100], [15, 100]].map(([cc, v]) => [0, [0xB1, cc, v]]);
  const out = render(init, [...effects, [0, N(note, 127)], [0.75, F(note)]], 1).out;
  assert.ok(out.every(x => Number.isFinite(x) && Math.abs(x) <= 1), 'loud effects remain bounded at note ' + note);
  assert.ok(rms(out, at(0.25), at(0.5)) > 0.5, 'the loud-effects test must exercise the limiter at note ' + note);
}

// ---- the Engine changing outputs ----
const port = (name, log) => ({ name, send: b => log.push([...b]) });
const tick = () => workers[0].onmessage();
const notes = log => log.filter(m => (m[0] & 0xE0) === 0x80);
let A = [], B = [];
const a = port('FM-1 A', A), b = port('FM-1 B', B);
Engine.setOut(a); Engine.timing = 'jit';
Engine.setVoice(init, 0);
const held = Engine.note(60, 100, 0);                         // C4 down
Engine.note(64, 90, clock + 50, 200);                         // a hit queued 50 ms ahead
Engine.note(67, 90, 0, 10);                                   // a short hit sounding, its note-off due
Engine.setOut(b);
same(notes(A).filter(m => m[0] === 0x90), [[0x90, 60, 100], [0x90, 67, 90]], 'the queued note-on never reached A');
assert.ok([60, 67].every(k => A.some(m => m[0] === 0x80 && m[1] === k)), 'A let go of every key it held');
assert.ok(A.some(m => m[0] === 0xB0 && m[1] === 64 && m[2] === 0) && A.some(m => m[0] === 0xE0 && m[2] === 64), 'and its pedal is up, its bend in the middle');
const sentA = A.length;
Engine.noteOff(60, 0, held);                                  // C4 up, on the new output
clock += 300; tick();
same([B, A.length], [[], sentA], 'nothing of the old notes goes to B, nor to A any more');
assert.strictEqual(Engine.dev, null, 'nothing is known of B\'s voice');
Engine.setVoice(init, 0);
assert.ok(B.filter(m => m[0] === 0xF0).length >= 145, 'so the next voice goes out whole');
// A stacked note (Additive) is one note-on a voice: as many note-offs
A.length = 0; B.length = 0;
const v2 = init.slice(); v2[OL(1)] = 80;
Engine.layers = [Uint8Array.from(init), Uint8Array.from(v2)];
Engine.note(72, 100, 0, null, true);
clock += 10; tick();                                          // the second layer goes after its voice's changes
Engine.setOut(a);
same(notes(B), [[0x90, 72, 100], [0x90, 72, 100], [0x80, 72, 0], [0x80, 72, 0]], 'a stack of two: two note-offs');
Engine.layers = null;
// A software output: it drops what it has scheduled and goes quiet; the Engine forgets its notes all the same
const soft = { name: 'Software FM-1', isSoft: true, resets: 0, sleeps: 0, send() {}, reset() { this.resets++; }, sleep() { this.sleeps++; } };
Engine.setOut(soft); A.length = 0;
const n2 = Engine.note(62, 100, 0);
Engine.setOut(a);
same([soft.resets, soft.sleeps], [1, 1], 'the software output is reset and suspended');
Engine.noteOff(62, 0, n2);
same(A, [], 'its note\'s note-off goes nowhere');
// The same output again changes nothing; a port that has gone away gets nothing
Engine.note(65, 100, 0); A.length = 0;
Engine.setOut(a);
same(A, [], 'the same output: nothing is let go');
a.state = 'disconnected';
Engine.setOut(null);
same(A, [], 'an unplugged port is not sent to');
assert.strictEqual(Engine.out, null);

console.log('output: the high-pass, the pedal, and the Engine changing outputs all pass');
