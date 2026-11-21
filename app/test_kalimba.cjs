// Node self-test for the kalimba voice maker (kalimba.js): the voice it builds, and what that voice is on the
// Software FM-1 (both firmware profiles): modes where the material puts them, each a decaying sine, the upper ones
// dying faster, the twin's beat, the pluck, and what each setting changes.
//   node app/test_kalimba.cjs
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const ctx = { console, performance };
vm.createContext(ctx);
for (const f of ['dx7.js', 'fm1-synth.js', 'kalimba.js']) vm.runInContext(fs.readFileSync(__dirname + '/' + f, 'utf8'), ctx);
vm.runInContext('this.DX7 = DX7; this.FM1Core = FM1Core; this.Kalimba = Kalimba;', ctx);
const { DX7, FM1Core, Kalimba } = ctx;
const same = (a, b, msg) => assert.strictEqual(JSON.stringify(a), JSON.stringify(b), msg);
const within = (x, lo, hi, msg) => assert.ok(x >= lo && x <= hi, `${msg}: ${typeof x === 'number' ? x.toFixed(3) : x} is not in ${lo}..${hi}`);

// ---- the voice ----
const steel = Kalimba.voice();
assert.strictEqual(steel.g.ALG, 30, 'algorithm 31: five carriers, operator 6 into 5');
assert.strictEqual(steel.name, 'KLMB STEEL');
same(steel.ops.slice(0, 4).map(o => [o.MODE, o.FC, o.FF]), [[0, 1, 0], [0, 1, 0], [0, 6, 4], [0, 17, 3]], 'the fundamental, its twin, and modes at 6.24 and 17.51');
same(steel.ops.slice(4).map(o => o.MODE), [1, 1], 'the pluck is at fixed frequencies, whatever the note');
same([steel.ops[0].DT, steel.ops[1].DT], [6, 8], 'the twin is tuned apart from the fundamental, either side of the note');
same([0, 20, 60, 100].map(beat => { const v = Kalimba.voice({ beat }); return [v.ops[0].DT, v.ops[1].DT, v.ops[1].OL > 0]; }),
  [[7, 7, false], [7, 8, true], [6, 9, true], [5, 10, true]], 'beat: none (no twin), then further apart');
for (const [id] of Kalimba.MATERIALS) for (const hardness of [0, 100]) for (const decay of [0, 100]) for (const buzz of [0, 100]) {
  const v = Kalimba.voice({ material: id, hardness, decay, buzz, tone: 100 });
  same(DX7.toVced(DX7.clampVoice(DX7.clone(v))), DX7.toVced(v), id + ': every value is in its range');
  assert.strictEqual(DX7.toVced(v).length, 155);
}
same(Kalimba.clean({ material: 'tin', hardness: 400, decay: -3, tone: '70', beat: null, release: 'hold' }), { ...Kalimba.defaults(), hardness: 100, decay: 0, tone: 70 });
same(Kalimba.clean(null), Kalimba.defaults());
assert.notDeepStrictEqual(DX7.toVced(Kalimba.voice({ release: 'damp' })), DX7.toVced(Kalimba.voice()));

// ---- on the Software FM-1 ----
const SR = 44100, hz = k => 440 * Math.pow(2, (k - 69) / 12);
function render(opts, { key = 60, vel = 100, secs = 3, off = null, profile = 'stock', only = null } = {}) {
  const core = new FM1Core(SR), v = Kalimba.voice(opts);
  core.profile = profile;
  if (only) v.ops.forEach((o, i) => { if (!only.includes(i)) o.OL = 0; });
  core.buf.set(DX7.toVced(v)); core.buf[155] = 63;
  const out = new Float32Array(Math.round(SR * secs));
  core.queue([0x90, key, vel], 0);
  if (off != null) core.queue([0x80, key, 0], Math.round(off * SR));
  core.render(out, 0);
  return out;
}
// One frequency over a window (Goertzel, Hann), and all of a window, in dB.
function level(out, f, t0, dur) {
  const n = Math.round(dur * SR), s = Math.round(t0 * SR), c = 2 * Math.cos(2 * Math.PI * f / SR);
  let a = 0, b = 0;
  for (let i = 0; i < n; i++) { const x = out[s + i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / n)) + c * a - b; b = a; a = x; }
  return 10 * Math.log10((a * a + b * b - c * a * b) / (n * n / 16) + 1e-30);
}
const rms = (out, t0, dur) => { let e = 0; const s = Math.round(t0 * SR), n = Math.round(dur * SR); for (let i = 0; i < n; i++) e += out[s + i] ** 2; return 10 * Math.log10(e / n + 1e-30); };
const peak = out => out.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
const loudest = (out, guess, t0, dur) => { let best = guess, bl = -1e9; for (let f = guess * 0.97; f <= guess * 1.03; f += guess * 0.0005) { const l = level(out, f, t0, dur); if (l > bl) { bl = l; best = f; } } return best; };
// How fast a frequency falls, in dB a second, and how straight that line is (r squared): 1 is a pure decaying sine.
function fall(out, f, t0, t1, win) {
  const ts = [0, 1, 2, 3, 4, 5].map(i => t0 + i * (t1 - t0) / 5), ls = ts.map(t => level(out, f, t, win));
  const mx = ts.reduce((a, b) => a + b) / 6, my = ls.reduce((a, b) => a + b) / 6;
  const sxy = ts.reduce((a, t, i) => a + (t - mx) * (ls[i] - my), 0), sxx = ts.reduce((a, t) => a + (t - mx) ** 2, 0);
  return { rate: -sxy / sxx, r2: sxy * sxy / (sxx * ls.reduce((a, l) => a + (l - my) ** 2, 0)) };
}
// How long the whole sound takes to fall 20 dB from where it is at 30 ms.
function sustain(out) {
  const l0 = rms(out, 0.03, 0.02);
  for (let t = 0.05; t < out.length / SR - 0.03; t += 0.01) if (rms(out, t, 0.02) < l0 - 20) return t;
  return Infinity;
}

