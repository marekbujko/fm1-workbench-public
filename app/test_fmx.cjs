// Node self-test for FMX (fmx.js, FMXMix and FMXRoom in fm1-synth.js): which engine gets which message, where the
// engines sit, how much the device can render, offline renders of the mix, and the room.
//   node app/test_fmx.cjs
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const ctx = { console, performance };
vm.createContext(ctx);
for (const f of ['dx7.js', 'fm1-synth.js', 'fmx.js']) vm.runInContext(fs.readFileSync(__dirname + '/' + f, 'utf8'), ctx);
vm.runInContext('this.DX7 = DX7; this.FMX = FMX; this.FM1Core = FM1Core; this.FMXMix = FMXMix; this.FMXRoom = FMXRoom; this.FM1T = FM1T;', ctx);
const { DX7, FMX, FM1Core, FMXMix, FMXRoom, FM1T } = ctx;
const same = (a, b, msg) => assert.strictEqual(JSON.stringify(a), JSON.stringify(b), msg);
const on = (k, v = 100) => [0x90, k, v], off = k => [0x80, k, 0];
const cfg = over => ({ ...FMX.defaults(), ...over });
const edit = DX7.paramSysex(10, 5);
const voice = (trn = 24) => { const v = Array.from(DX7.toVced(DX7.initVoice())); v[144] = trn; return v; };

// ---- two engines ----
// unison: every note and every voice edit to both; an engine's octave follows its note-off even if it changes
let st = FMX.newState(), c = cfg({ mode: 'unison', count: 2, octaves: [0, 1] });
same(FMX.route(c, st, on(60)), [[0, on(60)], [1, on(72)]]);
same(FMX.route(c, st, edit), [[0, edit], [1, edit]]);
c.octaves = [0, 0];
same(FMX.route(c, st, off(60)), [[0, off(60)], [1, off(72)]]);
same(FMX.route(c, st, off(60)), [[0, off(60)]], 'a stray note-off goes where one FM-1 would get it');

// layer: notes to both; voice data to the engines that follow the editor; controllers and bend to both
st = FMX.newState(); c = cfg({ mode: 'layer', count: 2, octaves: [0, -1] });
let live = { own: [null, voice()] };
same(FMX.route(c, st, on(60), live), [[0, on(60)], [1, on(48)]]);
same(FMX.route(c, st, edit, live), [[0, edit]]);
same(FMX.route(c, st, [0xB1, 1, 64], live), [[0, [0xB1, 1, 64]], [1, [0xB1, 1, 64]]]);
same(FMX.route(c, st, [0xE0, 0, 96], live), [[0, [0xE0, 0, 96]], [1, [0xE0, 0, 96]]]);
same(FMX.route(c, st, [0xB0, 76, 10], live), [[0, [0xB0, 76, 10]]], 'FM-1+VA LFO speed is the voice: not for an own voice');
same(FMX.route(c, st, [0xC0, 3], live), [[0, [0xC0, 3]], [1, [0xF0, 0x7D, 0x45, 0xF7]]], "a program change is voice data; the engine that keeps its voice is only told that FM-1+VA's envelope is off");
same(FMX.route(c, st, on(5), live), [[0, on(5)]], 'a key B cannot reach plays on A alone');
same(FMX.route(c, st, off(5), live), [[0, off(5)]]);
// an engine without its own voice follows the editor, in layer too (not left on INIT VOICE, e.g. after a reload)
same(FMX.route(c, st, edit, {}), [[0, edit], [1, edit]]);

// split: below the split key A, from it up B; the split is where the key was played, before A's transpose
st = FMX.newState(); c = cfg({ mode: 'split', count: 2, splits: FMX.defaultSplits(2) });
assert.strictEqual(c.splits[1], 60);
same(FMX.route(c, st, on(59)), [[0, on(59)]]);
same(FMX.route(c, st, on(60)), [[1, on(60)]]);
same(FMX.route(c, st, off(60)), [[1, off(60)]]);
same(FMX.route(c, st, off(59)), [[0, off(59)]]);
// A's voice is transposed down an octave (the Engine sends 50 for 62), B's own voice is not: B hears 62
live = { own: [null, voice(24)], trn: -12 };
same(FMX.route(c, st, on(50), live), [[1, on(62)]]);
// a microtuning may send another key than the one played: the Engine says which note it is
same(FMX.route(c, FMX.newState(), on(61), { played: { key: 61, note: 59 } }), [[0, on(61)]]);

// rotate: notes in turn, each note-off to the engine that has the note, one register for all
st = FMX.newState(); c = cfg({ mode: 'rotate', count: 2, octaves: [0, 2] });
same(FMX.route(c, st, on(60)), [[0, on(60)]]);
same(FMX.route(c, st, on(64)), [[1, on(64)]]);
same(FMX.route(c, st, on(67)), [[0, on(67)]]);
same(FMX.route(c, st, off(64)), [[1, off(64)]]);
same(FMX.route(c, st, off(60)), [[0, off(60)]]);
assert.ok(FMX.shared('rotate') && FMX.shared('unison') && !FMX.shared('layer') && !FMX.shared('split'));
// the same key twice before its note-off: one note-off releases both, as on one FM-1
st = FMX.newState();
FMX.route(c, st, on(62)); FMX.route(c, st, on(62));
same(FMX.route(c, st, off(62)), [[0, off(62)], [1, off(62)]]);

// ---- more engines ----
// rotate prefers an engine with no note: a chord spreads over the engines, the next note goes to the one let go
st = FMX.newState(); c = cfg({ mode: 'rotate', count: 4 });
same([60, 64, 67].map(k => FMX.route(c, st, on(k))[0][0]), [0, 1, 2]);
FMX.route(c, st, off(60));
same(FMX.route(c, st, on(72)), [[3, on(72)]]);
same(FMX.route(c, st, on(74)), [[0, on(74)]], 'engine A was let go');
same(FMX.route(c, st, on(76)), [[1, on(76)]], 'all busy: simply the next in turn');
// split over four engines: each engine its range, whatever the order the ranges were typed in
c = cfg({ mode: 'split', count: 4, splits: [0, 72, 48, 60] });
same([30, 48, 59, 60, 71, 72, 100].map(k => FMX.route(c, FMX.newState(), on(k))[0][0]), [0, 2, 2, 3, 3, 1, 1]);
same(FMX.defaultSplits(4).slice(0, 4), [0, 48, 60, 72]);
assert.ok(FMX.defaultSplits(16).slice(1, 16).every((k, i, a) => k >= 0 && k <= 127 && (i === 0 || k > a[i - 1])));
// layer over three engines, one with its own voice transposed up an octave
st = FMX.newState(); c = cfg({ mode: 'layer', count: 3 });
live = { own: [null, null, voice(36)] };
same(FMX.route(c, st, on(60), live), [[0, on(60)], [1, on(60)], [2, on(72)]]);
same(FMX.route(c, st, edit, live), [[0, edit], [1, edit]]);
// a note-off still finds an engine the count has since dropped below (its notes were silenced with it)
c.count = 2;
same(FMX.route(c, st, off(60), live), [[0, off(60)], [1, off(60)]]);
assert.strictEqual(st.held[2 * 128 + 60], -1);
// an engine's octave changed while the same key is held: its old note is let go before the new one
st = FMX.newState(); c = cfg({ mode: 'unison', count: 2 });
FMX.route(c, st, on(60)); c.octaves = [0, 1];
same(FMX.route(c, st, on(60)), [[0, on(60)], [1, off(60)], [1, on(72)]]);

// ---- parts: a piece's parts, each on its own engine with its own voice (the marching band) ----
// the channel says which engine; a part's voice brings its own transpose; a note-off releases its own part's note only
st = FMX.newState(); c = cfg({ mode: 'parts', count: 4 });
live = { own: [voice(), voice(36), null, voice()] };
same(FMX.route(c, st, [0x91, 60, 100], live), [[1, [0x91, 72, 100]]], 'channel 2 is engine B');
same(FMX.route(c, st, [0x93, 60, 90], live), [[3, [0x93, 60, 90]]], 'the same key on another part');
same(FMX.route(c, st, [0x83, 60, 0], live), [[3, [0x83, 60, 0]]], 'its note-off leaves the other part sounding');
assert.strictEqual(st.held[1 * 128 + 60], 72);
same(FMX.route(c, st, [0x81, 60, 0], live), [[1, [0x81, 72, 0]]]);
same(FMX.route(c, st, edit, live), [[2, edit]], 'voice data only to an engine with no part voice: engine A has one too');
same(FMX.route(c, FMX.newState(), [0x95, 64, 80], live), [[1, [0x95, 76, 80]]], 'channels past the count go round');
// a note from the keyboard carries the editor voice's transpose, which the part's voice replaces; a part's own note
// comes as written. No microtuning in parts.
same(FMX.route(c, FMX.newState(), on(50), { own: [voice(24)], trn: -12, played: { key: 50, note: 62 } }), [[0, on(62)]]);
same(FMX.route(c, FMX.newState(), on(50), { own: [voice(24)], trn: -12 }), [[0, on(50)]], "a part's note as written");
same(FMX.route(c, FMX.newState(), on(60), { own: [voice()], shift: { peg: 2, detune: 3 } }), [[0, on(60)]], 'not retuned');
assert.ok(!FMX.shared('parts') && 'parts' in FMX.MODES);
assert.ok(Math.abs(FMX.placement(cfg({ mode: 'parts', count: 8, spread: 1 })).reduce((s, x) => s + x.left ** 2 + x.right ** 2, 0) - 2) < 1e-9, 'a band shares the level of one FM-1');

