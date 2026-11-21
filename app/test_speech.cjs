// Node self-test for the speech engine's MIDI events (speech.js toEvents): the layers for one FM-1 (more voices a
// note, the sub octave), and that nothing changes without them.
//   node app/test_speech.cjs
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const ctx = { console, Math };
vm.createContext(ctx);
for (const f of ['dx7.js', 'speech.js']) vm.runInContext(fs.readFileSync(__dirname + '/' + f, 'utf8'), ctx, { filename: f });
vm.runInContext('this.DX7 = DX7; this.Speech = Speech;', ctx);
const { DX7, Speech } = ctx;
const same = (a, b, msg) => assert.strictEqual(JSON.stringify(a), JSON.stringify(b), msg);
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);
const isOn = e => (e.b[0] & 0xF0) === 0x90, isOff = e => (e.b[0] & 0xF0) === 0x80, isParam = e => e.b[0] === 0xF0;

// Notes as the planner makes them: a voice each (a few parameters differ from note to note), 20 ms apart.
const voice = i => { const v = DX7.initVoice('SPEECH V'); v.ops[0].OL = 90 + i % 5; v.ops[1].OL = 60 + i % 7; v.ops[2].FF = i % 9; return v; };
const chain = (n, gap = 20, extra = {}) => Array.from({ length: n }, (_, i) => ({ v: voice(i), key: 45, start: i * gap, dur: 28, pitch: 45, ...extra }));
const opts = { sync: false };
// the first note waits for its whole voice (146 parameter changes from 25 ms on); the others are on their time
const when = i => i ? 40 + i * 20 : 25 + 146 * 0.17 + 0.5;

// ---- not layered: parameter changes early, one note-on and one note-off a note ----
let notes = chain(6), ev = Speech.toEvents(notes, opts);
assert.ok(ev.every((e, i) => !i || e.t >= ev[i - 1].t), 'in time order');
let ons = ev.filter(isOn), offs = ev.filter(isOff);
assert.strictEqual(ons.length, 6); assert.strictEqual(offs.length, 6);
assert.deepStrictEqual(Array.from(ons, e => e.b[1]), [57, 45, 57, 45, 57, 45], 'octave keys in turn');
ons.forEach((e, i) => near(e.t, when(i), 1e-9, 'note ' + i + ' on its time'));
// the third note's parameter changes start 15 ms before it (5 ms after the second note)
let third = ev.filter(e => isParam(e) && e.t > ons[1].t && e.t < ons[2].t);
assert.ok(third.length >= 3); near(third[0].t, ons[2].t - 15, 1e-9, 'early parameter changes');

// ---- tight: the same notes, each note's parameter changes ending half a millisecond before it ----
ev = Speech.toEvents(notes, { ...opts, tight: true });
assert.strictEqual(ev.filter(isOn).length, 6, 'tight adds no notes');
ons = ev.filter(isOn);
third = ev.filter(e => isParam(e) && e.t > ons[1].t && e.t < ons[2].t);
near(third[third.length - 1].t, ons[2].t - 0.5 - 0.17, 1e-9, 'the last change 0.5 ms and one step before the note');
ons.forEach((e, i) => near(e.t, when(i), 1e-9, 'the notes stay where they were'));

// ---- two voices a note: each note struck again 12.4 ms later on its own key, with its own note-off ----
ev = Speech.toEvents(notes, { ...opts, voices: 2 });
ons = ev.filter(isOn); offs = ev.filter(isOff);
assert.strictEqual(ons.length, 12); assert.strictEqual(offs.length, 12);
for (let i = 0; i < 6; i++) {
  const main = ons[2 * i], copy = ons[2 * i + 1];
  near(main.t, when(i), 1e-9, 'note ' + i);
  // (the first note is late, so its copy has moved in front of the second note's parameter changes)
  if (i) near(copy.t - main.t, 20 * 0.6180339887498949, 1e-9, 'its copy 12.4 ms later'); else assert.ok(copy.t - main.t > 1 && copy.t < 60 - 0.5);
  assert.strictEqual(copy.b[1], main.b[1], 'on the same key');
  // nothing changes the voice between a note and its copy
  assert.ok(!ev.some(e => isParam(e) && e.t > main.t && e.t < copy.t), 'no parameter change between note ' + i + ' and its copy');
}
// as many note-offs as note-ons on every key, never more offs than ons so far, and each voice sounds for the note's length
for (const key of [45, 57]) {
  let open = 0;
  for (const e of ev) if (e.b[1] === key && (isOn(e) || isOff(e))) { open += isOn(e) ? 1 : -1; assert.ok(open >= 0, 'a note-off without a note'); }
  assert.strictEqual(open, 0, 'every voice on key ' + key + ' is released');
  const on = ev.filter(e => isOn(e) && e.b[1] === key).map(e => e.t), off = ev.filter(e => isOff(e) && e.b[1] === key).map(e => e.t);
  on.forEach((t, i) => near(off[i] - t, 28, 1e-9, 'the oldest voice of the key gets the first note-off'));
}

