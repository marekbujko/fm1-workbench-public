// Software FM-1: a DX7-compatible 6-operator FM engine that understands the MIDI the Workbench sends to the hardware
// (notes, DX7 parameter changes, single-voice and 32-voice dumps, program change, sustain), so every tab can be played
// without the unit. Runs as an AudioWorklet in the browser and as a plain class in Node (offline renders for tests).
//
// Like the FM-1, a parameter change only affects the NEXT note: each note takes a snapshot of the edit buffer, so held
// notes keep their sound while the voice changes (the Engine's voice-switching relies on this).
// Envelope, level, velocity and scaling maths follow the DX7 behaviour documented by the Music Synthesizer for Android /
// Dexed emulations; they were checked against measurements of the FM-1 (FINDINGS.md): 0.75 dB per output-level step,
// release rate 72 = -40 dB in ~50 ms, modulation index 4π at full modulator level. The effect section (FM1Fx) follows
// the unit's CC map on the effect channel. Not emulated: the unit's presets (program change only recalls a bank sent
// with "Send bank"), pitch bend and the mod wheel.
'use strict';
const FM1T = (() => {
  const SIN_N = 4096, SIN = new Float32Array(SIN_N + 1);
  for (let i = 0; i <= SIN_N; i++) SIN[i] = Math.sin(2 * Math.PI * i / SIN_N);
  const EXP = new Float32Array(4097);                     // level units (1/256 doubling, 3840 = full) -> amplitude
  for (let i = 0; i <= 4096; i++) EXP[i] = Math.pow(2, (i - 3840) / 256);
  const LOW = [0, 5, 9, 13, 17, 20, 23, 25, 27, 29, 31, 33, 35, 37, 39, 41, 42, 43, 45, 46];
  const scaleOut = x => x >= 20 ? 28 + x : LOW[x];
  const VEL = [0, 70, 86, 97, 106, 114, 121, 126, 132, 138, 142, 148, 152, 156, 160, 163, 166, 170, 173, 174, 178, 181,
    184, 186, 189, 190, 194, 196, 198, 200, 202, 205, 206, 209, 211, 214, 216, 218, 220, 222, 224, 225, 227, 229, 230,
    232, 233, 235, 237, 238, 240, 241, 242, 243, 244, 246, 246, 248, 249, 250, 251, 252, 253, 254];
  const EXPSCALE = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 14, 16, 19, 23, 27, 33, 39, 47, 56, 66, 80, 94, 110, 126, 142, 158,
    174, 190, 206, 222, 238, 250];
  const PLV = [-128, -116, -104, -95, -85, -76, -68, -61, -56, -52, -49, -46, -43, -41, -39, -37, -35, -33, -32, -31,
    -30, -29, -28, -27, -26, -25, -24, -23, -22, -21, -20, -19, -18, -17, -16, -15, -14, -13, -12, -11, -10, -9, -8, -7,
    -6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24,
    25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 38, 40, 43, 46, 49, 53, 58, 65, 73, 82, 92, 103, 115, 127];
  const PRATE = [1, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23,
    24, 25, 26, 27, 28, 30, 31, 33, 34, 36, 37, 38, 39, 41, 42, 44, 46, 47, 49, 51, 53, 54, 56, 58, 60, 62, 64, 66, 68,
    70, 72, 74, 76, 79, 82, 85, 88, 91, 94, 98, 102, 106, 110, 115, 120, 125, 130, 135, 141, 147, 153, 159, 165, 171,
    178, 185, 193, 202, 211, 232, 243, 254, 255, 255, 255, 255, 255, 255, 255, 255];
  // LFO depths measured on the FM-1 (test_soft_probe.py lfo): vibrato follows the DX7 sensitivity table at ~0.88
  // (±41/137/383/1069 cents at PMS 1/3/5/7, LPMD 99); tremolo is 2.1 / 5.3 dB peak-to-peak at AMS 1 / 2, and AMS 3
  // silences the operator at the trough even at LAMD 50.
  const PMS = [0, 10, 20, 33, 55, 92, 153, 255].map(x => x / 255 * 12 * 0.88);   // semitones at LPMD 99
  const AMS = [0, 2.1, 5.3, 130].map(db => db * 256 / 6.02);                    // level units p-p at LAMD 99
  // The FM-1's LFO ignores the patch's speed, waveform and delay (measured: always ~5.8 Hz, near-sine, no delay),
  // and it is free-running: the phase at note-on varies (hence run-to-run spread on deep tremolo patches).
  const LFO_HZ = 5.8;
  // FM-1+VA's LFO follows the voice's speed: Dexed's table of DX7 LFO speeds 0-99 in Hz (msfa lfo.cc), which Dexed
  // plays 4437500000 / 2^32 = 1.033 times faster. Measured with CC 76 at 17 speeds from 5 to 99: 1.031 times the
  // table at every one (test_velocity_lfo.py).
  const LFO_SPEED_HZ = [0.062541, 0.125031, 0.312393, 0.437120, 0.624610, 0.750694, 0.936330, 1.125302, 1.249609, 1.436782,
    1.560915, 1.752081, 1.875117, 2.062494, 2.247191, 2.374451, 2.560492, 2.686728, 2.873976, 2.998950,
    3.188013, 3.369840, 3.500175, 3.682224, 3.812065, 4.000800, 4.186202, 4.310716, 4.501260, 4.623209,
    4.814636, 4.930480, 5.121901, 5.315191, 5.434783, 5.617346, 5.750431, 5.946717, 6.062811, 6.248438,
    6.431695, 6.564264, 6.749460, 6.868132, 7.052186, 7.250580, 7.375719, 7.556294, 7.687577, 7.877738,
    7.993605, 8.181967, 8.372405, 8.504848, 8.685079, 8.810573, 8.986341, 9.122423, 9.300595, 9.500285,
    9.607994, 9.798158, 9.950249, 10.117361, 11.251125, 11.384335, 12.562814, 13.676149, 13.904338, 15.092062,
    16.366612, 16.638935, 17.869907, 19.193858, 19.425019, 20.833333, 21.034918, 22.502250, 24.003841, 24.260068,
    25.746653, 27.173913, 27.578599, 29.052876, 30.693677, 31.191516, 32.658393, 34.317090, 34.674064, 36.416606,
    38.197097, 38.550501, 40.387722, 40.749796, 42.625746, 44.326241, 44.883303, 46.772685, 48.590865, 49.261084].map(hz => hz * 4437500000 / 4294967296);
  const ALG = ['2>1,6>5,5>4,4>3|6', '2>1,6>5,5>4,4>3|2', '3>2,2>1,6>5,5>4|6', '3>2,2>1,6>5,5>4|6', '2>1,4>3,6>5|6',
    '2>1,4>3,6>5|6', '2>1,4>3,5>3,6>5|6', '2>1,4>3,5>3,6>5|4', '2>1,4>3,5>3,6>5|2', '3>2,2>1,5>4,6>4|3',
    '3>2,2>1,5>4,6>4|6', '2>1,4>3,5>3,6>3|2', '2>1,4>3,5>3,6>3|6', '2>1,4>3,5>4,6>4|6', '2>1,4>3,5>4,6>4|2',
    '2>1,3>1,4>3,5>1,6>5|6', '2>1,3>1,4>3,5>1,6>5|2', '2>1,3>1,4>1,5>4,6>5|3', '3>2,2>1,6>4,6>5|6', '3>1,3>2,5>4,6>4|3',
    '3>1,3>2,6>4,6>5|3', '2>1,6>3,6>4,6>5|6', '3>2,6>4,6>5|6', '6>3,6>4,6>5|6', '6>4,6>5|6', '3>2,5>4,6>4|6',
    '3>2,5>4,6>4|3', '2>1,5>4,4>3|5', '4>3,6>5|6', '5>4,4>3|5', '6>5|6', '|6'].map(s => {
    const [e, fb] = s.split('|');
    const edges = e ? e.split(',').map(p => p.split('>').map(Number)) : [];
    const mods = [[], [], [], [], [], [], []];
    edges.forEach(([f, t]) => mods[t].push(f));
    return { mods, fb: +fb, carriers: [1, 2, 3, 4, 5, 6].filter(o => !edges.some(([f]) => f === o)) };
  });
  const INIT = (() => {
    const d = new Uint8Array(156);
    for (let n = 6; n >= 1; n--) {
      const o = (6 - n) * 21;
      d.set([99, 99, 99, 99, 99, 99, 99, 0, 39, 0, 0, 0, 0, 0, 0, 0, n === 1 ? 99 : 0, 0, 1, 0, 7], o);
    }
    d.set([99, 99, 99, 99, 50, 50, 50, 50, 0, 0, 1, 35, 0, 0, 0, 1, 0, 3, 24], 126);
    [...'INIT VOICE'].forEach((c, i) => d[145 + i] = c.charCodeAt(0));
    d[155] = 63;
    return d;
  })();
  function vmemToVced(b) {
    const d = new Uint8Array(156);
    for (let n = 6; n >= 1; n--) {
      const s = (6 - n) * 17, o = (6 - n) * 21;
      for (let i = 0; i < 11; i++) d[o + i] = b[s + i] & 127;
      d[o + 11] = b[s + 11] & 3; d[o + 12] = (b[s + 11] >> 2) & 3;
      d[o + 13] = b[s + 12] & 7; d[o + 20] = (b[s + 12] >> 3) & 15;
      d[o + 14] = b[s + 13] & 3; d[o + 15] = (b[s + 13] >> 2) & 7;
      d[o + 16] = b[s + 14] & 127; d[o + 17] = b[s + 15] & 1; d[o + 18] = (b[s + 15] >> 1) & 31; d[o + 19] = b[s + 16] & 127;
    }
    for (let i = 0; i < 8; i++) d[126 + i] = b[102 + i] & 127;
    d[134] = b[110] & 31; d[135] = b[111] & 7; d[136] = (b[111] >> 3) & 1;
    d[137] = b[112] & 127; d[138] = b[113] & 127; d[139] = b[114] & 127; d[140] = b[115] & 127;
    d[141] = b[116] & 1; d[142] = (b[116] >> 1) & 7; d[143] = (b[116] >> 4) & 7; d[144] = b[117] & 127;
    for (let i = 0; i < 10; i++) d[145 + i] = b[118 + i] & 127;
    d[155] = 63;
    return d;
  }
  // Fitted to the unit (test_soft_probe.py): feedback strength, and the gentle treble roll-off of its output.
  const FB_SCALE = 0.25, OUT_LP_HZ = 5600;     // FB 1-7 harmonics within 1.3 dB; response within 0.5 dB to 13.6 kHz
  // ...and of the bass: a first-order high-pass at 20 Hz (vst/synth_check.py: -1.4 dB at 33 Hz, -3.9 at 16, -8.4 at 8).
  const OUT_HP_HZ = 20;
  // Melodee's FM6 renderers (FM1Core.FM6): MARK I's quarter-wave log-sine and exponent ROMs (1024 each, 1/1024 octave)
  // and OPL's (256 each, 1/256 octave), as tools/gen_tables.py of github.com/keremimo/melodee makes them.
  const MK1_LOG = Uint16Array.from({ length: 1024 }, (_, i) => Math.round(-1024 * Math.log2(Math.sin((i + 0.5) / 1024 * Math.PI / 2))));
  const MK1_EXP = Uint16Array.from({ length: 1024 }, (_, j) => Math.round(4096 * Math.pow(2, (1023 - j) / 1024)));
  const OPL_LOG = Uint16Array.from({ length: 256 }, (_, i) => Math.round(-256 * Math.log2(Math.sin((i + 0.5) / 256 * Math.PI / 2))));
  const OPL_EXP = Uint16Array.from({ length: 256 }, (_, j) => Math.round(2048 * Math.pow(2, -j / 256)));
  return { SIN, SIN_N, EXP, scaleOut, VEL, EXPSCALE, PLV, PRATE, PMS, AMS, LFO_HZ, LFO_SPEED_HZ, ALG, INIT, vmemToVced, FB_SCALE, OUT_LP_HZ, OUT_HP_HZ,
    MK1_LOG, MK1_EXP, OPL_LOG, OPL_EXP };
})();