// ---- microtuning reaches engines with their own voice ----
// The Engine moves the editor voice's pitch-EG levels (130-133) and ratio operators' detunes before a tuned note; an own
// voice is moved by the same shift (else it would play the bare key). Operator 1 (VCED 105) is fixed-frequency here.
st = FMX.newState(); c = cfg({ mode: 'layer', count: 2 });
const v1 = voice(); v1[105 + 17] = 1; v1[105 + 20] = 3; v1[0 + 20] = 13;
live = { own: [null, v1], shift: { peg: 2, detune: 3 } };
let r = FMX.route(c, st, on(60), live);
const params = r.filter(([e, b]) => e === 1 && b[0] === 0xF0).map(([, b]) => [b[3] << 7 | b[4], b[5]]);
same(params, [[130, 52], [131, 52], [132, 52], [133, 52], [20, 14], [41, 10], [62, 10], [83, 10], [104, 10]],
  'PEG +2, detunes +3 (clamped at 14), the fixed-frequency operator keeps its detune');
same(r.slice(-1), [[1, on(60)]], 'the note comes after its retune');
same(FMX.route(c, st, on(62), live).filter(([e]) => e === 1), [[1, on(62)]], 'same shift: nothing to send again');
r = FMX.route(c, st, on(64), { ...live, shift: { peg: 0, detune: 0 } }).filter(([e, b]) => e === 1 && b[0] === 0xF0);
assert.strictEqual(r.length, 9, 'an untuned note puts the own voice back');
// loading an own voice starts it from no shift; its transpose stays neutral on the engine
const msgs = FMX.loadVoice(st, 1, { name: 'X', vced: voice(36), mask: 62 });
assert.strictEqual(msgs.length, 146);
same(msgs[144].slice(3, 6), [1, 16, 24]); same(msgs[145].slice(3, 6), [1, 27, 62]);
same(st.tuned[1], { peg: 0, detune: 0 });

// ---- placement and tuning ----
let p = FMX.placement(cfg({ mode: 'unison', count: 2, spread: 1 }));          // two engines: hard left and right
assert.ok(p[0].pan === -1 && p[1].pan === 1 && Math.abs(p[0].left - 1) < 1e-9 && Math.abs(p[0].right) < 1e-9 && Math.abs(p[1].right - 1) < 1e-9);
for (const n of [2, 3, 5, 8, 16]) {                                           // every note on every engine: one FM-1's power
  const q = FMX.placement(cfg({ mode: 'unison', count: n, spread: 0.7 }));
  assert.strictEqual(q.length, n);
  assert.ok(Math.abs(q.reduce((s, x) => s + x.left ** 2 + x.right ** 2, 0) - 2) < 1e-9, 'power ' + n);
  assert.ok(Math.abs(q[0].pan + 0.7) < 1e-9 && Math.abs(q[n - 1].pan - 0.7) < 1e-9);
}
p = FMX.placement(cfg({ mode: 'rotate', count: 4, spread: 1 }));              // a note on one engine: as loud as one FM-1
assert.ok(Math.abs(p[0].left - 1) < 1e-9 && p.every(x => Math.abs(x.gain - 1) < 1e-9));
p = FMX.placement(cfg({ mode: 'split', count: 3, levels: [1, 0.5, 0, ...new Array(13).fill(1)] }));
same(p.map(x => x.gain), [1, 0.5, 0]);
p = FMX.placement(cfg({ mode: 'unison', count: 3, levels: [0, 0, 0, ...new Array(13).fill(0)] }));
assert.ok(p.every(x => x.gain > 0), 'levels are for engines with voices of their own');
same(FMX.tuning(cfg({ mode: 'unison', count: 2, detune: 10 })), [-0.05, 0.05]);
const tn = FMX.tuning(cfg({ mode: 'unison', count: 5, detune: 20 }));
assert.ok(Math.abs(tn[0] + 0.1) < 1e-12 && Math.abs(tn[2]) < 1e-12 && Math.abs(tn[4] - 0.1) < 1e-12);
same(FMX.tuning(cfg({ mode: 'layer', count: 3, detune: 10 })), [0, 0, 0]);

// ---- one engine: all a device too slow for two plays (plan) ----
// every mode is one FM-1: notes, voice data and controllers to engine A alone, an own voice on B never heard; in the
// middle, as loud on each side as one FM-1; not detuned, not late, no stack
for (const mode of Object.keys(FMX.MODES)) {
  const st1 = FMX.newState(), c1 = cfg({ mode, count: 1, detune: 20, lag: 30, stack: 'octaves', spread: 1 }), lv = { own: [null, voice(36)] };
  same(FMX.route(c1, st1, on(60), lv), [[0, on(60)]], mode);
  same(FMX.route(c1, st1, edit, lv), [[0, edit]], mode);
  same(FMX.route(c1, st1, [0xB0, 1, 64], lv), [[0, [0xB0, 1, 64]]], mode);
  same(FMX.route(c1, st1, on(64), lv), [[0, on(64)]], mode + ': the next note too');
  same(FMX.route(c1, st1, off(60), lv), [[0, off(60)]], mode);
  const [one1] = FMX.placement(c1);
  assert.ok(FMX.placement(c1).length === 1 && one1.pan === 0 && Math.abs(one1.left - 1) < 1e-9 && Math.abs(one1.right - 1) < 1e-9, mode + ': ' + JSON.stringify(one1));
  same(FMX.tuning(c1), [0], mode); same(FMX.lags(c1), [0], mode); same(FMX.partials(c1), [1], mode);
}
for (const how of Object.keys(FMX.ARRANGE)) {               // and stands in the room, in any arrangement
  const [x1, y1] = FMX.arrange(FMX.roomDefaults(1), how, 1)[0];
  assert.ok(x1 > 0 && x1 < 10 && y1 > 0 && y1 < 8, how + ': ' + [x1, y1]);
}

// ---- stored settings ----
same(FMX.sanitize(null), FMX.defaults());
let s = FMX.sanitize({ mode: 'nope', count: 99, spread: 7, detune: 'x', octaves: [9, -9, '1'], levels: 'no', splits: [0, 300] });
assert.ok(s.mode === 'unison' && s.count === 16 && s.spread === 1 && s.detune === 8);
same(s.octaves.slice(0, 4), [3, -3, 1, 0]); assert.strictEqual(s.levels[3], 1); assert.strictEqual(s.splits[1], 127);
assert.strictEqual(FMX.sanitizeVoice({ vced: [1, 2] }), null);
assert.strictEqual(FMX.sanitizeVoice({ vced: new Array(155).fill(200) }), null);
assert.strictEqual(FMX.sanitizeVoice({ name: 'PIANO', vced: new Array(155).fill(1) }).mask, 63);

