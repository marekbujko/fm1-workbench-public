// Node self-test for the play aids (play.js): keys locked to a scale or laid out as tines, chords, strum, the
// arpeggiator's modes, the mbira patterns and latch, what its player sends through the Engine and when, and the same
// notes played by the Software FM-1.
//   node app/test_play.cjs
const fs = require('fs'), vm = require('vm'), assert = require('assert');
let now = 1000, worker = null;
const ctx = {
  performance: { now: () => now }, console,
  Worker: class { constructor() { worker = this; } postMessage() {} }, URL: { createObjectURL: () => '' }, Blob: class {},
};
vm.createContext(ctx);
for (const f of ['dx7.js', 'fm1-synth.js', 'tuning.js', 'play.js', 'engine.js']) vm.runInContext(fs.readFileSync(__dirname + '/' + f, 'utf8'), ctx);
vm.runInContext('this.DX7 = DX7; this.FM1Core = FM1Core; this.Play = Play; this.Engine = Engine;', ctx);
const { DX7, FM1Core, Play, Engine } = ctx;
const same = (a, b, msg) => assert.strictEqual(JSON.stringify(a), JSON.stringify(b), msg);
const cfg = over => ({ ...Play.defaults(), ...over });

// ---- keys locked to a scale ----
// snap: every key to the nearest note of the scale, the lower of two as near
same([60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72].map(k => Play.note(cfg({ lock: 'snap' }), k)),
  [60, 60, 62, 62, 64, 65, 65, 67, 67, 69, 69, 71, 72]);
same([60, 61, 62, 63, 64].map(k => Play.note(cfg({ lock: 'snap', root: 2, scale: 'pentam' }), k)), [60, 60, 62, 62, 65], 'D minor pentatonic: D F G A C');
// white: the white keys are the scale in turn from the keyboard's lowest C; a black key a semitone above its left neighbour
const aMinor = cfg({ lock: 'white', root: 9, scale: 'minor' });
same([60, 62, 64, 65, 67, 69, 71, 72].map(k => Play.note(aMinor, k, 60)), [69, 71, 72, 74, 76, 77, 79, 81]);
assert.strictEqual(Play.note(aMinor, 61, 60), 70);
assert.strictEqual(Play.note(aMinor, 59, 60), 67, 'a key below the lowest C goes on down the scale');
assert.strictEqual(Play.note(aMinor, 48, 48), 57, 'the scale starts at the keyboard\'s lowest C, wherever that is');
same([60, 62, 64, 65, 67, 69].map(k => Play.note(cfg({ lock: 'white', scale: 'penta' }), k, 60)), [60, 62, 64, 67, 69, 72], 'five notes to an octave');
// tines: a kalimba's layout, the lowest note in the middle and the scale going up by turns to its left and its right
const tines = cfg({ lock: 'tine' });
same([48, 50, 52, 53, 55, 57, 59, 60, 62, 64, 65, 67, 69, 71, 72].map(k => Play.note(tines, k, 48)), [71, 67, 64, 60, 57, 53, 50, 48, 52, 55, 59, 62, 65, 69, 72]);
same([59, 60, 62].map(k => Play.note(cfg({ lock: 'mirror' }), k, 48)), [52, 48, 50], 'mirrored: to the right first');
assert.strictEqual(Play.note(tines, 61, 48), 49, 'a black key: the tine of the white key on its left, a semitone up');
same([60, 59, 62].map(k => Play.note(cfg({ lock: 'tine', root: 7, scale: 'penta' }), k, 48)), [55, 57, 59], 'any scale on any note: G A B');
same(Play.notes({ ...tines, chord: 'triad' }, 60, 48), [48, 52, 55], 'a tine plays its chord too');
same([60, 62, 64, 65, 67, 69, 71, 72].map(k => Play.note(tines, k, 60, 8)), [72, 69, 65, 62, 60, 64, 67, 71], 'a keyboard of eight white keys: its own middle key is the lowest tine');
assert.strictEqual(Play.note(cfg(), 61), 61, 'off: the key itself');
assert.strictEqual(Play.note(cfg({ lock: 'white', root: 11 }), 127, 0), null, 'a note off the end of the range is not played');

