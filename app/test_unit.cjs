// Node self-test for the unit's other engines (unit.js) and what the Engine does while the unit is on one of them:
// the button presses of Erase Preset, a Virtual Analog preset's controllers and their values, the keys of an 8-Bit
// preset's parts. The numbers are FM-1+VA 97's, checked on the unit by `python test_engines.py`.
//   node app/test_unit.cjs
const fs = require('fs'), vm = require('vm'), assert = require('assert');
let now = 1000, worker = null;
const ctx = {
  performance: { now: () => now }, console,
  Worker: class { constructor() { worker = this; } postMessage() {} }, URL: { createObjectURL: () => '' }, Blob: class {},
};
vm.createContext(ctx);
for (const f of ['dx7.js', 'tuning.js', 'unit.js', 'engine.js']) vm.runInContext(fs.readFileSync(__dirname + '/' + f, 'utf8'), ctx);
vm.runInContext('this.DX7 = DX7; this.Unit = Unit; this.Engine = Engine; this.Tuning = Tuning;', ctx);
const { DX7, Unit, Engine, Tuning } = ctx;
const same = (a, b, msg) => assert.strictEqual(JSON.stringify(a), JSON.stringify(b), msg);

// ---- Erase Preset by the buttons' controllers
const presses = e => Unit.erase(e).filter(m => m[2] === 127).map(m => m[1]);
const FX = 102, SEL = 103, EDIT = 106, HOME = 108, DOWN = 119;
same(presses('va'), [FX, EDIT, ...Array(18).fill(DOWN), SEL, DOWN, SEL, DOWN, SEL, HOME],
  'FX then EDIT (the top of the preset\'s own list from any screen), down to row 18, the question, Erase, one down to VA, and home');
same(presses('8bit').slice(-5), [SEL, DOWN, DOWN, SEL, HOME], '8-Bit is two down');
same(presses('fm').slice(-3), [SEL, SEL, HOME], 'FM is where the choice starts');
assert.throws(() => Unit.erase('organ'));
const ev = Unit.erase('va');
assert.ok(ev.every((m, i) => i === 0 || m[0] >= ev[i - 1][0]), 'in order of time');
for (let i = 0; i < ev.length; i += 2) same([ev[i][1], ev[i][2], ev[i + 1][1], ev[i + 1][2], ev[i + 1][0] - ev[i][0] >= 2], [ev[i][1], 127, ev[i][1], 0, true], 'each button is pressed and let go');
assert.ok(Unit.eraseMs('va') > ev[ev.length - 1][0] && Unit.eraseMs('va') < 2500, 'in a second or two');

// ---- Virtual Analog: sixteen settings, each on its controller
same(Unit.VA.map(s => s.cc), [24, 25, 26, 27, 28, 29, 30, 31, 74, 71, 52, 53, 54, 55, 56, 57]);
assert.strictEqual(new Set(Unit.VA.map(s => s.id)).size, 16);
// an amount: the unit keeps round(value * 100 / 127), and every amount 0 to 100 has a value that gives it
for (let x = 0; x <= 100; x++) assert.strictEqual(Unit.vaKept('cutoff', Unit.vaValue('cutoff', x)), x, 'amount ' + x);
same([0, 42, 64, 85, 127].map(v => Unit.vaKept('super', v)), [0, 33, 50, 67, 100], 'as read back from the unit');
// a choice: equal bands of the 128 values, and the value sent is the middle of its band
same([0, 31, 32, 63, 64, 95, 96, 127].map(v => Unit.vaKept('wave', v)), [0, 0, 1, 1, 2, 2, 3, 3]);
same([0, 1, 2, 3].map(k => Unit.vaValue('wave', k)), [16, 48, 80, 112]);
same([0, 1, 2, 3].map(k => Unit.vaKept('ktrack', Unit.vaValue('ktrack', k))), [0, 1, 2, 3]);
same([Unit.vaValue('res', -5), Unit.vaValue('res', 500), Unit.vaValue('ftype', 9)], [0, 127, 112], 'kept inside their ranges');
// what an erased preset starts with, and a panel's settings cleaned
const d = Unit.vaDefaults();
same([d.wave, d.detune, d.cutoff, d.super, d.res], [1, 50, 100, 0, 0], 'a saw, the filter open');
same(Unit.vaClean({ wave: 9, cutoff: 'x', res: 33.4, junk: 1 }), { ...d, wave: 3, res: 33 });
same(Unit.vaAll(d).map(m => m[0]), Unit.VA.map(s => s.cc), 'every setting, in the unit\'s order');
// the cutoff in Hz: three decades from 20 Hz (the unit's resonant peak: 165 Hz at 30, 605 at 50, 2420 at 70)
same([0, 30, 50, 70, 100].map(x => Math.round(Unit.cutoffHz(x))), [20, 159, 632, 2518, 20000]);
same([Unit.vaLabel('cutoff', 50), Unit.vaLabel('cutoff', 80), Unit.vaLabel('cutoff', 100), Unit.vaLabel('wave', 3), Unit.vaLabel('ftype', 1), Unit.vaLabel('sub', 40)],
  ['632 Hz', '5.0 k', '20 k', 'Square', 'LP24', '40']);

