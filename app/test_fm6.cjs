// Node self-test for the Software FM-1 as Melodee's FM6 (fm1-synth.js, FM1Core.FM6): its three renderers (MODERN,
// MARK I, OPL) and where FM6 differs from the FM-1 (feedback, MARK I's loops, detune, velocity, LFO, pitch EG); and
// the detune the microtuning uses on FM6. Read from Melodee's source, not measured: these check the model is what
// the comments say.
//   node app/test_fm6.cjs
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const ctx = { console, Math };
vm.createContext(ctx);
for (const f of ['dx7.js', 'fm1-synth.js', 'tuning.js']) vm.runInContext(fs.readFileSync(__dirname + '/' + f, 'utf8'), ctx, { filename: f });
vm.runInContext('this.DX7 = DX7; this.FM1Core = FM1Core; this.FM1T = FM1T; this.FMXMix = FMXMix; this.Tuning = Tuning;', ctx);
const { DX7, FM1Core, FM1T, FMXMix, Tuning } = ctx;
let checks = 0;
const ok = (c, msg) => { assert.ok(c, msg); checks++; };
const near = (a, b, tol, msg) => { assert.ok(Math.abs(a - b) <= tol, msg + ': ' + a.toFixed(4) + ' against ' + b.toFixed(4)); checks++; };
const SR = 48000, at = t => Math.round(t * SR);
const N = (n, v = 127) => [0x90, n, v];

function core(profile = 'fm6', renderer = 'mark1') { const c = new FM1Core(SR); c.profile = profile; c.renderer = renderer; return c; }
function render(c, vced, events, len) {
  c.buf.set(vced); c.buf[155] = 63;
  events.forEach(([t, m]) => c.queue(m, at(t)));
  const out = new Float32Array(at(len)), blk = new Float32Array(128);
  for (let f = 0; f < out.length; f += 128) { c.render(blk, f); out.set(blk.subarray(0, Math.min(128, out.length - f)), f); }
  return out;
}
const rms = (x, a = 0, b = x.length) => { let s = 0; for (let i = a; i < b; i++) s += x[i] * x[i]; return Math.sqrt(s / (b - a)); };
const dB = x => 20 * Math.log10(x);
function freq(x, a, b) {
  let first = null, last = null, n = 0;
  for (let i = a + 1; i < b; i++) if (x[i - 1] < 0 && x[i] >= 0) {
    const t = i - 1 + x[i - 1] / (x[i - 1] - x[i]);
    if (first === null) first = t; else n++;
    last = t;
  }
  return n * SR / (last - first);
}
const vced = v => Array.from(DX7.toVced(v));
const sine = vced(DX7.initVoice('SINE'));
const OP = n => (6 - n) * 21;                             // operator n's place in a VCED

// ---- the renderers, one operator ----
// at full level each is a sine of amplitude 1 (as the FM-1's), to its own resolution
for (const [name, fn, tol] of [['MARK I', FM1Core.mk1, 0.001], ['OPL', FM1Core.opl, 0.004]]) {
  let worst = 0, sq = 0;
  for (let i = 0; i < 4096; i++) { const ph = (i + 0.5) / 4096, e = fn(ph, 3840) - Math.sin(2 * Math.PI * ph); worst = Math.max(worst, Math.abs(e)); sq += e * e; }
  ok(worst < tol * 4, name + ' at full level is a sine (worst error ' + worst.toFixed(5) + ')');
  near(dB(Math.sqrt(sq / 4096) / Math.SQRT1_2), dB(tol), 12, name + ': its error, about its resolution');
}
// and as many levels as each has: MARK I 1/1024 octave, OPL 1/32 octave (0.19 dB)
const peak = (fn, lv) => fn(0.25 - 0.5 / 4096 + 1e-9, lv);
const levels = fn => new Set(Array.from({ length: 2561 }, (_, k) => peak(fn, 3840 - k * 0.1)).map(x => x.toFixed(9))).size;
ok(levels(FM1Core.opl) <= 34 && levels(FM1Core.opl) >= 30, 'OPL: 32 steps over an octave (' + levels(FM1Core.opl) + ')');
ok(levels(FM1Core.mk1) > 500, 'MARK I: finer steps (' + levels(FM1Core.mk1) + ')');
near(dB(peak(FM1Core.opl, 3840 - 8) / peak(FM1Core.opl, 3840)), -6.02 / 32, 0.01, 'OPL: one step is 1/32 octave (0.19 dB)');
near(dB(peak(FM1Core.mk1, 3840 - 256) / peak(FM1Core.mk1, 3840)), -6.02, 0.02, 'MARK I: 256 level units are an octave down');
// the negative half of a silent operator is a step below zero; the positive half is zero
ok(FM1Core.mk1(0.25, 0) === 0 && FM1Core.mk1(0.75, 0) === -8192 * Math.pow(2, -25), 'MARK I: a silent operator gives 0, and -2^-12 on its negative half');
ok(FM1Core.opl(0.25, 0) === 0 && FM1Core.opl(0.75, 0) === -Math.pow(2, -10), 'OPL: 0, and -2^-10 on its negative half');

