// Software FM-1 as a MIDI output: selecting it as "Out" makes Engine.out = SoftFM1, and everything the app would send
// the hardware (notes, param diffs, voice/bank dumps) plays through fm1-synth.js in an AudioWorklet instead.
// Timestamps (performance.now ms) map onto the audio clock, so the Engine runs in 'timestamp' mode for sample-accurate
// timing. The offset is set once per start/resume and only re-synced if the clocks drift apart, never per message:
// a re-sync between a voice diff and its note could reorder them.
//
// SoftFMX is the same thing with several engines in one AudioWorklet (FMXMix): fmx.js decides which engine gets what,
// and fmxui.js how many engines this device can run. An output that is not selected suspends its audio, so it costs
// nothing while another one plays.
'use strict';
function makeSoftOutput(id, name, multi) {
  const S = { id, name, isSoft: true, isFMX: multi, ctx: null, node: null, pending: [], starting: null, active: false,
    volume: 0.8, offset: 0, margin: 0.03, checkedAt: 0, fxCh: 1, profile: 'stock', renderer: 'mark1', v16: null };
  const sync = () => { S.offset = S.ctx.currentTime - performance.now() / 1000; S.checkedAt = performance.now(); };
  const post = msg => S.node.port.postMessage(msg);
  S.start = () => {
    S.active = true;
    if (S.starting) { S.resume(); return S.starting; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return Promise.reject(new Error('Web Audio is not available'));
    S.ctx = new AC({ latencyHint: 'interactive' });
    S.starting = (async () => {
      for (const m of ['cz.js', 'cas.js', 'fm1-synth.js']) await S.ctx.audioWorklet.addModule(m);   // (other firmwares' engines first)
      S.node = new AudioWorkletNode(S.ctx, multi ? 'fmx' : 'fm1', { numberOfInputs: 0, outputChannelCount: [2] });
      S.node.connect(S.ctx.destination);
      post({ volume: S.volume, fxCh: S.fxCh, profile: S.profile, renderer: S.renderer, ...(S.v16 ? { v16: S.v16 } : {}) });
      if (multi) {
        S.node.port.onmessage = e => {
          if (e.data.phase == null || e.data.epoch !== S.epoch) return;      // (one sent before the turn was reset)
          const dt = S.phaseT == null ? 0 : e.data.at - S.phaseT;           // on the worklet's clock: messages come in bursts
          let d = e.data.phase - S.phase;
          d -= 2 * Math.PI * Math.round(d / (2 * Math.PI));                  // the steady spin's angle wraps round
          if (dt > 0.001 && dt < 0.5) S.turnRate = d / dt;
          S.phase = e.data.phase; S.travelled = e.data.travelled || 0; S.phaseT = e.data.at; S.phaseAt = performance.now();
        };
        S.apply(true);
      }
      sync();
      S.pending.splice(0).forEach(([routed, t]) => deliver(routed, t));
    })();
    return S.starting;
  };
  S.resume = () => {
    if (S.active && S.ctx && S.ctx.state !== 'running') S.ctx.resume().then(() => { if (S.node) sync(); });
  };
  S.sleep = () => { S.active = false; if (S.ctx && S.ctx.state === 'running') S.ctx.suspend(); };
  function deliver(routed, t) {
    const now = performance.now();
    if (now - S.checkedAt > 5000) {                       // clocks drift slowly: re-sync only when clearly off
      S.checkedAt = now;
      if (Math.abs(S.ctx.currentTime - now / 1000 - S.offset) > 0.02) sync();
    }
    const ct = Math.max(S.offset + (t && t > now ? t : now) / 1000 + S.margin, S.ctx.currentTime + 0.005);
    // (FMX: an engine may lag the first one, fmx.js lags: everything it gets that much later, so a note still comes
    // after the parameters of its voice)
    post({ msgs: routed.map(([e, b]) => ({ e, b: Array.from(b), t: ct + (multi && S.lag[e] || 0) })) });
  }
  // FMX routes as the message is sent, while the Engine's transpose, tuning shift and note are those of this message.
  const live = () => typeof Engine === 'undefined' ? {} : { own: S.cfg.mode === 'parts' ? S.partVced : S.ownVced, trn: Engine.trn, shift: Engine.shift, played: Engine.sending };
  S.send = (bytes, t) => {
    const routed = multi ? FMX.route(S.cfg, S.state, bytes, live()) : [[0, bytes]];
    if (!routed.length) return;
    if (!S.node) { S.pending.push([routed.map(([e, b]) => [e, Array.from(b)]), t]); S.start().catch(e => console.warn(S.name + ':', e)); return; }
    deliver(routed, t);
  };
  S.reset = () => { if (S.node) post({ reset: true }); if (multi) S.state = FMX.newState(); };
  S.setVolume = v => { S.volume = v; if (S.node) post({ volume: v }); };
  S.setProfile = pr => { S.profile = pr; if (S.node) post({ profile: pr }); };
  S.setFxChannel = ch => { S.fxCh = ch; if (S.node) post({ fxCh: ch }); };
  // M-VAVE V16's eight Voices (not FMX's parts, below) and Melodee FM6's renderer
  S.setV16 = list => { S.v16 = list; if (S.node) post({ v16: list }); };
  S.setRenderer = r => { S.renderer = r; if (S.node) post({ renderer: r }); };

  if (multi) {
    S.cfg = FMX.defaults(); S.plan = { engines: 2, notes: 32 }; S.state = FMX.newState(); S.lag = [];
    // How far a moving room has turned (radians: the spin and its automation) and marched (m), from the worklet, when
    // it said so, and how fast it was turning then (radians a second).
    S.phase = 0; S.travelled = 0; S.phaseAt = null; S.phaseT = null; S.turnRate = 0; S.epoch = 0;
    // Start the turn again from none (an arrangement is chosen, or the spin stopped and its turn was kept).
    S.resetTurn = () => { S.phase = 0; S.phaseAt = null; S.phaseT = null; S.turnRate = 0; S.epoch++; if (S.node) post({ turn: 0, epoch: S.epoch }); };
    // Start the spin's automation again from its beginning (the Player starts a piece: wheels fall on its bars).
    S.resetAuto = () => { S.phaseT = null; S.epoch++; if (S.node) post({ clock: 0, epoch: S.epoch }); };
    // Start the march again from the far end of the street, or `travelled` metres along it (FMXRoom.marchAt).
    S.resetMarch = (travelled = 0) => { S.travelled = travelled; S.phaseAt = null; if (S.node) post({ travel: travelled }); };
    S.own = new Array(FMX.MAX).fill(null);              // each engine's own voice { name, vced, mask }, or null: follows the editor
    S.ownVced = new Array(FMX.MAX).fill(null);
    // A piece's parts (FMX mode parts; the Player's marching band): each engine's part { name, voice: { name, vced, mask }
    // or null for the editor's voice }, engine A included. Kept apart from the own voices of layer and split.
    S.parts = new Array(FMX.MAX).fill(null);
    S.partVced = new Array(FMX.MAX).fill(null);
    const voiceOf = e => S.cfg.mode === 'parts' ? (S.parts[e] && S.parts[e].voice) : e > 0 ? S.own[e] : null;
    S.sampleRate = () => S.ctx ? S.ctx.sampleRate : 48000;
    const label = () => { S.name = 'FMX: ' + (S.cfg.count > 1 ? S.cfg.count + ' Software FM-1s ' : 'one Software FM-1 ') + (S.cfg.room.on ? 'in a room' : 'in stereo'); };
    label();
    // Send the settings in force to the engines, and load their own voices when `reload` (the mode or count changed).
    S.apply = reload => {
      S.lag = FMX.lags(S.cfg);
      post({ count: S.cfg.count, stagger: S.cfg.clean, place: FMX.placement(S.cfg).map(p => [p.left, p.right]), tune: FMX.tuning(S.cfg), notes: S.plan.notes,
        room: FMX.roomSettings(S.cfg) });
      if (reload) for (let e = 0; e < S.cfg.count; e++) loadOwn(e);
    };
    function loadOwn(e) {
      const v = voiceOf(e);
      if (!S.node || FMX.shared(S.cfg.mode) || !v) return;
      const ct = S.ctx.currentTime + 0.005;
      post({ msgs: FMX.loadVoice(S.state, e, v).map(b => ({ e, b, t: ct })) });
    }
    // New settings and a plan (FMX.plan) for this device. Returns true when which engines follow the editor changed:
    // the caller then sends the editor's voice again (the Engine only sends what differs from what it last sent).
    S.configure = (cfg, plan) => {
      const changed = cfg.mode !== S.cfg.mode || plan.engines !== S.cfg.count || cfg.clean !== S.cfg.clean;
      S.cfg = { ...cfg, count: plan.engines }; S.plan = plan;
      label();
      if (S.node) S.apply(changed);
      return changed;
    };
    // Give engine e its own voice, or null to have it follow the editor again (the caller then resends the editor's).
    S.setOwn = (e, voice) => { S.own[e] = voice; S.ownVced[e] = voice ? voice.vced : null; loadOwn(e); };
    // The parts of a piece, engine A first (the caller then puts FMX in parts mode and resends the editor's voice for
    // parts without a voice of their own).
    S.setParts = list => {
      for (let e = 0; e < FMX.MAX; e++) { S.parts[e] = list[e] || null; S.partVced[e] = list[e] && list[e].voice ? list[e].voice.vced : null; }
      if (S.cfg.mode === 'parts') for (let e = 0; e < S.cfg.count; e++) loadOwn(e);
    };
  }
  // Browsers only start audio after a user gesture.
  ['pointerdown', 'keydown'].forEach(ev => document.addEventListener(ev, S.resume, { capture: true }));
  return S;
}
const SoftFM1 = makeSoftOutput('soft-fm1', 'Software FM-1 (no hardware)', false);
const SoftFMX = makeSoftOutput('soft-fmx', 'FMX: Software FM-1s in stereo', true);
