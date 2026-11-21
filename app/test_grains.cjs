// Node self-test for the grain clouds (grains.js): a grain's note, time and voice, what a cloud sends through the
// Engine and when, and the sound of one on the Software FM-1.
//   node app/test_grains.cjs
const fs = require('fs'), vm = require('vm'), assert = require('assert');
let now = 1000, worker = null;
const ctx = {
  performance: { now: () => now }, console,
  Worker: class { constructor() { worker = this; } postMessage() {} }, URL: { createObjectURL: () => '' }, Blob: class {},
};
vm.createContext(ctx);
for (const f of ['dx7.js', 'fm1-synth.js', 'tuning.js', 'unit.js', 'additive.js', 'patgen.js', 'grains.js', 'engine.js']) vm.runInContext(fs.readFileSync(__dirname + '/' + f, 'utf8'), ctx);
vm.runInContext('this.DX7 = DX7; this.FM1Core = FM1Core; this.Grains = Grains; this.Engine = Engine; this.PatGen = PatGen; this.Additive = Additive;', ctx);
const { DX7, FM1Core, Grains, Engine, PatGen, Additive } = ctx;
const same = (a, b, msg) => assert.strictEqual(JSON.stringify(a), JSON.stringify(b), msg);
const cfg = over => Grains.clean({ ...Grains.defaults(), on: true, ...over });

// ---- settings
same(Grains.clean(null), Grains.defaults());
same(Grains.clean({ on: 1, density: 500, length: 1, jitter: -5, scatter: 99, octaves: 'x', timbre: null }),
  { on: true, density: 60, length: 8, jitter: 0, scatter: 24, octaves: 0, timbre: 0, soften: 50 }, 'kept inside their ranges');

// ---- one grain
let rand = PatGen.rng(7);
let gs = Array.from({ length: 2000 }, () => Grains.grain(cfg({ density: 20, jitter: 100, scatter: 5, octaves: 2 }), [60, 67], 100, rand));
assert.ok(gs.every(g => [60, 67].some(n => [0, 12, 24].some(o => Math.abs(g.note - n - o) <= 5))), 'a held note, up to 5 semitones off it, up to two octaves up');
assert.ok(gs.some(g => g.note < 60) && gs.some(g => g.note > 67 + 24) && new Set(gs.map(g => g.note)).size > 30, 'spread over all of that');
assert.ok(gs.every(g => Math.abs(g.at) <= 25) && gs.some(g => g.at < -20) && gs.some(g => g.at > 20), 'jitter 100: up to half the time between grains either way (50 ms apart)');
assert.ok(gs.every(g => g.vel >= 80 && g.vel <= 100 && g.length === 60));
gs = Array.from({ length: 200 }, () => Grains.grain(cfg({ jitter: 0, scatter: 0, octaves: 0 }), [60], 100, rand));
assert.ok(gs.every(g => g.note === 60 && g.at === 0), 'nothing scattered: the note itself, on the beat');

// ---- a grain's voice: the carriers' attack and release for soften, the modulators' levels for timbre
const v = DX7.initVoice('GRAIN'); v.g.ALG = 0; v.ops[1].OL = 80; v.ops[2].OL = 90; v.ops[3].OL = 70;        // algorithm 1: carriers 1 and 3
const base = DX7.toVced(v), at = (n, k) => (6 - n) * 21 + k;
let gv = Grains.voice(base, cfg({ length: 80, soften: 100, timbre: 0 }), rand);
const diff = (a, b) => a.map((x, i) => x !== b[i] ? i : -1).filter(i => i >= 0);
same(diff(gv, base), [at(3, 0), at(3, 3), at(1, 0), at(1, 3)].sort((a, b) => a - b), 'soften: the carriers\' first and last rates, nothing else');
assert.ok(Math.abs(Additive.riseMs(Additive.speedOf(gv[at(1, 0)])) / 40 - 1) < 0.35, 'an attack of half the grain');
assert.ok(gv[at(1, 3)] < 99 && Grains.voice(base, cfg({ length: 20, soften: 100 }), rand)[at(1, 0)] > gv[at(1, 0)], 'a shorter grain, a quicker attack');
same(diff(Grains.voice(base, cfg({ soften: 0, timbre: 0 }), rand), base), [], 'neither: the voice as it is');
const downs = new Set();
for (let k = 0; k < 300; k++) {
  gv = Grains.voice(base, cfg({ soften: 0, timbre: 100 }), rand);
  const d = base[at(2, 16)] - gv[at(2, 16)];
  downs.add(d);
  same([base[at(4, 16)] - gv[at(4, 16)], gv[at(1, 16)], gv[at(3, 16)]], [d, base[at(1, 16)], base[at(3, 16)]], 'timbre: every modulator down by the same, the carriers as they are');
}
assert.ok(Math.min(...downs) === 0 && Math.max(...downs) === 30 && downs.size > 20, 'by 0 to 30 levels at 100');

