// Node self-test for tuning.js and the engine's per-note retuning: scale files, the split into key + pitch EG +
// detune, and the messages the engine sends for tuned notes, chords, drum hits and voice changes.
//   node app/test_tuning.cjs
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const sent = [];
const ctx = {
  performance: { now: () => 1000 }, console,
  Worker: class { postMessage() {} }, URL: { createObjectURL: () => '' }, Blob: class {},
};
vm.createContext(ctx);
for (const f of ['dx7.js', 'tuning.js', 'engine.js']) vm.runInContext(fs.readFileSync(__dirname + '/' + f, 'utf8'), ctx);
vm.runInContext('this.DX7 = DX7; this.Tuning = Tuning; this.Engine = Engine;', ctx);
const { DX7, Tuning, Engine } = ctx;
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} is not ${b}`);

// ---- scale files ----
const scl = Tuning.parseScl(`! a comment
5-limit major
 7
!
 9/8
 5/4
 4/3
 3/2
 5/3
 15/8
 2/1
`);
assert.strictEqual(scl.description, '5-limit major');
assert.strictEqual(scl.cents.length, 7);
near(scl.cents[3], 701.955, 1e-3);
near(Tuning.parseScl('x\n2\n100.5 a comment\n2\n').cents[0], 100.5);
near(Tuning.parseScl('x\n1\n2\n').cents[0], 1200);                    // "2" is the ratio 2/1, not 2 cents
assert.throws(() => Tuning.parseScl('x\n3\n9/8\n'), /lists 1 notes/);
assert.throws(() => Tuning.parseScl('x\n1\n0/4\n'), /bad ratio/);

// no mapping: 1/1 on middle C at its usual pitch, one scale step a key
const major = Tuning.fromScale('major', scl.cents);
near(major.pitch(60), 60);
near(major.pitch(61), 60 + 2.03910);                                  // 9/8
near(major.pitch(67), 72);                                            // seven keys up is the octave
near(major.pitch(53), 48);
near(major.pitch(59), 60 - 12 + 10.88269, 1e-4);                      // 15/8 below the next 1/1

// 12 equal is the keyboard as it is, 24 equal has a quarter tone a key
for (const k of [0, 37, 60, 69, 127]) near(Tuning.equal(12).pitch(k), k);
near(Tuning.equal(24).pitch(61), 60.5);
near(Tuning.BUILT_IN.bp().pitch(73), 60 + 19.01955, 1e-4);            // Bohlen-Pierce: 13 keys reach 3/1

// a keyboard mapping: a seven-note scale on the white keys, A = 440 on key 69, black keys silent
const kbm = Tuning.parseKbm(`! white keys
12
0
127
60
69
440.0
7
0
x
1
x
2
3
x
4
x
5
x
6
`);
const white = Tuning.fromScale('white', scl.cents, kbm);
near(white.pitch(69), 69);
assert.strictEqual(white.pitch(61), null);
near(white.pitch(60), 69 - 8.84359, 1e-4);                            // a 5/3 below A
near(white.pitch(72), white.pitch(60) + 12);
// a mapping of size 0 is "every key the next degree", and its reference key gets the reference pitch
const linear = Tuning.fromScale('linear', scl.cents, Tuning.parseKbm('0\n0\n127\n60\n60\n300.0\n7\n'));
near(linear.pitch(60), Tuning.hzToPitch(300));
near(linear.pitch(64) - linear.pitch(60), 7.01955, 1e-4);
assert.strictEqual(Tuning.fromScale('range', scl.cents, Tuning.parseKbm('0\n48\n72\n60\n60\n261.6255653\n7\n')).pitch(47), null);

// AnaMark .tun: whole cents, and the exact section when there is one
const tun = Tuning.parseTun('[Tuning]\nnote 0=0\nnote 69=6900\nnote 70=7050\n[Exact Tuning]\nbasefreq=8.1757989156437\nnote 70=7050.5\n');
near(tun[69], 69); near(tun[70], 70.505); assert.strictEqual(tun[71], null);
near(Tuning.fromFiles([{ name: 'A.kbm', text: '0\n0\n127\n60\n60\n300.0\n7\n' }, { name: 'S.scl', text: 'x\n1\n2/1\n' }]).pitch(61), Tuning.hzToPitch(600));
assert.throws(() => Tuning.fromFiles([{ name: 'a.txt', text: '' }]), /pick a \.scl/);

// ---- the split ----
// keys and pitch-EG steps alone reach every 12.5 cents: never more than 6.25 off, and exact on that grid
let worst = 0;
for (let c = 0; c < 1200; c += 0.5) {
  const s = Tuning.split(60 + c / 100);
  near(s.key * 100 + s.peg * 37.5 + s.err, 6000 + c, 1e-6);
  worst = Math.max(worst, Math.abs(s.err));
  assert.ok(Math.abs(s.peg) <= 4 && s.detune === 0);
}
assert.ok(worst >= 6 && worst <= 6.25 + 1e-9, 'worst on the grid ' + worst);
assert.deepStrictEqual({ ...Tuning.split(64), cost: 0 }, { key: 64, peg: 0, detune: 0, err: 0, cost: 0 });
assert.strictEqual(Tuning.split(60.5).err, 0);                        // a quarter tone is on the grid
// with the detune (0.9 cents a step, 7 steps of room) nothing is more than half a step off
worst = 0;
for (let c = 0; c < 1200; c += 0.5) worst = Math.max(worst, Math.abs(Tuning.split(60 + c / 100, 0.9, { down: 7, up: 7 }).err));
assert.ok(worst <= 0.45 + 1e-9, 'worst with detune ' + worst);
// no room to move the detune down: it is not used that way
assert.ok(Tuning.split(60.03, 0.9, { down: 0, up: 7 }).detune >= 0);
// the ends of the keyboard stay on the keyboard
assert.ok(Tuning.split(127.4).key <= 127 && Tuning.split(-0.3).key >= 0);
// a sounding key is avoided when another split is nearly as good
assert.strictEqual(Tuning.split(64.0625, 0.9, { down: 7, up: 7 }).key, 64);
const other = Tuning.split(64.0625, 0.9, { down: 7, up: 7 }, k => k === 64);
assert.ok(other.key !== 64 && Math.abs(other.err) < 1);
// ...and kept when the others are far off: cutting a note beats playing 5 cents out
assert.strictEqual(Tuning.split(64, 0.9, { down: 7, up: 7 }, k => k === 64).key, 64);

// ---- the engine ----
Engine.out = { send: bytes => sent.push([...bytes]) };
Engine.firmware = 'va';
const params = () => sent.filter(m => m[0] === 0xF0).map(m => [(m[3] << 7) | m[4], m[5]]);
const notes = () => sent.filter(m => (m[0] & 0xF0) === 0x90).map(m => m[1]);
const voice = DX7.initVoice();
Engine.setVoice(DX7.toVced(voice), 0);
sent.length = 0;

// no tuning: a tuned note is just the note
assert.strictEqual(typeof Engine.note(60, 100, 0, null, true), 'number');
assert.deepStrictEqual(sent, [[0x90, 60, 100]]);
sent.length = 0;

// 24 equal: key 61 is a quarter tone above C. Four pitch-EG levels move, then the note.
Engine.setTuning(Tuning.equal(24));
const id = Engine.note(61, 100, 0, null, true);
const q = Engine.lastTuned;                                           // 59 with +4 steps or 62 with -4: both are exact
assert.ok(Math.abs(q.peg) === 4 && q.key * 100 + q.peg * 37.5 === 6050);
assert.deepStrictEqual(params(), [130, 131, 132, 133].map(p => [p, 50 + q.peg]));
assert.deepStrictEqual(notes(), [q.key]);
assert.strictEqual(sent[sent.length - 1][0], 0x90);                   // the parameters go out before the note-on
near(Engine.lastTuned.err, 0);
// the same pitch again sends nothing but the note; its note-off matches the key that was sent
sent.length = 0;
Engine.noteOff(61, 0, id);
assert.deepStrictEqual(sent, [[0x80, q.key, 0]]);
sent.length = 0;
// an untuned note (a drum hit) puts the pitch back first
Engine.note(36, 100, 0, null);
assert.deepStrictEqual(params(), [[130, 50], [131, 50], [132, 50], [133, 50]]);
assert.deepStrictEqual(notes(), [36]);
sent.length = 0;

// just intonation with the detune: the major third is 13.7 cents flat of equal
Engine.setTuning(Tuning.BUILT_IN.ji5());
Engine.note(64, 100, 0, null, true);
const t = Engine.lastTuned;
near(t.key * 100 + t.peg * 37.5 + t.detune * 0.9 + t.err, 6386.314, 1e-3);
assert.ok(Math.abs(t.err) <= 0.45);
const dts = params().filter(([p]) => p < 126);
assert.strictEqual(dts.length, t.detune ? 6 : 0);
dts.forEach(([p, v]) => { assert.strictEqual(p % 21, 20); assert.strictEqual(v, 7 + t.detune); });
// "fine" off: keys and pitch EG only
Engine.fine = false; Engine.note(64, 100, 0, null, true);
assert.strictEqual(Engine.lastTuned.detune, 0);
Engine.fine = true;

// a voice with its own pitch envelope and detunes keeps their shape under the shift; a fixed operator keeps its detune
const v2 = DX7.initVoice();
Object.assign(v2.g, { PL1: 60, PL2: 50, PL3: 45, PL4: 50 });
v2.ops[0].DT = 10; v2.ops[1].DT = 3; v2.ops[2].MODE = 1; v2.ops[2].DT = 12;
const vced2 = DX7.toVced(v2);
const fixedDt = [0, 21, 42, 63, 84, 105].find(b => vced2[b + 17] === 1) + 20;
Engine.setTuning(Tuning.equal(24));
sent.length = 0;
Engine.hit(vced2, 61, 100, 0, null, { tune: true });
const dev = Engine.dev;
assert.deepStrictEqual([dev[130], dev[131], dev[132], dev[133]], [60, 50, 45, 50].map(x => x + Engine.shift.peg));
assert.strictEqual(dev[fixedDt], 12);
// the room for the detune is what the voice's own detunes leave: 3 down, 4 up
Engine.setTuning(Tuning.BUILT_IN.ji5());
for (let k = 48; k < 72; k++) { Engine.note(k, 100, 0, 10, true); assert.ok(Engine.lastTuned.detune >= -3 && Engine.lastTuned.detune <= 4); }
// editing a moved parameter while a shift is on: the device gets the edit plus the shift
Engine.setTuning(Tuning.equal(24)); Engine.note(61, 100, 0, null, true);
sent.length = 0;
Engine.setParam(130, 70);
assert.deepStrictEqual(params(), [[130, 70 + Engine.shift.peg]]);
// a drum hit with its own voice needs no extra messages to undo the shift: the voice diff carries it
sent.length = 0;
Engine.hit(DX7.toVced(voice), 36, 100, 0, null);
assert.deepStrictEqual([Engine.dev[130], Engine.dev[133], Engine.dev[20]], [50, 50, 7]);
assert.strictEqual(JSON.stringify(Engine.shift), '{"peg":0,"detune":0}');

// a key the mapping leaves silent plays nothing, and its note-off sends nothing
Engine.setTuning(white);
sent.length = 0;
const silent = Engine.note(61, 100, 0, null, true);
assert.strictEqual(silent, null);
Engine.noteOff(61, 0, silent);
assert.deepStrictEqual(sent, []);

// two keys a quarter tone apart held together use different keys of the unit, so neither cuts the other
Engine.setTuning(Tuning.equal(24)); Engine.panic(); sent.length = 0;
Engine.note(60, 100, 0, null, true); Engine.note(61, 100, 0, null, true); Engine.note(62, 100, 0, null, true);
assert.strictEqual(new Set(notes()).size, 3);
assert.ok(!sent.some(m => (m[0] & 0xF0) === 0x80));
console.log('tuning.js OK');

// ---- what the Tuning tab builds on ----
// built-in tunings carry their scale as lines, which round-trip through a .scl file
for (const id of Object.keys(Tuning.BUILT_IN)) {
  const t = Tuning.BUILT_IN[id](), back = Tuning.parseScl(Tuning.formatScl(t.name, t.lines));
  assert.strictEqual(back.description, t.name);
  assert.strictEqual(JSON.stringify(back.lines), JSON.stringify(t.lines));
  const again = Tuning.fromScale(t.name, back.cents);
  for (const k of [0, 59, 60, 61, 72, 127]) near(again.pitch(k), t.pitch(k), 1e-9);
}
near(Tuning.equal(13, Tuning.interval('3/1')).pitch(73), 60 + 19.01955, 1e-4);
// the root: 1/1 on A4 at 432 Hz, one step a key
const rooted = Tuning.fromScale('r', Tuning.BUILT_IN.ji5().lines.map(Tuning.interval), Tuning.rootMap(69, 432, 12));
near(rooted.pitch(69), Tuning.hzToPitch(432));
near(rooted.pitch(76) - rooted.pitch(69), 7.01955, 1e-4);
near(rooted.pitch(57), rooted.pitch(69) - 12);
// the plan for a note is what the note is then sent as, and sends nothing itself
Engine.panic(); Engine.setTuning(Tuning.BUILT_IN.ji5()); Engine.setVoice(DX7.toVced(voice), 0); sent.length = 0;
const plan = Engine.plan(64);
assert.deepStrictEqual(sent, []);
Engine.note(64, 100, 0, null, true);
assert.strictEqual(Engine.lastTuned.key, plan.key); assert.strictEqual(Engine.lastTuned.peg, plan.peg); assert.strictEqual(Engine.lastTuned.detune, plan.detune);
Engine.setTuning(null);
assert.strictEqual(Engine.plan(64), null);
console.log('tuning tab helpers OK');
