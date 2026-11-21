// Node self-test for FM-1+VA's knob controllers (CC 71 feedback, 58 algorithm, 74 brightness, 73/75/70/72 its
// envelope) in the Software FM-1, and for what the Engine does with its mirror of the unit when it sends them.
// The numbers called "the unit's" were measured on an FM-1 running FM-1+VA 093 (test_knob_ccs.py, FINDINGS.md).
//   node app/test_knobs.cjs
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const ctx = {
  performance: { now: () => 1000 }, console,
  Worker: class { postMessage() {} }, URL: { createObjectURL: () => '' }, Blob: class {},
};
vm.createContext(ctx);
for (const f of ['dx7.js', 'fm1-synth.js', 'tuning.js', 'engine.js', 'fmx.js']) vm.runInContext(fs.readFileSync(__dirname + '/' + f, 'utf8'), ctx);
vm.runInContext('this.DX7 = DX7; this.FM1Core = FM1Core; this.Engine = Engine; this.FMX = FMX;', ctx);
const { DX7, FM1Core, Engine, FMX } = ctx;
const same = (a, b, msg) => assert.strictEqual(JSON.stringify(a), JSON.stringify(b), msg);
const OL = n => DX7.paramIndex(n, 'OL');

// ---- the Software FM-1, as FM-1+VA ----
const SR = 44100, hz = n => 440 * Math.pow(2, (n - 69) / 12), f0 = hz(60);
// A voice on a core and a list of [seconds, message]; `len` seconds of sound.
function render(voice, events, len = 1, profile = 'va') {
  const core = new FM1Core(SR), out = new Float32Array(Math.round(len * SR));
  core.profile = profile;
  core.buf.set(DX7.toVced(voice)); core.buf[155] = 63;
  events.forEach(([t, m]) => core.queue(m, Math.round(t * SR)));
  core.render(out, 0);
  return { core, out };
}
const N = (n, v = 100) => [0x90, n, v], F = n => [0x80, n, 0], C = (c, v) => [0xB0, c, v];
// A note at 0, controllers at half a second; one second of sound.
const play = (voice, ccs, profile = 'va') => render(voice, [[0, N(60)], ...ccs.map(([c, v]) => [0.5, C(c, v)])], 1, profile);
const level = (out, f, t0, dur) => {                        // one frequency over a window (Goertzel, Hann), in dB
  const n = Math.round(dur * SR), s = Math.round(t0 * SR), c = 2 * Math.cos(2 * Math.PI * f / SR);
  let a = 0, b = 0;
  for (let i = 0; i < n; i++) { const x = out[s + i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / n)) + c * a - b; b = a; a = x; }
  return 10 * Math.log10((a * a + b * b - c * a * b) / (n * n / 16) + 1e-30);
};
const voice = set => { const v = DX7.initVoice('KNOBS'); v.ops.forEach(o => { o.OL = 0; }); set(v); return v; };

// feedback (CC 71): written to the voice the unit holds, and heard on the note that is sounding
const solo6 = voice(v => { v.g.ALG = 31; v.ops[5].OL = 99; });                    // algorithm 32: operator 6 alone, the one with feedback
let r = play(solo6, [[71, 127]]);
assert.strictEqual(r.core.buf[135], 7);
const h2 = t => level(r.out, 2 * f0, t, 0.3) - level(r.out, f0, t, 0.3);
assert.ok(h2(0.1) < -60 && h2(0.6) > -30, `the sounding note gets its overtones: the second harmonic from ${h2(0.1).toFixed(0)} to ${h2(0.6).toFixed(0)} dB`);
// the unit's: the feedback it held after each of these values
same([0, 9, 10, 27, 28, 45, 46, 63, 64, 81, 82, 99, 100, 117, 118, 127].map(v => play(solo6, [[71, v]]).core.buf[135]), [0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7]);

