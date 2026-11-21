// Output ownership and external-clock transport regressions, without MIDI devices or a browser.
const fs = require('fs'), vm = require('vm'), assert = require('assert');
let now = 1000, worker;
const storage = new Map(), sent = [];
const ctx = {
  console, performance: { now: () => now }, Event, EventTarget, CustomEvent,
  Worker: class { constructor() { worker = this; } postMessage() {} },
  URL: { createObjectURL: () => '' }, Blob: class {},
  localStorage: { getItem: k => storage.get(k) || null, setItem: (k, v) => storage.set(k, v) },
  requestAnimationFrame() {}, document: { querySelectorAll: () => [] },
  $: () => ({}),
  Bus: new EventTarget(), cc() {}, log() {},
  DrumMacros: { vcedOf: v => v.vced },
};
vm.createContext(ctx);
for (const f of ['dx7.js', 'tuning.js', 'clock.js', 'engine.js']) vm.runInContext(fs.readFileSync(__dirname + '/' + f, 'utf8'), ctx);
vm.runInContext('this.Engine=Engine;this.DX7=DX7;this.Clock=Clock;', ctx);
const { Engine, DX7, Clock } = ctx;
const port = isSoft => ({ isSoft, send: b => sent.push([...b]), reset() {}, sleep() {} });
const hw = port(false), sw = port(true);
Engine.setOut(hw); Engine.firmware = 'va'; Engine.unit = '8bit';
Engine.setOut(sw);
assert.strictEqual(Engine.unit, 'fm', 'software always accepts FM patches');
const voice = DX7.toVced(DX7.initVoice()); voice[134] = 4;
assert.ok(Engine.setVoice(voice, 0).count > 0, 'the editor voice reaches software');
Engine.setTuning({ pitch: n => n + 0.31 });
Engine.note(60, 100, 0, null, true);
assert.ok(Engine.lastTuned, 'software tuning remains active after leaving hardware 8-Bit');
Engine.setOut(hw);
assert.strictEqual(Engine.unit, '8bit', 'returning to hardware preserves its unsaved engine');
sent.length = 0;
assert.strictEqual(Engine.setVoice(voice, 0).count, 0);
assert.strictEqual(sent.length, 0, 'returning does not erase or select a hardware preset');
Engine.setOut(sw); Engine.setTuning(null);

// Run the production scheduling/transport portion of Seq, replacing only its DOM presentation.
const source = fs.readFileSync(__dirname + '/seq.js', 'utf8');
const marker = source.indexOf('  /* ---------- UI ---------- */');
assert.ok(marker > 0);
vm.runInContext(source.slice(0, marker) + `
  const ui={bpm:{},play:{textContent:'',classList:{add(){},remove(){}}}};
  function refreshControls(){} function buildGrid(){} function buildInspector(){} function buildPads(){}
  function voiceVced(v){return v.vced;}
  return {clockIn,setSync,start,stop,producer,play,defaultPattern,
    get pattern(){return P},set pattern(p){P=p},get follower(){return follower}};
})();this.Seq=Seq;`, ctx);
const { Seq } = ctx;
function blank(baseNote = 48, len = 16) {
  const p = Seq.defaultPattern(); p.bpm = 120; p.len = len;
  p.tracks.forEach((tr, i) => { tr.len = len; tr.note = baseNote; tr.steps.forEach((s, j) => { s.on = i === 0; s.pitch = j % len; }); });
  return p;
}
function pulse() {
  Seq.clockIn(Clock.PULSE, now); worker.onmessage(); now += 500 / 24;
}
function start(p) { Seq.stop(); Seq.pattern = p; Seq.setSync('follow'); Seq.clockIn(Clock.START, now); }

start(blank());
for (let i = 0; i < 43; i++) pulse();
Seq.clockIn(Clock.STOP, now);
const stopped = Seq.play.k;
assert.ok(stopped > 0 && stopped < 16, 'stop occurred inside a pattern');
now += 1500;
Seq.clockIn(Clock.CONTINUE, now);
assert.strictEqual(Seq.play.k, stopped, 'Continue retains the next unheard step');
assert.ok(Seq.play.resumePulse != null, 'resume waits for a fresh pulse rather than stale extrapolation');
pulse();
assert.ok(Seq.play.k >= stopped);
assert.ok(Math.abs(Seq.follower.bpm() - 120) < 0.01, 'the pause is not learned as a slow tempo');
Seq.clockIn(Clock.START, now);
assert.strictEqual(Seq.play.k, 0, 'Start still resets the pattern');

// The planner has crossed a chain boundary, but Stop is before that boundary is heard.
const first = blank(48, 4), second = blank(72, 4);
storage.set('fm1.pat.1', JSON.stringify(first)); storage.set('fm1.pat.2', JSON.stringify(second));
storage.set('fm1.chain', JSON.stringify({ on: true, slots: [1, 2] }));
start(first);
for (let i = 0; i < 20; i++) pulse();
Seq.clockIn(Clock.STOP, now);
assert.strictEqual(Seq.play.chainPos, 0, 'Stop rewinds an unheard lookahead chain transition');
Seq.clockIn(Clock.CONTINUE, now + 1000); now += 1000;
for (let i = 0; i < 14; i++) pulse();
assert.strictEqual(Seq.play.chainPos, 1, 'Continue reaches the next chain slot once');
Seq.stop(); Engine.panic();
console.log('review routes: software FM, hardware state, MIDI Continue, and chain lookahead pass');
