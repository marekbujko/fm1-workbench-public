// Node self-test for the Software FM-1's M-VAVE V16 profile (fm1-synth.js, FM1Core.V16): eight Voices on their MIDI
// channels with their own voice, level, pan and fine tune, layers, 20 shared notes, the effects on CC 70-93, CC 7 / 11
// / 121, the effect channel's LED notes, the pedal and program change a channel; FMX with V16; and the events the speech
// tab makes for V16 (fxBase). V16 is built from M-VAVE's release notes, not measured: these check the model is what
// the comments say, not that the unit does it.
//   node app/test_v16.cjs
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const ctx = { console, Math };
vm.createContext(ctx);
for (const f of ['dx7.js', 'fm1-synth.js', 'tuning.js', 'speech.js']) vm.runInContext(fs.readFileSync(__dirname + '/' + f, 'utf8'), ctx, { filename: f });
vm.runInContext('this.DX7 = DX7; this.FM1Core = FM1Core; this.FM1T = FM1T; this.FMXMix = FMXMix; this.Tuning = Tuning; this.Speech = Speech;', ctx);
const { DX7, FM1Core, FMXMix, Tuning, Speech } = ctx;
let checks = 0;
const near = (a, b, tol, msg) => { assert.ok(Math.abs(a - b) <= tol, msg + ': ' + a.toFixed(4) + ' against ' + b.toFixed(4)); checks++; };
const ok = (c, msg) => { assert.ok(c, msg); checks++; };
const SR = 48000, at = t => Math.round(t * SR);
const N = (n, v = 100, ch = 0) => [0x90 | ch, n, v], F = (n, ch = 0) => [0x80 | ch, n, 0], CC = (c, v, ch = 0) => [0xB0 | ch, c, v];
const voiceDump = (v, ch = 0) => DX7.vcedSysex(v, ch);
const param = (p, v, ch = 0) => DX7.paramSysex(p, v, ch);

function core(profile = 'v16') { const c = new FM1Core(SR); c.profile = profile; return c; }
// Render `len` seconds: mono, or stereo when `stereo`.
function render(c, events, len, stereo = false) {
  events.forEach(([t, m]) => c.queue(m, at(t)));
  const L = new Float32Array(at(len)), R = new Float32Array(at(len)), l = new Float32Array(128), r = new Float32Array(128);
  for (let f = 0; f < L.length; f += 128) {
    if (stereo) c.render(l, f, r); else c.render(l, f);
    const k = Math.min(128, L.length - f);
    L.set(l.subarray(0, k), f); R.set(r.subarray(0, k), f);
  }
  return stereo ? [L, R] : L;
}
const rms = (x, a = 0, b = x.length) => { let s = 0; for (let i = a; i < b; i++) s += x[i] * x[i]; return Math.sqrt(s / (b - a)); };
const dB = x => 20 * Math.log10(x);
// The frequency of a steady sine, from its upward zero crossings (interpolated) between a and b.
function freq(x, a, b) {
  let first = null, last = null, n = 0;
  for (let i = a + 1; i < b; i++) if (x[i - 1] < 0 && x[i] >= 0) {
    const t = i - 1 + x[i - 1] / (x[i - 1] - x[i]);
    if (first === null) first = t; else n++;
    last = t;
  }
  return n * SR / (last - first);
}
const sine = DX7.initVoice('SINE');                      // the init voice: operator 1 alone, a sine
const FC1 = 5 * 21 + 18;                              // operator 1's coarse frequency in a VCED (operators 6 to 1)
const other = DX7.initVoice('OTHER'); other.ops[0].FC = 2; // the same an octave up

// ---- the Voices ----
let c = core();
ok(c.parts.length === 8 && c.parts.every((q, i) => q.on && q.ch === i && q.level === 100 && q.pan === 0 && q.fine === 0), 'eight Voices, Voice N on channel N, all on');
ok(c.poly() === 20 && core('stock').poly() === 16 && core('va').poly() === 16, '20 notes on V16, 16 on V15 and FM-1+VA');