// algorithm (CC 58): the unit's is the value's upper five bits, and a note that is sounding keeps the one it has
const pair = voice(v => { v.g.ALG = 0; v.ops[0].OL = 99; v.ops[1].OL = 85; v.ops[1].FC = 2; });   // algorithm 1: operator 2 modulates 1
for (let v = 0; v < 128; v++) assert.strictEqual(play(pair, [[58, v]]).core.buf[134], v >> 2, 'CC 58 = ' + v);
r = render(pair, [[0, N(60)], [0.5, C(58, 124)], [1, F(60)], [1.2, N(60)]], 2);   // algorithm 32: operator 2 no longer modulates
const h3 = t => level(r.out, 3 * f0, t, 0.3) - level(r.out, f0, t, 0.3);
assert.ok(Math.abs(h3(0.1) - h3(0.6)) < 0.5, `the sounding note is as it was (third harmonic ${h3(0.1).toFixed(1)} and ${h3(0.6).toFixed(1)} dB)`);
assert.ok(h3(1.4) < h3(0.6) - 40, `the next note has the new algorithm (${h3(1.4).toFixed(0)} dB)`);

// brightness (CC 74): the modulators move together until the mean of their levels is round(value * 99 / 127).
// The unit's, read back: operators 1 to 6 before, the algorithm, the values sent, operators 1 to 6 after.
const bright = (alg, before, values) => {
  const v = voice(x => { x.g.ALG = alg - 1; before.forEach((l, i) => { x.ops[i].OL = l; }); });
  const core = play(v, values.map(x => [74, x])).core, after = [1, 2, 3, 4, 5, 6].map(n => core.buf[OL(n)]);
  let lv = before;
  for (const x of values) lv = DX7.brighten(alg - 1, lv, x);
  same(lv, after, 'DX7.brighten and the Software FM-1 agree');
  return after;
};
same(bright(1, [99, 60, 90, 0, 61, 96], [64, 127, 0, 64]), [99, 53, 90, 40, 53, 53], 'algorithm 1: 60, 0, 61, 96 came back as 53, 40, 53, 53');
same(bright(5, [70, 20, 80, 30, 90, 40], [100]), [70, 68, 80, 78, 90, 88], 'algorithm 5: the carriers (1, 3, 5) are left alone');
same(bright(32, [70, 20, 80, 30, 90, 40], [100]), [70, 20, 80, 30, 90, 40], 'algorithm 32 has no modulator: nothing moves');
same(bright(1, [70, 20, 80, 30, 90, 40], [100]), [70, 53, 80, 63, 99, 73], 'algorithm 1: one modulator stops at 99, the others go on');
for (const [alg, before, after] of [                        // value 64, which is level 50: how the mean is rounded
  [5, [0, 10, 0, 11, 0, 12], [0, 49, 0, 50, 0, 51]], [5, [0, 10, 0, 11, 0, 11], [0, 49, 0, 50, 0, 50]], [5, [0, 10, 0, 10, 0, 11], [0, 50, 0, 50, 0, 51]],
  [5, [0, 0, 0, 1, 0, 0], [0, 50, 0, 51, 0, 50]], [5, [0, 0, 0, 1, 0, 1], [0, 49, 0, 50, 0, 50]], [5, [0, 50, 0, 51, 0, 99], [0, 33, 0, 34, 0, 82]],
  [23, [0, 0, 10, 0, 0, 11], [0, 0, 49, 0, 0, 50]], [23, [0, 0, 11, 0, 0, 12], [0, 0, 49, 0, 0, 50]],            // a mean of 10.5, 11.5: a half goes up
  [23, [0, 0, 20, 0, 0, 23], [0, 0, 48, 0, 0, 51]], [23, [0, 0, 21, 0, 0, 24], [0, 0, 48, 0, 0, 51]],
  [1, [0, 10, 0, 10, 11, 11], [0, 49, 0, 49, 50, 50]], [1, [0, 11, 0, 11, 12, 12], [0, 49, 0, 49, 50, 50]],
  [1, [0, 10, 0, 10, 10, 11], [0, 50, 0, 50, 50, 51]], [1, [0, 10, 0, 11, 11, 11], [0, 49, 0, 50, 50, 50]],
]) same(bright(alg, before, [64]), after, `algorithm ${alg}, levels ${before}`);
// the knob walked up and down over algorithm 18's five modulators (operators 2 to 6), each value on top of the last
const WALK = [[64, [0, 25, 50, 75, 99]], [73, [7, 32, 57, 82, 99]], [82, [16, 41, 66, 91, 99]], [91, [24, 49, 74, 99, 99]], [100, [33, 58, 83, 99, 99]],
  [109, [44, 69, 94, 99, 99]], [118, [55, 80, 99, 99, 99]], [127, [68, 93, 99, 99, 99]], [127, [75, 99, 99, 99, 99]], [120, [75, 99, 99, 99, 99]],
  [108, [65, 89, 89, 89, 89]], [96, [56, 80, 80, 80, 80]], [84, [46, 70, 70, 70, 70]], [72, [37, 61, 61, 61, 61]], [60, [28, 52, 52, 52, 52]],
  [48, [18, 42, 42, 42, 42]], [36, [9, 33, 33, 33, 33]], [24, [0, 24, 24, 24, 24]], [12, [0, 14, 14, 14, 14]], [0, [0, 3, 3, 3, 3]], [0, [0, 1, 1, 1, 1]],
  [8, [5, 6, 6, 6, 6]], [24, [18, 19, 19, 19, 19]], [40, [30, 31, 31, 31, 31]], [56, [43, 44, 44, 44, 44]], [72, [55, 56, 56, 56, 56]],
  [88, [68, 69, 69, 69, 69]], [104, [80, 81, 81, 81, 81]], [120, [93, 94, 94, 94, 94]], [64, [49, 50, 50, 50, 50]]];
