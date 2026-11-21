// Node self-test for the pattern tools (patgen.js): the acid line, dice, reverse and shift, and an acid line as sound
// from the Software FM-1.
//   node app/test_patgen.cjs
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const ctx = { console, performance };
vm.createContext(ctx);
for (const f of ['dx7.js', 'fm1-synth.js', 'patgen.js']) vm.runInContext(fs.readFileSync(__dirname + '/' + f, 'utf8'), ctx);
vm.runInContext('this.DX7 = DX7; this.FM1Core = FM1Core; this.PatGen = PatGen;', ctx);
const { FM1Core, PatGen } = ctx;
const same = (a, b, msg) => assert.strictEqual(JSON.stringify(a), JSON.stringify(b), msg);

// the dice can be thrown again
const a = PatGen.rng(7), b = PatGen.rng(7), c = PatGen.rng(8);
const throws = [0, 1, 2, 3, 4].map(() => a());
same(throws, [0, 1, 2, 3, 4].map(() => b()), 'the same seed, the same throws');
assert.ok(throws.every(x => x >= 0 && x < 1) && throws[0] !== c());

// ---- the acid line ----
const minor = [0, 3, 5, 7, 10];
const line = (seed, over = {}) => PatGen.acid(16, { scale: minor, ...over }, PatGen.rng(seed));
same(line(1), line(1), 'the same seed, the same line');
assert.notDeepStrictEqual(line(1), line(2));
for (let seed = 1; seed <= 40; seed++) {
  const l = line(seed);
  assert.strictEqual(l.length, 16);
  assert.ok(l[0].on, 'the first step is a note');
  for (const [i, s] of l.entries()) {
    if (!s.on) { same(s, PatGen.newStep(), 'a rest is an empty step'); continue; }
    assert.ok(s.pitch >= 0 && s.pitch <= 24 && minor.includes(s.pitch % 12), `step ${i}: ${s.pitch} is in the scale, within two octaves`);
    if (s.slide) assert.ok(l[(i + 1) % 16].on, 'a slide goes into a note');
  }
}
const count = (over, what) => { let n = 0; for (let seed = 1; seed <= 60; seed++) n += line(seed, over).filter(what).length; return n / 60; };
assert.ok(count({ density: 100 }, s => s.on) === 16 && count({ density: 0 }, s => s.on) === 1, 'density: every step, or only the first');
const half = count({ density: 50 }, s => s.on);
assert.ok(half > 7 && half < 10, `density 50: about half the steps (${half.toFixed(1)})`);
assert.ok(count({ accents: 0 }, s => s.acc) === 0 && count({ slides: 0 }, s => s.slide) === 0 && count({ accents: 100, density: 100 }, s => s.acc) === 16);
assert.ok(count({ octaves: 1 }, s => s.pitch > 12) === 0 && count({ octaves: 2 }, s => s.pitch > 12) > 0, 'octaves: how far up the line goes');
assert.ok(count({}, s => s.on && s.pitch === 0) > count({}, s => s.on && s.pitch === 5) * 2, 'the line keeps coming home to the track\'s note');
same(PatGen.acid(5, { scale: [0, 2, 4, 5, 7, 9, 11] }, PatGen.rng(3)).length, 5);

// ---- dice, reverse, shift ----
const track = Array.from({ length: 64 }, PatGen.newStep);
[0, 4, 8, 12].forEach(i => { track[i].on = true; track[i].pitch = i; });
track[20].on = true;                                         // past the track's length
const rolled = PatGen.dice(track, 16, 50, PatGen.rng(5));
assert.ok(track[0].on && track[4].pitch === 4, 'the track itself is not touched');
assert.notDeepStrictEqual(rolled.slice(0, 16), track.slice(0, 16));
same(rolled.slice(16), track.slice(16), 'steps past the length are left alone');
same(PatGen.dice(track, 16, 50, PatGen.rng(5)), rolled, 'the same seed, the same variation');
let changed = 0;
for (let seed = 1; seed <= 50; seed++) changed += PatGen.dice(track, 16, 25, PatGen.rng(seed)).slice(0, 16).filter((s, i) => JSON.stringify(s) !== JSON.stringify(track[i])).length;
assert.ok(changed / 50 > 1 && changed / 50 <= 8, `a quarter of the steps are thrown, some change (${(changed / 50).toFixed(1)} of 16)`);
for (let seed = 1; seed <= 50; seed++) for (const s of PatGen.dice(track, 16, 100, PatGen.rng(seed)))
  assert.ok(s.vel >= 1 && s.vel <= 127 && s.rat >= 1 && s.rat <= 2 && s.pitch >= 0 && s.pitch <= 12, 'every value stays in its range');
const on = t => t.map((s, i) => s.on ? i : -1).filter(i => i >= 0);
same(on(PatGen.reverse(track, 16)), [3, 7, 11, 15, 20], 'turned round, within its length');
same(PatGen.reverse(track, 16)[15].pitch, 0);
same(on(PatGen.shift(track, 16, 1)), [1, 5, 9, 13, 20], 'a step later');
same(on(PatGen.shift(track, 16, -1)), [3, 7, 11, 15, 20], 'a step earlier: the first comes in at the end');
same(PatGen.shift(PatGen.shift(track, 16, 3), 16, -3), track, 'there and back');
same(PatGen.reverse(PatGen.reverse(track, 12), 12), track);

// ---- on the Software FM-1: an acid line as sound ----
// The line at 1/16 and 125 a minute (a step every 120 ms) from C2, on the init voice (one sine): each note at its pitch.
const SR = 44100, core = new FM1Core(SR), acid = line(11, { density: 80 }), step = 0.12;
acid.forEach((s, i) => { if (s.on) { core.queue([0x90, 36 + s.pitch, 100], Math.round(i * step * SR)); core.queue([0x80, 36 + s.pitch, 0], Math.round((i + 0.8) * step * SR)); } });
const audio = new Float32Array(Math.round(16 * step * SR));
core.render(audio, 0);
const level = (f, t0, dur) => {
  const n = Math.round(dur * SR), s0 = Math.round(t0 * SR), k = 2 * Math.cos(2 * Math.PI * f / SR);
  let x1 = 0, x2 = 0;
  for (let i = 0; i < n; i++) { const x = audio[s0 + i] + k * x1 - x2; x2 = x1; x1 = x; }
  return 10 * Math.log10((x1 * x1 + x2 * x2 - k * x1 * x2) / (n * n / 4) + 1e-30);
};
const hz = n => 440 * Math.pow(2, (n - 69) / 12), heard = acid.filter(s => s.on).length;
assert.ok(heard >= 8, 'a line with notes in it');
acid.forEach((s, i) => {
  const own = level(hz(36 + (s.on ? s.pitch : 0)), i * step + 0.015, 0.075);
  if (!s.on) return;
  assert.ok(own > -30, `step ${i}: its note sounds (${own.toFixed(1)} dB)`);
  for (const p of new Set(acid.filter(x => x.on).map(x => x.pitch))) if (Math.abs(p - s.pitch) > 2) assert.ok(level(hz(36 + p), i * step + 0.015, 0.075) < own - 10, `step ${i}: and not the note ${p} semitones up`);
});

console.log('patgen: the acid line, dice, reverse, shift and a line on the Software FM-1 all pass');
