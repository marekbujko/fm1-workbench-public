// Hear the FM-1 on this computer. The unit's audio reaches the computer as a USB input ("FM-1 Audio"), which nothing
// plays back unless a DAW monitors it (or the unit's own headphone output is plugged in): with the FM-1 as the output,
// the keyboard and the drum machine play it and the computer stays silent. "Hear FM-1 here" plays that input through
// the browser (Web Audio) while the output is a hardware FM-1. It is as late as the input and output buffers (about
// 20-60 ms): enough to hear what is played, not for tight playing.
// The choice is kept for this browser; the microphone permission it needs is asked for once.
'use strict';
const Monitor = (() => {
  const M = { ctx: null, stream: null, src: null, label: '', starting: null, error: '' };
  const KEY = 'fm1.monitor';
  const wanted = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } };
  const remember = on => { try { localStorage.setItem(KEY, on ? '1' : '0'); } catch {} };
  // The unit's own input, not Windows' "default" / "communications" aliases of it.
  const isFm1 = d => d.kind === 'audioinput' && /FM-1/i.test(d.label) && d.deviceId !== 'default' && d.deviceId !== 'communications';
  // The FM-1's line signal as it is: no echo cancelling, noise suppression or level riding.
  const raw = id => ({ audio: { ...(id ? { deviceId: { exact: id } } : {}), echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2 } });

  async function open() {
    const md = navigator.mediaDevices;
    if (!md || !md.getUserMedia) throw new Error('audio input is not available in this browser');
    let dev = (await md.enumerateDevices()).find(isFm1), stream = null;
    if (!dev) {                                          // device names are only shown once input is allowed: ask, then look
      stream = await md.getUserMedia(raw());
      dev = (await md.enumerateDevices()).find(isFm1);
      const got = stream.getAudioTracks()[0], same = dev && got && got.getSettings().deviceId === dev.deviceId;
      if (!same) { stream.getTracks().forEach(t => t.stop()); stream = null; }
      if (!dev) throw new Error('no FM-1 audio input found (is the unit plugged in by USB?)');
    }
    return { stream: stream || await md.getUserMedia(raw(dev.deviceId)), label: dev.label };
  }
  async function start() {
    if (M.src) { resume(); return; }
    if (M.starting) return M.starting;
    M.starting = (async () => {
      try {
        const { stream, label } = await open();
        const AC = window.AudioContext || window.webkitAudioContext;
        M.ctx = M.ctx || new AC({ latencyHint: 'interactive' });
        M.stream = stream; M.label = label; M.error = '';
        M.src = M.ctx.createMediaStreamSource(stream);
        M.src.connect(M.ctx.destination);
        resume();
        log(`Hearing the FM-1 here (${label}), about ${Math.round(1000 * (M.ctx.baseLatency + (M.ctx.outputLatency || 0)) + 10)} ms late.`);
      } catch (e) {
        M.error = e.name === 'NotAllowedError' ? 'the browser was not allowed to use audio input' : e.message;
        log('Cannot hear the FM-1 here: ' + M.error + '.', 'err');
        throw e;
      } finally { M.starting = null; }
    })();
    return M.starting;
  }
  function stop() {
    if (M.src) { M.src.disconnect(); M.src = null; }
    if (M.stream) { M.stream.getTracks().forEach(t => t.stop()); M.stream = null; }   // the browser's input indicator goes off
    if (M.ctx && M.ctx.state === 'running') M.ctx.suspend();
  }
  function resume() { if (M.src && M.ctx && M.ctx.state !== 'running') M.ctx.resume(); }
  // Browsers only start audio after a user gesture.
  ['pointerdown', 'keydown'].forEach(ev => document.addEventListener(ev, resume, { capture: true }));

  const hardware = () => !!(Engine.out && !Engine.out.isSoft);
  // The output changed (app.js setOut): hear the unit while it is the output and the monitor is wanted.
  let hinted = false;
  function follow() {
    const box = $('monChk'), wrap = $('monWrap');
    wrap.hidden = !hardware();
    box.checked = wanted();
    if (hardware() && wanted()) start().catch(() => {});
    else stop();
    if (hardware() && !wanted() && !hinted) {
      hinted = true;
      log(`Playing the FM-1 (${Engine.out.name}): you hear it from the unit's own output, or here with "Hear FM-1 here" next to Out.`);
    }
  }
  function init() {
    $('monChk').onchange = e => {
      remember(e.target.checked);
      if (e.target.checked) start().catch(() => { e.target.checked = false; remember(false); });
      else { stop(); log('No longer hearing the FM-1 here.'); }
    };
  }
  return { init, follow, start, stop, get on() { return !!M.src; }, get ctx() { return M.ctx; }, get node() { return M.src; }, get error() { return M.error; } };
})();