// ---- chords ----
const cMajor = cfg({ lock: 'white', chord: 'triad' });
same(Play.notes(cMajor, 60, 60), [60, 64, 67]);
same(Play.notes(cMajor, 62, 60), [62, 65, 69], 'the chord that belongs on the key: D minor in C major');
same(Play.notes(cMajor, 71, 60), [71, 74, 77], 'B diminished');
same(Play.notes({ ...cMajor, chord: 'seventh' }, 67, 60), [67, 71, 74, 77], 'G7');
same(Play.notes({ ...cMajor, chord: 'power' }, 60, 60), [60, 67, 72]);
same(Play.notes({ ...cMajor, chord: 'sus4' }, 60, 60), [60, 65, 67]);
same(Play.notes(cfg({ lock: 'snap', chord: 'triad' }), 61), [60, 64, 67], 'a snapped key plays its note\'s chord');
same(Play.notes(cfg({ chord: 'triad' }), 61), [61, 65, 68], 'keys not locked: the same shape on every key');
same(Play.notes(cfg({ chord: 'ninth' }), 61), [61, 65, 68, 71, 75]);
same(Play.notes(cfg({ lock: 'white', scale: 'penta', chord: 'triad' }), 62, 60), [62, 67, 69], 'not seven notes: the shape, kept in the scale');
same(Play.notes(cfg({ chord: 'ninth' }), 120), [120, 124, 127], 'notes above 127 are left out');

// ---- strum ----
let st = Play.newState();
same(Play.down(cfg({ chord: 'triad', strum: 30 }), st, 60, 90), [{ note: 60, vel: 90, delay: 0 }, { note: 64, vel: 90, delay: 30 }, { note: 67, vel: 90, delay: 60 }]);
same(Play.down(cfg({ chord: 'triad', strum: 30, strumDir: 'down' }), Play.newState(), 60, 90).map(e => e.note), [67, 64, 60]);
st = Play.newState();
const alt = cfg({ chord: 'triad', strum: 20, strumDir: 'alt' });
same([0, 1, 2].map(() => Play.down(alt, st, 60, 90)[0].note), [60, 67, 60], 'up, then down, then up');
same(Play.down(cfg(), Play.newState(), 60, 100), [{ note: 60, vel: 100, delay: 0 }]);

// ---- the arpeggiator ----
// E, C, G pressed in that order
const held = c => { const s = Play.newState(); [[64, 80], [60, 100], [67, 90]].forEach(([k, v]) => Play.down(c, s, k, v)); return s; };
const run = (over, n, rand) => { const c = cfg({ arp: true, ...over }), s = held(c); return Array.from({ length: n }, () => Play.step(c, s, rand).map(h => h.note)); };
same(run({ mode: 'up' }, 4), [[60], [64], [67], [60]]);
same(run({ mode: 'up', oct: 2 }, 7), [[60], [64], [67], [72], [76], [79], [60]], 'the run climbs through the octaves before it starts again');
same(run({ mode: 'down' }, 4), [[67], [64], [60], [67]]);
same(run({ mode: 'inclusive' }, 8), [[60], [64], [67], [67], [64], [60], [60], [64]], 'top and bottom twice at each turn');
same(run({ mode: 'exclusive' }, 6), [[60], [64], [67], [64], [60], [64]], 'top and bottom once');
same(run({ mode: 'order' }, 4), [[64], [60], [67], [64]], 'as the keys were pressed');
same(run({ mode: 'repeat', oct: 2 }, 3), [[60, 64, 67], [72, 76, 79], [60, 64, 67]], 'every held note on each step');
let seed = 1;
const dice = () => (seed = seed * 16807 % 2147483647) / 2147483647;
const shuffled = run({ mode: 'random' }, 9, dice).map(x => x[0]);
for (let k = 0; k < 9; k += 3) same(shuffled.slice(k, k + 3).sort(), [60, 64, 67], 'random: every note once each time round');
assert.ok(new Set([0, 3, 6].map(k => shuffled.slice(k, k + 3).join())).size > 1, 'and not the same order every time');
st = Play.newState();
const one = cfg({ arp: true, mode: 'exclusive' });
Play.down(one, st, 60, 100);
same([0, 1, 2].map(() => Play.step(one, st)), [[{ note: 60, vel: 100 }], [{ note: 60, vel: 100 }], [{ note: 60, vel: 100 }]], 'one note: itself, each step');
st = Play.newState();
Play.down(cfg({ arp: true, oct: 2 }), st, 120, 100);
same([0, 1].map(() => Play.step(cfg({ arp: true, oct: 2 }), st)[0].note), [120, 120], 'an octave above 127 is played an octave down');
same(Play.step(cfg({ arp: true }), held(cfg({ arp: true })))[0], { note: 60, vel: 100 }, 'a note keeps the velocity of its key');
same(Play.step(cfg({ arp: true }), Play.newState()), [], 'no chord, no notes');
// chords into the arpeggiator: one key, the chord's notes
st = Play.newState();
const chordArp = cfg({ arp: true, lock: 'white', chord: 'triad' });
same(Play.down(chordArp, st, 62, 100, 60), [], 'the arpeggiator plays the key, not the key itself');
same([0, 1, 2].map(() => Play.step(chordArp, st)[0].note), [62, 65, 69]);

