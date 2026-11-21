// Reference cases from the web app's unit engines (app/unit.js), Additive voice maker (app/additive.js) and Grains
// (app/grains.js) for the Kotlin ports' parity tests (core/UnitEngine.kt, Additive.kt, Grains.kt).
//   node android/tools/make_expansion_vectors.cjs
//     ->  android/app/src/test/resources/expansion_vectors.json
const fs = require('fs'), vm = require('vm'), path = require('path');
const ctx = { console, Math };
vm.createContext(ctx);
for (const f of ['dx7.js', 'kalimba.js', 'organ.js', 'patgen.js', 'unit.js', 'additive.js', 'grains.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', '..', 'app', f), 'utf8'), ctx);
vm.runInContext('this.DX7 = DX7; this.Kalimba = Kalimba; this.Organ = Organ; this.PatGen = PatGen; this.Unit = Unit; this.Additive = Additive; this.Grains = Grains;', ctx);
const { DX7, Kalimba, Organ, PatGen, Unit, Additive, Grains } = ctx;
const hex = a => Buffer.from(Array.from(a)).toString('hex');
const lcg = seed => () => (seed = seed * 16807 % 2147483647) / 2147483647;

// 1) the unit's engines: the presses of Erase Preset, every Virtual Analog setting's controller values and what the
//    unit keeps of them, a panel sent whole, and what every key plays on an 8-Bit preset
const unit = {
  erase: Unit.ENGINES.map(([id, label]) => [id, label, Unit.eraseMs(id), Unit.erase(id)]),
  va: Unit.VA.map(s => ({ id: s.id, cc: s.cc, label: s.label, choices: s.choices, def: s.def,
    values: Array.from({ length: s.choices ? s.choices.length : 101 }, (_, x) => [Unit.vaValue(s.id, x), Unit.vaLabel(s.id, x)]),
    outside: [-3, 250].map(x => Unit.vaValue(s.id, x)),
    kept: Array.from({ length: 128 }, (_, v) => Unit.vaKept(s.id, v)) })),
  all: [null, { wave: 3, cutoff: 40, res: 77, ktrack: 2, fenv: 100, sub: 250, noise: -4 }].map(c => [c, Unit.vaAll(c)]),
  parts: Array.from({ length: 128 }, (_, k) => { const p = Unit.part(k); return p && [p.part, p.key, p.sounds, p.name]; }),
  partList: Unit.PARTS, drums: Unit.drumTracks(),
};

// 2) Additive: the rates for a fall and a rise, the recipes, and the voices made of them and of partials drawn by a
//    seeded dice. A voice is its 155 values in hex.
const voicesHex = (an, o) => Additive.voices(an, o).map(v => hex(DX7.toVced(v)));
const rates = {
  speeds: Array.from({ length: 100 }, (_, r) => Additive.speedOf(r)),
  fall: [0, 0.3, 0.31, 0.5, 1, 2.5, 6, 13, 30, 80, 200, 700, 3000, 20000, 1e6].map(db => [db, Additive.rateForFall(db)]),
  rise: [0, 1, 1.01, 2, 5, 12, 30, 75, 200, 600, 2000, 9000, 40000].map(ms => [ms, Additive.rateForRise(ms)]),
};
const recipes = [], made = [];
for (const [id] of Additive.WAVES) {
  for (const count of [6, 12, 18, 24]) { const r = Additive.recipe(id, count); recipes.push([id, count, r.name, r.partials.map(p => [p.ratio, p.db])]); }
  for (let nv = 1; nv <= Additive.MAX_VOICES; nv++) for (const cents of [0.9, 2.8]) for (const release of ['ring', 'damp'])
    made.push([id, nv, cents, release, voicesHex(Additive.recipe(id, nv * Additive.PER_VOICE), { voices: nv, cents, name: id.toUpperCase().slice(0, 4), release })]);
}
const drawn = [], adice = lcg(3232);
for (let k = 0; k < 60; k++) {
  const n = 1 + Math.floor(adice() * 24), partials = [];
  for (let i = 0; i < n; i++) {
    const knee = adice() < 0.4 ? adice() * 40 : null;
    partials.push({ ratio: adice() < 0.1 ? 0.5 + adice() * 0.49 : 1 + adice() * 31, db: -adice() * 60, attackMs: adice() < 0.5 ? 0 : adice() * 2000,
      fall1: adice() < 0.3 ? 0 : adice() * 200, knee, fall2: adice() < 0.4 ? 0 : adice() * 60 });
  }
  const o = { voices: 1 + (k & 3), cents: k & 4 ? 2.8 : 0.9, name: 'D' + k, release: k & 8 ? 'damp' : 'ring' };
  drawn.push({ partials: partials.map(p => [p.ratio, p.db, p.attackMs, p.fall1, p.knee, p.fall2]), ...o, out: voicesHex({ f0: null, partials, name: null }, o) });
}