// The FM-1's effect section, driven by CC 0-23 on the effect channel (same map as the hardware, FINDINGS.md):
// 0-3 filter on/type(LP,BP,HP)/cutoff 0-107/Q 0-10 · 4-7 reverb on/type(room,hall,plate)/decay/mix ·
// 8-11 delay on/decay/rate/mix · 12-15 distortion on/gain/tone/level · 16-19 chorus on/freq/depth/mix ·
// 20-23 phaser on/freq/depth/mix. Chain: distortion -> filter -> chorus -> phaser -> delay -> reverb.
// The unit's algorithms are unpublished: these are standard designs with ranges picked to feel alike, except the
// distortion level, which follows the measured trim (level 20 = about -14 dB, i.e. ~0.47 dB per step from 50).
class FM1Fx {
  constructor(sr) {
    this.sr = sr;
    this.cc = new Uint8Array(24);
    [[2, 80], [3, 2], [5, 1], [6, 50], [7, 30], [9, 40], [10, 40], [11, 30], [13, 30], [14, 50], [15, 50],
      [17, 30], [18, 50], [19, 40], [21, 30], [22, 50], [23, 40]].forEach(([k, v]) => this.cc[k] = v);   // panel defaults, all off
    const buf = s => new Float32Array(Math.ceil(s * sr) + 2);
    this.svf = [0, 0]; this.toneZ = 0;
    this.dl = buf(1.05); this.dlw = 0;
    this.chb = buf(0.04); this.chw = 0; this.chPh = 0;
    this.ap = new Float32Array(4); this.apA = 0; this.phPh = 0; this.phFb = 0; this.phN = 0;
    this.combs = [1116, 1188, 1277, 1356].map(n => ({ b: new Float32Array(Math.round(n * sr / 44100 * 1.25)), i: 0, z: 0 }));
    this.aps = [556, 441].map(n => ({ b: new Float32Array(Math.round(n * sr / 44100)), i: 0 }));
    this.update();
  }
  set(n, v) { if (n < 24) { this.cc[n] = v; this.update(); } }
  update() {
    const c = this.cc, sr = this.sr;
    this.distOn = c[12] > 0; this.drive = Math.pow(10, c[13] * 0.36 / 20);
    this.toneA = 1 - Math.exp(-2 * Math.PI * 800 * Math.pow(15, c[14] / 100) / sr); this.level = Math.pow(10, (c[15] - 50) * 0.47 / 20);
    this.filtOn = c[0] > 0; this.ftype = Math.min(2, c[1]);
    this.g = Math.tan(Math.PI * Math.min(sr * 0.45, 20 * Math.pow(2, Math.min(107, c[2]) / 107 * 10)) / sr);
    this.k = 1 / (0.5 + Math.min(10, c[3]) * 1.2);
    this.revOn = c[4] > 0; const size = [0.55, 1, 0.8][Math.min(2, c[5])];
    this.revLen = this.combs.map(cb => Math.max(1, Math.floor(cb.b.length * size)));
    this.revFb = 0.7 + Math.min(100, c[6]) / 100 * 0.27; this.revDamp = [0.35, 0.25, 0.1][Math.min(2, c[5])]; this.revMix = Math.min(100, c[7]) / 100;
    this.dlOn = c[8] > 0; this.dlFb = Math.min(100, c[9]) / 100 * 0.9;
    this.dlLen = Math.min(this.dl.length - 2, Math.round((40 + Math.min(100, c[10]) * 9.6) / 1000 * sr)); this.dlMix = Math.min(100, c[11]) / 100;
    this.chOn = c[16] > 0; this.chRate = 0.1 * Math.pow(50, c[17] / 100); this.chDepth = c[18] / 100 * 0.008 * sr; this.chMix = Math.min(100, c[19]) / 100;
    this.phOn = c[20] > 0; this.phRate = 0.05 * Math.pow(80, c[21] / 100); this.phDepth = Math.min(100, c[22]) / 100; this.phMix = Math.min(100, c[23]) / 100;
  }
  process(buf) {
    const sr = this.sr;
    for (let i = 0; i < buf.length; i++) {
      let x = buf[i];
      if (this.distOn) { x = Math.tanh(x * this.drive); this.toneZ += this.toneA * (x - this.toneZ); x = this.toneZ * this.level; }
      if (this.filtOn) {                                            // state-variable filter (trapezoidal)
        const s = this.svf, g = this.g, k = this.k, a1 = 1 / (1 + g * (g + k)), a2 = g * a1, a3 = g * a2;
        const v3 = x - s[1], v1 = a1 * s[0] + a2 * v3, v2 = s[1] + a2 * s[0] + a3 * v3;
        s[0] = 2 * v1 - s[0]; s[1] = 2 * v2 - s[1];
        x = this.ftype === 0 ? v2 : this.ftype === 1 ? v1 * k : x - k * v1 - v2;
      }
      if (this.chOn) {                                              // modulated delay, 12 ms ± depth
        const b = this.chb, L = b.length;
        b[this.chw] = x; this.chPh = (this.chPh + this.chRate / sr) % 1;
        let r = this.chw - (0.012 * sr + this.chDepth * (0.5 + 0.5 * Math.sin(2 * Math.PI * this.chPh)));
        while (r < 0) r += L;
        const r0 = r | 0, f = r - r0, y = b[r0] * (1 - f) + b[(r0 + 1) % L] * f;
        this.chw = (this.chw + 1) % L;
        x = x * (1 - this.chMix * 0.5) + y * this.chMix * 0.5;
      }
      if (this.phOn) {                                              // 4 swept all-pass stages with feedback
        if ((this.phN++ & 15) === 0) {
          this.phPh = (this.phPh + 16 * this.phRate / sr) % 1;
          const f = 300 * Math.pow(2, this.phDepth * 3 * (0.5 + 0.5 * Math.sin(2 * Math.PI * this.phPh))), t = Math.tan(Math.PI * Math.min(f, sr * 0.45) / sr);
          this.apA = (t - 1) / (t + 1);
        }
        let u = x + this.phFb * 0.5;
        for (let k = 0; k < 4; k++) { const y = this.apA * u + this.ap[k]; this.ap[k] = u - this.apA * y; u = y; }
        this.phFb = u;
        x = x * (1 - this.phMix * 0.5) + u * this.phMix * 0.5;
      }
      if (this.dlOn) {
        const b = this.dl, L = b.length;
        let r = this.dlw - this.dlLen; if (r < 0) r += L;
        const y = b[r];
        b[this.dlw] = x + y * this.dlFb; this.dlw = (this.dlw + 1) % L;
        x += y * this.dlMix;
      }
      if (this.revOn) {                                             // 4 damped combs + 2 all-passes (Schroeder/Freeverb)
        let wet = 0;
        const inp = x * 0.03;
        for (let k = 0; k < 4; k++) {
          const c = this.combs[k], y = c.b[c.i];
          c.z = y * (1 - this.revDamp) + c.z * this.revDamp;
          c.b[c.i] = inp + c.z * this.revFb;
          if (++c.i >= this.revLen[k]) c.i = 0;
          wet += y;
        }
        for (const a of this.aps) { const y = a.b[a.i]; a.b[a.i] = wet + y * 0.5; wet = y - wet; if (++a.i >= a.b.length) a.i = 0; }
        x += wet * this.revMix * 3;
      }
      buf[i] = x;
    }
  }
}

class FM1Core {
  constructor(sr) {
    this.sr = sr;
    this.buf = FM1T.INIT.slice();          // edit buffer (VCED 0..154 + operator mask 155)
    this.bank = null;                      // 32 VCEDs from the last bank dump (program change)
    this.voices = []; this.q = []; this.qs = 0;
    this.sustain = false; this.maxVoices = 16; this.volume = 0.8;
    this.rateK = 44100 / sr;               // DX7 rates were calibrated at 44.1 kHz
    this.fx = new FM1Fx(sr); this.fxCh = 1; // effect channel (0-based; the FM-1 default is channel 2)
    // Firmware profile. 'stock' = M-VAVE V15, 'va' = Baud Girl's FM-1+VA (test_firmware_quirks.py, 2026-09-30):
    // detune 2.8 vs 0.9 cents per DT step; LFO fixed 5.8 Hz vs following the patch / CC 76; CC 7 volume only on 'va'.
    // 'v16' = M-VAVE V16 (FM1Core.V16 below), 'fm6' = the FM6 engine of Melodee (FM1Core.FM6), played by `renderer`.
    this.profile = 'stock'; this.master = 1; this.renderer = 'mark1';
    this.parts = FM1Core.v16Parts();       // V16's eight Voices (unused on the other profiles)
    this.right = null;                     // V16 in stereo: the right side's output stage (finish)
    this.extE = null;                      // another firmware's engine ('cz', 'cas': ext())
    this.env = { on: false, a: 0, d: 0, s: 100, r: 0 };   // FM-1+VA's envelope (envStep), as the unit starts: off
    this.tune = 0;                         // semitones added to every ratio operator's pitch (FMX tunes its engines apart)
    this.lead = 0;                         // how far ahead of the sample clock this core runs, 0..1 sample (FMXMix.clean)
    this.rand = Math.random;               // the dice (sample-and-hold LFO): cores that run staggered share theirs
  }