// ---- a cloud through the Engine
const sent = [];
Engine.out = { send: (bytes, t) => sent.push([+(t || now).toFixed(2), [...bytes]]) };
Engine.timing = 'timestamp';
const tick = to => { while (now < to) { now = Math.min(to, now + 5); if (worker && worker.onmessage) worker.onmessage(); } };
const ons = () => sent.filter(m => (m[1][0] & 0xF0) === 0x90).map(m => [m[0], m[1][1]]);
const offs = () => sent.filter(m => (m[1][0] & 0xF0) === 0x80);
const params = () => sent.filter(m => m[1][0] === 0xF0).map(m => (m[1][3] << 7) | m[1][4]);
Engine.setVoice(base, 0); sent.length = 0;
const G = Grains.player({ engine: Engine, voice: () => base, mask: () => 63, rand: PatGen.rng(3) });
G.set(cfg({ density: 40, length: 20, jitter: 0, soften: 0 }));
let t0 = now;
G.down(60, 100);
assert.ok(G.running);
tick(t0 + 1020);
let o = ons().filter(m => m[0] < t0 + 1020);
assert.ok(Math.abs(o.length - 40) <= 1, `40 grains a second: ${o.length} in the first second`);
assert.ok(o.every((m, i) => i === 0 || Math.abs(m[0] - o[i - 1][0] - 25) < 0.01), 'no jitter: 25 ms apart');
assert.ok(o.every(m => m[1] === 60) && params().length === 0, 'the note held, and no change to the voice');
G.up(60);
tick(now + 400);
assert.ok(!G.running, 'no key, no cloud');
same(offs().length, ons().length, 'every grain is ended');
const lens = ons().map(([t, k], i) => sent.filter(m => (m[1][0] & 0xF0) === 0x80 && m[0] > t)[0][0] - t);
assert.ok(lens.every(l => Math.abs(l - 20) < 0.01), 'each 20 ms long');
// jitter, scatter, and a chord
sent.length = 0;
G.set(cfg({ density: 30, length: 20, jitter: 100, scatter: 7, octaves: 1, soften: 0 }));
t0 = now; G.down(60, 100); G.down(64, 90); tick(t0 + 2000); G.up(60); G.up(64); tick(now + 300);
o = ons();
assert.ok(Math.abs(o.length - 60) <= 3, `30 a second for two seconds: ${o.length}`);
const gaps = o.map((m, i) => i ? m[0] - o[i - 1][0] : 33.3).slice(1);
assert.ok(Math.min(...gaps) >= 0 && Math.max(...gaps) > 45 && gaps.some(g => g < 20), 'jittered: uneven, and never out of order');
assert.ok(new Set(o.map(m => m[1])).size > 12 && o.every(m => m[1] >= 53 && m[1] <= 64 + 7 + 12), 'pitches scattered about both notes');
// soften and timbre: each grain takes its voice with it, and the editor's voice is put back at the end
sent.length = 0;
G.set(cfg({ density: 20, length: 40, jitter: 0, soften: 60, timbre: 80 }));
t0 = now; G.down(60, 100); tick(t0 + 1000);
const during = params();
assert.ok(during.includes(at(1, 0)) && during.includes(at(1, 3)) && during.includes(at(2, 16)), 'the carriers\' rates and the modulators\' levels are sent');
assert.ok(during.every(p => [at(1, 0), at(1, 3), at(3, 0), at(3, 3), at(2, 16), at(4, 16), at(5, 16), at(6, 16)].includes(p)), 'and nothing else');
assert.ok(during.length < 20 * 8, 'only what changes from grain to grain');
G.up(60); tick(now + 400);
same([...Engine.dev.slice(0, 145)], [...base.slice(0, 145)].map((x, p) => p === 144 ? 24 : x), 'the cloud over, the unit holds the editor\'s voice again');
// over an Additive stack a grain is still one note, of the editor's voice: the stack would strike it once for each
// of its voices, undo the grain's own voice and send its changes thirty times a second
sent.length = 0;
const stack = Additive.voices(Additive.recipe('saw', 12), { voices: 2 }).map(x => DX7.toVced(x));
Engine.setVoice(stack[0], now); tick(now + 100);
Engine.layers = stack;
Engine.note(72, 100, now + 5, 50, true); tick(now + 200);
same(ons().map(m => m[1]), [72, 72], 'a key by itself is struck once for each voice of the stack');
for (const over of [{ soften: 0, timbre: 0 }, { soften: 60, timbre: 0 }]) {
  sent.length = 0;
  const S = Grains.player({ engine: Engine, voice: () => stack[0], mask: () => 63, rand: PatGen.rng(11) });
  S.set(cfg({ density: 20, length: 20, jitter: 0, ...over }));
  t0 = now; S.down(60, 100); tick(t0 + 1000); S.up(60); tick(now + 300);
  const k = ons(), gap = k.map((m, i) => i ? m[0] - k[i - 1][0] : 50).slice(1);
  assert.ok(Math.abs(k.length - 20) <= 3 && Math.min(...gap) > 40, `a grain of a cloud over a stack is one note-on (${k.length} in a second, ${Math.min(...gap).toFixed(1)} ms apart at least)`);
  assert.ok(params().length <= 24, `and the stack's other voice is not sent (${params().length} parameter changes)`);
  assert.strictEqual(sent.filter(m => (m[1][0] & 0xF0) === 0x80).length, k.length, 'a note-off for each');
}
Engine.layers = null; Engine.setVoice(base, now); tick(now + 100);
// Two physical keys snapped to one pitch retain independent ownership and velocity.
for (const released of [60, 61]) {
  const shared = Grains.player({ engine: Engine, voice: () => base, mask: () => 63, rand: () => 0.5 });
  shared.set(cfg({ density: 20, length: 20, jitter: 0, soften: 0 }));
  shared.down(60, 40, 60); shared.down(60, 110, 61); shared.up(60, released);
  sent.length = 0; tick(now + 200);
  assert.ok(shared.running && ons().length > 0, 'another physical key still holds the shared pitch');
  assert.ok(sent.filter(m => (m[1][0] & 0xf0) === 0x90).every(m => m[1][2] === (released === 60 ? 99 : 36)), 'the remaining owner supplies its velocity');
  shared.up(60, released === 60 ? 61 : 60); tick(now + 300);
  assert.ok(!shared.running, 'the last owner releases the cloud');
}
// switched off under a held key, and panic
sent.length = 0; G.set(cfg({ soften: 0 })); G.down(60, 100); tick(now + 200); G.set({ ...G.cfg, on: false }); const n = ons().length; tick(now + 400);
assert.ok(!G.running && ons().length === n, 'switched off: no more grains');
G.set(cfg({})); G.down(60, 100); tick(now + 100); G.reset(); assert.ok(!G.running);
Engine.panic();