WALK.forEach(([, after], k) => same(bright(18, [99, 0, 25, 50, 75, 99], WALK.slice(0, k + 1).map(w => w[0])).slice(1), after, 'the walk, step ' + (k + 1)));
// and it is heard on the sounding note, brighter up and duller down; the note after it is the same
const highs = (o, t) => { let p = 0; for (let h = 6; h <= 20; h++) p += Math.pow(10, level(o, h * f0, t, 0.3) / 10); return 10 * Math.log10(p); };   // the 6th harmonic and up
const heard = v => { const o = render(pair, [[0, N(60)], [0.5, C(74, v)], [1, F(60)], [1.2, N(60)]], 2).out; return [highs(o, 0.6) - highs(o, 0.1), highs(o, 1.4) - highs(o, 0.6)]; };
const [up, upNext] = heard(127), [down, downNext] = heard(0);
assert.ok(up > 2 && down < -10, `the upper harmonics of a sounding note: ${up.toFixed(1)} dB at 127, ${down.toFixed(1)} at 0`);
assert.ok(Math.abs(upNext) < 1 && Math.abs(downNext) < 1, 'and the next note sounds as the sounding one came to');

// ---- FM-1+VA's envelope (CC 73 attack, 75 decay, 70 sustain, 72 release) ----
// A plain sine. Levels are the amplitude over two periods, as a fraction of the same note with the envelope off, which
// is how the unit's were taken; its audio comes about 10 ms after the message, the software's at once.
const sine = (r4 = 99) => voice(v => { v.g.ALG = 31; v.ops[0].OL = 99; v.ops[0].R4 = r4; });
const amp = (out, t, f = f0) => { const n = Math.round(2 * SR / f), s = Math.max(0, Math.round(t * SR)); let e = 0; for (let i = 0; i < n; i++) e += out[s + i] * out[s + i]; return Math.sqrt(2 * e / n); };
const FULL = amp(render(sine(), [[0, N(60)]], 1).out, 0.5), LAG = 0.01;
const env = (a, d, s, r) => [[0, C(73, a)], [0, C(75, d)], [0, C(70, s)], [0, C(72, r)]];
const near = (got, want, tol, msg) => assert.ok(Math.abs(got - want) <= tol, `${msg}: ${got.toFixed(3)}, the unit's ${want}`);
const curve = (name, events, len, points, tol = 0.035, voiceOf = sine()) => {
  const o = render(voiceOf, events, len).out;
  for (const [t, want] of points) near(amp(o, t - LAG) / FULL, want, tol, `${name}, ${t} s`);
  return o;
};
const held = (a, d, s, r) => [...env(a, d, s, r), [0, N(60)]];
r = render(sine(), [[0, N(60)]], 0.2);
assert.deepStrictEqual({ ...r.core.env }, { on: false, a: 0, d: 0, s: 100, r: 0 }, 'off to begin with');
r = render(sine(), [[0, C(73, 64)]], 0.1);
assert.deepStrictEqual({ ...r.core.env }, { on: true, a: 50, d: 0, s: 100, r: 0 }, 'one of the four switches it on; the unit keeps round(value * 100 / 127)');
same([[75, 13, 'd'], [70, 32, 's'], [72, 95, 'r'], [73, 127, 'a']].map(([c, v, k]) => render(sine(), [[0, C(c, v)]], 0.1).core.env[k]), [10, 25, 75, 100]);
curve('attack 100', held(127, 0, 127, 0), 1.6, [[0.1, 0.115], [0.3, 0.367], [0.5, 0.604], [0.7, 0.878], [1.0, 0.789], [1.5, 0.797]]);
curve('attack 5', held(6, 0, 127, 0), 0.3, [[0.018, 0.326], [0.030, 0.603], [0.038, 0.797], [0.046, 0.993]], 0.06);   // the unit's in 4 ms steps
curve('decay 100 to sustain 0', held(0, 127, 0, 0), 1.6, [[0.1, 0.905], [0.3, 0.710], [0.5, 0.498], [0.7, 0.313], [0.8, 0.208], [1.0, 0.099], [1.5, 0.100]]);
curve('decay 50 to sustain 0', held(0, 64, 0, 0), 1, [[0.1, 0.833], [0.2, 0.666], [0.3, 0.476], [0.4, 0.289], [0.6, 0.101]]);
curve('decay 25 to sustain 0', held(0, 32, 0, 0), 1, [[0.1, 0.708], [0.2, 0.412], [0.4, 0.102]]);
curve('decay 0 to sustain 0', held(0, 0, 0, 0), 0.5, [[0.026, 0.79], [0.042, 0.674], [0.058, 0.526], [0.074, 0.372], [0.090, 0.242], [0.106, 0.101]], 0.05);
curve('decay 100 to sustain 50: the same time, to a higher level', held(0, 127, 64, 0), 1.6, [[0.3, 0.809], [0.5, 0.701], [0.7, 0.581], [1.0, 0.452]]);
for (const [s, want] of [[13, 0.169], [32, 0.274], [64, 0.448], [95, 0.623], [127, 0.796]]) curve('sustain ' + s, held(0, 20, s, 0), 2, [[1.7, want]], 0.01);
// release: on a voice whose own release is slow (R4 15), as fractions of the level when the key went up
const rel = (name, a, d, s, r, hold, points) => {
  const o = render(sine(15), [...held(a, d, s, r), [hold, F(60)]], hold + 2.6).out, at = amp(o, hold - 0.02);
  for (const [t, want] of points) near(amp(o, hold + t - LAG) / at, want, 0.045, `${name}, ${t} s after the key`);
};
rel('release 0', 0, 0, 127, 0, 0.5, [[0.05, 0.60], [0.1, 0.08], [0.15, 0]]);
rel('release 50', 0, 0, 127, 64, 0.8, [[0.2, 0.80], [0.5, 0.491], [0.8, 0.215], [1.0, 0.052], [1.2, 0]]);
rel('release 100', 0, 0, 127, 127, 0.5, [[0.5, 0.703], [1.0, 0.437], [1.5, 0.205], [2.1, 0]]);
rel('release 50 from sustain 10: the same time from a lower level', 0, 0, 13, 64, 0.8, [[0.2, 0.80], [0.5, 0.486], [1.0, 0.057], [1.2, 0]]);
rel('release 50 from the middle of attack 100', 127, 0, 127, 64, 0.4, [[0.2, 0.825], [0.5, 0.515], [1.0, 0.054], [1.2, 0]]);
// the voice's own envelope runs under it: one that ends at once is not held by a long release
r = render(sine(99), [...held(0, 0, 127, 127), [0.5, F(60)]], 1);
assert.ok(amp(r.out, 0.56) / FULL < 0.01, 'a voice with release rate 99 is gone 60 ms after the key, whatever the envelope\'s release');
assert.strictEqual(render(sine(15), [...held(0, 0, 127, 0), [0.5, F(60)]], 1).core.voices.length, 0, 'and a voice the envelope has closed is dropped');
// A knob moved under a note. Each stage goes by the time spent in it and the knobs as they are, so the level jumps;
// the release starts from what the attack or the decay last gave. The unit's levels, 50 ms apart, at these times.
const moved = (name, voiceOf, before, events, len, points, tol = 0.055) => {
  const o = render(voiceOf, [...before, [0, N(60)], ...events], len).out;
  for (const [t, want] of points) near(amp(o, t - 0.004) / FULL, want, tol, `${name}, ${t} s`);
};
moved('attack 25, 100 from 0.1 s: back down the longer slope', sine(), env(32, 0, 127, 0), [[0.1, C(73, 127)]], 1.2, [[0.15, 0.18], [0.3, 0.36], [0.5, 0.61], [0.75, 0.92], [0.95, 0.80]]);
moved('attack 100, 25 from 0.3 s: over already, so full and into the decay', sine(), env(127, 0, 127, 0), [[0.3, C(73, 32)]], 1, [[0.2, 0.24], [0.45, 0.80], [0.8, 0.80]]);
moved('decay 25, 100 from 0.15 s: back up the longer slope', sine(), env(0, 32, 0, 0), [[0.15, C(75, 127)]], 1.2, [[0.1, 0.73], [0.3, 0.71], [0.5, 0.51], [0.8, 0.21], [1.0, 0.10]]);
moved('decay 100 to sustain 0, sustain 50 from 0.3 s: the rest of the time to the new level', sine(), env(0, 127, 0, 0), [[0.3, C(70, 64)]], 1.2, [[0.2, 0.81], [0.4, 0.76], [0.6, 0.64], [0.8, 0.52], [1.0, 0.45]]);
moved('decay 100 cut to 0 at 0.3 s: at the sustain level at once, but released from where the decay was', sine(15), env(0, 127, 0, 64), [[0.3, C(75, 0)], [1.5, F(60)]], 3,
  [[0.2, 0.81], [0.4, 0.10], [1.4, 0.10], [1.6, 0.63], [2.0, 0.35], [2.4, 0.10], [2.65, 0]]);
