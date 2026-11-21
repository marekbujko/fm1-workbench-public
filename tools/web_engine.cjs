// The web app's own code (app/engine.js, play.js, clock.js, kalimba.js, organ.js) run in Node on a clock that is
// stepped by hand, for test_web_engine.py: the MIDI the page would send to an FM-1 on FM-1+VA, message by message
// with its time, and the voices its makers make.
//   node tools/web_engine.cjs          -> JSON on stdout: { name: { events: [[ms, bytes]], ... }, voices: { name: vced } }
const fs = require('fs'), vm = require('vm'), path = require('path');
const APP = path.join(__dirname, '..', 'app');

// A page of its own for every scenario: the Engine keeps what it knows of the unit.
function page() {
  const w = { now: 0, worker: null, sent: [] };
  const ctx = {
    performance: { now: () => w.now }, console,
    Worker: class { constructor() { w.worker = this; } postMessage() {} }, URL: { createObjectURL: () => '' }, Blob: class {},
  };
  vm.createContext(ctx);
  for (const f of ['dx7.js', 'fm1-synth.js', 'tuning.js', 'play.js', 'clock.js', 'kalimba.js', 'organ.js', 'patgen.js', 'unit.js', 'additive.js', 'grains.js', 'engine.js']) {
    vm.runInContext(fs.readFileSync(path.join(APP, f), 'utf8'), ctx, { filename: f });
  }
  vm.runInContext('Object.assign(this, { DX7, FM1T, Play, Clock, Kalimba, Organ, PatGen, Unit, Additive, Grains, Engine });', ctx);
  Object.assign(w, ctx);
  w.Engine.firmware = 'va';
  w.Engine.out = { send: (bytes, t) => w.sent.push([+(t || w.now).toFixed(3), [...bytes]]) };
  w.Engine.timing = 'timestamp';                      // messages come out with their times, at once
  w.runTo = t => { while (w.now < t) { w.now = Math.min(t, w.now + 5); if (w.worker && w.worker.onmessage) w.worker.onmessage(); } };
  w.events = () => w.sent.slice().sort((a, b) => a[0] - b[0]);
  return w;
}
const ons = ev => ev.filter(m => (m[1][0] & 0xF0) === 0x90).map(m => [m[0], m[1][1]]);

const out = { voices: {} };

// ---- the LFO's speed through a voice switch and through an edit: a sine with vibrato
{
  const w = page(), { DX7, Engine, FM1T } = w;
  const voice = lfs => { const v = DX7.initVoice('LFO ' + lfs); Object.assign(v.g, { LFS: lfs, LFD: 0, LPMD: 50, LPMS: 4, LFW: 4, LFKS: 1 }); return DX7.toVced(v); };
  const note = (t, secs) => { Engine.note(69, 100, t, secs * 1000); };
  w.now = 0;
  Engine.setVoice(voice(20), 100); note(300, 1.6);
  w.runTo(2100); Engine.setVoice(voice(60), 2100); note(2300, 1.6);
  w.runTo(4100); Engine.setParam(137, 35, 4100); note(4300, 1.6);
  w.runTo(6200);
  out.lfo = { events: w.events(), notes: [[300, 20], [2300, 60], [4300, 35]].map(([t, lfs]) => ({ t, lfs, hz: FM1T.LFO_SPEED_HZ[lfs] })), seconds: 6.4 };
  // ...and as it went out until now: the parameter, then the controller of exactly that value
  const old = [];
  const params = (v, t, was) => v.forEach((x, p) => { if (p < 145 && (!was || was[p] !== x)) old.push([t, DX7.paramSysex(p, x)]); });
  const a = voice(20), b = voice(60), cc = lfs => Math.round(lfs * 127 / 99);
  params(a, 100); old.push([100, DX7.paramSysex(155, 63)], [100, [0xB0, 76, cc(20)]], [100, [0xB0, 78, 0]], [300, [0x90, 69, 100]], [1900, [0x80, 69, 0]]);
  params(b, 2100, a); old.push([2100, [0xB0, 76, cc(60)]], [2300, [0x90, 69, 100]], [3900, [0x80, 69, 0]]);
  out.lfo_before = { events: old, notes: [[300, 20], [2300, 60]].map(([t, lfs]) => ({ t, lfs, hz: FM1T.LFO_SPEED_HZ[lfs] })), seconds: 4.3 };
}

