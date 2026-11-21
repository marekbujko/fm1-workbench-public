// Reference cases from the web app's play aids (app/play.js), voice makers (app/kalimba.js, app/organ.js), pattern
// tools (app/patgen.js) and MIDI clock (app/clock.js) for the Kotlin ports' parity tests (core/Play.kt, Kalimba.kt,
// Organ.kt, PatGen.kt, Clock.kt).
//   node android/tools/make_play_vectors.cjs
//     ->  android/app/src/test/resources/play_vectors.json, kalimba_vectors.json, gen_vectors.json
const fs = require('fs'), vm = require('vm'), path = require('path');
const ctx = { console, Math };
vm.createContext(ctx);
for (const f of ['dx7.js', 'play.js', 'kalimba.js', 'organ.js', 'patgen.js', 'clock.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', '..', 'app', f), 'utf8'), ctx);
vm.runInContext('this.DX7 = DX7; this.Play = Play; this.Kalimba = Kalimba; this.Organ = Organ; this.PatGen = PatGen; this.Clock = Clock;', ctx);
const { DX7, Play, Kalimba, Organ, PatGen, Clock } = ctx;
const ids = list => list.map(x => x[0]);

// 1) what a key plays: every way of locking the keys, on two roots, in every scale, with every chord, on the web
//    app's keyboard of 15 white keys and on the Android app's of 8
const notes = [];
for (const lock of ids(Play.LOCKS)) for (const root of [0, 9]) for (const scale of ids(Play.SCALES)) for (const chord of ids(Play.CHORDS)) {
  const cfg = { ...Play.defaults(), lock, root, scale, chord };
  for (const [key, base, whites] of [[47, 60, 15], [61, 60, 15], [126, 60, 15], [50, 48, 15], ...(lock === 'tine' || lock === 'mirror' ? [[62, 60, 8], [69, 60, 8]] : [])])
    notes.push([lock, root, scale, chord, key, base, whites, Play.notes(cfg, key, base, whites).join(' ')].join('|'));
}

// 2) sessions: keys going down and up and the arpeggiator stepping, with a seeded dice for the choices here and a
//    second one for the arpeggiator's shuffle
const lcg = seed => () => (seed = seed * 16807 % 2147483647) / 2147483647;
const runs = [];
let n = 0;
for (const mode of ids(Play.MODES)) for (const oct of [1, 2, 4]) for (const latch of [false, true]) for (const arp of [true, false]) {
  if (!arp && (oct > 1 || mode !== 'up')) continue;                            // the keys by themselves: once for each latch
  const pick = lcg(1000 + n), seed = 77 + n++;
  const of = a => a[Math.floor(pick() * a.length)];
  const cfg = { ...Play.defaults(), arp, mode, oct, latch, lock: of(ids(Play.LOCKS)), root: of([0, 3, 7]), scale: of(ids(Play.SCALES)),
    chord: of(['off', 'off', 'triad', 'seventh', 'power']), strum: of([0, 15, 40]), strumDir: of(ids(Play.STRUMS)) };
  const st = Play.newState(), dice = lcg(seed), ops = [], out = [], heldKeys = [];
  for (let k = 0; k < 40; k++) {
    const r = pick();
    if (r < 0.3 || !heldKeys.length && r < 0.5) {
      const key = 36 + Math.floor(pick() * 60), vel = 1 + Math.floor(pick() * 127);
      heldKeys.push(key);
      ops.push(['d', key, vel]); out.push(Play.down(cfg, st, key, vel, 48).map(e => [e.note, e.vel, e.delay]));
    } else if (r < 0.45) {
      const key = heldKeys.splice(Math.floor(pick() * heldKeys.length), 1)[0];
      ops.push(['u', key]); Play.up(cfg, st, key); out.push(st.chord.map(e => e.key));
    } else if (r < 0.5) {
      ops.push(['x']); Play.unlatch(st); out.push(st.chord.map(e => e.key));
    } else {
      const steps = 1 + Math.floor(pick() * 9), got = [];
      for (let s = 0; s < steps; s++) got.push(Play.step(cfg, st, dice).map(h => [h.note, h.vel]));
      ops.push(['s', steps]); out.push(got);
    }
  }
  runs.push({ cfg, seed, ops, out });
}