// ---- a voice through each renderer ----
const play = (renderer, v = sine, note = 69, vel = 127, len = 0.4, profile = 'fm6') => render(core(profile, renderer), v, [[0, N(note, vel)]], len);
const ref = play('modern');
for (const r of ['mark1', 'opl']) {
  const x = play(r);
  near(dB(rms(x, at(0.1), at(0.4)) / rms(ref, at(0.1), at(0.4))), 0, 0.05, r + ': as loud as MODERN');
  near(freq(x, at(0.1), at(0.4)), 440, 0.2, r + ': in tune');
}
// the same voice is a little different through each (their resolution), and OPL more so than MARK I
const diff = r => { const x = play(r); let e = 0; for (let i = at(0.1); i < at(0.4); i++) e += (x[i] - ref[i]) ** 2; return Math.sqrt(e / (at(0.4) - at(0.1))) / rms(ref, at(0.1), at(0.4)); };
ok(diff('mark1') > 0 && diff('mark1') < 0.01 && diff('opl') > diff('mark1'), 'MARK I within 1 % of MODERN, OPL further (' + diff('mark1').toFixed(5) + ', ' + diff('opl').toFixed(5) + ')');
// MODERN is this engine's own operators: on a voice with no FM6 difference in it, the FM-1's sound
const plain = sine.slice(); plain[OP(1) + 15] = 0;      // no velocity sensitivity
{
  const a = play('modern', plain), b = play('modern', plain, 69, 127, 0.4, 'stock');
  ok(a.every((s, i) => s === b[i]), 'MODERN on a plain sine: the same samples as the FM-1');
}

// ---- where FM6 differs ----
const voiceOf = (c, v, note = 60) => { render(c, v, [[0, N(note)]], 0.01); return c.voices[0]; };
// feedback: Dexed's, 4 times the FM-1's; MARK I a quarter of that on algorithms 4, 6 and 32, a loop on 4 and 6
const fbVoice = (alg, fb) => { const v = sine.slice(); v[134] = alg - 1; v[135] = fb; return v; };
near(voiceOf(core('fm6', 'modern'), fbVoice(1, 7)).fbAmt / voiceOf(core('stock'), fbVoice(1, 7)).fbAmt, 4, 1e-12, 'FM6 feedback is 4 times the FM-1\'s');
near(voiceOf(core('fm6', 'modern'), fbVoice(1, 5)).fbAmt, Math.pow(2, -3), 1e-12, 'feedback 5: 2^-3');
for (const alg of [4, 6, 32]) near(voiceOf(core('fm6', 'mark1'), fbVoice(alg, 7)).fbAmt, 0.125, 1e-12, 'MARK I algorithm ' + alg + ': a quarter (of 2^-1)');
near(voiceOf(core('fm6', 'opl'), fbVoice(32, 7)).fbAmt, 0.5, 1e-12, 'OPL algorithm 32: full (2^-1)');
ok(voiceOf(core('fm6', 'mark1'), fbVoice(4, 7)).fbSrc === 4 && voiceOf(core('fm6', 'mark1'), fbVoice(6, 7)).fbSrc === 5, 'MARK I: the loop of algorithm 4 from operator 4, of 6 from 5');
ok(voiceOf(core('fm6', 'modern'), fbVoice(4, 7)).fbSrc === 6 && voiceOf(core('stock'), fbVoice(6, 7)).fbSrc === 6, 'elsewhere operator 6 feeds itself');
// the loop is heard: algorithm 4 with operators 4, 5, 6 on, MARK I against MODERN
{
  const v = fbVoice(4, 7); [4, 5, 6].forEach(n => { v[OP(n) + 16] = 80; }); v[OP(1) + 16] = 0; v[OP(2) + 16] = 0; v[OP(3) + 16] = 0;
  const a = play('mark1', v), b = play('modern', v);
  ok(rms(a, at(0.1), at(0.4)) > 0.01 && Math.abs(dB(rms(a, at(0.1), at(0.4)) / rms(b, at(0.1), at(0.4)))) > 0.01, 'algorithm 4\'s loop sounds unlike MODERN\'s feedback');
}
// detune: MSFA's curve against the FM-1's 2.8 cents a step
const detuned = (note, profile = 'fm6') => { const v = sine.slice(); v[OP(1) + 20] = 14; const x = play('modern', v, note, 127, 0.6, profile); return 1200 * Math.log2(freq(x, at(0.1), at(0.6)) / (440 * Math.pow(2, (note - 69) / 12))); };
near(detuned(69), 7 * 1200 * FM1Core.fm6Detune(440), 0.3, 'detune +7 at A4');
near(1200 * FM1Core.fm6Detune(440), 0.97, 0.02, 'about a cent a step at A4');
near(detuned(45), 7 * 1200 * FM1Core.fm6Detune(110), 0.3, 'detune +7 at A2');
ok(FM1Core.fm6Detune(110) > FM1Core.fm6Detune(440) && FM1Core.fm6Detune(440) > FM1Core.fm6Detune(1760), 'less a step the higher the note');
near(detuned(69, 'stock'), 7 * 2.8, 0.3, 'the FM-1: 2.8 cents a step');
// velocity: the DX7 table at velocity / 2 (the FM-1 scales velocity by 100/128 first)
{
  const v = sine.slice(); v[OP(1) + 15] = 7;
  const lvl = (profile, vel) => rms(render(core(profile, 'modern'), v, [[0, N(69, vel)]], 0.3), at(0.1), at(0.3));
  ok(lvl('fm6', 127) > lvl('stock', 127) * 1.01, 'velocity 127 on FM6 is above the FM-1\'s (the DX7 table to its top)');
  near(voiceOf(core('fm6', 'modern'), v, 69).ops[1].olUnits - voiceOf(core('stock'), v, 69).ops[1].olUnits,
    (((7 * (FM1T.VEL[63] - 239) + 7) >> 3) << 4) - (((7 * (FM1T.VEL[(127 * 100 >> 7) >> 1] - 239) + 7) >> 3) << 4), 0, 'the level difference at 127 is the tables\'');
}
// the LFO follows the patch: speed, waveform, delay, key sync, and the DX7's vibrato depth
{
  const v = sine.slice(); v[137] = 60; v[142] = 1; v[139] = 50; v[143] = 3; v[141] = 1;
  const a = voiceOf(core('fm6', 'modern'), v), b = voiceOf(core('stock'), v);
  near(a.lfo.f, FM1T.LFO_SPEED_HZ[60], 1e-9, 'FM6 LFO at the patch\'s speed');
  near(b.lfo.f, FM1T.LFO_HZ, 1e-9, 'the FM-1\'s at 5.8 Hz');
  ok(a.lfo.wave === 1 && b.lfo.wave === 4, 'the patch\'s waveform (the FM-1: near-sine)');
  near(a.lfo.ph, (a.lfo.t * a.lfo.f / SR) % 1, 1e-6, 'key sync started it from the beginning at the note');
  near(a.lfo.pmd / b.lfo.pmd, 1 / 0.88, 1e-9, 'vibrato at the DX7\'s depth');
}
// the pitch EG at Dexed's rate
{
  const v = sine.slice(); v[126] = 50; v[130] = 99; v[133] = 50;
  const a = voiceOf(core('fm6', 'modern'), v), b = voiceOf(core('stock'), v);
  near(a.peg.inc / b.peg.inc, 29.2 / 21.3, 1e-9, 'pitch EG 29.2 / 21.3 faster than the FM-1\'s');
}