// ---- the arpeggiator and the chord keys, as Play.player sends them. Two octaves above middle C, where notes a third
// apart are far enough apart in Hz to be told from each other within a 1/32 note.
const PLUCK = w => { const v = w.DX7.initVoice('ARP'); Object.assign(v.ops[0], { R1: 99, R2: 60, L2: 80, R3: 40, L3: 60, R4: 75 }); return w.DX7.toVced(v); };
function played(name, bpm, cfg, keys, secs) {
  const w = page(), { Engine, Play } = w;
  Engine.setVoice(PLUCK(w), 50);
  w.runTo(200);
  const P = Play.player({ engine: Engine, bpm: () => bpm, base: () => 84, grid: () => null, whites: 15 });
  P.set({ ...Play.defaults(), ...cfg });
  for (const [t, key, up] of keys) { w.runTo(t); if (up) P.up(key); else P.down(key, 100); }
  w.runTo(secs * 1000);
  const ev = w.events();
  out[name] = { events: ev, ons: ons(ev), seconds: secs + 0.6, stepMs: Play.stepMs(P.cfg, bpm), gateMs: Play.gateMs(P.cfg, bpm) };
}
const chord = [[200, 84], [200, 88], [200, 91]], up = [[2200, 84, 1], [2200, 88, 1], [2200, 91, 1]];
played('arp_16_at_120', 120, { arp: true, mode: 'up', oct: 2, rate: '1/16', gate: 60 }, [...chord, ...up], 2.6);
played('arp_32_at_180', 180, { arp: true, mode: 'inclusive', oct: 2, rate: '1/32', gate: 50 }, [...chord, ...up], 2.6);
played('arp_repeat_16_at_150', 150, { arp: true, mode: 'repeat', rate: '1/16', gate: 80 }, [...chord, ...up], 2.6);
played('strummed_chords', 120, { lock: 'white', chord: 'seventh', strum: 30 },
  [[200, 84], [700, 84, 1], [800, 86], [1300, 86, 1], [1400, 88], [1900, 88, 1], [2000, 89], [2500, 89, 1]], 3.0);

// ---- notes with a MIDI clock running under them, as the drums' Clock: Send sends it, and the same notes without
{
  const make = clock => {
    const w = page(), { Engine, Clock } = w, st = { next: 250 }, bpm = 120;
    Engine.setVoice(PLUCK(w), 50);
    if (clock) Engine.send([Clock.START], 250);
    for (let k = 0; k < 16; k++) Engine.note(60 + [0, 4, 7, 12][k % 4], 100, 300 + k * 125, 75);
    for (w.now = 0; w.now < 2500; w.now += 10) {
      if (clock && w.now >= 130) for (const t of Clock.due(st, bpm, w.now + 120)) if (t < 2400) Engine.send([Clock.PULSE], t);
      if (w.worker.onmessage) w.worker.onmessage();
    }
    if (clock) Engine.send([Clock.STOP], 2400);
    w.runTo(2700);
    return w.events();
  };
  const withClock = make(true), plain = make(false);
  out.clock = { events: withClock, ons: ons(withClock), pulses: withClock.filter(m => m[1][0] === 0xF8).length, seconds: 3.4 };
  out.clock_none = { events: plain, ons: ons(plain), seconds: 3.4 };
}

// ---- the makers' voices
{
  const { DX7, Kalimba, Organ } = page();
  for (const [name, opts] of [['kalimba steel', {}], ['kalimba bamboo, hard, short', { material: 'bamboo', hardness: 90, decay: 25 }],
    ['kalimba glass, soft, long, buzzing', { material: 'glass', hardness: 15, decay: 80, buzz: 60 }], ['kalimba brass, no twin, damped', { material: 'brass', beat: 0, release: 'damp' }]]) {
    out.voices[name] = DX7.toVced(Kalimba.voice(opts));
  }
  for (const [name, opts] of [['organ 888000000', { bars: '888000000' }], ['organ 888888 (six out)', { bars: '888888000' }], ['organ 006876540 (reed)', { bars: '006876540' }],
    ['organ 808000008 percussion 2nd fast', { bars: '808000008', perc: '2f' }], ['organ 888000000 vibrato 3', { bars: '888000000', vib: 3 }]]) {
    out.voices[name] = DX7.toVced(Organ.voices(opts).voices[0]);
  }
}