// ---- the mbira patterns: twelve pulses of a bass and a treble line over the held chord (C E G, two octaves) ----
const cycle = (mode, keys = [[64, 80], [60, 100], [67, 90]], over = {}) => {
  const c = cfg({ arp: true, mode, oct: 2, ...over }), s = Play.newState();
  keys.forEach(([k, v]) => Play.down(c, s, k, v));
  return Array.from({ length: 12 }, () => Play.step(c, s));
};
const pitches = steps => steps.map(h => h.map(x => x.note));
same(pitches(cycle('thumbs')), [[48], [60], [55], [64], [48], [67], [55], [64], [48], [72], [55], [67]], 'the thumbs by turns: the bass (root and fifth, an octave down), the treble');
same(pitches(cycle('cascade')), [[48, 79], [76], [72], [55, 67], [64], [60], [48, 79], [76], [72], [55, 67], [64], [60]], 'the treble falls from the top, the bass on the beats');
same(pitches(cycle('three2')), [[48, 60], [], [64], [55], [67], [], [48, 72], [], [67], [55], [64], []], 'the bass every three pulses under a treble every two');
same(pitches(cycle('interlock')), [[48, 60], [48], [67], [55], [64], [52], [55, 72], [60], [67], [55], [76], [64]], 'a second player answers each note a pulse later, an octave lower');
same(cycle('thumbs').slice(0, 4).map(h => h[0].vel), [100, 74, 74, 70], 'the first pulse loudest, then each beat; a note keeps its key\'s velocity');
same(pitches(cycle('thumbs', [[60, 100], [64, 100]])).slice(0, 3), [[48], [60], [55]], 'a chord with no fifth: the bass plays the fifth all the same');
same(pitches(cycle('thumbs', [[59, 100], [62, 100], [65, 100]]))[2], [53], 'a diminished chord: its own fifth');
same(pitches(cycle('thumbs', [[60, 100], [64, 100], [67, 100]], { oct: 1 })).map(h => h[0]), [48, 60, 55, 64, 48, 67, 55, 64, 48, 60, 55, 67], 'one octave: the treble stays inside the chord');
same(pitches(cycle('thumbs', [[2, 100]])).slice(0, 2), [[2], [2]], 'a bass note under the bottom of the range is played an octave up');
assert.strictEqual(cycle('cascade').concat(cycle('three2'), cycle('interlock')).every(h => new Set(h.map(x => x.note)).size === h.length), true, 'no note twice on one pulse');

// latch: the chord outlives the keys; the next key after all are up starts a new one; keys pressed together join
const lat = cfg({ arp: true, latch: true });
st = Play.newState();
Play.down(lat, st, 60, 100); Play.down(lat, st, 64, 100); Play.up(lat, st, 60); Play.up(lat, st, 64);
same(st.chord.map(e => e.key), [60, 64], 'held after the keys are up');
Play.step(lat, st); Play.step(lat, st); Play.step(lat, st);
Play.down(lat, st, 67, 100);
same([st.chord.map(e => e.key), st.i], [[67], 0], 'a new chord, from its first step');
Play.down(lat, st, 71, 100);
same(st.chord.map(e => e.key), [67, 71], 'a key pressed while another is down joins the chord');
Play.up(lat, st, 67);
Play.unlatch(st);
same(st.chord.map(e => e.key), [71], 'latch off: the keys still down');
const noLatch = cfg({ arp: true });
Play.up(noLatch, st, 71);
same(st.chord, []);

