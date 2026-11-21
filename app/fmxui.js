// The FMX controls, shown under Play while the output is FMX (SoftFMX in softsynth.js; routing in fmx.js).
// How much this device renders is measured once (FMX.measure and FMXRoom.measure, about 75 ms, the first time FMX is
// chosen) and kept for this browser on this device; "Measure again" times it anew.
// Stage Room shows the room from above: drag the engines and the microphones about, or arrange them; the curve under
// it is what the paths do to a note every engine plays (the comb filtering), worked out from the same paths the
// worklet renders (FMXRoom.trace).
'use strict';
const FMXUI = (() => {
  const load = k => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };
  const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  const cores = () => navigator.hardwareConcurrency || 0;
  const sig = () => cores() + '|' + navigator.userAgent;
  let cfg = FMX.sanitize(load('fm1.fmx'));
  const saved = load('fm1.fmx.voices');
  const own = Array.from({ length: FMX.MAX }, (_, e) => e > 0 && Array.isArray(saved) ? FMX.sanitizeVoice(saved[e]) : null);
  let bench = null;
  const on = () => Engine.out === SoftFMX;

  function measured(again = false) {
    if (!again && !bench) {
      const b = load('fm1.fmx.bench');
      if (b && b.sig === sig() && b.nsNote > 0 && b.nsEngine > 0 && b.nsPath > 0 && b.nsTap > 0) bench = b;
    }
    if (again || !bench) { bench = { ...FMX.measure(FM1Core), nsPath: FMXRoom.measure(), nsTap: FMXMix.measureClean(), sig: sig() }; store('fm1.fmx.bench', bench); }
    return bench;
  }
  const plan = () => FMX.plan(measured(), SoftFMX.sampleRate(), cores(), cfg.auto ? 0 : cfg.count, FMX.roomPaths(cfg.room), cfg.clean);
  // How many engines fit with the settings in force (1 when two do not: the organ then keeps to six drawbars).
  const fits = () => plan().max;

  // Push the settings to the engines. When that changes which engines follow the editor, its voice is sent again.
  // In the room, engines in an arrangement are arranged again for a new count.
  function push(resend = false) {
    const p = plan(), r = cfg.room;
    if (p.engines !== cfg.count) { cfg.count = p.engines; cfg.splits = FMX.defaultSplits(p.engines); }
    if (r.layout !== 'custom' && r.n !== cfg.count) { r.pos = FMX.arrange(r, r.layout, cfg.count, cfg.spread); r.n = cfg.count; }
    store('fm1.fmx', cfg);
    if ((SoftFMX.configure(cfg, p) || resend) && on()) { Engine.forgetDevice(); sendVoice(S.voice, true); }
    return p;
  }
  const el = (tag, cls, text, title) => {
    const x = document.createElement(tag);
    if (cls) x.className = cls;
    if (text != null) x.textContent = text;
    if (title) x.title = title;
    return x;
  };
  function control(text, title, input, tag) {
    const l = el('label', '', text + ' ', title);
    l.append(input);
    if (tag) l.append(' ', tag);
    return l;
  }
  function number(min, max, value, set) {
    const i = el('input'); i.type = 'number'; i.min = min; i.max = max; i.value = value;
    i.onchange = () => { set(Math.max(min, Math.min(max, parseInt(i.value, 10) || 0))); show(); };
    return i;
  }

  function show() {
    const vis = on();
    $('fmxPanel').hidden = !vis;
    $('fmxOffer').hidden = vis;
    if (!vis) { stopMoving(); return; }
    const p = push(), n = p.engines, own_ = !FMX.shared(cfg.mode), r = cfg.room;
    $('fmxMode').value = cfg.mode;
    const cs = $('fmxCount');
    cs.innerHTML = '';
    cs.add(new Option('Auto (' + p.auto + ')', 'auto'));
    for (let k = Math.min(2, p.max); k <= p.max; k++) cs.add(new Option(String(k), String(k)));   // 1 only when two do not fit
    cs.value = cfg.auto ? 'auto' : String(n);
    $('fmxStage').value = r.on ? 'room' : 'stereo';
    $('fmxSpreadWrap').hidden = r.on;
    $('fmxSpread').value = Math.round(cfg.spread * 100); $('fmxSpreadLbl').textContent = Math.round(cfg.spread * 100) + '%';
    $('fmxDetune').value = cfg.detune; $('fmxDetuneLbl').textContent = cfg.detune + ' cents';
    $('fmxDetuneWrap').hidden = $('fmxLagWrap').hidden = cfg.mode !== 'unison';
    $('fmxLag').value = cfg.lag; $('fmxLagLbl').textContent = cfg.lag ? cfg.lag + ' ms' : 'none';
    $('fmxClean').value = String(cfg.clean);
    $('fmxStackWrap').hidden = cfg.mode !== 'unison'; $('fmxTiltWrap').hidden = cfg.mode !== 'unison' || cfg.stack === 'off';
    $('fmxStack').value = cfg.stack; $('fmxTilt').value = Math.round(cfg.tilt * 100); $('fmxTiltLbl').textContent = Math.round(cfg.tilt * 100) + '%';
    const pct = bench.nsNote * SoftFMX.sampleRate() / 1e7, paths = FMX.roomPaths(r);
    const roomPct = paths * bench.nsPath * SoftFMX.sampleRate() / 1e7, f = x => x < 1 ? x.toFixed(2) : x.toFixed(1);
    const heavy = [cfg.clean > 1 && 'Clean', paths && 'the room'].filter(Boolean);   // what costs engines besides the notes
    $('fmxDevice').textContent = `This device: one FM note takes ${f(pct * cfg.clean)}% of the audio thread` + (cfg.clean > 1 ? ` (${cfg.clean} staggered FM-1s an engine)` : '') +
      (paths ? `, and each engine's ${paths} path${paths > 1 ? 's' : ''} through the room ${f(roomPct)}%` : '') + (p.max > 1 ? `, so up to ${p.max} engines ` +
      `(Auto: ${p.auto}, a four-note chord each). Playing ${n} engines, ${p.notes} notes at once in all.`
      : `, so not even two engines fit: FMX plays one, and every mode sounds as one Software FM-1` +
        (heavy.length ? ` (${heavy.join(' and ')} cost${heavy.length > 1 ? '' : 's'} engines: without ${heavy.length > 1 ? 'them' : 'it'}, more may fit)` : '') + `. ${p.notes} note${p.notes > 1 ? 's' : ''} at once.`);
    const opt = [...$('outSel').options].find(o => o.value === SoftFMX.id);
    if (opt) opt.textContent = SoftFMX.name;
    showRoom();

    const box = $('fmxEngines');
    box.innerHTML = '';
    box.hidden = cfg.mode === 'rotate';
    for (let e = 0; e < n && cfg.mode !== 'rotate'; e++) {
      const row = el('div', 'row wrap'), E = FMX.NAMES[e];
      row.append(el('span', 'eng', E));
      if (cfg.mode === 'parts') {                        // a piece's parts (the Player's marching band): read-only here
        const p = SoftFMX.parts[e];
        row.append(el('b', 'tag voice', p ? `${p.name}: ${p.voice ? p.voice.name : 'editor voice'}` : 'no part',
          p ? `Engine ${E} plays the part "${p.name}" of the piece in the Player` + (p.voice ? ` with ${p.voice.name}` : ` with the editor's voice (no voice of its own)`) +
            '. Change its voice in the Player: make its channel active, then + in the library'
            : `No part of a piece is on engine ${E}: it plays the editor's voice for notes on MIDI channel ${e + 1}`));
      } else if (own_) {
        row.append(el('b', 'tag voice', e === 0 ? 'editor' : own[e] ? own[e].name : 'follows A',
          e === 0 ? 'Engine A plays the voice in the editor' : own[e] ? `Engine ${E} keeps its own voice` : `Engine ${E} plays the editor's voice until it is given its own`));
        if (e > 0) {
          const set = el('button', '', '= editor voice', `Give engine ${E} the voice now in the editor. The editor, the library and the keyboard go on working on A.`);
          set.onclick = () => setOwn(e);
          row.append(set);
          if (own[e]) {
            const back = el('button', '', 'follow A', `Engine ${E} plays the editor's voice again`);
            back.onclick = () => setOwn(e, null);
            row.append(back);
          }
        }
      }
      row.append(control('Oct', `Engine ${E}'s register, in octaves`, number(-3, 3, cfg.octaves[e], v => cfg.octaves[e] = v)));
      if (own_) {
        const lv = el('input'); lv.type = 'range'; lv.min = 0; lv.max = 100; lv.value = Math.round(cfg.levels[e] * 100);
        const tag = el('b', 'tag', lv.value + '%');
        lv.oninput = () => { cfg.levels[e] = +lv.value / 100; tag.textContent = lv.value + '%'; push(); drawRoom(); };
        row.append(control('Level', `Engine ${E}'s level`, lv, tag));
      }
      if (cfg.mode === 'split' && e > 0) {
        const tag = el('b', 'tag', noteName(cfg.splits[e]));
        row.append(control('From', `The lowest key engine ${E} plays (as played, before any transpose); the engine with the highest start at or below a key plays it`,
          number(0, 127, cfg.splits[e], v => cfg.splits[e] = v), tag));
      }
      box.append(row);
    }
  }
  // Give engine e the editor's voice (the editor goes on working on A), or with null have it follow the editor again.
  function setOwn(e, voice = { name: S.voice.name.trim() || 'voice', vced: Array.from(DX7.toVced(S.voice)), mask: DX7.opMaskValue(S.voice.on) }) {
    own[e] = voice;
    store('fm1.fmx.voices', own);
    SoftFMX.setOwn(e, voice);
    if (!voice && on()) { Engine.forgetDevice(); sendVoice(S.voice, true); }
    show();
    log(voice ? `FMX: engine ${FMX.NAMES[e]} now plays "${voice.name}"` : `FMX: engine ${FMX.NAMES[e]} follows the editor`);
  }

  // A voice that is two (organ.js: the drawbars over six): FMX becomes two layered engines and B plays the second.
  // With none, B gives a voice of that kind back and follows the editor again.
  function upper(voice) {
    if (!voice) { if (own[1] && own[1].name.startsWith('ORG ')) setOwn(1, null); return; }
    if (cfg.mode !== 'layer' || cfg.auto || cfg.count !== 2) { cfg.mode = 'layer'; cfg.auto = false; cfg.count = 2; push(true); }
    setOwn(1, { name: voice.name.trim(), vced: Array.from(DX7.toVced(voice)), mask: 63 });
  }

  // ---- the Player's marching band (player.js, band.js) ----
  // How many engines a band can have here: as many as this device runs standing in the room and marching.
  function capacity() {
    const r = cfg.room, as = { ...r, on: true, march: { ...r.march, mode: FMXRoom.marching(r) ? r.march.mode : 'both' } };
    return FMX.plan(measured(), SoftFMX.sampleRate(), cores(), FMX.MAX, FMX.roomPaths(as), cfg.clean).max;
  }
  // Line the band up: each engine one part ({ name, voice: { name, vced, mask } | null }), engine A in the front rank,
  // in the room, and marching (up and down a 30 m street at 1.5 m/s unless a march is already on). Returns the
  // engines in use.
  let before = null;                                    // what the band took over from: the mode and the count
  function lineUp(parts) {
    if (cfg.mode !== 'parts') before = { mode: cfg.mode, auto: cfg.auto, count: cfg.count };
    cfg.mode = 'parts'; cfg.auto = false; cfg.count = Math.max(2, Math.min(FMX.MAX, parts.length));
    const r = cfg.room, was = FMXRoom.marching(r);
    r.on = true; r.spin = 0;                             // a band marches in step: no spin, its front rank leading
    if (!was) r.march = { mode: 'both', speed: 1.5, reach: 30 };   // at marching pace, unless a march was already on
    r.layout = 'band'; r.pos = FMX.arrange(r, 'band', cfg.count, cfg.spread); r.n = cfg.count;
    SoftFMX.setParts(parts);
    SoftFMX.resetTurn();
    if (!was) SoftFMX.resetMarch();
    pick = 0;
    show();
    log(`FMX: a band of ${parts.length}: ` + parts.map((p, e) => `${FMX.NAMES[e]} ${p.name}${p.voice ? ' (' + p.voice.name + ')' : ''}`).join(', '));
    return cfg.count;
  }
  // The parts' voices again (the Player's mutator changed them): no one moves.
  function revoice(parts) { SoftFMX.setParts(parts); show(); }
  // Shuffle who stands where in the formation.
  function swapSeats() {
    const r = cfg.room, n = cfg.count, seats = r.pos.slice(0, n);
    for (let i = n - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [seats[i], seats[j]] = [seats[j], seats[i]]; }
    seats.forEach((p, e) => r.pos[e] = p);
    r.layout = 'custom';
    push(); showRoom();
  }
  // The Player's beats a minute, for the spin's automation; `start`: a piece starts, and the automation with it.
  function tempo(bpm, start = false) {
    const a = cfg.room.auto, b = Math.max(20, Math.min(400, bpm || 120));
    if (Math.abs(a.bpm - b) > 0.01) { a.bpm = b; if (on()) { push(); showRoom(); } }
    if (start && a.mode !== 'off' && on()) SoftFMX.resetAuto();
  }
  // The band is dismissed: FMX is as it was before it lined up (the room and the march stay).
  function standDown() {
    if (cfg.mode === 'parts' && before) Object.assign(cfg, before);
    before = null;
    SoftFMX.setParts([]);
    show();
  }

  // ---- the room ----
  let pick = 0;                                         // the engine picked on the plan (-1: the microphones)
  let drag = null, frame = 0, moving = 0, respAt = 0;
  const css = v => getComputedStyle(document.body).getPropertyValue(v).trim();
  const marching = () => FMXRoom.marching(cfg.room);
  // How far the arrangement has turned (radians) and how far along the street the march is (m), as heard `back`
  // seconds ago: what the worklet last said, carried on at the speeds set.
  function motion(back = 0) {
    const r = cfg.room, dt = (SoftFMX.phaseAt == null ? 0 : Math.min(0.2, Math.max(0, performance.now() - SoftFMX.phaseAt) / 1000)) - back;
    const phase = (SoftFMX.phase || 0) + (SoftFMX.turnRate || 0) * dt;
    const gone = (SoftFMX.travelled || 0) + (marching() ? r.march.speed * dt : 0);
    return { phase, along: marching() ? FMXRoom.marchAt(r.march.mode, r.march.reach, gone) : null,
      dir: marching() ? FMXRoom.marchDir(r.march.mode, r.march.reach, gone) : 1 };
  }
  // Where engine e stands and where it aims: [x, y, aim x, aim y].
  const where = (e, m = motion()) => FMXRoom.place(cfg.room, e, cfg.count, m.phase, m.along, m.dir);
  const turning = () => { const r = cfg.room; return !!(r.spin || r.auto.mode !== 'off' || Math.abs(SoftFMX.turnRate || 0) > 1e-3 || marching()); };
  const speedOf = x => 0.5 * Math.pow(80, x / 100), sliderOf = v => Math.round(100 * Math.log(v / 0.5) / Math.log(80));
  const pace = v => v <= 2 ? 'marching' : v <= 7 ? 'running' : v <= 15 ? 'cycling' : v <= 30 ? 'a car in town' : 'a fast car';

  // Canvas geometry: metres <-> CSS pixels; y is drawn upwards (the front at the top). A room is drawn to scale and
  // centred; a street is squeezed along its length to fit, its width drawn across the canvas.
  function view(cv) {
    const r = cfg.room, W = cv.clientWidth, H = cv.clientHeight, m = 14;
    if (marching()) {
      const span = 2 * r.march.reach + 8, x0 = r.listener[0] - span / 2, kx = (W - 2 * m) / span, ky = (H - 2 * m - 14) / r.d;
      return { W, H, kx, ky, street: true, X: x => m + kx * (x - x0), Y: y => H - m - ky * y, x: px => x0 + (px - m) / kx, y: py => (H - m - py) / ky };
    }
    const k = Math.min((W - 2 * m) / r.w, (H - 2 * m) / r.d), ox = (W - k * r.w) / 2, oy = (H - k * r.d) / 2;
    return { W, H, kx: k, ky: k, street: false, X: x => ox + k * x, Y: y => H - oy - k * y, x: px => (px - ox) / k, y: py => (H - oy - py) / k };
  }
  function canvas(cv, h) {
    const dpr = window.devicePixelRatio || 1;
    if (h) cv.style.height = h + 'px';
    const W = cv.clientWidth, H = cv.clientHeight;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    return g;
  }

  function showRoom() {
    const r = cfg.room, street = marching();
    $('fmxRoom').hidden = !r.on;
    if (!r.on) { stopMoving(); return; }
    $('fmxMics').value = r.mics; $('fmxOrder').value = String(r.order);
    $('fmxW').value = r.w; $('fmxD').value = r.d;
    $('fmxSizeLbl').textContent = street ? 'Street' : 'Room'; $('fmxWBox').hidden = street;
    $('fmxRefl').value = Math.round(r.refl * 100); $('fmxReflLbl').textContent = Math.round(r.refl * 100) + '%';
    $('fmxDamp').value = Math.round(r.damp * 100); $('fmxDampLbl').textContent = Math.round(r.damp * 100) + '%';
    $('fmxSpin').value = Math.round(r.spin * 60); $('fmxSpinLbl').textContent = Math.round(r.spin * 60) + ' rpm';
    $('fmxAbout').value = r.about;
    $('fmxInertia').value = Math.round(r.inertia * 10); $('fmxInertiaLbl').textContent = r.inertia ? r.inertia.toFixed(1) + ' s' : 'none';
    $('fmxAuto').value = r.auto.mode; $('fmxAutoWrap').hidden = r.auto.mode === 'off';
    $('fmxAutoAngle').value = r.auto.angle; $('fmxAutoEvery').value = r.auto.every;
    $('fmxAutoLbl').textContent = `${(r.auto.every * 60 / r.auto.bpm).toFixed(1)} s at ${Math.round(r.auto.bpm)} a minute`;
    $('fmxBeam').value = r.beam; $('fmxAim').value = r.aim; $('fmxAimWrap').hidden = r.beam === 'omni';
    $('fmxDoppler').value = Math.round(r.doppler * 100); $('fmxDopplerLbl').textContent = Math.round(r.doppler * 100) + '%';
    $('fmxDistance').value = Math.round(r.distance * 100); $('fmxDistanceLbl').textContent = Math.round(r.distance * 100) + '%';
    $('fmxMarch').value = r.march.mode;
    $('fmxSpeedWrap').hidden = $('fmxReachWrap').hidden = !street;
    $('fmxSpeed').value = sliderOf(r.march.speed);
    $('fmxSpeedLbl').textContent = `${r.march.speed < 10 ? r.march.speed.toFixed(1) : Math.round(r.march.speed)} m/s, ${pace(r.march.speed)}`;
    $('fmxReach').value = r.march.reach;
    for (const b of $('fmxArrange').children) b.classList.toggle('on', b.dataset.how === r.layout);
    if (pick >= cfg.count) pick = 0;
    drawRoom();
    if (turning()) startMoving(); else stopMoving();
  }
  function startMoving() { if (!moving) moving = requestAnimationFrame(movingFrame); }
  function stopMoving() { if (moving) cancelAnimationFrame(moving); moving = 0; }
  function movingFrame() {
    moving = 0;
    if (!on() || !cfg.room.on || !turning()) return;
    drawRoom(performance.now() - respAt < 100);          // the curve and the readout ten times a second is plenty
    moving = requestAnimationFrame(movingFrame);
  }
  const later = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; drawRoom(); }); };

  // How engine e is heard now: distance, how fast it comes nearer (m/s, from where it was 50 ms ago), the Doppler
  // shift (cents, at the Doppler depth) and its level (dB, 0 = 2 m away, still and aimed at you: the distance at its
  // depth, (1 - v/c)^-2, and what its beam sends this way).
  function heard(e, P) {
    const room = cfg.room, [lx, ly] = room.listener, was = where(e, motion(0.05)), r = Math.hypot(P[e][0] - lx, P[e][1] - ly);
    const v = (Math.hypot(was[0] - lx, was[1] - ly) - r) / 0.05, M = v / FMXRoom.C, rate = 1 + room.doppler * M / (1 - M);   // how fast the delay line is read
    const sent = FMXRoom.beam(room.beam, r > 1e-6 ? (P[e][2] * (lx - P[e][0]) + P[e][3] * (ly - P[e][1])) / r : 1);
    return { r, v, sent, cents: 1200 * Math.log2(Math.max(0.01, rate)), db: 20 * Math.log10(Math.pow(FMXRoom.R_REF / Math.max(FMXRoom.R_MIN, r), room.distance) * rate * rate * sent) };
  }

  function drawRoom(planOnly = false) {
    const r = cfg.room;
    if (!r.on || $('fmxRoom').hidden) return;
    const cv = $('fmxPlan'), w = cv.clientWidth || 300, street = marching();
    const g = canvas(cv, street ? 170 : Math.round(Math.max(150, Math.min(360, w * r.d / r.w + 28)))), v = view(cv);
    const col = { line: css('--line'), dim: css('--dim'), text: css('--text'), a: css('--accent'), b: css('--accent2'), bg: css('--panel') };
    const [lx, ly] = r.listener, n = cfg.count, now = motion(), P = Array.from({ length: n }, (_, e) => where(e, now));
    const x0 = street ? v.x(0) : 0, x1 = street ? v.x(v.W) : r.w;
    g.fillStyle = col.bg; g.fillRect(v.X(x0), v.Y(r.d), v.kx * (x1 - x0), v.ky * r.d);
    g.strokeStyle = col.line; g.lineWidth = 1; g.beginPath();
    g.fillStyle = col.dim; g.font = '10px system-ui, sans-serif';
    if (street) {                                       // the street: every 10 m along it, the house fronts its sides
      g.textBaseline = 'top'; g.textAlign = 'center';
      for (let m = -Math.floor(r.march.reach / 10) * 10; m <= r.march.reach; m += 10) {
        g.moveTo(v.X(lx + m) + 0.5, v.Y(0)); g.lineTo(v.X(lx + m) + 0.5, v.Y(r.d));
        if (m % 20 === 0) g.fillText(m ? Math.abs(m) + ' m' : '0', v.X(lx + m), v.Y(0) + 3);
      }
      g.stroke(); g.textAlign = 'start';
      g.strokeStyle = col.dim; g.lineWidth = 1 + 3 * r.refl; g.beginPath();
      for (const y of [0, r.d]) { g.moveTo(v.X(x0), v.Y(y)); g.lineTo(v.X(x1), v.Y(y)); }
      g.stroke();
      g.textBaseline = 'bottom';
      g.fillText(`street ${r.d} m wide, ${r.march.reach} m each way · not to scale along it`, v.X(x0) + 2, v.Y(r.d) - 2);
    } else {                                            // the room, a metre grid and the scale
      for (let x = 1; x < r.w; x++) { g.moveTo(v.X(x) + 0.5, v.Y(0)); g.lineTo(v.X(x) + 0.5, v.Y(r.d)); }
      for (let y = 1; y < r.d; y++) { g.moveTo(v.X(0), v.Y(y) + 0.5); g.lineTo(v.X(r.w), v.Y(y) + 0.5); }
      g.stroke();
      g.strokeStyle = col.dim; g.lineWidth = 1 + 2 * r.refl; g.strokeRect(v.X(0), v.Y(r.d), v.kx * r.w, v.ky * r.d);
      g.textBaseline = 'top';
      g.fillText(`${r.w} × ${r.d} m · grid 1 m · front ↑`, v.X(0) + 4, v.Y(r.d) + 3);
    }
    // the picked engine's paths: direct, and one bounce off each wall (the image's line to the listener meets the wall)
    if (pick >= 0 && pick < n) {
      const [sx, sy] = P[pick];
      g.strokeStyle = col.a; g.globalAlpha = 0.45; g.setLineDash([3, 3]); g.lineWidth = 1;
      const walls = street ? [[sx, -sy], [sx, 2 * r.d - sy]] : [[-sx, sy], [2 * r.w - sx, sy], [sx, -sy], [sx, 2 * r.d - sy]];
      if (r.order >= 1) for (const [ix, iy] of walls) {
        const t = ix !== sx ? ((ix < 0 ? 0 : r.w) - lx) / (ix - lx) : ((iy < 0 ? 0 : r.d) - ly) / (iy - ly);
        const wx = lx + t * (ix - lx), wy = ly + t * (iy - ly);
        g.beginPath(); g.moveTo(v.X(sx), v.Y(sy)); g.lineTo(v.X(wx), v.Y(wy)); g.lineTo(v.X(lx), v.Y(ly)); g.stroke();
      }
      g.setLineDash([]); g.globalAlpha = 0.8;
      g.beginPath(); g.moveTo(v.X(sx), v.Y(sy)); g.lineTo(v.X(lx), v.Y(ly)); g.stroke();
      g.globalAlpha = 1;
    }
    // the microphones: a head with each capsule's direction
    const mic = FMXRoom.MICS[r.mics], hx = v.X(lx), hy = v.Y(ly);
    g.strokeStyle = pick < 0 ? col.a : col.text; g.fillStyle = col.bg; g.lineWidth = pick < 0 ? 2 : 1.5;
    g.beginPath(); g.arc(hx, hy, 8, 0, 2 * Math.PI); g.fill(); g.stroke();
    g.beginPath(); g.moveTo(hx - 4, hy - 7); g.lineTo(hx, hy - 13); g.lineTo(hx + 4, hy - 7); g.stroke();
    for (const s of mic.mono ? [0] : [-1, 1]) {
      const a = s * mic.angle * Math.PI / 180, mx = hx + s * Math.max(3, mic.spacing / 2 * v.kx);
      g.beginPath(); g.moveTo(mx, hy); g.lineTo(mx + 12 * Math.sin(a), hy - 12 * Math.cos(a)); g.stroke();
    }
    // the engines: small FM-1s, the picked one highlighted (and, moving, how its pitch is heard now)
    const bw = street ? 16 : 22, bh = street ? 11 : 14;
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `600 ${street ? 9 : 10}px system-ui, sans-serif`;
    for (let e = n - 1; e >= -1; e--) {
      const k = e < 0 ? pick : e;
      if (e >= 0 && e === pick) continue;                // drawn last, on top
      if (k < 0 || k >= n) continue;
      const x = v.X(P[k][0]), y = v.Y(P[k][1]), sel = k === pick;
      g.fillStyle = sel ? col.a : col.b; g.globalAlpha = sel ? 1 : 0.85;
      if (street && !sel) {                              // a band down a squeezed street: dots, only the picked one named
        g.beginPath(); g.arc(x, y, 3.5, 0, 2 * Math.PI); g.fill(); g.globalAlpha = 1;
        if (r.beam !== 'omni') {
          const ax = P[k][2] * v.kx, ay = -P[k][3] * v.ky, h = Math.hypot(ax, ay) || 1;
          g.strokeStyle = col.b; g.lineWidth = 1.5; g.beginPath(); g.moveTo(x, y); g.lineTo(x + ax / h * 9, y + ay / h * 9); g.stroke();
        }
        continue;
      }
      g.beginPath(); g.roundRect ? g.roundRect(x - bw / 2, y - bh / 2, bw, bh, 3) : g.rect(x - bw / 2, y - bh / 2, bw, bh); g.fill();
      g.globalAlpha = 1; g.fillStyle = col.bg; g.fillText(FMX.NAMES[k], x, y + 0.5);
      if (r.beam !== 'omni') {                           // where it aims (as drawn: a street is squeezed along its length)
        const ax = P[k][2] * v.kx, ay = -P[k][3] * v.ky, h = Math.hypot(ax, ay) || 1;
        g.strokeStyle = sel ? col.a : col.b; g.lineWidth = 2;
        g.beginPath(); g.moveTo(x + ax / h * bh / 2, y + ay / h * bh / 2); g.lineTo(x + ax / h * (bh / 2 + 9), y + ay / h * (bh / 2 + 9)); g.stroke();
      }
      if (sel && (street || turning())) {
        const h = heard(k, P), c = Math.round(h.cents);
        g.fillStyle = col.a; g.fillText(`${c > 0 ? '+' : ''}${c} ¢`, x, y - bh / 2 - 7);
      }
    }
    g.textAlign = 'start';
    if (!planOnly) { respAt = performance.now(); drawResponse(P); }
  }

  // What the paths do to a note: every engine playing it (unison, layer), or the picked engine alone (split and rotate
  // give each note one engine). 0 dB is one engine 2 m away, straight ahead of an omni.
  const HZ = Array.from({ length: 180 }, (_, i) => 40 * Math.pow(16000 / 40, i / 179));
  function drawResponse(P) {
    const r = cfg.room, n = cfg.count, sr = SoftFMX.sampleRate(), all = cfg.mode === 'unison' || cfg.mode === 'layer';
    const gains = FMX.placement(cfg).map(p => p.gain), count = FMXRoom.paths(r.order, marching()), size = FMXRoom.STRIDE * count;
    const who = all ? Array.from({ length: n }, (_, e) => e) : [Math.max(0, pick)];
    const traced = who.map(e => {
      const L = new Float32Array(size), R = new Float32Array(size);
      return [L, FMXRoom.trace(r, P[e][0], P[e][1], gains[e], sr, L, R, null, false, [P[e][2], P[e][3]])];
    });
    const resp = FMXRoom.response(traced, count, HZ, sr, FMXRoom.dampCoef(r.damp, sr));
    const cv = $('fmxResp'), g = canvas(cv), W = cv.clientWidth, H = cv.clientHeight, top = 18, bot = -36;
    const X = f => 28 + (W - 34) * Math.log(f / 40) / Math.log(16000 / 40), Y = db => 6 + (H - 20) * (top - db) / (top - bot);
    g.strokeStyle = css('--line'); g.fillStyle = css('--dim'); g.font = '10px system-ui, sans-serif'; g.lineWidth = 1;
    g.textBaseline = 'middle'; g.beginPath();
    for (const db of [12, 0, -12, -24]) { g.moveTo(28, Y(db) + 0.5); g.lineTo(W - 6, Y(db) + 0.5); g.fillText((db > 0 ? '+' : '') + db, 2, Y(db)); }
    g.textBaseline = 'bottom';
    for (const [f, t] of [[100, '100'], [1000, '1k'], [10000, '10k']]) { g.moveTo(X(f) + 0.5, 6); g.lineTo(X(f) + 0.5, H - 14); g.fillText(t, X(f) - 6, H - 1); }
    g.stroke();
    const mono = FMXRoom.MICS[r.mics].mono;
    [[resp[0], css('--accent'), mono ? 'L = R' : 'L'], ...(mono ? [] : [[resp[1], css('--accent2'), 'R']])].forEach(([m, c, name], s) => {
      g.strokeStyle = c; g.lineWidth = 1.5; g.beginPath();
      HZ.forEach((f, i) => { const y = Y(Math.max(bot, Math.min(top, 20 * Math.log10(m[i] + 1e-9)))); i ? g.lineTo(X(f), y) : g.moveTo(X(f), y); });
      g.stroke(); g.fillStyle = c; g.fillText(name, W - 40 + 20 * s, 16);
    });
    $('fmxRoomInfo').textContent = roomInfo(P, all);
  }
  // A line about the picked engine (or the microphones): how far, how late; moving, its Doppler shift and level; still,
  // where its sound and engine A's cancel.
  function roomInfo(P, all) {
    const r = cfg.room, [lx, ly] = r.listener, C = FMXRoom.C, ms = d => (d / C * 1000).toFixed(1);
    const head = all ? 'The curve: every engine playing the same note (no detune). ' : `The curve: engine ${FMX.NAMES[Math.max(0, pick)]} alone (one engine a note). `;
    if (pick < 0 || pick >= P.length) return head + `The microphones: ${FMXRoom.MICS[r.mics].name}.`;
    const dist = e => Math.hypot(P[e][0] - lx, P[e][1] - ly), d = dist(pick), E = FMX.NAMES[pick];
    let s = head + `${E}: ${d.toFixed(d < 10 ? 2 : 1)} m away, heard ${ms(d)} ms after it plays`;
    const beamed = r.beam !== 'omni' ? `; its ${FMXRoom.BEAMS[r.beam].name.toLowerCase().split(' (')[0]} beam sends ${(20 * Math.log10(heard(pick, P).sent)).toFixed(1)} dB your way` : '';
    if (turning()) {
      const h = heard(pick, P), c = h.cents;
      const way = Math.abs(h.v) < 0.05 ? 'passing' : h.v > 0 ? `coming at ${h.v.toFixed(1)} m/s` : `going at ${(-h.v).toFixed(1)} m/s`;
      return s + `; ${way}: pitch ${c >= 0 ? '+' : '−'}${Math.abs(c).toFixed(1)} cents (Doppler${r.doppler !== 1 ? ' at ' + Math.round(r.doppler * 100) + '%' : ''}), level ${h.db.toFixed(1)} dB${beamed}.`;
    }
    s += beamed;
    if (pick > 0 && all) {
      const dd = Math.abs(d - dist(0)), t = dd / C;
      if (dd < 0.005) s += '; as far as A: in phase with it.';
      else {
        const notches = [1, 3, 5].map(k => k / (2 * t)).filter(f => f < 20000).map(f => f < 1000 ? Math.round(f) + ' Hz' : (f / 1000).toFixed(1) + ' kHz');
        s += `; ${dd.toFixed(2)} m ${d > dist(0) ? 'farther' : 'nearer'} than A (${(t * 1000).toFixed(2)} ms), so with A alone it would cancel at ${notches.join(', ')}…`;
      }
    } else s += '.';
    return s;
  }

  // Dragging: the nearest engine (or the microphones) within reach of the pointer follows it. While the arrangement
  // spins, what is dragged is where the engine stands unturned. On a march the engines are only picked (Arrange sets
  // the band's formation) and the microphones move across the street.
  function hit(v, px, py) {
    let best = -2, bd = 18;
    for (let e = 0; e < cfg.count; e++) {
      const [x, y] = where(e), dd = Math.hypot(v.X(x) - px, v.Y(y) - py);
      if (dd < bd) { bd = dd; best = e; }
    }
    if (Math.hypot(v.X(cfg.room.listener[0]) - px, v.Y(cfg.room.listener[1]) - py) < Math.min(bd, 16)) best = -1;
    return best;
  }
  function moveTo(who, x, y) {
    const r = cfg.room, fit = (p, size) => +Math.max(0.1, Math.min(size - 0.1, p)).toFixed(2);
    if (who < 0) r.listener = [marching() ? r.listener[0] : fit(x, r.w), fit(y, r.d)];
    else if (marching()) return;
    else {
      const a = -motion().phase;
      if (a && r.about !== 'spot') {                    // undo the turn about what it turns about
        const [cx, cy] = r.about === 'mics' ? r.listener : FMXRoom.centre(r.pos, cfg.count), c = Math.cos(a), s = Math.sin(a);
        [x, y] = [cx + c * (x - cx) - s * (y - cy), cy + s * (x - cx) + c * (y - cy)];
      }
      r.pos[who] = [fit(x, r.w), fit(y, r.d)];
      r.layout = 'custom';
    }
    push(); later();
  }
  function initPlan() {
    const cv = $('fmxPlan');
    cv.addEventListener('pointerdown', ev => {
      const v = view(cv), b = cv.getBoundingClientRect(), who = hit(v, ev.clientX - b.left, ev.clientY - b.top);
      if (who === -2) return;
      pick = who; drag = { id: ev.pointerId };
      cv.setPointerCapture(ev.pointerId); cv.classList.add('dragging');
      if (!marching() || who < 0) for (const b of $('fmxArrange').children) b.classList.toggle('on', false);
      drawRoom();
    });
    cv.addEventListener('pointermove', ev => {
      if (!drag || drag.id !== ev.pointerId) return;
      const v = view(cv), b = cv.getBoundingClientRect();
      moveTo(pick, v.x(ev.clientX - b.left), v.y(ev.clientY - b.top));
    });
    const end = ev => { if (drag && drag.id === ev.pointerId) { drag = null; cv.classList.remove('dragging'); showRoom(); } };
    cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
    cv.addEventListener('keydown', ev => {                // N picks the next engine (then the microphones), the arrows move it
      const step = ev.shiftKey ? 0.5 : 0.1, d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[ev.key];
      if (ev.key === 'n' || ev.key === 'N') { pick = pick + 1 >= cfg.count ? -1 : pick + 1; drawRoom(); ev.preventDefault(); return; }
      if (!d) return;
      ev.preventDefault();
      const [x, y] = pick < 0 ? cfg.room.listener : where(pick);
      moveTo(pick, x + d[0], y + d[1]);
      showRoom();
    });
    const arr = $('fmxArrange');
    for (const [how, text] of Object.entries(FMX.ARRANGE)) {
      const b = el('button', '', text, {
        arc: 'A stage in front of the microphones, 3 m away (as wide as Spread)',
        line: 'A row from wall to wall, 3 m in front: the middle ones nearer than the ends, so their sound arrives first',
        circle: 'Round the microphones, 2.5 m away',
        stack: 'All in one place: the same note adds up in phase. Drag one away to hear the phase change',
        scatter: 'Anywhere in front of the microphones',
        band: 'A marching block 4 m in front: ranks of two to four across, 1.5 m apart. With March it walks down the street',
      }[how]);
      b.dataset.how = how;
      b.onclick = () => {
        const r = cfg.room;
        r.layout = how; r.pos = FMX.arrange(r, how, cfg.count, cfg.spread); r.n = cfg.count;
        if (how === 'scatter') r.layout = 'custom';      // scattered once: arranging again for a new count would move them all
        SoftFMX.resetTurn();
        push(); showRoom(); log('FMX room: ' + text);
      };
      arr.append(b);
    }
    window.addEventListener('resize', later);
  }
  function initRoom() {
    // `all`: the change costs CPU (paths), so the plan and its line are shown again too
    const r = () => cfg.room, set = (f, all) => ev => { f(ev.target); if (all) show(); else { push(); showRoom(); } };
    for (const [id, m] of Object.entries(FMXRoom.MICS)) $('fmxMics').add(new Option(m.name, id));
    for (const [id, text] of Object.entries(FMXRoom.MARCH)) $('fmxMarch').add(new Option(text, id));
    $('fmxStage').onchange = e => { r().on = e.target.value === 'room'; show(); log('FMX: ' + (r().on ? 'in a room' : 'in stereo')); };
    $('fmxMics').onchange = set(t => r().mics = t.value, true);
    $('fmxOrder').onchange = set(t => r().order = +t.value, true);
    const size = (key, t) => {
      const v = Math.max(2, Math.min(30, parseFloat(t.value) || r()[key])), room = r();
      room[key] = v;
      const fit = (p, s) => +Math.max(0.1, Math.min(s - 0.1, p)).toFixed(2);   // a smaller room brings everyone inside
      room.listener = [fit(room.listener[0], room.w), fit(room.listener[1], room.d)];
      room.pos = room.pos.map(([x, y]) => [fit(x, room.w), fit(y, room.d)]);
    };
    $('fmxW').onchange = set(t => size('w', t));
    $('fmxD').onchange = set(t => size('d', t));
    $('fmxRefl').oninput = set(t => r().refl = +t.value / 100);
    $('fmxDamp').oninput = set(t => r().damp = +t.value / 100);
    for (const [id, name] of Object.entries(FMXRoom.ABOUT)) $('fmxAbout').add(new Option(name, id));
    for (const [id, name] of Object.entries(FMXRoom.AUTOS)) $('fmxAuto').add(new Option(name, id));
    for (const [id, b] of Object.entries(FMXRoom.BEAMS)) $('fmxBeam').add(new Option(b.name, id));
    for (const [id, name] of Object.entries(FMXRoom.AIMS)) $('fmxAim').add(new Option(name, id));
    $('fmxAbout').onchange = set(t => { r().about = t.value; SoftFMX.resetTurn(); });
    $('fmxInertia').oninput = set(t => r().inertia = +t.value / 10);
    $('fmxAuto').onchange = set(t => {
      const a = r().auto;
      a.mode = t.value;
      if (a.mode === 'wheel' && a.angle === 45) a.angle = 90;              // a wheel is a quarter turn, a sway an eighth either
      if (a.mode === 'sway' && a.angle === 90) a.angle = 45;               // way, unless the angle was set to something else
      SoftFMX.resetTurn();
      log('FMX room: spin ' + FMXRoom.AUTOS[a.mode].toLowerCase());
    });
    $('fmxAutoAngle').onchange = set(t => r().auto.angle = Math.max(-360, Math.min(360, parseFloat(t.value) || 0)));
    $('fmxAutoEvery').onchange = set(t => r().auto.every = Math.max(1, Math.min(64, parseFloat(t.value) || 8)));
    $('fmxBeam').onchange = set(t => r().beam = t.value);
    $('fmxAim').onchange = set(t => r().aim = t.value);
    $('fmxDoppler').oninput = set(t => r().doppler = +t.value / 100);
    $('fmxDistance').oninput = set(t => r().distance = +t.value / 100);
    $('fmxSpin').oninput = set(t => {
      const room = r(), spin = +t.value / 60;
      if (!spin && room.spin && !room.inertia && room.auto.mode === 'off') {   // stopped at once: they stay where the turn has taken them
        const turn = motion().phase;
        const at = Array.from({ length: cfg.count }, (_, e) => FMXRoom.place(room, e, cfg.count, turn).slice(0, 2).map(v => +v.toFixed(2)));
        at.forEach((p, e) => room.pos[e] = p);
        if (room.layout !== 'custom') room.layout = 'custom';
        SoftFMX.resetTurn();
      }
      room.spin = spin;
    });
    // March: from the far end of the street; the default stage (Arc) marches as a band, any other formation as it is
    $('fmxMarch').onchange = set(t => {
      const room = r(), was = marching();
      room.march.mode = t.value;
      if (!was && marching() && room.layout === 'arc') {
        room.layout = 'band'; room.pos = FMX.arrange(room, 'band', cfg.count, cfg.spread); room.n = cfg.count;
      }
      SoftFMX.resetMarch();
      log('FMX room: march ' + FMXRoom.MARCH[t.value].toLowerCase());
    }, true);
    $('fmxSpeed').oninput = set(t => r().march.speed = +speedOf(+t.value).toFixed(2));
    $('fmxReach').onchange = set(t => { r().march.reach = Math.max(10, Math.min(FMXRoom.MAX_REACH, parseFloat(t.value) || 50)); SoftFMX.resetMarch(); });
    initPlan();
  }

  function init() {
    const sel = $('fmxMode');
    for (const [id, text] of Object.entries(FMX.MODES)) sel.add(new Option(text, id));
    sel.onchange = () => { cfg.mode = sel.value; show(); log('FMX: ' + FMX.MODES[cfg.mode]); };
    $('fmxCount').onchange = e => {
      cfg.auto = e.target.value === 'auto';
      if (!cfg.auto) { cfg.count = +e.target.value; cfg.splits = FMX.defaultSplits(cfg.count); }
      show();
    };
    $('fmxSpread').oninput = e => { cfg.spread = +e.target.value / 100; $('fmxSpreadLbl').textContent = e.target.value + '%'; push(); };
    $('fmxDetune').oninput = e => { cfg.detune = +e.target.value; $('fmxDetuneLbl').textContent = e.target.value + ' cents'; push(); };
    for (const [id, name] of Object.entries(FMX.STACKS)) $('fmxStack').add(new Option(name, id));
    $('fmxStack').onchange = e => {
      cfg.stack = e.target.value; show();
      const h = FMX.partials(cfg);
      log('FMX: ' + (cfg.stack === 'off' ? 'no stack' : `stack of ${FMX.STACKS[cfg.stack].toLowerCase()}: ` + h.map((x, i) => `${FMX.NAMES[i]} ×${+x.toFixed(2)}`).join(', ')));
    };
    $('fmxTilt').oninput = e => { cfg.tilt = +e.target.value / 100; $('fmxTiltLbl').textContent = e.target.value + '%'; push(); };
    $('fmxLag').oninput = e => { cfg.lag = +e.target.value; $('fmxLagLbl').textContent = cfg.lag ? cfg.lag + ' ms' : 'none'; push(); };
    $('fmxClean').onchange = e => { cfg.clean = +e.target.value; show(); log('FMX: ' + (cfg.clean > 1 ? `clean, each engine ${cfg.clean} FM-1s on staggered clocks` : 'one FM-1 an engine')); };
    $('fmxMeasure').onclick = () => { measured(true); show(); log('FMX: ' + $('fmxDevice').textContent); };
    $('fmxUse').onclick = () => { $('outSel').value = SoftFMX.id; $('outSel').dispatchEvent(new Event('change')); };
    initRoom();
    own.forEach((v, e) => { if (v) SoftFMX.setOwn(e, v); });
    show();
  }
  init();
  return { show, capacity, fits, lineUp, standDown, revoice, swapSeats, tempo, upper, get cfg() { return cfg; } };
})();