// ---- what the device can render ----
// 48 kHz, 4 cores: half the audio thread is 10417 ns a frame
const fast = { nsEngine: 100, nsNote: 400 }, slow = { nsEngine: 540, nsNote: 1730 };
same(FMX.plan(fast, 48000, 8), { max: 11, auto: 6, engines: 6, notes: 24 });
same(FMX.plan(fast, 48000, 8, 11), { max: 11, auto: 6, engines: 11, notes: 23 });
same(FMX.plan(fast, 48000, 8, 40), FMX.plan(fast, 48000, 8, 11), 'never more engines than fit');
same(FMX.plan(slow, 48000, 4), { max: 2, auto: 2, engines: 2, notes: 5 });
assert.ok(FMX.plan(fast, 48000, 2).max < FMX.plan(fast, 48000, 4).max, 'one or two cores leave less to FMX');
assert.ok(FMX.plan(fast, 32000, 8).max > FMX.plan(fast, 48000, 8).max, 'fewer frames a second, more engines');
same(FMX.plan({ nsEngine: 1, nsNote: 1 }, 48000, 8), { max: 16, auto: 8, engines: 8, notes: 128 }, 'Auto stops at 8');
same(FMX.plan({ nsEngine: 1, nsNote: 1 }, 48000, 8, 16), { max: 16, auto: 8, engines: 16, notes: 256 });
// a device that cannot render two engines plays one, whatever count was asked for (not two that underrun); two at
// least wherever two fit
const tooSlow = { nsEngine: 1500, nsNote: 2500 };      // two engines of two notes: 13 us of CPU a frame, 10.4 us there
same(FMX.plan(tooSlow, 48000, 4), { max: 1, auto: 1, engines: 1, notes: 3 }, 'too slow for two: one');
same(FMX.plan(tooSlow, 48000, 4, 2), FMX.plan(tooSlow, 48000, 4), 'two asked for, one fits');
same(FMX.plan(tooSlow, 48000, 4, 16), FMX.plan(tooSlow, 48000, 4));
same(FMX.plan(slow, 48000, 2), { max: 1, auto: 1, engines: 1, notes: 3 }, 'the slow device on two cores (a third of the thread)');
same(FMX.plan(slow, 48000, 4, 1), FMX.plan(slow, 48000, 4, 2), 'one engine kept from a slower plan: two again where two fit');
same(FMX.plan({ nsEngine: 1e6, nsNote: 1e6 }, 48000, 1), { max: 1, auto: 1, engines: 1, notes: 1 }, 'not even one fits: one, the least there is');
// what the room and Clean cost can leave one engine on a device that fits two without them
assert.strictEqual(FMX.plan({ ...slow, nsPath: 60 }, 48000, 4, 0, 0).max, 2);
same(FMX.plan({ ...slow, nsPath: 60 }, 48000, 4, 0, 26), { max: 1, auto: 1, engines: 1, notes: 4 }, 'the room takes the second engine');
same(FMX.plan({ ...slow, nsTap: 2 }, 48000, 4, 0, 0, 2), { max: 1, auto: 1, engines: 1, notes: 2 }, 'Clean takes the second engine');
same(FMX.sanitize({ count: 1 }).count, 1, 'a one-engine plan reads back');
const b = FMX.measure(FM1Core, () => performance.now(), 5);
assert.ok(b.nsEngine > 0 && b.nsNote > 0 && Number.isFinite(b.nsNote), JSON.stringify(b));

// ---- the mix, offline ----
const SR = 48000;
function play(mix, c, live, events, seconds = 1.5) {   // route like SoftFMX and render the mix
  const st = FMX.newState();
  mix.setCount(c.count);
  mix.place(FMX.placement(c).map(x => [x.left, x.right])); mix.tune(FMX.tuning(c));
  events.forEach(([f, bytes]) => FMX.route(c, st, bytes, live).forEach(([e, m]) => mix.queue(e, m, f)));
  const n = Math.round(seconds * SR / 128) * 128, L = new Float32Array(n), R = new Float32Array(n), l = new Float32Array(128), r = new Float32Array(128);
  for (let i = 0; i < n; i += 128) { mix.render(l, r, i); L.set(l, i); R.set(r, i); }
  return { L, R };
}
const init = FMX.voiceMessages(DX7.toVced(DX7.initVoice()));
const rms = (x, from = SR / 2) => { let e = 0; for (let i = from; i < x.length; i++) e += x[i] * x[i]; return Math.sqrt(e / (x.length - from)); };
const corr = (a, b) => { let d = 0, x = 0, y = 0; for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; x += a[i] * a[i]; y += b[i] * b[i]; } return d / Math.sqrt(x * y); };
const dB = (a, b) => 20 * Math.log10(a / b);
// one engine on its own, for the level
const one = new FM1Core(SR); init.forEach(m => one.midi(m)); one.midi(on(69));
const single = new Float32Array(1.5 * SR), blk = new Float32Array(128);
for (let i = 0; i + 128 <= single.length; i += 128) { one.render(blk, i); single.set(blk, i); }
// unison, four engines tuned apart: left and right differ, and together they are about as loud as one FM-1
let c4 = cfg({ mode: 'unison', count: 4, detune: 12 });
let out = play(new FMXMix(SR), c4, {}, [...init.map(m => [0, m]), [0, on(69)]]);
assert.ok(corr(out.L, out.R) < 0.9, 'detuned engines spread out: ' + corr(out.L, out.R));
const level = dB(Math.hypot(rms(out.L), rms(out.R)), Math.SQRT2 * rms(single));
assert.ok(Math.abs(level) < 2, 'unison of four engines is within 2 dB of one FM-1: ' + level.toFixed(2));
// one engine (a device too slow for two): as loud as one FM-1, the same on both sides, and the same in every mode
let first = null;
for (const mode of Object.keys(FMX.MODES)) {
  out = play(new FMXMix(SR), cfg({ mode, count: 1, detune: 20 }), {}, [...init.map(m => [0, m]), [0, on(69)]]);
  assert.ok(Math.abs(dB(rms(out.L), rms(single))) < 0.01, `${mode}: one engine ${dB(rms(out.L), rms(single)).toFixed(4)} dB from one FM-1`);
  assert.ok(out.L.every((x, i) => Math.abs(x - out.R[i]) < 1e-6), mode + ': the same on both sides');
  if (first) assert.ok(out.L.every((x, i) => x === first[i]), mode + ' sounds as unison does');
  else first = out.L;
}
// two engines, spread to the sides: what one engine plays is only on its own side
out = play(new FMXMix(SR), cfg({ mode: 'split', count: 2 }), {}, [...init.map(m => [0, m]), [0, on(48)]]);
assert.ok(rms(out.L) > 0.01 && rms(out.R) === 0, 'A below the split, hard left');
// the note budget: three engines in unison may sound 4 notes in all; a three-note chord (nine notes) keeps 4
let mix = new FMXMix(SR); mix.budget = 4;
play(mix, cfg({ mode: 'unison', count: 3 }), {}, [...init.map(m => [0, m]), [0, on(60)], [0, on(64)], [0, on(67)]], 0.1);
assert.strictEqual(mix.voices(), 4);
assert.ok(mix.cores.slice(0, 3).every(x => x.voices.length >= 1), 'the budget is shared out: every engine keeps a note');
// ...from the first block of a burst on: the notes due in a block are counted before it is rendered (its attacks are
// what costs), and the latest note-ons are the ones kept. Two engines, two notes in all, sixteen note-ons at once each.
const keys = m => m.cores.slice(0, m.count).map(x => x.voices.map(v => v.key));
const blkL = new Float32Array(128), blkR = new Float32Array(128);
for (const S of [1, 2]) {
  mix = new FMXMix(SR); mix.setCount(2); mix.clean(S); mix.budget = 2;
  for (const e of [0, 1]) for (let k = 0; k < 16; k++) mix.queue(e, on(48 + k), 0);
  mix.render(blkL, blkR, 0);
  same(keys(mix), [[63], [63]], 'the first block sounds two notes, the last ones (' + S + ' core' + (S > 1 ? 's' : '') + ' an engine)');
  if (S > 1) assert.ok([0, 1].every(e => mix.twins[e][0].voices.map(v => v.key).join() === '63'), 'the staggered cores drop the same');
  // a later burst: the notes sounding go first, a released one before a held one
  mix.queue(0, off(63), 128); mix.queue(0, on(70), 256); mix.queue(1, on(71), 256);
  mix.render(blkL, blkR, 128);
  mix.render(blkL, blkR, 256);
  same(keys(mix), [[70], [71]], 'the next burst takes the place of what sounded');
  let worst = 0;
  for (let k = 0; k < 8; k++) mix.queue(k % 2, on(30 + k), 384 + 128 * k);
  for (let f = 384; f < 384 + 128 * 10; f += 128) { mix.render(blkL, blkR, f); worst = Math.max(worst, mix.voices()); }
  assert.strictEqual(worst, 2, 'bursts block after block stay within the budget');
}
// an engine with nothing to play is not rendered, and wakes up for its next message
mix = new FMXMix(SR); mix.setCount(2);
let calls = 0; const render1 = mix.cores[1].render.bind(mix.cores[1]); mix.cores[1].render = (o, f) => { calls++; render1(o, f); };
const L = new Float32Array(128), R = new Float32Array(128);
for (let f = 0; f < 2 * SR; f += 128) mix.render(L, R, f);
const awake = calls;
assert.ok(awake < SR * 1.3 / 128, 'idle after its silence outlasts the delay line: ' + awake + ' blocks');
mix.queue(1, on(60), 2 * SR + 64);
mix.render(L, R, 2 * SR);
assert.strictEqual(calls, awake + 1); assert.strictEqual(mix.cores[1].voices.length, 1);
// a new engine starts with engine A's voice and effects; the limiter keeps the sum below full scale
mix = new FMXMix(SR); mix.setCount(1);
mix.cores[0].midi(DX7.paramSysex(134, 7)); mix.cores[0].midi([0xB1, 4, 1]); mix.set('volume', 0.5);
mix.setCount(3);
assert.ok(mix.cores[2].buf[134] === 7 && mix.cores[2].fx.cc[4] === 1 && mix.cores[2].fx.revOn && mix.cores[2].volume === 0.5);
assert.ok(FMXMix.limit(0.5) === 0.5 && FMXMix.limit(-0.8) === -0.8 && FMXMix.limit(1) < 1 && FMXMix.limit(5) <= 1 && FMXMix.limit(-5) >= -1);
// ---- the room ----
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);
same([0, 1, 2, 3].map(o => FMXRoom.paths(o)), [1, 5, 13, 25]);
same([0, 1, 2, 3].map(o => FMXRoom.paths(o, true)), [1, 3, 5, 7], 'a street: only off its sides');
same([0, 1, -1, 2, -2, 3].map(a => FMXRoom.image(3, a, 10)), [3, 17, -3, 23, -17, 37], 'images along one wall pair');
const ROOM = (over = {}) => ({ ...FMX.roomDefaults(2), on: true, ...over });
// one omni, no walls: the direct path is 1/distance (2 m = 0 dB) and distance / 343 m/s late
let rm = ROOM({ mics: 'mono', order: 0, listener: [5, 2] });
let tl = new Float32Array(4), tr = new Float32Array(4);
assert.strictEqual(FMXRoom.trace(rm, 5, 5, 1, SR, tl, tr), tl, 'mono: both sides are the same paths');
near(tl[0], 3 / 343 * SR, 1e-3, 'delay of 3 m'); near(tl[1], 2 / 3, 1e-6, 'gain at 3 m'); assert.strictEqual(tl[2], 0);
// ORTF: straight ahead the same on both sides; from the right, louder and earlier on the right
rm = ROOM({ mics: 'ortf', order: 0 });
FMXRoom.trace(rm, 5, 5, 1, SR, tl, tr);
near(tl[0], tr[0], 1e-9, 'ahead: same time'); near(tl[1], tr[1], 1e-9, 'ahead: same level');
FMXRoom.trace(rm, 8, 2, 1, SR, tl, tr);
assert.ok(tr[1] > 2 * tl[1] && tl[0] - tr[0] > 0.17 / 343 * SR * 0.99, 'from the right: ' + [tl[0], tr[0], tl[1], tr[1]]);
// XY: no time difference between the sides; AB: no level difference but the distance
rm = ROOM({ mics: 'xy', order: 0 }); FMXRoom.trace(rm, 8, 3, 1, SR, tl, tr);
near(tl[0], tr[0], 1e-9, 'XY: same time'); assert.ok(tr[1] > tl[1]);
rm = ROOM({ mics: 'ab', order: 0 }); FMXRoom.trace(rm, 8, 3, 1, SR, tl, tr);
assert.ok(tr[0] < tl[0]); near(tl[1] * Math.hypot(8 - 4.7, 1), tr[1] * Math.hypot(8 - 5.3, 1), 1e-6, 'AB: level by distance only');
// walls: one bounce gives 4 more paths, each `refl` as strong at its own distance, and damped
rm = ROOM({ mics: 'mono', order: 1, refl: 0.5, listener: [5, 2] });
tl = new Float32Array(20); FMXRoom.trace(rm, 5, 5, 1, SR, tl, tl);
const walls = [0, 4, 8, 12, 16].filter(k => tl[k + 2]);
assert.strictEqual(walls.length, 4);
for (const k of walls) near(tl[k + 1], 0.5 * 2 / (tl[k] / SR * 343), 1e-5, 'a bounce: half, at its distance');
assert.ok(walls.some(k => Math.abs(tl[k] - 7 / 343 * SR) < 1e-3), 'the bounce off the back wall (image at y = -5)');