// ---- additive: a recipe's voices stacked (Engine.layers), as a key press plays them
function stacked(name, source, nv, notes) {
  const w = page(), { DX7, Engine, Additive } = w;
  const an = Additive.recipe(source, nv * 6), vs = Additive.voices(an, { voices: nv, cents: 0.9, name: source.slice(0, 4).toUpperCase() }).map(v => DX7.toVced(v));
  Engine.setVoice(vs[0], 50);
  Engine.layers = vs.length > 1 ? vs : null;
  w.runTo(200);
  const ids = [], acts = [];
  notes.forEach(([t, key, secs], i) => acts.push([t, () => { ids[i] = Engine.note(key, 100, t + 5, null, true); }], [t + secs * 1000, () => Engine.noteOff(key, w.now + 5, ids[i])]));
  for (const [t, act] of acts.sort((a, b) => a[0] - b[0])) { w.runTo(t); act(); }
  const end = Math.max(...notes.map(([t, , secs]) => t + secs * 1000));
  w.runTo(end + 300);
  const ev = w.events();
  out[name] = { events: ev, ons: ons(ev), notes: notes.map(([t, key, secs]) => ({ t: t + 5, key, secs })), voices: vs.length,
    harmonics: an.partials.map(p => [p.ratio, +p.db.toFixed(2)]), seconds: end / 1000 + 0.9 };
}
stacked('additive_saw_12', 'saw', 2, [[300, 45, 0.8], [1300, 57, 0.8]]);
stacked('additive_pulse25_18', 'pulse25', 3, [[300, 45, 0.8]]);
stacked('additive_square_6', 'square', 1, [[300, 45, 0.8]]);
// four notes at once of a two-voice stack: eight of the unit's twelve voices
stacked('additive_chord', 'saw', 2, [[300, 48, 1.2], [320, 55, 1.2], [340, 60, 1.2], [360, 64, 1.2]]);

// ---- grains: a cloud over two held keys, each grain with its own voice changes
{
  const w = page(), { DX7, Engine, Grains, PatGen } = w;
  const v = DX7.initVoice('GRAIN'); v.g.ALG = 0; v.ops[1].OL = 78; v.ops[1].FC = 2; v.ops[2].OL = 0;
  const base = DX7.toVced(v);
  Engine.setVoice(base, 50); w.runTo(200);
  const G = Grains.player({ engine: Engine, voice: () => base, mask: () => 63, rand: PatGen.rng(11) });
  G.set({ on: true, density: 30, length: 24, jitter: 60, scatter: 5, octaves: 1, timbre: 60, soften: 60 });
  w.runTo(300); G.down(72, 100); G.down(79, 100);
  w.runTo(2800); G.up(72); G.up(79);
  w.runTo(3400);
  const ev = w.events();
  out.grains = { events: ev, ons: ons(ev), seconds: 4.0, density: 30, length: 24 };
}

// ---- the unit's other engines (FM-1+VA 96 and later): Erase Preset by the buttons' controllers, then what plays
{
  const w = page(), { Engine, Unit } = w;
  const settings = { wave: 3, super: 40, detune: 30, drift: 10, sub: 55, noise: 20, pwm: 35, ftype: 1, cutoff: 62, res: 45, fenv: 25, fdecay: 70, fshape: 15, fvel: 5, ktrack: 2, lfocut: 12 };
  w.now = 0;
  Engine.setUnit('va', 100);
  const at = 100 + Unit.eraseMs('va') + 60;
  Unit.vaAll(settings).forEach(([c, v], i) => Engine.send([0xB0 | Engine.ch, c, v], at + i * 2));
  w.runTo(at + 200);
  out.unit_va = { events: w.events(), seconds: (at + 400) / 1000, settings, kept: Object.fromEntries(Unit.VA.map(s => [s.id, Unit.vaKept(s.id, Unit.vaValue(s.id, settings[s.id]))])),
    controllers: Object.fromEntries(Unit.VA.map(s => [s.id, [s.cc, s.choices ? s.choices.length : 0]])), eraseMs: Unit.eraseMs('va'),
    cutoffs: [30, 40, 50, 60, 70, 80].map(x => [x, Unit.vaValue('cutoff', x), Unit.cutoffHz(x)]) };
}
{
  const w = page(), { Engine, Unit } = w;
  w.now = 0;
  Engine.setUnit('8bit', 100);
  const t0 = 100 + Unit.eraseMs('8bit') + 150, hits = [];
  // a bar of the kit's drums as the drum sequencer plays an 8-Bit kit (a voice is named, and none is sent), then the bass and the lead
  const silent = new Array(155).fill(0);
  Unit.drumTracks().forEach(([name, key], i) => { const t = t0 + i * 150; Engine.hit(silent, key, 100, t, 60); hits.push([t, key]); });
  const notes = [[16, 'under the drums'], [41, 'bass'], [60, 'bass'], [76, 'bass'], [77, 'lead'], [100, 'lead'], [112, 'lead'], [115, 'over the lead']].map(([key, what], i) => {
    const t = t0 + 2000 + i * 400; Engine.note(key, 100, t, 250, true); return { t, key, what, part: Unit.part(key) };
  });
  w.runTo(t0 + 2000 + notes.length * 400 + 300);
  const ev = w.events();
  out.unit_8bit = { events: ev, hits, notes, seconds: (t0 + 2000 + notes.length * 400 + 800) / 1000, params: ev.filter(m => m[1][0] === 0xF0).length, eraseMs: Unit.eraseMs('8bit') };
}

process.stdout.write(JSON.stringify(out));