// ---- the sound of a cloud: the Engine's messages into the Software FM-1
const SR = 44100, core = new FM1Core(SR), out = new Float32Array(SR * 3);
t0 = now;
Engine.out = { send: (bytes, t) => core.queue([...bytes], Math.round(((t || now) - t0) / 1000 * SR)) };
Engine.forgetDevice(); Engine.setVoice(base, now);
const H = Grains.player({ engine: Engine, voice: () => base, mask: () => 63, rand: PatGen.rng(5) });
H.set(cfg({ density: 25, length: 40, jitter: 50, scatter: 3, soften: 80, timbre: 50 }));
H.down(60, 100); tick(t0 + 2000); H.up(60); tick(now + 500);
core.render(out, 0);
const rms = (a, b) => { let e = 0; for (let i = Math.round(a * SR); i < Math.round(b * SR); i++) e += out[i] * out[i]; return 10 * Math.log10(e / ((b - a) * SR) + 1e-20); };
assert.ok(rms(0.2, 1.9) > -40, `a cloud is heard (${rms(0.2, 1.9).toFixed(1)} dB)`);
assert.ok(rms(2.6, 3.0) < rms(0.2, 1.9) - 50, 'and ends with its keys');
// its loudness goes up and down with the grains: 25 a second
const env = []; for (let i = 0; i + 441 <= SR * 2; i += 441) { let e = 0; for (let k = i; k < i + 441; k++) e += out[k] * out[k]; env.push(Math.sqrt(e / 441)); }
let dips = 0; for (let i = 1; i < env.length - 1; i++) if (env[i] < env[i - 1] && env[i] <= env[i + 1]) dips++;
assert.ok(dips > 25 && dips < 80, `grains, not one held note: ${dips} dips in two seconds`);

console.log('grains: a grain\'s note, time and voice, a cloud through the Engine, and its sound on the Software FM-1 all pass');