  // ---- MIDI in ----
  queue(bytes, frame) {                    // schedule a message at an absolute sample frame
    const item = { f: frame, b: bytes, s: this.qs++ };
    let lo = 0, hi = this.q.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (this.q[m].f <= frame) lo = m + 1; else hi = m; }
    this.q.splice(lo, 0, item);
  }
  midi(b) {
    const st = b[0], type = st & 0xF0;
    if (this.isExt()) { const x = this.ext(); if (x) x.e.midi(b); return; }   // (another firmware's: its own SysEx too)
    if (st === 0xF0) return this.sysex(b);
    if (this.profile === 'v16') return this.midiV16(b);
    if (type === 0x90 && b[2] > 0) return this.noteOn(b[1], b[2]);
    if (type === 0x80 || type === 0x90) return this.noteOff(b[1]);
    if (type === 0xB0 && (st & 15) === this.fxCh && b[1] < 24) return this.fxSet(b[1], b[2]);
    if (type === 0xB0 && this.profile === 'va') {                   // FM-1+VA controllers on the MIDI channel
      const v = b[2], to99 = Math.round(v * 99 / 127);
      if (b[1] === 7) { this.master = Math.pow(v / 127, 1.09); return; }  // measured: 64 = -6.5 dB, 32 = -12 dB
      if (b[1] === 76) { this.buf[137] = to99; for (const x of this.voices) x.lfo.f = this.lfoHz(to99); return; }
      if (b[1] === 77) { this.buf[139] = to99; for (const x of this.voices) { x.lfo.pmd = to99 / 99 * FM1T.PMS[this.buf[143]]; x.lfoActive = true; } return; }
      if (b[1] === 78) { this.buf[138] = to99; return; }
      // The knob controllers, as measured on the unit (test_knob_ccs.py, FINDINGS.md): feedback and algorithm are
      // written to the voice it holds, all 128 values read back. Feedback reaches the notes that are sounding; a new
      // algorithm is for the notes that follow.
      if (b[1] === 71) {
        this.buf[135] = Math.round(v * 7 / 127);
        const fb = this.buf[135] ? FM1T.FB_SCALE * Math.pow(2, this.buf[135] - 8) : 0;
        for (const x of this.voices) x.fbAmt = fb;
        return;
      }
      if (b[1] === 58) { this.buf[134] = v >> 2; return; }
      if (b[1] === 74) return this.brightness(v);
      const part = FM1Core.ENV_CC[b[1]];                             // 73 attack, 75 decay, 70 sustain, 72 release
      if (part) { this.env[part] = Math.round(v * 100 / 127); if (!this.env.on) this.envOn(); return; }
    }
    if (type === 0xB0 && b[1] === 64) { this.sustain = b[2] >= 64; if (!this.sustain) this.voices.forEach(v => v.held && !v.down && this.release(v)); return; }
    if (type === 0xC0) {
      // A preset selected on FM-1+VA brings its own envelope along, and the unit's presets have it off. (The presets
      // themselves are not here: the voice stays, unless a bank was sent.)
      if (this.profile === 'va') this.env = { on: false, a: 0, d: 0, s: 100, r: 0 };
      if (this.bank) this.buf = this.bank[b[1] & 31].slice();
    }
    // Pitch bend and other controllers are ignored.
  }
  sysex(b) {
    // Not the unit's: FMX's word to an engine that keeps its own voice through a program change (fmx.js), which on
    // FM-1+VA would have switched the envelope off. 7D is the manufacturer number set aside for private use.
    if (b[1] === 0x7D && b[2] === 0x45) { if (this.profile === 'va') this.env = { on: false, a: 0, d: 0, s: 100, r: 0 }; return; }
    if (b[1] !== 0x43) return;
    // On V16 a voice goes to the Voices that receive on the channel the message carries (its DX7 device number,
    // which the Workbench sets to the key channel); elsewhere to the one edit buffer.
    const bufs = this.profile === 'v16' ? this.parts.filter(q => q.ch === (b[2] & 15)).map(q => q.buf) : [this.buf];
    if ((b[2] & 0xF0) === 0x10 && b.length >= 7) {                                     // parameter change
      const p = ((b[3] & 3) << 7) | b[4];
      if (p <= 155) for (const d of bufs) d[p] = b[5] & 127;
    } else if ((b[2] & 0xF0) === 0 && b[3] === 0 && b.length >= 6 + 155) {             // single voice (VCED)
      for (const d of bufs) { d.set(b.slice(6, 6 + 155).map(x => x & 127)); d[155] = 63; }
    } else if ((b[2] & 0xF0) === 0 && b[3] === 9 && b.length >= 6 + 4096) {            // 32-voice bank (VMEM)
      this.bank = [];
      for (let k = 0; k < 32; k++) this.bank.push(FM1T.vmemToVced(b.slice(6 + k * 128, 6 + (k + 1) * 128)));
    }
  }

  // ---- other firmwares' own engines: fm1-cz (CZEngine, cz.js) and CAS I/O TONE (CASEngine, cas.js) ----
  // On the profiles 'cz' and 'cas' this core is that firmware: its MIDI goes to the engine (which takes it as the
  // firmware does: DX7 SysEx means nothing to it), and what the engine renders is the output. The engines are those
  // firmwares' own, ported integer for integer (test_cz.cjs, test_cas.cjs hold them to the firmwares' renders), and
  // they run at their 44.1 kHz: here in steps of 16 frames, messages due by a step's start applied before it (up to
  // 0.4 ms late), the result brought to this core's rate by 4-point Hermite interpolation (exact at 44.1 kHz, two
  // frames later). The FM-1's effects and output stage are not theirs: the output is the firmware's, times the page's
  // volume (0.8 = as the firmware plays), clipped as its 16-bit output would be.
  isExt() { return this.profile === 'cz' || this.profile === 'cas'; }
  ext() {
    const kind = this.profile;
    if (this.extE && this.extE.kind === kind) return this.extE;
    const Eng = kind === 'cz' ? (typeof CZEngine !== 'undefined' ? CZEngine : null) : (typeof CASEngine !== 'undefined' ? CASEngine : null);
    if (!Eng) return null;
    const e = new Eng(), N = 16;
    if (kind === 'cz') e.program(0);                // fm1-cz's first tone (INIT)
    this.extE = { kind, e, N, L: new Float32Array(N), R: new Float32Array(N), pos: N, frac: 0, step: 44100 / this.sr,
      hl: [0, 0, 0, 0], hr: [0, 0, 0, 0], buf: new Int32Array(2 * N), l: new Int32Array(N), r: new Int32Array(N), stereo: true };
    return this.extE;
  }
  extPanic() { const x = this.extE; if (x) { if (x.kind === 'cz') x.e.allOff(); else x.e.panic(); } }
  // The next 16 frames of the engine, in [-1, 1] (Q15 / Q23 as the firmwares put them out)
  extStep(x) {
    if (x.kind === 'cz') {
      x.buf.fill(0); x.e.render(x.buf, x.N);
      for (let i = 0; i < x.N; i++) { x.L[i] = x.buf[2 * i] / 32768; x.R[i] = x.buf[2 * i + 1] / 32768; }
    } else {
      x.e.renderLR(x.l, x.stereo ? x.r : null, x.N);
      for (let i = 0; i < x.N; i++) { x.L[i] = x.l[i] / 8388608; x.R[i] = (x.stereo ? x.r[i] : x.l[i]) / 8388608; }
    }
    x.pos = 0;
  }
  extInto(out, start, R) {
    out.fill(0); if (R) R.fill(0);
    const x = this.ext();
    if (!x) { this.q.length = 0; return; }
    x.stereo = !!R;                                  // (CAS's QUAD OUT is stereo; mono, the firmware's mono sum)
    const n = out.length, hl = x.hl, hr = x.hr;
    for (let i = 0; i < n; i++) {
      while (x.frac >= 1) {                         // the engine's next frame into the history
        if (x.pos >= x.N) {
          this.now = start + i;
          while (this.q.length && this.q[0].f <= start + i) this.midi(this.q.shift().b);
          this.extStep(x);
        }
        hl[0] = hl[1]; hl[1] = hl[2]; hl[2] = hl[3]; hl[3] = x.L[x.pos];
        hr[0] = hr[1]; hr[1] = hr[2]; hr[2] = hr[3]; hr[3] = x.R[x.pos];
        x.pos++; x.frac -= 1;
      }
      out[i] = FM1Core.hermite(hl, x.frac);
      if (R) R[i] = FM1Core.hermite(hr, x.frac);
      x.frac += x.step;
    }
  }
  // between h[1] and h[2], t of the way (0..1)
  static hermite(h, t) {
    const c1 = 0.5 * (h[2] - h[0]), c2 = h[0] - 2.5 * h[1] + 2 * h[2] - 0.5 * h[3], c3 = 0.5 * (h[3] - h[0]) + 1.5 * (h[1] - h[2]);
    return ((c3 * t + c2) * t + c1) * t + h[1];
  }
  extFinish(out) {
    const g = this.volume / 0.8 * this.master;
    for (let k = 0; k < out.length; k++) { const y = out[k] * g; out[k] = y > 1 ? 1 : y < -1 ? -1 : y; }
  }

  // ---- Melodee's FM6 ----
  // The six-operator engine of Melodee (github.com/keremimo/melodee, GPL-3.0: fm6_core.c, eng_fm6.c, gen_tables.py;
  // after MSFA/Dexed), read from its source, not measured. Where it differs from the FM-1 as measured here:
  //   - three renderers (Melodee's ENGINE setting, MARK I by default), the same voice heard three ways:
  //     MODERN   floating point: this engine's own operators;
  //     MARK I   a DX7-like chip: the phase to 4096 places, a quarter-wave log-sine ROM (1024, 1/1024 octave) plus the
  //              gain in 1/1024 octave, through an exponent ROM and a shift, operator output in steps of 2^-12 (and
  //              -2^-11 on the negative half where a quiet operator gives 0). Feedback a quarter as strong on
  //              algorithms 4, 6 and 32, and on 4 and 6 it is a loop: operator 4 (5) feeds operator 6, not 6 itself;
  //     OPL      a Yamaha OPL-like chip: the phase to 1024 places, a 256-entry log-sine, the gain in steps of 1/32
  //              octave (0.19 dB, heard on slow fades), output in steps of 2^-10;
  //   - feedback 4 times the FM-1's (Dexed's: the mean of the last two samples times 2^(FB-8), in this engine's units);
  //   - detune by MSFA's curve, 0.0209 e^(-0.396 L) L / 7 octave a step with L = log2 of the note in Hz: ~2 cents a
  //     step at C2, ~1 at A4, ~0.5 at A6 (the FM-1: 2.8 everywhere); fixed-frequency operators ~1 cent a step up;
  //   - the LFO follows the patch (speed, waveform, delay, as FM-1+VA here; key sync restarts it), vibrato at the
  //     DX7's depth (the FM-1's is 0.88 of it); velocity by the DX7 table without the FM-1's 100/128; the pitch EG at
  //     Dexed's rate (21.3, the FM-1's 29.2).
  // Not here: Melodee's macros, portamento, bend and wheel, its envelope's static holds, its own effects and output
  // stage (this engine keeps the FM-1's), the AMS depths (the FM-1's measured ones are used).
  static FM6 = { RENDERERS: { modern: 0, mark1: 1, opl: 2 }, PEG_RATE: 21.3, DETUNE_FIXED: 13457 / 16777216 };
  // MSFA's detune: octaves a detune step for a note of `hz`
  static fm6Detune(hz) { const L = Math.log2(hz); return 0.0209 * Math.exp(-0.396 * L) * L / 7; }
  // One operator's output for phase ph (0..1) and level lv (level units, clamped 0..4096; 3840 = full), as MARK I and
  // OPL make it; in this engine's units (1 = a full-level sine).
  static mk1(ph, lv) {
    const T = FM1T, i = (ph * 4096) | 0;
    let q = i & 1023; if (i & 1024) q = 1023 - q;
    const a = (T.MK1_LOG[q] + Math.floor(1024 + 4 * (3840 - lv)) + ((i & 2048) << 4)) & 0xFFFF;
    let y = (T.MK1_EXP[a & 1023] >> ((a & 0x7FFF) >> 10)) << 13;
    if (a & 0x8000) y = -y - 8192;
    return y * 2.9802322387695312e-8;                // 2^-25
  }
  static opl(ph, lv) {
    const T = FM1T, i = (ph * 1024) | 0;
    let q = i & 255; if (i & 256) q = 255 - q;
    const a = (T.OPL_LOG[q] + 8 * Math.floor(32 + (3840 - lv) / 8) + ((i & 512) << 6)) & 0xFFFF, s = (a & 0x7FFF) >> 8;
    let y = s > 31 ? 0 : T.OPL_EXP[a & 255] >> s;
    if (a & 0x8000) y = -y - 1;
    return y * 0.0009765625;                         // 2^-10
  }

  // ---- M-VAVE V16 ----
  // From M-VAVE's release notes for V16 (2026-10-20); nothing of it is measured (the unit here runs FM-1+VA):
  //   - eight Voices ("parts" here) in place of one, each with its own preset, on/off, MIDI receive channel, level,
  //     pan and a fine tune of ±100 cents; Voices on one channel layer;
  //   - 20 notes shared by all of them (V15: 16 here, as measured);
  //   - the effects on CC 70-93 of the effect channel, four a effect in the old order (filter 70-73, reverb 74-77,
  //     delay 78-81, distortion 82-85, chorus 86-89, phaser 90-93; the notes do not say which CC of a group is
  //     which: taken here as on the old map, on/type/.. = 70 + the old number). CC 0-23 no longer reach them;
  //   - CC 7 master volume, CC 11 expression of the Voices on that channel, CC 121 puts expression back to 127;
  //   - notes 0-26 on the effect channel light the keys' LEDs and make no sound;
  //   - no change to the synthesis: detune, LFO and envelopes are V15's here.
  // Not stated, so chosen here: Voice N listens on channel N and all are on; level 0-100 (100 = V15's level, linear
  // amplitude); pan -50..50, constant power with the centre at full level on both sides; CC 7 is global, on any
  // channel, on FM-1+VA's measured curve; the pedal holds the Voices of its channel; a program change selects the
  // voice of the last bank sent for the Voices of its channel. Pitch bend and the mod wheel are ignored, as ever.
  static V16 = { PARTS: 8, POLY: 20, FX_CC: 70 };
  static v16Parts() {
    return Array.from({ length: FM1Core.V16.PARTS }, (_, i) =>
      ({ on: true, ch: i, level: 100, pan: 0, fine: 0, expr: 1, sustain: false, buf: FM1T.INIT.slice() }));
  }
  static copyParts(ps) { return ps.map(q => ({ ...q, buf: q.buf.slice() })); }
  // The Voices' settings from the page: [{ on, ch, level, pan, fine }...]; what each holds (voice, expression) stays.
  setParts(list) {
    const clamp = (x, lo, hi, d) => Number.isFinite(+x) ? Math.max(lo, Math.min(hi, +x)) : d;
    list.slice(0, FM1Core.V16.PARTS).forEach((s, i) => {
      const q = this.parts[i];
      q.on = s.on !== false; q.ch = clamp(s.ch, 0, 15, i) | 0;
      q.level = clamp(s.level, 0, 100, 100); q.pan = clamp(s.pan, -50, 50, 0); q.fine = clamp(s.fine, -100, 100, 0);
    });
    for (const v of this.voices) if (v.part) this.partGain(v);
  }
  // A voice's gains from its Voice: g (mono), gl and gr (stereo).
  partGain(v) {
    const q = v.part, g = q.level / 100 * q.expr, a = (q.pan + 50) / 100 * Math.PI / 2;
    v.g = g; v.gl = g * Math.cos(a) * Math.SQRT2; v.gr = g * Math.sin(a) * Math.SQRT2;
  }
  poly() { return this.profile === 'v16' ? FM1Core.V16.POLY : this.maxVoices; }
  fxSet(n, v) { this.fx.set(n, v); if (this.right) this.right.fx.set(n, v); }
  midiV16(b) {
    const st = b[0], type = st & 0xF0, ch = st & 15, fx = FM1Core.V16.FX_CC;
    if (type === 0xB0 && ch === this.fxCh && b[1] >= fx && b[1] < fx + 24) return this.fxSet(b[1] - fx, b[2]);
    if ((type === 0x80 || type === 0x90) && ch === this.fxCh && b[1] <= 26) return;    // the keys' LEDs
    const parts = this.parts.filter(q => q.ch === ch);
    if (type === 0x90 && b[2] > 0) { for (const q of parts) if (q.on) { this.noteOn(b[1], b[2], q); this.voices[this.voices.length - 1].ch = ch; } return; }
    if (type === 0x80 || type === 0x90) {                 // by the channel the note came on (its Voice may have moved since)
      for (const v of this.voices) if (v.key === b[1] && v.down && v.ch === ch) {
        if (v.part.sustain) { v.held = true; v.down = false; } else this.release(v);
      }
      return;
    }
    if (type === 0xB0) {
      const c = b[1], x = b[2];
      if (c === 7) { this.master = Math.pow(x / 127, 1.09); return; }
      if (c === 11 || c === 121) {
        for (const q of parts) q.expr = c === 121 ? 1 : x / 127;
        for (const v of this.voices) if (parts.includes(v.part)) this.partGain(v);
        return;
      }
      if (c === 64) {
        for (const q of parts) q.sustain = x >= 64;
        for (const v of this.voices) if (parts.includes(v.part) && !v.part.sustain && v.held && !v.down) this.release(v);
      }
      return;
    }
    if (type === 0xC0 && this.bank) for (const q of parts) q.buf = this.bank[b[1] & 31].slice();
  }

  // FM-1+VA's brightness (CC 74), as read back from the unit (FINDINGS.md): the modulators of the algorithm in force,
  // which is every operator that is not a carrier, switched on or not, move together by as much as takes the mean of
  // their levels (rounded, a half upwards) to round(value * 99 / 127). Each stops at 0 and at 99, so a level that was
  // stopped is not where it was when the knob comes back. Carriers stay; algorithm 32 has no modulator to move.
  // The notes that are sounding move with it.
  brightness(v) {
    const car = FM1T.ALG[this.buf[134] & 31].carriers, mods = [1, 2, 3, 4, 5, 6].filter(n => !car.includes(n));
    if (!mods.length) return;
    const ol = n => (6 - n) * 21 + 16, sum = mods.reduce((t, n) => t + this.buf[ol(n)], 0);
    const d = Math.round(v * 99 / 127) - Math.floor((2 * sum + mods.length) / (2 * mods.length));
    if (!d) return;
    for (const n of mods) {
      const p = ol(n), was = this.buf[p];
      this.buf[p] = Math.max(0, Math.min(99, was + d));
      const units = (FM1T.scaleOut(this.buf[p]) - FM1T.scaleOut(was)) << 5;
      for (const x of this.voices) {
        const o = x.ops[n];
        o.olUnits += units; o.level = Math.max(16, o.level + units);
        if (o.ix <= 3) this.advance(o, o.ix);
      }
    }
  }

  // FM-1+VA's envelope (CC 73 attack, 75 decay, 70 sustain, 72 release, each round(value * 100 / 127)), measured on
  // the unit's audio (test_knob_ccs.py, FINDINGS.md). It is off until one of the four arrives, and a selected preset
  // switches it off again. On, it is a gain on the whole voice, one for every note, in straight lines of amplitude:
  //   attack   from nothing to full in 8 ms a step (0: at once);
  //   decay    from full to the sustain level in 100 ms + 8 ms a step, the same time wherever that level is;
  //   sustain  10 % of full + 0.7 % a step (so 80 % at 100, and never silent);
  //   release  to nothing in 100 ms + 19.2 ms a step.
  // Each is worked out from the time the note has spent in that stage and the knobs as they are now, so a knob moved
  // under a note is heard at once, as a jump: a shorter attack or decay may be over already, a held note follows the
  // sustain knob. The release starts from the level the attack or the decay last gave (egL), which is not where a
  // held note is if the sustain knob has moved since, or if the decay was cut short.
  // The unit keeps all this going while the envelope is off, on the values it starts with (decay 0 to sustain 100).
  // When the envelope comes on, the notes held start it from the attack, and the notes let go start their release.
  // The voice's own envelopes run under it: a voice that ends at once is not held by a long release here, and a long
  // release of the voice's own is cut to this one's.
  static ENV_CC = { 73: 'a', 75: 'd', 70: 's', 72: 'r' };
  envOn() {
    this.env.on = true;
    for (const v of this.voices) {
      const key = v.down || v.held;
      v.egSt = key ? 0 : 3; v.egT = 0; v.egEnd = false;
      if (key) v.egL = this.env.a ? 0 : 1;
      v.egG = v.egTo = v.egL; v.egStep = 0;
    }
  }
  envStep(v, n) {                                   // n samples on: the gain the voice reaches by the next call
    const e = this.env, sr = this.sr, sus = 0.1 + 0.007 * e.s;
    let g;
    v.egT += n;
    if (v.egSt === 0) {
      const T = 0.008 * e.a * sr;
      if (v.egT >= T) { v.egSt = 1; v.egT = 0; g = v.egL = 1; } else g = v.egL = v.egT / T;
    } else if (v.egSt === 1) {
      const T = (0.1 + 0.008 * e.d) * sr;
      if (v.egT >= T) { v.egSt = 2; g = sus; } else g = v.egL = 1 - (1 - sus) * v.egT / T;
    } else if (v.egSt === 2) g = sus;
    else {
      const T = (0.1 + 0.0192 * e.r) * sr;
      v.egEnd = v.egT >= T;
      g = v.egEnd ? 0 : v.egL * (1 - v.egT / T);
    }
    v.egG = v.egTo; v.egTo = g; v.egStep = (g - v.egG) / 32;
  }

  // FM-1+VA LFO speed in Hz for LFS 0-99
  lfoHz(lfs) { return FM1T.LFO_SPEED_HZ[Math.max(0, Math.min(99, lfs))]; }

  // ---- voices ----
  noteOn(key, vel, part = null) {                  // part: the V16 Voice that plays it (its voice, level, pan, fine tune)
    const T = FM1T, p = part ? part.buf : this.buf, sr = this.sr;
    if (this.voices.length >= this.poly()) {                         // steal: a released voice first, else the oldest
      let k = this.voices.findIndex(v => !v.down && !v.held);
      if (k < 0) k = 0;
      this.voices.splice(k, 1);
    }
    const note = Math.max(0, Math.min(127, key + p[144] - 24));
    const alg = T.ALG[p[134] & 31];
    const v = { key, note, down: true, held: false, age: 0, ops: [null], alg, fbOp: alg.fb, fb1: 0, fb2: 0, y: new Float64Array(7),
      fbAmt: p[135] ? FM1T.FB_SCALE * Math.pow(2, p[135] - 8) : 0, ctr: 0, baseHz: 440 * Math.pow(2, (note - 69) / 12),
      part, fine: part ? part.fine / 100 : 0, g: 1, gl: 1, gr: 1, fbSrc: alg.fb };
    if (part) this.partGain(v);
    const fm6 = this.profile === 'fm6', mk1 = fm6 && this.renderer === 'mark1', algN = (p[134] & 31) + 1;
    if (fm6) {                                       // Dexed's feedback; MARK I's quarter and loops (FM1Core.FM6)
      const weak = mk1 && (algN === 4 || algN === 6 || algN === 32);
      v.fbAmt = p[135] ? Math.pow(2, p[135] - (weak ? 10 : 8)) : 0;
      if (mk1 && algN === 4) v.fbSrc = 4; else if (mk1 && algN === 6) v.fbSrc = 5;
    }
    const detOct = fm6 ? FM1Core.fm6Detune(v.baseHz) : 0;
    const rateScale = sens => (Math.min(31, Math.max(0, Math.floor(note / 3) - 7)) * sens) >> 3;
    for (let n = 1; n <= 6; n++) {
      const o = (6 - n) * 21;
      const R = [p[o], p[o + 1], p[o + 2], p[o + 3]], L = [p[o + 4], p[o + 5], p[o + 6], p[o + 7]];
      // keyboard level scaling
      const off = note - p[o + 8] - 17;
      const curve = (group, depth, c) => {
        let s = (c === 0 || c === 3) ? (group * depth * 329) >> 12 : (T.EXPSCALE[Math.min(group, 32)] * depth * 329) >> 15;
        return c < 2 ? -s : s;
      };
      const kls = off >= 0 ? curve((off + 1) / 3 | 0, p[o + 10], p[o + 12]) : curve(-(off - 1) / 3 | 0, p[o + 9], p[o + 11]);
      let olUnits = Math.max(0, Math.min(127, T.scaleOut(p[o + 16]) + kls)) << 5;
      // velocity: the FM-1 scales it to 0-99 (x 100 / 128) and then uses Dexed's table, so 127 gives the stored level
      // and nothing boosts above it (measured at 43 velocities, KVS 7 and 3: within 0.2 dB, test_velocity_lfo.py)
      olUnits += ((p[o + 15] * (T.VEL[(fm6 ? Math.min(127, vel) : Math.min(127, vel) * 100 >> 7) >> 1] - 239) + 7) >> 3) << 4;
      const mode = p[o + 17], fc = p[o + 18], ff = p[o + 19], dt = p[o + 20];
      const op = {
        on: (p[155] >> (6 - n)) & 1, R, L, olUnits, rs: rateScale(p[o + 13]), ams: T.AMS[p[o + 14]],
        fixed: mode ? Math.pow(10, fc & 3) * Math.pow(10, ff / 100) * (fm6 && dt > 7 ? Math.pow(2, (dt - 7) * FM1Core.FM6.DETUNE_FIXED) : 1) : 0,
        ratio: (fc === 0 ? 0.5 : fc) * (1 + ff / 100) * (fm6 ? Math.pow(2, (dt - 7) * detOct) : Math.pow(2, (dt - 7) * (this.profile === 'va' ? 0.9 : 2.8) / 1200)),
        phase: 0, dph: 0, level: 0, target: 0, inc: 0, rising: false, ix: 0,
      };
      v.ops.push(op);
      this.advance(op, 0);
    }
    v.peg = { level: T.PLV[p[133]], ix: 0, target: 0, inc: 0, rising: false, R: [p[126], p[127], p[128], p[129]], L: [p[130], p[131], p[132], p[133]] };
    v.pegActive = v.peg.L.some(x => x !== 50);
    this.pegAdvance(v.peg, 0);
    const va = this.profile === 'va' || fm6, lf = va ? this.lfoHz(p[137]) : T.LFO_HZ;
    v.lfo = { f: lf, ph: fm6 && p[141] ? 0 : ((this.now || 0) * lf / sr) % 1,   // free-running: phase at note-on depends on the time
      wave: va ? p[142] : 4, sh: 0, delay: va ? Math.pow(p[138] / 99, 2) * 4 * sr : 0, ramp: va ? Math.max(1, Math.pow(p[138] / 99, 2) * 2 * sr) : 1,
      pmd: p[139] / 99 * T.PMS[p[143]] / (fm6 ? 0.88 : 1), amd: p[140] / 99, t: 0 };
    v.lfoActive = v.lfo.pmd > 0 || v.lfo.amd > 0;
    this.modUpdate(v, 0);
    v.egSt = 0; v.egT = 0; v.egL = 0; v.egG = 0; v.egTo = 0; v.egStep = 0; v.egEnd = false;   // FM-1+VA's envelope (envStep)
    if (this.lead) for (let k = 1; k <= 6; k++) v.ops[k].phase = this.lead * v.ops[k].dph % 1;   // every sample, `lead` of a sample later
    this.voices.push(v);
  }
  noteOff(key) {
    for (const v of this.voices) if (v.key === key && v.down) {
      if (this.sustain) { v.held = true; v.down = false; } else this.release(v);
    }
  }
  release(v) {
    v.down = false; v.held = false;
    v.egSt = 3; v.egT = 0;
    for (let n = 1; n <= 6; n++) this.advance(v.ops[n], 3);
    this.pegAdvance(v.peg, 3);
  }
  advance(o, ix) {                                  // amplitude envelope stage ix (0-3; 4 = finished)
    o.ix = ix;
    if (ix > 3) return;
    const T = FM1T;
    o.target = Math.max(16, ((T.scaleOut(o.L[ix]) >> 1) << 6) + o.olUnits - 4256);
    o.rising = o.target > o.level;
    const q = Math.min(63, ((o.R[ix] * 41) >> 6) + o.rs);
    o.inc = (4 + (q & 3)) * Math.pow(2, 2 + (q >> 2)) / 65536 * this.rateK;
  }
  pegAdvance(g, ix) {
    g.ix = ix;
    if (ix > 3) return;
    g.target = FM1T.PLV[g.L[ix]];
    g.rising = g.target > g.level;
    g.inc = FM1T.PRATE[g.R[ix]] * 32 / ((this.profile === 'fm6' ? FM1Core.FM6.PEG_RATE : 29.2) * this.sr);          // pitch-EG units (1/32 octave) per sample; 29.2 fitted to the FM-1 (test_peg_sweep.py: 1.37x slower than the DX7 figure 21.3)
  }
  modUpdate(v, n) {                                 // pitch EG + LFO, every 32 samples
    const T = FM1T, g = v.peg;
    if (v.pegActive && (g.ix < 3 || (g.ix < 4 && !v.down && !v.held))) {
      if (g.rising) { g.level += g.inc * n; if (g.level >= g.target) { g.level = g.target; this.pegAdvance(g, g.ix + 1); } }
      else { g.level -= g.inc * n; if (g.level <= g.target) { g.level = g.target; this.pegAdvance(g, g.ix + 1); } }
    }
    let semis = (v.pegActive ? g.level * 12 / 32 : 0) + this.tune + v.fine, am = 0;
    if (v.lfoActive) {
      const l = v.lfo;
      l.t += n; const prev = l.ph; l.ph = (l.ph + l.f * n / this.sr) % 1;
      if (l.ph < prev) l.sh = this.rand() * 2 - 1;
      const x = l.ph;
      const val = [x < 0.5 ? 4 * x - 1 : 3 - 4 * x, 1 - 2 * x, 2 * x - 1, x < 0.5 ? 1 : -1, Math.sin(2 * Math.PI * x), l.sh][l.wave] ?? 0;
      const gain = Math.max(0, Math.min(1, (l.t - l.delay) / l.ramp));
      semis += val * gain * l.pmd;
      am = (1 - val) / 2 * gain * l.amd;
    }
    const mul = Math.pow(2, semis / 12);
    for (let k = 1; k <= 6; k++) {
      const o = v.ops[k];
      o.dph = (o.fixed || v.baseHz * o.ratio * mul) / this.sr;
      o.amod = am * o.ams;
    }
  }
  renderVoice(v, out, i0, i1, R = null) {          // R: the right side (V16 in stereo), out then the left
    const T = FM1T, SIN = T.SIN, N = T.SIN_N, EXP = T.EXP, ops = v.ops, y = v.y, mods = v.alg.mods, car = v.alg.carriers;
    const va = this.profile === 'va', eg = va && this.env.on;
    const rend = this.profile === 'fm6' ? FM1Core.FM6.RENDERERS[this.renderer] || 0 : 0, fbSrc = v.fbSrc;
    for (let i = i0; i < i1; i++) {
      if ((v.ctr++ & 31) === 0) { this.modUpdate(v, 32); if (va) this.envStep(v, 32); }
      for (let k = 6; k >= 1; k--) {
        const o = ops[k];
        if (o.ix < 3 || (o.ix < 4 && !v.down && !v.held)) {          // envelope step (the key or the pedal holds it)
          if (o.rising) {
            if (o.level < 1716) o.level = 1716;
            o.level += (17 - Math.floor(o.level / 256)) * o.inc;
            if (o.level >= o.target) { o.level = o.target; this.advance(o, o.ix + 1); }
          } else {
            o.level -= o.inc;
            if (o.level <= o.target) { o.level = o.target; this.advance(o, o.ix + 1); }
          }
        }
        if (!o.on) { y[k] = 0; continue; }
        let m = 0;
        const mk = mods[k];
        for (let j = 0; j < mk.length; j++) m += y[mk[j]];
        m *= 2;                                                      // full-level modulator = 2 cycles (4π)
        if (k === v.fbOp && v.fbAmt) m += (v.fb1 + v.fb2) * v.fbAmt;
        let ph = o.phase + m; ph -= Math.floor(ph);
        const lv = o.level - (o.amod || 0);
        let val;
        if (rend === 0) {
          const x = ph * N, xi = x | 0;
          const s = SIN[xi] + (SIN[xi + 1] - SIN[xi]) * (x - xi);
          val = s * EXP[lv <= 0 ? 0 : lv >= 4096 ? 4096 : lv | 0];
        } else {
          const l = lv <= 0 ? 0 : lv >= 4096 ? 4096 : lv;
          val = rend === 1 ? FM1Core.mk1(ph, l) : FM1Core.opl(ph, l);
        }
        y[k] = val;
        if (k === fbSrc) { v.fb2 = v.fb1; v.fb1 = val; }
        o.phase += o.dph; if (o.phase >= 1) o.phase -= 1;
      }
      let sum = 0;
      for (let j = 0; j < car.length; j++) sum += y[car[j]];
      if (eg) { v.egG += v.egStep; sum *= v.egG; }
      if (R) { out[i] += sum * v.gl; R[i] += sum * v.gr; } else out[i] += sum * v.g;
    }
    v.age += i1 - i0;
  }
  finished(v) {
    if (v.down || v.held) return false;
    if (this.profile === 'va' && this.env.on && v.egEnd) return true;   // FM-1+VA's envelope has closed
    for (const c of v.alg.carriers) { const o = v.ops[c]; if (o.on && o.ix < 4 && o.level > 900) return false; }
    return true;
  }
  // Render out.length samples starting at absolute frame `start`; messages are applied at their exact sample. Given
  // R, V16 renders in stereo (out the left side, R the right: its Voices' pan); otherwise R gets a copy of out.
  render(out, start, R = null) {
    if (this.isExt()) { this.extInto(out, start, R); this.extFinish(out); if (R) this.extFinish(R); return; }
    const st = R && this.profile === 'v16';
    if (st && !this.right) {                          // the right side's own output stage, its effects as the left's
      this.right = { fx: new FM1Fx(this.sr) };
      this.right.fx.cc.set(this.fx.cc); this.right.fx.update();
    }
    this.voicesInto(out, start, st ? R : null); this.finish(out);
    if (st) this.finish(R, this.right); else if (R) R.set(out);
  }
  // The voices alone, as the operators make them (what fold-over there is, is in here).
  voicesInto(out, start, R = null) {
    out.fill(0); if (R) R.fill(0);
    const n = out.length;
    let i = 0;
    while (i < n) {
      this.now = start + i;
      while (this.q.length && this.q[0].f <= start + i) this.midi(this.q.shift().b);
      const j = this.q.length ? Math.min(n, Math.max(i + 1, this.q[0].f - start)) : n;
      for (const v of this.voices) this.renderVoice(v, out, i, j, R);
      i = j;
    }
    this.voices = this.voices.filter(v => !this.finished(v));
  }
  // The output stage: the level, the unit's treble roll-off, the effects, the unit's bass roll-off, the limiter.
  // `s` holds its filters' state and its effects: the core itself, or V16's right side.
  finish(out, s = this) {
    const n = out.length, g = 0.2 * this.volume * this.master;
    if (FM1T.OUT_LP_HZ) {                                // the unit's output rolls off the treble (one-pole low-pass)
      const a = 1 - Math.exp(-2 * Math.PI * FM1T.OUT_LP_HZ / this.sr);
      for (let k = 0; k < n; k++) { s.lpZ = (s.lpZ || 0) + a * (out[k] - (s.lpZ || 0)); out[k] = s.lpZ * g; }
    } else for (let k = 0; k < n; k++) out[k] *= g;
    s.fx.process(out);
    // The high-pass also takes out the slow offset of a feedback operator beating against a carrier a few cents away
    // (up to -5 dB of the signal on a library lead), which the unit does not have (FINDINGS.md). Below -200 dB its own
    // decay is cut off, so that silence is zeros. The plugin's port does the same (vst/src/synth.rs).
    const r = Math.exp(-2 * Math.PI * FM1T.OUT_HP_HZ / this.sr);
    let x1 = s.hpX || 0, y1 = s.hpY || 0;
    for (let k = 0; k < n; k++) {
      const x = out[k];
      y1 = x - x1 + r * y1; x1 = x;
      if (Math.abs(y1) < 1e-10) y1 = 0;
      out[k] = y1;
    }
    s.hpX = x1; s.hpY = y1;
    // A high-pass can overshoot its input on a loud transient. Limit last, so effects cannot clip the audio output.
    for (let k = 0; k < n; k++) out[k] = Math.tanh(out[k]);
  }
}

