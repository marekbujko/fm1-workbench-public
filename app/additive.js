// Additive: a voice maker. Algorithm 32 is six sine waves with an envelope each, so one voice is six partials of a
// sound; and an FM-1 gives every note-on of a key a voice of its own (FINDINGS.md), so a note struck once for each of
// several voices is twelve, eighteen or twenty-four partials, at the price of that many of the unit's twelve notes
// (Engine.layers plays a stack). The partials come from a wave's recipe (a saw, a square, a pulse of any width: a
// console's duty cycles on any firmware) or from a recording: its strongest partials are found, each one's level
// followed through the note, and an operator set to its pitch, its level and the envelope nearest to how it swelled
// and died away.
//
// What it cannot do: an operator's pitch is a multiple of the note in steps of one hundredth of the whole number
// under it, trimmed with its detune (so a partial sits within a cent or two, up to 32 times the note); an envelope
// has four stages; the partials all start in phase, so a wave's spectrum is right and its shape is not; and noise,
// breath and a hammer's thump are not partials. A recording should be one note, dry.
'use strict';
const Additive = (() => {
  const PER_VOICE = 6, MAX_VOICES = 4;
  const DB_STEP = 6.0206 * 32 / 256;                       // one step of an output level or an envelope level, in dB
  // An envelope rate as the Software FM-1 plays it (fm1-synth.js): the rate's 64 speeds, as dB a second going down
  // and as the milliseconds an attack takes.
  const speedOf = r => Math.min(63, (r * 41) >> 6);
  const fallDb = q => (4 + (q & 3)) * Math.pow(2, q >> 2) * 0.0633;
  const riseMs = q => 419.5 / ((4 + (q & 3)) * Math.pow(2, 2 + (q >> 2)) / 65536) / 44.1;
  const nearest = (f, want) => {                           // the rate whose speed is nearest in ratio
    let best = 99, err = Infinity;
    for (let r = 0; r <= 99; r++) { const e = Math.abs(Math.log(f(speedOf(r)) / want)); if (e < err - 1e-9) { err = e; best = r; } }
    return best;
  };
  const rateForFall = db => db <= 0.3 ? 0 : nearest(fallDb, db);
  const rateForRise = ms => ms <= 1 ? 99 : nearest(riseMs, ms);

  // ---- recipes: the level of harmonic n (1, 2, 3...) of a wave
  const WAVES = [
    ['saw', 'Saw', n => 1 / n],
    ['square', 'Square (pulse 50 %)', n => n % 2 ? 1 / n : 0],
    ['pulse25', 'Pulse 25 %', n => Math.abs(Math.sin(n * Math.PI / 4)) / n],
    ['pulse12', 'Pulse 12.5 %', n => Math.abs(Math.sin(n * Math.PI / 8)) / n],
    ['triangle', 'Triangle', n => n % 2 ? 1 / (n * n) : 0],
  ];
  // The partials of a recipe: the first `count` harmonics that sound, held while the key is down.
  function recipe(id, count = 12) {
    const w = WAVES.find(x => x[0] === id) || WAVES[0], out = [];
    for (let n = 1; out.length < count && n <= 31; n++) {
      const a = w[2](n);
      if (a > 1e-4) out.push({ ratio: n, db: 20 * Math.log10(a), attackMs: 0, fall1: 0, knee: null, fall2: 0 });
    }
    const top = Math.max(...out.map(p => p.db));
    out.forEach(p => { p.db -= top; });
    return { f0: null, partials: out, name: w[1] };
  }

  // ---- a recording
  function fft(re, im) {                                    // in place, length a power of two
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) { const a = re[i]; re[i] = re[j]; re[j] = a; const b = im[i]; im[i] = im[j]; im[j] = b; }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
      for (let i = 0; i < n; i += len) {
        let cr = 1, ci = 0;
        for (let k = 0; k < len / 2; k++) {
          const a = i + k, b = a + len / 2, xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
          re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
          const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
        }
      }
    }
  }
  // The peaks of the loudest stretch: [{ hz, amp }], strongest first.
  function peaks(x, sr) {
    const N = Math.min(16384, 1 << Math.floor(Math.log2(Math.max(1024, x.length)))), hop = N >> 2;
    let at = 0, best = -1;
    for (let s = 0; s + N <= x.length; s += hop) { let e = 0; for (let i = s; i < s + N; i += 4) e += x[i] * x[i]; if (e > best) { best = e; at = s; } }
    const M = N * 4, re = new Float64Array(M), im = new Float64Array(M);
    for (let i = 0; i < N && at + i < x.length; i++) re[i] = x[at + i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
    fft(re, im);
    const mag = new Float64Array(M / 2);
    let top = 0;
    for (let k = 0; k < M / 2; k++) { mag[k] = Math.hypot(re[k], im[k]); if (mag[k] > top) top = mag[k]; }
    const out = [], lo = Math.ceil(30 * M / sr), span = Math.max(2, Math.round(M / N * 1.5));
    for (let k = lo; k < M / 2 - 1; k++) {
      if (mag[k] < top * 3e-4 || mag[k] < mag[k - 1] || mag[k] <= mag[k + 1]) continue;
      let peak = true;
      for (let j = k - span; j <= k + span && peak; j++) if (j > 0 && j < M / 2 && mag[j] > mag[k]) peak = false;
      if (!peak) continue;
      const a = Math.log(mag[k - 1] + 1e-30), b = Math.log(mag[k]), c = Math.log(mag[k + 1] + 1e-30), d = 0.5 * (a - c) / (a - 2 * b + c);
      out.push({ hz: (k + d) * sr / M, amp: Math.exp(b - 0.25 * (a - c) * d) });
    }
    return out.sort((p, q) => q.amp - p.amp).slice(0, 80);
  }
  // The note's own frequency: the pitch whose multiples hold most of the peaks, or for a sound with no such pitch
  // (a bell) its lowest strong partial.
  function pitch(all) {
    const pk = all.filter(p => p.amp > all[0].amp * 0.05);             // the partials that are heard, not their skirts
    const total = pk.reduce((s, p) => s + p.amp, 0), cands = [];
    for (const p of pk.slice(0, 6)) for (let k = 1; k <= 6; k++) if (p.hz / k >= 30) cands.push(p.hz / k);
    // a partial is on a pitch when it is within about 20 cents of one of its first 20 multiples; of the pitches that
    // hold nearly as much as the best one, the highest (the others are its octaves and twelfths below)
    // (and a pitch has its first or second multiple among the partials: two partials of a bell can both sit on
    // multiples of some low pitch that is not there)
    const scored = cands.map(c => {
      let hit = 0, low = false;
      for (const p of pk) {
        const r = p.hz / c, n = Math.round(r);
        if (n >= 1 && n <= 20 && Math.abs(r / n - 1) < 0.012) { hit += p.amp; if (n <= 2) low = true; }
      }
      return { hz: c, hit: low ? hit : 0 };
    });
    const most = Math.max(...scored.map(s => s.hit));
    const best = scored.filter(s => s.hit >= 0.9 * most).sort((a, b) => b.hz - a.hz)[0];
    if (!best || best.hit < 0.75 * total) return pk.slice().sort((a, b) => a.hz - b.hz)[0].hz;
    // on that pitch, the partial that is nearest a whole multiple says where it is exactly
    const near = pk.filter(p => { const r = p.hz / best.hz; return Math.round(r) >= 1 && Math.abs(r / Math.round(r) - 1) < 0.012; }).sort((a, b) => b.amp - a.amp)[0];
    return near ? near.hz / Math.round(near.hz / best.hz) : best.hz;
  }
  // One partial's level through the note, in dB, a value every `hop` samples.
  function follow(x, sr, hz, hop, win) {
    const c = 2 * Math.cos(2 * Math.PI * hz / sr), out = [];
    for (let s = 0; s + win <= x.length; s += hop) {
      let a = 0, b = 0;
      for (let i = 0; i < win; i++) { const v = x[s + i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / win)) + c * a - b; b = a; a = v; }
      out.push(10 * Math.log10((a * a + b * b - c * a * b) / (win * win / 16) + 1e-14));
    }
    return out;
  }
  const line = (t, y, a, b) => {                            // least squares through points a..b-1: { slope, at(t), err }
    let n = b - a, st = 0, sy = 0, stt = 0, sty = 0;
    for (let i = a; i < b; i++) { st += t[i]; sy += y[i]; stt += t[i] * t[i]; sty += t[i] * y[i]; }
    const slope = n > 1 ? (n * sty - st * sy) / (n * stt - st * st || 1e-9) : 0, off = (sy - slope * st) / n;
    let err = 0;
    for (let i = a; i < b; i++) err += (y[i] - off - slope * t[i]) ** 2;
    return { slope, off, err };
  };
  // How a partial swelled and died away: { top, attackMs, fall1, knee, fall2 } (its level at the top, in dB; dB a
  // second down to `knee` dB under the top, then fall2; knee null for one slope; fall 0 for a level that holds).
  // `half`: half the length of the window the levels were taken through, in seconds.
  function shape(db, dt, half) {
    // Its top: its loudest moment, the last tenth of a second left out (a click where the note is cut off can be
    // louder than the note)
    const last = Math.max(1, db.length - Math.ceil(0.1 / dt));
    let pk = 0;
    for (let i = 1; i < last; i++) if (db[i] > db[pk]) pk = i;
    let from = pk;
    while (from > 0 && db[from - 1] > db[pk] - 30) from--;
    let up = from;
    while (up < pk && db[up] < db[pk] - 3) up++;
    const attackMs = (up - from) * dt * 1000;
    let end = db.length;
    for (let i = pk; i < db.length; i++) if (db[i] < db[pk] - 55) { end = i; break; }
    // A note that stops dead (the key let go, the end of the file) is not a partial dying away: what falls 25 dB
    // in its last 80 ms from a level still near the top is left out.
    const cut = end - Math.ceil(0.08 / dt);
    if (cut > pk + 3 && db[cut] > db[pk] - 20 && db[Math.min(end, db.length - 1)] < db[cut] - 25) end = cut;
    const t = [], y = [];
    for (let i = pk; i < end; i++) { t.push((i - pk) * dt); y.push(db[i] - db[pk]); }
    // A partial that dies quickly has fallen by the middle of the first window it is whole in: its level as it was struck
    const top = f => db[pk] + (attackMs < 10 ? f * half : 0);
    if (t.length < 4) return { top: db[pk], attackMs, fall1: 0, knee: null, fall2: 0 };
    const one = line(t, y, 0, t.length);
    let two = null;
    for (let k = 3; k < t.length - 3; k++) {
      const a = line(t, y, 0, k), b = line(t, y, k, t.length);
      if (!two || a.err + b.err < two.err) two = { err: a.err + b.err, k, a, b };
    }
    const flat = s => (s > -1.5 ? 0 : -s);
    if (two && two.err < one.err * 0.5 && Math.abs(two.a.slope) > 2 * Math.abs(two.b.slope) + 2) {
      const knee = Math.max(0, -(two.a.off + two.a.slope * t[two.k]));
      if (knee > 3) return { top: top(flat(two.a.slope)), attackMs, fall1: flat(two.a.slope), knee, fall2: flat(two.b.slope) };
      return { top: db[pk] - Math.min(knee, 3), attackMs, fall1: flat(two.b.slope), knee: null, fall2: flat(two.b.slope) };      // a click at the start, no more
    }
    return { top: top(flat(one.slope)), attackMs, fall1: flat(one.slope), knee: null, fall2: flat(one.slope) };
  }
  // The partials of a recording (mono samples): { f0, partials: [{ ratio, db, attackMs, fall1, knee, fall2 }] },
  // loudest first. `note`: the key it is a recording of, when that is known (else its pitch is worked out).
  function analyse(samples, sr, { count = 12, note = null } = {}) {
    let top = 0;
    for (let i = 0; i < samples.length; i++) top = Math.max(top, Math.abs(samples[i]));
    if (top < 1e-5) throw new Error('the recording is silent');
    let start = 0;
    while (start < samples.length && Math.abs(samples[start]) < top * 0.02) start++;
    const x = samples.subarray(Math.max(0, start - 256));
    if (x.length < 2048) throw new Error('the recording is too short');
    const pk = peaks(x, sr);
    if (!pk.length) throw new Error('no partial found');
    let f0 = pitch(pk);
    if (note != null) {                                      // the partial nearest that key, if one is within a semitone
      const want = 440 * Math.pow(2, (note - 69) / 12), near = pk.filter(p => Math.abs(Math.log2(p.hz / want)) < 1 / 12).sort((a, b) => b.amp - a.amp)[0];
      f0 = near ? near.hz : want;
    }
    const chosen = [];
    for (const p of pk) {
      const ratio = p.hz / f0;
      if (ratio < 0.495 || ratio > 31.99 || chosen.some(c => Math.abs(c.hz / p.hz - 1) < 0.015)) continue;
      chosen.push(p);
      if (chosen.length >= count) break;
    }
    const hop = 256, win = 2048, dt = hop / sr;
    const partials = chosen.map(p => { const { top, ...s } = shape(follow(x, sr, p.hz, hop, win), dt, win / 2 / sr); return { ratio: p.hz / f0, db: top, ...s }; });
    const ref = Math.max(...partials.map(p => p.db));
    partials.forEach(p => { p.db -= ref; });
    partials.sort((a, b) => b.db - a.db);
    return { f0, partials, name: null };
  }

  // ---- voices
  // An operator at `ratio` times the note: coarse, fine (hundredths of the coarse) and detune for what is left,
  // `cents` a step of detune (0.9 on FM-1+VA, 2.8 on M-VAVE's firmware).
  function tune(op, ratio, cents) {
    const base = ratio < 1 ? 0.5 : Math.min(31, Math.floor(ratio));
    op.MODE = 0; op.FC = ratio < 1 ? 0 : base;
    op.FF = Math.max(0, Math.min(99, Math.round((ratio / base - 1) * 100)));
    const left = 1200 * Math.log2(ratio / (base * (1 + op.FF / 100)));
    op.DT = 7 + Math.max(-7, Math.min(7, Math.round(left / cents)));
  }
  // The voices (as dx7.js has voices) for an analysis or a recipe: up to `voices` of them, six partials each, the
  // loudest six in the first so that it is the best the sound can be on one voice. All of them together are as loud
  // as one operator at full level.
  function voices(an, { voices: nv = 2, cents = 0.9, name = 'ADDITIVE', release = 'ring' } = {}) {
    nv = Math.max(1, Math.min(MAX_VOICES, nv | 0));
    const ps = an.partials.slice().sort((a, b) => b.db - a.db).slice(0, nv * PER_VOICE);
    const sum = ps.reduce((s, p) => s + Math.pow(10, p.db / 20), 0) || 1, drop = 20 * Math.log10(sum);
    const made = [];
    for (let k = 0; k * PER_VOICE < ps.length; k++) {
      const part = ps.slice(k * PER_VOICE, (k + 1) * PER_VOICE).sort((a, b) => a.ratio - b.ratio);
      const v = DX7.initVoice((`ADD ${name}`).slice(0, 8).padEnd(8) + ' ' + (k + 1));
      Object.assign(v.g, { ALG: 31, FB: 0, OKS: 1, LFS: 35, LFD: 0, LPMD: 0, LAMD: 0, LPMS: 0, TRNP: 24 });
      v.ops.forEach((o, i) => {
        const p = part[i];
        Object.assign(o, { OL: 0, KVS: 1, RS: 0, AMS: 0, LD: 0, RD: 0, R1: 99, L1: 99, R2: 99, L2: 99, R3: 99, L3: 99, R4: 70, L4: 0, MODE: 0, FC: 1, FF: 0, DT: 7 });
        if (!p) return;
        tune(o, p.ratio, cents);
        o.OL = Math.max(0, Math.min(99, Math.round(99 + (p.db - drop) / DB_STEP)));
        o.R1 = rateForRise(p.attackMs);
        const holds = !p.fall1 && !p.fall2;
        if (p.knee != null) { o.R2 = rateForFall(p.fall1); o.L2 = Math.max(0, Math.round(99 - p.knee / DB_STEP)); o.R3 = rateForFall(p.fall2); o.L3 = p.fall2 ? 0 : o.L2; }
        else if (!holds) { o.R2 = rateForFall(p.fall1); o.L2 = 0; o.L3 = 0; }
        // the key let go: a held partial goes quickly, one that was dying away goes on as it was (ring) or is damped
        o.R4 = holds || release === 'damp' ? 62 : Math.max(rateForFall(p.fall2 || p.fall1), 30);
      });
      made.push(DX7.clampVoice(v));
    }
    return made;
  }
  // Is this voice one made here? While it is the editor's, the stack it belongs to is played.
  const made = v => v.name.startsWith('ADD ');

  return { PER_VOICE, MAX_VOICES, WAVES, recipe, analyse, voices, made, rateForFall, rateForRise, fallDb, riseMs, speedOf };
})();