// ---- 8-Bit: the keys of the four parts
same(Unit.PARTS.map(p => [p[0], p[2], p[3]]), [['drums', 17, 28], ['effects', 29, 40], ['bass', 41, 76], ['lead', 77, 112]]);
assert.strictEqual(Unit.part(16), null, 'under the drums: nothing');
same([Unit.part(17).part, Unit.part(17).name, Unit.part(28).name], ['drums', 'F0', 'E1'], 'the drums are named by their keys');
same([Unit.part(29).name, Unit.part(40).name], ['Coin', 'Fall'], 'the twelve sound effects');
same([Unit.part(41).sounds, Unit.part(76).sounds], [41, 76], 'the bass sounds at its key');
same([Unit.part(77).sounds, Unit.part(112).sounds], [65, 100], 'the lead an octave under it');
same([Unit.part(115).key, Unit.part(115).sounds, Unit.part(127).key], [103, 91, 103], 'a key over the lead is taken down by octaves');
same(Unit.drumTracks(), [['F0', 17], ['F#0', 18], ['G0', 19], ['G#0', 20], ['A0', 21], ['A#0', 22], ['B0', 23], ['C1', 24], ['C#1', 25], ['D1', 26], ['D#1', 27], ['E1', 28]]);
same(Unit.PARTS.map(([, , lo, hi, oct]) => { const a = 12 * (oct + 1), b = a + 24; return (a <= lo && b >= hi) || (a >= lo && b <= hi); }), [true, true, true, true],
  'each part\'s octave puts the two octaves of keys on screen on it: a part of twelve keys is all there, a longer one is all they play');

// ---- the Engine while the unit is on another engine
const sent = [];
Engine.out = { send: (bytes, t) => sent.push([+(t || now).toFixed(1), [...bytes]]) };
Engine.timing = 'timestamp';
const voice = DX7.toVced(DX7.initVoice('UNIT')); voice[144] = 36;                       // a voice transposed an octave up
assert.strictEqual(Engine.setUnit('va'), false, 'not FM-1+VA: nothing');
same([sent.length, Engine.unit], [0, 'fm']);
Engine.firmware = 'va';
Engine.setVoice(voice, 0); Engine.knob(73, 64); sent.length = 0;
assert.strictEqual(Engine.setUnit('va', now + 10), true);
same(sent.map(m => m[1]), Unit.erase('va').map(m => [0xB0, m[1], m[2]]), 'the presses, on the key channel');
assert.ok(Math.abs(sent[0][0] - (now + 11)) < 0.01 && Math.abs(sent[sent.length - 1][0] - sent[0][0] - Unit.erase('va').pop()[0]) < 0.01, 'at their times');
same([Engine.unit, Engine.dev, Engine.envOn, Engine.trn], ['va', null, false, 0], 'the unit holds a plain preset: no voice is known of it, its envelope is off');
// no FM voice goes to a Virtual Analog preset; notes go out as they are
sent.length = 0;
same(Engine.setVoice(voice, 0).count, 0); Engine.setParam(134, 5); Engine.hit(voice, 60, 100, now + 5, 40);
Engine.tuning = Tuning.equal ? Tuning.equal(19) : null;
const id = Engine.note(64, 100, now + 6, null, true); Engine.noteOff(64, now + 50, id);
Engine.tuning = null;
same(sent.filter(m => m[1][0] === 0xF0).length, 0, 'no parameter is sent');
same(sent.filter(m => (m[1][0] & 0xF0) === 0x90).map(m => m[1][1]), [60, 64], 'the keys as they are: no transpose, no tuning');
assert.strictEqual(Engine.dev, null);
// the envelope's knobs still belong to the preset
sent.length = 0; assert.strictEqual(Engine.knob(72, 30), true); same(sent.map(m => m[1]), [[0xB0, 72, 30]]);
// a program change is the stored preset again: an FM one, as far as this page knows
Engine.program(0);
same([Engine.unit, Engine.envOn], ['fm', false]);
sent.length = 0; Engine.setVoice(voice, 0);
assert.ok(sent.filter(m => m[1][0] === 0xF0).length > 140 && Engine.trn === 12, 'and the voice goes out whole again');
Engine.setUnit('8bit', now); assert.strictEqual(Engine.unit, '8bit');
Engine.panic();

console.log('unit: Erase Preset by its buttons, the Virtual Analog controllers, the 8-Bit keys, and the Engine on another engine all pass');