// FMX Room: the engines as FM-1s standing in a room, heard through a pair of microphones (settings in fmx.js, the
// floor plan in fmxui.js). Each engine reaches each microphone along its direct path and off the walls (image sources:
// 4 paths for one bounce, 12 for two, 24 for three), each path a delay (its length at 343 m/s) and a gain: 1/distance
// (an engine 2 m away is as loud as in the stereo placement), the walls' reflectivity once per bounce, the
// microphone's pick-up for that direction, and how much the engine sends that way (its beam and its aim).
// Reflections come through the walls' damping, and every path through the air, which takes the treble off long ones
// (one-pole low-passes).
// The same note from engines at different distances arrives at different times and the sum cancels at some
// frequencies (comb filtering): that is the phase the room is for. The microphones' spacing makes time differences
// between left and right, their angles level differences.
// Moving: Spin turns the arrangement (about its centre, about the microphones, or each engine on the spot: then only
// its aim turns), at a steady rate reached with inertia, swaying, or wheeling a quarter turn every few bars; March
// carries it along a street (the room open at both ends, its depth the street's width) past the microphones. A moving
// FM-1 is heard from where it was when it played: each path's delay is solved for that moment (retarded time), so
// reading the delay line gives a moving source's Doppler shift, f / (1 - v/c) for v towards the microphone, and its
// level is 1/distance times (1 - v/c)^-2 (convective amplification: louder coming, quieter going). A move by hand
// glides at most SPEED m/s: heard as a move, never a click.
// Depth: `doppler` scales how far a path's delay follows the motion (0: it stays what it is with the band where it was
// arranged, so no shift; 1: as it is; 2: twice the shift), `distance` is the power of 1/distance (0: as loud anywhere).
const FMXRoom = (() => {
  const C = 343, R_REF = 2, R_MIN = 0.25, SPEED = 12, MAX_ORDER = 3, MAX_SPEED = 40, MAX_REACH = 80;
  const STRIDE = 4;                                       // per path: delay (samples), gain, 1 if off a wall, air pole
  // Microphone pairs: spacing (m), each capsule's angle off the front (degrees, the left one to the left), and how
  // directional (0 omni, 0.5 cardioid): pick-up = 1 - k + k cos(angle off its axis). Mono is one omni on both sides.
  const MICS = {
    ortf: { name: 'ORTF (cardioids 17 cm apart, 110°)', spacing: 0.17, angle: 55, k: 0.5 },
    ab: { name: 'AB (omnis 60 cm apart)', spacing: 0.6, angle: 0, k: 0 },
    xy: { name: 'XY (cardioids together, 90°)', spacing: 0, angle: 45, k: 0.5 },
    mono: { name: 'Mono (one omni)', spacing: 0, angle: 0, k: 0, mono: true },
  };
  const MARCH = { off: 'Off', lr: 'Past, left to right', rl: 'Past, right to left', both: 'Up and down the street' };
  const marching = room => !!(room && room.march && room.march.mode in MARCH && room.march.mode !== 'off');
  // How an engine sends its sound about: what is left of it `floor` behind, and how narrow (`power`) in front; a
  // dipole sends as much backwards as forwards. Gain for a direction whose cosine off the aim is c.
  const BEAMS = {
    omni: { name: 'All round', floor: 1, power: 0 }, wide: { name: 'Wide (a speaker)', floor: 0.25, power: 1 },
    bell: { name: 'Narrow (a horn\'s bell)', floor: 0.1, power: 3 }, dipole: { name: 'Front and back', floor: 0.1, power: 1, both: true },
  };
  const beam = (key, c) => { const b = BEAMS[key] || BEAMS.omni; return b.floor >= 1 ? 1 : b.floor + (1 - b.floor) * (b.both ? Math.abs(c) : Math.pow((1 + c) / 2, b.power)); };
  // Where an engine aims: the way the band faces (the way it marches; up the room when it stands), the other way, at
  // the microphones, or outwards from the band's centre.
  const AIMS = { forward: 'Forward', listener: 'At the microphones', out: 'Outwards', back: 'Backwards' };
  // What the spin turns about: the band's centre, the microphones (an orbit; a marching band turns about its own
  // centre all the same), or each engine on the spot (only its aim turns: a rotary speaker).
  const ABOUT = { band: 'The band\'s centre', mics: 'The microphones', spot: 'Each on the spot' };
  // Spin automation: nothing, a sway of ±angle back and forth once a period, or a wheel of `angle` at the end of every
  // period (over its last two beats). A period is `every` beats at `bpm`.
  const AUTOS = { off: 'Steady', sway: 'Sway back and forth', wheel: 'Wheel every few bars' };
  // Image sources up to `order` bounces, the direct one included; on a street (open at both ends) only off its sides.
  const paths = (order, open = false) => open ? 2 * order + 1 : 2 * order * (order + 1) + 1;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  // Along one axis of a room `size` long, image a (an integer) of a point at p lies at p + a size for even a and at
  // (a + 1) size - p for odd a, |a| bounces away.
  const image = (p, a, size) => (a & 1) === 0 ? p + a * size : (a + 1) * size - p;
  // The air: a path loses treble with its length, as a one-pole low-pass, none up to 5 m, then a cutoff of about
  // 10 kHz at 30 m and 5.5 kHz at 100 m (roughly ISO 9613 at 20 C and 50 % humidity: 0.1 dB/m at 8 kHz). The pole.
  const AIR_FROM = 5, airAt = (r, sr) => Math.exp(-2 * Math.PI * 8000 * Math.sqrt(30 / r) / sr);
  const airPole = (r, sr) => r <= AIR_FROM ? 0 : Math.max(0, airAt(r, sr) - airAt(AIR_FROM, sr));
  // Where the band's centre is along the street after `travelled` metres, in metres from the microphones (+ to the
  // right): `reach` is how far the street goes either side. A pass starts at the far end and starts again there.
  const wrap = (x, p) => ((x % p) + p) % p;
  function marchAt(mode, reach, travelled) {
    const L = 2 * reach;
    if (mode === 'rl') return reach - wrap(travelled, L);
    if (mode === 'both') { const x = wrap(travelled, 2 * L); return -reach + (x < L ? x : 2 * L - x); }
    return -reach + wrap(travelled, L);
  }
  // Which way it is going there: 1 to the right, -1 to the left.
  const marchDir = (mode, reach, travelled) => mode === 'rl' ? -1 : mode === 'both' && wrap(travelled, 4 * reach) >= 2 * reach ? -1 : 1;
  // The turn (radians) spin automation adds `t` seconds into it.
  function autoTurn(auto, t) {
    if (!auto || !(auto.mode in AUTOS) || auto.mode === 'off' || !(auto.every > 0) || t <= 0) return 0;
    const beat = 60 / clamp(+auto.bpm || 120, 20, 400), T = auto.every * beat, a = (+auto.angle || 0) * Math.PI / 180;
    if (auto.mode === 'sway') return a * Math.sin(2 * Math.PI * t / T);
    const n = Math.floor(t / T), turn = Math.min(T, 2 * beat), x = clamp((t - n * T - (T - turn)) / turn, 0, 1);
    return a * (n + x * x * (3 - 2 * x));
  }
  // The fastest that automation turns (radians a second), for how fast paths may change.
  function autoSpeed(auto) {
    if (!auto || !(auto.mode in AUTOS) || auto.mode === 'off' || !(auto.every > 0)) return 0;
    const beat = 60 / clamp(+auto.bpm || 120, 20, 400), T = auto.every * beat, a = Math.abs(+auto.angle || 0) * Math.PI / 180;
    return auto.mode === 'sway' ? a * 2 * Math.PI / T : 1.5 * a / Math.min(T, 2 * beat);
  }

  // The paths from a source to the microphones, written to L and R (Float32Array, STRIDE per path). The source is at
  // (x, y) aiming along `face` (a unit vector); or, given `at`, at(tau, out) says where it was tau seconds ago and
  // where it aimed (out: x, y, aim x, aim y), and each path's delay is solved for the moment the sound left it (by
  // iteration, starting from the delays already in L and R when `guess`).
  // `room` is { w, d, order, refl, mics, listener: [x, y], march, beam, distance }; the listener faces +y.
  // Returns R, or L itself for mono (then both sides are the same).
  const FRONT = [0, 1];
  function trace(room, x, y, gain, sr, L, R, at = null, guess = false, face = FRONT) {
    const m = MICS[room.mics] || MICS.ortf, [lx, ly] = room.listener, order = clamp(room.order | 0, 0, MAX_ORDER);
    const sides = m.mono ? 1 : 2, ax = m.angle * Math.PI / 180, open = marching(room), A = open ? 0 : order;
    const dist = room.distance == null ? 1 : clamp(+room.distance, 0, 2), beamed = room.beam && room.beam !== 'omni' && room.beam in BEAMS;
    const p = [x, y, face[0], face[1]], iters = at ? (guess ? 2 : 5) : 1;
    for (let s = 0; s < sides; s++) {
      const out = s ? R : L, mx = lx + (s ? 1 : -1) * m.spacing / 2, axis = s ? ax : -ax;
      let k = 0;
      for (let a = -A; a <= A; a++) {
        const left = order - Math.abs(a);
        for (let b = -left; b <= left; b++) {
          let tau = guess ? out[k] / sr : 0, dx = 0, dy = 0, r = R_MIN;
          for (let it = 0; it < iters; it++) {
            if (at) at(tau, p);
            dx = image(p[0], a, room.w) - mx; dy = image(p[1], b, room.d) - ly;
            r = Math.max(R_MIN, Math.hypot(dx, dy)); tau = r / C;
          }
          const bounces = Math.abs(a) + Math.abs(b), pick = 1 - m.k + m.k * Math.cos(Math.atan2(dx, dy) - axis);
          // the image aims where the engine does, mirrored in every wall it is behind; it sends towards the microphone
          const sent = beamed ? beam(room.beam, -((a & 1 ? -p[2] : p[2]) * dx + (b & 1 ? -p[3] : p[3]) * dy) / Math.max(1e-9, Math.hypot(dx, dy))) : 1;
          out[k] = Math.max(1, tau * sr);
          out[k + 1] = gain * (dist === 1 ? R_REF / r : Math.pow(R_REF / r, dist)) * Math.pow(room.refl, bounces) * pick * sent;
          out[k + 2] = bounces ? 1 : 0;
          out[k + 3] = airPole(r, sr) * Math.min(1, dist);
          k += STRIDE;
        }
      }
    }
    return m.mono ? L : R;
  }
  const centre = (pos, n) => {
    let cx = 0, cy = 0;
    for (let i = 0; i < n; i++) { cx += pos[i][0] / n; cy += pos[i][1] / n; }
    return [cx, cy];
  };
  // Where engine e stands and where it aims (out: x, y, aim x, aim y): its place in the arrangement, turned by `turn`
  // (radians) about what room.about says (`c` is the centre of the engines), and on a march with the band's centre
  // `along` metres along the street from the microphones, going `dir` (1 right, -1 left). Kept 10 cm from the walls
  // (as fmx.js keeps everyone); a street has no ends.
  function pose(room, e, c, turn, along, out, dir = 1) {
    const cs = Math.cos(turn), sn = Math.sin(turn), on = along !== null, [lx, ly] = room.listener;
    const about = room.about === 'spot' ? 'spot' : room.about === 'mics' && !on ? 'mics' : 'band';
    const px = about === 'mics' ? lx : c[0], py = about === 'mics' ? ly : c[1];       // what it turns about
    const dx = room.pos[e][0] - px, dy = room.pos[e][1] - py;
    const ox = about === 'spot' ? dx : cs * dx - sn * dy, oy = about === 'spot' ? dy : sn * dx + cs * dy;
    out[0] = on ? lx + along + ox : clamp(px + ox, 0.1, room.w - 0.1);
    out[1] = clamp(py + oy, 0.1, room.d - 0.1);
    // the way the band faces, turned as it turns; then the engine's aim
    const f0x = on ? dir : 0, f0y = on ? 0 : 1;
    let fx = cs * f0x - sn * f0y, fy = sn * f0x + cs * f0y;
    if (room.aim === 'back') { fx = -fx; fy = -fy; }
    else if (room.aim === 'listener') { const h = Math.hypot(lx - out[0], ly - out[1]); if (h > 1e-6) { fx = (lx - out[0]) / h; fy = (ly - out[1]) / h; } }
    else if (room.aim === 'out') {                          // from the band's centre, turned with the band
      const qx = room.pos[e][0] - c[0], qy = room.pos[e][1] - c[1], h = Math.hypot(qx, qy);
      if (h > 1e-6) { fx = (cs * qx - sn * qy) / h; fy = (sn * qx + cs * qy) / h; }
    }
    out[2] = fx; out[3] = fy;
    return out;
  }
  const place = (room, e, n, turn, along = null, dir = 1, out = [0, 0, 0, 1]) => pose(room, e, centre(room.pos, n), turn, along, out, dir);
  // Damping 0..1 is the walls' low-pass from none to 1.5 kHz; the coefficient of the one-pole filter, 1 = none.
  const dampCoef = (damp, sr) => damp <= 0 ? 1 : 1 - Math.exp(-2 * Math.PI * 16000 * Math.pow(1.5 / 16, damp) / sr);

  // What the paths do to a sound every engine plays, at the frequencies `hz`: |H| per microphone (fmxui.js draws it).
  // `traced` is a list of [L, R] from trace(), one per engine, all with `count` paths.
  function response(traced, count, hz, sr, coef) {
    const out = [new Float32Array(hz.length), new Float32Array(hz.length)];
    const pole = (re, im, a, w) => {                     // multiply (re, im) by a / (1 - (1 - a) e^-jw)
      const q = 1 - a, dr = 1 - q * Math.cos(w), di = q * Math.sin(w), dm = dr * dr + di * di, hr = a * dr / dm, hi = -a * di / dm;
      return [re * hr - im * hi, re * hi + im * hr];
    };
    hz.forEach((f, j) => {
      const w = 2 * Math.PI * f / sr;
      for (let s = 0; s < 2; s++) {
        let re = 0, im = 0;
        for (const t of traced) {
          const p = t[s];
          for (let k = 0; k < STRIDE * count; k += STRIDE) {
            let v = [Math.cos(w * p[k]) * p[k + 1], -Math.sin(w * p[k]) * p[k + 1]];
            if (p[k + 2]) v = pole(v[0], v[1], coef, w);
            if (p[k + 3]) v = pole(v[0], v[1], 1 - p[k + 3], w);
            re += v[0]; im += v[1];
          }
        }
        out[s][j] = Math.hypot(re, im);
      }
    });
    return out;
  }

  // The room renderer FMXMix uses: a delay line per engine (and a damped copy for the reflections), read along every
  // path with linear interpolation and through the air's low-pass. Delays and gains glide over each block towards
  // where the paths are now.
  class Render {
    constructor(sr, max = 16) {
      this.sr = sr; this.max = max;
      this.size = 1 << Math.ceil(Math.log2(0.6 * sr)); this.mask = this.size - 1;   // the longest path: 0.6 s (205 m)
      const all = STRIDE * paths(MAX_ORDER), each = () => [new Float32Array(all), new Float32Array(all)];
      this.each = each;
      this.dry = []; this.dull = []; this.z = new Float64Array(max); this.air = [];
      this.cur = []; this.tgt = []; this.ref = []; this.n = new Int32Array(max).fill(-1);
      this.room = null; this.count = 1; this.gains = new Float32Array(max).fill(1); this.coef = 1;
      this.spin = 0; this.rate = 0; this.inertia = 0;    // the spin asked for, the spin now (turns a second), seconds to get there
      this.phase = 0;                                    // how far the spin has turned (radians)
      this.auto = null; this.clock = 0;                  // spin automation and how long it has run (seconds)
      this.mono = false; this.c = [0, 0]; this.depth = 1; this.stale = true;
      this.march = null; this.travelled = 0;            // metres the band has marched (FMXRoom.marchAt)
      this.slew = SPEED / C;                             // samples of delay per sample: SPEED m/s
      this.e = 0; this.at = (tau, out) => this.where(this.e, tau, out);
      this.xy = [0, 0, 0, 1]; this.face = [0, 1]; this.known = new Uint8Array(max);   // (known: engines whose arranged paths are worked out)
    }
    // { w, d, order, refl, damp, mics, listener, pos: [[x, y]...], spin (turns a second), inertia (s), about, auto:
    //   { mode, angle, every, bpm }, march: { mode, speed, reach }, beam, aim, doppler, distance, count, gains }
    set(r) {
      const first = !this.room;
      this.room = r; this.count = r.count; this.spin = +r.spin || 0; this.inertia = clamp(+r.inertia || 0, 0, 10);
      if (first || !this.inertia) this.rate = this.spin;
      this.auto = r.auto && r.auto.mode in AUTOS && r.auto.mode !== 'off' ? r.auto : null;
      this.mono = !!(MICS[r.mics] || MICS.ortf).mono;
      this.depth = r.doppler == null ? 1 : clamp(+r.doppler, 0, 2);
      this.march = marching(r) ? { mode: r.march.mode, speed: clamp(+r.march.speed || 0, 0, MAX_SPEED), reach: clamp(+r.march.reach || 50, 1, MAX_REACH) } : null;
      r.gains.forEach((g, e) => { if (e < this.max) this.gains[e] = g; });
      this.coef = dampCoef(r.damp, this.sr);
      this.c = centre(r.pos, this.count);
      this.stale = true;                                 // the paths of the band as arranged (for the Doppler depth)
      // A path may change as fast as anything moves on its own (the march; the spin, its automation, at the
      // arrangement's edge), not only as fast as a move by hand; and with more Doppler, faster.
      let far = 0;
      const [px, py] = r.about === 'mics' && !this.march ? r.listener : this.c;
      if (r.about !== 'spot') for (let e = 0; e < this.count; e++) far = Math.max(far, Math.hypot(r.pos[e][0] - px, r.pos[e][1] - py));
      const v = (this.march ? this.march.speed : 0) + (2 * Math.PI * Math.max(Math.abs(this.spin), Math.abs(this.rate)) + autoSpeed(this.auto)) * far;
      this.slew = Math.max(SPEED, 1.5 * v) * Math.max(1, this.depth) / C;
    }
    tick(n) {
      const dt = n / this.sr;
      this.rate = this.inertia ? this.rate + (this.spin - this.rate) * (1 - Math.exp(-dt / this.inertia)) : this.spin;
      if (Math.abs(this.rate - this.spin) < 1e-6) this.rate = this.spin;
      this.phase = (this.phase + 2 * Math.PI * this.rate * dt) % (2 * Math.PI);
      if (this.auto) this.clock += dt;
      if (this.march) this.travelled += this.march.speed * dt;
    }
    moving() { return !!this.spin || !!this.rate || !!this.auto || !!this.march; }
    // How far the arrangement is turned in all, `back` seconds ago: the spin and its automation.
    turn(back = 0) { return this.phase - 2 * Math.PI * this.rate * back + autoTurn(this.auto, this.clock - back); }
    // The march starts again from the far end: the band is there at once (its paths jump, they do not travel there).
    restart(travelled = 0) { this.travelled = travelled; this.n.fill(-1); }
    // The turn starts again from none, and automation from its beginning (the Player starts a piece).
    rewind(phase = 0) { this.phase = phase; this.clock = 0; }
    along(back = 0) { return this.march ? marchAt(this.march.mode, this.march.reach, this.travelled - this.march.speed * back) : null; }
    // Where engine e was `tau` seconds ago, and where it aimed (turning and marching at the speeds of now).
    where(e, tau, out) {
      const m = this.march, dir = m ? marchDir(m.mode, m.reach, this.travelled - m.speed * tau) : 1;
      return pose(this.room, e, this.c, this.turn(tau), this.along(tau), out, dir);
    }
    // Engine e has been silent for longer than its delay line: its paths go straight to where they are now.
    idle(e) { this.n[e] = -1; }
    // Engine e starts afresh (added, or Panic): nothing left in its delay line to be heard again.
    clear(e) { this.n[e] = -1; this.z[e] = 0; if (this.dry[e]) { this.dry[e].fill(0); this.dull[e].fill(0); } }
    // Add engine e's block x (starting at absolute frame `start`, ending now) to L and R through the room.
    add(e, x, start, L, R) {
      const n = x.length, M = this.mask, room = this.room;
      const P = STRIDE * paths(clamp(room.order | 0, 0, MAX_ORDER), !!this.march);
      if (!this.dry[e]) {
        this.dry[e] = new Float32Array(this.size); this.dull[e] = new Float32Array(this.size);
        this.cur[e] = this.each(); this.tgt[e] = this.each(); this.air[e] = this.each(); this.ref[e] = this.each();
      }
      const dry = this.dry[e], dull = this.dull[e], a = this.coef;
      let z = this.z[e];
      for (let i = 0; i < n; i++) { const j = (start + i) & M; dry[j] = x[i]; z += a * (x[i] - z); dull[j] = z; }
      this.z[e] = z;
      const fresh = this.n[e] !== P, [tl, tr] = this.tgt[e];
      this.n[e] = P;
      const xy = this.xy, face = this.face;
      if (this.moving()) { this.e = e; trace(room, 0, 0, this.gains[e], this.sr, tl, tr, this.at, !fresh); }
      else { this.where(e, 0, xy); face[0] = xy[2]; face[1] = xy[3]; trace(room, xy[0], xy[1], this.gains[e], this.sr, tl, tr, null, false, face); }
      // Doppler depth: a path's delay is what it is with the band as arranged (unturned, in front of the microphones)
      // plus `depth` times what the motion has added since. Still engines are where they were arranged: no change.
      const depth = this.depth, scaled = depth !== 1 && this.moving();
      if (scaled && this.stale) { this.stale = false; this.known.fill(0); }
      if (scaled && !this.known[e]) {
        pose(room, e, this.c, 0, this.march ? 0 : null, xy, 1); face[0] = xy[2]; face[1] = xy[3];
        trace(room, xy[0], xy[1], 1, this.sr, this.ref[e][0], this.ref[e][1], null, false, face);
        this.known[e] = 1;
      }
      const step = this.slew * n, top = this.size - n - 2;
      for (let s = 0; s < (this.mono ? 1 : 2); s++) {
        const c = this.cur[e][s], t = this.tgt[e][s], zs = this.air[e][s], rf = this.ref[e][s], out = s ? R : L;
        if (fresh) { c.set(t); if (scaled) for (let k = 0; k < P; k += STRIDE) c[k] = Math.max(1, rf[k] + depth * (t[k] - rf[k])); zs.fill(0); }
        for (let k = 0; k < P; k += STRIDE) {
          const want = scaled ? Math.max(1, rf[k] + depth * (t[k] - rf[k])) : t[k];
          const d0 = Math.min(c[k], top), d1 = Math.min(top, d0 + clamp(want - d0, -step, step));
          // Coming nearer (the delay shrinking), louder by (1 - v/c)^-2 = (1 - d')^2, d' the delay's change a sample
          const dd = (d1 - d0) / n, g0 = c[k + 1], g1 = t[k + 1] * (1 - dd) * (1 - dd), buf = t[k + 2] ? dull : dry;
          const p0 = c[k + 3], dp = (t[k + 3] - p0) / n, j = k / STRIDE;
          c[k] = d1; c[k + 1] = g1; c[k + 3] = t[k + 3];
          if (g0 === 0 && g1 === 0) continue;
          const dg = (g1 - g0) / n;
          let za = zs[j];
          for (let i = 0; i < n; i++) {
            const p = start + i - d0 - dd * i, q = Math.floor(p), f = p - q, s0 = buf[q & M], v = s0 + f * (buf[(q + 1) & M] - s0);
            za = v + (p0 + dp * i) * (za - v);
            out[i] += (g0 + dg * i) * za;
          }
          zs[j] = za;
        }
      }
    }
  }
  // CPU per path per audio frame (ns), timed like FMX.measure: a spinning engine through the 26 paths of two bounces.
  function measure(now = () => performance.now(), ms = 12) {
    const sr = 48000, r = new Render(sr, 1), x = new Float32Array(128), L = new Float32Array(128), R = new Float32Array(128);
    for (let i = 0; i < 128; i++) x[i] = Math.sin(i / 7);
    const room = { w: 10, d: 8, order: 2, refl: 0.5, damp: 0.5, mics: 'ortf', listener: [5, 2], pos: [[3, 5]], spin: 0.3, count: 1, gains: [1] };
    r.set(room);
    let f = 0;
    const block = () => { r.tick(128); r.add(0, x, f, L, R); f += 128; };
    for (let i = 0; i < 24; i++) block();
    let best = Infinity;
    for (let k = 0; k < 2; k++) {
      const t0 = now(), f0 = f;
      let t = t0;
      while (t - t0 < ms) { for (let i = 0; i < 4; i++) block(); t = now(); }
      best = Math.min(best, (t - t0) * 1e6 / (f - f0) / (2 * paths(2)));
    }
    return best;
  }
  return { C, R_REF, R_MIN, SPEED, MAX_ORDER, MAX_SPEED, MAX_REACH, STRIDE, MICS, MARCH, BEAMS, AIMS, ABOUT, AUTOS, marching, paths, image, airPole,
    beam, marchAt, marchDir, autoTurn, trace, place, centre, dampCoef, response, Render, measure };
})();