// 3) time
const time = [];
for (const [rate] of Play.RATES) for (const bpm of [60, 112, 120, 173]) for (const swing of [50, 60, 75]) for (const gate of [20, 60, 100]) {
  const cfg = { ...Play.defaults(), rate, swing, gate };
  time.push([rate, bpm, swing, gate, Play.stepMs(cfg, bpm), Play.swingMs(cfg, bpm, 0), Play.swingMs(cfg, bpm, 1), Play.gateMs(cfg, bpm)]);
}

const dir = path.join(__dirname, '..', 'app', 'src', 'test', 'resources');
const file = path.join(dir, 'play_vectors.json');
fs.writeFileSync(file, JSON.stringify({ notes, runs, time }) + '\n');
console.log(`play vectors: ${notes.length} keys, ${runs.length} sessions, ${time.length} timings -> ${path.relative(process.cwd(), file)} (${fs.statSync(file).size} bytes)`);

// 4) kalimba voices: every hardness on steel (the pluck's frequency goes through a power and a logarithm), then
//    settings drawn by a seeded dice. Each: the settings, then the voice's 155 values in hex.
const hex = a => Buffer.from(Array.from(a)).toString('hex');
const kal = [], kdice = lcg(4242), upTo = n => Math.floor(kdice() * (n + 1));
const voiceLine = o => [o.material, o.hardness, o.decay, o.tone, o.beat, o.buzz, o.release, hex(DX7.toVced(Kalimba.voice(o)))].join('|');
for (let hardness = 0; hardness <= 100; hardness++) kal.push(voiceLine({ ...Kalimba.defaults(), hardness }));
for (let k = 0; k < 400; k++) kal.push(voiceLine({ material: Kalimba.MATERIALS[upTo(5)][0], hardness: upTo(100), decay: upTo(100), tone: upTo(100),
  beat: upTo(100), buzz: upTo(100), release: Kalimba.RELEASES[upTo(1)][0] }));
const kfile = path.join(dir, 'kalimba_vectors.json');
fs.writeFileSync(kfile, JSON.stringify({ voices: kal }) + '\n');
console.log(`kalimba vectors: ${kal.length} voices -> ${path.relative(process.cwd(), kfile)} (${fs.statSync(kfile).size} bytes)`);

// 5) organ voices: every starting registration with every percussion, and registrations drawn by a seeded dice, on
//    one engine and on two. Each: the settings, the drawbars not heard, then the voices' 155 values in hex.
const org = [], odice = lcg(808);
const organLine = (bars, perc, vib, engines) => { const r = Organ.voices({ bars, perc, vib }, engines); return [bars, perc, vib, engines, r.silent.join(','), ...r.voices.map(v => hex(DX7.toVced(v)))].join('|'); };
for (const [, bars] of Organ.PRESETS) for (const [perc] of Organ.PERCS) for (const engines of [1, 2]) org.push(organLine(bars, perc, engines === 1 ? 0 : 2, engines));
for (let k = 0; k < 50; k++) org.push(organLine(Array.from({ length: 9 }, () => Math.floor(odice() * 9)).join(''), Organ.PERCS[Math.floor(odice() * 5)][0], Math.floor(odice() * 4), 1 + (k & 1)));