// a note plays the Voices of its channel; a channel no Voice listens on is silent
render(c, [[0, N(60, 100, 0)], [0, N(62, 100, 2)], [0, N(64, 100, 9)]], 0.05);
ok(c.voices.length === 2 && c.voices[0].part === c.parts[0] && c.voices[1].part === c.parts[2], 'channel 1 plays Voice 1, channel 3 Voice 3, channel 10 nothing');
c = core(); c.setParts(c.parts.map((q, i) => ({ ...q, on: i !== 0 })));
render(c, [[0, N(60)]], 0.05);
ok(c.voices.length === 0, 'a Voice switched off does not play');

// a voice goes to the Voices on the channel it carries
c = core();
render(c, [[0, voiceDump(other, 1)], [0, param(134, 4, 2)]], 0.01);
ok(c.parts[1].buf[FC1] === 2 && c.parts[0].buf[FC1] === 1, 'a voice dump on channel 2 reaches Voice 2 only (operator 1 coarse 2)');
ok(c.parts[2].buf[134] === 4 && c.parts[0].buf[134] === 0 && c.parts[1].buf[134] === 0, 'a parameter change on channel 3 reaches Voice 3 only');
// Voices on one channel get the same voice and both play: a layer
c = core(); c.setParts(c.parts.map((q, i) => ({ ...q, ch: i < 2 ? 0 : i })));
render(c, [[0, voiceDump(other, 0)], [0.01, N(60)]], 0.05);
ok(c.voices.length === 2 && c.parts[0].buf[FC1] === 2 && c.parts[1].buf[FC1] === 2, 'two Voices on channel 1: one note, two voices, the same voice');

// each Voice's own voice is heard: Voice 1 a sine at the note, Voice 2 the octave up
c = core();
let x = render(c, [[0, voiceDump(sine, 0)], [0, voiceDump(other, 1)], [0.01, N(69, 127, 0)]], 0.3);
near(freq(x, at(0.1), at(0.3)), 440, 0.2, 'Voice 1 plays its own voice (A 440)');
c = core();
x = render(c, [[0, voiceDump(sine, 0)], [0, voiceDump(other, 1)], [0.01, N(69, 127, 1)]], 0.3);
near(freq(x, at(0.1), at(0.3)), 880, 0.3, 'Voice 2 plays its own voice (A 880)');

// fine tune: cents on the Voice's notes
for (const cents of [100, -100, 7]) {
  c = core(); c.setParts(c.parts.map((q, i) => ({ ...q, fine: i === 0 ? cents : 0 })));
  x = render(c, [[0, voiceDump(sine, 0)], [0.01, N(69, 127)]], 0.4);
  near(1200 * Math.log2(freq(x, at(0.1), at(0.4)) / 440), cents, 0.3, 'fine tune ' + cents + ' cents');
}
// level: 100 is V15's level; 50 is half the amplitude
const loud = q => { const c = core(); c.setParts(c.parts.map((p, i) => ({ ...p, level: i === 0 ? q : 100 }))); return rms(render(c, [[0, voiceDump(sine, 0)], [0.01, N(69, 127)]], 0.3), at(0.1), at(0.3)); };
const v15 = rms(render(core('stock'), [[0, voiceDump(sine, 0)], [0.01, N(69, 127)]], 0.3), at(0.1), at(0.3));
near(dB(loud(100) / v15), 0, 0.01, 'level 100 plays as loud as V15');
near(dB(loud(50) / loud(100)), dB(0.5), 0.05, 'level 50 is -6 dB');
ok(loud(0) === 0, 'level 0 is silent');