moved('sustain 100, 0 from 0.6 s: released from the 80 % the decay ended on', sine(15), env(0, 0, 127, 64), [[0.6, C(70, 0)], [1.2, F(60)]], 2.6,
  [[0.5, 0.80], [0.8, 0.10], [1.15, 0.10], [1.3, 0.68], [1.7, 0.40], [2.1, 0.11], [2.35, 0]]);
moved('and the same after the knob came half way back', sine(15), env(0, 0, 127, 64), [[0.6, C(70, 0)], [0.9, C(70, 64)], [1.2, F(60)]], 2.6, [[0.8, 0.10], [1.0, 0.45], [1.3, 0.68], [1.7, 0.40], [2.35, 0]]);
moved('release 50, 100 from 0.3 s into it: back up the longer slope', sine(15), env(0, 0, 127, 64), [[0.5, F(60)], [0.8, C(72, 127)]], 3, [[0.7, 0.60], [0.9, 0.59], [1.5, 0.37], [2.0, 0.18], [2.6, 0]]);
moved('the sustain knob during the release changes nothing', sine(15), env(0, 0, 127, 64), [[0.5, F(60)], [0.8, C(70, 0)]], 2, [[0.7, 0.60], [1.0, 0.36], [1.3, 0.14], [1.6, 0]]);
// The envelope coming on under notes: a held one starts from the attack, one let go starts its release, from the
// 80 % the unit's envelope has kept going at while off
moved('on under a held note (sustain 127 at 0.6 s): full, the decay, 80 %', sine(), [], [[0.6, C(70, 127)]], 1.2, [[0.5, 1.00], [0.66, 0.86], [0.8, 0.80]]);
moved('on under a held note with attack 100: from nothing', sine(), [], [[0.6, C(73, 127)]], 1.6, [[0.5, 1.00], [0.7, 0.10], [0.9, 0.35], [1.1, 0.60]]);
moved('on 0.2 s after the key (release 50)', sine(15), [], [[0.5, F(60)], [0.7, C(72, 64)]], 2.2, [[0.4, 1.00], [0.8, 0.63], [1.2, 0.38], [1.6, 0.12], [1.85, 0]], 0.08);
moved('on 0.2 s after the key by the sustain knob, release 50 after it: the release is 50 from where it began', sine(15), [], [[0.5, F(60)], [0.7, C(70, 0)], [0.75, C(72, 64)]], 2.2,
  [[0.4, 1.00], [0.8, 0.66], [1.0, 0.50], [1.4, 0.21], [1.8, 0]]);