// ---- time ----
assert.strictEqual(Play.stepMs(cfg({ rate: '1/8' }), 120), 250);
assert.ok(Math.abs(Play.stepMs(cfg({ rate: '1/16T' }), 120) - 500 / 6) < 1e-9);
same([0, 1, 2, 3].map(i => Play.swingMs(cfg({ swing: 75 }), 120, i)), [0, 125, 0, 125], 'every second step, three quarters of the way through the pair');
assert.strictEqual(Play.swingMs(cfg(), 120, 1), 0);
assert.strictEqual(Play.gateMs(cfg({ gate: 60 }), 120), 150);
same(Play.clean({ lock: 'nonsense', root: 40, oct: '3', gate: null, arp: 1 }), { ...Play.defaults(), root: 11, oct: 3, arp: true }, 'a stored configuration is made valid');
same(Play.clean(null), Play.defaults());

// ---- the player and the Engine: what is sent, and when ----
const sent = [];                                           // [time, status, key, velocity]
Engine.timing = 'timestamp';                               // a message for later is handed over at once, with its time
Engine.out = { send: (bytes, t) => sent.push([Math.round((t || now) * 10) / 10, ...bytes]) };
const ons = () => sent.filter(m => (m[1] & 0xF0) === 0x90).map(m => [m[0], m[2]]);
const offs = () => sent.filter(m => (m[1] & 0xF0) === 0x80).map(m => [m[0], m[2]]);
// Run the Engine's clock to `until`, a tick every 5 ms.
const runTo = until => { while (now < until) { now += 5; worker.onmessage(); } };
// Every note-on has its note-off at or after it, on the same key: nothing hangs.
const balanced = () => {
  const open = new Map();
  for (const m of sent.slice().sort((a, b) => a[0] - b[0] || (a[1] & 0xF0) - (b[1] & 0xF0))) {
    const on = (m[1] & 0xF0) === 0x90;
    if (!on && (m[1] & 0xF0) !== 0x80) continue;
    open.set(m[2], (open.get(m[2]) || 0) + (on ? 1 : -1));
  }
  return [...open.values()].every(n => n <= 0);
};
let beat = null;
const P = Play.player({ engine: Engine, bpm: () => 120, base: () => 60, grid: () => beat });

// the arpeggiator: 1/8 at 120 a minute is a step every 250 ms, sounding for 60% of it
P.set(cfg({ arp: true }));
P.down(60, 100); P.down(64, 100); P.down(67, 100);
assert.ok(P.running);
runTo(1700);
same(ons().slice(0, 3), [[1025, 60], [1275, 64], [1525, 67]], 'a step every 250 ms, from a moment after the first key');
same(offs().slice(0, 2), [[1175, 60], [1425, 64]], 'each note for 150 ms');
P.up(60); P.up(64); P.up(67);
runTo(2600);
assert.ok(!P.running, 'no keys, no arpeggio');
assert.ok(ons().every(m => m[0] <= 1700 + 120 + 5), 'nothing new after the keys are up, past what was already on its way');
assert.ok(balanced(), 'every note is ended');
same(offs().filter(m => m[0] === 1675), [[1675, 67]], 'the last note keeps its length');

// with the drums playing, the first step waits for their beat
sent.length = 0; beat = now - 60;                          // the beat fell 60 ms ago: the next 1/8 is in 190 ms
P.down(60, 100);
runTo(now + 300);
same(ons()[0], [beat + 250, 60]);
P.up(60); runTo(now + 400);
// and while it runs it stays on that beat as the beat moves (a clock that is followed, a tempo that is turned)
sent.length = 0; beat = now - 60;
P.down(60, 100);
runTo(now + 300);
beat += 9;                                                 // the beat now falls 9 ms later
runTo(now + 700);
const lastOn = ons()[ons().length - 1][0], offBeat = ((lastOn - beat) % 250 + 250) % 250;
assert.ok(Math.min(offBeat, 250 - offBeat) < 0.2, `the steps move with it (${offBeat.toFixed(1)} ms off the new beat)`);
P.up(60); runTo(now + 400); beat = null;