// 6) pattern tools: the dice's throws, acid lines, and variations, reversals and shifts of them. A step is written
//    as its ten values.
const stepText = s => [+s.on, s.vel, s.prob, s.rat, s.nudge, s.pitch, s.pl == null ? '' : s.pl, s.gate == null ? '' : s.gate, +s.acc, +s.slide].join(',');
const stepsText = a => a.map(stepText).join(';');
const throws = [1, 7, 12345, 4294967295].map(seed => { const r = PatGen.rng(seed); return [seed, [0, 1, 2, 3, 4, 5].map(() => r())]; });
const acids = [], tools = [], pdice = lcg(303);
for (let k = 0; k < 24; k++) {
  const seed = Math.floor(pdice() * 4294967296), len = 1 + Math.floor(pdice() * 64), scale = Play.SCALES[Math.floor(pdice() * Play.SCALES.length)];
  const o = { scale: scale[2], octaves: 1 + (k & 1), density: Math.floor(pdice() * 101), accents: Math.floor(pdice() * 101), slides: Math.floor(pdice() * 101) };
  const line = PatGen.acid(len, o, PatGen.rng(seed));
  acids.push({ seed, len, scale: scale[0], octaves: o.octaves, density: o.density, accents: o.accents, slides: o.slides, out: stepsText(line) });
  // a track of 64 steps with the line at its start, then each tool on a length of its own
  const track = line.concat(Array.from({ length: 64 - len }, PatGen.newStep)), tl = 1 + Math.floor(pdice() * 64), amount = Math.floor(pdice() * 101), by = Math.floor(pdice() * 9) - 4;
  tools.push({ track: stepsText(track), len: tl, seed: seed ^ 0x5bd1e995, amount, by, dice: stepsText(PatGen.dice(track, tl, amount, PatGen.rng((seed ^ 0x5bd1e995) >>> 0))),
    reverse: stepsText(PatGen.reverse(track, tl)), shift: stepsText(PatGen.shift(track, tl, by)) });
}

// 7) the clock: pulses to send, and a follower fed pulses (steady with jitter, a Start, a jump in tempo, a silence).
//    After each thing it is fed: its count, where it says the pulse six on will be, its tempo, and what it has heard.
const dues = [];
{ const st = { next: 1000 }; for (const [bpm, h] of [[125, 1100], [125, 1100], [250, 1125], [97.3, 1400]]) dues.push([bpm, h, Clock.due(st, bpm, h), st.next, Clock.pulseAfter(st, bpm, h - 33.3)]); }
const follow = [], cdice = lcg(2424);
for (const fallback of [120, 97]) {
  const f = Clock.follower(fallback), ops = [];
  let t = 5000;
  const feed = (bpm, count, jitter) => { for (let i = 0; i < count; i++) { ops.push(['p', t + (cdice() * 2 - 1) * jitter]); t += 60000 / bpm / 24; } };
  feed(fallback, 40, 1); ops.push(['s', t - 5]); feed(fallback, 30, 2); feed(fallback * 0.75, 30, 1); ops.push(['x']); ops.push(['c']);
  t += 3000; ops.push(['s', t - 100]); feed(140, 50, 0.5);
  const out = ops.map(op => {
    if (op[0] === 'p') f.pulse(op[1]); else if (op[0] === 's') f.start(op[1]); else if (op[0] === 'x') f.stop(); else f.cont();
    const at = f.at(f.n + 6);
    return [f.n, Number.isFinite(at) ? at : null, f.bpm(), f.heard(), f.running, f.alive(op[1] === undefined ? t : op[1]), f.heard() ? f.beatAfter((op[1] === undefined ? t : op[1]) + 60) : -1];
  });
  follow.push({ fallback, ops, out });
}
const gfile = path.join(dir, 'gen_vectors.json');
fs.writeFileSync(gfile, JSON.stringify({ organ: org, throws, acids, tools, dues, follow }) + '\n');
console.log(`gen vectors: ${org.length} organ registrations, ${acids.length} acid lines and tool runs, ${follow.length} clock runs -> ${path.relative(process.cwd(), gfile)} (${fs.statSync(gfile).size} bytes)`);