// the renderer: an impulse arrives when the path says, as strong as it says
function through(room, count, inputs, blocks, gains = new Array(16).fill(1)) {
  const r = new FMXRoom.Render(SR), L = new Float32Array(blocks * 128), R = new Float32Array(blocks * 128);
  r.set({ ...room, count, gains });
  const l = new Float32Array(128), rr = new Float32Array(128);
  for (let b = 0; b < blocks; b++) {
    l.fill(0); rr.fill(0); r.tick(128);
    for (let e = 0; e < count; e++) r.add(e, inputs(e, b * 128), b * 128, l, rr);
    L.set(l, b * 128); R.set(rr, b * 128);
  }
  return { L, R, r };
}
const impulse = (e, f) => { const x = new Float32Array(128); if (f === 0) x[0] = 1; return x; };
rm = ROOM({ mics: 'mono', order: 0, listener: [5, 2], pos: [[5, 5]] });
let o = through(rm, 1, impulse, 8);
let sum = 0, at = 0;
o.L.forEach((x, i) => { sum += x; at += x * i; });
near(sum, 2 / 3, 1e-6, 'the impulse, 3 m away'); near(at / sum, 3 / 343 * SR, 1e-3, 'when it arrives');
// two engines 34.3 cm apart (B's level raised to A's at the microphone): 500 Hz cancels, half a period late; 1 kHz doubles
const tone = hz => (e, f) => Float32Array.from({ length: 128 }, (_, i) => Math.sin(2 * Math.PI * hz * (f + i) / SR));
const end = x => rms(x, x.length - 4800);
rm = ROOM({ mics: 'mono', order: 0, listener: [5, 2], pos: [[5, 5], [5, 5.343]] });
const g2 = [1, 3.343 / 3];
near(end(through(rm, 2, tone(500), 200, g2).L), 0, 2e-3, '500 Hz cancels');
near(end(through(rm, 2, tone(1000), 200, g2).L), 2 * (2 / 3) * Math.SQRT1_2, 2e-3, '1 kHz adds up');
// ... and the curve FMXRoom.response draws says the same
const tr2 = [[5, 5], [5, 5.343]].map(([x, y], e) => { const t = new Float32Array(4); FMXRoom.trace(rm, x, y, g2[e], SR, t, t); return [t, t]; });
const resp = FMXRoom.response(tr2, 1, [500, 1000], SR, 1);
near(resp[0][0], 0, 1e-3, 'response at 500 Hz'); near(resp[0][1], 4 / 3, 1e-3, 'response at 1 kHz');
// a move is heard as a move: a path's delay changes by at most SPEED m/s
rm = ROOM({ mics: 'mono', order: 0, listener: [5, 2], pos: [[5, 3]] });
o = through(rm, 1, tone(200), 4);
const before = o.r.cur[0][0][0];
o.r.set({ ...rm, pos: [[5, 9]], count: 1, gains: [1] });
o.r.add(0, tone(200)(0, 512), 512, new Float32Array(128), new Float32Array(128));
near(o.r.cur[0][0][0] - before, FMXRoom.SPEED / 343 * 128, 1e-3, 'one block: 12 m/s');
// spin turns the arrangement about its centre, and keeps everyone inside
rm = ROOM({ pos: [[3, 5], [7, 5]] });
same(FMXRoom.place(rm, 0, 2, Math.PI / 2).slice(0, 2).map(v => +v.toFixed(6)), [5, 3]);
same(FMXRoom.place(rm, 1, 2, Math.PI).slice(0, 2).map(v => +v.toFixed(6)), [3, 5]);
assert.ok(FMXRoom.place(ROOM({ pos: [[0.5, 0.5], [9.5, 7.5]] }), 0, 2, 0.7).slice(0, 2).every((v, i) => v >= 0 && v <= [10, 8][i]));

// arrangements stay inside; stack is one place; a line's middle is nearer than its ends; circle is 2.5 m round
rm = ROOM();
for (const how of Object.keys(FMX.ARRANGE)) {
  const ps = FMX.arrange(rm, how, 8, 1, () => 0.999);
  assert.strictEqual(ps.length, FMX.MAX);
  assert.ok(ps.every(([x, y]) => x >= 0.1 && x <= rm.w - 0.1 && y >= 0.1 && y <= rm.d - 0.1), how);
}
assert.ok(FMX.arrange(rm, 'stack', 5).slice(0, 5).every(p => p[0] === 5 && p[1] === 5));
const line = FMX.arrange(rm, 'line', 5), dl = p => Math.hypot(p[0] - 5, p[1] - 2);
assert.ok(dl(line[2]) < dl(line[1]) && dl(line[1]) < dl(line[0]));
assert.ok(FMX.arrange(ROOM({ listener: [5, 4] }), 'circle', 6).slice(0, 6).every(p => Math.abs(Math.hypot(p[0] - 5, p[1] - 4) - 2.5) < 0.01));
const arc = FMX.arrange(rm, 'arc', 3, 1);
near(arc[0][0], 5 - 3 * Math.sin(Math.PI / 3), 0.01, 'arc: 60 deg left'); near(arc[1][0], 5, 1e-9, 'arc: middle');
same(FMX.arrange(rm, 'arc', 3, 0).slice(0, 3), [[5, 5], [5, 5], [5, 5]], 'no spread: one place');
// stored room settings
const sr_ = FMX.sanitizeRoom({ on: true, w: 100, d: 1, refl: 3, order: 9, mics: 'nope', spin: -5, listener: [50, 50], pos: [[-1, 99]], layout: 'x' });
assert.ok(sr_.on && sr_.w === 30 && sr_.d === 2 && sr_.refl === 0.95 && sr_.order === 3 && sr_.mics === 'ortf' && sr_.spin === -1 && sr_.layout === 'arc');
same(sr_.listener, [29.9, 1.9]); same(sr_.pos[0], [0.1, 1.9]);
assert.ok(sr_.pos.every(([x, y]) => x <= 29.9 && y <= 1.9));
same(FMX.sanitize({ room: { on: 'yes' } }).room.on, false);
same(FMX.sanitize(null).room, FMX.defaults().room);
// what the worklet gets, and what the room costs
assert.strictEqual(FMX.roomSettings(cfg({ count: 3 })), null, 'the stereo placement');
const rs = FMX.roomSettings(cfg({ mode: 'split', count: 3, levels: [1, 0.5, 0, ...new Array(13).fill(1)], room: ROOM() }));
assert.ok(rs.count === 3 && rs.gains.length === 3 && rs.gains[1] === 0.5 && rs.w === 10);
same([0, 1, 2].map(order => FMX.roomPaths(ROOM({ order }))), [2, 10, 26]);
assert.strictEqual(FMX.roomPaths(ROOM({ mics: 'mono', order: 1 })), 5);
assert.strictEqual(FMX.roomPaths({ ...ROOM(), on: false }), 0);
const withPaths = { ...fast, nsPath: 20 };
same(FMX.plan(withPaths, 48000, 8, 0, 0), FMX.plan(fast, 48000, 8), 'no room: as before');
assert.ok(FMX.plan(withPaths, 48000, 8, 0, 26).max < FMX.plan(fast, 48000, 8).max, 'paths cost engines');
assert.ok(FMXRoom.measure(() => performance.now(), 5) > 0);

