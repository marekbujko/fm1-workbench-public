// FM-1+VA's other two engines, reached from outside. Since Version 96 a preset on FM-1+VA plays on one of three
// engines: FM, Virtual Analog (an oscillator and a filter) or 8-Bit (a console's kit: twelve drums, twelve sound
// effects, a bass and a lead, each on its own keys). Which one is a property of the preset, set on the unit with
// Erase Preset. Everything here was read off an FM-1 on FM-1+VA 97 (python test_engines.py, FINDINGS.md):
//
//  - The unit's buttons have controllers (FX 102, SEL 103, EDIT 106, HOME 108, SELECT up and down 118 and 119), so
//    Erase Preset can be worked from here: FX then EDIT is the top of the preset's own list from any screen, Erase
//    Preset is its row 18, and the question and the choice of engine follow. Presses a few milliseconds long are
//    taken. It changes the unit's working copy only: SAVE has no controller, so nothing here can store anything,
//    and selecting a preset brings the stored one back.
//  - A Virtual Analog preset's settings each have a controller on the key channel. The unit keeps round(value * 100
//    / 127) of an amount, and a choice by equal bands of the 128 values.
//  - An 8-Bit preset's four parts are on fixed keys, and the lead sounds an octave under its key.
'use strict';
const Unit = (() => {
  const BTN = { fx: 102, sel: 103, env: 104, lfo: 105, edit: 106, glo: 107, home: 108, up: 118, down: 119 };
  const ENGINES = [['fm', 'FM'], ['va', 'Virtual Analog'], ['8bit', '8-Bit']];
  const ERASE_ROW = 18;             // Erase Preset on a preset's own list, counted from 0 (the same on all three engines)
  const PRESS = 12, GAP = 24;       // ms a button is held, and between presses

  // The button presses that make the working copy a plain preset on `engine`: [[ms, controller, value]].
  function erase(engine) {
    const k = ENGINES.findIndex(e => e[0] === engine);
    if (k < 0) throw new Error('no engine ' + engine);
    const seq = [BTN.fx, BTN.edit, ...Array(ERASE_ROW).fill(BTN.down), BTN.sel,       // Erase Preset: the question, Cancel highlighted
      BTN.down, BTN.sel,                                                                // Erase: the engines, FM highlighted
      ...Array(k).fill(BTN.down), BTN.sel, BTN.home];
    const out = [];
    let t = 0;
    for (const cc of seq) {
      out.push([t, cc, 127], [t + PRESS, cc, 0]);
      t += PRESS + (cc === BTN.sel || cc === BTN.edit || cc === BTN.fx ? 4 * GAP : GAP);   // a new screen is given a little longer
    }
    return out;
  }
  const eraseMs = engine => { const e = erase(engine); return e[e.length - 1][0] + 60; };

  // ---- Virtual Analog: [id, controller, label, the choices or null for 0 to 100, what an erased preset starts with, hint]
  const VA = [
    ['wave', 24, 'Waveform', ['Sine', 'Saw', 'Tri', 'Square'], 1, 'The plain wave each note starts from'],
    ['super', 25, 'Super', null, 0, 'Six more copies of the wave; Detune spreads them apart (a supersaw)'],
    ['detune', 26, 'Detune', null, 50, 'How far the copies Super adds are apart in pitch'],
    ['drift', 27, 'Drift', null, 0, 'Each note a little out of tune; past the middle, on purpose too far'],
    ['sub', 28, 'Sub', null, 0, 'A square wave an octave below'],
    ['noise', 29, 'Noise', null, 0, 'Hiss'],
    ['pwm', 30, 'PWM', null, 0, 'Sweeps the width of the square wave; does nothing on the other waves'],
    ['ftype', 31, 'Filter', ['LP12', 'LP24', 'BP', 'HP'], 0, 'Which part of the wave the filter takes away'],
    ['cutoff', 74, 'Cutoff', null, 100, 'Where the filter works from, 20 Hz to 20 kHz'],
    ['res', 71, 'Resonance', null, 0, 'How far the sound at the cutoff is brought out'],
    ['fenv', 52, 'Envelope', null, 0, 'How far the filter envelope moves the cutoff on each note'],
    ['fdecay', 53, 'Decay', null, 0, 'How long the filter envelope takes'],
    ['fshape', 54, 'Shape', null, 0, "The filter envelope's shape"],
    ['fvel', 55, 'Velocity', null, 0, 'How far harder playing raises the cutoff'],
    ['ktrack', 56, 'Key tracking', ['0', '33', '67', '100'], 0, 'How far the cutoff follows the note up the keyboard'],
    ['lfocut', 57, 'LFO to cutoff', null, 0, 'How far the LFO moves the cutoff'],
  ].map(([id, cc, label, choices, def, hint]) => ({ id, cc, label, choices, def, hint }));
  const va = id => VA.find(s => s.id === id);
  // The controller value for a setting's value: an amount 0 to 100 (the unit keeps round(value * 100 / 127)), or the
  // middle of a choice's band.
  function vaValue(id, x) {
    const s = va(id);
    if (s.choices) return Math.floor((Math.max(0, Math.min(s.choices.length - 1, x | 0)) + 0.5) * 128 / s.choices.length);
    return Math.round(Math.max(0, Math.min(100, x)) * 127 / 100);
  }
  // What the unit keeps of a controller value: the amount, or the choice.
  const vaKept = (id, v) => { const s = va(id); return s.choices ? Math.floor(v * s.choices.length / 128) : Math.round(v * 100 / 127); };
  const vaDefaults = () => Object.fromEntries(VA.map(s => [s.id, s.def]));
  function vaClean(c) {
    const o = c && typeof c === 'object' ? c : {}, out = {};
    for (const s of VA) { const x = Number(o[s.id]); out[s.id] = Number.isFinite(x) ? Math.max(0, Math.min(s.choices ? s.choices.length - 1 : 100, Math.round(x))) : s.def; }
    return out;
  }
  // The filter's cutoff in Hz for its 0 to 100: three decades from 20 Hz (the resonant peak measured on the unit)
  const cutoffHz = x => 20 * Math.pow(10, 3 * x / 100);
  const vaLabel = (id, x) => {
    const s = va(id);
    if (s.choices) return s.choices[x];
    if (id === 'cutoff') { const hz = cutoffHz(x); return hz >= 1000 ? (hz / 1000).toFixed(hz >= 10000 ? 0 : 1) + ' k' : Math.round(hz) + ' Hz'; }
    return String(x);
  };
  // Every setting as controller messages [[controller, value]], for a preset just erased or a panel sent whole
  const vaAll = settings => { const c = vaClean(settings); return VA.map(s => [s.cc, vaValue(s.id, c[s.id])]); };

  // ---- 8-Bit: [id, label, its lowest and highest key, the octave that puts the on-screen keys on it]
  const PARTS = [['drums', 'Drums', 17, 28, 0], ['effects', 'Effects', 29, 40, 1], ['bass', 'Bass', 41, 76, 3], ['lead', 'Lead', 77, 112, 6]];
  const EFFECTS = ['Coin', 'Jump', 'Laser', 'Shoot', 'Explosion', 'Power-Up', '1-Up', 'Hurt', 'Blip', 'Warp', 'Alarm', 'Fall'];
  const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const keyName = n => NOTES[n % 12] + (Math.floor(n / 12) - 1);
  // Which part a key plays on an 8-Bit preset, and what is heard: { part, sounds } (sounds: the note heard, for the
  // bass and the lead), or null for a key under the drums. A key over the lead's top is taken down by octaves.
  function part(key) {
    if (key < PARTS[0][2]) return null;
    while (key > PARTS[3][3]) key -= 12;
    const p = PARTS.find(x => key >= x[2] && key <= x[3]);
    return { part: p[0], key, sounds: p[0] === 'bass' ? key : p[0] === 'lead' ? key - 12 : null,
      name: p[0] === 'effects' ? EFFECTS[key - p[2]] : p[0] === 'drums' ? keyName(key) : null };
  }
  // The twelve drums as tracks for the drum sequencer: [name, key], named as the unit names them, by their keys
  const drumTracks = () => Array.from({ length: 12 }, (_, i) => [keyName(PARTS[0][2] + i), PARTS[0][2] + i]);

  return { BTN, ENGINES, ERASE_ROW, erase, eraseMs, VA, vaValue, vaKept, vaDefaults, vaClean, vaLabel, vaAll, cutoffHz, PARTS, EFFECTS, part, drumTracks, keyName };
})();
