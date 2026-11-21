// Node self-test for the marching band (band.js): the marches as arranged, which instrument a part is, which library
// voice plays it, and the parts in marching order.
//   node app/test_band.cjs
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const ctx = { console };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(__dirname + '/band.js', 'utf8') + '\nthis.Band = Band;', ctx);
const { Band } = ctx;
const same = (a, b, msg) => assert.strictEqual(JSON.stringify(a), JSON.stringify(b), msg);

// ---- the marches ----
for (const id of Object.keys(Band.MARCHES)) {
  const t = Band.MARCHES[id], s = Band.march(id), beat = 60000 / t.bpm;
  same(Object.keys(s.chans).map(Number), [0, 1, 2, 3, 4, 5, 6, 9], id + ': piccolo, clarinet, two trumpets, horns, trombone, tuba, percussion');
  assert.ok(s.notes.every((n, i) => !i || n.t >= s.notes[i - 1].t), id + ': in time order');
  assert.ok(s.notes.every(n => Number.isInteger(n.note) && n.note >= 0 && n.note <= 127 && Number.isInteger(n.vel) && n.vel >= 1 && n.vel <= 127 && n.dur > 0), id + ': valid notes');
  // every instrument in its range
  const range = { 0: [70, 100], 1: [60, 96], 2: [58, 84], 3: [50, 80], 4: [53, 67], 5: [46, 58], 6: [28, 48] };
  for (const [ch, [lo, hi]] of Object.entries(range)) assert.ok(s.chans[ch].lo >= lo && s.chans[ch].hi <= hi, `${id}: channel ${ch} plays ${s.chans[ch].lo}-${s.chans[ch].hi}, wanted ${lo}-${hi}`);
  // two bars of drums alone, then the tune `times` times: every bar four beats
  const bars = 2 + t.times * t.bars.length;
  assert.ok(Math.abs(s.duration - bars * 4 * beat) < 2 * beat, `${id}: ${bars} bars, ${(s.duration / beat / 4).toFixed(2)} played`);
  for (const [m] of t.bars) assert.ok(Math.abs(m.split(/\s+/).reduce((b, x) => b + (x.includes(':') ? +x.split(':')[1] : 1), 0) - 4) < 1e-9, id + ': four beats in "' + m + '"');
  // the melody lines never sound two notes at once; the harmony is a consonance under the melody, at the same moments
  for (const ch of [0, 1, 2, 3, 5, 6]) {
    const line = s.notes.filter(n => n.ch === ch);
    assert.ok(line.every((n, i) => !i || n.t >= line[i - 1].t + line[i - 1].dur - 1e-6), `${id}: channel ${ch} is one line`);
  }
  const tp1 = s.notes.filter(n => n.ch === 2), tp2 = s.notes.filter(n => n.ch === 3);
  for (const h of tp2) {
    const m = tp1.find(n => Math.abs(n.t - h.t) < 1e-6);
    assert.ok(m && [3, 4, 5, 6, 7, 8, 9, 12].includes(m.note - h.note), `${id}: trumpet 2 a ${m && m.note - h.note} under trumpet 1`);
  }
  // percussion: the bass drum on beats one and three of every bar, a crash on each phrase, the snare in between
  const kick = s.notes.filter(n => n.ch === 9 && n.note === 36).map(n => Math.round(n.t / beat * 4) / 4);
  assert.ok(kick.every(b => b % 2 === 0), id + ': bass drum on the beat');
  assert.ok(kick.length >= 2 * bars, id + ': bass drum twice a bar');
  assert.ok(s.notes.some(n => n.ch === 9 && n.note === 38) && s.notes.some(n => n.ch === 9 && n.note === 49));
  // the tuba plays roots and fifths of the key's chords
  assert.ok(s.notes.filter(n => n.ch === 6).every(n => [0, 2, 5, 7, 9].includes(((n.note - t.tonic) % 12 + 12) % 12)), id + ': tuba on roots and fifths');
}
// the tunes themselves, in the first trumpet after the roll-off: Saints from its pickup (B flat: Bb D Eb F), Yankee
// Doodle and the Ode from their first bars
const tune = (id, n) => Band.march(id).notes.filter(x => x.ch === 2).slice(0, n).map(x => x.note);
same(tune('saints', 8), [70, 74, 75, 77, 70, 74, 75, 77], 'oh when the saints, go marching in');
same(tune('yankee', 8), [70, 70, 72, 74, 70, 74, 72, 65], 'Yankee Doodle went to town');
same(tune('ode', 8), [71, 71, 72, 74, 74, 72, 71, 69], 'Freude, schoener Goetterfunken');
// the pickup starts in the roll-off, and the first full bar starts on the third bar line
const saints = Band.march('saints'), sb = 60000 / Band.MARCHES.saints.bpm;
assert.ok(Math.abs(saints.notes.filter(n => n.ch === 2)[0].t - 5 * sb) < 1e-6 && Math.abs(saints.notes.filter(n => n.ch === 2)[3].t - 8 * sb) < 1e-6);
assert.strictEqual(Band.march('nope'), null);

