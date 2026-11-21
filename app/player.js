// MIDI file player with a playhead. Per-channel voices are switched on the FM-1 with param diffs between
// notes (Engine.hit); channel 10 can be routed to the Drums tab's kit.
// Marching band: with FMX as the output every part plays on its own engine instead, with its own voice, lined up as a
// band in the room and marching (band.js casts it, FMX mode parts routes it, fmxui.js lines it up). Channel 10's
// drums are a part each: bass drum, snare, cymbals. "Marches" are pieces arranged for the band in band.js.
'use strict';
const Player = (() => {
  let song = null, fileName = '';
  const chan = {};          // ch -> { on, voice: {name, vced}|null, kit: bool }
  let activeCh = null;
  const st = { on: false, pos: 0, t0: 0, ni: 0, ci: 0, rate: 1, loopEnd: 0 };
  const ui = {};
  // The band: its parts in marching order (engine 0 first), by part key ('c' + channel, 'd:' + drum); the notes
  // sounding per engine and key, and their note-offs to come (a part's own, not the Engine's: two parts may play the
  // same key, and the same key again lets the first note go).
  // `over`: the voices the mutator gave parts in place of the cast ones, by part key; `block`: the stretch of bars the
  // piece is in, for mutating again every so many.
  const band = { on: false, parts: [], byKey: new Map(), offs: [], last: new Map(), seq: 0, lib: null, over: new Map(), block: 0 };
  const banding = () => band.on && band.parts.length && Engine.out === SoftFMX && FMXUI.cfg.mode === 'parts';
  function bandNote(n, cs, t, gate, vel, trans) {
    const drum = n.ch === 9 && cs.kit, p = band.byKey.get(drum ? 'd:' + Band.drumRole(n.note) : 'c' + n.ch);
    if (!p) return;
    const key = drum ? p.track.note : n.note + (n.ch === 9 ? 0 : trans), e = p.engine;
    if (key < 0 || key > 127) return;
    const k = e * 128 + key, id = ++band.seq;
    if (band.last.has(k)) Engine.send([0x80 | e, key, 0], t);
    band.last.set(k, id);
    Engine.send([0x90 | e, key, vel], t);
    band.offs.push({ t: t + (drum ? Math.min(gate, p.track.gate) : gate), e, key, id });
  }
  function bandOffs(until) {
    band.offs.sort((a, b) => a.t - b.t);
    while (band.offs.length && band.offs[0].t <= until) {
      const o = band.offs.shift(), k = o.e * 128 + o.key;
      if (band.last.get(k) !== o.id) continue;            // the same key was played again since
      band.last.delete(k);
      Engine.send([0x80 | o.e, o.key, 0], o.t);
    }
  }
  function bandSilence() {
    for (const k of band.last.keys()) Engine.send([0x80 | (k >> 7), k & 127, 0]);
    band.last.clear(); band.offs.length = 0;
  }
  // The library to cast from: the one loaded, else the built one's names straight from its file (voices unpacked as
  // they are picked), else none: every part then plays the editor's voice.
  async function bandLibrary() {
    if (S.lib.length) return S.lib;
    if (!band.lib) band.lib = fetch('library/index.json').then(r => r.ok ? r.json() : null).then(j => !j ? [] : j.voices.map(([name, bi, , b64]) => ({ name, bank: j.banks[bi],
      get vced() { return DX7.toVced(DX7.fromVmem(Uint8Array.from(atob(b64), c => c.charCodeAt(0)))); } }))).catch(() => []);
    return band.lib;
  }
  // Cast the song's parts and line the band up: FMX as the output, in parts mode, as many engines as parts, in the room.
  async function lineUp() {
    if (!song || !band.on) return;
    if (Engine.out !== SoftFMX) { $('outSel').value = SoftFMX.id; $('outSel').dispatchEvent(new Event('change')); }
    const all = Band.parts(song, chan, Seq.bandTrack, 99).length;
    let list = Band.cast(Band.parts(song, chan, Seq.bandTrack, FMXUI.capacity()), await bandLibrary());
    if (!band.on) return;
    if (st.on) bandSilence();
    for (const p of list) if (band.over.has(p.key)) p.voice = band.over.get(p.key);
    const engines = FMXUI.lineUp(list.map(p => ({ name: p.name, voice: p.voice ? { name: p.voice.name, vced: Array.from(p.voice.vced), mask: 63 } : null })));
    list = list.slice(0, engines);                       // (the plan had the last word on how many engines)
    list.forEach((p, e) => p.engine = e);
    band.parts = list; band.byKey = new Map(list.map(p => [p.key, p]));
    const out = all - list.length;
    ui.bandInfo.textContent = `${list.length} parts, an engine each` + (out > 0 ? ` (${out} more than this device runs sit out)` : '') +
      (list.some(p => !p.voice) ? '. Load the library for band voices: a part without one plays the editor\'s voice' : '');
    ui.mutator.hidden = false;
    buildChans();
  }
  function setBand(on) {
    band.on = on; ui.band.checked = on;
    if (on) return lineUp();
    if (st.on) bandSilence();
    band.parts = []; band.byKey = new Map(); band.over.clear(); ui.bandInfo.textContent = ''; ui.mutator.hidden = true;
    FMXUI.standDown();
    buildChans();
  }
  // ---- the band's mutator: other voices for the same parts, other seats ----
  const fmxParts = () => band.parts.map(p => ({ name: p.name, voice: p.voice ? { name: p.voice.name, vced: Array.from(p.voice.vced), mask: 63 } : null }));
  function revoice(what) {
    for (const p of band.parts) if (p.voice) band.over.set(p.key, p.voice);
    FMXUI.revoice(fmxParts());
    buildChans();
    if (what) log('Band: ' + what);
  }
  // Every part's voice changed by `amount` (the editor's Mutate), from what it is now. Sounding notes keep their sound.
  function mutateBand(amount, quiet = false) {
    if (!band.parts.length) return;
    for (const p of band.parts) {
      if (!p.voice) continue;
      const v = mutateVoice(DX7.fromVced(Uint8Array.from(p.voice.vced)), amount);
      p.voice = { name: p.voice.name.replace(/\*$/, '').replace(/\s+/g, ' ').trim() + '*', vced: Array.from(DX7.toVced(v)) };
    }
    revoice(quiet ? '' : `every voice mutated by ${amount}%`);
  }
  // Every melodic part another voice of its instrument from the library, no voice twice.
  async function recast() {
    const lib = await bandLibrary(), used = new Set(band.parts.map(p => p.voice && p.voice.id).filter(Boolean));
    for (const p of band.parts) {
      if (p.drum) continue;
      const r = Band.another(lib, p.instrument, used);
      if (r) { used.add(Band.idOf(r)); p.voice = { name: String(r.name).trim(), vced: Array.from(r.vced), id: Band.idOf(r) }; }
    }
    revoice('recast: ' + band.parts.filter(p => !p.drum && p.voice).map(p => `${p.name} ${p.voice.name}`).join(', '));
  }
  // The band as it was cast.
  function resetBand() { band.over.clear(); log('Band: as it was cast'); return lineUp(); }

  const rate = () => +ui.tempo.value / 100;
  const songAt = perf => (perf - st.t0) * st.rate;           // song ms at perf time
  const perfAt = ms => st.t0 + ms / st.rate;

  function seekIndex(ms) {
    st.ni = song.notes.findIndex(n => n.t >= ms); if (st.ni < 0) st.ni = song.notes.length;
    st.ci = song.ctrl.findIndex(c => c.t >= ms); if (st.ci < 0) st.ci = song.ctrl.length;
  }
  const producer = {
    schedule(horizon) {
      if (!song) return;
      const now = Engine.now();
      let guard = 0;
      while (guard++ < 4) {
        const songH = songAt(horizon);
        const trans = +ui.trans.value || 0, velK = +ui.vel.value / 100;
        // controllers (sustain, mod wheel, pitch bend) from included channels (not for a band: they would reach every part)
        while (st.ci < song.ctrl.length && song.ctrl[st.ci].t < songH) {
          const c = song.ctrl[st.ci++], cs = chan[c.ch];
          if (!cs || !cs.on || cs.kit || banding()) continue;
          const t = Math.max(perfAt(c.t), now);
          if (c.kind === 'cc' && (c.a === 64 || c.a === 1)) Engine.send([0xB0 | Engine.ch, c.a, c.b], t);
          else if (c.kind === 'bend' && ui.bend.checked) Engine.send([0xE0 | Engine.ch, c.a, c.b], t);
        }
        while (st.ni < song.notes.length && song.notes[st.ni].t < songH) {
          const n = song.notes[st.ni++], cs = chan[n.ch];
          if (!cs || !cs.on) continue;
          const t = Math.max(perfAt(n.t), now), gate = n.dur / st.rate;
          const vel = Math.max(1, Math.min(127, Math.round(n.vel * velK)));
          if (banding()) { bandNote(n, cs, t, gate, vel, trans); continue; }
          if (cs.kit) {
            const tr = Seq.trackForGm(n.note); if (!tr) continue;
            Engine.hit(Seq.voiceVced(tr.voices[0]), tr.note, vel, t, Math.min(gate, tr.gate));
          } else {
            const note = n.note + trans; if (note < 0 || note > 127) continue;
            Engine.hit(cs.voice ? cs.voice.vced : null, note, vel, t, gate, { tune: true });
          }
        }
        bandOffs(horizon);
        // the mutator, again every so many bars (four beats a bar at the piece's own tempo)
        if (banding() && ui.evolve.checked) {
          const block = Math.floor(Math.max(0, songAt(now)) / (240000 / song.bpm) / Math.max(1, +ui.evolveBars.value || 8));
          if (block !== band.block) { band.block = block; mutateBand(+ui.mutAmt.value, true); }
        }
        // end of song: loop or stop
        if (st.ni >= song.notes.length && songAt(horizon) >= song.duration) {
          if (ui.loop.checked) { st.t0 = perfAt(song.duration); st.ni = 0; st.ci = 0; continue; }
          if (!st.ending) { st.ending = true; setTimeout(() => { if (st.on && st.ending) stop(true); }, Math.max(0, perfAt(song.duration) - now + 50)); }
        }
        break;
      }
    },
  };
  function start() {
    if (!song || st.on) return;
    Bus.dispatchEvent(new CustomEvent('stopall', { detail: 'player' }));
    st.rate = rate(); st.on = true; st.ending = false;
    if (st.pos >= song.duration) st.pos = 0;
    st.t0 = Engine.now() + 60 - st.pos / st.rate;
    // A band starts a piece 12 m up the street, coming this way: its first bars are heard arriving.
    const room = FMXUI.cfg.room;
    if (banding() && st.pos === 0 && FMXRoom.marching(room)) SoftFMX.resetMarch(Math.max(0, room.march.reach - 12));
    FMXUI.tempo(song.bpm * st.rate, st.pos === 0);           // the spin's automation keeps the piece's beat
    band.block = Math.floor(st.pos / (240000 / song.bpm) / Math.max(1, +ui.evolveBars.value || 8));
    seekIndex(st.pos);
    Engine.start(producer);
    ui.play.textContent = '■ Stop'; ui.play.classList.add('on');
    requestAnimationFrame(frame);
  }
  function stop(ended = false) {
    if (!st.on) return;
    st.on = false;
    st.pos = ended ? 0 : Math.max(0, Math.min(song.duration, songAt(Engine.now())));
    Engine.stop(producer);
    bandSilence();
    Engine.send([0xB0 | Engine.ch, 64, 0]);
    if (ui.bend.checked) Engine.send([0xE0 | Engine.ch, 0, 64]);
    ui.play.textContent = '▶ Play'; ui.play.classList.remove('on');
    showPos(st.pos);
  }
  function seek(ms) {
    const was = st.on;
    if (was) stop();
    st.pos = Math.max(0, Math.min(song.duration, ms));
    showPos(st.pos);
    if (was) start();
  }
  const fmt = ms => { const s = Math.max(0, ms / 1000); return Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0'); };
  function showPos(ms) {
    ui.time.textContent = fmt(ms);
    if (!ui.dragging) ui.pos.value = song ? Math.round(ms / song.duration * 1000) : 0;
    drawHead(ms);
  }
  function frame() {
    if (!st.on) return;
    showPos(Math.min(song.duration, songAt(Engine.now())));
    requestAnimationFrame(frame);
  }

  /* ---------- piano roll overview ---------- */
  let rollImg = null;
  const COLORS = ['#f0a23b', '#5cc8c2', '#e5484d', '#8e7dff', '#46a758', '#e879c9', '#ffd166', '#4ea8de', '#c0c0c0', '#ff8c42', '#9bd35a', '#b392f0', '#f7768e', '#7dcfff', '#e0af68', '#bb9af7'];
  function drawRoll() {
    const c = ui.roll, dpr = window.devicePixelRatio || 1;
    rollImg = null;
    if (!c.clientWidth) return;                    // tab hidden; redrawn when the Player tab opens
    c.width = c.clientWidth * dpr; c.height = 120 * dpr;
    const x = c.getContext('2d', { willReadFrequently: true }); x.clearRect(0, 0, c.width, c.height);
    if (!song) return;
    let lo = 127, hi = 0;                              // loop: spreading huge note arrays overflows the stack
    for (const n of song.notes) { if (n.note < lo) lo = n.note; if (n.note > hi) hi = n.note; }
    const W = c.width, H = c.height, span = Math.max(12, hi - lo + 1);
    song.notes.forEach(n => {
      const cs = chan[n.ch];
      x.fillStyle = COLORS[n.ch]; x.globalAlpha = cs && cs.on ? 0.9 : 0.15;
      x.fillRect(n.t / song.duration * W, H - ((n.note - lo + 1) / span) * H, Math.max(1, n.dur / song.duration * W), Math.max(1, H / span));
    });
    x.globalAlpha = 1;
    rollImg = x.getImageData(0, 0, W, H);
  }
  function drawHead(ms) {
    const c = ui.roll; if (!rollImg || !song) return;
    const x = c.getContext('2d', { willReadFrequently: true }); x.putImageData(rollImg, 0, 0);
    const px = ms / song.duration * c.width;
    x.fillStyle = getComputedStyle(document.body).getPropertyValue('--text'); x.fillRect(px - 1, 0, 2, c.height);
  }

  /* ---------- channels ---------- */
  function buildChans() {
    const box = ui.chans; box.innerHTML = '';
    if (!song) return;
    Object.values(song.chans).sort((a, b) => a.ch - b.ch).forEach(info => {
      const ch = info.ch, cs = chan[ch];
      const row = document.createElement('div'); row.className = 'chan' + (activeCh === ch ? ' active' : '');
      row.style.setProperty('--c', COLORS[ch]);
      row.innerHTML = `<label class="chk"><input type="checkbox" class="on"></label>
        <button class="cname" title="Make active (library + adds a voice here)"></button>
        <span class="dim cinfo"></span>
        <span class="cvoice"></span>
        ${ch === 9 ? '<label class="chk" title="Play channel 10 with the Drums tab kit (GM drum map by track role)"><input type="checkbox" class="kit"> Drum kit</label>' : ''}
        <button class="use" title="Use the editor's current voice">editor voice</button><button class="solo" title="Play only this channel">solo</button>`;
      row.querySelector('.on').checked = cs.on;
      row.querySelector('.cname').textContent = `Ch ${ch + 1}` + (info.name ? ' · ' + info.name : '');
      row.querySelector('.cinfo').textContent = `${info.count} notes · ${noteName(info.lo)}–${noteName(info.hi)}` + (info.pc != null ? ` · GM prog ${info.pc + 1}` : '');
      // in a band: which engine (A is the front rank) and which voice each part has; the drums are a part each
      const mine = band.parts.filter(p => p.ch === ch || (ch === 9 && p.drum));
      const cast = p => `${FMX.NAMES[p.engine]} ${p.drum ? p.name + ' ' : ''}${p.voice ? p.voice.name : '(editor voice)'}`;
      row.querySelector('.cvoice').textContent = band.on && band.parts.length ? (mine.length ? '→ ' + mine.map(cast).join(', ') : cs.on ? '→ sits out' : '')
        : cs.kit ? '→ drum kit' : cs.voice ? '→ ' + cs.voice.name : '→ (whatever is loaded)';
      const again = () => { if (band.on) lineUp(); else buildChans(); };
      row.querySelector('.on').onchange = e => { cs.on = e.target.checked; drawRoll(); drawHead(st.pos); if (band.on) lineUp(); };
      row.querySelector('.cname').onclick = () => { activeCh = ch; buildChans(); };
      if (ch === 9) { const k = row.querySelector('.kit'); k.checked = cs.kit; k.onchange = () => { cs.kit = k.checked; again(); }; }
      row.querySelector('.use').onclick = () => { cs.voice = { name: S.voice.name.trim(), vced: DX7.toVced(S.voice) }; cs.kit = false; again(); };
      row.querySelector('.solo').onclick = () => { Object.keys(chan).forEach(k => chan[k].on = +k === ch); buildChans(); drawRoll(); drawHead(st.pos); if (band.on) lineUp(); };
      box.appendChild(row);
    });
  }
  async function openFile(f) {
    try {
      const s = SMF.parse(new Uint8Array(await f.arrayBuffer()));
      if (!s.notes.length) throw new Error('no notes in file');
      openSong(s, f.name);
    } catch (e) { log(`${f.name}: ${e.message}`, 'err'); }
  }
  // A song as SMF.parse gives it (a MIDI file's, or a march of band.js).
  function openSong(s, name) {
    if (st.on) stop();
    song = s; fileName = name; st.pos = 0;
    Object.keys(chan).forEach(k => delete chan[k]);
    Object.values(song.chans).forEach(c => chan[c.ch] = { on: c.ch !== 9 || !!Seq.pattern.tracks.length, voice: null, kit: c.ch === 9 });
    activeCh = +Object.keys(song.chans)[0];
    ui.name.textContent = name;
    ui.info.textContent = `${song.notes.length} notes · ${Object.keys(song.chans).length} channels · ${Math.round(song.bpm)} BPM · ${fmt(song.duration)}`;
    ui.len.textContent = fmt(song.duration);
    [ui.play, ui.rew, ui.pos].forEach(el => el.disabled = false);
    showTab('player');
    band.parts = []; band.byKey = new Map();
    buildChans(); drawRoll(); showPos(0);
    log(`Loaded ${name}: ${ui.info.textContent}`, 'ok');
    if (band.on) lineUp();
  }
  // A march arranged for the band (band.js): opened, and played as a band.
  function openMarch(id) {
    const s = Band.march(id);
    if (!s) return;
    openSong(s, s.title);
    chan[9].on = true;                                   // the drumline marches whatever the Drums tab holds
    return setBand(true);
  }

  function init() {
    Object.assign(ui, { play: $('plPlay'), rew: $('plRew'), loop: $('plLoop'), tempo: $('plTempo'), trans: $('plTrans'), vel: $('plVel'),
      pos: $('plPos'), time: $('plTime'), len: $('plLen'), roll: $('plRoll'), chans: $('plChans'), name: $('midName'), info: $('midInfo'),
      band: $('plBand'), bandInfo: $('plBandInfo'), marches: $('plMarches'), mutator: $('plMutator'), mutAmt: $('plMutAmt'),
      evolve: $('plEvolve'), evolveBars: $('plEvolveBars') });
    const amt = () => { $('plMutLbl').textContent = ui.mutAmt.value + '%'; };
    ui.mutAmt.oninput = amt; amt();
    $('plMutate').onclick = () => mutateBand(+ui.mutAmt.value);
    $('plRecast').onclick = recast;
    $('plSeats').onclick = () => { FMXUI.swapSeats(); log('Band: seats swapped'); };
    $('plBandReset').onclick = resetBand;
    for (const [id, m] of Object.entries(Band.MARCHES)) ui.marches.add(new Option(`${m.name} (${m.by})`, id));
    ui.marches.onchange = () => { const id = ui.marches.value; ui.marches.value = ''; if (id) openMarch(id); };
    ui.band.onchange = () => setBand(ui.band.checked);
    const bendBox = document.createElement('label'); bendBox.className = 'chk'; bendBox.title = 'Pass pitch bend from the file (bends every sounding note on the FM-1)';
    bendBox.innerHTML = '<input type="checkbox"> Pitch bend'; ui.loop.parentElement.after(bendBox); ui.bend = bendBox.querySelector('input');
    $('midInput').onchange = e => { if (e.target.files[0]) openFile(e.target.files[0]); e.target.value = ''; };
    ui.play.onclick = () => st.on ? stop() : start();
    ui.rew.onclick = () => seek(0);
    ui.tempo.oninput = () => {
      $('plTempoLbl').textContent = ui.tempo.value + '%';
      if (st.on) { const cur = songAt(Engine.now()); st.rate = rate(); st.t0 = Engine.now() - cur / st.rate; FMXUI.tempo(song.bpm * st.rate); }
    };
    ui.vel.oninput = () => $('plVelLbl').textContent = ui.vel.value + '%';
    ui.pos.addEventListener('pointerdown', () => ui.dragging = true);
    ui.pos.addEventListener('change', () => { ui.dragging = false; if (song) seek(+ui.pos.value / 1000 * song.duration); });
    ui.pos.addEventListener('input', () => { if (song) { ui.time.textContent = fmt(+ui.pos.value / 1000 * song.duration); drawHead(+ui.pos.value / 1000 * song.duration); } });
    ui.roll.addEventListener('click', e => { if (song) seek(e.offsetX / ui.roll.clientWidth * song.duration); });
    window.addEventListener('resize', () => { drawRoll(); drawHead(st.pos); });
    Bus.addEventListener('midfile', e => openFile(e.detail));
    Bus.addEventListener('tab', e => { if (e.detail === 'player') requestAnimationFrame(() => { drawRoll(); drawHead(st.pos); }); });
    Bus.addEventListener('addvoice', e => {
      if (S.tab !== 'player' || activeCh == null || !chan[activeCh]) return;
      chan[activeCh].voice = { name: e.detail.name.trim(), vced: Array.from(e.detail.vced) }; chan[activeCh].kit = false;
      if (band.on) lineUp(); else buildChans();
      log(`Ch ${activeCh + 1} → ${e.detail.name.trim()}`);
    });
    Bus.addEventListener('transport', e => { if (e.detail === 'player' && song) st.on ? stop() : start(); });
    Bus.addEventListener('stopall', e => { if (e.detail !== 'player') stop(); });
  }
  init();
  return { openFile, openSong, openMarch, setBand, mutateBand, recast, resetBand, start, stop, get band() { return band; } };
})();
