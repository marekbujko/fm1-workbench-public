// Node self-test for the Software FM-1 as the CAS I/O TONE firmware (app/cas.js): its renders against the firmware's.
// GOLDEN holds the SHA-256 of what CAS I/O TONE's tests/cas_host.c renders (left and right, int32 Q23) for its 7
// presets and 5 scripts (mono; 8 voices; controllers, NRPN and QUAD OUT; hold and the arpeggio; PHASE RESET), made by
// that host with its firmware/src/cas_engine.c; here the same go through cas.js in the host's loop (128-frame blocks,
// events at a block's start) and must give the same bytes. Also MIDI as the firmware's cas_panel.h takes it.
//   node app/test_cas.cjs
const fs = require('fs'), vm = require('vm'), assert = require('assert'), crypto = require('crypto');
const ctx = { console, Math, BigInt, Number };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(__dirname + '/cas.js', 'utf8'), ctx, { filename: 'cas.js' });
const CASEngine = vm.runInContext('CASEngine', ctx);
let checks = 0;
const ok = (c, msg) => { assert.ok(c, msg); checks++; };
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const GOLDEN = /*GOLDEN*/{
  '0 mono': '38aa18f81a24288a5f44dde0a25c7be02de5896f5270ccd546f235872cc45b4f',
  '0 poly': '2423803059f6392e29bcd9efe0bab60a3934d393952ff65654a067ec8ade3b41',
  '0 ctl': 'f4f43c4ec44a9c596919e81bd24824f9ff2fc2fd93b540c19e6691b672b431a9',
  '0 holdarp': 'd222563cfc6c3ecd9d9f6f49c2bf52e893ea30bef9b14e23c87cdaa800b607d9',
  '0 reset': 'cad3f07452c2d8f2340ecb4793e6e61e6c91b319b4cddb83c3c4b0007f3c3d26',
  '1 mono': '33e73c807c90eaf55e8439abe9953e267dd93e278ac0c731300cdeedb13a9b4e',
  '1 poly': 'f5925c6203ef881dff5c699187486569e37961e0388b46463e023af3ca67a93c',
  '1 ctl': 'd15b9707c1fd621e3de99bdecc073a1f7f9cf9e34f3cab94ee8737029a61b8a1',
  '1 holdarp': 'c38bb1bed3a6d55d64ab5ea58f79c3002d5c41daefb0ceae280ad76490673a36',
  '1 reset': '5391792e5df1812df712589892151eeff4eb6b71735cc93935554b559427497b',
  '2 mono': 'b1ef94acbd81376cf2f24d3dca82fca9ee9bbe82205a5644f29104d7b989a5c4',
  '2 poly': 'fffc1934a5343ed3e0f65f239d5e1e9bca898efe20222534249b930f1c02d198',
  '2 ctl': 'e9f81880fd83a59215cca5a61175eee1741f0d9a531d456ed9c9b6ab1e6fb2e2',
  '2 holdarp': '5d013ee689fd1d7e7910850a69fd2c583fe7a20298074a157e91efd415cd6f5e',
  '2 reset': '16ad543af2f1a83a4cb47d90001dea8e6ebfe6971f3e0f8b298bf3118a18288e',
  '3 mono': '08107dec5070d56e9116894d968ef02aed7b9feefcd7d4047577845b6b8209a8',
  '3 poly': '1fdefb94efbb9506c05ec04b3fc23a06c8fa2b36b73826d27e06b6bcc55657d7',
  '3 ctl': 'd3a05ba48c7fa08b77559ee0a857224b0276149def89de843f3f58d92523d2b0',
  '3 holdarp': '4bd10d97493747a7c00912a781679f54544c91150dd3e6134054acf9ed830fc2',
  '3 reset': '2ab38e1a6bbf682c50aeaaf7771530a1ecc2d380b1f105fb5ceb9e50be8ee3f0',
  '4 mono': 'd86f3fa0daeffbda01935f978018b6521f7f18640e1ba8f11b40ec8d1b0a94a5',
  '4 poly': '8f320a076f5a1e431c5bce8592e347e178a72118b69556a1c4e1c0521702af6d',
  '4 ctl': 'ae3a92dcbf17b3466c55fcc3eaa1845429efbd779156f6df8cddf13f2c554a1f',
  '4 holdarp': '37fef4f8396f458618d32ce6b49387c1c579869cf58f9f9da0b6c778f5661ca4',
  '4 reset': '1033298f9a8532632362c0f052b514f4fcefae6eba1fcac9c840969a349d21cb',
  '5 mono': 'edae058f3431890510fe8ba4922a3a6cc06e8055c02bbb9966a4f7cc71ac9bca',
  '5 poly': 'eea23bab0383649a002f183888b1cc63aaeb7379824005e48a808590f325106e',
  '5 ctl': 'dab5dfc8a26620d6e84347aa3b4b3b6b7bcff7334dcb75939687c2621b0fac64',
  '5 holdarp': '66517378f03eb677f34379d622f73b8639c6404c1927d4b7d0aef7fe967c44b8',
  '5 reset': '2702e1a98546d6a535de63f8869fde2899d9edf0d624b1e4d89eb9e8a360315d',
  '6 mono': '9fafbeab3a4745e536e6dbe4d6c6d25e6cc8a373e30d13d128ed39b6215f4bc0',
  '6 poly': '34ccb52ad21c6935323366c3cff296618004ce55f460a5f29247435c4665e6b3',
  '6 ctl': 'fb1454fff6cf9d09812cd7feaa929d1b75288e893e98b0a43e7e9318bce77f1c',
  '6 holdarp': '92b60a1a7773181ec14cca33715ab403b63270d8d91424b125087bcb4f1229ed',
  '6 reset': '82401f98d084b65e7abd63db2a84d3c63cabcec04762b8fc0c0ab89e08b1d997',
};
const SCRIPTS = {
  mono: k => `0 preset ${k}\n0 on 57\n30000 off 57\n30100 on 64\n60000 off 64\n90000 end`,
  poly: k => `0 preset ${k}\n0 set 27 1\n200 on 48\n200 on 55\n300 on 60\n400 on 64\n500 on 67\n600 on 71\n700 on 74\n800 on 77\n` +
    `900 on 81\n40000 off 48\n40000 off 55\n41000 off 60\n42000 off 64\n43000 alloff\n80000 end`,
  ctl: k => `0 preset ${k}\n0 on 60\n5000 cc 14 20\n9000 cc 15 90\n13000 cc 18 127\n17000 cc 19 30\n21000 nrpn 1 300\n25000 set 32 1\n` +
    `30000 off 60\n60000 end`,
  holdarp: k => `0 preset ${k}\n0 on 62\n1000 off 62\n2000 set 28 1\n30000 set 28 0\n31000 set 29 1\n31000 set 30 55\n70000 set 29 0\n90000 end`,
  reset: k => `0 preset ${k}\n0 set 31 1\n0 set 20 0\n0 on 69\n10000 on 69\n20000 off 69\n22000 on 45\n50000 off 45\n70000 end`,
};
// cas_host SCRIPT OUT --all: left and right a frame
function render(script) {
  const e = new CASEngine(), l = new Int32Array(128), r = new Int32Array(128), res = [];
  let done = 0;
  for (const line of script.split('\n')) {
    const [at, what, a0, b0] = line.split(/\s+/), a = +a0 || 0, b = +b0 || 0;
    while (done + 128 <= +at) { e.renderLR(l, r, 128); for (let i = 0; i < 128; i++) res.push(l[i], r[i]); done += 128; }
    if (what === 'preset') e.preset(a); else if (what === 'set') e.set(a, b);
    else if (what === 'cc') { const id = CASEngine.ccParam(a); if (id >= 0) e.set(id, e.ccValue(id, b)); }
    else if (what === 'nrpn') e.set(a, CASEngine.nrpnValue(a, b));
    else if (what === 'on') e.noteOn(a); else if (what === 'off') e.noteOff(a); else if (what === 'alloff') e.allOff();
  }
  return Int32Array.from(res);
}
ok(Object.keys(GOLDEN).length === 35, '35 renders of the firmware to compare with');
for (const [key, want] of Object.entries(GOLDEN)) {
  const [k, sn] = key.split(' ');
  ok(sha(Buffer.from(render(SCRIPTS[sn](+k)).buffer)) === want, 'preset ' + k + ' (' + CASEngine.PRESETS[k] + '), ' + sn + ': as the firmware renders it');
}
// MIDI as cas_panel.h takes it
{
  const e = new CASEngine(), P = CASEngine.P, buf = new Int32Array(1024), go = () => e.render(buf, 1024);
  e.midi([0xC3, 9]); go();
  ok(e.get(P.A) === CASEngine.presetValue(2, P.A) && e.get(P.D) === CASEngine.presetValue(2, P.D), 'program change 9: preset 9 mod 7 = 2');
  e.midi([0xB0, 14, 127]);
  ok(e.get(P.A) === 100, 'CC 14: a, 7 bits over its range');
  e.midi([0xB0, 99, 0]); e.midi([0xB0, 98, 1]); e.midi([0xB0, 6, 2]); e.midi([0xB0, 38, 75]);
  ok(e.get(P.B) === 25 + (2 << 7 | 75), 'NRPN 0/1, data 2/75: b = 25 + 331 steps');
  e.midi([0xB0, 101, 0]); e.midi([0xB0, 6, 0]);
  ok(e.get(P.B) === 356, 'CC 101 ends the NRPN: data entry does nothing');
  e.midi([0xB0, 21, 127]); go(); e.midi([0x95, 60, 100]); e.midi([0x95, 64, 100]); go();
  ok(e.seenPoly === 1 && e.v.filter(v => v.key).length === 2, '8 voices by CC 21, notes on any channel');
  e.midi([0xB0, 123, 0]); go();
  ok(e.v.every(v => !v.key), 'CC 123: all notes off');
  e.midi([0x90, 60, 100]); go(); e.midi([0xB0, 120, 0]); go();
  ok(e.v.every(v => !v.key && v.env === 0), 'CC 120: panic, silence');
  e.midi([0xB0, 74, 10]);
  ok(e.get(P.A) === 100, 'CC 74 is one of the firmware effects (not here): no parameter moves');
}