// ---- four voices in 20 ms: copies at 4.7, 12.4 and 17.1 ms where there is room ----
ev = Speech.toEvents(chain(3, 40), { ...opts, voices: 4 });
ons = ev.filter(isOn);
assert.strictEqual(ons.length, 12);
[0, 4.721359549995796, 12.360679774997898, 17.082039324993694].forEach((d, j) => near(ons[j].t - ons[0].t, d, 1e-6, 'copy ' + j));
// ...and where the next note comes sooner, a late copy moves in front of that note's parameter changes
ev = Speech.toEvents(chain(8, 18), { ...opts, voices: 4 });
ons = ev.filter(isOn);
for (let i = 0; i < ev.length; i++) {
  if (!isParam(ev[i])) continue;
  // after a parameter change, the next note-on is a new note (on the other key), never a copy of the one before
  const before = ev.slice(0, i).filter(isOn).pop(), after = ev.slice(i).find(isOn);
  if (before && after) assert.notStrictEqual(after.b[1], before.b[1], 'a copy after the next note\'s parameter changes');
}
assert.ok(ons.length > 8 * 3 && ons.length <= 8 * 4, 'most copies fit');
const gaps = ons.map((e, i) => i ? e.t - ons[i - 1].t : 9).filter(g => g < 0.99);
assert.strictEqual(gaps.length, 0, 'no two note-ons within a millisecond');
// lag: the copies within that many milliseconds
ev = Speech.toEvents(chain(3, 40), { ...opts, voices: 4, lag: 10 });
ons = ev.filter(isOn);
near(ons[3].t - ons[0].t, 10 * 0.8541019662496847, 1e-6, 'the last of four at 0.85 of the lag');

// ---- sub: a voiced note also on the key an octave below; not an unvoiced note, not a gliding diphthong ----
notes = [...chain(2), { v: voice(2), key: 45, start: 40, dur: 28, pitch: null }, { v: voice(3), key: 45, start: 60, dur: 80, pitch: 45, diph: true }];
ev = Speech.toEvents(notes, { ...opts, sub: true });
ons = ev.filter(isOn);
assert.deepStrictEqual(Array.from(ons, e => e.b[1]), [57, 45, 45, 33, 57, 45], 'the sub under the two voiced notes only');
near(ons[1].t - ons[0].t, 0.05, 1e-9, 'with its note');
assert.strictEqual(ev.filter(isOff).length, 6);
// with more voices too
ev = Speech.toEvents(chain(2, 40), { ...opts, voices: 2, sub: true });
assert.deepStrictEqual(Array.from(ev.filter(isOn), e => e.b[1]), [57, 45, 57, 45, 33, 45], 'note, sub, copy');

// ---- phase sync (the default) still places voiced notes whole periods apart, layered or not ----
const period = 1000 / (440 * Math.pow(2, (45 - 69) / 12));
for (const o of [{}, { voices: 2 }]) {
  ev = Speech.toEvents(chain(6), o);
  const mains = ev.filter(isOn).filter((e, i) => !o.voices || i % 2 === 0);
  for (let i = 1; i < mains.length; i++) { const k = (mains[i].t - mains[i - 1].t) / period; near(k, Math.round(k), 1e-6, 'whole periods between notes'); }
}
// ---- layers with a sound of their own: the soft tone and the nasal resonance, on keys of their own ----
// The unit's voice as each note-on finds it: the parameter changes applied in the order they are sent.
const heard = ev => { const buf = new Array(156).fill(-1), out = [];
  for (const e of ev) { if (isParam(e)) buf[(e.b[3] << 7) | e.b[4]] = e.b[5]; else if (isOn(e)) out.push({ t: e.t, key: e.b[1], buf: buf.slice() }); }
  return out; };
const OPB = n => (6 - n) * 21, OL = 16, MODE = 17, FC = 18, FF = 19;
const spoken = (n, key, from, extra = {}) => Array.from({ length: n }, (_, i) => {
  const v = voice(i); v.ops[2].OL = 70; v.ops[3].OL = 65; v.ops[4].OL = 60; v.ops[5].OL = 54;
  return { v, key, start: from + i * 20, dur: 28, pitch: key, gain: -4, ...extra }; });