// the Engine's microtuning uses FM6's detune only on the Software FM-1 (a unit gets V15's messages)
{
  const ectx = { console, Math, performance: { now: () => 0 }, Worker: class { postMessage() {} }, URL: { createObjectURL: () => '' }, Blob: class {} };
  vm.createContext(ectx);
  for (const f of ['dx7.js', 'tuning.js', 'engine.js']) vm.runInContext(fs.readFileSync(__dirname + '/' + f, 'utf8'), ectx, { filename: f });
  const E = vm.runInContext('Engine', ectx), T = vm.runInContext('Tuning', ectx);
  E.firmware = 'fm6'; E.out = { isSoft: true };
  ok(E.detuneCents() === T.DETUNE_CENTS.fm6, 'FM6 on the Software FM-1: the MSFA detune');
  E.out = { isSoft: false };
  ok(E.detuneCents() === 2.8, 'FM6 chosen with a unit as the output: the V15 2.8 cents');
  E.firmware = 'va';
  ok(E.detuneCents() === 0.9, 'FM-1+VA: 0.9 either way');
}

// ---- FMX, and the app's FM6 ----
const m = new FMXMix(SR); m.setCount(2); m.set('profile', 'fm6'); m.set('renderer', 'opl'); m.clean(2);
ok(m.cores.every(c => c.renderer === 'opl') && m.twins[1][0].renderer === 'opl', 'FMX: every engine and its staggered cores take the renderer');
m.setCount(3);
ok(m.cores[2].renderer === 'opl', 'FMX: a new engine too');
ok(typeof Tuning.DETUNE_CENTS.fm6 === 'function', 'microtuning on FM6: detune cents by the note');
near(Tuning.DETUNE_CENTS.fm6(69), 1200 * FM1Core.fm6Detune(440), 1e-9, 'its cents at A4');
{
  const s = Tuning.split(69.05, Tuning.DETUNE_CENTS.fm6, { down: 7, up: 7 });
  near(s.err, 5 - s.detune * Tuning.DETUNE_CENTS.fm6(s.key), 1e-9, 'split works with the cents of the key it picks');
  ok(Math.abs(s.err) < 1, 'and gets within a cent');
}

console.log('test_fm6: ' + checks + ' checks passed');
