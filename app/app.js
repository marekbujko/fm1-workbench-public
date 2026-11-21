// FM-1 Workbench core: Web MIDI ports, IndexedDB patch library, DX7 editor, generators, morph, FX, keyboard, tabs.
// Real-time voice changes go through Engine (param diffs) — see engine.js for why.
'use strict';
const $ = id => document.getElementById(id);
const S = {
  midi: null, inp: null, fxCh: 1, seen: new Set(),
  voice: DX7.initVoice(), undo: [], A: null, B: null,
  lib: [], filtered: [], sel: -1, picks: new Set(),
  octave: 4, vel: 100, held: new Map(), tab: 'editor',
};
const Bus = new EventTarget();     // app-wide events: 'addvoice' (library + button), 'tab'

/* ---------------- log ---------------- */
function log(msg, cls = '') {
  const el = $('log'), line = document.createElement('div');
  line.textContent = new Date().toLocaleTimeString() + '  ' + msg;
  if (cls) line.className = cls;
  el.prepend(line);
  while (el.childNodes.length > 80) el.lastChild.remove();
}

/* ---------------- MIDI ---------------- */
async function connect() {
  if (!navigator.requestMIDIAccess) { log('Web MIDI is not available in this browser — playing through the Software FM-1.'); fillPorts(); return; }
  try {
    S.midi = await navigator.requestMIDIAccess({ sysex: true });
  } catch (e) { log('MIDI access denied: ' + e.message + ' (SysEx permission is required) — playing through the Software FM-1.', 'err'); fillPorts(); return; }
  S.midi.onstatechange = fillPorts;
  fillPorts();
}
// Outputs: the Software FM-1 (always available) plus the Web MIDI ports. A connected FM-1 wins; otherwise the software one.
const outputs = () => new Map([[SoftFM1.id, SoftFM1], [SoftFMX.id, SoftFMX], ...(S.midi ? S.midi.outputs : new Map())]);
function setOut(p) {
  p = p || null;
  const changed = Engine.out !== p;
  Engine.setOut(p);                                          // what the old output holds is let go there (engine.js)
  Engine.timing = p && p.isSoft ? 'timestamp' : 'jit';     // the software synth schedules to the sample
  if (p && p.isSoft) {
    p.setFxChannel(S.fxCh);
    p.start().catch(e => log('Software FM-1 unavailable: ' + e.message, 'err'));
    if (changed) sendVoice(S.voice, true);                   // its FM voice, even after leaving a hardware VA/8-Bit preset
    Object.entries(fxState).forEach(([n, v]) => cc(+n, v));   // the software effects start from the panel's settings
  }
  if (typeof FMXUI !== 'undefined') FMXUI.show();
  if (typeof Monitor !== 'undefined') Monitor.follow();
  if (changed) Bus.dispatchEvent(new Event('output'));
}
function fillPorts() {
  // keep the current choice, but switch to a hardware FM-1 when one is plugged in
  const fill = (sel, ports, want, fallback) => {
    const prev = sel.value, list = [...ports.values()];
    sel.innerHTML = '';
    for (const p of list) sel.add(new Option(p.name, p.id));
    const hw = list.find(p => /FM-1/i.test(p.name) && !p.isSoft);
    const pick = (hw && !S.seen.has(hw.id) ? hw : list.find(p => p.id === prev)) || hw || fallback;
    if (pick) sel.value = pick.id;
    return want(pick);
  };
  fill($('outSel'), outputs(), setOut, SoftFM1);
  fill($('inSel'), S.midi ? S.midi.inputs : new Map(), p => {
    if (S.inp) S.inp.onmidimessage = null;
    S.inp = p || null;
    if (S.inp) S.inp.onmidimessage = onMidiIn;
  });
  const out = Engine.out, soft = out && out.isSoft, ok = out && /FM-1/i.test(out.name);
  $('midiStatus').textContent = soft ? 'Software FM-1' : ok ? 'MIDI: ' + out.name : out ? 'MIDI: ' + out.name + ' (not FM-1?)' : 'MIDI: no output';
  $('midiStatus').className = 'pill ' + (ok ? 'on' : 'off') + (soft ? ' soft' : '');
  S.seen = new Set([...outputs().keys(), ...(S.midi ? S.midi.inputs.keys() : [])]);
}
const send = (bytes, t) => Engine.send(bytes, t);
function onMidiIn(e) {
  const [st, d1, d2] = e.data, type = st & 0xF0;
  if (st >= 0xF8) { if (typeof Seq !== 'undefined') Seq.clockIn(st, e.timeStamp || Engine.now()); return; }   // MIDI clock, for the drums to follow
  if (type === 0x90 && d2 > 0) keyVisual(d1, true);
  else if (type === 0x80 || (type === 0x90 && d2 === 0)) keyVisual(d1, false);
}
const manual = new Map();
const noteOn = (n, v = S.vel) => { manual.set(n, Engine.note(n, v, 0, null, true)); tuningShown(); keyVisual(n, true); };
const noteOff = n => { Engine.noteOff(n, 0, manual.get(n)); manual.delete(n); keyVisual(n, false); };
// The keys (on screen, computer keys) go through the play aids (playui.js: scale, chords, arpeggiator); it loads after this file.
const keyDown = (n, v = S.vel) => typeof PlayUI !== 'undefined' ? PlayUI.down(n, v) : noteOn(n, v);
const keyUp = n => typeof PlayUI !== 'undefined' ? PlayUI.up(n) : noteOff(n);
function panic() {
  if (typeof PlayUI !== 'undefined') PlayUI.reset();
  Engine.panic();
  S.held.clear(); manual.clear();
  document.querySelectorAll('.key.down').forEach(k => k.classList.remove('down'));
  log('Panic: note-off sent for all 128 keys');
}

// Live editor edits: coalesce per param, send through the Engine so its device state stays true.
const pendingParams = new Map();
let paramTimer = null, voiceTimer = null;
function sendParam(p, val) {
  if (!$('liveSend').checked) return;
  pendingParams.set(p, val);
  if (!paramTimer) paramTimer = setTimeout(() => {
    for (const [pp, vv] of pendingParams) Engine.setParam(pp, vv);
    pendingParams.clear(); paramTimer = null;
  }, 15);
}
function sendVoice(v = S.voice, immediate = false) {
  const go = () => { voiceTimer = null; Engine.setVoice(DX7.toVced(v), 0, { opMask: DX7.opMaskValue(v.on), withName: true }); };
  if (immediate) { clearTimeout(voiceTimer); go(); return; }
  if (!voiceTimer) voiceTimer = setTimeout(go, 30);
}
// The Tuning tab (tuningui.js) shows what a tuned note was sent as; it loads after this file.
const tuningShown = () => { if (typeof TuningUI !== 'undefined') TuningUI.note(); };

function audition(v, note = 12 * (S.octave + 1)) {
  Engine.hit(DX7.toVced(v), note, S.vel, Engine.now() + 5, 450, { opMask: DX7.opMaskValue(v.on), withName: true, tune: true });
}