// FMX's engines (fmx.js) and their mix: up to 16 FM1Cores, each placed in the stereo field with its own left and right
// gain, or standing in a room (FMXRoom), and one budget of notes for all of them together (what the device renders in
// time, FMX.plan), kept before each block with the notes that start in it counted (shed). Over the budget, the engine
// sounding the most notes drops one: a released note first, else its oldest, as one FM-1 steals.
// An engine with no note, no message due and nothing heard from it for longer than its delay line is not rendered
// (1.2 s: longer than the room's longest path too).
// Clean: an engine may be 2 or 4 cores playing the same thing, each on a clock 1/2 or 1/4 of a sample ahead of the
// one before. Together their samples are the same sound at 2 or 4 times the rate, where the operators' sidebands above
// half the sample rate have room; a low-pass at the engines' own half sample rate (as one branch per core) brings
// them back to one stream. What a single core folds back as stray, out-of-tune tones (aliasing) comes out of the
// cores with opposite signs and cancels; the note itself adds up. The output stage runs once, on the result.
// The sum is limited softly above 0.8 (several engines can add up past full scale on a coherent attack).
class FMXMix {
  constructor(sr, max = 16) {
    this.sr = sr; this.max = max; this.cores = []; this.count = 0; this.budget = 16 * max;
    this.gain = []; this.target = []; this.quiet = []; this.blk = new Float32Array(128);
    this.settings = { volume: 0.8, fxCh: 1, profile: 'stock', renderer: 'mark1' };
    this.space = null;                                  // FMXRoom.Render while the engines stand in a room
    this.stagger = 1; this.twins = []; this.taps = null; this.hist = []; this.acc = new Float32Array(128);
  }
  // The low-pass that brings S staggered streams back to one, as its S branches (branch p for the core p/S of a sample
  // ahead; newest sample first): a windowed sinc at the S-fold rate, -6 dB at 0.46 of the engines' sample rate.
  // y[n] = sum_j h[j] u[S n + S - 1 - j], u the streams interleaved: stream p has the taps j = S - 1 - p + S q.
  static branches(S, T = FMXMix.TAPS) {
    const len = S * T + 1, mid = (len - 1) / 2, fc = 0.46 / S, h = new Float64Array(len);
    let sum = 0;
    for (let j = 0; j < len; j++) {
      const x = j - mid, w = 0.42 - 0.5 * Math.cos(2 * Math.PI * j / (len - 1)) + 0.08 * Math.cos(4 * Math.PI * j / (len - 1));
      h[j] = (x === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * x) / (Math.PI * x)) * w;
      sum += h[j];
    }
    return Array.from({ length: S }, (_, p) => { const b = []; for (let j = S - 1 - p; j < len; j += S) b.push(h[j] / sum); return Float32Array.from(b); });
  }
  // The same dice for every core of an engine (they must stay the same sound).
  static dice(seed) { let s = (seed * 2654435761 + 12345) >>> 0; return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296; }
  // How many cores each engine is: 1 (as ever), 2 or 4. Changing it starts every engine afresh (sounding notes end).
  clean(S) {
    S = S === 2 || S === 4 ? S : 1;
    if (S === this.stagger) return;
    this.stagger = S; this.taps = S > 1 ? FMXMix.branches(S) : null; this.hist = [];
    for (let e = 0; e < this.cores.length; e++) this.twin(e);
  }
  // Engine e's further cores, for the stagger in force: copies of its first, each 1/S of a sample further ahead.
  twin(e) {
    const c = this.cores[e], S = this.stagger, t = this.twins[e] || (this.twins[e] = []);
    c.voices = []; c.lead = 0; c.rand = S > 1 ? FMXMix.dice(e) : Math.random;
    for (let p = 1; p < S; p++) {
      const x = t[p - 1] || (t[p - 1] = new FM1Core(this.sr));
      x.voices = []; x.q = c.q.map(m => ({ ...m })); x.qs = c.qs; x.sustain = c.sustain;
      x.buf = c.buf.slice(); x.bank = c.bank; x.profile = c.profile; x.master = c.master; x.tune = c.tune; x.fxCh = c.fxCh; x.env = { ...c.env };
      x.parts = FM1Core.copyParts(c.parts); x.renderer = c.renderer;
      x.lead = p / S; x.rand = FMXMix.dice(e);
    }
    t.length = S - 1;
    this.hist[e] = null;
  }
  // Engine e's block: its cores' voices through the branches into b (its first core's voices come in as b).
  combine(e, b, start) {
    const S = this.stagger, n = b.length, T = FMXMix.TAPS, H = this.hist[e] || (this.hist[e] = []), twins = this.twins[e];
    if (this.acc.length !== n) this.acc = new Float32Array(n);
    const acc = this.acc;
    acc.fill(0);
    for (let p = 0; p < S; p++) {
      let h = H[p];
      if (!h || h.length !== T + n) h = H[p] = new Float32Array(T + n);
      else h.copyWithin(0, n, n + T);                    // the last T samples of the block before
      if (p) { twins[p - 1].voicesInto(b, start); }
      h.set(b, T);
      const c = this.taps[p], len = c.length;
      for (let i = 0; i < n; i++) {
        let y = 0;
        for (let q = 0, k = T + i; q < len; q++, k--) y += c[q] * h[k];
        acc[i] += y;
      }
    }
    b.set(acc);
  }
  // CPU per tap of the branches per audio frame (ns), timed like FMX.measure.
  static measureClean(now = () => performance.now(), ms = 8) {
    const c = FMXMix.branches(2)[1], h = new Float32Array(FMXMix.TAPS + 128).fill(0.1), acc = new Float32Array(128);
    const block = () => { for (let i = 0; i < 128; i++) { let y = 0; for (let q = 0, k = FMXMix.TAPS + i; q < c.length; q++, k--) y += c[q] * h[k]; acc[i] += y; } };
    for (let i = 0; i < 200; i++) block();
    let best = Infinity;
    for (let r = 0; r < 2; r++) {
      const t0 = now(); let t = t0, blocks = 0;
      while (t - t0 < ms) { for (let i = 0; i < 16; i++) block(); blocks += 16; t = now(); }
      best = Math.min(best, (t - t0) * 1e6 / (blocks * 128) / c.length);
    }
    return best;
  }
  setCount(n) {
    n = Math.max(1, Math.min(this.max, n | 0));
    for (let e = this.count; e < n; e++) {             // a new engine starts out like engine A: voice, bank, effects
      const c = this.cores[e] || (this.cores[e] = new FM1Core(this.sr)), a = this.cores[0];
      c.voices = []; c.q = []; c.sustain = false; c.tune = 0;
      Object.assign(c, this.settings);
      if (a && a !== c) { c.buf = a.buf.slice(); c.bank = a.bank; c.master = a.master; c.parts = FM1Core.copyParts(a.parts); c.fx.cc.set(a.fx.cc); c.fx.update(); }
      this.target[e] = this.target[e] || [0, 0]; this.gain[e] = this.target[e].slice(); this.quiet[e] = 0;
      if (this.space) this.space.clear(e);
      this.twin(e);
    }
    for (let e = n; e < this.count; e++) for (const c of this.group(e)) { c.voices = []; c.q = []; }
    this.count = n;
  }
  // Every core of engine e (its first, and the staggered ones).
  group(e) { return [this.cores[e], ...(this.twins[e] || [])]; }
  set(key, v) {                                         // volume, fxCh, profile, renderer: every engine
    this.settings[key] = v;
    this.cores.forEach((_, e) => { for (const c of this.group(e)) { if (key === 'profile' && c.profile !== v) c.extPanic(); c[key] = v; if (key === 'profile' && v !== 'va' && v !== 'v16' && v !== 'cas') c.master = 1; } });
  }
  v16(list) { this.cores.forEach((_, e) => { for (const c of this.group(e)) c.setParts(list); }); }
  place(lr) { lr.forEach((g, e) => { if (e < this.max) this.target[e] = [g[0], g[1]]; }); }
  // The room's settings (FMXRoom.Render.set), or null for the stereo placement.
  room(r) {
    if (!r) { this.space = null; return; }
    if (!this.space) this.space = new FMXRoom.Render(this.sr, this.max);
    this.space.set(r);
  }
  tune(semis) { semis.forEach((s, e) => { if (this.cores[e]) for (const c of this.group(e)) c.tune = s; }); }
  // (an engine of another firmware's is its first core alone: Clean's stagger is for FM's fold-over)
  queue(e, bytes, frame) { if (e < this.count) for (const c of this.cores[e].isExt() ? [this.cores[e]] : this.group(e)) c.queue(bytes, frame); }
  reset() { this.cores.forEach((_, e) => { for (const c of this.group(e)) { c.voices = []; c.q = []; c.sustain = false; c.extPanic(); } this.hist[e] = null; if (this.space) this.space.clear(e); }); }
  voices() { let n = 0; for (let e = 0; e < this.count; e++) n += this.cores[e].voices.length; return n; }
  // Keep to the budget before the block from `start` to `start + n` is rendered, counting the notes that start in it:
  // the first block of a burst of note-ons is where the cost is. Over the budget, the engine that would sound the most
  // notes drops one: a sounding note (a released one first, else its oldest), or when it has none, the first of its
  // note-ons due, which then never starts (one FM-1 too gives the 17th of 17 note-ons at once the first one's voice).
  shed(start = 0, n = 0) {
    const end = start + n, due = [], will = [];
    const isOn = m => (m.b[0] & 0xF0) === 0x90 && m.b[2] > 0;
    let total = 0;
    for (let e = 0; e < this.count; e++) {
      const c = this.cores[e];
      due[e] = 0;
      if (!c.isExt()) for (const m of c.q) { if (m.f >= end) break; if (isOn(m)) due[e]++; }
      will[e] = c.isExt() ? 0 : Math.min(c.poly(), c.voices.length + due[e]);   // (another firmware's engine: its own voices)          // an engine over its 16 (V16: 20) steals for itself
      total += will[e];
    }
    while (total > this.budget) {
      let z = 0;
      for (let e = 1; e < this.count; e++) if (will[e] > will[z]) z = e;
      const c = this.cores[z];
      if (!will[z]) break;
      if (c.voices.length) {
        let k = c.voices.findIndex(v => !v.down && !v.held);
        if (k < 0) k = 0;
        for (const x of this.group(z)) x.voices.splice(k, 1);        // the same note on every core of the engine
      } else {
        const i = c.q.findIndex(isOn);                                 // the cores of an engine have the same queue
        for (const x of this.group(z)) x.q.splice(i, 1);
        due[z]--;
      }
      const was = will[z];
      will[z] = Math.min(c.poly(), c.voices.length + due[z]);
      total -= was - will[z];
    }
  }
  render(L, R, start) {
    const n = L.length;
    L.fill(0); R.fill(0);
    this.shed(start, n);
    if (this.blk.length !== n) this.blk = new Float32Array(n);
    const b = this.blk, sp = this.space;
    if (sp) sp.tick(n);
    for (let e = 0; e < this.count; e++) {
      const c = this.cores[e], g = this.gain[e], t = this.target[e];
      if (!c.voices.length && !(c.q.length && c.q[0].f < start + n) && this.quiet[e] > this.sr * 1.2) {
        g[0] = t[0]; g[1] = t[1];
        if (sp) sp.idle(e);
        continue;
      }
      if (this.stagger > 1 && !c.isExt()) { c.voicesInto(b, start); this.combine(e, b, start); c.finish(b); } else c.render(b, start);
      let peak = 0;
      if (sp) {
        sp.add(e, b, start, L, R);
        for (let i = 0; i < n; i++) { const x = b[i]; if (x > peak) peak = x; else if (-x > peak) peak = -x; }
      } else {
        const dl = (t[0] - g[0]) / n, dr = (t[1] - g[1]) / n;    // gains glide over the block: no zipper noise
        for (let i = 0; i < n; i++) {
          const x = b[i];
          L[i] += (g[0] + dl * i) * x; R[i] += (g[1] + dr * i) * x;
          if (x > peak) peak = x; else if (-x > peak) peak = -x;
        }
      }
      g[0] = t[0]; g[1] = t[1];
      this.quiet[e] = c.voices.length || peak > 1e-5 ? 0 : this.quiet[e] + n;
    }
    if (sp && sp.mono) R.set(L);
    for (let i = 0; i < n; i++) { L[i] = FMXMix.limit(L[i]); R[i] = FMXMix.limit(R[i]); }
  }
  static limit(x) {
    const a = Math.abs(x);
    return a <= 0.8 ? x : Math.sign(x) * (0.8 + 0.2 * Math.tanh((a - 0.8) / 0.2));
  }
}

