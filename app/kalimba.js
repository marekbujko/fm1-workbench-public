// Kalimba: a voice maker. A kalimba's tine is a bar clamped at one end: plucked, each of its modes rings as a sine that
// dies away, the higher the faster. FiMba-1, a firmware for the FM-1 (github.com/jadamsowers/fm1-fimba), builds a tine
// from resonators: a fundamental, a slightly detuned twin that beats against it, and upper modes. A struck resonator is
// a decaying sine, which is what a DX7 carrier with an instant attack and a decay to nothing gives, so the FM-1's own
// six operators can play that model on any firmware. Algorithm 31: operators 1 to 4 are the fundamental, its twin and
// the two upper modes that are heard (the next is past 9 kHz from middle C, where the FM-1's output has rolled off);
// operators 5 and 6 are the pluck, a short burst of rough FM (longer, it is an mbira's buzzers).
//
// Made from FiMba-1's description of its model; none of its code or tables is used. The materials are starting points,
// not measurements: steel is the uniform bar of the textbooks (modes at 6.27 and 17.55 times the fundamental), the others
// move the modes, the sustain and the brightness the way a heavier or lossier tine would.
// Not here: FiMba-1's glide of a hard pluck (the DX7's pitch envelope would bend a ringing note back when its key is
// let go), its worn tines, its body and sound hole. Play it with Keys: Tines and the mbira patterns (play.js).
'use strict';
const Kalimba = (() => {
  // [id, label, mode 2 and mode 3 as multiples of the fundamental, the fundamental's decay rate (sustain: lower is
  //  longer), mode 2's level (brightness), how many rate steps faster than steel's the upper modes die]
  const MATERIALS = [
    ['steel', 'Steel', 6.27, 17.55, 38, 84, 0],
    ['brass', 'Brass', 5.92, 16.4, 41, 81, 1],
    ['bronze', 'Bronze', 6.05, 16.9, 36, 85, -1],
    ['aluminium', 'Aluminium', 6.27, 17.55, 43, 80, 2],
    ['bamboo', 'Bamboo', 5.4, 13.3, 50, 77, 3],
    ['glass', 'Glass', 6.6, 18.6, 34, 87, -2]];
  // What letting go of a key does: the tine rings on, or a finger damps it.
  const RELEASES = [['ring', 'Ring'], ['damp', 'Damp']];

  // hardness: what plucks, from a thumb's pad (0) to a fingernail (100): brighter, with more of a click; the harder a
  // key is played, the harder the pluck. decay: 50 is the material's own sustain, 0 a quarter of it, 100 four times.
  // tone: how much faster the upper modes die than the fundamental. beat: how far the twin is tuned from the
  // fundamental. buzz: an mbira's buzzers, rattling while the tine is loud.
  const defaults = () => ({ material: 'steel', hardness: 50, decay: 50, tone: 50, beat: 40, buzz: 0, release: 'ring' });
  function clean(c) {
    const d = defaults(), o = c && typeof c === 'object' ? c : {};
    const num = (v, def) => Number.isFinite(+v) && v !== null && v !== '' ? Math.max(0, Math.min(100, Math.round(+v))) : def;
    return { material: MATERIALS.some(m => m[0] === o.material) ? o.material : d.material, hardness: num(o.hardness, d.hardness),
      decay: num(o.decay, d.decay), tone: num(o.tone, d.tone), beat: num(o.beat, d.beat), buzz: num(o.buzz, d.buzz),
      release: RELEASES.some(r => r[0] === o.release) ? o.release : d.release };
  }

  const rate = r => Math.max(0, Math.min(99, Math.round(r)));
  // An operator at a multiple of the note (coarse and fine), or at a frequency in Hz whatever the note.
  const ratio = (op, r) => { op.MODE = 0; op.FC = Math.min(31, Math.floor(r)); op.FF = Math.min(99, Math.round((r / op.FC - 1) * 100)); };
  const fixed = (op, hz) => { const l = Math.log10(Math.max(1, Math.min(9700, hz))); op.MODE = 1; op.FC = Math.floor(l); op.FF = Math.min(99, Math.round((l - op.FC) * 100)); };
  // A struck resonator: at once to full level, then down to nothing at `r`, and on down at the same rate when the key
  // is let go (ring) or quickly (damp). Rate scaling 2: the higher tines are the shorter ones.
  const struck = (op, level, r, kvs, release) => Object.assign(op, { OL: Math.round(level), KVS: kvs, RS: 2, R1: 99, L1: 99, R2: rate(r), L2: 0, R3: 99, L3: 0,
    R4: release === 'damp' ? 72 : rate(r), L4: 0 });

  // The voice (as dx7.js has voices) for these settings.
  function voice(opts) {
    const k = clean(opts), [, label, mode2, mode3, sustain, bright, loss] = MATERIALS.find(m => m[0] === k.material);
    const v = DX7.initVoice('KLMB ' + label.slice(0, 5).toUpperCase()), o = v.ops, hard = k.hardness / 100;
    v.g.ALG = 30; v.g.FB = 7;                                // algorithm 31: carriers 1 to 5, and 6 into 5 with feedback
    const base = sustain - (k.decay - 50) * 12 / 50;         // six steps of rate double or halve the sustain
    const faster = 8 + k.tone * 0.12 + loss;
    const split = Math.round(k.beat / 20);                   // detune steps between the fundamental and its twin, shared either side of the note
    // Levels: the fundamental under full level, so that a chord of tines is as loud as a chord of the init voice.
    ratio(o[0], 1); o[0].DT = 7 - (split >> 1); struck(o[0], 94, base, 2, k.release);
    ratio(o[1], 1); o[1].DT = 7 + split - (split >> 1); struck(o[1], split ? 83 : 0, base, 2, k.release);
    // The upper modes: louder from a harder pluck, and fading out up the keyboard before they would pass the top of
    // the engine's range and fold back down as wrong notes.
    ratio(o[2], mode2); struck(o[2], bright - 13 + hard * 16, base + faster, 4, k.release); Object.assign(o[2], { BP: 67, RD: 99, RC: 0 });
    ratio(o[3], mode3); struck(o[3], bright - 23 + hard * 20, base + faster + 8, 5, k.release); Object.assign(o[3], { BP: 49, RD: 99, RC: 0 });
    // The pluck: a carrier at a fixed frequency (a thumb's thud at 500 Hz up to a nail's click at 3.5 kHz), driven hard
    // by a slow modulator that belongs to no note, so the burst is a rough band of sidebands around that frequency and
    // not a pitch. Buzz makes it last: a rattle, 113 times a second.
    const centre = 500 * Math.pow(7, hard), len = 70 - k.buzz * 0.22;
    fixed(o[4], centre); struck(o[4], 70 + hard * 16, len, 6, 'damp'); o[4].RS = 0; o[4].R4 = rate(len);
    fixed(o[5], 113); struck(o[5], 92, len, 0, 'damp'); o[5].RS = 0; o[5].R4 = rate(len);
    return DX7.clampVoice(v);
  }

  return { MATERIALS, RELEASES, defaults, clean, voice };
})();
