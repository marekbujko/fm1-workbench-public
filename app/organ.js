// Drawbar organ: a voice maker. A tonewheel organ's note is a few sine waves, one a drawbar, each as loud as its
// drawbar is pulled out; algorithm 32 is six sine carriers with no modulation, so an FM-1 is a six-drawbar organ on any
// firmware, and two of them (FMX, layered) hold all nine. Other firmwares for the FM-1 give an organ an engine of its
// own (Felucca's WHEEL, SLOOP's ORGAN); here it is a voice.
'use strict';
const Organ = (() => {
  // The nine drawbars, in the order they stand on the organ: [footage, multiple of the note]
  const BARS = [["16'", 0.5], ["5⅓'", 1.5], ["8'", 1], ["4'", 2], ["2⅔'", 3], ["2'", 4], ["1⅗'", 5], ["1⅓'", 6], ["1'", 8]];
  // Registrations to start from: [name, the nine drawbars, 0 (in) to 8 (out)]
  const PRESETS = [['Three low', '888000000'], ['Full', '888888888'], ['Bright', '888000888'], ['Hollow', '808000008'],
    ['Flute', '008030000'], ['Reed', '006876540']];
  // Percussion: a harmonic that is struck with the key and dies away. As on the organ, it takes the place of the 1' drawbar.
  const PERCS = [['off', 'Off'], ['2f', '2nd, fast'], ['2s', '2nd, slow'], ['3f', '3rd, fast'], ['3s', '3rd, slow']];
  const VIBS = [[0, 'Off'], [1, 'V1'], [2, 'V2'], [3, 'V3']];

  const defaults = () => ({ bars: [8, 8, 8, 0, 0, 0, 0, 0, 0], perc: 'off', vib: 0 });
  function clean(c) {
    const d = defaults(), o = c && typeof c === 'object' ? c : {};
    const bars = (typeof o.bars === 'string' ? o.bars.split('') : Array.isArray(o.bars) ? o.bars : d.bars).slice(0, 9)
      .map(v => Number.isFinite(+v) && v !== null && v !== '' ? Math.max(0, Math.min(8, Math.round(+v))) : 0);
    while (bars.length < 9) bars.push(0);
    return { bars, perc: PERCS.some(p => p[0] === o.perc) ? o.perc : d.perc, vib: VIBS.some(v => v[0] === +o.vib) ? +o.vib : d.vib };
  }

  // What sounds, and on which FM-1. Each part: { bar (its place among the nine, or -1 for the percussion), ratio, db }.
  // One FM-1 has six operators: with more drawbars out than that, the quietest stay silent (the higher of two as
  // quiet), unless a second engine takes what is over. Returns { engines: [parts, parts?], silent: [bars not heard] }.
  function plan(opts, engines = 1) {
    const k = clean(opts), perc = k.perc !== 'off';
    let parts = k.bars.map((v, bar) => ({ bar, ratio: BARS[bar][1], db: -3 * (8 - v), out: v })).filter(p => p.out > 0 && !(perc && p.bar === 8));
    let silent = [];
    const room = (engines > 1 ? 12 : 6) - (perc ? 1 : 0);
    if (parts.length > room) {
      const keep = parts.slice().sort((a, b) => b.out - a.out || a.bar - b.bar).slice(0, room);
      silent = parts.filter(p => !keep.includes(p)).map(p => p.bar);
      parts = parts.filter(p => keep.includes(p));
    }
    if (perc) parts.push({ bar: -1, ratio: k.perc[0] === '2' ? 2 : 3, db: -3, out: 8 });
    return { engines: parts.length > 6 ? [parts.slice(0, 6), parts.slice(6)] : [parts], silent };
  }

  // The voices (as dx7.js has voices): one, or two when a second engine takes the drawbars over six.
  function voices(opts, engines = 1) {
    const k = clean(opts), pl = plan(k, engines), all = pl.engines.flat();
    // Every part together is as loud as one operator at full level, whatever the registration: a drawbar is 3 dB a step.
    const sum = all.reduce((a, p) => a + Math.pow(10, p.db / 20), 0) || 1;
    const made = pl.engines.map((parts, e) => {
      const v = DX7.initVoice(e ? 'ORG UPPER' : 'ORG ' + k.bars.slice(0, 6).join(''));
      v.g.ALG = 31; v.g.FB = 0;
      // The scanner vibrato: a sine near 7 times a second on FM-1+VA (M-VAVE's firmware has one speed, 5.8), free of the keys.
      Object.assign(v.g, { LFW: 4, LFS: 42, LFD: 0, LFKS: 0, LPMS: 2, LPMD: [0, 14, 26, 39][k.vib], LAMD: 0 });
      v.ops.forEach((o, i) => {
        const p = parts[i];
        Object.assign(o, { OL: 0, KVS: 0, RS: 0, R1: 99, L1: 99, R2: 99, L2: 99, R3: 99, L3: 99, R4: 90, L4: 0 });
        if (!p) return;
        o.MODE = 0; o.FC = p.ratio === 0.5 ? 0 : Math.floor(p.ratio); o.FF = p.ratio === 1.5 ? 50 : 0;
        o.OL = Math.max(0, Math.round(99 + (p.db - 20 * Math.log10(sum)) / 0.75));
        // The upper drawbars fade out up the keyboard before they would pass the top of the engine's range and fold
        // back down as wrong notes (an organ folds its top octave back too).
        if (p.ratio > 2) Object.assign(o, { BP: Math.round(69 + 12 * Math.log2(8000 / (440 * p.ratio))) - 17, RD: 99, RC: 0 });
        if (p.bar < 0) Object.assign(o, { R2: k.perc[1] === 'f' ? 58 : 43, L2: 0, L3: 0, R4: 80 });     // the percussion dies away
      });
      return DX7.clampVoice(v);
    });
    return { voices: made, silent: pl.silent };
  }
  // Is this voice one made here? While it is the editor's, the settings reshape it.
  const made = v => v.name.startsWith('ORG ');

  return { BARS, PRESETS, PERCS, VIBS, defaults, clean, plan, voices, made };
})();