// 3) Additive, a recording: tones made by additions and multiplications only (a rotation for each partial, its
//    numbers given here), so that the Kotlin test makes the same samples to the bit; then what the analysis finds.
//    A partial: [cos, sin of its step, level, samples of attack, decay a sample, the sample its decay changes at, the
//    decay after it].
function tone(spec) {
  const out = new Float64Array(spec.n);
  for (const [c, s, amp, attack, decay, knee, decay2] of spec.partials) {
    let x = 0, y = 1, g = amp;
    for (let i = 0; i < spec.n; i++) {
      const env = g * (i < attack ? i / attack : 1);
      out[i] += x * env;
      const nx = x * c + y * s, ny = y * c - x * s; x = nx; y = ny;
      g *= i < knee ? decay : decay2;
    }
  }
  return Float32Array.from(out);
}
const sr = 22050, fade = dbps => Math.pow(10, -dbps / 20 / sr);
const part = (hz, amp, attackMs, dbps, kneeMs = 1e9, dbps2 = dbps) => { const w = 2 * Math.PI * hz / sr; return [Math.cos(w), Math.sin(w), amp, Math.round(attackMs * sr / 1000), fade(dbps), Math.round(kneeMs * sr / 1000), fade(dbps2)]; };
const specs = [
  { what: 'eight harmonics of 220 Hz, held to the end of the file', n: sr * 3 >> 1, count: 12, note: null, partials: [1, 2, 3, 4, 5, 6, 7, 8].map(h => part(220 * h, 0.2 / h, 0, 0)) },
  { what: 'the same, told its key', n: sr * 3 >> 1, count: 6, note: 57, partials: [1, 2, 3, 4, 5, 6, 7, 8].map(h => part(220 * h, 0.2 / h, 0, 0)) },
  { what: 'a pluck: ten harmonics of 196 Hz, the higher the shorter', n: sr * 2, count: 12, note: null, partials: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(h => part(196 * h, 0.25 / h, 0, 6 * h)) },
  { what: 'a bell: four partials that are not harmonics, one with a knee', n: sr * 2, count: 24, note: null,
    partials: [part(311, 0.3, 0, 8), part(311 * 2.76, 0.2, 0, 14), part(311 * 5.4, 0.15, 0, 60, 250, 12), part(311 * 8.93, 0.08, 0, 40)] },
  { what: 'five harmonics of 440 Hz that swell for a fifth of a second', n: sr * 3 >> 1, count: 12, note: null, partials: [1, 2, 3, 4, 5].map(h => part(440 * h, 0.2 / h, 200, 0)) },
];
const tones = specs.map(spec => {
  const an = Additive.analyse(tone(spec), sr, { count: spec.count, note: spec.note });
  return { ...spec, sr, f0: an.f0, found: an.partials.map(p => [p.ratio, p.db, p.attackMs, p.fall1, p.knee, p.fall2]),
    out: voicesHex(an, { voices: Additive.MAX_VOICES, cents: 0.9, name: 'REC', release: 'ring' }) };
});

// 4) Grains: grains of a cloud and grains' voices, the dice PatGen's (the same seed, the same throws in Kotlin)
const cfgs = [
  { ...Grains.defaults() },
  { ...Grains.defaults(), density: 60, length: 8, jitter: 100, scatter: 24, octaves: 3, timbre: 100, soften: 100 },
  { ...Grains.defaults(), density: 1, length: 400, jitter: 0, scatter: 0, octaves: 0, timbre: 0, soften: 0 },
  { ...Grains.defaults(), density: 30, length: 24, jitter: 35, scatter: 5, octaves: 1, timbre: 40, soften: 30 },
  { ...Grains.defaults(), density: 12, length: 150, jitter: 80, scatter: 0, octaves: 2, timbre: 0, soften: 75 },
  { ...Grains.defaults(), density: 45, length: 33, jitter: 10, scatter: 12, octaves: 0, timbre: 15, soften: 0 },
];
const grains = cfgs.map((cfg, k) => {
  const seed = 900 + k, rand = PatGen.rng(seed), notes = [[60], [48, 55, 64], [0, 127], [72, 60, 67, 76]][k & 3], vel = [100, 1, 127, 64][k & 3];
  return { cfg, seed, notes, vel, out: Array.from({ length: 30 }, () => { const g = Grains.grain(cfg, notes, vel, rand); return [g.note, g.vel, g.at, g.length]; }) };
});
const sources = [DX7.toVced(DX7.initVoice()), DX7.toVced(Kalimba.voice()), ...Organ.voices({ bars: '888000000', perc: 'off', vib: 0 }, 1).voices.map(v => DX7.toVced(v))];
for (const alg of [3, 4, 15, 21, 31]) { const v = DX7.initVoice('ALG ' + (alg + 1)); v.g.ALG = alg; v.ops.forEach((o, i) => { o.OL = 60 + 7 * i; o.R1 = 80; o.R4 = 40; }); sources.push(DX7.toVced(v)); }
const grainVoices = [];
sources.forEach((vced, i) => cfgs.forEach((cfg, k) => {
  const seed = 5000 + i * 16 + k, rand = PatGen.rng(seed);
  grainVoices.push({ cfg, seed, vced: hex(vced), out: Array.from({ length: 4 }, () => hex(Grains.voice(vced, cfg, rand))) });
}));

const file = path.join(__dirname, '..', 'app', 'src', 'test', 'resources', 'expansion_vectors.json');
fs.writeFileSync(file, JSON.stringify({ unit, rates, recipes, made, drawn, tones, grains, grainVoices }) + '\n');
console.log(`expansion vectors: ${unit.va.length} settings, ${recipes.length} recipes, ${made.length + drawn.length} stacks, ${tones.length} tones, ` +
  `${grains.length} clouds, ${grainVoices.length} grain voices -> ${path.relative(process.cwd(), file)} (${fs.statSync(file).size} bytes)`);
for (const t of tones) console.log(`  ${t.what}: ${t.f0.toFixed(2)} Hz, ${t.found.length} partials, ` + t.found.slice(0, 4).map(p => `x${p[0].toFixed(2)} ${p[1].toFixed(1)} dB`).join(', '));