// ---- which instrument a part is ----
const info = (over) => ({ ch: 0, pc: null, name: '', lo: 60, hi: 72, count: 10, ...over });
same([56, 57, 58, 60, 71, 72, 73, 65, 9].map(pc => Band.instrument(info({ pc }))), ['trumpet', 'trombone', 'tuba', 'horn', 'clarinet', 'piccolo', 'flute', 'sax', 'glockenspiel']);
same(['Tuba', 'Trumpet 2', 'Horns', 'Bb Clarinet'].map(name => Band.instrument(info({ name }))), ['tuba', 'trumpet', 'horn', 'clarinet']);
// anything else is arranged for band by how high it plays (a piano's left hand to the tuba, its right to the trumpets)
same([[30, 50], [45, 62], [55, 68], [60, 80], [72, 88], [80, 100]].map(([lo, hi]) => Band.instrument(info({ pc: 0, name: 'Piano', lo, hi }))),
  ['tuba', 'trombone', 'horn', 'trumpet', 'clarinet', 'piccolo']);
same([36, 38, 49, 42, 45, 56].map(Band.drumRole), ['kick', 'snare', 'cymbal', 'hat', 'tom', 'perc']);

// ---- which voice plays it ----
const lib = ['SYNTRUMPET', 'TRUMPET  1', 'TRUMPET  2', 'BR TRUMPET', 'TUBA-FLUTE', 'TUBA', 'HORN-STRNG', 'HORN     1', 'CLARINET', 'PICCOLO', 'TROMBONE 1', 'E.PIANO 1', 'STRINGS 1']
  .map((name, i) => ({ name, bank: 'b', vced: new Array(155).fill(i) }));
assert.ok(Band.score('TRUMPET  1', 'trumpet') > Band.score('SYNTRUMPET', 'trumpet') && Band.score('TUBA', 'tuba') > Band.score('TUBA-FLUTE', 'tuba'));
assert.strictEqual(Band.score('STRINGS 1', 'trumpet'), null);
assert.strictEqual(Band.pick(lib, 'trumpet').name, 'TRUMPET  1');
assert.strictEqual(Band.pick(lib, 'trumpet', new Set(['TRUMPET  1|b'])).name, 'TRUMPET  2', 'never the same voice twice');
assert.strictEqual(Band.pick(lib, 'tuba').name, 'TUBA'); assert.strictEqual(Band.pick(lib, 'horn').name, 'HORN     1');
assert.strictEqual(Band.pick(lib, 'oboe'), null);
// another voice of the same instrument for the mutator: one of those that say they are it, by the dice, none twice
assert.strictEqual(Band.another(lib, 'trumpet', new Set(), () => 0).name, 'TRUMPET  1');
assert.strictEqual(Band.another(lib, 'trumpet', new Set(), () => 0.999).name, 'BR TRUMPET');
assert.strictEqual(Band.another(lib, 'trumpet', new Set(['TRUMPET  1|b', 'TRUMPET  2|b', 'BR TRUMPET|b']), () => 0.5).name, 'SYNTRUMPET', 'only when no trumpet proper is left');
assert.strictEqual(Band.another(lib, 'trumpet', new Set(['TRUMPET  1|b', 'TRUMPET  2|b', 'BR TRUMPET|b', 'SYNTRUMPET|b'])), null);
assert.ok(['TUBA'].includes(Band.another(lib, 'tuba').name), 'not a voice that only mentions the instrument (TUBA-FLUTE)');

// ---- the parts of a song, in marching order ----
const song = Band.march('saints');
const chans = Object.fromEntries(Object.keys(song.chans).map(ch => [ch, { on: true, voice: null, kit: +ch === 9 }]));
const kit = role => ({ kick: { name: 'Kick', note: 36, gate: 120, voices: [{ name: 'BASS DR. 1', vced: [1] }] }, snare: { name: 'Snare', note: 38, gate: 140, voices: [{ name: 'SNARE DR.1', vced: [2] }] },
  cymbal: { name: 'Open hat', note: 54, gate: 400, voices: [{ name: 'SIZ. CYMB.', vced: [3] }] } })[role] || null;