// eight voiced notes on one key, then four a tone higher: one soft note for each stretch, two octaves below
notes = [...spoken(8, 45, 0), ...spoken(4, 47, 160)];
let lay = Speech.layerNotes(notes, { soft: 86 });
same(lay.map(l => [l.track, l.at, l.key, l.level, l.start, l.end]), [['soft', 0, 21, 82, -5, 168], ['soft', 8, 23, 82, 155, 248]]);
ev = Speech.toEvents(notes, { ...opts, soft: 86 });
let on = heard(ev);
same(on.map(x => x.key), [21, 57, 45, 57, 45, 57, 45, 57, 45, 23, 59, 47, 59, 47], 'each soft note before the first speech note it goes with');
// the soft note takes the soft voice: the formant carriers silent, operator 1 at the pitch (ratio 4, two octaves down)
for (const k of [0, 9]) {
  const b = on[k].buf;
  same([3, 4, 5].map(n => b[OPB(n) + OL]), [0, 0, 0], 'formant carriers off for the soft note');
  same([b[OPB(1) + OL], b[OPB(1) + MODE], b[OPB(1) + FC], b[OPB(2) + FC], b[OPB(2) + OL]], [82, 0, 4, 4, 64], 'the soft tone and its modulator');
}
// ...and every speech note the speech voice again
on.forEach((x, k) => { if (x.key > 40) same([3, 4, 5].map(n => x.buf[OPB(n) + OL]), [70, 65, 60], 'speech note ' + k + ' has its formants'); });
assert.strictEqual(on[1].buf[OPB(1) + FC], 0, 'the octave-up speech voice has its own ratio back (0.5)'); assert.strictEqual(on[2].buf[OPB(1) + FC], 1);
// the soft note lasts until the stretch ends, and is released by its own note-off
const offAt = key => ev.filter(e => isOff(e) && e.b[1] === key).map(e => e.t);
near(offAt(21)[0], 168 + 40, 1e-9, 'the first soft note ends with its stretch'); near(offAt(23)[0], 248 + 40, 1e-9, 'the second too');
assert.ok(on[0].t < on[1].t - 2 && on[9].t < on[10].t - 2, 'room for the changes back before the speech note');
// the switch costs a dozen changes each way, a few times a second: far fewer than a second speech voice would
const count = o => Speech.toEvents(notes, { ...opts, ...o }).filter(isParam).length;
assert.ok(count({ soft: 86 }) - count({ tight: true }) < 2 * 2 * 16, 'two soft notes: under 16 changes each way');
// with two voices a note as well: still no change of voice between a note and its copy, and every voice released
ev = Speech.toEvents(notes, { ...opts, soft: 86, voices: 2 });
for (const key of [21, 23, 45, 47, 57, 59]) assert.strictEqual(ev.filter(e => isOn(e) && e.b[1] === key).length, ev.filter(e => isOff(e) && e.b[1] === key).length, 'key ' + key);
on = heard(ev);
on.forEach((x, k) => { if (x.key > 40) same([3, 4, 5].map(n => x.buf[OPB(n) + OL]), [70, 65, 60], 'note or copy ' + k + ' with the speech voice'); });
assert.strictEqual(on.filter(x => x.key > 40).length, 24, 'twelve notes, twelve copies');

// the nasal resonance: one note from the note before the nasal to the nasal's end, three octaves below
notes = spoken(6, 45, 0).map((nt, i) => ({ ...nt, p: ['ae', 'ae', 'm', 'm', 'm', 'ae'][i] }));
lay = Speech.layerNotes(notes, { nasal: 'nasals' });
same(lay.map(l => [l.track, l.at, l.key, l.level, l.start, l.end]), [['nasal', 1, 9, 95, 10, 108]]);
ev = Speech.toEvents(notes, { ...opts, nasal: 'nasals' });
on = heard(ev);
same(on.map(x => x.key), [57, 9, 45, 57, 45, 57, 45]);
let b = on[1].buf;
same([b[OPB(1) + MODE], b[OPB(1) + FC], b[OPB(1) + FF], b[OPB(1) + OL]], [1, 2, 43, 95], 'operator 1 fixed at 270 Hz');
same([b[OPB(2) + MODE], b[OPB(2) + FC], b[OPB(2) + OL]], [0, 8, 62], 'with the pitch in it (ratio 8, three octaves down)');
same([b[OPB(3) + MODE], b[OPB(3) + FC], b[OPB(3) + FF], b[OPB(3) + OL]], [1, 3, 0, 75], 'a quiet second resonance at 1 kHz');
same([b[OPB(4) + OL], b[OPB(5) + OL], b[OPB(6) + FC]], [0, 0, 8]);
near(offAt(9)[0], 108 + 40, 1e-9, 'until the nasal ends');
// under every voiced note instead: stretches of one key, quieter
lay = Speech.layerNotes([...spoken(3, 45, 0), ...spoken(2, 46, 60)], { nasal: 'all' });
same(lay.map(l => [l.track, l.at, l.key, l.level]), [['nasal', 0, 9, 87], ['nasal', 3, 10, 87]]);
// no layer where there is no voice (noise notes), on a gliding diphthong, or when its key would fall off the keyboard
assert.strictEqual(Speech.layerNotes(spoken(4, 45, 0, { pitch: null }), { soft: 86, nasal: 'all' }).length, 0);
assert.strictEqual(Speech.layerNotes(spoken(4, 45, 0, { diph: true }), { soft: 86 }).length, 0);
assert.strictEqual(Speech.layerNotes(spoken(4, 30, 0), { nasal: 'all' }).length, 0, 'key 30 - 36');
assert.strictEqual(Speech.layerNotes(spoken(4, 30, 0), { soft: 86 }).length, 1, 'key 30 - 24 is there');
// a gap ends a stretch: two soft notes for two words on one key
assert.strictEqual(Speech.layerNotes([...spoken(3, 45, 0), ...spoken(3, 45, 200)], { soft: 86 }).length, 2);
assert.strictEqual(Speech.layerNotes(notes, {}).length, 0, 'none unless asked');
console.log('speech.js events OK');
