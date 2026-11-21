// The web app's speech (app/speech.js) played through FMX (app/fmx.js, FMXMix in app/fm1-synth.js) in Node, as the
// page plays it with FMX as the output: every event routed to the engines, the mix rendered, left and right summed
// to one channel. Used by speech/eval_fmx.py to score FMX's modes with Whisper.
//   node speech/fmx_speak.cjs '[{"text": "hello world.", "wav": "out.wav", "sr": 48000, "pad": 0, "fmx": {...}}]'
// `fmx`: FMX settings (mode, count, detune, lag, clean, stack, tilt, spread, room...; count may be 1), or null for one
// Software FM-1 on its own (FM1Core). `pad`: milliseconds of silence in front.
const fs = require('fs'), path = require('path');
const ctx = require('./webload.cjs')(['dx7.js', 'fm1-synth.js', 'fmx.js', 'speech.js']);
require('vm').runInContext('this.FMX = FMX; this.FMXMix = FMXMix; this.FMXRoom = FMXRoom;', ctx);
const { Speech, FM1Core, FMX, FMXMix } = ctx;
const app = path.join(__dirname, '..', 'app', 'speech');
Speech.setData(JSON.parse(fs.readFileSync(path.join(app, 'units.json'), 'utf8')), fs.readFileSync(path.join(app, 'cmudict.txt'), 'utf8'),
  JSON.parse(fs.readFileSync(path.join(app, 'pos.json'), 'utf8')));

function wavBytes(x, sr) {                               // 16 bit, one channel, the peak at 0.9
  const b = Buffer.alloc(44 + x.length * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + x.length * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22); b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(x.length * 2, 40);
  let peak = 1e-9; for (const v of x) peak = Math.max(peak, Math.abs(v));
  for (let i = 0; i < x.length; i++) b.writeInt16LE(Math.round(x[i] / peak * 0.9 * 32767), 44 + i * 2);
  return b;
}
function render(events, fmx, sr, pad) {
  const end = (events.length ? events[events.length - 1].t : 0) / 1000 + pad + 0.6;
  const n = Math.ceil(end * sr / 128) * 128, out = new Float32Array(n), l = new Float32Array(128), r = new Float32Array(128);
  if (!fmx) {
    const c = new FM1Core(sr);
    for (const e of events) c.queue(e.b, Math.round((e.t / 1000 + pad) * sr));
    for (let f = 0; f < n; f += 128) { c.render(l, f); out.set(l, f); }
    return out;
  }
  const count = Math.max(1, Math.min(FMX.MAX, fmx.count || 2));
  const cfg = { ...FMX.defaults(count), ...fmx, count, room: fmx.room ? FMX.sanitizeRoom({ on: true, ...fmx.room }) : FMX.roomDefaults(count) };
  if (fmx.room && fmx.room.arrange) cfg.room.pos = FMX.arrange(cfg.room, fmx.room.arrange, count, cfg.spread, () => 0.5);
  const mix = new FMXMix(sr), st = FMX.newState(), lags = FMX.lags(cfg);
  mix.setCount(count); mix.clean(cfg.clean);
  mix.place(FMX.placement(cfg).map(p => [p.left, p.right])); mix.tune(FMX.tuning(cfg)); mix.room(FMX.roomSettings(cfg));
  // (as softsynth.js: everything an engine gets is as late as its lag)
  for (const e of events) for (const [eng, b] of FMX.route(cfg, st, e.b, {})) mix.queue(eng, b, Math.round((e.t / 1000 + pad + lags[eng]) * sr));
  for (let f = 0; f < n; f += 128) { mix.render(l, r, f); for (let i = 0; i < 128; i++) out[f + i] = (l[i] + r[i]) / 2; }
  return out;
}

const jobs = JSON.parse(process.argv[2].startsWith('@') ? fs.readFileSync(process.argv[2].slice(1), 'utf8') : process.argv[2]);
const cache = new Map(), summary = [];
for (const j of jobs) {
  const key = j.text + JSON.stringify(j.opts || {});
  if (!cache.has(key)) {
    const o = j.opts || {}, r = Speech.speak(j.text, o);
    cache.set(key, Speech.toEvents(Speech.plan(r.frames, { ...o, emax: r.emax }), o));
  }
  const ev = cache.get(key), sr = j.sr || 48000;
  fs.writeFileSync(j.wav, wavBytes(render(ev, j.fmx || null, sr, (j.pad || 0) / 1000), sr));
  summary.push({ events: ev.length });
}
console.log(JSON.stringify(summary));