// one for every note: C4 keeps its level while E5, 1.5 s later, comes in
r = render(sine(), [...held(127, 0, 127, 0), [1.5, N(76)]], 3);
const lin = (o, f, t) => Math.pow(10, level(o, f, t, 0.03) / 20);
const c4 = [1.4, 1.7, 2.1].map(t => lin(r.out, hz(60), t)), e5 = [1.7, 1.9, 2.1, 2.6].map(t => lin(r.out, hz(76), t) / lin(r.out, hz(76), 2.7));
assert.ok(c4.every(x => Math.abs(x / c4[0] - 1) < 0.02), 'the held note stays where it is');
[[0, 0.294], [1, 0.606], [2, 0.915], [3, 0.997]].forEach(([k, want]) => near(e5[k], want, 0.05, 'the second note\'s attack, point ' + k));
// the sustain knob moved while a note is held: followed at once (the unit: within 4 ms)
r = render(sine(), [...held(0, 32, 127, 0), [1.0, C(70, 0)], [1.5, C(70, 127)]], 2);
same([0.99, 1.01, 1.49, 1.51].map(t => +(amp(r.out, t) / FULL).toFixed(2)), [0.8, 0.1, 0.1, 0.8]);
// a preset selected on the unit switches it off
r = render(sine(), [...env(127, 127, 0, 127), [0.1, [0xC0, 0]], [0.2, N(60)]], 1);
assert.strictEqual(r.core.env.on, false);
near(amp(r.out, 0.7) / FULL, 1, 0.001, 'after a program change the note is whole again');