// the mix in a room: unison of two engines in one place, in mono, is one engine twice as loud (in phase) at 3 m;
// an idle engine is still not rendered
const cR = cfg({ mode: 'unison', count: 2, detune: 0, room: ROOM({ mics: 'mono', order: 0, pos: FMX.arrange(ROOM(), 'stack', 2) }) });
let mixR = new FMXMix(SR);
mixR.room(FMX.roomSettings(cR));
out = play(mixR, cR, {}, [...init.map(m => [0, m]), [0, on(69)]]);
assert.ok(out.L.every((x, i) => x === out.R[i]), 'mono: left is right');
near(rms(out.L), 2 * rms(single) * 2 / 3, 0.02 * rms(single), 'two in phase at 3 m (an omni has no pan law)');
mixR = new FMXMix(SR); mixR.setCount(2); mixR.room(FMX.roomSettings(cR));
calls = 0;
const r1 = mixR.cores[1].render.bind(mixR.cores[1]); mixR.cores[1].render = (o, f) => { calls++; r1(o, f); };
for (let f = 0; f < 2 * SR; f += 128) mixR.render(L, R, f);
assert.ok(calls < SR * 1.3 / 128, 'idle in a room too: ' + calls);
// an engine dropped while it sounds, and added again, does not replay what was in its delay line; Panic empties them
mixR = new FMXMix(SR); mixR.room(FMX.roomSettings(cR));
play(mixR, cR, {}, [...init.map(m => [0, m]), [0, on(69)]], 0.2);
mixR.setCount(1); mixR.setCount(2);
assert.ok(mixR.space.dry[1].every(x => x === 0), 'a returning engine starts silent');
mixR.reset();
for (let f = 0; f < 4 * 128; f += 128) mixR.render(L, R, 10 * SR + f);
// (the engine's own output filter and effects still ring out after Panic, as in stereo: only what was written since
// the Panic is in the delay line)
assert.ok(mixR.space.dry.every(d => d.reduce((k, x) => k + (x !== 0), 0) <= 4 * 128), 'Panic: the delay lines start again');
mixR.room(null); assert.strictEqual(mixR.space, null, 'back to stereo');
// ---- march: along a street, with the Doppler shift ----
same([[0, -50], [25, -25], [100, -50], [130, -20]].map(([t]) => FMXRoom.marchAt('lr', 50, t)), [-50, -25, -50, -20], 'past, left to right');
same([0, 25, 100].map(t => FMXRoom.marchAt('rl', 50, t)), [50, 25, 50], 'past, right to left');
same([0, 100, 150, 200, 250].map(t => FMXRoom.marchAt('both', 50, t)), [-50, 50, 0, -50, 0], 'up and down: it turns at the ends');
// a street has sides but no ends: reflections only off its sides, and the band may be anywhere along it
const street = ROOM({ mics: 'mono', order: 1, refl: 0.5, listener: [5, 2], march: { mode: 'lr', speed: 1.5, reach: 50 } });
assert.ok(FMXRoom.marching(street) && !FMXRoom.marching(ROOM()));
tl = new Float32Array(12); FMXRoom.trace(street, 60, 5, 1, SR, tl, tl);
same([tl[2], tl[6], tl[10]].sort(), [0, 1, 1], 'three paths: direct, and off each side');
same(FMXRoom.place(street, 0, 1, 0, 45)[0], 50, 'not kept inside the room along the street');
assert.strictEqual(FMX.roomPaths({ ...street, on: true }), 3);
assert.strictEqual(FMX.roomPaths({ ...street, on: true, mics: 'ortf' }), 6);
// the air: nothing up to 5 m, more treble lost the further a path goes
assert.ok(FMXRoom.airPole(3, SR) === 0 && FMXRoom.airPole(30, SR) > 0 && FMXRoom.airPole(80, SR) > FMXRoom.airPole(30, SR));
const air = r => { const t = new Float32Array(4); FMXRoom.trace(ROOM({ mics: 'mono', order: 0, listener: [0, 0], w: 30, d: 30 }), 0, r, 1, SR, t, t);
  const h = FMXRoom.response([[t, t]], 1, [100, 8000], SR, 1)[0]; return 20 * Math.log10(h[1] / h[0]); };
assert.ok(Math.abs(air(3)) < 1e-6 && air(29) < -1 && air(29) > -6, 'air at 29 m, 8 kHz: ' + air(29).toFixed(2) + ' dB');
// a march moves paths faster than a hand may: they are allowed to
let rr = new FMXRoom.Render(SR); rr.set({ ...street, march: { mode: 'lr', speed: 30, reach: 50 }, count: 1, gains: [1] });
assert.ok(rr.slew >= 45 / 343 && rr.moving());
// starting the march again puts the band at the far end at once: its paths jump there, they do not glide
rr.n.fill(4); rr.restart(0);
assert.ok(rr.travelled === 0 && rr.n.every(x => x === -1));
// stored march settings
let sm = FMX.sanitizeRoom({ march: { mode: 'sideways', speed: 900, reach: 1 } }).march;
assert.ok(sm.mode === 'off' && sm.speed === FMXRoom.MAX_SPEED && sm.reach === 10);
same(FMX.sanitizeRoom({ march: { mode: 'both', speed: 3, reach: 40 } }).march, { mode: 'both', speed: 3, reach: 40 });
// the band: ranks of three for 8 engines, 1.5 m apart, inside the room
const band = FMX.arrange(ROOM(), 'band', 8).slice(0, 8);
assert.ok(band.every(([x, y]) => x > 0 && x < 10 && y > 0 && y < 8));
same([...new Set(band.map(p => p[1]))].length, 3, 'three across');
near(band[0][0] - band[3][0], 1.5, 1e-9, 'ranks 1.5 m apart, engine A in the front rank: it leads to the right');
near(FMX.arrange(ROOM({ march: { mode: 'rl', speed: 1.5, reach: 50 } }), 'band', 8)[0][0] - FMX.arrange(ROOM({ march: { mode: 'rl', speed: 1.5, reach: 50 } }), 'band', 8)[3][0], -1.5, 1e-9, '... or to the left');

// Doppler, measured: one FM-1 marching past at 34.3 m/s (a tenth of the speed of sound), 3 m in front of an omni.
// Heard from where it was when it played: coming at f / (1 - M cos), going at f / (1 + M cos), and at the same distance
// louder coming than going by ((1 + M cos) / (1 - M cos))^2. Where it passes, the note as played.
const pitch = (x, t0, t1) => {                           // upward zero crossings between t0 and t1 (s): Hz
  const ups = [];
  for (let i = Math.round(t0 * SR); i < t1 * SR; i++) if (x[i - 1] < 0 && x[i] >= 0) ups.push(i - 1 + x[i - 1] / (x[i - 1] - x[i]));
  return (ups.length - 1) / (ups[ups.length - 1] - ups[0]) * SR;
};
const lvl = (x, t0, t1) => rms(x.subarray(Math.round(t0 * SR), Math.round(t1 * SR)), 0);
const M = 0.1, V = M * 343, PASS = ROOM({ mics: 'mono', order: 0, listener: [5, 2], pos: [[5, 5]], march: { mode: 'lr', speed: V, reach: 80 } });
// when (s) the sound it played at `s` metres along the street reaches the microphone, and what the theory says then
const heard = s => (s + 80) / V + Math.hypot(s, 3) / 343, cosAt = s => -s / Math.hypot(s, 3);
o = through(PASS, 1, tone(1000), Math.ceil(4.2 * SR / 128));
for (const s of [-40, 40]) {
  const t = heard(s), want = 1000 / (1 - M * cosAt(s));
  near(pitch(o.L, t - 0.03, t + 0.03), want, 2, `1 kHz heard ${s < 0 ? 'coming' : 'going'} at ${-s} m`);
}
near(pitch(o.L, heard(0) - 0.01, heard(0) + 0.01), 1000, 15, '1 kHz as it passes');
const loud = lvl(o.L, heard(-40) - 0.03, heard(-40) + 0.03) / lvl(o.L, heard(40) - 0.03, heard(40) + 0.03);
near(loud, ((1 + M * cosAt(-40)) / (1 - M * cosAt(-40))) ** 2, 0.015, 'coming louder than going, at 40 m');
near(lvl(o.L, heard(-40) - 0.03, heard(-40) + 0.03), Math.SQRT1_2 * 2 / Math.hypot(40, 3) / (1 - M * cosAt(-40)) ** 2, 0.002, 'level at 40 m, coming');
// the same through the whole mix: the FM-1 engine's A4 (INIT VOICE is one sine) marching past
const cP = cfg({ mode: 'unison', count: 1, room: { ...PASS } });
mixR = new FMXMix(SR); mixR.room(FMX.roomSettings(cP));
out = play(mixR, cP, {}, [...init.map(m => [0, m]), [0, on(69)]], 4.2);
for (const s of [-40, 40]) near(pitch(out.L, heard(s) - 0.03, heard(s) + 0.03), 440 / (1 - M * cosAt(s)), 1, `A4 ${s < 0 ? 'coming' : 'going'}`);

