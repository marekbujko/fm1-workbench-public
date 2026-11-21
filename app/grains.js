// Grains: a cloud of very short notes. Granular synthesis builds a sound from grains a few hundredths of a second
// long, scattered in time and pitch; the grains are usually cut from a recording, which an FM-1 has no memory for,
// but a grain can as well be a short note of the voice it holds. The FM-1 plays fifty notes a second cleanly, takes
// each one's voice changes with it, and has twelve notes at once (FINDINGS.md), so the keys held become a cloud:
// Density grains a second, each Length long, moved off the beat by Jitter, off the note by Scatter and up by
// Octaves, its tone by Timbre. Soften gives each grain a swell and a fade of its own (the carriers' attack and
// release, for the cloud only: the editor's voice is put back when it stops). A grain is one note: of an Additive
// stack a cloud plays the editor's voice, which is its first.
'use strict';
const Grains = (() => {
  const LIMITS = { density: [1, 60], length: [8, 400], jitter: [0, 100], scatter: [0, 24], octaves: [0, 3], timbre: [0, 100], soften: [0, 100] };
  const defaults = () => ({ on: false, density: 20, length: 60, jitter: 60, scatter: 0, octaves: 0, timbre: 0, soften: 50 });
  function clean(c) {
    const d = defaults(), o = c && typeof c === 'object' ? c : {}, out = { on: !!o.on };
    for (const [k, [lo, hi]] of Object.entries(LIMITS)) { const x = Number(o[k]); out[k] = Number.isFinite(x) && o[k] !== null && o[k] !== '' ? Math.max(lo, Math.min(hi, Math.round(x))) : d[k]; }
    return out;
  }
  const OL = n => (6 - n) * 21 + 16, R1 = n => (6 - n) * 21, R4 = n => (6 - n) * 21 + 3;
  // A grain's voice: the voice with its carriers swelling and fading over part of the grain (soften), and its
  // modulators turned down by up to 30 levels, each grain by another amount (timbre). Returns a new VCED.
  function voice(vced, cfg, rand) {
    const v = Array.from(vced), car = DX7.ALGS[v[134] & 31].carriers;
    if (cfg.soften) {
      const ms = cfg.length * cfg.soften / 200;                     // half the grain at 100
      for (const n of car) { v[R1(n)] = Additive.rateForRise(ms); v[R4(n)] = Additive.rateForFall(40000 / Math.max(2, ms)); }
    }
    if (cfg.timbre) {
      const down = Math.floor(rand() * (cfg.timbre * 0.3 + 1));
      for (let n = 1; n <= 6; n++) if (!car.includes(n)) v[OL(n)] = Math.max(0, v[OL(n)] - down);
    }
    return v;
  }
  // One grain of a cloud over `notes`: { note, vel, at (ms after the cloud's own beat), length }.
  function grain(cfg, notes, vel, rand) {
    const base = notes[Math.floor(rand() * notes.length)];
    const off = cfg.scatter ? Math.round((rand() * 2 - 1) * cfg.scatter) : 0, oct = cfg.octaves ? Math.floor(rand() * (cfg.octaves + 1)) : 0;
    return { note: Math.max(0, Math.min(127, base + off + 12 * oct)), vel: Math.max(1, Math.round(vel * (0.8 + 0.2 * rand()))),
      at: (rand() - 0.5) * cfg.jitter / 100 * 1000 / cfg.density, length: cfg.length };
  }

  // A cloud on the Engine. host: { engine, voice() the editor's voice as a VCED, mask() its operator switches, rand }
  function player(host) {
    const E = host.engine, rand = host.rand || Math.random, held = new Map();      // note -> physical key owner -> velocity
    let cfg = defaults(), running = false, next = 0, changed = false;
    const producer = {
      schedule(horizon) {
        while (running && next < horizon) {
          if (!held.size) { stop(); return; }
          const notes = [...held.keys()], vel = [...held.get(notes[0]).values()].pop(), g = grain(cfg, notes, vel, rand), t = Math.max(next + g.at, E.now());
          if (cfg.soften || cfg.timbre) { E.hit(voice(host.voice(), cfg, rand), g.note, g.vel, t, g.length, { tune: true, stack: false, opMask: host.mask() }); changed = true; }
          else E.note(g.note, g.vel, t, g.length, true, false);
          next += 1000 / cfg.density;
        }
      },
    };
    function start() { next = E.now() + 20; running = true; E.start(producer); }
    // The cloud's last grains keep their length; the voice the grains changed is the editor's again
    function stop() {
      running = false; E.producers.delete(producer);
      if (changed) { E.setVoice(host.voice(), Math.max(E.now(), E.lastOnAt) + 1, { opMask: host.mask() }); changed = false; }
    }
    return {
      get cfg() { return cfg; }, get running() { return running; },
      set(c) { cfg = clean(c); if (!cfg.on) { held.clear(); if (running) stop(); } },
      // A repeated down replaces that owner's velocity. Other keys mapped to this pitch keep it held on release.
      down(note, vel, owner = note) {
        if (!held.has(note)) held.set(note, new Map());
        const owners = held.get(note); owners.delete(owner); owners.set(owner, vel);
        if (cfg.on && !running) start();
      },
      up(note, owner = note) {
        const owners = held.get(note); if (!owners) return;
        owners.delete(owner); if (!owners.size) held.delete(note);
      },
      reset() { held.clear(); if (running) stop(); },
    };
  }
  return { LIMITS, defaults, clean, voice, grain, player };
})();