// the modes are where each material puts them, on both firmware profiles (heard without the pluck, which is noise
// over the same frequencies)
for (const profile of ['stock', 'va']) for (const [id, , mode2, mode3] of Kalimba.MATERIALS) {
  const out = render({ material: id, beat: 0, hardness: 100 }, { profile, secs: 0.3, only: [0, 2, 3] }), f = hz(60);
  for (const [r, name] of [[1, 'fundamental'], [mode2, 'mode 2'], [mode3, 'mode 3']]) {
    const cents = 1200 * Math.log2(loudest(out, f * r, 0, 0.025) / (f * r));
    within(Math.abs(cents), 0, 25, `${profile} ${id}: the ${name} is within 25 cents of ${r} x the note`);
  }
}
// a mode is a decaying sine: a straight line in dB; the higher the mode, the faster it dies
const modes = [0, 2, 3].map(i => render({ beat: 0 }, { only: [i], secs: 1.5 }));
const f0 = hz(60), d0 = fall(modes[0], f0, 0.02, 1.2, 0.08), d2 = fall(modes[1], f0 * 6.24, 0.005, 0.3, 0.02), d3 = fall(modes[2], f0 * 17.51, 0.005, 0.12, 0.02);
for (const [d, name] of [[d0, 'fundamental'], [d2, 'mode 2'], [d3, 'mode 3']]) within(d.r2, 0.995, 1.0001, `the ${name} decays as a straight line in dB`);
assert.ok(d0.rate < d2.rate && d2.rate < d3.rate, `each mode dies faster than the one below (${d0.rate.toFixed(0)}, ${d2.rate.toFixed(0)}, ${d3.rate.toFixed(0)} dB/s)`);
// tone: how much faster the upper modes die; it leaves the fundamental alone
const m2 = tone => fall(render({ beat: 0, tone }, { only: [2], secs: 0.6 }), f0 * 6.24, 0.005, 0.15, 0.02).rate;
within(m2(100) / m2(0), 3, 5, 'tone 100 against 0: mode 2 dies four times as fast (12 steps of rate)');
within(fall(render({ beat: 0, tone: 100 }, { only: [0], secs: 1.5 }), f0, 0.02, 1.2, 0.08).rate / d0.rate, 0.98, 1.02, 'and the fundamental as before');

// decay: a quarter to four times the material's own sustain
const s50 = sustain(render({ beat: 0 }, { secs: 6 }));
within(sustain(render({ beat: 0, decay: 0 }, { secs: 6 })) / s50, 0.2, 0.33, 'decay 0: about a quarter');
within(sustain(render({ beat: 0, decay: 100 }, { secs: 12 })) / s50, 3.2, 4.8, 'decay 100: about four times');
// the materials: from the longest ring to the shortest
const ring = Kalimba.MATERIALS.map(([id]) => [id, sustain(render({ material: id, beat: 0 }, { secs: 6 }))]).sort((a, b) => b[1] - a[1]).map(x => x[0]);
same(ring, ['glass', 'bronze', 'steel', 'brass', 'aluminium', 'bamboo']);
// up the keyboard the tines are shorter, and the upper modes fade out before they would fold back as wrong notes
const sus = [36, 60, 84].map(key => sustain(render({ beat: 0 }, { key, secs: 6 })));
assert.ok(sus[0] > sus[1] && sus[1] > sus[2], 'higher tines ring for less long: ' + sus.map(x => x.toFixed(2)));
for (const key of [84, 96, 103, 108]) {
  const out = render({ beat: 0, hardness: 0 }, { key, vel: 127, secs: 0.4 }), f = hz(key), own = level(out, f, 0.06, 0.1);
  let stray = -200;
  for (let q = 150; q < 21000; q += 31) if (Math.abs(q - f) > 200 && Math.abs(q - f * 6.24) > 250) stray = Math.max(stray, level(out, q, 0.06, 0.1));
  assert.ok(stray < own - 55, `key ${key}: nothing but the tine's own modes (${(stray - own).toFixed(0)} dB against the note)`);
}