// ---- depth: how much the distance and the motion count ----
// distance is the power of 1/distance: 0 is as loud anywhere (and the air takes nothing), 2 falls off twice as fast
const gainAt = (r, distance) => { const t = new Float32Array(4); FMXRoom.trace(ROOM({ mics: 'mono', order: 0, listener: [5, 1], distance }), 5, 1 + r, 1, SR, t, t); return [t[1], t[3]]; };
near(gainAt(8, 1)[0], 2 / 8, 1e-6, 'as it is: 1/distance'); near(gainAt(8, 0)[0], 1, 1e-6, 'none: as loud anywhere'); near(gainAt(8, 2)[0], (2 / 8) ** 2, 1e-6, 'twice');
near(gainAt(8, 0.5)[0], Math.sqrt(2 / 8), 1e-6, 'half'); assert.ok(gainAt(8, 1)[1] > 0 && gainAt(8, 0)[1] === 0 && gainAt(8, 2)[1] === gainAt(8, 1)[1]);
// Doppler depth: the pass at a tenth of the speed of sound again. None: the note as played, coming and going, and as
// loud coming as going; twice: the delay changes twice as fast, (1 + M) / (1 - M) coming and its inverse going
o = through({ ...PASS, doppler: 0 }, 1, tone(1000), Math.ceil(4.2 * SR / 128));
for (const s of [-40, 40]) near(pitch(o.L, heard(s) - 0.03, heard(s) + 0.03), 1000, 0.5, 'no Doppler at ' + s + ' m');
near(lvl(o.L, heard(-40) - 0.03, heard(-40) + 0.03) / lvl(o.L, heard(40) - 0.03, heard(40) + 0.03), 1, 0.01, 'no Doppler: as loud coming as going');
near(lvl(o.L, heard(-40) - 0.03, heard(-40) + 0.03), Math.SQRT1_2 * 2 / Math.hypot(40, 3), 0.002, '... and the distance still counts');
o = through({ ...PASS, doppler: 2 }, 1, tone(1000), Math.ceil(4.2 * SR / 128));
const Mc = M * cosAt(-40);
// (heard later than at depth 1: the delay is the arranged one plus twice what the distance adds)
const late = s => heard(s) + (Math.hypot(s, 3) - 3) / 343;
near(pitch(o.L, late(-40) - 0.03, late(-40) + 0.03), 1000 * (1 + Mc) / (1 - Mc), 3, 'twice the Doppler, coming');
near(pitch(o.L, late(40) - 0.03, late(40) + 0.03), 1000 * (1 - Mc) / (1 + Mc), 3, 'twice the Doppler, going');
// a band standing still is where it was arranged: the depth changes nothing
const still = ROOM({ mics: 'mono', order: 1, pos: [[5, 5], [5, 5.343]] });
same(Array.from(through({ ...still, doppler: 0 }, 2, tone(500), 20).L), Array.from(through(still, 2, tone(500), 20).L), 'standing still: no depth to apply');

// ---- which way an engine sends its sound: its beam and its aim ----
near(FMXRoom.beam('omni', -1), 1, 0, 'all round'); near(FMXRoom.beam('wide', 1), 1, 1e-12, 'in front'); near(FMXRoom.beam('wide', -1), 0.25, 1e-12, 'behind');
near(FMXRoom.beam('bell', 0), 0.1 + 0.9 / 8, 1e-12, 'a bell to the side'); near(FMXRoom.beam('bell', -1), 0.1, 1e-12, 'a bell from behind');
near(FMXRoom.beam('dipole', -1), 1, 1e-12, 'a dipole sends backwards too'); near(FMXRoom.beam('dipole', 0), 0.1, 1e-12, '... and little sideways');
// the band faces up the room when it stands, the way it marches on a street (and back again when it turns round)
const aim = (room, turn = 0, along = null, dir = 1, e = 0) => FMXRoom.place(room, e, Math.min(2, room.pos.length), turn, along, dir).slice(2).map(v => +v.toFixed(6) + 0);
rm = ROOM({ pos: [[3, 5], [7, 5]] });
same(aim(rm), [0, 1], 'forward: up the room'); same(aim({ ...rm, aim: 'back' }), [0, -1]); same(aim(rm, Math.PI / 2), [-1, 0], 'turned with the band');
same(aim({ ...rm, aim: 'out' }), [-1, 0], 'outwards from the centre'); same(aim({ ...rm, aim: 'out' }, 0, null, 1, 1), [1, 0]);
same(aim({ ...rm, aim: 'listener', listener: [3, 2] }), [0, -1], 'at the microphones');
same(aim(PASS, 0, -10, 1), [1, 0], 'marching to the right'); same(aim(PASS, 0, 10, -1), [-1, 0], 'and back');
same([0, 79, 81, 159, 161].map(t => FMXRoom.marchDir('both', 40, t)), [1, 1, -1, -1, 1], 'up and down a 40 m reach: it turns every 80 m');
same([FMXRoom.marchDir('lr', 20, 50), FMXRoom.marchDir('rl', 20, 50)], [1, -1]);
// a bell aimed at the microphone is as loud as all round; aimed away it is a tenth; and a wall it faces gives it back
const bell = (aimed, order = 0) => { const t = new Float32Array(20); FMXRoom.trace(ROOM({ mics: 'mono', order, refl: 0.5, listener: [5, 2], beam: 'bell' }), 5, 5, 1, SR, t, t, null, false, aimed); return t; };
near(bell([0, -1])[1], 2 / 3, 1e-6, 'aimed at the microphone'); near(bell([0, 1])[1], 0.1 * 2 / 3, 1e-6, 'aimed away');
const wallsOf = t => [0, 4, 8, 12, 16].filter(k => t[k + 2]).map(k => [t[k] / SR * 343, t[k + 1]]);
const front = wallsOf(bell([0, 1], 1)).find(([d]) => Math.abs(d - 9) < 1e-3);       // off the front wall (y = 8): 3 m there, 6 m back
near(front[1], 0.5 * 2 / 9, 1e-6, 'aimed at the wall in front: its echo is the whole beam');
assert.ok(front[1] > bell([0, 1], 1)[[0, 4, 8, 12, 16].find(k => !bell([0, 1], 1)[k + 2]) + 1], 'the echo louder than the direct sound behind it');