// pan: in stereo, the centre is the mono level on both sides; hard left is +3 dB left and nothing right
const pan = p => { const c = core(); c.setParts(c.parts.map((q, i) => ({ ...q, pan: i === 0 ? p : 0 }))); return render(c, [[0, voiceDump(sine, 0)], [0.01, N(69, 127)]], 0.3, true); };
let [L, R] = pan(0);
near(dB(rms(L, at(0.1), at(0.3)) / v15), 0, 0.01, 'centre: the left side at the mono level');
ok(L.every((s, i) => s === R[i]), 'centre: both sides the same');
[L, R] = pan(-50);
near(dB(rms(L, at(0.1), at(0.3)) / v15), 3.01, 0.1, 'hard left: +3 dB on the left (less a little of the output limiter)');
ok(rms(R, at(0.1), at(0.3)) < 1e-6, 'hard left: nothing on the right');
[L, R] = pan(25);
ok(rms(R, at(0.1), at(0.3)) > rms(L, at(0.1), at(0.3)) * 2, 'pan 25: mostly right');
// a layer panned apart and tuned apart: the two sides differ
c = core(); c.setParts(c.parts.map((q, i) => ({ ...q, ch: i < 2 ? 0 : i, pan: i === 0 ? -50 : i === 1 ? 50 : 0, fine: i === 1 ? 10 : 0 })));
[L, R] = render(c, [[0, voiceDump(sine, 0)], [0.01, N(69, 127)]], 0.5, true);
near(freq(L, at(0.1), at(0.5)), 440, 0.2, 'layer: the left Voice in tune');
near(1200 * Math.log2(freq(R, at(0.1), at(0.5)) / 440), 10, 0.3, 'layer: the right Voice 10 cents up');
// mono (FMX, or no right side given): pan is not heard, level is
c = core(); c.setParts(c.parts.map((q, i) => ({ ...q, pan: i === 0 ? -50 : 0, level: i === 0 ? 50 : 100 })));
near(dB(rms(render(c, [[0, voiceDump(sine, 0)], [0.01, N(69, 127)]], 0.3), at(0.1), at(0.3)) / v15), dB(0.5), 0.05, 'mono: level, no pan');
// V15 with a right side given: a copy of the left
[L, R] = render(core('stock'), [[0, voiceDump(sine, 0)], [0.01, N(69, 127)]], 0.2, true);
ok(rms(L) > 0 && L.every((s, i) => s === R[i]), 'V15 in stereo: both sides the same');

// ---- 20 notes, shared ----
c = core();
render(c, Array.from({ length: 24 }, (_, k) => [k * 0.001, N(40 + k, 100, k % 3)]), 0.05);
ok(c.voices.length === 20, '24 notes over three Voices: 20 sound');
ok(c.voices.every(v => v.key >= 44), 'the four oldest were stolen');
c = core('stock');
render(c, Array.from({ length: 20 }, (_, k) => [k * 0.001, N(40 + k)]), 0.05);
ok(c.voices.length === 16, 'V15: 16');

// ---- controllers ----
// the effects: CC 70-93 on the effect channel, in the old order; CC 0-23 no longer reach them
c = core();
render(c, [[0, CC(0, 1, 1)], [0, CC(4, 1, 1)]], 0.01);
ok(!c.fx.filtOn && !c.fx.revOn, 'V16: CC 0 and 4 on the effect channel do nothing');
render(c, [[0, CC(70, 1, 1)], [0, CC(72, 30, 1)], [0, CC(74, 1, 1)], [0, CC(81, 77, 1)], [0, CC(93, 55, 1)]], 0.01);
ok(c.fx.filtOn && c.fx.cc[2] === 30 && c.fx.revOn && c.fx.cc[11] === 77 && c.fx.cc[23] === 55, 'V16: CC 70 filter on, 72 cutoff, 74 reverb on, 81 delay mix, 93 phaser mix');
c = core();
render(c, [[0, CC(70, 1, 0)]], 0.01);
ok(!c.fx.filtOn, 'V16: CC 70 on a key channel is not an effect');
c = core('stock');
render(c, [[0, CC(70, 1, 1)], [0, CC(0, 1, 1)]], 0.01);
ok(c.fx.filtOn && c.fx.cc[0] === 1, 'V15: CC 0 switches the filter, CC 70 does nothing');
// the right side's effects follow the left's
c = core(); c.setParts(c.parts.map((q, i) => ({ ...q, pan: 0 })));
render(c, [[0, CC(74, 1, 1)], [0, voiceDump(sine, 0)], [0.01, N(69, 127)], [0.05, F(69)], [0.1, CC(77, 90, 1)]], 0.3, true);
ok(c.right && c.right.fx.revOn && c.right.fx.cc[7] === 90, 'stereo: the right side has the same effects');