let ps = Band.parts(song, chans, kit);
same(ps.map(p => p.name), ['Piccolo', 'Clarinet', 'Trumpet 1', 'Trumpet 2', 'Horns', 'Trombone', 'Tuba', 'Snare drum', 'Cymbals', 'Bass drum'], 'woodwinds in front, the bass drum at the back');
same(ps.slice(7).map(p => [p.drum, p.voice.name, p.track.note]), [['snare', 'SNARE DR.1', 38], ['cymbal', 'SIZ. CYMB.', 54], ['kick', 'BASS DR. 1', 36]]);
Band.cast(ps, lib);
same(ps.slice(0, 7).map(p => p.voice && p.voice.name), ['PICCOLO', 'CLARINET', 'TRUMPET  1', 'TRUMPET  2', 'HORN     1', 'TROMBONE 1', 'TUBA'], 'each part its own voice');
assert.strictEqual(new Set(ps.map(p => p.voice.name)).size, ps.length, 'no voice twice');
// a voice the player already gave a channel is kept; a part with no voice in the library is left to the editor's
chans[2].voice = { name: 'MY LEAD', vced: [9] };
ps = Band.cast(Band.parts(song, chans, kit), lib.filter(r => !/TUBA/.test(r.name)));
assert.strictEqual(ps[2].voice.name, 'MY LEAD'); assert.strictEqual(ps[3].voice.name, 'TRUMPET  1'); assert.strictEqual(ps[6].voice, null);
// fewer engines than parts: the busiest parts play; a channel switched off, or percussion not through the kit, sits out
same(Band.parts(song, chans, kit, 4).length, 4);
assert.ok(Band.parts(song, chans, kit, 4).some(p => p.drum === 'snare'));
chans[0].on = false; chans[9].kit = false;
same(Band.parts(song, chans, kit).map(p => p.key), ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c9']);
// ---- the band playing: a march through FMX's parts mode into the mix (as the Player sends it: channel = engine) ----
const c2 = { console, performance };
vm.createContext(c2);
for (const f of ['dx7.js', 'fm1-synth.js', 'fmx.js']) vm.runInContext(fs.readFileSync(__dirname + '/' + f, 'utf8'), c2);
vm.runInContext('this.DX7 = DX7; this.FMX = FMX; this.FMXMix = FMXMix;', c2);
const { DX7, FMX, FMXMix } = c2, SR = 32000;
ps = Band.parts(song, Object.fromEntries(Object.keys(song.chans).map(ch => [ch, { on: true, voice: null, kit: +ch === 9 }])), kit);
// a voice of its own for every part: INIT VOICE with another algorithm each, so the engines can be told apart
const voices = ps.map((p, e) => { const v = Array.from(DX7.toVced(DX7.initVoice())); v[134] = e; v[13] = 60; return v; });
const cfgB = { ...FMX.defaults(ps.length), mode: 'parts', auto: false, count: ps.length }, stB = FMX.newState(), live = { own: voices };
const mix = new FMXMix(SR); mix.setCount(ps.length);
mix.place(FMX.placement(cfgB).map(x => [x.left, x.right]));
voices.forEach((v, e) => FMX.loadVoice(stB, e, { vced: v, mask: 63 }).forEach(m => mix.queue(e, m, 0)));
const byKey = new Map(ps.map((p, e) => [p.key, { ...p, engine: e }]));
const seconds = 12, played = new Array(ps.length).fill(0);
for (const n of song.notes) {
  if (n.t > seconds * 1000) break;
  const drum = n.ch === 9, p = byKey.get(drum ? 'd:' + Band.drumRole(n.note) : 'c' + n.ch), key = drum ? p.track.note : n.note;
  const on = Math.round(n.t / 1000 * SR) + 64, off = on + Math.max(32, Math.round(Math.min(n.dur, drum ? p.track.gate : n.dur) / 1000 * SR));
  FMX.route(cfgB, stB, [0x90 | p.engine, key, n.vel], live).forEach(([e, m]) => { assert.strictEqual(e, p.engine, 'a part plays on its own engine'); mix.queue(e, m, on); });
  FMX.route(cfgB, stB, [0x80 | p.engine, key, 0], live).forEach(([e, m]) => mix.queue(e, m, off));
  played[p.engine]++;
}
assert.ok(played.every(n => n > 0), 'every part has notes in the first 12 s: ' + played);
const sounding = new Array(ps.length).fill(0), l = new Float32Array(128), r = new Float32Array(128);
let peak = 0, energy = 0;
for (let f = 0; f < (seconds + 3) * SR; f += 128) {
  mix.render(l, r, f);
  mix.cores.slice(0, ps.length).forEach((core, e) => { if (core.voices.length) sounding[e]++; });
  for (let i = 0; i < 128; i++) { peak = Math.max(peak, Math.abs(l[i]), Math.abs(r[i])); energy += l[i] * l[i] + r[i] * r[i]; }
}
assert.ok(sounding.every(n => n > 0), 'every engine sounded: ' + sounding);
assert.ok(mix.cores.slice(0, ps.length).every((core, e) => core.buf[134] === e), 'each engine kept its own voice');
assert.ok(peak > 0.05 && peak <= 1, 'the band is heard and stays within full scale: ' + peak.toFixed(3));
assert.ok(mix.cores.every(core => core.voices.every(v => !v.down)), 'no note left held when the music stops');
console.log('band.js OK');
