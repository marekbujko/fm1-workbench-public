// Play aids: what a key plays. Keys locked to a scale (snapped to it, the white keys as its notes, or laid out as a
// kalimba's tines), one-key chords, strum, and an arpeggiator with latch whose modes are those of the arpeggiator in
// Baud Girl's FM-1+VA firmware (its manual, "Arpeggiator"), and four mbira patterns after the pattern player of the
// FiMba-1 firmware (kalimba.js). Note logic only, keys in and notes out, so it plays the FM-1 on any firmware as well as
// the Software FM-1. `player` joins it to the Engine; playui.js gives that the page's keyboard.
'use strict';
const Play = (() => {
  // [id, label, the scale's notes in semitones above its first]
  const SCALES = [
    ['major', 'Major', [0, 2, 4, 5, 7, 9, 11]], ['minor', 'Minor', [0, 2, 3, 5, 7, 8, 10]],
    ['dorian', 'Dorian', [0, 2, 3, 5, 7, 9, 10]], ['phrygian', 'Phrygian', [0, 1, 3, 5, 7, 8, 10]],
    ['lydian', 'Lydian', [0, 2, 4, 6, 7, 9, 11]], ['mixolydian', 'Mixolydian', [0, 2, 4, 5, 7, 9, 10]],
    ['locrian', 'Locrian', [0, 1, 3, 5, 6, 8, 10]], ['harmonic', 'Harmonic minor', [0, 2, 3, 5, 7, 8, 11]],
    ['melodic', 'Melodic minor', [0, 2, 3, 5, 7, 9, 11]], ['penta', 'Major pentatonic', [0, 2, 4, 7, 9]],
    ['pentam', 'Minor pentatonic', [0, 3, 5, 7, 10]], ['blues', 'Blues', [0, 3, 5, 6, 7, 10]],
    ['hirajoshi', 'Hirajoshi', [0, 2, 3, 7, 8]], ['whole', 'Whole tone', [0, 2, 4, 6, 8, 10]],
    ['dim', 'Diminished', [0, 2, 3, 5, 6, 8, 9, 11]], ['chromatic', 'Chromatic', [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]]];
  // How the keys follow the scale. snap: every key moves to the scale's nearest note. white: the white keys are the
  // scale's notes in turn, from the keyboard's lowest C; a black key is the white key on its left, a semitone up.
  // tine: the white keys as a kalimba's tines, the lowest note on the keyboard's middle white key and the scale going
  // up by turns to its left and its right; mirror: to its right first.
  const LOCKS = [['off', 'Off'], ['snap', 'Snap to scale'], ['white', 'White keys'], ['tine', 'Tines'], ['mirror', 'Tines, mirrored']];
  // [id, label, the chord in steps of the scale, the chord in semitones]. In a scale of seven notes a chord is built
  // from the scale (so each key gets the chord that belongs on it); otherwise it has the fixed shape.
  const CHORDS = [['off', 'Off', null, null], ['triad', 'Triad', [0, 2, 4], [0, 4, 7]], ['seventh', 'Seventh', [0, 2, 4, 6], [0, 4, 7, 10]],
    ['ninth', 'Ninth', [0, 2, 4, 6, 8], [0, 4, 7, 10, 14]], ['sixth', 'Sixth', [0, 2, 4, 5], [0, 4, 7, 9]],
    ['sus2', 'Sus 2', [0, 1, 4], [0, 2, 7]], ['sus4', 'Sus 4', [0, 3, 4], [0, 5, 7]],
    ['add9', 'Add 9', [0, 2, 4, 8], [0, 4, 7, 14]], ['power', 'Power', [0, 4, 7], [0, 7, 12]]];
  const STRUMS = [['up', 'Up'], ['down', 'Down'], ['alt', 'Up and down']];
  // The arpeggiator's modes, as FM-1+VA has them. inclusive: up and down again, the top and bottom notes twice at each
  // turn. exclusive: the same, those notes once. random: the held notes shuffled. order: as the keys were pressed.
  // repeat: every held note together on each step.
  const MODES = [['up', 'Up'], ['down', 'Down'], ['inclusive', 'Inclusive'], ['exclusive', 'Exclusive'], ['random', 'Random'],
    ['order', 'Order'], ['repeat', 'Repeat'],
    ['thumbs', 'Mbira: thumbs'], ['cascade', 'Mbira: cascade'], ['three2', 'Mbira: 3 over 2'], ['interlock', 'Mbira: interlock']];
  // The mbira patterns: a cycle of twelve pulses, three to a beat (a rate of 1/8T), of a bass line (the chord's root
  // and fifth, an octave under it) and a treble line (the chord's notes counted up from its root, through as many
  // octaves as Octaves says). bass: 0 the root, 1 the fifth. treble: which note of the chord. _: a rest.
  // thumbs: the two thumbs by turns, the left on the bass. cascade: the treble falls from the top, the bass on the
  // beats. three2: the bass three pulses apart under a treble two apart. interlock: a second player answers each note
  // of the first a pulse later and an octave lower. The first pulse is the loudest, then each beat's.
  const _ = -1;
  const MBIRA = {
    thumbs: { bass: [0, _, 1, _, 0, _, 1, _, 0, _, 1, _], treble: [_, 0, _, 1, _, 2, _, 1, _, 3, _, 2] },
    cascade: { bass: [0, _, _, 1, _, _, 0, _, _, 1, _, _], fall: true },
    three2: { bass: [0, _, _, 1, _, _, 0, _, _, 1, _, _], treble: [0, _, 1, _, 2, _, 3, _, 2, _, 1, _] },
    interlock: { bass: [0, _, _, _, _, _, 1, _, _, _, _, _], treble: [0, _, 2, _, 1, _, 3, _, 2, _, 4, _], answer: true },
  };
  // [label, beats a step]
  const RATES = [['1/1', 4], ['1/2', 2], ['1/4', 1], ['1/4T', 2 / 3], ['1/8', 1 / 2], ['1/8T', 1 / 3], ['1/16', 1 / 4], ['1/16T', 1 / 6],
    ['1/32', 1 / 8], ['1/32T', 1 / 12]];

  const defaults = () => ({ lock: 'off', root: 0, scale: 'major', chord: 'off', strum: 0, strumDir: 'up',
    arp: false, mode: 'up', oct: 1, rate: '1/8', gate: 60, swing: 50, latch: false });
  // A stored or imported configuration, made valid.
  function clean(c) {
    const d = defaults(), o = c && typeof c === 'object' ? c : {};
    const id = (list, v, def) => list.some(x => x[0] === v) ? v : def;
    const num = (v, lo, hi, def) => Number.isFinite(+v) && v !== null && v !== '' ? Math.max(lo, Math.min(hi, Math.round(+v))) : def;
    return { lock: id(LOCKS, o.lock, d.lock), root: num(o.root, 0, 11, d.root), scale: id(SCALES, o.scale, d.scale),
      chord: id(CHORDS, o.chord, d.chord), strum: num(o.strum, 0, 120, d.strum), strumDir: id(STRUMS, o.strumDir, d.strumDir),
      arp: !!o.arp, mode: id(MODES, o.mode, d.mode), oct: num(o.oct, 1, 4, d.oct), rate: id(RATES, o.rate, d.rate),
      gate: num(o.gate, 20, 100, d.gate), swing: num(o.swing, 50, 75, d.swing), latch: !!o.latch };
  }

  // ---- keys to notes ----
  const WHITE = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6], SHARP = [0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0];
  const mod = (a, n) => ((a % n) + n) % n;
  const white = key => 7 * Math.floor(key / 12) + WHITE[mod(key, 12)];      // which white key, counted from key 0
  const steps = cfg => (SCALES.find(s => s[0] === cfg.scale) || SCALES[0])[2];
  // The note `d` steps up a scale, in semitones above its first.
  const degree = (sc, d) => 12 * Math.floor(d / sc.length) + sc[mod(d, sc.length)];
  // The step of a scale nearest to `semis` above its first note; of two as near, the lower.
  function nearest(sc, semis) {
    const oct = Math.floor(semis / 12), rel = semis - 12 * oct;
    let best = 0, dist = 99;
    sc.concat(12).forEach((s, i) => { if (Math.abs(s - rel) < dist) { dist = Math.abs(s - rel); best = i; } });
    return oct * sc.length + best;
  }
  // Where a key is in the scale: its note is at + degree(d) + sharp. null: the keys are not locked.
  function place(cfg, key, base, whites) {
    if (cfg.lock === 'snap') return { at: cfg.root, d: nearest(steps(cfg), key - cfg.root), sharp: 0 };
    if (cfg.lock === 'white' || cfg.lock === 'tine' || cfg.lock === 'mirror') {
      let d = white(key) - white(base);
      if (cfg.lock !== 'white') { const x = (d - (whites >> 1)) * (cfg.lock === 'mirror' ? -1 : 1); d = x < 0 ? -2 * x - 1 : 2 * x; }   // out from the middle: left, right, left...
      return { at: base + cfg.root, d, sharp: SHARP[mod(key, 12)] };
    }
    return null;
  }
  // The notes a key plays, lowest first. base: the keyboard's lowest C, where the white keys start the scale.
  // whites: how many white keys the keyboard has (the tines are laid out from its middle one).
  function notes(cfg, key, base = 60, whites = 15) {
    const sc = steps(cfg), p = place(cfg, key, base, whites), ch = CHORDS.find(c => c[0] === cfg.chord);
    const one = p ? p.at + degree(sc, p.d) + p.sharp : key;
    let out = [one];
    if (ch && ch[2]) {
      if (p && sc.length === 7) out = ch[2].map(s => p.at + degree(sc, p.d + s) + p.sharp);
      else out = ch[3].map((s, i) => !p || !i ? one + s : cfg.root + degree(sc, nearest(sc, one + s - cfg.root)));   // the shape, kept in the scale
    }
    return [...new Set(out)].filter(n => n >= 0 && n <= 127).sort((a, b) => a - b);
  }
  // The one note a key plays (its chord's lowest), or null when that is off the end of the range.
  const note = (cfg, key, base = 60, whites = 15) => { const n = notes({ ...cfg, chord: 'off' }, key, base, whites); return n.length ? n[0] : null; };

  // ---- the keys held, and the arpeggiator's chord ----
  // keys: the keys that are down, each with the notes it plays. chord: what the arpeggiator plays, in the order the
  // keys were pressed; with latch it outlives the keys. i: the arpeggiator's step. flip: the next strum goes down.
  const newState = () => ({ keys: new Map(), chord: [], i: 0, flip: false, perm: [] });
  // A key goes down. Returns the notes to start now, each { note, vel, delay } (delay in ms: the strum); none while
  // the arpeggiator is on, which plays them from its clock (step).
  function down(cfg, st, key, vel, base = 60, whites = 15) {
    const e = { key, notes: notes(cfg, key, base, whites), vel };
    if (cfg.arp && cfg.latch && !st.keys.size) { st.chord = []; st.i = 0; }      // latched: the next key starts a new chord
    st.keys.set(key, e);
    if (cfg.arp) { st.chord = st.chord.filter(x => x.key !== key).concat(e); return []; }
    const dn = cfg.strumDir === 'down' || (cfg.strumDir === 'alt' && st.flip);
    if (e.notes.length > 1) st.flip = !st.flip;
    return (dn ? e.notes.slice().reverse() : e.notes).map((n, i) => ({ note: n, vel, delay: i * cfg.strum }));
  }
  function up(cfg, st, key) {
    st.keys.delete(key);
    if (!(cfg.arp && cfg.latch)) st.chord = st.chord.filter(x => x.key !== key);
  }
  // Latch switched off: the chord is the keys still down.
  const unlatch = st => { st.chord = st.chord.filter(x => st.keys.has(x.key)); };

  // The arpeggiator's next step: the notes to start, each { note, vel }; none when no chord is held.
  // Octaves: how many octaves the run climbs before it starts again.
  function step(cfg, st, rand = Math.random) {
    const flat = [], seen = new Set();
    for (const e of st.chord) for (const n of e.notes) if (!seen.has(n)) { seen.add(n); flat.push([n, e.vel]); }
    if (!flat.length) return [];
    const sorted = flat.slice().sort((a, b) => a[0] - b[0]), i = st.i++, oct = cfg.oct;
    const climb = src => { const out = []; for (let o = 0; o < oct; o++) for (const [n, v] of src) out.push([n + 12 * o, v]); return out; };
    const hit = ([n, v]) => { while (n > 127) n -= 12; return { note: n, vel: v }; };
    const mb = MBIRA[cfg.mode];
    if (mb) {
      const p = i % 12, loud = p ? (p % 3 ? 0.74 : 0.88) : 1, count = sorted.length * oct, root = sorted[0], out = [];
      const tone = k => { const m = mod(k, count), [n, v] = sorted[m % sorted.length]; return [n + 12 * Math.floor(m / sorted.length), v]; };
      const fifth = [7, 6, 8].map(iv => sorted.find(s => (s[0] - root[0]) % 12 === iv)).find(Boolean);    // the chord's own fifth, perfect or not
      const add = (n, v) => { while (n < 0) n += 12; while (n > 127) n -= 12; if (!out.some(h => h.note === n)) out.push({ note: n, vel: Math.max(1, Math.round(v * loud)) }); };
      if (mb.bass[p] === 0) add(root[0] - 12, root[1]);
      else if (mb.bass[p] === 1) add((fifth ? fifth[0] : root[0] + 7) - 12, root[1]);
      const tr = mb.fall ? count - 1 - p % count : mb.treble[p];
      if (tr >= 0) add(...tone(tr));
      if (mb.answer && p % 2) { const [n, v] = tone(mb.treble[p - 1]); add(n - 12, v); }
      return out;
    }
    if (cfg.mode === 'repeat') return sorted.map(([n, v]) => hit([n + 12 * (i % oct), v]));
    let run = climb(cfg.mode === 'order' ? flat : sorted);
    if (cfg.mode === 'down') run.reverse();
    else if (cfg.mode === 'inclusive') run = run.concat(run.slice().reverse());
    else if (cfg.mode === 'exclusive') run = run.concat(run.slice(1, -1).reverse());
    else if (cfg.mode === 'random') {
      const k = i % run.length;
      if (!k || st.perm.length !== run.length) {                   // a new shuffle each time round: every note once
        st.perm = run.map((_, j) => j);
        for (let j = run.length - 1; j > 0; j--) { const r = Math.floor(rand() * (j + 1)), x = st.perm[j]; st.perm[j] = st.perm[r]; st.perm[r] = x; }
      }
      return [hit(run[st.perm[k]])];
    }
    return [hit(run[i % run.length])];
  }

  // ---- time ----
  const beats = cfg => (RATES.find(r => r[0] === cfg.rate) || RATES[4])[1];
  const stepMs = (cfg, bpm) => 60000 / bpm * beats(cfg);
  // How late step i is: every second step by the swing (50: none; 75: three quarters of the way through the pair).
  const swingMs = (cfg, bpm, i) => i % 2 ? (cfg.swing - 50) / 50 * stepMs(cfg, bpm) : 0;
  // How much of each step a note sounds for.
  const gateMs = (cfg, bpm) => Math.max(10, stepMs(cfg, bpm) * cfg.gate / 100);

  // ---- the player: the keys and the Engine's clock in, notes to the Engine out ----
  // host: { engine, bpm(), base(), whites, grid(), played() }. bpm: the tempo. base: the keyboard's lowest C. whites:
  // how many white keys it has. grid: a time (ms, the Engine's clock) on the beat of whatever else is playing, or
  // null: the arpeggiator then starts on a step of that beat, else at once. played: called after a key's own notes
  // went out.
  function player(host) {
    const E = host.engine, st = newState(), own = new Map();    // own: key -> [{ note, id, t }], the notes it started itself
    let cfg = defaults(), running = false, next = 0;
    const producer = {
      schedule(horizon) {
        while (running && next < horizon) {
          const bpm = host.bpm(), i = st.i, hits = step(cfg, st);
          if (!hits.length) { stop(); return; }
          const g = host.grid ? host.grid() : null, ms = stepMs(cfg, bpm);
          if (g != null) next = g + Math.round((next - g) / ms) * ms;          // stay on that beat as its tempo moves
          const t = Math.max(next + swingMs(cfg, bpm, i), E.now()), gate = gateMs(cfg, bpm);
          for (const h of hits) E.note(h.note, h.vel, t, gate, true);
          next += ms;
        }
      },
    };
    // The first step is a moment after the first key, not at once: the Engine plans every 15 to 20 ms, so a step due
    // sooner would be late against the ones after it, and the other fingers of a chord land in that moment too.
    function start() {
      const now = E.now() + 25, ms = stepMs(cfg, host.bpm()), g = host.grid ? host.grid() : null;
      next = g == null ? now : g + Math.ceil((now - g) / ms) * ms;
      st.i = 0; running = true;
      E.start(producer);
    }
    // The clock is taken off the Engine without Engine.stop, which would cut what still sounds: the last notes keep
    // their length.
    function stop() { running = false; E.producers.delete(producer); }
    // A key's own notes end; one a strum has not started yet ends just after it starts.
    function release(key) {
      const now = E.now();
      for (const s of own.get(key) || []) E.noteOff(s.note, s.t > now ? s.t + 1 : 0, s.id);
      own.delete(key);
    }
    return {
      get cfg() { return cfg; }, get running() { return running; }, state: st,
      set(c) {
        const was = cfg;
        cfg = clean(c);
        if (was.arp && !cfg.arp) { stop(); st.chord = []; }
        if (!was.arp && cfg.arp) [...own.keys()].forEach(release);         // the keys held now wait for their next press
        if (was.latch && !cfg.latch) unlatch(st);
      },
      down(key, vel) {
        release(key);
        const now = E.now(), evs = down(cfg, st, key, vel, host.base(), host.whites);
        if (cfg.arp) { if (!running) start(); return; }
        own.set(key, evs.map(e => { const t = e.delay ? now + e.delay : 0; return { note: e.note, t, id: E.note(e.note, e.vel, t, null, true) }; }));
        if (host.played) host.played();
      },
      up(key) { up(cfg, st, key); release(key); },
      // Everything let go (panic): no key held, no chord, the arpeggiator at rest.
      reset() { stop(); own.clear(); st.keys.clear(); st.chord = []; st.i = 0; },
    };
  }

  return { SCALES, LOCKS, CHORDS, STRUMS, MODES, RATES, defaults, clean, notes, note, newState, down, up, unlatch, step,
    stepMs, swingMs, gateMs, player };
})();