// M-VAVE's firmware has none of these
const four = voice(v => { v.g.ALG = 0; v.ops[0].OL = 99; v.ops[2].OL = 90; [[1, 60], [3, 0], [4, 61], [5, 96]].forEach(([i, l]) => { v.ops[i].OL = l; }); });
const mods = core => [2, 4, 5, 6].map(n => core.buf[OL(n)]);
r = play(four, [[74, 127], [71, 127], [58, 127], [73, 127], [70, 0]], 'stock');
same([mods(r.core), r.core.buf[135], r.core.buf[134], r.core.env.on], [[60, 0, 61, 96], 0, 0, false], 'the stock profile ignores them');

// ---- the Engine: what is sent, and what it then knows of the unit ----
const sent = [];
Engine.out = { send: bytes => sent.push([...bytes]) };
const params = () => sent.filter(m => m[0] === 0xF0).map(m => (m[3] << 7) | m[4]).sort((a, b) => a - b);
const vced = DX7.toVced(four);
vced[135] = 3;
Engine.firmware = 'stock';
assert.strictEqual(Engine.knob(71, 127), false);
same(sent, [], 'not FM-1+VA: nothing is sent');
Engine.firmware = 'va';
Engine.setVoice(vced, 0); sent.length = 0;
assert.strictEqual(Engine.knob(71, 127), true);
same(sent, [[0xB0, 71, 127]], 'the controller, on the key channel');
sent.length = 0; Engine.setVoice(vced, 0);
same(params(), [135], 'feedback: the mirror knows the unit now has 7, so the voice\'s own 3 is sent again');
Engine.knob(58, 67); assert.strictEqual(Engine.dev[134], 16, 'algorithm: the value\'s upper five bits');
sent.length = 0; Engine.setVoice(vced, 0);
same(params(), [134]);
Engine.knob(74, 100);                                       // level 78: the mean of 60, 0, 61, 96 is 54, so 24 up
same([2, 4, 5, 6].map(n => Engine.dev[OL(n)]), [84, 24, 85, 99], 'brightness: the mirror has the levels the unit now has');
Engine.knob(74, 64);
same([2, 4, 5, 6].map(n => Engine.dev[OL(n)]), [61, 1, 62, 76], 'and follows it back: the level that stopped at 99 is no longer the voice\'s');
sent.length = 0; Engine.setVoice(vced, 0);
same(params(), [2, 4, 5, 6].map(OL).sort((a, b) => a - b), 'the voice sent again puts its own levels back, and only those');
assert.strictEqual(Engine.envOn, false);
for (const c of [73, 75, 70, 72]) Engine.knob(c, 20);
assert.strictEqual(Engine.envOn, true, 'an envelope controller: the unit\'s envelope is on from here');
sent.length = 0; Engine.setVoice(vced, 0);
same(params(), [], 'the envelope is not the voice\'s: nothing of the voice is sent again');
Engine.program(4);
same([sent, Engine.dev, Engine.envOn], [[[0xC0, 4]], null, false], 'a program change: the preset\'s voice is in the unit and its envelope is off');
sent.length = 0; Engine.knob(74, 10);
same(sent, [[0xB0, 74, 10]], 'with nothing known of the unit the controller still goes out');