// latch through the player: the chord plays on with no key down, until latch is switched off
sent.length = 0;
P.set(cfg({ arp: true, latch: true, mode: 'repeat', rate: '1/4' }));
P.down(60, 100); P.down(67, 100); P.up(60); P.up(67);
runTo(now + 1200);
assert.ok(P.running && ons().length >= 4, 'latched');
same(ons().slice(0, 2).map(m => m[1]), [60, 67], 'repeat: the chord on one step');
assert.strictEqual(ons()[0][0], ons()[1][0]);
P.set(cfg({ arp: true, mode: 'repeat', rate: '1/4' }));
runTo(now + 1200);
assert.ok(!P.running && balanced(), 'latch off lets the chord go');

// a strummed chord: its notes 30 ms apart; a key let go before the strum is through still ends every note
sent.length = 0;
P.set(cfg({ lock: 'white', chord: 'triad', strum: 30 }));
const t0 = now;
P.down(62, 90);
same(ons(), [[t0, 62], [t0 + 30, 65], [t0 + 60, 69]]);
now += 40; P.up(62);
same(offs(), [[now, 62], [now, 65], [t0 + 61, 69]], 'the note not yet started ends just after it starts');
assert.ok(balanced());
// switching the arpeggiator on lets go of the keys that were sounding; panic lets go of everything
sent.length = 0;
P.set(cfg()); P.down(60, 100);
P.set(cfg({ arp: true }));
same(offs().map(m => m[1]), [60]);
P.set(cfg({ arp: true, latch: true })); P.down(64, 100); P.up(64);
P.reset();
assert.ok(!P.running && !P.state.chord.length && !P.state.keys.size);
runTo(now + 600);
assert.ok(balanced());

// ---- on the Software FM-1: the arpeggio as sound ----
// An up-and-down arpeggio of C major over two octaves, with swing, played by the init voice (one sine): in each step's
// window the note of that step is what sounds, at its pitch.
sent.length = 0;
P.set(cfg({ arp: true, mode: 'exclusive', oct: 2, rate: '1/16', swing: 66, gate: 80 }));
const start = now;
P.down(60, 100); P.down(64, 100); P.down(67, 100);
runTo(start + 1700);
P.up(60); P.up(64); P.up(67);
runTo(start + 2400);
const SR = 44100, core = new FM1Core(SR), frame = t => Math.round((t - start) / 1000 * SR);
for (const m of sent) core.queue(m.slice(1), frame(m[0]));
const audio = new Float32Array(frame(start + 2400));
core.render(audio, 0);
const level = (f, a, n) => {                               // one frequency over a window (Goertzel), in dB
  const c = 2 * Math.cos(2 * Math.PI * f / SR);
  let x1 = 0, x2 = 0;
  for (let i = 0; i < n; i++) { const x = audio[a + i] + c * x1 - x2; x2 = x1; x1 = x; }
  return 10 * Math.log10((x1 * x1 + x2 * x2 - c * x1 * x2) / (n * n / 4) + 1e-30);
};
const hz = n => 440 * Math.pow(2, (n - 69) / 12), stepsHeard = ons();
const want = [60, 64, 67, 72, 76, 79, 76, 72, 67, 64, 60, 64];
same(stepsHeard.slice(0, 12).map(m => m[1]), want);
const step16 = 125, late = (66 - 50) / 50 * step16;
stepsHeard.slice(0, 12).forEach(([t], i) => assert.ok(Math.abs(t - (start + 25 + i * step16 + (i % 2 ? late : 0))) < 0.2, 'step ' + i + ' on its swung time'));
stepsHeard.slice(0, 12).forEach(([t, n], i) => {
  const a = frame(t + 15), len = Math.round(0.06 * SR), own = level(hz(n), a, len);
  assert.ok(own > -30, `step ${i}: note ${n} sounds (${own.toFixed(1)} dB)`);
  for (const other of new Set(want)) if (other !== n) assert.ok(level(hz(other), a, len) < own - 15, `step ${i}: only note ${n} sounds`);
});
const peak = a => a.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
assert.ok(peak(audio.subarray(frame(start + 2200))) < peak(audio) / 1000, 'silent after the keys are up (60 dB under the notes)');

console.log('play: scale lock, tines, chords, strum, arpeggiator, mbira patterns, latch, the player\'s messages and the Software FM-1 all pass');