// ---- the Software FM-1 on this firmware (FM1Core, profile 'cas') ----
{
  const sctx = { console, Math, BigInt, Number };
  vm.createContext(sctx);
  for (const f of ['cas.js', 'fm1-synth.js']) vm.runInContext(fs.readFileSync(__dirname + '/' + f, 'utf8'), sctx, { filename: f });
  const { FM1Core, FMXMix } = vm.runInContext('({ FM1Core, FMXMix })', sctx);
  const play = (sr, events, len, stereo = false) => {
    const c = new FM1Core(sr); c.profile = 'cas';
    events.forEach(([t, m]) => c.queue(m, Math.round(t * sr)));
    const L = new Float32Array(Math.round(len * sr)), R = new Float32Array(L.length), l = new Float32Array(128), r = new Float32Array(128);
    for (let f = 0; f < L.length; f += 128) { stereo ? c.render(l, f, r) : c.render(l, f); const k = Math.min(128, L.length - f); L.set(l.subarray(0, k), f); R.set(r.subarray(0, k), f); }
    return { c, L, R };
  };
  const freq = (x, sr, a, b) => {
    let first = null, last = null, n = 0;
    for (let i = a + 1; i < b; i++) if (x[i - 1] < 0 && x[i] >= 0) { const t = i - 1 + x[i - 1] / (x[i - 1] - x[i]); if (first === null) first = t; else n++; last = t; }
    return n * sr / (last - first);
  };
  // at 44.1 kHz the core plays the engine's own samples (three frames later)
  const direct = new CASEngine(); direct.noteOn(57);
  const want = new Int32Array(4096), wr = new Int32Array(4096); direct.renderLR(want, wr, 4096);
  const { L, R } = play(44100, [[0, [0x90, 57, 100]]], 4096 / 44100 + 0.01, true);
  let worst = 0;
  for (let i = 0; i < 4000; i++) worst = Math.max(worst, Math.abs(L[i + 3] - want[i] / 8388608), Math.abs(R[i + 3] - wr[i] / 8388608));
  ok(worst < 1e-6, 'the Software FM-1 at 44.1 kHz: the engine own samples (worst ' + worst + ')');
  // at 48 kHz in tune: INIT (preset 6: a sine and a cosine at the key) at A4
  const a = play(48000, [[0, [0xC0, 6]], [0.005, [0x90, 69, 100]]], 0.8);
  ok(Math.abs(1200 * Math.log2(freq(a.L, 48000, 9600, 38400) / 440)) < 2, 'at 48 kHz, A4 within 2 cents of 440 Hz');
  // its controllers are its parameters; the FM-1's effect controllers would be too (the app sends none on CAS)
  const b = play(48000, [[0, [0xB1, 14, 0]], [0, [0xB0, 27 - 6, 127]]], 0.01);
  ok(b.c.extE.e.get(CASEngine.P.A) === -100 && b.c.extE.e.get(CASEngine.P.POLY) === 1, 'CC 14 is a, CC 21 the 8 voices (any channel)');
  // QUAD OUT: left and right differ in stereo, mono is the firmware's mono sum
  const q = play(48000, [[0, [0xB0, 26, 127]], [0.005, [0x90, 60, 100]]], 0.3, true);
  let d = 0; for (let i = 4800; i < q.L.length; i++) d += Math.abs(q.L[i] - q.R[i]);
  ok(d > 1, 'QUAD OUT: the two branches on the two sides');
  // FMX reset: panic
  const m = new FMXMix(48000); m.setCount(1); m.set('profile', 'cas'); m.queue(0, [0x90, 60, 100], 0);
  const l = new Float32Array(128), r = new Float32Array(128);
  for (let f = 0; f < 4800; f += 128) m.render(l, r, f);
  m.reset(); m.render(l, r, 4800);
  ok(m.cores[0].extE.e.v.every(v => !v.key && v.env === 0), 'FMX reset: silence');
}

console.log('test_cas: ' + checks + ' checks passed');
