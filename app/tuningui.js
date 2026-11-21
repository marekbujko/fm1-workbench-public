// The Tuning tab: pick, make, edit, load and export a scale, see how each of its notes reaches the FM-1, and hear it.
// The scale it holds is what the keyboard and the MIDI player's melodic channels play in (engine.js, tuning.js).
'use strict';
const TuningUI = (() => {
  const C4 = 261.6255653005986;
  // name, lines: the scale as Scala lines; rootKey/rootHz: where its 1/1 sits; kbm/tun: the text of a loaded
  // keyboard mapping or .tun table (either replaces the root); id: the built-in it came from, '' for 12 equal (off)
  const blank = () => ({ id: '', name: '', lines: [], rootKey: 60, rootHz: C4, kbm: null, tun: null, fine: true });
  let st = blank(), tuning = null, ticked = new Set(), timer = null;
  const save = () => { try { localStorage.setItem('fm1.tuningState', JSON.stringify(st)); } catch {} };
  const sign = (x, d = 1) => (x > 0 ? '+' : '') + x.toFixed(d);
  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };

  // The tuning the state describes, or null when it is off. Throws with a readable message on a bad scale.
  function make() {
    if (st.tun) return Tuning.fromTable(st.name, Tuning.parseTun(st.tun));
    if (!st.lines.length) return null;
    const cents = st.lines.map((l, i) => { try { return Tuning.interval(l); } catch (e) { throw new Error('line ' + (i + 1) + ': ' + e.message); } });
    if (!(cents[cents.length - 1] > 0)) throw new Error('the last line is the interval the scale repeats at: it must be above 1/1');
    return Tuning.fromScale(st.name || 'Custom scale', cents, st.kbm ? Tuning.parseKbm(st.kbm) : Tuning.rootMap(st.rootKey, st.rootHz, cents.length));
  }
  function apply(quiet) {
    let error = '';
    try { tuning = make(); } catch (e) { tuning = null; error = e.message; }
    Engine.setTuning(tuning); Engine.fine = st.fine;
    $('tuError').textContent = error;
    save(); fill(); table(); ruler(); note();
    if (!quiet && tuning) log('Tuning: ' + tuning.name);
  }

  // ---- the controls follow the state ----
  function fill() {
    $('tuSel').value = Tuning.BUILT_IN[st.id] || st.id === '' ? st.id : 'custom';
    $('tuName').value = st.name;
    if (document.activeElement !== $('tuLines')) $('tuLines').value = st.lines.join('\n');
    $('tuLines').disabled = !!st.tun;
    $('tuRootKey').value = st.rootKey; $('tuRootName').textContent = noteName(st.rootKey);
    if (document.activeElement !== $('tuRootHz')) $('tuRootHz').value = +st.rootHz.toFixed(3);
    $('tuRootKey').disabled = $('tuRootHz').disabled = $('tuRootReset').disabled = !!(st.kbm || st.tun);
    $('tuMapNote').textContent = st.tun ? 'A .tun file is a table of 128 pitches: it has no scale to edit and no root to move.'
      : st.kbm ? 'This scale came with a keyboard mapping (.kbm), which decides the keys and the reference pitch.' : '';
    $('tuFine').checked = st.fine;
    $('tuExport').disabled = !st.lines.length;
    $('tuPlay').disabled = $('tuChord').disabled = !tuning;
  }
  // The keys of one period from the root: what each plays, how far that is from the 12 equal notes, what the FM-1 gets.
  function keys() {
    if (!tuning) return [];
    const kbm = st.kbm ? Tuning.parseKbm(st.kbm) : null;
    const from = st.tun ? 60 : kbm ? kbm.middle : st.rootKey, n = st.tun ? 12 : kbm && kbm.size ? kbm.size : st.lines.length;
    return Array.from({ length: Math.min(n, 127 - from) + 1 }, (_, i) => from + i);
  }
  function table() {
    const body = $('tuTable').tBodies[0];
    body.textContent = '';
    $('tuTableWrap').hidden = !tuning;
    if (!tuning) return;
    const list = keys(), base = tuning.pitch(list.find(k => tuning.pitch(k) != null));
    let prev = null;
    for (const [i, k] of list.entries()) {
      const p = tuning.pitch(k), tr = el('tr');
      const box = el('input', { type: 'checkbox', checked: ticked.has(k), disabled: p == null, title: 'In the chord' });
      box.onchange = () => { box.checked ? ticked.add(k) : ticked.delete(k); };
      const playBtn = el('button', { textContent: '▶', title: 'Hear this note', disabled: p == null });
      playBtn.onclick = () => { Engine.note(k, S.vel, Engine.now() + 2, 700, true); note(); };
      const plain = !st.kbm && !st.tun;
      const written = !plain ? '' : i === 0 ? '1/1' : st.lines[i - 1].trim().split(/\s+/)[0];
      if (p == null) tr.append(el('td', {}, box), el('td', {}, playBtn), el('td', { textContent: noteName(k) }), el('td', { textContent: 'silent', colSpan: 5, className: 'dim' }));
      else {
        const near = Math.round(p), plan = Engine.plan(k);
        tr.append(el('td', {}, box), el('td', {}, playBtn), el('td', { textContent: noteName(k) }), el('td', { textContent: written }),
          el('td', { textContent: ((p - base) * 100).toFixed(1) }), el('td', { textContent: prev == null ? '' : ((p - prev) * 100).toFixed(1) }),
          el('td', { textContent: near >= 0 && near <= 127 ? noteName(near) + ' ' + sign((p - near) * 100) : '' }),
          el('td', { textContent: plan ? `${noteName(plan.key)}  EG ${sign(plan.peg, 0)}  detune ${sign(plan.detune, 0)}  (${Math.abs(plan.err).toFixed(1)} off)` : 'out of range' }));
        prev = p;
      }
      body.append(tr);
    }
  }
  // One period as a line: the scale's notes above, the 12 equal notes below.
  function ruler() {
    const c = $('tuRuler'), g = c.getContext('2d');
    c.width = c.clientWidth || 600; c.height = 46;
    g.clearRect(0, 0, c.width, c.height);
    if (!tuning) return;
    const css = getComputedStyle(document.body), col = v => css.getPropertyValue(v).trim();
    const list = keys().filter(k => tuning.pitch(k) != null), base = tuning.pitch(list[0]), span = Math.max(1, tuning.pitch(list[list.length - 1]) - base);
    const x = semis => 8 + (c.width - 16) * semis / span;
    g.fillStyle = col('--dim'); g.font = '10px sans-serif';
    for (let s = 0; s <= span + 1e-6; s++) { g.fillRect(x(s), 28, 1, 8); }
    g.fillText('12 equal', 8, 45);
    g.fillStyle = col('--accent');
    for (const k of list) g.fillRect(x(tuning.pitch(k) - base) - 1, 4, 2, 22);
  }
  // The line under the on-screen keyboard: what the last tuned note was sent as.
  function note() {
    const last = Engine.lastTuned, out = $('tuningInfo');
    $('tuningRow').hidden = !tuning;
    if (!tuning) return;
    out.textContent = tuning.name + (last ? `  ·  last note: ${noteName(last.key)}, pitch EG ${sign(last.peg, 0)}, detune ${sign(last.detune, 0)}, ` +
      `${sign((last.pitch - Math.round(last.pitch)) * 100)} cents from ${noteName(Math.max(0, Math.min(127, Math.round(last.pitch))))} (${Math.abs(last.err).toFixed(1)} off)` : '');
  }

  // ---- actions ----
  const built = id => { const t = Tuning.BUILT_IN[id](); st = { ...st, id, name: t.name, lines: [...t.lines], kbm: null, tun: null }; ticked.clear(); apply(); };
  function play(chord) {
    clearTimeout(timer);
    const list = keys().filter(k => tuning.pitch(k) != null), t0 = Engine.now() + 5;
    if (chord) {
      const pick = list.filter(k => ticked.has(k));
      if (pick.length < 2) { log('Tick two or more notes in the table to hear them as a chord.'); return; }
      pick.forEach((k, i) => Engine.note(k, S.vel, t0 + i * 2, 1600, true));
    } else list.forEach((k, i) => Engine.note(k, S.vel, t0 + i * 260, 230, true));
    timer = setTimeout(note, 60);
  }
  async function load(fileList) {
    const files = await Promise.all([...fileList].map(async f => ({ name: f.name, text: await f.text() })));
    if (!files.length) return;
    const by = ext => files.find(f => f.name.toLowerCase().endsWith(ext)), title = f => f.name.replace(/\.[^.]+$/, '');
    const scl = by('.scl'), kbm = by('.kbm'), tun = by('.tun');
    try {
      if (scl) {
        const parsed = Tuning.parseScl(scl.text);
        if (kbm) Tuning.parseKbm(kbm.text);
        st = { ...st, id: 'custom', name: title(scl) + (kbm ? ' + ' + title(kbm) : ''), lines: parsed.lines, kbm: kbm ? kbm.text : null, tun: null };
      } else if (tun) { Tuning.parseTun(tun.text); st = { ...st, id: 'custom', name: title(tun), lines: [], kbm: null, tun: tun.text }; }
      else throw new Error('pick a .scl scale (optionally with its .kbm mapping) or a .tun file');
      ticked.clear(); apply();
    } catch (e) { log('Tuning: ' + e.message, 'err'); }
  }

  function init() {
    const sel = $('tuSel');
    sel.append(el('option', { value: '', textContent: '12 equal (off)' }), el('option', { value: 'custom', textContent: 'Custom / loaded' }));
    for (const id of Object.keys(Tuning.BUILT_IN)) sel.append(el('option', { value: id, textContent: Tuning.BUILT_IN[id]().name }));
    sel.onchange = () => {
      if (sel.value === '') { st = { ...blank(), fine: st.fine }; ticked.clear(); apply(); log('Tuning: 12 equal'); }
      else if (sel.value === 'custom') { st.id = 'custom'; apply(); }
      else built(sel.value);
    };
    $('tuFile').onchange = e => { load(e.target.files); e.target.value = ''; };
    $('tuExport').onclick = () => download((st.name || 'scale').replace(/[^\w .+\-\[\]]/g, '_') + '.scl', Tuning.formatScl(st.name || 'Custom scale', st.lines), 'text/plain');
    $('tuFine').onchange = e => { st.fine = e.target.checked; apply(true); };
    $('tuName').oninput = e => { st.name = e.target.value; if (st.id !== '') st.id = 'custom'; apply(true); };
    $('tuLines').oninput = e => {
      st.lines = e.target.value.split('\n').map(l => l.trim()).filter(Boolean); st.id = 'custom'; st.kbm = null;
      if (!st.name) st.name = 'Custom scale';
      apply(true);
    };
    $('tuRootKey').onchange = e => { st.rootKey = Math.max(0, Math.min(127, parseInt(e.target.value, 10) || 60)); apply(true); };
    $('tuRootHz').onchange = e => { const v = Number(e.target.value); if (v >= 8 && v <= 12600) st.rootHz = v; apply(true); };
    $('tuRootReset').onclick = () => { st.rootHz = 440 * 2 ** ((st.rootKey - 69) / 12); apply(true); };
    $('tuMake').onclick = () => {
      const steps = parseInt($('tuSteps').value, 10);
      try {
        const span = Tuning.interval($('tuSpan').value.trim() || '2/1');
        if (!(steps >= 1 && steps <= 200) || !(span > 0)) throw new Error('give 1 to 200 steps and an interval above 1/1');
        const t = Tuning.equal(steps, span);
        st = { ...st, id: 'custom', name: t.name, lines: [...t.lines], kbm: null, tun: null }; ticked.clear(); apply();
      } catch (e) { log('Tuning: ' + e.message, 'err'); }
    };
    $('tuPlay').onclick = () => play(false);
    $('tuChord').onclick = () => play(true);
    // The room for the detune depends on the voice in the editor, so the table is made again when the tab opens.
    Bus.addEventListener('tab', e => { if (e.detail === 'tuning') { table(); ruler(); } });
    window.addEventListener('resize', () => { if (S.tab === 'tuning') ruler(); });
    try { st = { ...blank(), ...JSON.parse(localStorage.getItem('fm1.tuningState') || '{}') }; } catch {}
    apply(true);
  }
  init();
  return { note, refresh: table };
})();