/* ---------------- IndexedDB library ---------------- */
const DB = {
  db: null,
  open() {
    return new Promise((res, rej) => {
      const r = indexedDB.open('fm1-workbench', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('voices', { keyPath: 'id' });
      r.onsuccess = () => { this.db = r.result; res(); };
      r.onerror = () => rej(r.error);
    });
  },
  tx(mode) { return this.db.transaction('voices', mode).objectStore('voices'); },
  all() { return new Promise(res => { const r = this.tx('readonly').getAll(); r.onsuccess = () => res(r.result); }); },
  put(recs) { return new Promise(res => { const s = this.tx('readwrite'); recs.forEach(r => s.put(r)); s.transaction.oncomplete = res; }); },
  del(ids) { return new Promise(res => { const s = this.tx('readwrite'); ids.forEach(id => s.delete(id)); s.transaction.oncomplete = res; }); },
};
// Record id = hash of the sound bytes + hash of the full voice incl. name: exact re-imports are skipped,
// while the same sound under another name is kept as its own entry.
function hashBytes(d) { let h = 2166136261; for (const x of d) { h ^= x; h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }
function recFromVoice(v, bank, slot, tags) {
  const vced = Uint8Array.from(DX7.toVced(v));
  return { id: hashBytes(vced.subarray(0, 145)) + '-' + hashBytes(vced), name: v.name.trim() || '(unnamed)', bank, slot: slot ?? null,
    vced, tags: tags || guessTags(v.name), fav: false, added: Date.now() };
}
const TAG_RX = [['kick', /\b(KICK|KIK|BD|B\.?DRUM|BASS ?DRUM)/], ['snare', /(SNARE|SNR|\bSD\b|RIMSHOT|\bRIM)/], ['hat', /(HAT|\bHH\b|HI-?H|CYMB|CRASH|RIDE)/],
  ['tom', /(\bTOMS?\b|TOM-|TIMPANI|TIMBAL|CONGA|BONGO|TABLA)/], ['perc', /(PERC|CLAP|COWB|CLAVE|WOOD|BLOCK|SHAK|TAMB|MARIMB|XYLO|GLOCK|DRUM|NOISE|GONG)/],
  ['bass', /(BASS|\bBS\b)/], ['keys', /(PIANO|PNO|E\.?P\b|RHODE|CLAV|HARPS|KEY)/], ['bell', /(BELL|CHIME|GLASS)/]];
const guessTags = name => { const u = (name || '').toUpperCase(); return TAG_RX.filter(([, rx]) => rx.test(u)).map(([t]) => t); };
const DRUM_TAGS = ['kick', 'snare', 'hat', 'tom', 'perc'];

async function refreshLib() {
  S.lib = (await DB.all()).sort((a, b) => a.bank.localeCompare(b.bank) || (a.slot ?? 99) - (b.slot ?? 99) || a.name.localeCompare(b.name));
  S.lib.forEach(r => { r.lname = (r.name + ' ' + r.bank).toLowerCase(); if (!(r.vced instanceof Uint8Array)) r.vced = Uint8Array.from(r.vced); r.tags = r.tags || []; });
  const banks = [...new Set(S.lib.map(r => r.bank))];
  const bf = $('bankFilter'), cur = bf.value;
  bf.innerHTML = '<option value="">All banks (' + banks.length + ')</option>';
  banks.forEach(b => bf.add(new Option(b, b)));
  bf.value = banks.includes(cur) ? cur : '';
  const counts = {};
  S.lib.forEach(r => r.tags.forEach(t => counts[t] = (counts[t] || 0) + 1));
  const cf = $('catFilter'), cc = cf.value;
  cf.innerHTML = '<option value="">All categories</option>';
  const drumN = S.lib.filter(r => r.tags.some(t => DRUM_TAGS.includes(t))).length;
  if (drumN) cf.add(new Option(`Drums & perc (${drumN})`, '@drums'));
  Object.keys(counts).sort().forEach(t => cf.add(new Option(`${t} (${counts[t]})`, t)));
  cf.value = [...cf.options].some(o => o.value === cc) ? cc : '';
  renderList();
}
function libQuery({ q = '', bank = '', cat = '', fav = false } = {}) {
  q = q.trim().toLowerCase();
  return S.lib.filter(r => (!bank || r.bank === bank) && (!fav || r.fav) && (!q || r.lname.includes(q)) &&
    (!cat || (cat === '@drums' ? r.tags.some(t => DRUM_TAGS.includes(t)) : r.tags.includes(cat))));
}
function renderList() {
  S.filtered = libQuery({ q: $('search').value, bank: $('bankFilter').value, cat: $('catFilter').value, fav: $('favOnly').checked });
  $('libCount').textContent = S.filtered.length + ' / ' + S.lib.length;
  const ul = $('voiceList');
  ul.innerHTML = '';
  const frag = document.createDocumentFragment();
  S.filtered.slice(0, 1500).forEach((r, i) => {
    const li = document.createElement('li');
    li.dataset.i = i;
    if (i === S.sel) li.className = 'sel';
    li.innerHTML = `<input type="checkbox" class="pick" ${S.picks.has(r.id) ? 'checked' : ''} title="Pick for bank">` +
      `<button class="star ${r.fav ? 'on' : ''}" title="Favorite">★</button>` +
      `<span class="nm"></span><span class="bk"></span><button class="add" title="Add to active drum track / player channel">+</button>`;
    li.querySelector('.nm').textContent = r.name;
    li.querySelector('.bk').textContent = (r.tags[0] ? r.tags[0] + ' · ' : '') + r.bank.split('/').pop() + (r.slot != null ? ' #' + (r.slot + 1) : '');
    li.title = r.bank;
    frag.appendChild(li);
  });
  ul.appendChild(frag);
  if (S.filtered.length > 1500) { const li = document.createElement('li'); li.className = 'more'; li.textContent = `…${S.filtered.length - 1500} more — refine search`; ul.appendChild(li); }
  $('pickCount').textContent = S.picks.size;
}
async function importFiles(files) {
  let n = 0, dup = 0;
  const known = new Set(S.lib.map(r => r.id));
  for (const f of files) {
    const buf = new Uint8Array(await f.arrayBuffer());
    const found = DX7.parseSyx(buf);
    if (!found.length) { log(`${f.name}: no DX7 voice/bank data found`, 'err'); continue; }
    const bank = f.name.replace(/\.[^.]+$/, '');
    const recs = found.map(x => recFromVoice(x.voice, bank, x.slot)).filter(r => known.has(r.id) ? (dup++, false) : (known.add(r.id), true));
    await DB.put(recs);
    n += recs.length;
    log(`${f.name}: ${found.length} voice(s), ${recs.length} new`);
  }
  log(`Imported ${n} voices` + (dup ? ` (${dup} duplicates skipped)` : ''), 'ok');
  await refreshLib();
}
async function importBundled() {
  const btn = $('loadBundled');
  btn.disabled = true; btn.textContent = 'Loading…';
  try {
    const res = await fetch('library/index.json');
    if (!res.ok) throw new Error('No built library (library/index.json). Drop .syx files here, or build one: see "Voices" in the README.');
    const lib = await res.json();
    const known = new Set(S.lib.map(r => r.id));
    const recs = [];
    for (const [name, bi, slot, b64, tags] of lib.voices) {
      const raw = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
      const r = recFromVoice(DX7.fromVmem(raw), lib.banks[bi], slot, tags);
      if (!known.has(r.id)) { known.add(r.id); recs.push(r); }
    }
    for (let i = 0; i < recs.length; i += 5000) { await DB.put(recs.slice(i, i + 5000)); btn.textContent = `Saving ${Math.min(i + 5000, recs.length)}/${recs.length}…`; }
    log(`Library: ${lib.voices.length} voices, ${recs.length} new`, 'ok');
    await refreshLib();
  } catch (e) { log(e.message, 'err'); }
  btn.disabled = false; btn.textContent = 'Load built library';
}
function selectRow(i, play = true) {
  if (i < 0 || i >= S.filtered.length) return;
  S.sel = i;
  document.querySelectorAll('#voiceList li.sel').forEach(li => li.classList.remove('sel'));
  const li = document.querySelector(`#voiceList li[data-i="${i}"]`);
  if (li) { li.classList.add('sel'); li.scrollIntoView({ block: 'nearest' }); }
  if (play) audition(DX7.fromVced(S.filtered[i].vced));
}
// When the editor is working on a voice that belongs somewhere else (a drum track), show 'Save to …'.
function setEditTarget(t) {
  S.editTarget = t || null;
  const b = $('saveToTarget');
  b.hidden = !t; b.textContent = t ? 'Save to ' + t.label : '';
}
function loadRow(i) {
  const r = S.filtered[i]; if (!r) return;
  setEditTarget(null);
  setVoice(DX7.fromVced(r.vced), true);
  sendVoice(S.voice, true);
  showTab('editor');
  log('Loaded ' + r.name.trim() + ' into editor');
}
function download(name, data, type = 'application/octet-stream') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([typeof data === 'string' ? data : new Uint8Array(data)], { type }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function pickedVoices() {
  const byId = new Map(S.lib.map(r => [r.id, r]));
  return [...S.picks].map(id => byId.get(id)).filter(Boolean).slice(0, 32).map(r => DX7.fromVced(r.vced));
}

/* ---------------- editor ---------------- */
const OP_LAYOUT = [
  ['OL','Level'], ['FC','Coarse'], ['FF','Fine'], ['DT','Detune', v => (v - 7 > 0 ? '+' : '') + (v - 7)], ['MODE','Fixed', v => v ? 'fixed' : 'ratio'],
  ['KVS','Vel sens'], ['AMS','AM sens'], ['RS','Rate scl'],
  ['R1','R1'], ['R2','R2'], ['R3','R3'], ['R4','R4'], ['L1','L1'], ['L2','L2'], ['L3','L3'], ['L4','L4'],
  ['BP','Break pt', v => noteName(v + 21)], ['LD','L depth'], ['RD','R depth'],
  ['LC','L curve', v => ['-LIN','-EXP','+EXP','+LIN'][v]], ['RC','R curve', v => ['-LIN','-EXP','+EXP','+LIN'][v]],
];
const G_LAYOUT = [
  ['FB','Feedback'], ['TRNP','Transpose', v => noteName(v + 36)], ['OKS','Osc sync', v => v ? 'on' : 'off'],
  ['LFW','LFO wave', v => ['TRI','SAW↓','SAW↑','SQR','SINE','S/H'][v]], ['LFS','LFO speed'], ['LFD','LFO delay'],
  ['LPMD','LFO pitch'], ['LAMD','LFO amp'], ['LPMS','Pitch sens'], ['LFKS','LFO sync', v => v ? 'on' : 'off'],
  ['PR1','PEG R1'], ['PR2','PEG R2'], ['PR3','PEG R3'], ['PR4','PEG R4'],
  ['PL1','PEG L1'], ['PL2','PEG L2'], ['PL3','PEG L3'], ['PL4','PEG L4'],
];
const NOTE_NAMES = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
const noteName = n => NOTE_NAMES[n % 12] + (Math.floor(n / 12) - 1);

function slider(key, label, max, fmt, get, onInput, undoable = true) {
  const w = document.createElement('label');
  w.className = 'p';
  w.innerHTML = `<span class="pl">${label}</span><input type="range" min="0" max="${max}"><output></output>`;
  const inp = w.querySelector('input'), out = w.querySelector('output');
  const show = () => { inp.value = get(); out.textContent = fmt ? fmt(+inp.value) : inp.value; };
  if (undoable) { inp.addEventListener('pointerdown', pushUndo); inp.addEventListener('keydown', pushUndo); }
  inp.addEventListener('input', () => { onInput(+inp.value); out.textContent = fmt ? fmt(+inp.value) : inp.value; });
  w.refresh = show;
  return w;
}
const refreshers = [];
function buildEditor() {
  const gp = $('globalParams');
  G_LAYOUT.forEach(([k, label, fmt]) => {
    const s = slider(k, label, DX7.G_MAX[k], fmt, () => S.voice.g[k], v => { S.voice.g[k] = v; sendParam(DX7.paramIndex(null, k), v); edited(); });
    gp.appendChild(s); refreshers.push(s.refresh);
  });
  const ops = $('ops');
  for (let n = 1; n <= 6; n++) {
    const card = document.createElement('div');
    card.className = 'op'; card.id = 'op' + n;
    card.innerHTML = `<div class="op-head"><label class="chk"><input type="checkbox" class="opOn"> OP${n}</label><span class="role"></span><span class="freq"></span></div><canvas class="env" width="220" height="46"></canvas><div class="param-grid"></div>`;
    const grid = card.querySelector('.param-grid');
    OP_LAYOUT.forEach(([k, label, fmt]) => {
      const s = slider(k, label, DX7.OP_MAX[k], fmt, () => S.voice.ops[n-1][k], v => {
        S.voice.ops[n-1][k] = v; sendParam(DX7.paramIndex(n, k), v); edited();
        if (/^[RL]\d$/.test(k)) drawEnv(n);
        if (['FC','FF','MODE'].includes(k)) card.querySelector('.freq').textContent = DX7.freqLabel(S.voice.ops[n-1]);
      });
      grid.appendChild(s); refreshers.push(s.refresh);
    });
    card.querySelector('.opOn').addEventListener('change', e => {
      pushUndo(); S.voice.on[n-1] = e.target.checked; card.classList.toggle('muted', !e.target.checked);
      sendParam(155, DX7.opMaskValue(S.voice.on)); drawAlg(); edited();
    });
    ops.appendChild(card);
  }
}
function refreshEditor() {
  $('voiceName').value = S.voice.name.trimEnd();
  $('algNum').value = S.voice.g.ALG + 1;
  refreshers.forEach(f => f());
  knobSync();
  const alg = DX7.ALGS[S.voice.g.ALG];
  for (let n = 1; n <= 6; n++) {
    const card = $('op' + n);
    card.querySelector('.opOn').checked = S.voice.on[n-1];
    card.classList.toggle('muted', !S.voice.on[n-1]);
    card.classList.toggle('carrier', alg.carriers.includes(n));
    card.querySelector('.role').textContent = alg.carriers.includes(n) ? 'carrier' : 'mod → ' + alg.edges.filter(([f]) => f === n).map(([, t]) => t).join(',');
    card.querySelector('.freq').textContent = DX7.freqLabel(S.voice.ops[n-1]);
    drawEnv(n);
  }
  drawAlg();
}
let knobSync = () => {};                          // the FM-1+VA knob row follows the voice (set in wire)
let stackSync = () => {};                         // an Additive stack follows the editor's voice, or ends with it (set in wire)
function setVoice(v, resetUndo = false) {
  S.voice = DX7.clampVoice(v);
  if (resetUndo) S.undo = [];
  stackSync();
  refreshEditor();
  keepVoice();
}
// The editor's voice is kept for the next visit (main reads it back). An edit in place (a slider, an operator's switch,
// the name, the algorithm) is kept a moment after the edits stop, or as the page goes; an Additive stack follows it at
// once, or its next note would put the voice as it was back on the unit.
let keepTimer = null;
function keepVoice() { clearTimeout(keepTimer); keepTimer = null; try { localStorage.setItem('fm1.voice', JSON.stringify(S.voice)); } catch {} }
function edited() { stackSync(); clearTimeout(keepTimer); keepTimer = setTimeout(keepVoice, 300); }
addEventListener('pagehide', () => { if (keepTimer) keepVoice(); });
function pushUndo() {
  S.undo.push(DX7.clone(S.voice));
  if (S.undo.length > 50) S.undo.shift();
}

function drawEnv(n) {
  const c = $('op' + n).querySelector('canvas'), x = c.getContext('2d'), o = S.voice.ops[n-1];
  const W = c.width, H = c.height;
  x.clearRect(0, 0, W, H);
  const seg = r => 6 + (99 - r) * 0.5;                // rough time per stage from rate
  const lv = l => H - 3 - (l / 99) * (H - 6);
  const pts = [[0, lv(o.L4)]]; let t = 0;
  [['R1','L1'],['R2','L2'],['R3','L3']].forEach(([r, l]) => { t += seg(o[r]); pts.push([t, lv(o[l])]); });
  t += 30; pts.push([t, lv(o.L3)]);                    // sustain hold
  t += seg(o.R4); pts.push([t, lv(o.L4)]);
  const sx = (W - 4) / t;
  x.strokeStyle = getComputedStyle(document.body).getPropertyValue('--accent'); x.lineWidth = 1.5;
  x.beginPath(); pts.forEach(([px, py], i) => i ? x.lineTo(2 + px * sx, py) : x.moveTo(2 + px * sx, py)); x.stroke();
}
function drawAlg() {
  const alg = DX7.ALGS[S.voice.g.ALG], svg = $('algSvg');
  const mods = o => alg.edges.filter(([, t]) => t === o).map(([f]) => f).sort((a, b) => b - a);
  const pos = {}, depth = {};
  let x = 0;
  const place = (o, d) => {
    if (o in pos) return;
    depth[o] = d;
    const ms = mods(o).filter(m => !(m in pos));
    if (!ms.length) { pos[o] = x++; return; }
    const start = x;
    ms.forEach(m => place(m, d + 1));
    const xs = ms.map(m => pos[m]);
    pos[o] = xs.length ? (Math.min(...xs) + Math.max(...xs)) / 2 : start;
    if (x === start) x++;
  };
  alg.carriers.forEach(c => place(c, 0));
  const maxD = Math.max(...Object.values(depth)), cols = Math.max(x, 1);
  const bw = 30, bh = 22, W = 240, H = 170;
  const cx = o => (W / (cols + 1)) * (pos[o] + 1), cy = o => H - 20 - depth[o] * Math.min(38, (H - 40) / (maxD + 1)) - bh / 2;
  let s = '';
  alg.edges.forEach(([f, t]) => s += `<line x1="${cx(f)}" y1="${cy(f) + bh / 2}" x2="${cx(t)}" y2="${cy(t) - bh / 2}" class="edge"/>`);
  const fb = alg.fb;
  s += `<path d="M${cx(fb) + bw / 2} ${cy(fb)} h8 v${-bh / 2 - 6} h${-bw / 2 - 8} v6" class="fb"/>`;
  s += `<line x1="${cx(alg.carriers[0]) - 10}" y1="${H - 8}" x2="${cx(alg.carriers[alg.carriers.length - 1]) + 10}" y2="${H - 8}" class="bus"/>`;
  alg.carriers.forEach(c => s += `<line x1="${cx(c)}" y1="${cy(c) + bh / 2}" x2="${cx(c)}" y2="${H - 8}" class="edge"/>`);
  for (let o = 1; o <= 6; o++) {
    const car = alg.carriers.includes(o), off = !S.voice.on[o-1];
    s += `<g class="opbox ${car ? 'car' : ''} ${off ? 'off' : ''}"><rect x="${cx(o) - bw / 2}" y="${cy(o) - bh / 2}" width="${bw}" height="${bh}" rx="4"/>` +
         `<text x="${cx(o)}" y="${cy(o) + 4}">${o}</text></g>`;
  }
  svg.innerHTML = s;
}

/* ---------------- generators ---------------- */
const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const pickOne = a => a[Math.floor(Math.random() * a.length)];
function randomVoice(style) {
  const v = DX7.initVoice();
  const algPool = { any: [...Array(32).keys()], keys: [4, 5, 0, 1, 20, 21], bass: [0, 1, 15, 16, 17], pad: [4, 5, 21, 22, 30], bell: [4, 5, 28, 29, 30], pluck: [0, 1, 2, 4, 15] }[style];
  v.g.ALG = pickOne(algPool);
  v.g.FB = style === 'bass' ? rnd(3, 7) : rnd(0, 6);
  const alg = DX7.ALGS[v.g.ALG];
  const ratios = style === 'bell' ? [1, 2, 3, 3, 4, 5, 7, 9, 11, 14] : [1, 1, 1, 2, 2, 3, 4, 0, 5, 6, 8];
  v.ops.forEach((o, i) => {
    const n = i + 1, car = alg.carriers.includes(n);
    o.FC = car ? pickOne([1, 1, 1, 2, style === 'bass' ? 0 : 1]) : pickOne(ratios);
    o.FF = style === 'bell' && Math.random() < 0.4 ? rnd(0, 60) : (Math.random() < 0.15 ? rnd(0, 20) : 0);
    o.DT = rnd(4, 10);
    o.OL = car ? rnd(88, 99) : rnd(style === 'pad' ? 40 : 55, 92);
    o.KVS = rnd(1, 5); o.RS = rnd(0, 4);
    const sustain = { keys: rnd(0, 70), bass: rnd(0, 80), pad: rnd(80, 99), bell: 0, pluck: 0, any: rnd(0, 99) }[style];
    o.R1 = style === 'pad' ? rnd(30, 70) : rnd(80, 99);
    o.R2 = style === 'pluck' ? rnd(55, 80) : rnd(25, 80);
    o.R3 = rnd(20, 70);
    o.R4 = style === 'pad' ? rnd(30, 60) : style === 'bell' ? rnd(20, 45) : rnd(45, 80);
    o.L1 = 99; o.L2 = car ? rnd(Math.max(sustain, 60), 99) : rnd(40, 99); o.L3 = car ? sustain : rnd(0, 90); o.L4 = 0;
  });
  v.g.LFS = rnd(20, 45); v.g.LPMD = style === 'pad' ? rnd(0, 8) : 0; v.g.LPMS = rnd(1, 3);
  v.name = { any: 'RANDOM', keys: 'RND KEYS', bass: 'RND BASS', pad: 'RND PAD', bell: 'RND BELL', pluck: 'RND PLUCK' }[style] + ' ' + rnd(10, 99);
  return DX7.clampVoice(v);
}
function mutateVoice(src, amt) {
  const v = DX7.clone(src), k = amt / 100;
  const nudge = (val, max) => Math.max(0, Math.min(max, Math.round(val + (Math.random() * 2 - 1) * max * k)));
  v.ops.forEach(o => ['OL','R1','R2','R3','R4','L2','L3','FF','KVS','DT'].forEach(f => { if (Math.random() < 0.5) o[f] = nudge(o[f], DX7.OP_MAX[f]); }));
  v.ops.forEach(o => { if (Math.random() < k * 0.5) o.FC = Math.max(0, Math.min(31, o.FC + pickOne([-1, 1]))); });
  if (Math.random() < 0.5) v.g.FB = nudge(v.g.FB, 7);
  if (Math.random() < k * 0.3) v.g.ALG = rnd(0, 31);
  return DX7.clampVoice(v);
}
const MORPH_SNAP = new Set(['ALG','OKS','LFKS','LFW','MODE','FC','LC','RC']);
function morphVoice(a, b, t) {
  const v = DX7.clone(a), lerp = (x, y, f) => MORPH_SNAP.has(f) ? (t < 0.5 ? x : y) : x + (y - x) * t;
  v.ops.forEach((o, i) => DX7.OP_FIELDS.forEach(f => o[f] = lerp(a.ops[i][f], b.ops[i][f], f)));
  DX7.G_FIELDS.forEach(f => v.g[f] = lerp(a.g[f], b.g[f], f));
  v.on = (t < 0.5 ? a : b).on.slice();
  v.name = 'MORPH ' + Math.round(t * 100);
  return DX7.clampVoice(v);
}

/* ---------------- effects ---------------- */
const FX = [
  { name: 'Filter', cc: 0, params: [['Type', 1, 2, 0, v => ['LP','BP','HP'][v]], ['Cutoff', 2, 107, 80], ['Q', 3, 10, 2]] },
  { name: 'Reverb', cc: 4, params: [['Type', 5, 2, 1, v => ['Room','Hall','Plate'][v]], ['Decay', 6, 100, 50], ['Mix', 7, 100, 30]] },
  { name: 'Delay', cc: 8, params: [['Decay', 9, 100, 40], ['Rate', 10, 100, 40], ['Mix', 11, 100, 30]] },
  { name: 'Distortion', cc: 12, params: [['Gain', 13, 100, 30], ['Tone', 14, 100, 50], ['Level', 15, 100, 50]] },
  { name: 'Chorus', cc: 16, params: [['Freq', 17, 100, 30], ['Depth', 18, 100, 50], ['Mix', 19, 100, 40]] },
  { name: 'Phaser', cc: 20, params: [['Freq', 21, 100, 30], ['Depth', 22, 100, 50], ['Mix', 23, 100, 40]] },
];
const fxState = {};
// M-VAVE V16 moved the effects to CC 70-93 (the same order, four a effect; the old numbers no longer reach them).
// fm1-cz and CAS I/O TONE have no such effects (and CAS reads CC 14-26 as its own parameters, on any channel): none.
const fxNum = n => Engine.firmware === 'v16' ? 70 + n : Engine.firmware === 'cz' || Engine.firmware === 'cas' ? null : n;
const cc = (n, v, t, ch = S.fxCh) => { const c = fxNum(n); if (c != null) send([0xB0 | ch, c, v], t); };
const fxSliders = {};
function buildFx() {
  try { Object.assign(fxState, JSON.parse(localStorage.getItem('fm1.fx') || '{}')); } catch {}
  const root = $('fx');
  FX.forEach(fx => {
    const box = document.createElement('div');
    box.className = 'fxbox';
    if (!(fx.cc in fxState)) fxState[fx.cc] = 0;
    box.innerHTML = `<label class="chk fxname"><input type="checkbox"> ${fx.name}</label>`;
    const on = box.querySelector('input');
    on.checked = !!fxState[fx.cc];
    box.classList.toggle('active', on.checked);
    on.addEventListener('change', () => { fxState[fx.cc] = on.checked ? 1 : 0; box.classList.toggle('active', on.checked); cc(fx.cc, fxState[fx.cc]); saveFx(); });
    fx.params.forEach(([label, n, max, def, fmt]) => {
      if (!(n in fxState)) fxState[n] = def;
      const s = slider('cc' + n, label, max, fmt, () => fxState[n], v => { fxState[n] = v; cc(n, v); saveFx(); }, false);
      s.refresh(); box.appendChild(s); fxSliders[n] = s;
    });
    root.appendChild(box);
  });
}
const saveFx = () => { try { localStorage.setItem('fm1.fx', JSON.stringify(fxState)); } catch {} };
function fxSendAll() { Object.entries(fxState).forEach(([n, v]) => cc(+n, v)); log('Sent all effect settings on ch ' + (S.fxCh + 1)); }

/* ---------------- M-VAVE V16's Voices (the Software FM-1's) ---------------- */
// Eight Voices, each { on, ch, level 0-100, pan -50..50, fine -100..100 cents } (FM1Core.setParts). The unit's own
// are set on its panel; MIDI does not reach them, so these are for the Software FM-1 and FMX.
const PART_DEF = i => ({ on: true, ch: i, level: 100, pan: 0, fine: 0 });
let parts = Array.from({ length: 8 }, (_, i) => PART_DEF(i));
function partsShow() {
  const on = parts.map((p, i) => p.on && p.ch === Engine.ch ? i + 1 : 0).filter(Boolean);
  const el = $('partsNote');
  el.textContent = on.length ? 'Key ch ' + (Engine.ch + 1) + ' plays Voice ' + on.join(' + ') : 'No Voice is on the key channel (' + (Engine.ch + 1) + '): the keys are silent';
  el.classList.toggle('err', !on.length);
}
function pushParts() {
  SoftFM1.setV16(parts); SoftFMX.setV16(parts); partsShow();
  try { localStorage.setItem('fm1.v16parts', JSON.stringify(parts)); } catch {}
}
function buildParts() {
  try { const s = JSON.parse(localStorage.getItem('fm1.v16parts')); if (Array.isArray(s) && s.length === 8) parts = s.map((p, i) => ({ ...PART_DEF(i), ...p })); } catch {}
  const grid = $('partsGrid');
  grid.innerHTML = '';
  parts.forEach((p, i) => {
    const row = document.createElement('div');
    row.className = 'part';
    row.innerHTML = `<label class="chk"><input type="checkbox"> ${i + 1}</label>`
      + `<label title="MIDI channel the Voice receives on">ch <select></select></label>`
      + `<label title="Level, 0 to 100 (100: as V15 plays)">lvl <input type="range" min="0" max="100"><b class="tag"></b></label>`
      + `<label title="Pan, -50 (left) to 50 (right): heard on the Software FM-1, which plays V16 in stereo; FMX places its engines itself">pan <input type="range" min="-50" max="50"><b class="tag"></b></label>`
      + `<label title="Fine tune in cents, -100 to 100">fine <input type="number" min="-100" max="100"></label>`;
    const [on, ch, lvl, pan, fine] = row.querySelectorAll('input, select'), tags = row.querySelectorAll('b');
    for (let c = 1; c <= 16; c++) ch.add(new Option(c, c - 1));
    const show = () => { on.checked = p.on; ch.value = p.ch; lvl.value = p.level; pan.value = p.pan; fine.value = p.fine;
      tags[0].textContent = p.level; tags[1].textContent = p.pan === 0 ? 'C' : p.pan < 0 ? 'L' + -p.pan : 'R' + p.pan; row.classList.toggle('dim', !p.on); };
    on.onchange = () => { p.on = on.checked; show(); pushParts(); };
    ch.onchange = () => { p.ch = +ch.value; pushParts(); Engine.forgetDevice(); };   // its voice comes with the next note
    lvl.oninput = () => { p.level = +lvl.value; show(); pushParts(); };
    pan.oninput = () => { p.pan = +pan.value; show(); pushParts(); };
    pan.ondblclick = () => { p.pan = 0; show(); pushParts(); };
    fine.onchange = () => { p.fine = Math.max(-100, Math.min(100, Math.round(+fine.value) || 0)); show(); pushParts(); };
    show(); grid.appendChild(row);
  });
  $('partsReset').onclick = () => { parts = parts.map((_, i) => PART_DEF(i)); buildParts(); Engine.forgetDevice(); };
  pushParts();
}

/* ---------------- fm1-cz and CAS I/O TONE: their tones and parameters, by their own MIDI ---------------- */
function buildOtherFirmwares() {
  const tone = $('czTone');
  CZEngine.PRESETS.forEach((n, i) => tone.add(new Option((i + 1) + ' ' + n, i)));
  tone.add(new Option('11 EDIT (the last tone loaded)', 10));
  tone.onchange = () => { send([0xC0 | Engine.ch, +tone.value]); log('fm1-cz: tone ' + tone.selectedOptions[0].text); };
  $('czVib').onchange = e => send([0xB0 | Engine.ch, 1, e.target.checked ? 127 : 0]);
  // A CZ tone from a file: the first message in it that is one (a tone sent to the CZ, or the CZ's own reply)
  $('czFile').onchange = async e => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    const b = new Uint8Array(await f.arrayBuffer());
    let found = null;
    for (let i = 0; i < b.length && !found; i++) if (b[i] === 0xF0) {
      const j = b.indexOf(0xF7, i);
      if (j < 0) break;
      const r = CZEngine.sysex(Array.from(b.slice(i, j + 1)));
      if (r && r.tone) found = r.tone;
      i = j;
    }
    if (!found && b.length === 128) { const t = CZEngine.decode(b); if (typeof t === 'object') found = t; }   // bare tone data
    if (!found) { log('No CZ-101 / CZ-1000 tone in ' + f.name, 'err'); return; }
    send(CZEngine.toSysex(found, Engine.ch)); tone.value = 10;
    log('fm1-cz: ' + f.name + ' into EDIT', 'ok');
  };
  // CAS: the preset, then a few parameters exactly (NRPN: MSB 0, LSB the parameter, the steps from its minimum)
  const P = CASEngine.P, info = CASEngine.INFO, preset = $('casPreset'), sliders = {};
  CASEngine.PRESETS.forEach((n, i) => preset.add(new Option(n, i)));
  const nrpn = (id, v) => {
    const s = Math.round((v - info[id].min) / info[id].step);
    [[99, 0], [98, id], [6, s >> 7], [38, s & 127]].forEach(([c, x]) => send([0xB0 | Engine.ch, c, x]));
  };
  const show = k => { for (const id in sliders) sliders[id](CASEngine.presetValue(k, +id)); };
  preset.onchange = () => { send([0xC0 | Engine.ch, +preset.value]); show(+preset.value); log('CAS I/O TONE: ' + preset.selectedOptions[0].text); };
  [[P.A, 'a', v => (v / 100).toFixed(2)], [P.B, 'b', v => (v / 100).toFixed(2)], [P.C, 'c', v => (v / 100).toFixed(2)], [P.D, 'd', v => (v / 100).toFixed(2)],
    [P.FB, 'feedback', v => (v / 100).toFixed(2)], [P.BITS, 'bits', v => v >= 16 ? 'off' : v]].forEach(([id, label, fmt]) => {
    const lab = document.createElement('label'), inp = document.createElement('input'), out = document.createElement('b');
    inp.type = 'range'; inp.min = info[id].min; inp.max = info[id].max; inp.step = info[id].step; out.className = 'tag';
    lab.append(label + ' ', inp, out); lab.title = info[id].name + ': NRPN ' + id + ', CC ' + info[id].cc;
    sliders[id] = v => { inp.value = v; out.textContent = fmt(v); };
    inp.oninput = () => { sliders[id](+inp.value); nrpn(id, +inp.value); };
    $('casParams').append(lab);
  });
  [[P.POLY, 'casPoly'], [P.HOLD, 'casHold'], [P.ARP, 'casArp']].forEach(([id, el]) => { $(el).onchange = e => nrpn(id, e.target.checked ? 1 : 0); });
  show(0);
}

/* ---------------- keyboard ---------------- */
const KEYMAP = 'awsedftgyhujkolp;';
function buildKeys() {
  const k = $('keys');
  k.innerHTML = '';
  for (let i = 0; i < 25; i++) {
    const n = 12 * (S.octave + 1) + i, black = [1, 3, 6, 8, 10].includes(i % 12);
    const el = document.createElement('div');
    el.className = 'key ' + (black ? 'black' : 'white');
    el.dataset.n = n;
    const plays = black || typeof PlayUI === 'undefined' ? null : PlayUI.label(n);    // keys locked to a scale show their note
    if (plays != null) el.textContent = plays; else if (i % 12 === 0) el.textContent = noteName(n);
    el.addEventListener('pointerdown', e => { el.setPointerCapture(e.pointerId); keyDown(n); });
    el.addEventListener('pointerup', () => keyUp(n));
    el.addEventListener('pointercancel', () => keyUp(n));
    k.appendChild(el);
  }
  $('octLbl').textContent = S.octave;
}
function keyVisual(n, down) { const el = document.querySelector(`.key[data-n="${n}"]`); if (el) el.classList.toggle('down', down); }
function typingTarget(e) { return /INPUT|SELECT|TEXTAREA/.test(e.target.tagName) && !['range', 'checkbox'].includes(e.target.type); }
document.addEventListener('keydown', e => {
  if (typingTarget(e) || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === ' ' && S.tab !== 'editor') { Bus.dispatchEvent(new CustomEvent('transport', { detail: S.tab })); e.preventDefault(); return; }
  const i = KEYMAP.indexOf(e.key.toLowerCase());
  if (i >= 0) { const n = 12 * (S.octave + 1) + i; S.held.set(e.key.toLowerCase(), n); keyDown(n); e.preventDefault(); }
  else if (e.key === 'z') { S.octave = Math.max(0, S.octave - 1); buildKeys(); }
  else if (e.key === 'x') { S.octave = Math.min(8, S.octave + 1); buildKeys(); }
});
document.addEventListener('keyup', e => {
  const k = e.key.toLowerCase();
  if (S.held.has(k)) { keyUp(S.held.get(k)); S.held.delete(k); }
});

/* ---------------- tabs ---------------- */
function showTab(name) {
  S.tab = name;
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === name));
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('on', t.id === 'tab-' + name));
  document.body.dataset.tab = name;
  try { localStorage.setItem('fm1.tab', name); } catch {}
  Bus.dispatchEvent(new CustomEvent('tab', { detail: name }));
}