FMXMix.TAPS = 16;                                      // taps a branch of the clean filter (a 2- or 4-fold low-pass of 33 or 65)

if (typeof registerProcessor === 'function') {
  registerProcessor('fmx', class extends AudioWorkletProcessor {
    constructor() {
      super();
      this.mix = new FMXMix(sampleRate);
      this.port.onmessage = e => {
        const d = e.data, m = this.mix;
        if (d.count != null) m.setCount(d.count);
        if (d.volume != null) m.set('volume', d.volume);
        if (d.fxCh != null) m.set('fxCh', d.fxCh);
        if (d.profile) m.set('profile', d.profile);
        if (d.v16) m.v16(d.v16);
        if (d.renderer) m.set('renderer', d.renderer);
        if (d.stagger != null) m.clean(d.stagger);
        if (d.place) m.place(d.place);
        if (d.room !== undefined) m.room(d.room);
        if (d.epoch != null) this.epoch = d.epoch;
        if (d.turn != null && m.space) m.space.rewind(d.turn);
        if (d.clock != null && m.space) m.space.clock = d.clock;
        if (d.travel != null && m.space) m.space.restart(d.travel);
        if (d.tune) m.tune(d.tune);
        if (d.notes != null) m.budget = d.notes;
        if (d.reset) m.reset();
        for (const x of d.msgs || []) m.queue(x.e, x.b, Math.round(x.t * sampleRate));
      };
    }
    process(inputs, outputs) {
      const o = outputs[0], sp = this.mix.space;
      this.mix.render(o[0], o[1] || new Float32Array(o[0].length), currentFrame);
      // a moving room tells the page how far it has turned and marched, for the floor plan (about 60 times a second)
      if (sp && sp.moving() && (this.k = (this.k || 0) + 1) % 6 === 0) this.port.postMessage({ phase: sp.turn(), travelled: sp.travelled, at: currentFrame / sampleRate, epoch: this.epoch || 0 });
      return true;
    }
  });
  registerProcessor('fm1', class extends AudioWorkletProcessor {
    constructor() {
      super();
      this.core = new FM1Core(sampleRate);
      this.port.onmessage = e => {
        const d = e.data;
        if (d.volume != null) this.core.volume = d.volume;
        if (d.fxCh != null) this.core.fxCh = d.fxCh;
        if (d.profile) { if (d.profile !== this.core.profile) this.core.extPanic(); this.core.profile = d.profile; if (d.profile !== 'va' && d.profile !== 'v16' && d.profile !== 'cas') this.core.master = 1; }
        if (d.v16) this.core.setParts(d.v16);
        if (d.renderer) this.core.renderer = d.renderer;
        if (d.reset) { this.core.voices = []; this.core.q = []; this.core.sustain = false; this.core.extPanic(); }
        if (d.tune != null) this.core.tune = d.tune;
        for (const m of d.msgs || []) this.core.queue(m.b, Math.round(m.t * sampleRate));
      };
    }
    process(inputs, outputs) {
      const o = outputs[0];
      this.core.render(o[0], currentFrame, o[1] || null);           // V16: in stereo; otherwise o[1] is a copy
      for (let c = 2; c < o.length; c++) o[c].set(o[0]);
      return true;
    }
  });
}
if (typeof module !== 'undefined' && module.exports) module.exports = { FM1Core, FM1T, FMXMix, FMXRoom };