// CC 7: master volume, on any channel, everything
const quiet = () => { const c = core(); c.volume = 0.1; return c; };   // below the output limiter
const cc7 = (v, ch) => rms(render(quiet(), [[0, voiceDump(sine, 0)], [0, voiceDump(sine, 1)], [0, CC(7, v, ch)], [0.01, N(69, 127, 0)], [0.01, N(69, 127, 1)]], 0.3), at(0.1), at(0.3));
near(dB(cc7(64, 0) / cc7(127, 0)), dB(Math.pow(64 / 127, 1.09)), 0.05, 'CC 7 64: FM-1+VA\'s curve');
near(dB(cc7(64, 5) / cc7(127, 5)), dB(Math.pow(64 / 127, 1.09)), 0.05, 'CC 7 on any channel turns everything down');
// CC 11: expression of the Voices on that channel, the notes that sound too; CC 121 puts it back
c = core();
x = render(c, [[0, voiceDump(sine, 0)], [0, voiceDump(sine, 1)], [0.01, N(69, 127, 0)], [0.1, CC(11, 64, 0)], [0.2, CC(11, 0, 1)], [0.3, CC(121, 0, 0)]], 0.4);
near(dB(rms(x, at(0.13), at(0.2)) / rms(x, at(0.03), at(0.1))), dB(64 / 127), 0.1, 'CC 11 64 turns the sounding note down');
near(dB(rms(x, at(0.23), at(0.3)) / rms(x, at(0.13), at(0.2))), 0, 0.05, 'CC 11 on channel 2 leaves channel 1 alone');
near(dB(rms(x, at(0.33), at(0.4)) / rms(x, at(0.03), at(0.1))), 0, 0.1, 'CC 121 puts expression back');
ok(c.parts[1].expr === 0 && c.parts[0].expr === 1, 'expression a Voice');

// the effect channel's notes 0-26 light the keys and make no sound; above, they play its Voice
c = core();
render(c, [[0, N(20, 100, 1)], [0, N(26, 100, 1)]], 0.02);
ok(c.voices.length === 0, 'notes 0-26 on the effect channel: no sound');
render(c, [[0, N(27, 100, 1)], [0, N(20, 100, 0)]], 0.02);
ok(c.voices.length === 2, 'note 27 on the effect channel, note 20 on the key channel: both play');

// a Voice moved to another channel while its note is held: the note-off on the old channel still ends it
c = core();
render(c, [[0, N(60, 100, 0)]], 0.01);
c.setParts(c.parts.map((q, i) => ({ ...q, ch: i === 0 ? 5 : i })));
render(c, [[0.02, F(60, 0)]], 0.02);
ok(c.voices.every(v => !v.down), 'a note-off on the channel the note came on releases it after its Voice moved');

// the pedal holds the Voices of its channel
c = core();
render(c, [[0, CC(64, 127, 0)], [0, N(60, 100, 0)], [0, N(62, 100, 1)], [0.01, F(60, 0)], [0.01, F(62, 1)]], 0.02);
{ const a = c.voices.find(v => v.key === 60), b = c.voices.find(v => v.key === 62);   // (the init voice's release is over at once)
  ok(a && a.held && (!b || (!b.down && !b.held)), 'the pedal on channel 1 holds its note; channel 2 releases'); }
