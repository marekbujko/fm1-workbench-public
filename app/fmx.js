// FMX: several FM-1 engines played as one instrument, spread across the stereo field. How many is set by what the
// device can render in time (measured: measure() and plan() below).
//
// The FM-1 holds one voice at a time. X engines hold X voices, and give what one cannot: a stereo picture, and several
// sounds at once. This file decides which engine gets which message, where each engine sits and how it is tuned, and
// how many engines and notes this device renders; softsynth.js runs the engines and FMXMix (fm1-synth.js) mixes them.
//
//   unison  every engine plays every note with the editor's voice, the engines tuned apart: a wide unison
//   layer   every engine plays every note, each engine with its own voice
//   split   each engine plays its own range of keys, with its own voice
//   rotate  notes go to the engines in turn, with the editor's voice: each note has its own place in the stereo picture
//   parts   each engine plays one part of a piece, with that part's voice: a note goes to the engine of its MIDI
//           channel (channel 1 to engine A, 2 to B...). The Player's marching band plays this way (band.js, player.js).
//
// Clean: each engine as 2 or 4 FM-1 cores on staggered sample clocks, whose fold-over (aliasing) cancels when they
// are combined (FMXMix.clean in fm1-synth.js): the stray tones of bright voices and high notes go, the note stays. It
// costs that many times the notes. Lag (unison): each engine a few milliseconds later than the first, scattered, so
// the layers are copies in time as well as in tune and in place. Stack (unison): each engine a partial of the note
// (the octave below, its octaves, its harmonics, the odd ones, or an organ's stops), tuned to the exact ratio and quieter the further
// from the note it is (Tilt): the engines add up to one richer tone, as drawbars do. Engine A is the note itself, in
// the middle; the partials sit either side of it. A partial that would sound above 10 kHz plays an octave lower
// (as an organ's mixtures break back).
//
// Stage: the engines sit side by side across the stereo field (Spread), or stand in a room (FMXRoom in fm1-synth.js)
// where they can be moved about: each is heard from where it stands, through a pair of microphones, off the walls.
//
// Engine A always plays the editor's voice, except in parts, where it may have a part's voice like any other. In
// layer, split and parts, an engine given its own voice keeps it; the others follow the editor. Voice data (parameter
// changes, dumps, program changes, and the controllers FM-1+VA writes into its voice: the LFO's CC 76-78, feedback 71,
// algorithm 58, brightness 74) goes to the engines that follow the editor; notes, the other controllers (FM-1+VA's
// envelope among them), effects and pitch bend go to all of them.
'use strict';
const FMX = (() => {
  const MAX = 16, AUTO = 8;
  const VOICE_CCS = [58, 71, 74, 76, 77, 78];              // FM-1+VA's controllers that change the voice it holds
  const ENV_OFF = [0xF0, 0x7D, 0x45, 0xF7];                // the Software FM-1's own message: FM-1+VA's envelope off
  const NAMES = 'ABCDEFGHIJKLMNOP';
  const MODES = { unison: 'Unison (one voice, tuned apart)', layer: 'Layer (own voices, every note)', split: 'Split (own voices, key ranges)', rotate: 'Rotate (note by note)',
    parts: 'Parts (a piece: each part its own engine)' };
  const shared = mode => mode === 'unison' || mode === 'rotate';      // do all engines play the editor's voice?
  // A unison's stack: which multiple of the note's frequency each engine plays, engine A first.
  const STACKS = { off: 'Off', sub: 'Sub octave', octaves: 'Octaves', harmonics: 'Harmonics', odd: 'Odd harmonics', organ: 'Organ stops' };
  const SERIES = {
    sub: [1, 0.5, 1, 0.5, 1, 0.5, 1, 0.5, 1, 0.5, 1, 0.5, 1, 0.5, 1, 0.5],     // every second engine an octave below
    octaves: [1, 2, 0.5, 4, 8, 0.25, 16, 1, 2, 0.5, 4, 8, 0.25, 16, 1, 2],
    harmonics: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16],
    odd: [1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 23, 25, 27, 29, 31],
    organ: [1, 2, 3, 0.5, 4, 1.5, 5, 6, 8, 10, 12, 16, 0.25, 7, 9, 11],      // 8', 4', 2 2/3', 16', 2', 5 1/3', 1 3/5', 1 1/3', 1'...
  };
  const TOP_HZ = 10000;                                 // a partial above this plays an octave lower
  const stacked = cfg => cfg.mode === 'unison' && cfg.stack in SERIES;
  const partials = cfg => { const n = Math.max(1, Math.min(16, cfg.count | 0)); return Array.from({ length: n }, (_, e) => stacked(cfg) ? SERIES[cfg.stack][e] : 1); };
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  // Where each engine's range starts in split: 12 keys apart around middle C (fewer when there are many engines).
  // Engine A has no lower limit.
  function defaultSplits(n) {
    const w = Math.min(12, Math.floor(96 / n));
    return Array.from({ length: MAX }, (_, e) => e === 0 || e >= n ? 0 : 60 + w * (e - 1 - (n - 2) / 2) | 0);
  }
  const defaults = (count = 2) => ({ mode: 'unison', auto: true, count, spread: 1, detune: 8, lag: 0, clean: 1, stack: 'off', tilt: 1,
    octaves: new Array(MAX).fill(0), levels: new Array(MAX).fill(1), splits: defaultSplits(count), room: roomDefaults(count) });

  // ---- the room ----
  // Sizes in metres, x across the room and y from the back wall to the front; the listener faces the front (+y).
  // refl: what a wall gives back of a sound (0..0.95); damp: how much duller it gives it back (0..1); order: bounces
  // heard (0..3); spin: turns a second of the whole arrangement about its centre (-1..1); march: the arrangement walks
  // along a street past the listener ({ mode: FMXRoom.MARCH, speed m/s, reach: m either side }); pos: where each stands;
  // layout: the arrangement they were put in, arranged again for `n` engines when the count changes ('custom' once one
  // has been moved by hand: then they stay where they are).
  // The spin: `about` what it turns (FMXRoom.ABOUT), `inertia` seconds it takes to reach a new rate, `auto` its
  // automation ({ mode: FMXRoom.AUTOS, angle in degrees, every so many beats, at bpm }). How each engine sends its
  // sound: `beam` (FMXRoom.BEAMS) and `aim` (FMXRoom.AIMS). Depth: `doppler` 0..2 (1 = as it is) and `distance` 0..2
  // (the power of 1/distance: 1 = as it is).
  const ARRANGE = { arc: 'Arc', line: 'Line', circle: 'Circle', stack: 'Stack', scatter: 'Scatter', band: 'Band' };
  const marchDefaults = () => ({ mode: 'off', speed: 1.5, reach: 50 });
  const autoDefaults = () => ({ mode: 'off', angle: 45, every: 8, bpm: 120 });
  const marchLead = room => room && room.march && room.march.mode === 'rl' ? -1 : 1;
  function roomDefaults(n = 2) {
    const r = { on: false, w: 10, d: 8, refl: 0.5, damp: 0.4, order: 1, mics: 'ortf', spin: 0, about: 'band', inertia: 0, auto: autoDefaults(),
      march: marchDefaults(), beam: 'omni', aim: 'forward', doppler: 1, distance: 1, listener: [5, 2], pos: [], layout: 'arc', n };
    r.pos = arrange(r, 'arc', n, 1);
    return r;
  }
  // Where n engines stand for an arrangement, the rest of the MAX where they were (or where engine A is):
  //   arc     a stage in front of the listener, 3 m away, over +-60 deg times Spread
  //   line    a row 3 m in front, from wall to wall: the middle ones are nearer than the ends
  //   circle  round the listener, 2.5 m away
  //   stack   all in one place 3 m in front: the same note adds up in phase, until one is moved
  //   scatter anywhere in front of the listener (rnd: a function giving 0..1)
  //   band    a marching block 4 m in front: ranks of 2 to 4 across, 1.5 m apart (for March). Engine A is in the
  //           front rank, which leads the way the band marches (to the right, or with `lead` -1 to the left)
  function arrange(room, how, n, spread = 1, rnd = Math.random, lead = marchLead(room)) {
    const [lx, ly] = room.listener, w = room.w, d = room.d, keep = room.pos || [];
    const fit = (x, y) => [clamp(+x.toFixed(2), 0.1, w - 0.1), clamp(+y.toFixed(2), 0.1, d - 0.1)];
    const t = e => n > 1 ? e / (n - 1) - 0.5 : 0;
    const across = n <= 2 ? n : n <= 6 ? 2 : n <= 12 ? 3 : 4, ranks = Math.ceil(n / across);
    const by = clamp(ly + 4, 0.1 + 0.75 * (across - 1), d - 0.1 - 0.75 * (across - 1));
    return Array.from({ length: MAX }, (_, e) => {
      if (e >= n) return keep[e] ? fit(...keep[e]) : fit(lx, ly + 3);
      if (how === 'band') return fit(lx + lead * 1.5 * ((ranks - 1) / 2 - Math.floor(e / across)), by + 1.5 * (e % across - (across - 1) / 2));
      if (how === 'line') return fit(0.1 + (w - 0.2) * (n > 1 ? e / (n - 1) : 0.5), ly + 3);
      if (how === 'circle') { const a = 2 * Math.PI * e / n; return fit(lx + 2.5 * Math.sin(a), ly + 2.5 * Math.cos(a)); }
      if (how === 'stack') return fit(lx, ly + 3);
      if (how === 'scatter') return fit(0.3 + rnd() * (w - 0.6), ly + 0.5 + rnd() * Math.max(0.5, d - ly - 0.8));
      const a = 2 * Math.PI / 3 * spread * t(e);
      return fit(lx + 3 * Math.sin(a), ly + 3 * Math.cos(a));
    });
  }
  // The room's settings from storage: anything missing or out of range takes its default; everyone stays inside.
  function sanitizeRoom(raw) {
    const d = roomDefaults(), r = raw && typeof raw === 'object' ? raw : {};
    const num = (v, lo, hi, def) => v !== null && v !== '' && Number.isFinite(+v) ? clamp(+v, lo, hi) : def;
    const w = num(r.w, 2, 30, d.w), dd = num(r.d, 2, 30, d.d);
    const pt = (p, def) => Array.isArray(p) ? [num(p[0], 0.1, w - 0.1, Math.min(def[0], w - 0.1)), num(p[1], 0.1, dd - 0.1, Math.min(def[1], dd - 0.1))]
      : [Math.min(def[0], w - 0.1), Math.min(def[1], dd - 0.1)];
    const m = r.march && typeof r.march === 'object' ? r.march : {};
    const march = { mode: m.mode in FMXRoom.MARCH ? m.mode : d.march.mode, speed: num(m.speed, 0.5, FMXRoom.MAX_SPEED, d.march.speed),
      reach: num(m.reach, 10, FMXRoom.MAX_REACH, d.march.reach) };
    const a = r.auto && typeof r.auto === 'object' ? r.auto : {};
    const auto = { mode: a.mode in FMXRoom.AUTOS ? a.mode : d.auto.mode, angle: num(a.angle, -360, 360, d.auto.angle), every: num(a.every, 1, 64, d.auto.every),
      bpm: num(a.bpm, 20, 400, d.auto.bpm) };
    return { on: r.on === true, w, d: dd, refl: num(r.refl, 0, 0.95, d.refl), damp: num(r.damp, 0, 1, d.damp),
      order: Math.round(num(r.order, 0, 3, d.order)), mics: r.mics in FMXRoom.MICS ? r.mics : d.mics, spin: num(r.spin, -1, 1, d.spin),
      about: r.about in FMXRoom.ABOUT ? r.about : d.about, inertia: num(r.inertia, 0, 10, d.inertia), auto, march,
      beam: r.beam in FMXRoom.BEAMS ? r.beam : d.beam, aim: r.aim in FMXRoom.AIMS ? r.aim : d.aim,
      doppler: num(r.doppler, 0, 2, d.doppler), distance: num(r.distance, 0, 2, d.distance),
      listener: pt(r.listener, d.listener), pos: Array.from({ length: MAX }, (_, e) => pt(Array.isArray(r.pos) ? r.pos[e] : null, d.pos[e])),
      layout: r.layout in ARRANGE || r.layout === 'custom' ? r.layout : d.layout, n: Math.round(num(r.n, 1, MAX, d.n)) };
  }
  // How many paths the room renders per engine (both microphones), for the CPU plan; 0 for the stereo placement.
  const roomPaths = room => room && room.on ? FMXRoom.paths(room.order, FMXRoom.marching(room)) * (FMXRoom.MICS[room.mics].mono ? 1 : 2) : 0;
  // What the worklet needs (FMXRoom.Render.set), or null for the stereo placement.
  const roomSettings = cfg => cfg.room && cfg.room.on ? { ...cfg.room, count: clamp(cfg.count | 0, 1, MAX), gains: placement(cfg).map(p => p.gain) } : null;

  // Settings read back from storage: anything missing or out of range takes its default.
  function sanitize(raw) {
    const d = defaults(), r = raw && typeof raw === 'object' ? raw : {};
    const num = (v, lo, hi, def) => Number.isFinite(+v) && v !== null && v !== '' ? clamp(+v, lo, hi) : def;
    const arr = (a, lo, hi, def, int) => Array.from({ length: MAX }, (_, e) => {
      const v = num(Array.isArray(a) ? a[e] : null, lo, hi, def[e]);
      return int ? Math.round(v) : v;
    });
    const count = Math.round(num(r.count, 1, MAX, d.count));          // 1: all a slow device fits (plan)
    return { mode: r.mode in MODES ? r.mode : d.mode, auto: r.auto !== false, count,
      spread: num(r.spread, 0, 1, d.spread), detune: Math.round(num(r.detune, 0, 100, d.detune)),
      lag: Math.round(num(r.lag, 0, 40, d.lag)), clean: [1, 2, 4].includes(+r.clean) ? +r.clean : d.clean,
      stack: r.stack in STACKS ? r.stack : d.stack, tilt: num(r.tilt, 0, 2, d.tilt),
      octaves: arr(r.octaves, -3, 3, d.octaves, true), levels: arr(r.levels, 0, 1, d.levels),
      splits: arr(r.splits, 0, 127, defaultSplits(count), true), room: sanitizeRoom(r.room) };
  }
  // An engine's own voice from storage: { name, vced (155 values 0-127), mask }, or null.
  function sanitizeVoice(v) {
    if (!v || typeof v !== 'object' || !Array.isArray(v.vced) || v.vced.length < 155) return null;
    const vced = v.vced.slice(0, 155).map(x => x | 0);
    if (vced.some(x => x < 0 || x > 127)) return null;
    return { name: String(v.name || 'voice').slice(0, 10), vced, mask: Number.isInteger(v.mask) ? v.mask & 63 : 63 };
  }

  // Where each sounding key went, per engine, so its note-off follows it even if the mode, the octaves or the voices
  // have changed since; and what each engine with its own voice was last retuned to (microtuning, see route).
  const newState = () => ({ held: new Int16Array(MAX * 128).fill(-1), busy: new Int16Array(MAX), next: 0,
    tuned: Array.from({ length: MAX }, () => ({ peg: 0, detune: 0 })) });

  // Microtuning (engine.js, tuning.js) moves the pitch-EG levels and the ratio operators' detunes of the voice before
  // a tuned note. Those parameter changes are voice data, so an engine with its own voice does not get them: route
  // moves its own voice by the same shift instead. Fixed-frequency operators keep their detune, as in engine.js.
  const PEG = [130, 131, 132, 133], OPS = [0, 21, 42, 63, 84, 105];
  const tunedValue = (vced, p, s) => p >= 130 ? clamp(vced[p] + s.peg, 0, 99) : vced[p - 3] ? vced[p] : clamp(vced[p] + s.detune, 0, 14);
  function retune(vced, from, to, ch) {
    const out = [];
    for (const p of [...PEG, ...OPS.map(b => b + 20)]) {
      const v = tunedValue(vced, p, to);
      if (v !== tunedValue(vced, p, from)) out.push(DX7.paramSysex(p, v, ch));
    }
    return out;
  }

  // Which engines get a message, as a list of [engine, bytes]. `live` is what the Engine knows as it sends:
  //   own     the engines' own voices (VCEDs; null = follows the editor), used in layer and split
  //   trn     the editor voice's transpose, which the Engine has already added to the key
  //   shift   the microtuning shift in force ({peg, detune}), for engines with their own voice
  //   played  {key, note}: the note as played for the key being sent (a tuning may send another key); split uses it
  // In parts the channel says which engine: its note-off releases that engine's note only (two parts may hold the
  // same key), and a part's note is sent as it is (no editor transpose to take back, no microtuning).
  function route(cfg, state, bytes, live = {}) {
    const n = clamp(cfg.count | 0, 1, MAX), st = bytes[0], type = st & 0xF0, ch = st & 15, out = [], parts = cfg.mode === 'parts';
    const own = e => (e > 0 || parts) && !shared(cfg.mode) && live.own && live.own[e] ? live.own[e] : null;
    const voiceData = st === 0xF0 || type === 0xC0 || (type === 0xB0 && VOICE_CCS.includes(bytes[1]));
    if (voiceData) {
      // A program change also switches FM-1+VA's envelope off: an engine that keeps its own voice gets that part alone.
      for (let e = 0; e < n; e++) { if (!own(e)) out.push([e, bytes]); else if (type === 0xC0) out.push([e, ENV_OFF]); }
      return out;
    }
    if (type !== 0x90 && type !== 0x80) { for (let e = 0; e < n; e++) out.push([e, bytes]); return out; }
    const key = bytes[1], held = state.held;
    if (type === 0x80 || bytes[2] === 0) {
      for (let e = 0; e < MAX; e++) {                   // every engine that has the key, as one FM-1 releases every note of it
        const k = held[e * 128 + key];
        if (k < 0 || (parts && e !== ch % n)) continue;
        held[e * 128 + key] = -1; state.busy[e]--;
        if (e < n) out.push([e, [st, k, bytes[2]]]);   // an engine beyond the count was silenced when the count dropped
      }
      if (!out.length) out.push([0, bytes]);            // a note-off with no note: engine A, as one FM-1 would get it
      return out;
    }
    const trn = live.trn || 0, shift = live.shift || { peg: 0, detune: 0 };
    let targets;
    if (cfg.mode === 'split') {                         // the engine whose range starts highest at or below the key played
      const played = live.played && live.played.key === key ? live.played.note : key - trn;
      const from = e => e === 0 ? -Infinity : cfg.splits[e];
      let z = 0;
      for (let e = 1; e < n; e++) if (from(e) <= played && from(e) >= from(z)) z = e;
      targets = [z];
    } else if (parts) targets = [ch % n];
    else if (cfg.mode === 'rotate') {                   // the next engine in turn that has no note, else simply the next
      let z = state.next % n;
      for (let j = 0; j < n; j++) { const e = (state.next + j) % n; if (!state.busy[e]) { z = e; break; } }
      state.next = (z + 1) % n;
      targets = [z];
    } else targets = Array.from({ length: n }, (_, e) => e);
    for (const e of targets) {
      const v = own(e);
      // rotate is one instrument, so one register; an own voice brings its own transpose in place of the editor's
      // (which only a note from the Engine carries: the band's notes come as written)
      const viaEngine = !parts || !!(live.played && live.played.key === key);
      let k = key + (cfg.mode === 'rotate' ? 0 : 12 * (cfg.octaves[e] | 0)) + (v ? v[144] - 24 - (viaEngine ? trn : 0) : 0);
      if (stacked(cfg)) for (let hz = 440 * Math.pow(2, (k - 69) / 12) * SERIES[cfg.stack][e]; hz > TOP_HZ; hz /= 2) k -= 12;   // a stack breaks back
      if (k < 0 || k > 127) continue;
      if (v && !parts) {
        const t = state.tuned[e];
        if (t.peg !== shift.peg || t.detune !== shift.detune) {
          retune(v, t, shift, ch).forEach(m => out.push([e, m]));
          state.tuned[e] = { peg: shift.peg, detune: shift.detune };
        }
      }
      const i = e * 128 + key, prev = held[i];
      if (prev >= 0 && prev !== k) out.push([e, [0x80 | ch, prev, 0]]);   // the same key again, now sent elsewhere
      if (prev < 0) state.busy[e]++;
      held[i] = k;
      out.push([e, [st, k, bytes[2]]]);
    }
    return out;
  }

  // A whole voice as parameter changes, for loading an engine's own voice. Its transpose stays neutral on the engine
  // (route shifts the keys instead, as the Engine does for the editor's voice), and its retune starts from none.
  function voiceMessages(vced, ch = 0, mask = 63) {
    return Array.from({ length: 145 }, (_, p) => DX7.paramSysex(p, p === 144 ? 24 : vced[p], ch)).concat([DX7.paramSysex(155, mask, ch)]);
  }
  function loadVoice(state, e, voice, ch = 0) {
    state.tuned[e] = { peg: 0, detune: 0 };
    return voiceMessages(voice.vced, ch, voice.mask ?? 63);
  }

  // Where each engine sits and how loud: evenly from left to right over Spread (0 = all in the middle, 1 = from hard
  // left to hard right), equal-power pans as Web Audio pans a mono source. When every engine plays every note (unison,
  // layer, or the one engine a slow device has in any mode) or all play at once (parts: a band) they share the level of
  // one FM-1 between them; when each note has one engine (split, rotate), a note placed hard left is as loud on the left
  // as one FM-1. Level (layer, split, parts) is each engine's own.
  // A stack: each partial as loud as its distance from the note says (Tilt 1: a harmonic h at 1/h, as a sawtooth's;
  // 0: all alike; 2: 1/h squared), together the level of one FM-1; the note in the middle, the partials either side.
  function placement(cfg) {
    const n = clamp(cfg.count | 0, 1, MAX), s = clamp(cfg.spread, 0, 1);
    const all = n === 1 || cfg.mode === 'unison' || cfg.mode === 'layer' || cfg.mode === 'parts', base = all ? Math.sqrt(2 / n) : 1;
    if (stacked(cfg)) {
      const w = partials(cfg).map(h => Math.pow(Math.max(h, 1 / h), -clamp(cfg.tilt ?? 1, 0, 2))), norm = Math.sqrt(2 / w.reduce((x, y) => x + y * y, 0));
      const m = Math.ceil((n - 1) / 2) || 1;
      return w.map((x, e) => {
        const pan = s * (e % 2 ? -1 : 1) * Math.ceil(e / 2) / m, a = (pan + 1) * Math.PI / 4, gain = norm * x;
        return { pan, gain, left: gain * Math.cos(a), right: gain * Math.sin(a) };
      });
    }
    return Array.from({ length: n }, (_, e) => {
      const pan = n > 1 ? s * (2 * e / (n - 1) - 1) : 0, a = (pan + 1) * Math.PI / 4;
      const gain = base * (shared(cfg.mode) ? 1 : clamp(cfg.levels[e] ?? 1, 0, 1));
      return { pan, gain, left: gain * Math.cos(a), right: gain * Math.sin(a) };
    });
  }
  // How far each engine is tuned from the note, in semitones: unison spreads Detune (cents, in all) evenly either side,
  // and a stack puts each engine on its partial (the exact ratio: a third harmonic is 19.02 semitones up, not 19).
  const tuning = cfg => {
    const n = clamp(cfg.count | 0, 1, MAX), h = partials(cfg);
    return Array.from({ length: n }, (_, e) => (cfg.mode === 'unison' && n > 1 ? cfg.detune / 100 * (e / (n - 1) - 0.5) : 0) + 12 * Math.log2(h[e]));
  };

  // How much later than the first each engine plays, in seconds: unison scatters Lag (ms) over the engines by the golden
  // ratio, so neither side of the stereo picture is the early one. Engine A is on time.
  const lags = cfg => {
    const n = clamp(cfg.count | 0, 1, MAX);
    return Array.from({ length: n }, (_, e) => cfg.mode === 'unison' && cfg.lag > 0 ? cfg.lag / 1000 * ((e * 0.6180339887498949) % 1) : 0);
  };

  // ---- what the device can render ----
  // Times the FM-1 engine itself rendering here (any class with FM1Core's buf/midi/render): `nsEngine` is the cost of
  // an engine playing nothing (its output filter, effects and limiter), `nsNote` that of each note it plays, both in
  // nanoseconds of CPU per audio frame. The note is a heavy one (six carriers, feedback, LFO): costs barely depend on
  // the voice. Each figure is the best of two runs of `ms` milliseconds, so the timer's resolution does not matter.
  function measure(Core, now = () => performance.now(), ms = 12) {
    const run = notes => {
      const core = new Core(48000), p = core.buf, blk = new Float32Array(128);
      p[134] = 31; p[135] = 7; p[139] = 40; p[140] = 20; p[143] = 3;
      for (let o = 0; o < 6; o++) { p[o * 21 + 16] = 99; p[o * 21 + 14] = 1; }
      for (let k = 0; k < notes; k++) core.midi([0x90, 48 + 5 * k, 100]);
      let f = 0;
      for (let i = 0; i < 24; i++) { core.render(blk, f); f += 128; }      // compiled before it is timed
      let best = Infinity;
      for (let r = 0; r < 2; r++) {
        const t0 = now(), f0 = f;
        let t = t0;
        while (t - t0 < ms) { for (let i = 0; i < 4; i++) { core.render(blk, f); f += 128; } t = now(); }
        best = Math.min(best, (t - t0) * 1e6 / (f - f0));
      }
      return best;
    };
    const idle = run(0), four = run(4);
    return { nsEngine: idle, nsNote: Math.max(1, (four - idle) / 4) };
  }
  // How many engines and notes fit: the audio thread renders every engine, and FMX takes at most half of it (a third
  // on one or two cores, where the page and the browser compete for it). In a room each engine also costs its paths
  // (`paths`, from roomPaths; bench.nsPath from FMXRoom.measure); clean, each note costs `stagger` notes and each engine
  // the filter that combines its cores (bench.nsTap a tap, from FMXMix.measureClean).
  //   max     the most engines that can each sound two notes at once (a note and a release tail); 1 when not even two
  //           fit (a slow device, or Clean and the room's paths taking the rest): then every mode plays as one FM-1
  //   auto    the most that can each sound a four-note chord, at most 8 (a TX816's worth: past that a unison no longer
  //           thickens, and split ranges get narrower than half an octave): what Auto picks
  //   engines what is played with: `count`, or auto when count is 0, within 2..max (or the one that fits)
  //   notes   how many notes all the engines together may sound at once; beyond it the mixer drops the oldest
  function plan(bench, sr, cores, count = 0, paths = 0, stagger = 1) {
    const budget = (cores && cores <= 2 ? 0.35 : 0.5) * 1e9 / sr;         // ns of CPU per audio frame
    const nsEngine = bench.nsEngine + paths * (bench.nsPath || 0) + (stagger > 1 ? (16 * stagger + 1) * (bench.nsTap || 0) : 0);
    const nsNote = bench.nsNote * stagger;
    const fit = notes => Math.floor(budget / (nsEngine + notes * nsNote));
    const max = clamp(fit(2), 1, MAX), least = Math.min(2, max), auto = clamp(fit(4), least, Math.min(max, AUTO));
    const engines = count ? clamp(count, least, max) : auto;
    const notes = clamp(Math.floor((budget - engines * nsEngine) / nsNote), engines, 16 * engines);
    return { max, auto, engines, notes };
  }

  return { MAX, NAMES, MODES, ARRANGE, STACKS, partials, shared, defaults, defaultSplits, sanitize, sanitizeVoice, newState, route, voiceMessages, loadVoice,
    placement, tuning, lags, measure, plan, roomDefaults, arrange, sanitizeRoom, roomPaths, roomSettings };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = { FMX };