// The LFO's speed and delay (parameters 137, 138) reach FM-1+VA's running LFO as CC 76 and 78 only, and the unit takes
// no notice of a controller for the value the parameter change has just put in its voice: a neighbouring value first.
const ccs = () => sent.filter(m => (m[0] & 0xF0) === 0xB0);
const lfo = vced.slice(); lfo[137] = 62; lfo[138] = 33;
sent.length = 0; Engine.setVoice(lfo, 0);
same(ccs(), [[0xB0, 76, 81], [0xB0, 76, 80], [0xB0, 78, 44], [0xB0, 78, 42]], 'with a voice: speed 62 is 80, delay 33 is 42, each after the next one up');
sent.length = 0; Engine.setVoice(lfo, 0);
same(ccs(), [], 'the same voice again: nothing');
sent.length = 0; Engine.setParam(137, 99);
same(sent.map(m => m[0] === 0xF0 ? 'p' + m[4] : m), ['p9', [0xB0, 76, 126], [0xB0, 76, 127]], 'an edit of the speed: the parameter, then the controllers (99 has no speed above it)');
sent.length = 0; Engine.setParam(138, 0);
same(ccs(), [[0xB0, 78, 1], [0xB0, 78, 0]], 'and of the delay');
Engine.firmware = 'stock'; Engine.forgetDevice(); sent.length = 0; Engine.setVoice(lfo, 0); Engine.setParam(137, 50);
same(ccs(), [], 'M-VAVE\'s firmware has one LFO speed: no controllers');
Engine.firmware = 'va';

// ---- together: the Engine's mirror and the Software FM-1 stay the same through every knob ----
const soft = new FM1Core(SR); soft.profile = 'va';
Engine.out = { send: bytes => soft.midi([...bytes]) };
Engine.forgetDevice(); Engine.setVoice(vced, 0);
let seed = 7; const rnd = n => (seed = (seed * 1103515245 + 12345) >>> 0, (seed >>> 8) % n);
for (let k = 0; k < 400; k++) {
  Engine.knob([74, 71, 58, 73, 75, 70, 72][rnd(7)], rnd(128));
  same([...Engine.dev.slice(0, 145)], [...soft.buf.slice(0, 145)], 'step ' + k);
}

// ---- FMX: which engines a knob reaches ----
const cfg = { ...FMX.defaults(), mode: 'layer', count: 2 }, st = FMX.newState(), live = { own: [null, new Uint8Array(155)] };
for (const c of [58, 71, 74]) same(FMX.route(cfg, st, C(c, 9), live), [[0, C(c, 9)]], `CC ${c} changes the voice: not for an engine with its own`);
for (const c of [70, 72, 73, 75]) same(FMX.route(cfg, st, C(c, 9), live), [[0, C(c, 9)], [1, C(c, 9)]], `CC ${c}, the envelope, is for every engine`);
const pc = FMX.route(cfg, st, [0xC0, 3], live);
same(pc[0], [0, [0xC0, 3]]);
const own = new FM1Core(SR); own.profile = 'va'; own.bank = [new Uint8Array(156)];
own.midi(C(73, 50)); const before = [...own.buf];
own.midi(pc[1][1]);
same([own.env.on, [...own.buf]], [false, before], 'a program change: an engine with its own voice keeps it, and its envelope goes off as well');

console.log('knobs: feedback, algorithm, brightness and the envelope in the Software FM-1 as measured on the unit, the Engine\'s mirror, FMX: all pass');
