// Timing + device engine shared by the editor, drum sequencer and MIDI player.
//
// Hardware facts this is built on (measured, see FINDINGS.md):
//  - Single-param SysEx changes apply to the NEXT note with 0 ms added latency; ringing notes keep their sound.
//  - Full VCED dumps stall the FM-1 for 20-450 ms at random, so real-time voice changes send param diffs only.
//  - The FM-1 ignores CC120/CC123: only explicit note-offs release voices.
//  - The FM-1 matches a note-off using the transpose (TRNP) in effect at note-OFF time: if TRNP changes while a note
//    is held, the note hangs forever. So the device's TRNP stays at 24 (none) and each voice's transpose is applied
//    by shifting the note number instead.
//  - Microtuning (tuning.js): a tuned note is sent as the nearest key, with the pitch-EG levels and the operators'
//    detunes moved together just before its note-on. The note keeps them while it rings, so each note of a chord
//    has its own tuning. Drum hits and speech are never retuned.
'use strict';
const Engine = (() => {
  const LOOKAHEAD = 120;          // ms scheduled ahead of now
  const PREP_LEAD = 30;           // ms: how early a voice diff may be sent before its note
  const MS_PER_PARAM = 0.17;      // measured transmit+parse cost per 7-byte param message
  const SOUND_PARAMS = [...Array(145).keys()];   // 0..144 (names 145..154 excluded for speed)

  const E = {
    out: null, ch: 0,
    dev: null,                    // Uint8Array(156) = what the FM-1 edit buffer holds, or null if unknown
    lastOnAt: 0,                  // time of the latest scheduled note-on (voice diffs go after it)
    voiceReadyAt: 0,              // when the latest scheduled voice diff is sent; later notes (e.g. rest of a chord) wait for it
    lastOn: new Int32Array(128).fill(-1), onSeq: 0,
    trn: 0,                       // transpose of the loaded voice (semitones), applied to note numbers
    keyOf: new Map(),             // note id -> key actually sent (so note-offs match their note-on)
    offQueue: [], producers: new Set(), onTick: null,
    stats: { switches: 0, params: 0 },
    tuning: null,                 // a Tuning (tuning.js), or null for the keys as they are
    fine: true,                   // also use the operators' detune for what keys and pitch-EG steps leave over
    shift: { peg: 0, detune: 0 }, // what the device's pitch-EG levels and detunes currently carry on top of the voice's own
    own: null,                    // the loaded voice's own values of the parameters a tuning moves, by parameter number
    lastTuned: null,              // {note, key, peg, detune, err} of the latest tuned note, for the display
    sending: null,                // {key, note} while a note-on is being sent: the key and the note as played
    unit: 'fm',                   // the engine of the unit's working preset, as far as this page set it (FM-1+VA: unit.js)
    layers: null,                 // voices (VCEDs) a melodic note is stacked from, or null for the one voice (additive.js)
    stackOf: new Map(),           // note id -> how many note-ons it was sent as
  };
  const PEG_LEVELS = [130, 131, 132, 133];
  const OPS = [0, 21, 42, 63, 84, 105];             // VCED offset of each operator; +17 is its mode, +20 its detune
  const DEFAULT_OWN = () => { const o = {}; PEG_LEVELS.forEach(p => o[p] = 50); OPS.forEach(b => { o[b + 20] = 7; o[b + 17] = 0; }); return o; };
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  // The value a tuning-moved parameter should hold on the device: the voice's own plus the current shift.
  // Fixed-frequency operators keep their detune (their pitch is not the note's).
  function shifted(p, own = E.own || DEFAULT_OWN()) {
    if (p >= 130) return clamp(own[p] + E.shift.peg, 0, 99);
    return own[p - 3] ? own[p] : clamp(own[p] + E.shift.detune, 0, 14);
  }
  // How far every ratio operator's detune can move together before one of them hits the end of its range.
  function detuneRoom() {
    const own = E.own || DEFAULT_OWN(), dts = OPS.filter(b => !own[b + 17]).map(b => own[b + 20]);
    return dts.length ? { down: Math.min(...dts), up: 14 - Math.max(...dts) } : { down: 0, up: 0 };
  }
  // Move the device to a new shift, sending only the parameters that change.
  function retune(peg, detune, t) {
    if (E.unit !== 'fm') return;
    if (E.shift.peg === peg && E.shift.detune === detune) return;
    E.shift = { peg, detune };
    for (const p of [...PEG_LEVELS, ...OPS.map(b => b + 20)]) {
      const v = shifted(p);
      if (E.dev && E.dev[p] === v) continue;
      E.send(DX7.paramSysex(p, v, E.ch), t);
      if (E.dev) E.dev[p] = v;
      E.stats.params++;
    }
  }

  E.now = () => performance.now();
  // Dispatch modes: 'jit' holds messages in our own queue and sends each at its time from a fast worker tick (2 ms asked;
  // browsers clamp repeating timers to ~4 ms, which matches the measured p95 of ~3.5 ms);
  // 'timestamp' hands future timestamps to Web MIDI (Chrome on Windows releases those on a coarse ~15 ms timer).
  E.timing = 'jit';
  const outQ = []; let outSeq = 0;
  const rawSend = bytes => { if (!E.out) return false; try { E.out.send(bytes); return true; } catch (e) { console.warn('MIDI send failed', e); return false; } };
  E.send = (bytes, t) => {
    if (!E.out) return false;
    const now = E.now();
    if (!t || t <= now + 0.5) return rawSend(bytes);
    if (E.timing === 'timestamp') { try { E.out.send(bytes, t); return true; } catch (e) { return false; } }
    const item = { t, bytes, s: outSeq++ };
    let lo = 0, hi = outQ.length;                       // keep sorted by time, FIFO for equal times
    while (lo < hi) { const m = (lo + hi) >> 1; if (outQ[m].t <= t) lo = m + 1; else hi = m; }
    outQ.splice(lo, 0, item); tick(true);
    return true;
  };
  const flushOut = () => { const lim = E.now() + 0.7; while (outQ.length && outQ[0].t <= lim) rawSend(outQ.shift().bytes); };

  // ---- device voice state (param diffs) ----
  function target(vced, opMask) {
    const t = new Uint8Array(156);
    t.set(vced.slice(0, 155)); t[155] = opMask ?? 63;
    t[144] = 24;                  // device transpose stays neutral (see header)
    E.own = {};
    for (const p of PEG_LEVELS) E.own[p] = t[p];
    for (const b of OPS) { E.own[b + 17] = t[b + 17]; E.own[b + 20] = t[b + 20]; }
    for (const p of [...PEG_LEVELS, ...OPS.map(b => b + 20)]) t[p] = shifted(p);    // the shift in force stays on
    return t;
  }
  // Send whatever differs between the device buffer and `vced`. Returns {count, doneAt}.
  E.setVoice = (vced, t, { opMask, withName = false } = {}) => {
    // A Virtual Analog or 8-Bit preset on the unit has no FM voice to set: the notes go out as they are.
    if (E.unit !== 'fm') { E.trn = 0; return { count: 0, doneAt: t || E.now() }; }
    const want = target(vced, opMask);
    E.trn = (vced[144] ?? 24) - 24;
    const idx = withName ? [...SOUND_PARAMS, 145, 146, 147, 148, 149, 150, 151, 152, 153, 154, 155] : [...SOUND_PARAMS, 155];
    let n = 0;
    for (const p of idx) {
      if (E.dev && E.dev[p] === want[p]) continue;
      E.send(DX7.paramSysex(p, want[p], E.ch), t);
      n++;
    }
    if (!E.dev) E.dev = new Uint8Array(156);
    E.dev.set(want);
    if (E.firmware === 'va') n += lfoSync(want, t);
    const doneAt = (t || E.now()) + n * MS_PER_PARAM;
    // The mirror above changes when a diff is *scheduled*: a note that needs no diff of its own must still wait for it.
    if (n) { E.stats.switches++; E.stats.params += n; E.voiceReadyAt = Math.max(E.voiceReadyAt, doneAt + 0.5); }
    return { count: n, doneAt };
  };
  E.setParam = (p, v, t) => {
    if (E.unit !== 'fm') return;
    if (p === 144) { E.trn = v - 24; return; }                   // transpose = note shift, never the device's TRNP
    if (E.own && p in E.own) {                                   // a parameter a tuning moves: keep the shift on top
      E.own[p] = v;
      if (p < 130 && (p % 21) === 17) { const dt = p + 3, dv = shifted(dt); E.send(DX7.paramSysex(dt, dv, E.ch), t); if (E.dev) E.dev[dt] = dv; }
      else v = shifted(p);
    }
    E.send(DX7.paramSysex(p, v, E.ch), t); if (E.dev) E.dev[p] = v;
    if (E.firmware === 'va' && (p === 137 || p === 138)) lfoSync({ [p]: v }, t);
  };
  // Baud Girl's FM-1+VA firmware: the DX7 LFO speed and delay parameters never reach the running LFO, but CC 76 (LFO
  // speed) and CC 78 (LFO delay) on the MIDI channel do. The unit takes no notice of a controller that gives the value
  // its voice already holds, which is what the parameter change just before has put there, so a neighbouring value
  // goes first and then the value itself (FINDINGS.md, test_web_engine.py). M-VAVE's firmware has one LFO speed.
  // `values`: the speed and/or the delay, by parameter number. Returns how many messages went out.
  function lfoSync(values, t) {
    const scale = x => Math.round(x * 127 / 99);
    let n = 0;
    for (const [p, c] of [[137, 76], [138, 78]]) {
      if (values[p] == null || E.lfoSent[c] === scale(values[p])) continue;
      E.send([0xB0 | E.ch, c, scale(values[p] < 99 ? values[p] + 1 : values[p] - 1)], t);
      E.send([0xB0 | E.ch, c, scale(values[p])], t);
      E.lfoSent[c] = scale(values[p]); n += 2;
    }
    return n;
  }
  // FM-1+VA's knob controllers on the MIDI channel (its manual, "Controlling the FM-1 From a Controller"), as
  // measured on the unit (test_knob_ccs.py, FINDINGS.md). Feedback (71), algorithm (58) and brightness (74) are
  // written to the voice the unit holds, by laws the mirror follows (DX7.brighten is brightness's). The envelope's
  // four (73 attack, 75 decay, 70 sustain, 72 release) leave the voice alone: they switch on an envelope of
  // FM-1+VA's own, over every voice, which stays on until a preset is selected on the unit (E.program).
  const ENV_CCS = [70, 72, 73, 75];
  E.envOn = false;                                  // FM-1+VA's envelope, as far as this page switched it
  E.knob = (cc, v, t) => {
    if (E.firmware !== 'va') return false;
    E.send([0xB0 | E.ch, cc, v], t);
    if (ENV_CCS.includes(cc)) E.envOn = true;
    if (!E.dev) return true;
    const ol = n => (6 - n) * 21 + 16;
    if (cc === 71) E.dev[135] = Math.round(v * 7 / 127);
    else if (cc === 58) E.dev[134] = v >> 2;
    else if (cc === 74) DX7.brighten(E.dev[134], [1, 2, 3, 4, 5, 6].map(n => E.dev[ol(n)]), v).forEach((l, i) => { E.dev[ol(i + 1)] = l; });
    return true;
  };
  // Select a preset on the unit (0-127). It drops what was sent: the unit then holds the stored preset, its effects
  // and its envelope (off in the presets FM-1+VA comes with), so nothing is known of its voice until one is sent.
  E.program = (n, t) => { E.send([0xC0 | E.ch, clamp(n | 0, 0, 127)], t); E.forgetDevice(); E.envOn = false; E.unit = 'fm'; };
  // FM-1+VA 96 and later: the unit's working preset erased to a plain one on another engine, 'va' or '8bit', by its
  // own buttons' controllers (Unit.erase). Nothing is stored on the unit, and E.program brings the stored preset
  // back. While it lasts no FM voice is sent, notes go out untransposed and untuned, and the knobs' pictures are off.
  E.setUnit = (engine, t) => {
    if (E.firmware !== 'va' || engine === 'fm') return false;
    const t0 = (t || E.now()) + 1;
    for (const [ms, cc, v] of Unit.erase(engine)) E.send([0xB0 | E.ch, cc, v], t0 + ms);
    E.forgetDevice(); E.envOn = false; E.shift = { peg: 0, detune: 0 }; E.trn = 0; E.unit = engine;
    return true;
  };
  E.forgetDevice = () => { E.dev = null; E.lfoSent = {}; };
  E.setTuning = tuning => { E.tuning = tuning || null; E.lastTuned = null; };
  E.firmware = 'stock';                           // 'stock' (M-VAVE V15), 'v16' (M-VAVE V16), 'va' (Baud Girl's FM-1+VA), 'fm6' (Melodee's FM6: sent as to 'stock'),
  // 'cz' (fm1-cz) or 'cas' (CAS I/O TONE): the last two have no DX7 voice, so no tuning by its pitch EG and detune
  E.dx7 = () => E.firmware !== 'cz' && E.firmware !== 'cas';
  E.lfoSent = {};

  // Schedule a hit with a specific voice at time t. The diff is sent as early as allowed
  // (right after the previous note-on, at most PREP_LEAD before t) so the note stays on time.
  E.hit = (vced, note, vel, t, gateMs, opts = {}) => {
    let noteAt = t;
    if (vced) {
      if (!opts.tune) E.shift = { peg: 0, detune: 0 };      // a drum hit: its voice diff puts the pitch back by itself
      const prepAt = Math.max(E.lastOnAt + 0.5, t - PREP_LEAD, E.now());
      E.setVoice(vced, prepAt, opts);
      noteAt = Math.max(t, E.voiceReadyAt);
    }
    return E.note(note, vel, noteAt, gateMs, !!opts.tune, opts.stack !== false);
  };
  // How the tuning in force would send a played note: {key, peg, detune, err}, or null for a silent key or no tuning.
  // A key already sounding is avoided when another split is as good: the same key twice would cut the first note.
  // Cents a detune step on the output in use: Melodee FM6 is the Software FM-1's alone; a unit gets V15's messages.
  E.detuneCents = () => Tuning.DETUNE_CENTS[E.firmware === 'fm6' && !(E.out && E.out.isSoft) ? 'stock' : E.firmware];
  E.plan = (note, busy) => {
    const pitch = E.tuning ? E.tuning.pitch(note) : null;
    const s = pitch == null ? null : Tuning.split(pitch + E.trn, E.fine ? E.detuneCents() : 0, detuneRoom(), busy);
    return s && { ...s, pitch: pitch + E.trn };
  };
  // Note with retrigger handling: a new note-on of the same number cuts the old one; stale offs are skipped.
  // `tuned`: a melodic note, which follows E.tuning. Returns the note's id, or null for a key the tuning leaves silent.
  // A stack (E.layers): a melodic note is one note-on of its key for each voice of the stack, each after its voice's
  // changes. The FM-1 gives every note-on of a key a voice of its own and lets one go for each note-off
  // (FINDINGS.md, "One key holds several voices"), so the note is as many note-offs later. After the last layer the
  // first one's changes go out again, so that the next note can start at once. `stack` false: one note-on whatever
  // the stack (a grain of a cloud is one short note of the editor's voice, many a second, sometimes with a voice of
  // its own that the stack's would undo).
  E.note = (note, vel, t, gateMs, tuned = false, stack = true) => {
    let key = clamp(note + E.trn, 0, 127);
    if (tuned && E.tuning && E.unit === 'fm' && E.dx7()) {
      const s = E.plan(note, k => E.lastOn[k] >= 0);
      if (!s) return null;
      retune(s.peg, s.detune, t);
      key = s.key;
      E.lastTuned = { note, key, peg: s.peg, detune: s.detune, err: s.err, pitch: s.pitch };
    } else retune(0, 0, t);
    if (E.lastOn[key] >= 0) {
      // The note this key still holds ends at its own time if that comes first (two notes of a key planned in one
      // pass: the first one's length is still in the queue), else it is cut here.
      const prev = E.lastOn[key], qi = E.offQueue.findIndex(o => o.id === prev);
      offs(key, prev, qi >= 0 && E.offQueue[qi].t <= (t || E.now()) ? E.offQueue.splice(qi, 1)[0].t : t);
    }
    const id = ++E.onSeq;
    E.lastOn[key] = id; E.keyOf.set(id, key);
    const on = [0x90 | E.ch, key, Math.max(1, Math.min(127, vel | 0))];
    E.sending = { key, note };                      // the note as played, for an output that splits the keyboard (FMX)
    if (tuned && stack && E.layers && E.layers.length > 1 && E.unit === 'fm' && E.dx7()) {
      let at = t || E.now();
      for (const v of E.layers) {
        const r = E.setVoice(v, at);
        if (r.count) at = r.doneAt + 0.5;
        E.send(on, at);
      }
      E.stackOf.set(id, E.layers.length);
      E.setVoice(E.layers[0], at + 0.5);
      t = at;
    } else E.send(on, t);
    E.sending = null;
    E.lastOnAt = Math.max(E.lastOnAt, t);
    if (gateMs != null) { E.offQueue.push({ t: (t || E.now()) + gateMs, note: key, id, raw: true }); tick(true); }
    return id;
  };
  // note: the note number as played (before transpose); with an id, the key that note-on actually used is looked up.
  E.noteOff = (note, t, id, raw = false) => {
    if (id === null) return;                             // the note-on was a silent key of the tuning
    const key = id != null && E.keyOf.has(id) ? E.keyOf.get(id) : (raw ? note : Math.max(0, Math.min(127, note + E.trn)));
    if (id != null) E.keyOf.delete(id);
    if (id != null && E.lastOn[key] !== id) return;      // a newer note took over this key
    const was = E.lastOn[key];
    E.lastOn[key] = -1;
    offs(key, id != null ? id : was, t);
  };
  // The note-offs of a note: one, or one for each voice it was stacked from
  function offs(key, id, t) {
    const n = E.stackOf.get(id) || 1;
    E.stackOf.delete(id);
    for (let k = 0; k < n; k++) E.send([0x80 | E.ch, key, 0], t);
  }
  E.panic = () => {
    E.offQueue.length = 0; if (outQ.some(m => m.bytes[0] === 0xF0)) E.dev = null; outQ.length = 0;
    // The FM-1 plays notes from every channel ("Midi Chn: All"), so a note stuck by another app may be on any of them.
    for (let c = 0; c < 16; c++) {
      for (let n = 0; n < 128; n++) E.send([0x80 | c, n, 0]);
      E.send([0xB0 | c, 64, 0]);
    }
    // A stacked note holds a voice for each of its note-ons, and a note-off lets one go: the others' offs as well
    for (const [id, n] of E.stackOf) { const k = E.keyOf.get(id); if (k != null) for (let j = 1; j < n; j++) E.send([0x80 | E.ch, k, 0]); }
    E.lastOn.fill(-1); E.keyOf.clear(); E.stackOf.clear();
    if (E.out && E.out.isSoft) E.out.reset();       // software FM-1: also drop anything it has scheduled ahead
  };
  // Another output (or none). The one being left is settled first, as E.stop settles a stopped producer: its queued
  // note-offs go now and the rest of the queue is dropped, every key still held there gets its note-offs (one for each
  // note-on of a stack), the pedal goes up and the bend to the middle; a software output drops what it has scheduled
  // ahead and goes quiet. Notes still held are forgotten, so their note-offs later go nowhere (the new output never had
  // them), and nothing is known of the new output's voice: the next note sends all of it.
  const outputState = new WeakMap();
  E.setOut = p => {
    p = p || null;
    const old = E.out;
    if (old === p) return;
    // The working preset belongs to that output. Playing software must not keep a hardware VA/8-Bit guard,
    // nor select a stored preset on the hardware when it is chosen again.
    if (old) outputState.set(old, { unit: E.unit, envOn: E.envOn, trn: E.trn, shift: E.shift, own: E.own, firmware: E.firmware });
    if (old && old.isSoft) { old.reset(); old.sleep(); }
    else if (old && old.state !== 'disconnected') {
      outQ.filter(m => (m.bytes[0] & 0xF0) === 0x80).forEach(m => rawSend(m.bytes));
      for (let n = 0; n < 128; n++) if (E.lastOn[n] >= 0) for (let k = E.stackOf.get(E.lastOn[n]) || 1; k > 0; k--) rawSend([0x80 | E.ch, n, 0]);
      rawSend([0xB0 | E.ch, 64, 0]); rawSend([0xE0 | E.ch, 0, 64]);
    }
    outQ.length = 0; E.offQueue.length = 0;
    E.lastOn.fill(-1); E.keyOf.clear(); E.stackOf.clear();
    E.lastOnAt = 0; E.voiceReadyAt = 0;
    E.forgetDevice();
    E.out = p;
    const state = p && outputState.get(p), saved = state && state.firmware === E.firmware ? state : {};
    E.unit = p && p.isSoft ? 'fm' : saved.unit || 'fm';
    E.envOn = !!saved.envOn; E.trn = saved.trn || 0;
    E.shift = saved.shift || { peg: 0, detune: 0 }; E.own = saved.own || null; E.lastTuned = null;
  };

  // ---- ticker (worker timer: not throttled in background tabs) ----
  const worker = new Worker(URL.createObjectURL(new Blob(
    ['let h=null;onmessage=e=>{clearInterval(h);if(e.data>0)h=setInterval(()=>postMessage(0),e.data)}'], { type: 'text/javascript' })));
  let lastPlan = 0;
  worker.onmessage = () => {
    flushOut();
    const now = E.now();
    if (now - lastPlan < 15 && E.timing === 'jit') return;     // plan every ~15 ms, dispatch every tick (~4 ms)
    lastPlan = now;
    const horizon = now + LOOKAHEAD;
    for (const p of E.producers) { try { p.schedule(horizon); } catch (err) { console.error(err); } }
    E.offQueue.sort((a, b) => a.t - b.t);
    while (E.offQueue.length && E.offQueue[0].t <= horizon) { const o = E.offQueue.shift(); E.noteOff(o.note, o.t, o.id, true); }
    if (E.onTick) E.onTick();
    flushOut();
    if (!E.producers.size && !E.offQueue.length && !outQ.length) tick(false);
  };
  let running = false;
  const tick = on => { if (on !== running) { worker.postMessage(on ? (E.timing === 'jit' ? 2 : 20) : 0); running = on; } };
  E.start = p => { E.producers.add(p); tick(true); };
  E.stop = p => {
    E.producers.delete(p);
    if (!E.producers.size && E.timing === 'jit') {
      // Queued messages are still ours: drop them, release anything that sounded, and resync the voice next time.
      const hadSysex = outQ.some(m => m.bytes[0] === 0xF0);
      // Queued note-offs belong to notes that already sounded (their key is no longer marked held): send them now.
      // Dropping them left notes hanging. Queued note-ons and voice diffs are dropped.
      outQ.filter(m => (m.bytes[0] & 0xF0) === 0x80).forEach(m => rawSend(m.bytes));
      outQ.length = 0; E.offQueue.length = 0;
      for (let n = 0; n < 128; n++) if (E.lastOn[n] >= 0) {
        for (let k = E.stackOf.get(E.lastOn[n]) || 1; k > 0; k--) rawSend([0x80 | E.ch, n, 0]);
        E.lastOn[n] = -1;
      }
      E.keyOf.clear(); E.stackOf.clear();
      if (hadSysex) E.dev = null;
      E.lastOnAt = 0; E.voiceReadyAt = 0;
    } else if (!E.producers.size) {
      // Notes may already be queued (timestamped) up to LOOKAHEAD ahead and can't be recalled, so the offs go after them.
      const at = Math.max(E.now(), E.lastOnAt + 1);
      E.offQueue.splice(0).forEach(o => E.noteOff(o.note, Math.min(o.t, at), o.id, true));
    }
  };
  return E;
})();
