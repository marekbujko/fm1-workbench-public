// The marching band: a piece's parts, each on its own FMX engine with its own voice (FMX mode Parts, fmx.js), standing
// in a band formation in the room and marching down the street (FMXRoom). The Player plays it ("Marching band",
// player.js); this file is the music and the casting:
//   - marches: a few traditional tunes arranged here for a band (melody, harmony, after-beats, bass, percussion) and
//     handed to the Player as a song, like a MIDI file's;
//   - which band instrument a part is (its General MIDI program, its name, or how high it plays), and which library
//     voice plays it: the original instrument voices first, and never the same voice for two parts;
//   - the parts of a song in marching order, front rank first, for as many engines as the device runs.
'use strict';
const Band = (() => {
  // ---- instruments: how the library names them, where they march (0 = front rank), and what to call them ----
  const I = (label, rx, section, gm = []) => ({ label, rx, section, gm });
  const INSTRUMENTS = {
    piccolo: I('Piccolo', /PICC/, 0, [72]), flute: I('Flute', /FLUTE/, 0, [73, 74, 75]), clarinet: I('Clarinet', /CLARINET|CLARI|CLRNT/, 0, [71]),
    oboe: I('Oboe', /OBOE/, 0, [68, 69]), sax: I('Saxophone', /SAX/, 1, [64, 65, 66, 67]), bassoon: I('Bassoon', /BASSOON|BASOON|FAGOT/, 1, [70]),
    trumpet: I('Trumpet', /TRUMPET|TRMPT|TRPT/, 2, [56, 59, 61, 62, 63]), horn: I('Horn', /FRENCH ?HORN|FR\.? ?HORN|F\.? ?HORN|^HORN/, 3, [60]),
    trombone: I('Trombone', /TROMBONE|TROMB|TBONE/, 4, [57]), tuba: I('Tuba', /TUBA|SOUSAPH/, 5, [58]),
    glockenspiel: I('Glockenspiel', /GLOCK|GLOKEN/, 6, [9, 10, 11, 14]), xylophone: I('Xylophone', /XYLO/, 6, [12, 13]), timpani: I('Timpani', /TIMPANI|TYMPANI/, 7, [47]),
    snare: I('Snare drum', /SNARE/, 7), cymbal: I('Cymbals', /CYMBAL|CYMB|CRASH/, 7), kick: I('Bass drum', /BASS ?DR|B\.? ?DRUM|KICK/, 8),
    hat: I('Hi-hat', /HI-?HAT|\bHH\b/, 7), tom: I('Toms', /\bTOM/, 7), perc: I('Percussion', /PERC|CLAP|WOOD ?BL|COWB/, 7),
  };
  const DRUMS = ['kick', 'snare', 'cymbal', 'hat', 'tom', 'perc'];
  // What a General MIDI percussion key is in a band.
  const drumRole = n => [35, 36].includes(n) ? 'kick' : [37, 38, 39, 40].includes(n) ? 'snare' : [46, 49, 51, 52, 53, 55, 57, 59].includes(n) ? 'cymbal'
    : [42, 44].includes(n) ? 'hat' : [41, 43, 45, 47, 48, 50].includes(n) ? 'tom' : 'perc';
  // The band instrument of a melodic part: its General MIDI program if that is one, else its name, else its register
  // (anything else is arranged for band: low parts to the tuba, high ones to the woodwinds).
  function instrument(info) {
    for (const [key, i] of Object.entries(INSTRUMENTS)) if (info.pc != null && i.gm.includes(info.pc)) return key;
    const name = (info.name || '').toUpperCase();
    for (const [key, i] of Object.entries(INSTRUMENTS)) if (!DRUMS.includes(key) && name && (i.rx.test(name) || name.includes(i.label.toUpperCase()))) return key;
    const mid = (info.lo + info.hi) / 2;
    return mid < 46 ? 'tuba' : mid < 56 ? 'trombone' : mid < 63 ? 'horn' : mid < 73 ? 'trumpet' : mid < 82 ? 'clarinet' : 'piccolo';
  }

  // ---- voices ----
  // How well a library voice's name says it is the instrument: its name and at most a number (TRUMPET 1) is best; a
  // name that also says something else (SYNTRUMPET, TUBA-FLUTE) is not it. null: not that instrument at all.
  const OTHER = /SYN|ELEC|E\.|ORG|PAD|STR|VOX|VOIC|PIANO|GTR|GUIT|BELL|HARP|FX|NOISE|REV|ECHO|WAH|SOLO?\b|LEAD|SPLIT|&|\/|\+|-/;
  const norm = n => String(n).toUpperCase().replace(/[^A-Z0-9 .&/+-]/g, ' ').replace(/\s+/g, ' ').trim();
  function score(name, key) {
    const n = norm(name), m = INSTRUMENTS[key].rx.exec(n);
    if (!m) return null;
    const rest = (n.slice(0, m.index) + ' ' + n.slice(m.index + m[0].length)).trim();
    let s = /^[A-Z]*\.?\s*[0-9A-C]{0,2}\.?$/.test(rest) ? 100 : m.index === 0 ? 60 : 30;
    if (OTHER.test(rest)) s -= 40;
    if (Object.entries(INSTRUMENTS).some(([k, i]) => k !== key && i.rx.test(rest))) s -= 40;
    return s;
  }
  const idOf = r => r.id || r.name + '|' + r.bank;
  // The library voice for an instrument that no other part has (`used`: ids taken): the best name, then the library's
  // order (the original banks come first). null when the library has none left: the part then plays the editor's voice.
  function pick(lib, key, used = new Set()) {
    let best = null, bs = 0;
    for (const r of lib) {
      const s = score(r.name, key);
      if (s === null || s <= bs || used.has(idOf(r))) continue;
      best = r; bs = s;
    }
    return best;
  }

  // Another voice for an instrument than the best one: one of the first dozen whose name is the instrument's (failing
  // those, that start with it; never one that only mentions it), not in `used`, by `rnd` (0..1). null when none is left.
  function another(lib, key, used = new Set(), rnd = Math.random) {
    const c = [];
    lib.forEach((r, i) => { const s = score(r.name, key); if (s !== null && s >= 60 && !used.has(idOf(r))) c.push([s, i, r]); });
    const best = c.some(x => x[0] >= 100) ? c.filter(x => x[0] >= 100) : c, top = best.slice(0, 12);
    return top.length ? top[Math.min(top.length - 1, Math.floor(rnd() * top.length))][2] : null;
  }

  // ---- the parts of a song, in marching order ----
  // `chans`: the Player's channel state ({ on, voice, kit } by channel); `drumTrack(role)`: the drum kit's track for a
  // role ({ name, note, gate, voices }) or null; `max`: engines available. Returns parts, front rank first:
  //   { key, name, instrument, ch | drum, notes, voice: { name, vced } | null (melodic: chosen later), track (drums) }
  // More parts than engines: the ones with the fewest notes sit out.
  function parts(song, chans, drumTrack, max = 16) {
    const out = [];
    for (const info of Object.values(song.chans)) {
      const cs = chans[info.ch];
      if (!cs || !cs.on) continue;
      if (info.ch === 9 && cs.kit) {
        const count = {};
        for (const n of song.notes) if (n.ch === 9) { const r = drumRole(n.note); count[r] = (count[r] || 0) + 1; }
        for (const role of DRUMS) {
          const track = count[role] && drumTrack(role);
          if (track) out.push({ key: 'd:' + role, name: INSTRUMENTS[role].label, instrument: role, drum: role, notes: count[role], track,
            voice: { name: track.voices[0].name, vced: track.voices[0].vced } });
        }
      } else {
        const key = instrument(info);
        out.push({ key: 'c' + info.ch, name: info.name || INSTRUMENTS[key].label, instrument: key, ch: info.ch, notes: info.count, voice: cs.voice || null });
      }
    }
    const keep = new Set([...out].sort((a, b) => b.notes - a.notes).slice(0, Math.max(1, max)));
    return out.filter(p => keep.has(p)).sort((a, b) => INSTRUMENTS[a.instrument].section - INSTRUMENTS[b.instrument].section || (a.ch ?? 99) - (b.ch ?? 99));
  }
  // Give every melodic part without a voice of its own one from the library; no two parts the same voice.
  function cast(list, lib) {
    const used = new Set(list.filter(p => p.voice && p.voice.id).map(p => p.voice.id));
    for (const p of list) {
      if (p.voice) continue;
      const r = lib && lib.length ? pick(lib, p.instrument, used) : null;
      if (r) { used.add(idOf(r)); p.voice = { name: String(r.name).trim(), vced: Array.from(r.vced), id: idOf(r), picked: true }; }
    }
    return list;
  }

  // ---- marches ----
  // A tune is its bars: the melody as "degree:beats" (1 = the tonic, "5," an octave down, "1'" up, r a rest; one beat
  // when no length is given) and the harmony as chords, each lasting an equal share of the bar. `pickup` leads into
  // the first bar and into every repeat (it replaces the end of the last bar).
  const T = (name, by, tonic, bpm, times, pickup, bars) => ({ name, by, tonic, bpm, times, pickup, bars });
  const MARCHES = {
    saints: T('When the Saints Go Marching In', 'traditional', 70, 116, 3, 'r 1 3 4', [
      ['5:4', 'I'], ['r 1 3 4', 'I'], ['5:4', 'I'], ['r 1 3 4', 'I'], ['5:2 3:2', 'I'], ['1:2 3:2', 'I'], ['2:4', 'V7'], ['r 3 3 2', 'V7'],
      ['1:3 1', 'I'], ['3:2 5:2', 'I7'], ['5:2 4:2', 'IV'], ['4:2 3 4', 'IV'], ['5:2 3:2', 'I'], ['1:2 2:2', 'I V7'], ['1:4', 'I'], ['1:4', 'I V7']]),
    yankee: T('Yankee Doodle', 'traditional', 70, 126, 2, '', [
      ['1 1 2 3', 'I'], ['1 3 2 5,', 'I V'], ['1 1 2 3', 'I'], ['1:2 7,:2', 'I V'], ['1 1 2 3', 'I'], ['4 3 2 1', 'IV I'], ['7, 5, 6, 7,', 'V'], ['1:2 1:2', 'I'],
      ['6,:1.5 7,:.5 6, 5,', 'IV'], ['6, 7, 1:2', 'IV I'], ['5,:1.5 6,:.5 5, 4,', 'V7'], ['3,:2 5,:2', 'I'],
      ['6,:1.5 7,:.5 6, 5,', 'IV'], ['6, 7, 1 6,', 'IV'], ['5, 1 7, 2', 'I V7'], ['1:2 1:2', 'I']]),
    ode: T('Ode to Joy', 'Beethoven, as a march', 67, 112, 2, '', [
      ['3 3 4 5', 'I'], ['5 4 3 2', 'I V'], ['1 1 2 3', 'I'], ['3:1.5 2:.5 2:2', 'I V'], ['3 3 4 5', 'I'], ['5 4 3 2', 'I V'], ['1 1 2 3', 'I'], ['2:1.5 1:.5 1:2', 'V7 I'],
      ['2 2 3 1', 'V I'], ['2 3:.5 4:.5 3 1', 'V I'], ['2 3:.5 4:.5 3 2', 'V'], ['1 2 5,:2', 'I V'], ['3 3 4 5', 'I'], ['5 4 3 2', 'I V'], ['1 1 2 3', 'I'], ['2:1.5 1:.5 1:2', 'V7 I']]),
  };
  const MAJOR = [0, 2, 4, 5, 7, 9, 11];
  const CHORDS = { I: [0, 4, 7], I7: [0, 4, 7, 10], IV: [5, 9, 0], iv: [5, 8, 0], V: [7, 11, 2], V7: [7, 11, 2, 5], vi: [9, 0, 4], ii: [2, 5, 9] };
  // "5,:1.5" -> { semis from the tonic, or null for a rest; beats }
  function token(s) {
    const [d, b] = s.split(':'), beats = b ? +b : 1;
    if (d === 'r') return { semis: null, beats };
    const deg = parseInt(d, 10), up = (d.match(/'/g) || []).length - (d.match(/,/g) || []).length;
    return { semis: MAJOR[deg - 1] + 12 * up, beats };
  }
  const line = s => s.trim() ? s.trim().split(/\s+/).map(token) : [];
  // The note of a set of pitch classes nearest to `near`, within [lo, hi].
  function nearest(pcs, tonic, near, lo, hi) {
    let best = null;
    for (let n = lo; n <= hi; n++) if (pcs.includes(((n - tonic) % 12 + 12) % 12) && (best === null || Math.abs(n - near) < Math.abs(best - near))) best = n;
    return best;
  }
  // A harmony note under a melody note: a third or a sixth below on a chord tone, else the nearest chord tone below.
  function under(m, pcs, tonic) {
    for (const d of [3, 4, 8, 9, 5, 7, 6]) if (pcs.includes(((m - d - tonic) % 12 + 12) % 12)) return m - d;
    return m - 12;
  }

  // The band's parts for a tune, as a song like SMF.parse gives: { bpm, duration, notes, ctrl, chans, trackNames }.
  //   ch 0 piccolo (the melody an octave up; the last time an obbligato of its own), 1 clarinet (the harmony, up high),
  //   2 trumpet 1 (the melody), 3 trumpet 2 (the harmony under it), 4 horns (after-beats), 5 trombone (long chord
  //   tones), 6 tuba (the bass: root, then fifth), 9 percussion: snare, bass drum, cymbals. A two-bar roll-off first.
  function march(id) {
    const t = MARCHES[id];
    if (!t) return null;
    const beat = 60000 / t.bpm, notes = [], BAR = 4;
    const add = (ch, at, beats, note, vel, cut = 0.86) => {
      if (note == null || note < 0 || note > 127) return;
      notes.push({ t: at * beat, dur: Math.max(40, beats * beat * (beats >= 3 ? 0.96 : cut)), ch, note, vel: Math.max(1, Math.min(127, Math.round(vel))), trk: ch });
    };
    const bars = t.bars.map(([m, c]) => ({ mel: line(m), chords: c.split(' ').map(n => CHORDS[n]) }));
    const pickup = line(t.pickup), pickBeats = pickup.reduce((s, x) => s + x.beats, 0);
    const chordAt = (bar, b) => { const cs = bars[bar].chords; return cs[Math.min(cs.length - 1, Math.floor(b / (BAR / cs.length)))]; };
    // percussion for one bar starting at beat `at`: a street beat, a roll into every fourth bar, a crash on each phrase
    const drums = (at, k, vel = 1) => {
      for (const [b, v] of [[0, 104], [1, 84], [1.5, 72], [2, 104], [3, 84], [3.5, 72]]) if (!(k % 4 === 3 && b >= 3)) add(9, at + b, 0.2, 38, v * vel);
      if (k % 4 === 3) for (let i = 0; i < 4; i++) add(9, at + 3 + i / 4, 0.1, 38, (70 + 10 * i) * vel);
      add(9, at, 0.3, 36, 112 * vel); add(9, at + 2, 0.3, 36, 100 * vel);
      if (k % 4 === 0) add(9, at, 1.5, 49, 100 * vel);
    };
    // roll-off: two bars of drums alone (the second all sixteenths, growing), the pickup over its last beats
    let at = 0;
    drums(at, 1, 0.9);
    for (let i = 0; i < 16; i++) add(9, at + BAR + i / 4, 0.1, 38, 60 + 3 * i);
    add(9, at + BAR, 0.3, 36, 110); add(9, at + BAR + 2, 0.3, 36, 110);
    at += 2 * BAR;
    const lead = (start, vel) => {                       // the pickup, ending on the bar line at `start`
      let b = start - pickBeats;
      for (const x of pickup) { if (x.semis != null) { add(2, b, x.beats, t.tonic + x.semis, vel); add(0, b, x.beats, t.tonic + x.semis + 12, vel - 20); } b += x.beats; }
    };
    lead(at, 100);
    for (let time = 0; time < t.times; time++) {
      const last = time === t.times - 1, loud = time ? 1 : 0.9;
      bars.forEach((bar, k) => {
        const final = last && k === bars.length - 1;
        const room = !last && k === bars.length - 1 ? BAR - pickBeats : BAR;     // the repeat's pickup takes the bar's end
        let b = 0;
        for (const x of bar.mel) {
          const beats = Math.min(x.beats, Math.max(0, room - b));
          if (x.semis != null && beats > 0) {
            const m = t.tonic + x.semis, pcs = chordAt(k, Math.min(BAR - 0.01, b)), h = under(m, pcs, t.tonic);
            add(2, at + b, beats, m, 106 * loud);                       // trumpet 1
            add(3, at + b, beats, h, 90 * loud);                        // trumpet 2
            add(1, at + b, beats, h + 12, 84 * loud);                   // clarinet
            if (!last || final) add(0, at + b, beats, m + 12, 82 * loud);   // piccolo with the melody...
          }
          b += x.beats;
        }
        if (last && !final) for (let e = 0; e < 8; e++) {               // ...and the last time, running over the chords
          const pcs = chordAt(k, e / 2), run = [0, 1, 2, 1, 2, 3, 2, 1][e], base = nearest(pcs, t.tonic, t.tonic + 12, t.tonic + 9, t.tonic + 16);
          let n = base;
          for (let s = 0; s < run; s++) n = nearest(pcs, t.tonic, n + 3, n + 1, n + 9);
          add(0, at + e / 2, 0.5, n, 86, 0.8);
        }
        if (final) {                                                     // the last chord, together
          const pcs = CHORDS.I;
          for (const [ch, near, lo, hi] of [[4, 64, 60, 67], [4, 57, 53, 59], [5, 53, 46, 58], [6, 38, 30, 46]]) add(ch, at, 4, nearest(ch === 6 ? [0] : pcs, t.tonic, near, lo, hi), 100);
          drums(at, 0); add(9, at + 2, 0.2, 38, 110); add(9, at + 2, 1.5, 49, 110); add(9, at + 2, 0.3, 36, 115);
        } else {
          for (const b2 of [1, 3]) {                                     // horns: the after-beats, third and fifth (or seventh)
            const pcs = chordAt(k, b2), top = pcs.length > 3 ? [pcs[1], pcs[3]] : [pcs[1], pcs[2]];
            for (const pc of top) add(4, at + b2, 0.5, nearest([pc], t.tonic, 62, 55, 67), 74 * loud, 0.7);
          }
          const halves = bar.chords.length > 1 ? [0, 2] : [0];           // trombone: a chord tone held under each chord
          for (const b2 of halves) add(5, at + b2, BAR / halves.length, nearest([chordAt(k, b2)[2]], t.tonic, 53, 46, 58), 80 * loud, 0.95);
          for (const b2 of [0, 2]) {                                     // tuba: the root, then the fifth (the root of a new chord)
            const pcs = chordAt(k, b2), root = bar.chords.length > 1 || b2 === 0 ? pcs[0] : pcs[2];
            add(6, at + b2, 1, nearest([root], t.tonic, 41, 34, 48), 104 * loud, 0.8);
          }
          drums(at, k, loud);
        }
        if (!last && k === bars.length - 1) lead(at + BAR, 100);
        at += BAR;
      });
    }
    notes.sort((a, b) => a.t - b.t);
    const NAMES = { 0: ['Piccolo', 72], 1: ['Clarinet', 71], 2: ['Trumpet 1', 56], 3: ['Trumpet 2', 56], 4: ['Horns', 60], 5: ['Trombone', 57], 6: ['Tuba', 58], 9: ['Percussion', null] };
    const chans = {};
    for (const n of notes) {
      const c = chans[n.ch] || (chans[n.ch] = { ch: n.ch, count: 0, lo: 127, hi: 0, trks: new Set([n.ch]), pc: NAMES[n.ch][1], name: NAMES[n.ch][0] });
      c.count++; c.lo = Math.min(c.lo, n.note); c.hi = Math.max(c.hi, n.note);
    }
    const duration = notes.reduce((m, n) => Math.max(m, n.t + n.dur), 0);
    return { format: 1, ppq: 480, bpm: t.bpm, duration, notes, ctrl: [], chans, trackNames: [], title: t.name, by: t.by };
  }

  return { INSTRUMENTS, DRUMS, MARCHES, drumRole, instrument, score, pick, another, parts, cast, march, idOf };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = { Band };