// ---- what the spin turns about, how it gets up to speed, and its automation ----
rm = ROOM({ pos: [[3, 5], [7, 5]], listener: [5, 2] });
same(FMXRoom.place({ ...rm, about: 'mics' }, 0, 2, Math.PI / 2).slice(0, 2).map(v => +v.toFixed(6)), [2, 0.1], 'about the microphones (kept inside the room)');
same(FMXRoom.place({ ...rm, about: 'mics' }, 1, 2, -Math.PI / 2).slice(0, 2).map(v => +v.toFixed(6)), [8, 0.1]);
same(FMXRoom.place({ ...rm, about: 'spot' }, 0, 2, Math.PI / 2).map(v => +v.toFixed(6) + 0), [3, 5, -1, 0], 'on the spot: it stays, its aim turns');
same(FMXRoom.place({ ...PASS, about: 'mics', pos: [[4, 5], [6, 5]] }, 0, 2, Math.PI, 10).slice(0, 2).map(v => +v.toFixed(6)), [16, 5], 'a marching band turns about its own centre');
// inertia: the spin reaches a new rate like a rotary speaker, 63 % of the way in its time
rr = new FMXRoom.Render(SR); rr.set({ ...rm, spin: 0, inertia: 2, count: 2, gains: [1, 1] });
rr.set({ ...rm, spin: 1, inertia: 2, count: 2, gains: [1, 1] });
assert.strictEqual(rr.rate, 0);
for (let f = 0; f < 2 * SR; f += 128) rr.tick(128);
near(rr.rate, 1 - Math.exp(-1), 0.002, 'after its time'); assert.ok(rr.moving());
rr.set({ ...rm, spin: 1, inertia: 0, count: 2, gains: [1, 1] }); rr.tick(128); assert.strictEqual(rr.rate, 1, 'no inertia: at once');
// automation: a sway is back where it started after a period; a wheel turns its angle over the last two beats of one
const sway = { mode: 'sway', angle: 45, every: 8, bpm: 120 }, wheel = { mode: 'wheel', angle: 90, every: 8, bpm: 120 };
same([0, 1, 2, 3, 4].map(t => +(FMXRoom.autoTurn(sway, t) * 180 / Math.PI).toFixed(3) + 0), [0, 45, 0, -45, 0], '±45° every 8 beats (4 s)');
same([0, 2.9, 3, 3.5, 4, 6.9, 8].map(t => +(FMXRoom.autoTurn(wheel, t) * 180 / Math.PI).toFixed(3)), [0, 0, 0, 45, 90, 90, 180], 'a quarter turn at the end of every 4 s');
assert.strictEqual(FMXRoom.autoTurn({ ...wheel, mode: 'off' }, 3.5), 0); assert.strictEqual(FMXRoom.autoTurn(null, 1), 0);
rr = new FMXRoom.Render(SR); rr.set({ ...rm, auto: wheel, count: 2, gains: [1, 1] });
for (let f = 0; f < 4 * SR; f += 128) rr.tick(128);
near(rr.turn(), Math.PI / 2, 0.01, 'the renderer wheels'); near(rr.turn(0.5), Math.PI / 4, 0.01, 'half a second ago: half way');
assert.ok(rr.moving() && rr.slew > FMXRoom.SPEED / 343 * 0.99);
rr.rewind(); near(rr.turn(), 0, 1e-9, 'a piece starts: the automation from its beginning');
// the new settings from storage
sm = FMX.sanitizeRoom({ doppler: 9, distance: -1, beam: 'laser', aim: 'up', about: 'moon', inertia: 99, auto: { mode: 'spiral', angle: 999, every: 0, bpm: 5 } });
assert.ok(sm.doppler === 2 && sm.distance === 0 && sm.beam === 'omni' && sm.aim === 'forward' && sm.about === 'band' && sm.inertia === 10);
same(sm.auto, { mode: 'off', angle: 360, every: 1, bpm: 20 });
same(FMX.sanitizeRoom({ doppler: 0.5, distance: 1.5, beam: 'bell', aim: 'listener', about: 'spot', inertia: 1.5, auto: { mode: 'wheel', angle: 90, every: 16, bpm: 116 } }),
  { ...FMX.sanitizeRoom(null), doppler: 0.5, distance: 1.5, beam: 'bell', aim: 'listener', about: 'spot', inertia: 1.5, auto: { mode: 'wheel', angle: 90, every: 16, bpm: 116 } });
// ---- clean: an engine as 2 or 4 cores on staggered clocks, whose fold-over cancels ----
// the filter that combines them, as a branch a core: together a low-pass of unit gain; with one core there is none
for (const S of [2, 4]) {
  const br = FMXMix.branches(S);
  assert.strictEqual(br.length, S);
  near(br.reduce((s, b) => s + b.reduce((x, y) => x + y, 0), 0), 1, 1e-6, 'unit gain at ' + S);
  assert.ok(br.every(b => b.length === FMXMix.TAPS || b.length === FMXMix.TAPS + 1));
}
// a core half a sample ahead plays every sample half a sample later in the wave: A4 as INIT VOICE, a sine
const ahead = lead => { const c = new FM1Core(SR); c.lead = lead; init.forEach(m => c.midi(m)); c.midi([0x90, 69, 127]); const o = new Float32Array(4096); c.voicesInto(o, 0); return o; };
const a0 = ahead(0), a5 = ahead(0.5), a25 = ahead(0.25), top = a0.slice(2000).reduce((m, x) => Math.max(m, Math.abs(x)), 0);
for (const n of [3000, 3007, 3050]) {                     // (once the attack is over)
  near(a0[n] / top, Math.sin(2 * Math.PI * 440 * n / SR), 0.002, 'sample ' + n + ' on the clock');
  near(a5[n] / top, Math.sin(2 * Math.PI * 440 * (n + 0.5) / SR), 0.002, 'sample ' + n + ' half a sample ahead');
  near(a25[n] / top, Math.sin(2 * Math.PI * 440 * (n + 0.25) / SR), 0.002, 'sample ' + n + ' a quarter ahead');
}
// a bright voice (a modulator three times the carrier) high up: its sidebands pass half the sample rate and fold back
// as tones that are not in the note. Stray = everything not on a harmonic of the note, against the harmonics.
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) { let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) { const a = i + k, b = a + len / 2, xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi; const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t; } } }
}
function strays(voiceOf, key, S, below = SR / 2) {       // { note, stray } in dB
  const N = 1 << 15, mix = new FMXMix(SR); mix.setCount(1); mix.clean(S); mix.place([[1, 1]]);
  FMX.voiceMessages(voiceOf()).forEach(m => mix.queue(0, m, 0)); mix.queue(0, [0x90, key, 100], 0);
  const out = new Float32Array(N + 9600), l = new Float32Array(128), r = new Float32Array(128);
  for (let f = 0; f + 128 <= out.length; f += 128) { mix.render(l, r, f); out.set(l, f); }
  const re = new Float64Array(N), im = new Float64Array(N), f0 = 440 * Math.pow(2, (key - 69) / 12), bin = SR / N;
  for (let i = 0; i < N; i++) re[i] = out[9600 + i] * (0.35875 - 0.48829 * Math.cos(2 * Math.PI * i / N) + 0.14128 * Math.cos(4 * Math.PI * i / N) - 0.01168 * Math.cos(6 * Math.PI * i / N));
  fft(re, im);
  let note = 0, stray = 0;
  for (let k = 8; k < N / 2; k++) {
    const p = re[k] * re[k] + im[k] * im[k], f = k * bin;
    if (Math.abs(f / f0 - Math.round(f / f0)) * f0 / bin <= 6) note += p; else if (f < below) stray += p;
  }
  return { note: 10 * Math.log10(note), stray: 10 * Math.log10(stray + 1e-30) };
}
const bright = () => { const v = Array.from(DX7.toVced(DX7.initVoice())); v[84 + 16] = 92; v[84 + 18] = 3; return v; };
const s1 = strays(bright, 96, 1), s2 = strays(bright, 96, 2), s4 = strays(bright, 96, 4);
assert.ok(s1.stray - s1.note > -3, 'one core: the stray tones are as loud as the note: ' + (s1.stray - s1.note).toFixed(1) + ' dB');
assert.ok(s2.stray - s2.note < -40, 'two cores: 40 dB under it: ' + (s2.stray - s2.note).toFixed(1) + ' dB');
assert.ok(s4.stray - s4.note < -40, 'four: ' + (s4.stray - s4.note).toFixed(1) + ' dB');
near(s2.note, s1.note, 0.5, 'the note itself as loud'); near(s4.note, s1.note, 0.5, 'the note itself as loud, four cores');
const u1 = strays(bright, 96, 1, 12000), u2 = strays(bright, 96, 2, 12000), u4 = strays(bright, 96, 4, 12000);
assert.ok(u2.stray - u2.note < u1.stray - u1.note - 55 && u4.stray - u4.note < u2.stray - u2.note - 6,
  'under 12 kHz, where it is heard most: ' + [u1, u2, u4].map(x => (x.stray - x.note).toFixed(1)).join(', ') + ' dB');
