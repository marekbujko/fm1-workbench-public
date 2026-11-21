// Pattern tools for one track of the drum sequencer (seq.js): an acid line (a bass line of notes, accents and slides
// rolled from a seed, as the line generators of the 303s in the X0X firmware do), dice (a variation of what is there,
// after Groove OS's DICE), and turning a track round or moving it a step (Felucca's SEQ TOOLS). Steps in, steps out;
// nothing here knows about the page.
'use strict';
const PatGen = (() => {
  const newStep = () => ({ on: false, vel: 100, prob: 100, rat: 1, nudge: 0, pitch: 0, pl: null, gate: null, acc: false, slide: false });
  // A dice that can be thrown again: the same seed, the same throws (mulberry32, whole numbers of 32 bits).
  function rng(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  // An acid line of `len` steps. scale: its notes in semitones above the track's note. octaves: how far up it may go
  // (1 or 2). density: how many of the steps are notes, in percent. accents, slides: how many of the notes have one.
  // The line keeps coming home to the track's note, moves by a step or two of the scale, and now and then leaps.
  // A slide ties a note into the next, so only a note with a note after it gets one.
  function acid(len, { scale = [0, 3, 5, 7, 10], octaves = 2, density = 70, accents = 30, slides = 25 } = {}, rand = Math.random) {
    const out = Array.from({ length: len }, newStep), top = scale.length * octaves;
    const semis = d => 12 * Math.floor(d / scale.length) + scale[d % scale.length];
    let deg = 0;
    for (let i = 0; i < len; i++) {
      if (i && rand() * 100 >= density) continue;                  // the first step is always a note
      const r = rand();
      if (r < 0.35) deg = 0;
      else if (r < 0.5) deg = octaves > 1 ? scale.length : 0;      // the octave
      else if (r < 0.85) deg = clamp(deg + (rand() < 0.5 ? -1 : 1) * (1 + Math.floor(rand() * 2)), 0, top);
      else deg = Math.floor(rand() * (top + 1));
      Object.assign(out[i], { on: true, pitch: Math.min(24, semis(deg)), acc: rand() * 100 < accents });
    }
    for (let i = 0; i < len; i++) if (out[i].on && out[(i + 1) % len].on && len > 1) out[i].slide = rand() * 100 < slides;
    return out;
  }

  // A variation of a track: `amount` percent of its `len` steps are each changed in one way. A note may move to the
  // empty step beside it, drop out, double (a ratchet), gain or lose its accent, or change how hard it is hit; an
  // empty step may get a quiet note at the pitch of the note before it. Steps past `len` are left as they are.
  function dice(steps, len, amount = 25, rand = Math.random) {
    const out = steps.map(s => ({ ...s }));
    for (let k = Math.max(1, Math.round(len * amount / 100)); k > 0; k--) {
      const i = Math.floor(rand() * len), s = out[i], r = rand();
      if (!s.on) {
        if (r < 0.5) {
          let j = i; do j = (j + len - 1) % len; while (j !== i && !out[j].on);
          Object.assign(s, newStep(), { on: true, vel: 50 + Math.floor(rand() * 40), pitch: out[j].on ? out[j].pitch : 0 });
        }
      } else if (r < 0.3) {
        const j = (i + (rand() < 0.5 ? 1 : len - 1)) % len;
        if (!out[j].on) { out[j] = s; out[i] = newStep(); }
      } else if (r < 0.45) s.on = false;
      else if (r < 0.65) s.rat = s.rat > 1 ? 1 : 2;
      else if (r < 0.8) s.acc = !s.acc;
      else s.vel = clamp(s.vel + Math.round((rand() * 2 - 1) * 30), 1, 127);
    }
    return out;
  }
  // The first `len` steps the other way round.
  const reverse = (steps, len) => steps.map((s, i) => ({ ...(i < len ? steps[len - 1 - i] : s) }));
  // The first `len` steps moved `by` steps later (earlier when negative); what falls off one end comes in at the other.
  const shift = (steps, len, by) => steps.map((s, i) => ({ ...(i < len ? steps[(((i - by) % len) + len) % len] : s) }));

  return { newStep, rng, acid, dice, reverse, shift };
})();
