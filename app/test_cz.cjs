// Node self-test for the Software FM-1 as the fm1-cz firmware (app/cz.js): its renders against the firmware's own.
// GOLDEN holds the SHA-256 of what fm1-cz's tests/cz_host.c renders (its left channel, int16) for each of its 10 tones
// and 5 scripts, made by that host with its firmware/src/cz.c; here the same tones and scripts go through cz.js in the
// host's own loop (16-frame steps, events between them) and must give the same bytes. Also: the tones' tone data as
// the firmware encodes it, the SysEx in and out, and MIDI as fm1cz.c takes it.
//   node app/test_cz.cjs
const fs = require('fs'), vm = require('vm'), assert = require('assert'), crypto = require('crypto');
const ctx = { console, Math };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(__dirname + '/cz.js', 'utf8'), ctx, { filename: 'cz.js' });
const CZEngine = vm.runInContext('CZEngine', ctx);
let checks = 0;
const ok = (c, msg) => { assert.ok(c, msg); checks++; };
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const GOLDEN = /*GOLDEN*/{
  '0 note': '20a96be55b8585f089fab0bf380204b148da2bdf2bf98a963dae81e1e2311d74',
  '0 chord': '7f17bdd4270ecf9598fb61755da537b22a38b9ba9aa25f4fda2f7090201d0495',
  '0 bend': 'e07378d3a5935ae88c162b30a91759060a245d7577e5cd23f878377a73a14397',
  '0 pedal': 'ac7087f383f428dc92a9ee5aa3b76eb7f86b4c163fc2ff71975505c170211361',
  '0 lowhigh': 'b324e2f600d874c49fd9a4a39d23ecac9f7c08c36edf659d6c7ad4c9039da2b4',
  '1 note': '4b94a50cacaeed63309b63dfb71a0c2516f7645e1d1bd944e08f7b2600b5f275',
  '1 chord': '937584c7f189501f2abff5a1988c8c78caf027972de129651143e57db2cec113',
  '1 bend': '3935c55fc618b077b4b9292780059dbbc2bce5ebca7cb68feeb9aa17263eedbc',
  '1 pedal': '8f04d520cfd7851e767e9e35eee8fd8c872ce34cbae30ec8ca75cf3411b6a1c4',
  '1 lowhigh': '82b2faae0f6ad8178495f07a2c2f4d5e4fe7307c675e234a6696f38a3f4c0fa6',
  '2 note': '1912958acde368b39b735ba0e55e2d3c7e9fd88b03c2f4ca11cbe2ac8ae17b3a',
  '2 chord': '8b8cd6e0078cdac6a91eada4ef6b49a5d6e2dd08d946c22dc7dba45a2a66d915',
  '2 bend': '92319a8c41836d8f3e7b59713da77e0fdd8e949ca487eeeadba7277efda18ec2',
  '2 pedal': '5ad6d434df58c05fb8452f34a4ee6a39bd217890eb9ad2741af5dcac87065105',
  '2 lowhigh': '65a6beb8f6915521096951264d1f412b46fe9dd78ec77bed74762db1f2e10ef7',
  '3 note': '3a0f08a9d90645d8ce6cb42d9d093f5d0a5af2c2e1a8d96d60e1b20a7649bcd1',
  '3 chord': 'd86448a5af9e7b366ea301caf162ebb35edfdcb5b807762767f73920baaa8b8f',
  '3 bend': '9e65352b5215179d4166cf5c9876b37219ae59f8dab6df3e5602f19ad6958ee3',
  '3 pedal': '44f4c209d53580df8806c645d62da50652b7e4973f74f3bdb2ee2607b6c4d993',
  '3 lowhigh': '0c83b5f766a3696de69291210fae4713b1b6e05cdde49c5385d636dd26ffd677',
  '4 note': 'b470cc6b4160c9f983b63ba0b83dc26ca05a81055870f30c1bc76fcd2cc3692b',
  '4 chord': 'f2a671b4f264cbfad5a942dcdaf0d766e3d10b5d86629ac0fa1d19b9e324be39',
  '4 bend': 'f6d9eecad3a49609901808f8c4a1118aeba5af81273553379c21aaafd2f41fef',
  '4 pedal': '8c319f8990dcdf75b6ed32f9240433af4d02d2d15434c0e171c20f4c23c9924c',
  '4 lowhigh': '932e5474e24e8081eaa200bac90f0f52ee557e4b8f04fbcf1eb211a19672dcb8',
  '5 note': '31e4904438012ac0aaa3cf3475644a3b85e31f49b7f377bcb187a9c02e3b364a',
  '5 chord': '165e6a5b044b8b734c7b91bbe0bd8bff0666e096262bdc04d58c101980bd157c',
  '5 bend': 'a7e2ced7f5c28bc062bb63ff746954075a847c08a2a3d2633b0ca2ff627aeb22',
  '5 pedal': '548ca7a71f5981d82629b9a73510c3727fba015582825a8d0417b37c90f2850a',
  '5 lowhigh': '9347f8688e60cc4d7e970e995a9755df800606458aea9cb76ab370d663a4e5fe',
  '6 note': '65f2588f3123f26ab559a3164386c57656a176285409bac4fd975cda8c57326d',
  '6 chord': '2a8fd6e4b747eb3dc0d5a8902859e9d74c3026e7238a97e863a4cb366944b21f',
  '6 bend': 'd3e5a1f3180195b8173b91f7e9bd3d8294533dfd11dc399525a4272a2f98772c',
  '6 pedal': '3a00bca6ef3840666b42a482b952ff88bdcf6f615a7bf6a3cb93f21c838f274d',
  '6 lowhigh': '4585d24bcf8ea47cb76a01d6b34da921cfa5a25a5ca528e7d44cdeb38b7c657e',
  '7 note': 'd8b355bdda00438828df43c27b8b01a965035e95dacd4d18af0004d8e41dde98',
  '7 chord': 'e279749be043771e604f6ba4f911b3a2c3d1f74ff05505869aa179122b5500c1',
  '7 bend': '6cd88728ff343ef81bcff9c8bd80b2c437f41510795a96447b1a4276528e6b10',
  '7 pedal': 'ec4bd3f2e5fe07254e499cabe3b1546f311eff7556a213215d6625d0af843405',
  '7 lowhigh': 'a73b0ec1fa98e1343c1918a622c625833166f5f5941805752c7a525061306918',
  '8 note': '52fec1819ed7e61fa17e7771b0a7352fb758549fa3b9ce6fb7fc93e9264f3472',
  '8 chord': '0fcd0ea6b7955561e7f64a3829e055837ac4086e6c38c3d20389b8ae44fb50e2',
  '8 bend': '50fd878af65530ae0428e74200a84afd08965140773cf81a9cc29c9fa57c65c2',
  '8 pedal': '4a70d2ea7d117fd64e752b9e6f69f04eee63ad42671dc03f8ebe8016a52f92aa',
  '8 lowhigh': '16bca982fd4ea4a76311282b7c859e88ad70a93f6befb24a59dd50ee0a283597',
  '9 note': '8755412926eb803a778711a2f5b6c65ae6ae1e552f9718be79a0d6b27dc0e0ef',
  '9 chord': '402104c81d5ed44a3a89074b55edd9490526089bd66c353ac324ef4de476b2a2',
  '9 bend': 'e1c9a917c606d43c4cb4e8b7c1d4ed8b0347957d0772e9c9e30561ae9f232332',
  '9 pedal': '5051947c34e7cfeea71375b461dea1127ba226504c39c2dca4baa1f1c9678a13',
  '9 lowhigh': '57250ab8efa25b3f5b1ea286ef68358cb2de764c5749b27687b36ca87206650e',
};
const SCRIPTS = {
  note: '0 on 60\n900 off 60\n1600 end',
  chord: '0 on 48\n10 on 55\n20 on 60\n30 on 64\n40 on 67\n50 on 72\n60 on 76\n70 on 79\n80 on 84\n700 off 48\n710 off 55\n720 off 60\n' +
    '730 off 64\n740 off 67\n750 off 72\n760 off 76\n770 off 79\n780 off 84\n1500 end',
  bend: '0 range 12\n0 on 57\n200 bend 16383\n400 bend 0\n600 bend 8192\n700 vib 0\n900 vib 1\n1100 off 57\n1500 end',
  pedal: '0 pedal 1\n0 on 62\n100 off 62\n150 on 65\n300 off 65\n900 pedal 0\n1400 end',
  lowhigh: '0 on 24\n0 on 96\n300 off 24\n300 off 96\n400 on 108\n500 alloff\n550 on 36\n1300 off 36\n1800 end',
};
// cz_host render: the tone, the script's events, the left channel clipped to int16
function render(tone, script) {
  const e = new CZEngine(); e.setTone(tone);
  const res = [], buf = new Int32Array(512), lines = script.split('\n').map(l => l.split(/\s+/));
  let frames = 0, msDone = 0, endMs = 1000;
  for (let li = 0; ; li++) {
    const have = li < lines.length, ln = lines[li] || [], until = have ? +ln[0] : endMs;
    while (msDone < until) {
      let n = Math.max(0, Math.floor(until * 44100 / 1000) - frames);
      n -= n % 16; if (n > 256) n = 256;
      if (!n) break;
      buf.fill(0); e.render(buf, n);
      for (let i = 0; i < n; i++) res.push(Math.max(-32767, Math.min(32767, buf[2 * i])));
      frames += n; msDone = Math.floor(frames * 1000 / 44100);
    }
    if (!have) break;
    const [, what, a, b] = ln;
    if (what === 'end') { endMs = +ln[0]; continue; }
    if (what === 'on') e.noteOn(+a, b ? +b : 100); else if (what === 'off') e.noteOff(+a);
    else if (what === 'bend') e.bendTo(+a); else if (what === 'range') e.bendRange(+a); else if (what === 'vib') e.vibrato(+a);
    else if (what === 'pedal') e.sustain(+a); else if (what === 'alloff') e.allOff();
  }
  return Int16Array.from(res);
}
ok(Object.keys(GOLDEN).length === 50, '50 renders of the firmware to compare with');
for (const [key, want] of Object.entries(GOLDEN)) {
  const [k, sn] = key.split(' ');
  ok(sha(Buffer.from(render(CZEngine.preset(+k), SCRIPTS[sn]).buffer)) === want, 'tone ' + k + ' (' + CZEngine.PRESETS[k] + '), ' + sn + ': as the firmware renders it');
}
// the tone data both ways, and as SysEx
for (let k = 0; k < CZEngine.PRESETS.length; k++) {
  const d = CZEngine.encode(CZEngine.preset(k)), t = CZEngine.decode(d);
  ok(typeof t === 'object' && Buffer.from(CZEngine.encode(t)).equals(Buffer.from(d)), CZEngine.PRESETS[k] + ': its tone data decodes and encodes back');
  const r = CZEngine.sysex(CZEngine.toSysex(t, 3));
  ok(r && Buffer.from(CZEngine.encode(r.tone)).equals(Buffer.from(d)), CZEngine.PRESETS[k] + ': through SysEx');
}
ok(CZEngine.decode(new Uint8Array(128).fill(0x0C)) < 0, 'tone data the format does not define is refused');
ok(CZEngine.sysex([0xF0, 0x44, 0, 0, 0x75, 0x40, 7, 0xF7]).range === 7, 'the bend range by SysEx');
ok(CZEngine.sysex([0xF0, 0x43, 0x10, 0, 0, 0, 0xF7]) === null, 'a DX7 message is not a CZ one');
// MIDI as fm1cz.c takes it
{
  const e = new CZEngine(); e.program(0);
  const buf = new Int32Array(2 * 1024), go = () => { buf.fill(0); e.render(buf, 1024); };
  e.midi([0x93, 60, 100]); go();
  ok(e.v.some(v => v.active && v.note === 60), 'a note on any channel');
  e.midi([0xC5, 3]); go();
  ok(e.tone.name === 'SAW BASS', 'program change 3: tone 4');
  e.midi([0xC0, 14]); go();
  ok(e.tone.name === 'SAW BASS', 'program change 14: 14 mod 11 = 3');
  e.midi(CZEngine.toSysex(CZEngine.preset(4))); go();
  ok(e.prog === 10 && e.tone.mod === 1 && e.tone.line === 3, 'a tone by SysEx: into EDIT and played');
  e.midi([0xC0, 2]); go(); e.midi([0xC0, 10]); go();
  ok(e.tone.mod === 1, 'program change 10: EDIT again');
  e.midi([0xB0, 1, 0]); go();
  ok(e.vib_on === 0, 'CC 1 below 64: vibrato off');
  e.midi([0xB0, 64, 127]); e.midi([0x90, 64, 90]); go(); e.midi([0x80, 64, 0]); go();
  ok(e.v.some(v => v.active && v.note === 64 && v.pedal_held), 'the pedal holds a released note');
  e.midi([0xB0, 123, 0]); go();
  ok(e.v.every(v => !v.active), 'CC 123: all off');
  e.midi([0xE0, 0x7F, 0x7F]); go();
  ok(e.bend === 8191, 'pitch bend');
}

