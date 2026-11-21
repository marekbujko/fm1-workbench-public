// Play aids on the page (play.js): the Keys and Arp rows above the keyboard. The on-screen and computer keys go
// through them; the arpeggiator runs at the Drums tab's tempo and, while the drums play, on their beat (or at the tempo
// and on the beat of the MIDI clock the Drums tab follows).
'use strict';
const PlayUI = (() => {
  const P = Play.player({
    engine: Engine,
    bpm: () => Seq.tempo(),
    base: () => 12 * (S.octave + 1),
    whites: 15,                                  // the keyboard on screen: two octaves and a C
    grid: () => Seq.grid(),
    played: () => tuningShown(),
  });
  const save = () => { try { localStorage.setItem('fm1.play', JSON.stringify(P.cfg)); } catch {} };
  // Grains (grains.js): the keys held become a cloud of short notes instead. The keys go through Keys and Chord first.
  const G = Grains.player({ engine: Engine, voice: () => DX7.toVced(S.voice), mask: () => DX7.opMaskValue(S.voice.on) });
  const GRAINS = { grDensity: ['density', v => v + ' /s'], grLength: ['length', v => v + ' ms'], grJitter: ['jitter', v => v + '%'], grScatter: ['scatter', v => v ? '±' + v : 'off'],
    grOctaves: ['octaves', v => v ? '+' + v : 'off'], grTimbre: ['timbre', v => v ? v + '%' : 'off'], grSoften: ['soften', v => v ? v + '%' : 'off'] };
  const cloud = new Map();                       // key -> the notes it put in the cloud
  function grains(change) {
    G.set({ ...G.cfg, ...change });
    try { localStorage.setItem('fm1.grains', JSON.stringify(G.cfg)); } catch {}
    if (!G.cfg.on) cloud.clear();
    else if (P.cfg.arp) set('arp', false);       // one or the other
    showGrains();
  }
  function showGrains() {
    $('grOn').checked = G.cfg.on;
    for (const [id, [f, fmt]] of Object.entries(GRAINS)) { $(id).value = G.cfg[f]; $(id + 'Lbl').textContent = fmt(G.cfg[f]); }
  }
  const SELECTS = { paLock: ['lock', Play.LOCKS], paScale: ['scale', Play.SCALES], paChord: ['chord', Play.CHORDS], paStrumDir: ['strumDir', Play.STRUMS],
    paMode: ['mode', Play.MODES], paRate: ['rate', Play.RATES.map(r => [r[0], r[0]])], paOct: ['oct', [1, 2, 3, 4].map(n => [n, n])],
    paRoot: ['root', NOTE_NAMES.map((n, i) => [i, n])] };
  const RANGES = { paStrum: ['strum', v => v ? v + ' ms' : 'off'], paGate: ['gate', v => v + '%'], paSwing: ['swing', v => v === 50 ? 'off' : v + '%'] };
  const CHECKS = { paArp: 'arp', paLatch: 'latch' };

  function show() {
    const c = P.cfg;
    for (const [id, [f]] of Object.entries(SELECTS)) $(id).value = c[f];
    for (const [id, [f, fmt]] of Object.entries(RANGES)) { $(id).value = c[f]; $(id + 'Lbl').textContent = fmt(c[f]); }
    for (const [id, f] of Object.entries(CHECKS)) $(id).checked = c[f];
    const locked = c.lock !== 'off', chord = c.chord !== 'off';
    $('paRoot').disabled = $('paScale').disabled = !locked;
    $('paStrum').disabled = $('paStrumDir').disabled = !chord || c.arp;
    $('paBpm').value = Math.round(Seq.tempo()); $('paBpm').disabled = Seq.following();     // a clock that is followed sets the tempo
  }
  function set(field, value) {
    P.set({ ...P.cfg, [field]: value });
    if (field === 'arp' && value && G.cfg.on) grains({ on: false });
    save(); show();
    if (field === 'lock' || field === 'root' || field === 'scale') buildKeys();     // the keys show what they play
  }
  function init() {
    for (const [id, [f, list]] of Object.entries(SELECTS)) {
      for (const [v, label] of list) $(id).add(new Option(label, v));
      $(id).onchange = e => set(f, typeof P.cfg[f] === 'number' ? +e.target.value : e.target.value);
    }
    for (const [id, [f]] of Object.entries(RANGES)) $(id).oninput = e => set(f, +e.target.value);
    for (const [id, f] of Object.entries(CHECKS)) $(id).onchange = e => set(f, e.target.checked);
    // The one tempo is the Drums tab's: this box shows it and sets it there.
    $('paBpm').onchange = e => { $('seqBpm').value = e.target.value; $('seqBpm').onchange(); show(); };
    Bus.addEventListener('tab', show); Bus.addEventListener('tempo', show);
    setInterval(() => { if (Seq.following()) $('paBpm').value = Math.round(Seq.tempo()); }, 1000);     // the tempo of a clock that is followed
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem('fm1.play')); } catch {}
    P.set(saved);
    show();
    $('grOn').onchange = e => grains({ on: e.target.checked });
    for (const [id, [f]] of Object.entries(GRAINS)) $(id).oninput = e => grains({ [f]: +e.target.value });
    let g = null;
    try { g = JSON.parse(localStorage.getItem('fm1.grains')); } catch {}
    G.set({ ...Grains.clean(g), on: false });        // a cloud is switched on by hand, each time
    showGrains();
  }
  init();

  return {
    down(key, vel) {
      keyVisual(key, true);
      if (!G.cfg.on) return P.down(key, vel);
      const ns = Play.notes(P.cfg, key, 12 * (S.octave + 1), 15);
      if (cloud.has(key)) cloud.get(key).forEach(n => G.up(n, key));
      cloud.set(key, ns); ns.forEach(n => G.down(n, vel, key));
    },
    up(key) {
      keyVisual(key, false);
      if (cloud.has(key)) { cloud.get(key).forEach(n => G.up(n, key)); cloud.delete(key); } else P.up(key);
    },
    reset: () => { P.reset(); G.reset(); cloud.clear(); },
    get cfg() { return P.cfg; }, set,              // for what sets up the keys from elsewhere (the Kalimba tool's Tine keys)
    // What a white key shows: the note it plays while the keys are locked to a scale; null for the usual labels.
    label(key) {
      if (P.cfg.lock === 'off') return null;
      const n = Play.note(P.cfg, key, 12 * (S.octave + 1));
      return n == null ? '' : noteName(n);
    },
  };
})();
buildKeys();          // the keys were drawn before this file loaded: once more, for a scale kept from last time