render(c, [[0.03, CC(64, 0, 0)]], 0.03);
ok(c.voices.every(v => !v.held), 'the pedal up releases it');

// program change: the Voices of its channel take that voice of the last bank
c = core();
const bank = Array.from({ length: 32 }, (_, k) => { const v = DX7.initVoice('B' + k); v.ops[0].FC = 1 + (k % 8); return v; });
render(c, [[0, DX7.vmemSysex(bank, 0)], [0.01, [0xC2, 5]]], 0.02);
ok(c.parts[2].buf[FC1] === 6 && c.parts[0].buf[FC1] === 1, 'program 6 on channel 3: Voice 3 has bank voice 6');

// settings are clamped; moving a sounding Voice's level is heard at once
c = core(); c.setParts([{ ch: 40, level: 300, pan: -99, fine: 500 }]);
ok(c.parts[0].ch === 15 && c.parts[0].level === 100 && c.parts[0].pan === -50 && c.parts[0].fine === 100 && c.parts[0].on, 'clamped');
c = core();
x = render(c, [[0, voiceDump(sine, 0)], [0.01, N(69, 127)]], 0.1);
c.setParts(c.parts.map((q, i) => ({ ...q, level: i === 0 ? 25 : 100 })));
const after = render(c, [], 0.1);
near(dB(rms(after, at(0.05), at(0.1)) / rms(x, at(0.05), at(0.1))), dB(0.25), 0.1, 'a sounding note follows its Voice\'s level');

// ---- FMX with V16 ----
const m = new FMXMix(SR); m.setCount(2); m.set('profile', 'v16'); m.place([[1, 0], [0, 1]]);
m.v16(Array.from({ length: 8 }, (_, i) => ({ on: true, ch: i, level: i === 0 ? 50 : 100, pan: 0, fine: 0 })));
ok(m.cores.every(k => k.parts[0].level === 50), 'FMX: every engine takes the Voices');
m.setCount(3);
ok(m.cores[2].parts[0].level === 50 && m.cores[2].parts[0].buf !== m.cores[0].parts[0].buf, 'FMX: a new engine starts with engine A\'s Voices, its own copy');
m.clean(2);
ok(m.twins[0][0].parts[0].level === 50 && m.twins[0][0].profile === 'v16', 'FMX clean: the staggered cores have them too');
m.queue(0, voiceDump(sine, 0), 0); m.queue(0, N(69, 127), at(0.01));
const l = new Float32Array(128), r = new Float32Array(128); let e = 0;
for (let f = 0; f < at(0.2); f += 128) { m.render(l, r, f); if (f > at(0.1)) e += rms(l) ** 2; }
ok(e > 0 && m.cores[0].voices.length === 1, 'FMX: an engine on V16 plays');
const budget = new FMXMix(SR); budget.setCount(1); budget.set('profile', 'v16'); budget.budget = 100;
for (let k = 0; k < 24; k++) budget.queue(0, N(40 + k), 0);
budget.render(l, r, 0);
ok(budget.cores[0].voices.length === 20, 'FMX: one engine on V16 keeps 20 notes');

// ---- the rest of the app's V16 ----
ok(Tuning.DETUNE_CENTS.v16 === 2.8, 'V16 detunes as V15 (no synthesis change in its notes)');
const sp = Speech.toEvents([{ v: DX7.initVoice('S'), key: 45, start: 0, dur: 28, pitch: 45 }], { sync: false, fx: [[4, 1], [7, 40]], fxCh: 1, fxBase: 70 });
const fxEv = sp.filter(ev => ev.b[0] === 0xB1).map(ev => ev.b[1]);
ok(JSON.stringify(fxEv) === JSON.stringify([74, 77, 74]), 'speech on V16: its effects on CC 74/77, switched off at the end on 74');

console.log('test_v16: ' + checks + ' checks passed');