// a plain note low down has nothing to cancel, and is what it was
const plain = () => Array.from(DX7.toVced(DX7.initVoice()));
near(strays(plain, 60, 2).note, strays(plain, 60, 1).note, 0.01, 'a sine at middle C');
// every core of an engine has the same notes: the note budget drops them together; Panic and a change of stagger leave none
mix = new FMXMix(SR); mix.setCount(3); mix.clean(2); mix.budget = 4;
assert.ok(mix.twins.slice(0, 3).every(t => t.length === 1) && mix.twins[0][0].lead === 0.5);
play(mix, cfg({ mode: 'unison', count: 3 }), {}, [...init.map(m => [0, m]), [0, on(60)], [0, on(64)], [0, on(67)]], 0.1);
assert.strictEqual(mix.voices(), 4);
assert.ok([0, 1, 2].every(e => mix.twins[e][0].voices.length === mix.cores[e].voices.length), 'the staggered cores keep the same notes');
assert.ok(mix.twins[1][0].buf.every((x, i) => x === mix.cores[1].buf[i]) && mix.twins[1][0].tune === mix.cores[1].tune, 'and the same voice and tuning');
mix.clean(4); assert.ok(mix.voices() === 0 && mix.twins[0].length === 3 && mix.twins[0][2].lead === 0.75, 'four cores: the notes sounding end');
mix.queue(0, on(60), 0); mix.render(L, R, 0); mix.reset();
assert.ok(mix.group(0).every(c => c.voices.length === 0 && c.q.length === 0), 'Panic');
mix.clean(1); assert.ok(mix.twins[0].length === 0 && mix.taps === null && mix.cores[0].lead === 0);
// clean in a room: the room hears the combined engine
const cRoom = cfg({ mode: 'unison', count: 2, detune: 0, room: ROOM({ mics: 'mono', order: 0, pos: FMX.arrange(ROOM(), 'stack', 2) }) });
mixR = new FMXMix(SR); mixR.clean(2); mixR.room(FMX.roomSettings(cRoom));
out = play(mixR, cRoom, {}, [...init.map(m => [0, m]), [0, on(69)]]);
near(rms(out.L), 2 * rms(single) * 2 / 3, 0.02 * rms(single), 'clean, two in phase at 3 m');
// what it costs: each note that many notes, and the filter
const tapped = { ...fast, nsTap: 2 };
same(FMX.plan(tapped, 48000, 8, 0, 0, 1), FMX.plan(fast, 48000, 8), 'off: as before');
assert.ok(FMX.plan(tapped, 48000, 8, 0, 0, 2).max < FMX.plan(fast, 48000, 8).max && FMX.plan(tapped, 48000, 8, 0, 0, 4).max <= FMX.plan(tapped, 48000, 8, 0, 0, 2).max);
assert.ok(FMX.plan(tapped, 48000, 8, 4, 0, 2).notes < FMX.plan(tapped, 48000, 8, 4, 0, 1).notes, 'fewer notes fit');
assert.ok(FMXMix.measureClean(() => performance.now(), 3) > 0);
// ---- lag: each layer of a unison a little later than the first, scattered ----
const lg = FMX.lags(cfg({ mode: 'unison', count: 8, lag: 20 }));
assert.ok(lg[0] === 0 && lg.every(x => x >= 0 && x < 0.02) && new Set(lg.map(x => x.toFixed(5))).size === 8, 'eight different lags under 20 ms, the first none');
assert.ok(Math.abs(lg.slice(0, 4).reduce((s, x) => s + x, 0) - lg.slice(4).reduce((s, x) => s + x, 0)) < 0.02, 'neither side of the picture the early one');
same(FMX.lags(cfg({ mode: 'layer', count: 3, lag: 20 })), [0, 0, 0], 'unison only'); same(FMX.lags(cfg({ mode: 'unison', count: 3, lag: 0 })), [0, 0, 0]);
s = FMX.sanitize({ clean: 3, lag: 99 }); assert.ok(s.clean === 1 && s.lag === 40);
assert.ok(FMX.sanitize({ clean: 4, lag: 12 }).clean === 4 && FMX.sanitize({ clean: '2' }).clean === 2 && FMX.sanitize({ lag: 12 }).lag === 12);
// ---- stack: a unison's engines as the partials of the note ----
same(FMX.partials(cfg({ mode: 'unison', count: 5, stack: 'harmonics' })), [1, 2, 3, 4, 5]);
same(FMX.partials(cfg({ mode: 'unison', count: 4, stack: 'odd' })), [1, 3, 5, 7]);
same(FMX.partials(cfg({ mode: 'unison', count: 4, stack: 'octaves' })), [1, 2, 0.5, 4]);
same(FMX.partials(cfg({ mode: 'unison', count: 4, stack: 'sub' })), [1, 0.5, 1, 0.5], 'every second engine an octave below');
near(FMX.tuning(cfg({ mode: 'unison', count: 2, stack: 'sub', detune: 0 }))[1], -12, 1e-12, 'the sub is 12 semitones down');
near(FMX.placement(cfg({ mode: 'unison', count: 2, stack: 'sub', tilt: 1 }))[1].gain / FMX.placement(cfg({ mode: 'unison', count: 2, stack: 'sub', tilt: 1 }))[0].gain, 0.5, 1e-12, 'and half as loud at tilt 1');
same(FMX.partials(cfg({ mode: 'unison', count: 6, stack: 'organ' })), [1, 2, 3, 0.5, 4, 1.5], "8', 4', 2 2/3', 16', 2', 5 1/3'");
same(FMX.partials(cfg({ mode: 'unison', count: 3 })), [1, 1, 1], 'no stack'); same(FMX.partials(cfg({ mode: 'layer', count: 3, stack: 'harmonics' })), [1, 1, 1], 'unison only');
// each engine on the exact ratio (a third harmonic is 19.02 semitones up), with the unison's detune on top
let tu = FMX.tuning(cfg({ mode: 'unison', count: 4, stack: 'harmonics', detune: 0 }));
[0, 12, 12 * Math.log2(3), 24].forEach((x, e) => near(tu[e], x, 1e-9, 'partial ' + (e + 1)));
near(tu[2], 19.01955, 1e-5, 'not the tempered 19');
tu = FMX.tuning(cfg({ mode: 'unison', count: 2, stack: 'octaves', detune: 10 }));
near(tu[0], -0.05, 1e-12, 'detuned'); near(tu[1], 12.05, 1e-12, 'detuned, an octave up');
// levels: tilt 1 puts harmonic h at 1/h, together the power of one FM-1; the note in the middle, partials either side
let pl = FMX.placement(cfg({ mode: 'unison', count: 4, stack: 'harmonics', tilt: 1, spread: 1 }));
[1, 1 / 2, 1 / 3, 1 / 4].forEach((x, e) => near(pl[e].gain / pl[0].gain, x, 1e-12, 'level of partial ' + (e + 1)));
near(pl.reduce((s, x) => s + x.left ** 2 + x.right ** 2, 0), 2, 1e-9, 'the power of one FM-1');
same(pl.map(x => x.pan), [0, -0.5, 0.5, -1]);
pl = FMX.placement(cfg({ mode: 'unison', count: 4, stack: 'harmonics', tilt: 0 }));
assert.ok(pl.every(x => Math.abs(x.gain - Math.SQRT1_2) < 1e-12), 'no tilt: all as loud');
pl = FMX.placement(cfg({ mode: 'unison', count: 3, stack: 'octaves', tilt: 2 }));
near(pl[1].gain / pl[0].gain, 1 / 4, 1e-12, 'an octave up at tilt 2'); near(pl[2].gain, pl[1].gain, 1e-12, 'an octave down the same as an octave up');
same(FMX.placement(cfg({ mode: 'unison', count: 3, stack: 'off', spread: 1 })).map(x => x.pan), [-1, 0, 1], 'no stack: left to right as before');
// a partial that would be above 10 kHz plays an octave lower: C8 (4186 Hz) on four harmonics
st = FMX.newState(); c = cfg({ mode: 'unison', count: 4, stack: 'harmonics' });
same(FMX.route(c, st, on(108)), [[0, on(108)], [1, on(108)], [2, on(96)], [3, on(96)]], 'x3 and x4 break back');
same(FMX.route(c, st, off(108)), [[0, off(108)], [1, off(108)], [2, off(96)], [3, off(96)]], 'and their note-offs follow');
same(FMX.route(c, FMX.newState(), on(60)), [0, 1, 2, 3].map(e => [e, on(60)]), 'middle C: every partial as written');
// played: A3 on four harmonics is 220, 440, 660 and 880 Hz at 1, 1/2, 1/3, 1/4 (through each engine's treble roll-off)
const bin = (x, hz) => { let re = 0, im = 0; const from = SR / 2; for (let i = from; i < x.length; i++) { re += x[i] * Math.cos(2 * Math.PI * hz * i / SR); im += x[i] * Math.sin(2 * Math.PI * hz * i / SR); } return Math.hypot(re, im); };
const cS = cfg({ mode: 'unison', count: 4, stack: 'harmonics', tilt: 1, detune: 0, spread: 0 });
out = play(new FMXMix(SR), cS, {}, [...init.map(m => [0, m]), [0, on(57)]], 2);
const lp = hz => FM1T.OUT_LP_HZ ? 1 / Math.hypot(1, hz / FM1T.OUT_LP_HZ) : 1, f1 = bin(out.L, 220) / lp(220);
[2, 3, 4].forEach(h => near(bin(out.L, 220 * h) / lp(220 * h) / f1, 1 / h, 0.01, 'harmonic ' + h + ' at 1/' + h));
assert.ok(bin(out.L, 220 * 5) / f1 < 0.01 && bin(out.L, 330) / f1 < 0.01, 'and nothing in between or above');
s = FMX.sanitize({ stack: 'chords', tilt: 9 }); assert.ok(s.stack === 'off' && s.tilt === 2);
assert.ok(FMX.sanitize({ stack: 'organ', tilt: 0.5 }).stack === 'organ' && FMX.sanitize({ stack: 'organ', tilt: 0.5 }).tilt === 0.5);
console.log('fmx.js OK');