// hardness: a brighter tine and more of a click; and the harder the key, the harder the pluck
const bright = (opts, o) => { const out = render({ beat: 0, ...opts }, { secs: 0.3, ...o }); return level(out, f0 * 6.24, 0.005, 0.04) - level(out, f0, 0.005, 0.04); };
within(bright({ hardness: 100 }) - bright({ hardness: 0 }), 10, 14, 'hardness 0 to 100: mode 2 up by 12 dB against the fundamental');
const click = (opts, o) => rms(render({ beat: 0, ...opts }, { only: [4, 5], secs: 0.3, ...o }), 0, 0.005);
assert.ok(click({ hardness: 100 }) > click({ hardness: 0 }) + 8, 'and a louder pluck');
assert.ok(bright({}, { vel: 127 }) > bright({}, { vel: 40 }) + 4, 'a key played harder is brighter');
assert.ok(click({}, { vel: 127 }) > click({}, { vel: 40 }) + 8, 'and clicks more');
// the pluck is a burst, over in a few hundredths of a second; buzz makes it rattle on, well past the pluck
const burst = render({ beat: 0 }, { only: [4, 5], secs: 1 });
assert.ok(rms(burst, 0.05, 0.02) < rms(burst, 0, 0.005) - 25, 'the pluck is gone after 50 ms');
const buzz = render({ beat: 0, buzz: 100 }, { only: [4, 5], secs: 1 });
assert.ok(rms(buzz, 0.2, 0.05) > rms(buzz, 0, 0.005) - 20 && rms(buzz, 0.2, 0.05) > rms(burst, 0.2, 0.05) + 40, 'buzz: still rattling after 200 ms');
// it is a rough band and not a note: no one frequency holds half of its energy (a sine alone reads 3 dB over its
// own level here); and the band sits higher the harder the pluck, from a thud to a click
function band(hardness) {
  const out = render({ beat: 0, buzz: 100, hardness }, { only: [4, 5], secs: 0.2 });
  let top = -200, sum = 0, at = 0;
  for (let q = 60; q < 16000; q += 20) { const l = level(out, q, 0.01, 0.05), p = Math.pow(10, l / 10); top = Math.max(top, l); sum += p; at += p * q; }
  return { top: top - 3 - rms(out, 0.01, 0.05), centre: at / sum };
}
const bands = [0, 50, 100].map(band);
for (const b of bands) assert.ok(b.top < -3, `the strongest frequency holds less than half the pluck's energy (${b.top.toFixed(1)} dB against all of it)`);
assert.ok(bands[1].centre > bands[0].centre * 1.6 && bands[2].centre > bands[1].centre * 1.6, 'a harder pluck is higher: ' + bands.map(b => b.centre.toFixed(0)).join(', ') + ' Hz');

// the twin: the fundamental beats, at the rate of the detune steps on each firmware (2.8 and 0.9 cents a step)
function beats(profile, beat) {
  const solo = render({ beat: 0 }, { profile, secs: 6, only: [0] }), both = render({ beat }, { profile, secs: 6, only: [0, 1] }), dips = [];
  let low = false;                                         // a dip: the two together fall under the fundamental alone
  for (let t = 0.05; t < 5.9; t += 0.01) {
    const d = level(both, f0, t, 0.04) - level(solo, f0, t, 0.04);
    if (d < -2.5 && !low) { dips.push(t); low = true; } else if (d > -1) low = false;
  }
  return dips.length > 1 ? (dips.length - 1) / (dips[dips.length - 1] - dips[0]) : 0;
}
within(beats('stock', 60), 1.1, 1.45, 'three steps apart on M-VAVE firmware: 1.27 beats a second at middle C');
within(beats('va', 100), 0.55, 0.85, 'five steps apart on FM-1+VA: 0.68 beats a second');

// letting go: the tine rings on at the rate it was dying at, or is damped
const rung = render({ beat: 0 }, { off: 0.2 }), damped = render({ beat: 0, release: 'damp' }, { off: 0.2 }), held = render({ beat: 0 });
within(rms(rung, 0.6, 0.05) - rms(held, 0.6, 0.05), -1, 1, 'ring: as if the key were still down');
assert.ok(rms(damped, 0.3, 0.05) < rms(rung, 0.3, 0.05) - 40, 'damp: silent a tenth of a second after the key is up');

// the level: a hard chord of four tines stays clear of full scale
const core = new FM1Core(SR);
core.buf.set(DX7.toVced(Kalimba.voice({ hardness: 100, buzz: 100 }))); core.buf[155] = 63;
[48, 60, 64, 67].forEach(k => core.queue([0x90, k, 127], 0));
const chord = new Float32Array(SR);
core.render(chord, 0);
within(20 * Math.log10(peak(chord)), -30, -3, 'a four-note chord at full velocity peaks below full scale (dBFS)');

console.log('kalimba: the voice, its modes, decays, pluck, twin and settings on the Software FM-1 all pass');