/* ---------------- wiring ---------------- */
function wire() {
  for (let c = 1; c <= 16; c++) { $('keyCh').add(new Option(c, c - 1)); $('fxCh').add(new Option(c, c - 1)); }
  $('keyCh').value = Engine.ch; $('fxCh').value = S.fxCh;
  $('keyCh').onchange = e => { Engine.panic(); Engine.ch = +e.target.value; Engine.forgetDevice(); partsShow(); };
  $('fxCh').onchange = e => { S.fxCh = +e.target.value; SoftFM1.setFxChannel(S.fxCh); SoftFMX.setFxChannel(S.fxCh); if (Engine.out && Engine.out.isSoft) fxSendAll(); };
  $('connectBtn').onclick = connect;
  Monitor.init();
  $('outSel').onchange = e => { setOut(outputs().get(e.target.value)); fillPorts(); };
  $('inSel').onchange = e => { if (!S.midi) return; if (S.inp) S.inp.onmidimessage = null; S.inp = S.midi.inputs.get(e.target.value); if (S.inp) S.inp.onmidimessage = onMidiIn; };
  $('panicBtn').onclick = panic;
  document.querySelectorAll('.tabs button').forEach(b => b.onclick = () => showTab(b.dataset.tab));

  $('importInput').onchange = e => { importFiles([...e.target.files]); e.target.value = ''; };
  $('loadBundled').onclick = importBundled;
  const dz = $('dropZone');
  ['dragenter', 'dragover'].forEach(t => document.addEventListener(t, e => { e.preventDefault(); dz.classList.add('hot'); }));
  ['dragleave', 'drop'].forEach(t => document.addEventListener(t, e => { e.preventDefault(); if (t === 'drop' || e.target === dz) dz.classList.remove('hot'); }));
  document.addEventListener('drop', e => {
    const files = [...e.dataTransfer.files];
    const mids = files.filter(f => /\.midi?$/i.test(f.name)), syx = files.filter(f => !/\.midi?$/i.test(f.name) && !/\.json$/i.test(f.name));
    if (mids.length) Bus.dispatchEvent(new CustomEvent('midfile', { detail: mids[0] }));
    if (syx.length) importFiles(syx);
  });

  $('search').oninput = renderList; $('bankFilter').onchange = renderList; $('favOnly').onchange = renderList; $('catFilter').onchange = renderList;
  const ul = $('voiceList');
  ul.addEventListener('click', async e => {
    const li = e.target.closest('li[data-i]'); if (!li) return;
    const r = S.filtered[+li.dataset.i];
    if (e.target.classList.contains('pick')) {
      if (e.target.checked) { if (S.picks.size >= 32) { e.target.checked = false; log('A bank holds 32 voices', 'err'); return; } S.picks.add(r.id); }
      else S.picks.delete(r.id);
      $('pickCount').textContent = S.picks.size; return;
    }
    if (e.target.classList.contains('star')) { r.fav = !r.fav; await DB.put([r]); e.target.classList.toggle('on', r.fav); return; }
    if (e.target.classList.contains('add')) { Bus.dispatchEvent(new CustomEvent('addvoice', { detail: r })); return; }
    selectRow(+li.dataset.i);
  });
  ul.addEventListener('dblclick', e => { const li = e.target.closest('li[data-i]'); if (li && !e.target.closest('button,input')) loadRow(+li.dataset.i); });
  ul.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { selectRow(S.sel + 1); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { selectRow(S.sel - 1); e.preventDefault(); }
    else if (e.key === 'Enter') loadRow(S.sel);
  });
  $('pickClear').onclick = () => { S.picks.clear(); renderList(); };
  $('exportBank').onclick = () => {
    const vs = pickedVoices(); if (!vs.length) { log('Pick up to 32 voices first (checkboxes)', 'err'); return; }
    download('fm1-bank.syx', DX7.vmemSysex(vs)); log(`Exported bank of ${vs.length} voice(s)` + (vs.length < 32 ? `, padded with ${32 - vs.length} INIT` : ''));
  };
  $('sendBank').onclick = () => {
    const vs = pickedVoices(); if (!vs.length) { log('Pick up to 32 voices first (checkboxes)', 'err'); return; }
    if (!confirm(`Send a 32-voice bank (${vs.length} picked${vs.length < 32 ? ', rest INIT' : ''}) to the FM-1?\n\nThis may replace a bank of presets on the unit, and the FM-1 cannot send its presets back — make sure you are OK losing the current ones.`)) return;
    if (send(DX7.vmemSysex(vs, Engine.ch))) { Engine.forgetDevice(); log('Bank sent (4104 bytes)', 'ok'); }
  };
  $('deleteBank').onclick = async () => {
    if (!S.filtered.length) return;
    if (!confirm(`Delete ${S.filtered.length} voice(s) currently shown from the library?`)) return;
    await DB.del(S.filtered.map(r => r.id)); S.sel = -1; await refreshLib(); log('Deleted');
  };

  $('voiceName').oninput = e => {
    S.voice.name = DX7.cleanName(e.target.value);
    [...S.voice.name].forEach((c, i) => sendParam(145 + i, c.charCodeAt(0)));
    edited();
  };
  $('algNum').onchange = e => {
    pushUndo(); S.voice.g.ALG = Math.max(0, Math.min(31, (+e.target.value || 1) - 1));
    sendParam(134, S.voice.g.ALG); refreshEditor(); edited();
  };
  $('algSvg').addEventListener('wheel', e => { e.preventDefault(); $('algNum').value = Math.max(1, Math.min(32, S.voice.g.ALG + 1 + (e.deltaY > 0 ? 1 : -1))); $('algNum').onchange({ target: $('algNum') }); });
  $('saveToTarget').onclick = () => { if (S.editTarget) { const t = S.editTarget; setEditTarget(null); t.save(DX7.toVced(S.voice)); } };
  $('sendVoice').onclick = () => { Engine.forgetDevice(); sendVoice(S.voice, true); log('Sent voice ' + S.voice.name.trim() + ' (all parameters)'); };
  $('saveVoice').onclick = async () => { await DB.put([recFromVoice(S.voice, 'My patches')]); await refreshLib(); log('Saved "' + S.voice.name.trim() + '" to My patches', 'ok'); };
  $('exportVoice').onclick = () => download((S.voice.name.trim() || 'voice').replace(/[^\w-]+/g, '_') + '.syx', DX7.vcedSysex(S.voice));
  $('initVoice').onclick = () => { pushUndo(); setVoice(DX7.initVoice()); sendVoice(S.voice, true); };
  $('randomize').onclick = () => { pushUndo(); setVoice(randomVoice($('randStyle').value)); audition(S.voice); };
  $('mutate').onclick = () => { pushUndo(); setVoice(mutateVoice(S.voice, +$('mutAmt').value)); audition(S.voice); };
  $('undo').onclick = () => { if (!S.undo.length) return; setVoice(S.undo.pop()); sendVoice(S.voice, true); };
  const morphReady = () => { $('morph').disabled = !(S.A && S.B); };
  $('setA').onclick = () => { S.A = DX7.clone(S.voice); $('aName').textContent = S.A.name.trim(); morphReady(); };
  $('setB').onclick = () => { S.B = DX7.clone(S.voice); $('bName').textContent = S.B.name.trim(); morphReady(); };
  $('morph').addEventListener('pointerdown', pushUndo);
  $('morph').oninput = e => { setVoice(morphVoice(S.A, S.B, +e.target.value / 1000)); sendVoice(); };
  // Kalimba (kalimba.js): Make puts its voice in the editor; while that voice is still the editor's, the settings reshape it.
  let kl = Kalimba.defaults();
  try { kl = Kalimba.clean(JSON.parse(localStorage.getItem('fm1.kalimba'))); } catch {}
  const klMade = () => S.voice.name.startsWith('KLMB ');
  const klSet = (field, value) => {
    kl = Kalimba.clean({ ...kl, [field]: value });
    try { localStorage.setItem('fm1.kalimba', JSON.stringify(kl)); } catch {}
    if (klMade()) { setVoice(Kalimba.voice(kl)); sendVoice(); }
  };
  Kalimba.MATERIALS.forEach(([id, label]) => $('klMaterial').add(new Option(label, id)));
  Kalimba.RELEASES.forEach(([id, label]) => $('klRelease').add(new Option(label, id)));
  for (const f of ['Material', 'Release']) {
    const el = $('kl' + f), key = f.toLowerCase();
    el.value = kl[key];
    el.onchange = () => { if (klMade()) pushUndo(); klSet(key, el.value); };
  }
  for (const f of ['Hardness', 'Decay', 'Tone', 'Beat', 'Buzz']) {
    const el = $('kl' + f), key = f.toLowerCase(), show = () => { $('kl' + f + 'Lbl').textContent = kl[key]; };
    el.value = kl[key]; show();
    const undo = () => { if (klMade()) pushUndo(); };
    el.addEventListener('pointerdown', undo); el.addEventListener('keydown', undo);
    el.oninput = () => { klSet(key, +el.value); show(); };
  }
  $('klMake').onclick = () => { pushUndo(); setVoice(Kalimba.voice(kl)); audition(S.voice); };
  $('klKeys').onclick = () => PlayUI.set('lock', PlayUI.cfg.lock === 'tine' ? 'off' : 'tine');
  // Organ (organ.js): Make puts the drawbars in the editor; while that voice is still the editor's, the settings reshape
  // it. One FM-1 plays six drawbars; with FMX as the output, engine B takes the ones over six (fmxui.js), when this
  // device fits two engines.
  let org = Organ.defaults();
  try { org = Organ.clean(JSON.parse(localStorage.getItem('fm1.organ'))); } catch {}
  const orMade = () => Organ.made(S.voice);
  const orEngines = () => Engine.out === SoftFMX && typeof FMXUI !== 'undefined' ? Math.min(2, FMXUI.fits()) : 1;
  const orApply = play => {
    const fmx = Engine.out === SoftFMX && typeof FMXUI !== 'undefined', made = Organ.voices(org, orEngines());
    setVoice(made.voices[0]);
    if (fmx) FMXUI.upper(made.voices[1] || null);
    if (play) audition(S.voice); else sendVoice();
    orShow(made);
  };
  const orShow = (made = Organ.voices(org, orEngines())) => {
    org.bars.forEach((v, i) => { $('orBar' + i).value = v; $('orBar' + i + 'Lbl').textContent = v; });
    $('orPerc').value = org.perc; $('orVib').value = org.vib;
    const preset = Organ.PRESETS.find(p => p[1] === org.bars.join(''));
    $('orPreset').value = preset ? preset[1] : '';
    $('orNote').textContent = made.voices.length > 1 ? 'More than six operators: engine B of FMX plays the rest.'
      : made.silent.length ? `One FM-1 has six operators: ${made.silent.map(b => Organ.BARS[b][0]).join(', ')} ${made.silent.length > 1 ? 'are' : 'is'} not heard. FMX as the output plays them all.` : '';
  };
  const orUndo = () => { if (orMade()) pushUndo(); };
  const orSet = change => {
    org = Organ.clean({ ...org, ...change });
    try { localStorage.setItem('fm1.organ', JSON.stringify(org)); } catch {}
    if (orMade()) orApply(false); else orShow();
  };
  Organ.BARS.forEach(([foot], i) => {
    const l = document.createElement('label'), inp = document.createElement('input'), out = document.createElement('b');
    inp.type = 'range'; inp.min = 0; inp.max = 8; inp.id = 'orBar' + i; out.id = 'orBar' + i + 'Lbl'; out.className = 'tag';
    l.append(foot + ' ', inp, out);
    inp.addEventListener('pointerdown', orUndo); inp.addEventListener('keydown', orUndo);
    inp.oninput = () => orSet({ bars: org.bars.map((v, k) => k === i ? +inp.value : v) });
    $('orBars').appendChild(l);
  });
  $('orPreset').add(new Option('—', ''));
  Organ.PRESETS.forEach(([name, bars]) => $('orPreset').add(new Option(`${name} (${bars})`, bars)));
  Organ.PERCS.forEach(([id, label]) => $('orPerc').add(new Option(label, id)));
  Organ.VIBS.forEach(([id, label]) => $('orVib').add(new Option(label, id)));
  $('orPreset').onchange = e => { if (e.target.value) { orUndo(); orSet({ bars: e.target.value }); } };
  $('orPerc').onchange = e => { orUndo(); orSet({ perc: e.target.value }); };
  $('orVib').onchange = e => { orUndo(); orSet({ vib: +e.target.value }); };
  $('orMake').onclick = () => { pushUndo(); orApply(true); };
  orShow();
  // FM-1+VA's knob controllers (Engine.knob), by the laws measured on the unit. Feedback, algorithm and brightness are
  // written to the voice the unit holds, so the editor's voice follows them and the sliders follow the voice. The
  // envelope's four are not the voice's: they belong to an envelope of FM-1+VA's own, which stays on until a preset
  // is selected on the unit.
  const levels = () => S.voice.ops.map(o => o.OL);
  const ENV_KNOBS = { 73: v => (v * 0.008).toFixed(2) + ' s', 75: v => (0.1 + v * 0.008).toFixed(2) + ' s', 70: v => Math.round(10 + v * 0.7) + ' %', 72: v => (0.1 + v * 0.0192).toFixed(2) + ' s' };
  const knobLbl = cc => {
    const v = +$('kn' + cc).value;
    $('kn' + cc + 'Lbl').textContent = cc === 74 ? DX7.brightLevel(v) : cc === 71 ? Math.round(v * 7 / 127) : ENV_KNOBS[cc](Math.round(v * 100 / 127));
  };
  const envShow = () => { $('knEnvLbl').textContent = Engine.envOn ? 'on' : 'off'; $('knEnvOff').disabled = !Engine.envOn; };
  let knobTold = false, knobBusy = false;
  const knob = (cc, v) => {
    if (!Engine.knob(cc, v)) { if (!knobTold) log('The knob controllers are FM-1+VA\'s: choose it under Firmware', 'err'); knobTold = true; return; }
    if (cc === 71) S.voice.g.FB = Math.round(v * 7 / 127);
    else if (cc === 58) S.voice.g.ALG = v >> 2;
    else if (cc === 74) DX7.brighten(S.voice.g.ALG, levels(), v).forEach((l, i) => { S.voice.ops[i].OL = l; });
    else { envShow(); return; }
    knobBusy = cc === 74; setVoice(S.voice); knobBusy = false;
  };
  const knobUndo = () => { if (Engine.firmware === 'va') pushUndo(); };
  for (const cc of [74, 71, 73, 75, 70, 72]) {
    const el = $('kn' + cc);
    knobLbl(cc);
    if (cc === 74 || cc === 71) { el.addEventListener('pointerdown', knobUndo); el.addEventListener('keydown', knobUndo); }
    el.oninput = () => { knobLbl(cc); knob(cc, +el.value); };
  }
  $('kn58').onchange = e => { const a = Math.max(1, Math.min(32, +e.target.value || 1)); e.target.value = a; knobUndo(); knob(58, (a - 1) << 2); };
  // The sliders follow the voice. A slider moves only when it no longer says what the voice has (several of its values
  // are one level), and brightness not while it is what changes the voice: the levels may have stopped at an end.
  knobSync = () => {
    const mean = DX7.brightMean(S.voice.g.ALG, levels());
    if (!knobBusy && mean !== null && DX7.brightLevel(+$('kn74').value) !== mean) $('kn74').value = Math.round(mean * 127 / 99);
    if (Math.round(+$('kn71').value * 7 / 127) !== S.voice.g.FB) $('kn71').value = Math.round(S.voice.g.FB * 127 / 7);
    $('kn58').value = S.voice.g.ALG + 1;
    knobLbl(74); knobLbl(71);
  };
  // Off: FM-1+VA's envelope goes with the preset, and the presets it comes with have none. Selecting one also puts
  // the stored voice and effects in place of what was sent, so the voice and the effects are sent again after it.
  const storedPreset = () => {
    Engine.program(+$('prog').value - 1);
    for (const [cc, v] of [[73, 0], [75, 0], [70, 127], [72, 0]]) { $('kn' + cc).value = v; knobLbl(cc); }
    setTimeout(() => { sendVoice(S.voice, true); Object.entries(fxState).forEach(([n, v]) => cc(+n, v)); }, 80);   // the unit is busy for 45 ms after a program change
    envShow(); unitShow();
  };
  $('knEnvOff').onclick = () => { storedPreset(); log('Envelope off: preset ' + $('prog').value + ' selected again, voice and effects sent again'); };
  envShow(); knobSync();

  // The unit's engine (unit.js): Virtual Analog and 8-Bit by Erase Preset on its working copy, FM by selecting the
  // stored preset again. Its Virtual Analog settings, and the keys of an 8-Bit preset's parts.
  let vaSet = Unit.vaDefaults(), lfoSet = { 76: 35, 77: 0, 78: 0 };
  try { vaSet = Unit.vaClean(JSON.parse(localStorage.getItem('fm1.va'))); } catch {}
  const vaSend = (id, x) => { if (Engine.unit === 'va') send([0xB0 | Engine.ch, Unit.VA.find(s => s.id === id).cc, Unit.vaValue(id, x)]); };
  const vaSendAll = t => {
    Unit.vaAll(vaSet).forEach(([c, v], i) => send([0xB0 | Engine.ch, c, v], t + i * 2));
    Object.entries(lfoSet).forEach(([c, x], i) => send([0xB0 | Engine.ch, +c, Math.round(x * 127 / 99)], t + 40 + i * 2));
  };
  function unitShow() {
    [...$('unitEngine').children].forEach(b => b.classList.toggle('on', b.dataset.e === Engine.unit));
    $('vaPanel').hidden = Engine.unit !== 'va'; $('chipRow').hidden = Engine.unit !== '8bit';
    $('unitNote').textContent = Engine.unit === 'fm' ? '' : 'The unit\'s working preset is a plain ' + (Engine.unit === 'va' ? 'Virtual Analog' : '8-Bit') + ' one. Not stored: FM brings the stored preset back.';
  }
  Bus.addEventListener('output', () => { envShow(); unitShow(); });
  function unitSet(engine) {
    if (engine === 'fm') { if (Engine.unit !== 'fm') { storedPreset(); log('Preset ' + $('prog').value + ' selected again: the unit is on its stored preset, voice and effects sent again'); } return; }
    if (Engine.firmware !== 'va') { log('The other engines are FM-1+VA\'s (Version 96 and later): choose it under Firmware', 'err'); return; }
    if (!Engine.out || Engine.out.isSoft) { log('The Software FM-1 has the FM engine only: Virtual Analog and 8-Bit are on the unit', 'err'); return; }
    Engine.setUnit(engine);
    if (engine === 'va') vaSendAll(Engine.now() + Unit.eraseMs(engine) + 60);
    envShow(); unitShow();
    log('The unit\'s working preset erased to a plain ' + (engine === 'va' ? 'Virtual Analog' : '8-Bit') + ' one (not stored)', 'ok');
  }
  Unit.ENGINES.forEach(([id, label]) => { const b = document.createElement('button'); b.textContent = label; b.dataset.e = id; b.onclick = () => unitSet(id); $('unitEngine').appendChild(b); });
  for (const s of Unit.VA) {
    const l = document.createElement('label'); l.title = `CC ${s.cc}: ${s.hint}`;
    if (s.choices) {
      const sel = document.createElement('select');
      s.choices.forEach((c, i) => sel.add(new Option(c, i)));
      sel.value = vaSet[s.id];
      sel.onchange = () => { vaSet[s.id] = +sel.value; try { localStorage.setItem('fm1.va', JSON.stringify(vaSet)); } catch {} vaSend(s.id, vaSet[s.id]); };
      l.append(s.label + ' ', sel);
    } else {
      const inp = document.createElement('input'), out = document.createElement('b');
      inp.type = 'range'; inp.min = 0; inp.max = 100; inp.value = vaSet[s.id]; out.className = 'tag'; out.textContent = Unit.vaLabel(s.id, vaSet[s.id]);
      inp.oninput = () => { vaSet[s.id] = +inp.value; out.textContent = Unit.vaLabel(s.id, vaSet[s.id]); try { localStorage.setItem('fm1.va', JSON.stringify(vaSet)); } catch {} vaSend(s.id, vaSet[s.id]); };
      l.append(s.label + ' ', inp, out);
    }
    $('vaPanel').appendChild(l);
  }
  for (const [c, label, hint] of [[76, 'LFO speed', 'CC 76: how fast the LFO turns, 0 to 99'], [77, 'LFO pitch', 'CC 77: how far the LFO moves the pitch'], [78, 'LFO delay', 'CC 78: how long after the key the LFO comes in']]) {
    const l = document.createElement('label'), inp = document.createElement('input'), out = document.createElement('b');
    l.title = hint; inp.type = 'range'; inp.min = 0; inp.max = 99; inp.value = lfoSet[c]; out.className = 'tag'; out.textContent = lfoSet[c];
    inp.oninput = () => { lfoSet[c] = +inp.value; out.textContent = inp.value; if (Engine.unit === 'va') send([0xB0 | Engine.ch, c, Math.round(lfoSet[c] * 127 / 99)]); };
    l.append(label + ' ', inp, out); $('vaPanel').appendChild(l);
  }
  const vaAllBtn = document.createElement('button');
  vaAllBtn.textContent = 'Send all'; vaAllBtn.title = 'Every setting shown here, to the unit again';
  vaAllBtn.onclick = () => { if (Engine.unit === 'va') vaSendAll(Engine.now() + 5); };
  $('vaPanel').appendChild(vaAllBtn);
  Unit.PARTS.forEach(([id, label, lo, hi, oct]) => {
    const b = document.createElement('button'); b.textContent = label; b.title = `${Unit.keyName(lo)} to ${Unit.keyName(hi)}`;
    b.onclick = () => { S.octave = oct; buildKeys(); $('chipNote').textContent = `${label}: ${Unit.keyName(lo)} to ${Unit.keyName(hi)}` + (id === 'lead' ? ', an octave lower' : ''); };
    $('chipPart').appendChild(b);
  });
  unitShow();

  // Additive (additive.js): a recipe or a recording as sine partials, six to a voice, and a note struck once for
  // each voice (Engine.layers). The first voice is the editor's; the stack holds the others while it stays.
  let ad = { source: 'saw', voices: 2, release: 'ring' }, adHeard = null, adStack = null;
  try { ad = { ...ad, ...JSON.parse(localStorage.getItem('fm1.additive')) }; } catch {}
  Additive.WAVES.forEach(([id, label]) => $('adSource').add(new Option(label, id)));
  $('adSource').add(new Option('A recording', 'file'));
  for (let n = 1; n <= Additive.MAX_VOICES; n++) $('adVoices').add(new Option(`${n} (${n * Additive.PER_VOICE} partials)`, n));
  const adShow = () => {
    if (ad.source === 'file' && !adHeard) ad.source = 'saw';
    $('adSource').value = ad.source; $('adVoices').value = ad.voices; $('adRelease').value = ad.release;
    $('adSource').querySelector('option[value=file]').disabled = !adHeard;
    const n = Engine.layers ? Engine.layers.length : 1;
    $('adNote').textContent = !Additive.made(S.voice) ? '' : n > 1 ? `A note is struck ${n} times, once for each voice: ${Math.floor(12 / n)} notes at once on an FM-1. The editor shows the first voice.` : 'One voice: the six strongest partials.';
  };
  const adApply = play => {
    const an = ad.source === 'file' && adHeard ? adHeard : Additive.recipe(ad.source, ad.voices * Additive.PER_VOICE);
    const name = ad.source === 'file' ? (adHeard.name || 'REC') : ad.source.toUpperCase();
    const vs = Additive.voices(an, { voices: ad.voices, cents: (dc => typeof dc === 'function' ? dc(69) : dc)(Engine.detuneCents()) || 0.9, name: name.slice(0, 4), release: ad.release });
    adStack = vs.map(v => DX7.toVced(v));
    setVoice(vs[0]);
    if (play) audition(S.voice); else sendVoice();
    adShow();
  };
  const adSet = change => {
    ad = { ...ad, ...change };
    try { localStorage.setItem('fm1.additive', JSON.stringify(ad)); } catch {}
    if (Additive.made(S.voice)) adApply(false); else adShow();
  };
  // The stack is the voices made last, the first of them as the editor has it now; any other voice ends it
  stackSync = () => {
    if (adStack && Additive.made(S.voice)) { adStack[0] = DX7.toVced(S.voice); Engine.layers = adStack.length > 1 ? adStack : null; }
    else { Engine.layers = null; if (!Additive.made(S.voice)) adStack = null; }
    adShow();
  };
  $('adMake').onclick = () => { pushUndo(); adApply(true); };
  $('adSource').onchange = e => adSet({ source: e.target.value });
  $('adVoices').onchange = e => adSet({ voices: +e.target.value });
  $('adRelease').onchange = e => adSet({ release: e.target.value });
  $('adFile').onchange = async e => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)(), buf = await ctx.decodeAudioData(await f.arrayBuffer());
      ctx.close();
      const x = new Float32Array(buf.length);
      for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < x.length; i++) x[i] += d[i] / buf.numberOfChannels; }
      adHeard = Additive.analyse(x.subarray(0, Math.min(x.length, buf.sampleRate * 8)), buf.sampleRate, { count: Additive.MAX_VOICES * Additive.PER_VOICE });
      adHeard.name = f.name.replace(/\.[^.]+$/, '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4) || 'REC';
      pushUndo(); ad.source = 'file'; adSet({});
      if (!Additive.made(S.voice)) adApply(true);
      log(`Additive: ${f.name}, a note at ${adHeard.f0.toFixed(1)} Hz, ${adHeard.partials.length} partials`, 'ok');
    } catch (err) { log('Additive: ' + f.name + ' could not be used (' + (err.message || err) + ')', 'err'); }
  };
  adShow();

  $('fxSendAll').onclick = fxSendAll;
  $('octDown').onclick = () => { S.octave = Math.max(0, S.octave - 1); buildKeys(); };
  $('octUp').onclick = () => { S.octave = Math.min(8, S.octave + 1); buildKeys(); };
  $('vel').oninput = e => { S.vel = +e.target.value; $('velLbl').textContent = S.vel; };
  // firmware profile: Engine behaviour, Software FM-1 profile, master volume availability
  const setFirmware = fw => {
    Engine.firmware = fw; Engine.forgetDevice(); Engine.unit = 'fm'; SoftFM1.setProfile(fw); SoftFMX.setProfile(fw);
    $('fwSel').value = fw; $('knobRow').classList.toggle('dim', fw !== 'va');
    $('unitRow').classList.toggle('dim', fw !== 'va'); unitShow();
    $('masterWrap').classList.toggle('dim', fw !== 'va' && fw !== 'v16' && fw !== 'cas');
    $('fxCcLbl').textContent = fw === 'v16' ? '(CC 70–93 on FX ch)' : fw === 'cz' || fw === 'cas' ? '(not on this firmware)' : '(CC 0–23 on FX ch)';
    $('czRow').hidden = fw !== 'cz'; $('casRow').hidden = fw !== 'cas';
    $('partsRow').hidden = fw !== 'v16';
    $('fm6Rend').hidden = fw !== 'fm6';
    try { localStorage.setItem('fm1.firmware', fw); } catch {}
  };
  buildParts(); buildOtherFirmwares();
  const setRenderer = r => { $('fm6Rend').value = r; SoftFM1.setRenderer(r); SoftFMX.setRenderer(r); try { localStorage.setItem('fm1.fm6renderer', r); } catch {} };
  let rend = 'mark1'; try { rend = localStorage.getItem('fm1.fm6renderer') || 'mark1'; } catch {}
  setRenderer(['mark1', 'opl', 'modern'].includes(rend) ? rend : 'mark1');
  $('fm6Rend').onchange = e => { setRenderer(e.target.value); log('Melodee FM6 renderer: ' + e.target.selectedOptions[0].text); };
  let fw = 'stock'; try { fw = localStorage.getItem('fm1.firmware') || 'stock'; } catch {}
  setFirmware(fw);
  $('fwSel').onchange = e => {
    setFirmware(e.target.value);
    log(e.target.value === 'va' ? 'Firmware: FM-1+VA — voice changes also send CC 76/78 (LFO speed/delay); Volume sends CC 7'
      : e.target.value === 'v16' ? 'Firmware: M-VAVE V16 — effects on CC 70-93, Volume sends CC 7, eight Voices (from the release notes, not measured)'
      : e.target.value === 'cz' ? 'Firmware: fm1-cz — a CZ-101 voice (phase distortion), its own engine ported sample for sample; its tones by program change or CZ SysEx'
      : e.target.value === 'cas' ? 'Firmware: CAS I/O TONE — its quadrature trig engine ported sample for sample; presets by program change, parameters by CC and NRPN'
      : e.target.value === 'fm6' ? 'Firmware: Melodee FM6 — the Software FM-1 plays as its FM6 engine through ' + $('fm6Rend').selectedOptions[0].text + ' (from its source, not measured); to a unit, sent as to M-VAVE V15'
      : 'Firmware: M-VAVE V15');
    if (Engine.out && Engine.out.isSoft) fxSendAll();          // the effects again, on the numbers this firmware reads
  };
  $('master').oninput = e => {
    $('masterLbl').textContent = e.target.value;
    if (Engine.firmware !== 'va' && Engine.firmware !== 'v16' && Engine.firmware !== 'cas') return;   // (CAS: its VOL)
    if (Engine.firmware === 'va' && Engine.ch === S.fxCh) { log('Volume needs Key ch and FX ch to differ (on one channel CC 7 is Reverb Mix)', 'err'); return; }
    send([0xB0 | Engine.ch, 7, +e.target.value]);
  };
  $('progSend').onclick = () => { Engine.program(+$('prog').value - 1); envShow(); unitShow(); log('Program change → preset ' + $('prog').value); };
}

(async function main() {
  wire(); buildEditor(); buildFx(); buildKeys();
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem('fm1.voice')); } catch {}
  setVoice(saved && saved.ops ? saved : DX7.initVoice(), true);
  let tab = 'editor'; try { tab = localStorage.getItem('fm1.tab') || 'editor'; } catch {}
  showTab(tab);
  await DB.open(); await refreshLib();
  if (!S.lib.length) log('Library is empty — drop .syx files, or click "Load built library" if you built one (see the README).');
  Bus.dispatchEvent(new Event('libready'));
  connect();
})();