// ---- the Software FM-1 on this firmware (FM1Core, profile 'cz') ----
{
  const sctx = { console, Math, BigInt, Number };
  vm.createContext(sctx);
  for (const f of ['cz.js', 'fm1-synth.js']) vm.runInContext(fs.readFileSync(__dirname + '/' + f, 'utf8'), sctx, { filename: f });
  const { FM1Core, FMXMix } = vm.runInContext('({ FM1Core, FMXMix })', sctx);
  const play = (sr, events, len, stereo = false) => {
    const c = new FM1Core(sr); c.profile = 'cz';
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
  // at 44.1 kHz the core plays the engine's own samples (three frames later), at the page's volume 0.8 = as they are
  const direct = new CZEngine(); direct.program(0); direct.noteOn(69, 100);
  const want = new Int32Array(2 * 4096); direct.render(want, 4096);
  const { L } = play(44100, [[0, [0x90, 69, 100]]], 4096 / 44100 + 0.01);
  let worst = 0;
  for (let i = 0; i < 4000; i++) worst = Math.max(worst, Math.abs(L[i + 3] - want[2 * i] / 32768));
  ok(worst < 1e-6, 'the Software FM-1 at 44.1 kHz: the engine own samples (worst ' + worst + ')');
  // at 48 kHz it is still in tune: A4 (the INIT tone, a sawtooth) at 440 Hz
  const a = play(48000, [[0, [0x90, 69, 100]]], 0.6);
  ok(Math.abs(1200 * Math.log2(freq(a.L, 48000, 4800, 28800) / 440)) < 2, 'at 48 kHz, A4 within 2 cents of 440 Hz');
  // DX7 SysEx and the FM-1's controllers are nothing to it; its own tone and program changes are
  const b = play(48000, [[0, [0xF0, 0x43, 0x10, 1, 6, 40, 0xF7]], [0, [0xC0, 3]], [0.01, [0x90, 45, 100]]], 0.1);
  ok(b.c.extE.e.tone.name === 'SAW BASS' && b.c.voices.length === 0, 'program change 3: SAW BASS; no FM voice');
  ok(b.L.some(x => Math.abs(x) > 0.01), 'and it sounds');
  const s = play(48000, [[0, Array.from(CZEngine.toSysex(CZEngine.preset(4)))], [0.01, [0x90, 60, 100]]], 0.05);
  ok(s.c.extE.e.prog === 10 && s.c.extE.e.tone.mod === 1, 'a CZ tone by SysEx through the Software FM-1');
  // FMX: an engine on fm1-cz plays, mono, its stagger ignored, and reset ends its notes
  const m = new FMXMix(48000); m.setCount(2); m.set('profile', 'cz'); m.clean(2); m.place([[1, 0], [0, 1]]);
  m.queue(1, [0x90, 57, 100], 0);
  const l = new Float32Array(128), r = new Float32Array(128); let e = 0, el = 0;
  for (let f = 0; f < 9600; f += 128) { m.render(l, r, f); for (let i = 0; i < 128; i++) { e += r[i] * r[i]; el += l[i] * l[i]; } }
  ok(e > 1 && el < 1e-9 && m.twins[1][0].q.length === 0, 'FMX: engine B on fm1-cz plays on its side alone, nothing queued for its stagger');
  m.reset(); m.render(l, r, 9600);
  ok(m.cores[1].extE.e.v.every(v => !v.active), 'FMX reset: its notes end');
  const back = play(48000, [[0, [0x90, 60, 100]]], 0.05); back.c.profile = 'stock';
  ok(back.c.isExt() === false, 'another profile: the FM engine again');
}

console.log('test_cz: ' + checks + ' checks passed');
