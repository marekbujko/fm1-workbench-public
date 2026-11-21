package com.fm1.workbench.core

import kotlin.math.*

/**
 * Software FM-1 (port of app/fm1-synth.js): a DX7-compatible 6-operator engine that understands the MIDI the app sends
 * the hardware (notes, DX7 parameter changes, single-voice and bank dumps, program change, sustain, the effect CCs), so
 * every screen can be played without the unit. Like the FM-1, a parameter change only affects the NEXT note.
 *
 * Fitted to measurements of the real unit (FINDINGS.md, test_soft_probe.py): 0.75 dB per output-level step, modulation
 * index 4π at full level, feedback 1/4 of the DX7-emulation strength, velocity never boosting above the stored level,
 * a free-running LFO (stock firmware: fixed 5.8 Hz), a 5.6 kHz one-pole output roll-off. [profile] "va" = Baud Girl's
 * FM-1+VA firmware: narrower detune, LFO speed from the patch / CC 76, CC 7 master volume.
 * Pure Kotlin (no Android types) so JVM tests can compare it sample by sample with the JS engine.
 */
class Fm1Synth(val sr: Int) {
    companion object T {
        const val SIN_N = 4096
        val SIN = FloatArray(SIN_N + 1) { sin(2 * PI * it / SIN_N).toFloat() }
        val EXP = FloatArray(4097) { 2.0.pow((it - 3840) / 256.0).toFloat() }      // level units -> amplitude
        private val LOW = intArrayOf(0, 5, 9, 13, 17, 20, 23, 25, 27, 29, 31, 33, 35, 37, 39, 41, 42, 43, 45, 46)
        fun scaleOut(x: Int) = if (x >= 20) 28 + x else LOW[x]
        val VEL = intArrayOf(0, 70, 86, 97, 106, 114, 121, 126, 132, 138, 142, 148, 152, 156, 160, 163, 166, 170, 173, 174, 178, 181,
            184, 186, 189, 190, 194, 196, 198, 200, 202, 205, 206, 209, 211, 214, 216, 218, 220, 222, 224, 225, 227, 229, 230,
            232, 233, 235, 237, 238, 240, 241, 242, 243, 244, 246, 246, 248, 249, 250, 251, 252, 253, 254)
        val EXPSCALE = intArrayOf(0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 14, 16, 19, 23, 27, 33, 39, 47, 56, 66, 80, 94, 110, 126, 142, 158,
            174, 190, 206, 222, 238, 250)
        val PLV = intArrayOf(-128, -116, -104, -95, -85, -76, -68, -61, -56, -52, -49, -46, -43, -41, -39, -37, -35, -33, -32, -31,
            -30, -29, -28, -27, -26, -25, -24, -23, -22, -21, -20, -19, -18, -17, -16, -15, -14, -13, -12, -11, -10, -9, -8, -7,
            -6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24,
            25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 38, 40, 43, 46, 49, 53, 58, 65, 73, 82, 92, 103, 115, 127)
        val PRATE = intArrayOf(1, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23,
            24, 25, 26, 27, 28, 30, 31, 33, 34, 36, 37, 38, 39, 41, 42, 44, 46, 47, 49, 51, 53, 54, 56, 58, 60, 62, 64, 66, 68,
            70, 72, 74, 76, 79, 82, 85, 88, 91, 94, 98, 102, 106, 110, 115, 120, 125, 130, 135, 141, 147, 153, 159, 165, 171,
            178, 185, 193, 202, 211, 232, 243, 254, 255, 255, 255, 255, 255, 255, 255, 255)
        /** Vibrato depth (semitones at LPMD 99) by LPMS: DX7 table x0.88 (measured). */
        val PMS = doubleArrayOf(0.0, 10.0, 20.0, 33.0, 55.0, 92.0, 153.0, 255.0).map { it / 255 * 12 * 0.88 }.toDoubleArray()
        /** Tremolo depth (level units p-p at LAMD 99) by AMS: 2.1 / 5.3 dB, AMS 3 silences (measured). */
        val AMS = doubleArrayOf(0.0, 2.1, 5.3, 130.0).map { it * 256 / 6.02 }.toDoubleArray()
        const val LFO_HZ = 5.8
        /** FM-1+VA: Dexed's table of DX7 LFO speeds 0-99 in Hz, played 4437500000 / 2^32 times faster as Dexed does
         *  (measured with CC 76: 1.031 times the table at 17 speeds). */
        val LFO_SPEED_HZ = doubleArrayOf(
            0.062541, 0.125031, 0.312393, 0.437120, 0.624610, 0.750694, 0.936330, 1.125302, 1.249609, 1.436782,
            1.560915, 1.752081, 1.875117, 2.062494, 2.247191, 2.374451, 2.560492, 2.686728, 2.873976, 2.998950,
            3.188013, 3.369840, 3.500175, 3.682224, 3.812065, 4.000800, 4.186202, 4.310716, 4.501260, 4.623209,
            4.814636, 4.930480, 5.121901, 5.315191, 5.434783, 5.617346, 5.750431, 5.946717, 6.062811, 6.248438,
            6.431695, 6.564264, 6.749460, 6.868132, 7.052186, 7.250580, 7.375719, 7.556294, 7.687577, 7.877738,
            7.993605, 8.181967, 8.372405, 8.504848, 8.685079, 8.810573, 8.986341, 9.122423, 9.300595, 9.500285,
            9.607994, 9.798158, 9.950249, 10.117361, 11.251125, 11.384335, 12.562814, 13.676149, 13.904338, 15.092062,
            16.366612, 16.638935, 17.869907, 19.193858, 19.425019, 20.833333, 21.034918, 22.502250, 24.003841, 24.260068,
            25.746653, 27.173913, 27.578599, 29.052876, 30.693677, 31.191516, 32.658393, 34.317090, 34.674064, 36.416606,
            38.197097, 38.550501, 40.387722, 40.749796, 42.625746, 44.326241, 44.883303, 46.772685, 48.590865, 49.261084).map { it * 4437500000.0 / 4294967296.0 }.toDoubleArray()
        const val FB_SCALE = 0.25
        const val OUT_LP_HZ = 5600.0
        /** ...and of the bass: a first-order high-pass at 20 Hz (vst/synth_check.py: -1.4 dB at 33 Hz, -3.9 at 16). */
        const val OUT_HP_HZ = 20.0

        class Alg(val mods: Array<IntArray>, val fb: Int, val carriers: IntArray)
        val ALG: List<Alg> = listOf("2>1,6>5,5>4,4>3|6", "2>1,6>5,5>4,4>3|2", "3>2,2>1,6>5,5>4|6", "3>2,2>1,6>5,5>4|6", "2>1,4>3,6>5|6",
            "2>1,4>3,6>5|6", "2>1,4>3,5>3,6>5|6", "2>1,4>3,5>3,6>5|4", "2>1,4>3,5>3,6>5|2", "3>2,2>1,5>4,6>4|3",
            "3>2,2>1,5>4,6>4|6", "2>1,4>3,5>3,6>3|2", "2>1,4>3,5>3,6>3|6", "2>1,4>3,5>4,6>4|6", "2>1,4>3,5>4,6>4|2",
            "2>1,3>1,4>3,5>1,6>5|6", "2>1,3>1,4>3,5>1,6>5|2", "2>1,3>1,4>1,5>4,6>5|3", "3>2,2>1,6>4,6>5|6", "3>1,3>2,5>4,6>4|3",
            "3>1,3>2,6>4,6>5|3", "2>1,6>3,6>4,6>5|6", "3>2,6>4,6>5|6", "6>3,6>4,6>5|6", "6>4,6>5|6", "3>2,5>4,6>4|6",
            "3>2,5>4,6>4|3", "2>1,5>4,4>3|5", "4>3,6>5|6", "5>4,4>3|5", "6>5|6", "|6").map { s ->
            val (e, fb) = s.split('|')
            val edges = if (e.isEmpty()) emptyList() else e.split(',').map { p -> p.split('>').map(String::toInt) }
            val mods = Array(7) { t -> edges.filter { it[1] == t }.map { it[0] }.toIntArray() }
            Alg(mods, fb.toInt(), (1..6).filter { o -> edges.none { it[0] == o } }.toIntArray())
        }
        val INIT: IntArray = IntArray(156).also { d ->
            for (n in 6 downTo 1) intArrayOf(99, 99, 99, 99, 99, 99, 99, 0, 39, 0, 0, 0, 0, 0, 0, 0, if (n == 1) 99 else 0, 0, 1, 0, 7).copyInto(d, (6 - n) * 21)
            intArrayOf(99, 99, 99, 99, 50, 50, 50, 50, 0, 0, 1, 35, 0, 0, 0, 1, 0, 3, 24).copyInto(d, 126)
            "INIT VOICE".forEachIndexed { i, c -> d[145 + i] = c.code }
            d[155] = 63
        }
        fun vmemToVced(b: IntArray, off: Int): IntArray {
            val d = IntArray(156)
            for (n in 6 downTo 1) {
                val s = off + (6 - n) * 17; val o = (6 - n) * 21
                for (i in 0 until 11) d[o + i] = b[s + i] and 127
                d[o + 11] = b[s + 11] and 3; d[o + 12] = (b[s + 11] shr 2) and 3
                d[o + 13] = b[s + 12] and 7; d[o + 20] = (b[s + 12] shr 3) and 15
                d[o + 14] = b[s + 13] and 3; d[o + 15] = (b[s + 13] shr 2) and 7
                d[o + 16] = b[s + 14] and 127; d[o + 17] = b[s + 15] and 1; d[o + 18] = (b[s + 15] shr 1) and 31; d[o + 19] = b[s + 16] and 127
            }
            for (i in 0 until 8) d[126 + i] = b[off + 102 + i] and 127
            d[134] = b[off + 110] and 31; d[135] = b[off + 111] and 7; d[136] = (b[off + 111] shr 3) and 1
            d[137] = b[off + 112] and 127; d[138] = b[off + 113] and 127; d[139] = b[off + 114] and 127; d[140] = b[off + 115] and 127
            d[141] = b[off + 116] and 1; d[142] = (b[off + 116] shr 1) and 7; d[143] = (b[off + 116] shr 4) and 7; d[144] = b[off + 117] and 127
            for (i in 0 until 10) d[145 + i] = b[off + 118 + i] and 127
            d[155] = 63
            return d
        }
    }

    private class Op(val on: Boolean, val R: IntArray, val L: IntArray, var olUnits: Int, val rs: Int, val ams: Double,
                     val fixed: Double, val ratio: Double) {
        var phase = 0.0; var dph = 0.0; var level = 0.0; var target = 0.0; var inc = 0.0; var rising = false; var ix = 0; var amod = 0.0
    }
    private class Peg(var level: Double, val R: IntArray, val L: IntArray) { var ix = 0; var target = 0.0; var inc = 0.0; var rising = false }
    private class Lfo(var f: Double, var ph: Double, val wave: Int, val delay: Double, val ramp: Double, var pmd: Double, val amd: Double) {
        var sh = 0.0; var t = 0.0
    }
    private class Voice(val key: Int, var alg: Alg, val baseHz: Double, var fbAmt: Double) {
        var down = true; var held = false
        val ops = arrayOfNulls<Op>(7)
        val y = DoubleArray(7)
        var fb1 = 0.0; var fb2 = 0.0; var ctr = 0
        lateinit var peg: Peg; var pegActive = false
        lateinit var lfo: Lfo; var lfoActive = false
        // FM-1+VA's envelope (envStep): stage, samples spent in it, the level the attack or decay last gave, the gain
        var egSt = 0; var egT = 0.0; var egL = 0.0; var egG = 0.0; var egTo = 0.0; var egStep = 0.0; var egEnd = false
    }
    private class Env { var on = false; var a = 0; var d = 0; var s = 100; var r = 0 }

    var buf: IntArray = INIT.copyOf(); private set          // edit buffer: VCED 0..154 + operator mask 155
    private var bank: List<IntArray>? = null
    private val voices = ArrayList<Voice>()
    private class Msg(val f: Long, val b: IntArray, val s: Long)
    private val q = ArrayList<Msg>()
    private var qs = 0L
    private var sustain = false
    var maxVoices = 16
    var volume = 0.8
    private val rateK = 44100.0 / sr
    val fx = Fm1Fx(sr)
    var fxCh = 1
    /** "stock" (M-VAVE V15) or "va" (Baud Girl's FM-1+VA). */
    var profile = "stock"
        set(v) { field = v; if (v != "va") master = 1.0 }
    private var master = 1.0
    private var env = Env()                                 // FM-1+VA's envelope (envStep), as the unit starts: off
    /** FM-1+VA's envelope: on (0 or 1), attack, decay, sustain, release (0-100). */
    val envelope get() = intArrayOf(if (env.on) 1 else 0, env.a, env.d, env.s, env.r)
    /** Semitones added to every ratio operator's pitch (FMX tunes its engines apart). */
    @Volatile var tune = 0.0
    private var now = 0L
    private var lpZ = 0.0
    private val hpR = exp(-2 * PI * OUT_HP_HZ / sr); private var hpX = 0.0; private var hpY = 0.0
    val activeVoices get() = voices.size

    /** Schedule a MIDI message at an absolute sample frame (thread-safe). */
    @Synchronized fun queue(bytes: IntArray, frame: Long) {
        val item = Msg(frame, bytes, qs++)
        var lo = 0; var hi = q.size
        while (lo < hi) { val m = (lo + hi) ushr 1; if (q[m].f <= frame) lo = m + 1 else hi = m }
        q.add(lo, item)
    }
    @Synchronized fun reset() { voices.clear(); q.clear(); sustain = false }

    private fun midi(b: IntArray) {
        val st = b[0]; val type = st and 0xF0
        if (st == 0xF0) return sysex(b)
        if (type == 0x90 && b.size > 2 && b[2] > 0) return noteOn(b[1], b[2])
        if (type == 0x80 || type == 0x90) return noteOff(b[1])
        if (type == 0xB0 && (st and 15) == fxCh && b[1] < 24) return fx.set(b[1], b[2])
        if (type == 0xB0 && profile == "va") {                      // FM-1+VA controllers on the MIDI channel
            val v = b[2]; val to99 = (v * 99 / 127.0).roundToInt()
            when (b[1]) {
                7 -> { master = (v / 127.0).pow(1.09); return }    // measured: 64 = -6.5 dB, 32 = -12 dB
                76 -> { buf[137] = to99; for (x in voices) x.lfo.f = lfoHz(to99); return }
                77 -> { buf[139] = to99; for (x in voices) { x.lfo.pmd = to99 / 99.0 * PMS[buf[143]]; x.lfoActive = true }; return }
                78 -> { buf[138] = to99; return }
                // The knob controllers, as measured on the unit (test_knob_ccs.py, FINDINGS.md): feedback and
                // algorithm are written to the voice it holds, all 128 values read back. Feedback reaches the notes
                // that are sounding; a new algorithm is for the notes that follow.
                71 -> {
                    buf[135] = (v * 7 / 127.0).roundToInt()
                    val fb = if (buf[135] != 0) FB_SCALE * 2.0.pow(buf[135] - 8.0) else 0.0
                    for (x in voices) x.fbAmt = fb
                    return
                }
                58 -> { buf[134] = v shr 2; return }
                74 -> { brightness(v); return }
                73, 75, 70, 72 -> {                               // the envelope's attack, decay, sustain, release
                    val to100 = (v * 100 / 127.0).roundToInt()
                    when (b[1]) { 73 -> env.a = to100; 75 -> env.d = to100; 70 -> env.s = to100; else -> env.r = to100 }
                    if (!env.on) envOn()
                    return
                }
            }
        }
        if (type == 0xB0 && b[1] == 64) { sustain = b[2] >= 64; if (!sustain) voices.filter { it.held && !it.down }.forEach(::release); return }
        if (type == 0xC0) {
            // A preset selected on FM-1+VA brings its own envelope along, and the unit's presets have it off. (The
            // presets themselves are not here: the voice stays, unless a bank was sent.)
            if (profile == "va") env = Env()
            bank?.let { buf = it[b[1] and 31].copyOf() }
        }
    }
    /** FM-1+VA's brightness (CC 74), as read back from the unit (FINDINGS.md): the modulators of the algorithm in
     *  force, which is every operator that is not a carrier, switched on or not, move together by as much as takes
     *  the mean of their levels (rounded, a half upwards) to round(value * 99 / 127). Each stops at 0 and at 99, so a
     *  level that was stopped is not where it was when the knob comes back. Carriers stay; algorithm 32 has no
     *  modulator to move. The notes that are sounding move with it. */
    private fun brightness(v: Int) {
        val car = ALG[buf[134] and 31].carriers
        val mods = (1..6).filter { it !in car }
        if (mods.isEmpty()) return
        val sum = mods.sumOf { buf[(6 - it) * 21 + 16] }
        val d = (v * 99 / 127.0).roundToInt() - (2 * sum + mods.size) / (2 * mods.size)
        if (d == 0) return
        for (n in mods) {
            val p = (6 - n) * 21 + 16; val was = buf[p]
            buf[p] = (was + d).coerceIn(0, 99)
            val units = (scaleOut(buf[p]) - scaleOut(was)) shl 5
            for (x in voices) {
                val o = x.ops[n]!!
                o.olUnits += units; o.level = max(16.0, o.level + units)
                if (o.ix <= 3) advance(o, o.ix)
            }
        }
    }

    /** FM-1+VA's envelope (CC 73 attack, 75 decay, 70 sustain, 72 release, each round(value * 100 / 127)), measured
     *  on the unit's audio (test_knob_ccs.py, FINDINGS.md). It is off until one of the four arrives, and a selected
     *  preset switches it off again. On, it is a gain on the whole voice, one for every note, in straight lines of
     *  amplitude:
     *    attack   from nothing to full in 8 ms a step (0: at once);
     *    decay    from full to the sustain level in 100 ms + 8 ms a step, the same time wherever that level is;
     *    sustain  10 % of full + 0.7 % a step (so 80 % at 100, and never silent);
     *    release  to nothing in 100 ms + 19.2 ms a step.
     *  Each is worked out from the time the note has spent in that stage and the knobs as they are now, so a knob
     *  moved under a note is heard at once, as a jump: a shorter attack or decay may be over already, a held note
     *  follows the sustain knob. The release starts from the level the attack or the decay last gave (egL), which is
     *  not where a held note is if the sustain knob has moved since, or if the decay was cut short.
     *  The unit keeps all this going while the envelope is off, on the values it starts with (decay 0 to sustain
     *  100). When the envelope comes on, the notes held start it from the attack, and the notes let go start their
     *  release. The voice's own envelopes run under it: a voice that ends at once is not held by a long release
     *  here, and a long release of the voice's own is cut to this one's. */
    private fun envOn() {
        env.on = true
        for (v in voices) {
            val key = v.down || v.held
            v.egSt = if (key) 0 else 3; v.egT = 0.0; v.egEnd = false
            if (key) v.egL = if (env.a != 0) 0.0 else 1.0
            v.egG = v.egL; v.egTo = v.egL; v.egStep = 0.0
        }
    }
    private fun envStep(v: Voice, n: Int) {                 // n samples on: the gain the voice reaches by the next call
        val e = env; val sus = 0.1 + 0.007 * e.s
        val g: Double
        v.egT += n
        when (v.egSt) {
            0 -> { val t = 0.008 * e.a * sr; if (v.egT >= t) { v.egSt = 1; v.egT = 0.0; v.egL = 1.0 } else v.egL = v.egT / t; g = v.egL }
            1 -> { val t = (0.1 + 0.008 * e.d) * sr; if (v.egT >= t) { v.egSt = 2; g = sus } else { v.egL = 1 - (1 - sus) * v.egT / t; g = v.egL } }
            2 -> g = sus
            else -> { val t = (0.1 + 0.0192 * e.r) * sr; v.egEnd = v.egT >= t; g = if (v.egEnd) 0.0 else v.egL * (1 - v.egT / t) }
        }
        v.egG = v.egTo; v.egTo = g; v.egStep = (g - v.egG) / 32
    }
    private fun sysex(b: IntArray) {
        // Not the unit's: FMX's word to an engine that keeps its own voice through a program change (Fmx.kt), which
        // on FM-1+VA would have switched the envelope off. 7D is the manufacturer number set aside for private use.
        if (b.size >= 4 && b[1] == 0x7D && b[2] == 0x45) { if (profile == "va") env = Env(); return }
        if (b.size < 4 || b[1] != 0x43) return
        if ((b[2] and 0xF0) == 0x10 && b.size >= 7) {
            val p = ((b[3] and 3) shl 7) or b[4]
            if (p <= 155) buf[p] = b[5] and 127
        } else if ((b[2] and 0xF0) == 0 && b[3] == 0 && b.size >= 6 + 155) {
            for (i in 0 until 155) buf[i] = b[6 + i] and 127; buf[155] = 63
        } else if ((b[2] and 0xF0) == 0 && b[3] == 9 && b.size >= 6 + 4096) {
            bank = (0 until 32).map { vmemToVced(b, 6 + it * 128) }
        }
    }

    /** FM-1+VA LFO speed in Hz for LFS 0-99. */
    fun lfoHz(lfs: Int): Double = LFO_SPEED_HZ[lfs.coerceIn(0, 99)]

    private fun noteOn(key: Int, vel: Int) {
        val p = buf
        if (voices.size >= maxVoices) {
            var k = voices.indexOfFirst { !it.down && !it.held }
            if (k < 0) k = 0
            voices.removeAt(k)
        }
        val note = (key + p[144] - 24).coerceIn(0, 127)
        val alg = ALG[p[134] and 31]
        val v = Voice(key, alg, 440.0 * 2.0.pow((note - 69) / 12.0), if (p[135] != 0) FB_SCALE * 2.0.pow(p[135] - 8.0) else 0.0)
        val rateScale = { sens: Int -> (min(31, max(0, note / 3 - 7)) * sens) shr 3 }
        for (n in 1..6) {
            val o = (6 - n) * 21
            val off = note - p[o + 8] - 17
            fun curve(group: Int, depth: Int, c: Int): Int {
                val s = if (c == 0 || c == 3) (group * depth * 329) shr 12 else (EXPSCALE[min(group, 32)] * depth * 329) shr 15
                return if (c < 2) -s else s
            }
            val kls = if (off >= 0) curve((off + 1) / 3, p[o + 10], p[o + 12]) else curve(-(off - 1) / 3, p[o + 9], p[o + 11])
            var olUnits = (scaleOut(p[o + 16]) + kls).coerceIn(0, 127) shl 5
            // velocity: the FM-1 scales it to 0-99 (x 100 / 128) and then uses Dexed's table (measured, test_velocity_lfo.py)
            olUnits += ((p[o + 15] * (VEL[(min(127, vel) * 100 shr 7) shr 1] - 239) + 7) shr 3) shl 4
            val mode = p[o + 17]; val fc = p[o + 18]; val ff = p[o + 19]; val dt = p[o + 20]
            val op = Op(((p[155] shr (6 - n)) and 1) == 1, intArrayOf(p[o], p[o + 1], p[o + 2], p[o + 3]), intArrayOf(p[o + 4], p[o + 5], p[o + 6], p[o + 7]),
                olUnits, rateScale(p[o + 13]), AMS[p[o + 14]],
                if (mode != 0) 10.0.pow(fc and 3) * 10.0.pow(ff / 100.0) else 0.0,
                (if (fc == 0) 0.5 else fc.toDouble()) * (1 + ff / 100.0) * 2.0.pow((dt - 7) * (if (profile == "va") 0.9 else 2.8) / 1200))
            v.ops[n] = op
            advance(op, 0)
        }
        v.peg = Peg(PLV[p[133]].toDouble(), intArrayOf(p[126], p[127], p[128], p[129]), intArrayOf(p[130], p[131], p[132], p[133]))
        v.pegActive = v.peg.L.any { it != 50 }
        pegAdvance(v.peg, 0)
        val va = profile == "va"; val lf = if (va) lfoHz(p[137]) else LFO_HZ
        val d = (p[138] / 99.0).pow(2)
        v.lfo = Lfo(lf, (now * lf / sr) % 1.0, if (va) p[142] else 4, if (va) d * 4 * sr else 0.0, if (va) max(1.0, d * 2 * sr) else 1.0,
            p[139] / 99.0 * PMS[p[143]], p[140] / 99.0)
        v.lfoActive = v.lfo.pmd > 0 || v.lfo.amd > 0
        modUpdate(v, 0)
        voices.add(v)
    }
    private fun noteOff(key: Int) {
        for (v in voices) if (v.key == key && v.down) { if (sustain) { v.held = true; v.down = false } else release(v) }
    }
    private fun release(v: Voice) {
        v.down = false; v.held = false
        v.egSt = 3; v.egT = 0.0
        for (n in 1..6) advance(v.ops[n]!!, 3)
        pegAdvance(v.peg, 3)
    }
    private fun advance(o: Op, ix: Int) {
        o.ix = ix
        if (ix > 3) return
        o.target = max(16, ((scaleOut(o.L[ix]) shr 1) shl 6) + o.olUnits - 4256).toDouble()
        o.rising = o.target > o.level
        val qr = min(63, ((o.R[ix] * 41) shr 6) + o.rs)
        o.inc = (4 + (qr and 3)) * 2.0.pow(2 + (qr shr 2)) / 65536 * rateK
    }
    private fun pegAdvance(g: Peg, ix: Int) {
        g.ix = ix
        if (ix > 3) return
        g.target = PLV[g.L[ix]].toDouble()
        g.rising = g.target > g.level
        g.inc = PRATE[g.R[ix]] * 32 / (29.2 * sr)
    }
    private fun modUpdate(v: Voice, n: Int) {
        val g = v.peg
        if (v.pegActive && (g.ix < 3 || (g.ix < 4 && !v.down && !v.held))) {
            if (g.rising) { g.level += g.inc * n; if (g.level >= g.target) { g.level = g.target; pegAdvance(g, g.ix + 1) } }
            else { g.level -= g.inc * n; if (g.level <= g.target) { g.level = g.target; pegAdvance(g, g.ix + 1) } }
        }
        var semis = (if (v.pegActive) g.level * 12 / 32 else 0.0) + tune
        var am = 0.0
        if (v.lfoActive) {
            val l = v.lfo
            l.t += n; val prev = l.ph; l.ph = (l.ph + l.f * n / sr) % 1.0
            if (l.ph < prev) l.sh = Math.random() * 2 - 1
            val x = l.ph
            val value = when (l.wave) { 0 -> if (x < 0.5) 4 * x - 1 else 3 - 4 * x; 1 -> 1 - 2 * x; 2 -> 2 * x - 1; 3 -> if (x < 0.5) 1.0 else -1.0
                4 -> sin(2 * PI * x); 5 -> l.sh; else -> 0.0 }
            val gain = ((l.t - l.delay) / l.ramp).coerceIn(0.0, 1.0)
            semis += value * gain * l.pmd
            am = (1 - value) / 2 * gain * l.amd
        }
        val mul = 2.0.pow(semis / 12)
        for (k in 1..6) {
            val o = v.ops[k]!!
            o.dph = (if (o.fixed != 0.0) o.fixed else v.baseHz * o.ratio * mul) / sr
            o.amod = am * o.ams
        }
    }
    private fun renderVoice(v: Voice, out: FloatArray, i0: Int, i1: Int) {
        val mods = v.alg.mods; val car = v.alg.carriers; val y = v.y
        val va = profile == "va"; val eg = va && env.on
        for (i in i0 until i1) {
            if ((v.ctr++ and 31) == 0) { modUpdate(v, 32); if (va) envStep(v, 32) }
            for (k in 6 downTo 1) {
                val o = v.ops[k]!!
                if (o.ix < 3 || (o.ix < 4 && !v.down && !v.held)) {       // the key or the pedal holds it
                    if (o.rising) {
                        if (o.level < 1716) o.level = 1716.0
                        o.level += (17 - floor(o.level / 256)) * o.inc
                        if (o.level >= o.target) { o.level = o.target; advance(o, o.ix + 1) }
                    } else {
                        o.level -= o.inc
                        if (o.level <= o.target) { o.level = o.target; advance(o, o.ix + 1) }
                    }
                }
                if (!o.on) { y[k] = 0.0; continue }
                var m = 0.0
                for (src in mods[k]) m += y[src]
                m *= 2
                if (k == v.alg.fb && v.fbAmt != 0.0) m += (v.fb1 + v.fb2) * v.fbAmt
                var ph = o.phase + m; ph -= floor(ph)
                val x = ph * SIN_N; val xi = x.toInt()
                val s = SIN[xi] + (SIN[xi + 1] - SIN[xi]) * (x - xi)
                val lv = o.level - o.amod
                val value = s * EXP[if (lv <= 0) 0 else if (lv >= 4096) 4096 else lv.toInt()]
                y[k] = value
                if (k == v.alg.fb) { v.fb2 = v.fb1; v.fb1 = value }
                o.phase += o.dph; if (o.phase >= 1) o.phase -= 1
            }
            var sum = 0.0
            for (c in car) sum += y[c]
            if (eg) { v.egG += v.egStep; sum *= v.egG }
            out[i] = (out[i] + sum).toFloat()
        }
    }
    private fun finished(v: Voice): Boolean {
        if (v.down || v.held) return false
        if (profile == "va" && env.on && v.egEnd) return true     // FM-1+VA's envelope has closed
        for (c in v.alg.carriers) { val o = v.ops[c]!!; if (o.on && o.ix < 4 && o.level > 900) return false }
        return true
    }

    /** Render out.size samples starting at absolute frame [start]; messages apply at their exact sample. */
    @Synchronized fun render(out: FloatArray, start: Long) {
        out.fill(0f)
        val n = out.size
        var i = 0
        while (i < n) {
            now = start + i
            while (q.isNotEmpty() && q[0].f <= start + i) midi(q.removeAt(0).b)
            val j = if (q.isNotEmpty()) min(n.toLong(), max(i + 1L, q[0].f - start)).toInt() else n
            for (v in voices) renderVoice(v, out, i, j)
            i = j
        }
        voices.removeAll(::finished)
        val g = 0.2 * volume * master
        val a = 1 - exp(-2 * PI * OUT_LP_HZ / sr)
        for (k in 0 until n) { lpZ += a * (out[k] - lpZ); out[k] = (lpZ * g).toFloat() }
        fx.process(out)
        // The high-pass also takes out the slow offset of a feedback operator beating against a carrier a few cents
        // away, which the unit does not have (FINDINGS.md). Below -200 dB its own decay is cut off: silence is zeros.
        for (k in 0 until n) {
            val x = out[k].toDouble()
            hpY = x - hpX + hpR * hpY; hpX = x
            if (abs(hpY) < 1e-10) hpY = 0.0
            out[k] = hpY.toFloat()
        }
        // The high-pass can overshoot on a loud transient: the soft limiter must be last.
        for (k in 0 until n) out[k] = tanh(out[k].toDouble()).toFloat()
    }

    // ---- for FMX's mix (core/Fmx.kt) ----
    /** Drop one note: a released one first, else the oldest, as the engine steals. False when none sounds. */
    @Synchronized fun shed(): Boolean {
        if (voices.isEmpty()) return false
        var k = voices.indexOfFirst { !it.down && !it.held }
        if (k < 0) k = 0
        voices.removeAt(k); return true
    }
    private fun isOn(b: IntArray) = (b[0] and 0xF0) == 0x90 && b.size > 2 && b[2] > 0
    /** How many note-ons are queued before [frame]: the notes that start in the block up to it. */
    @Synchronized fun onsBefore(frame: Long): Int { var n = 0; for (m in q) { if (m.f >= frame) break; if (isOn(m.b)) n++ }; return n }
    /** Drop the first note-on queued: it never starts. False when none is. */
    @Synchronized fun dropOn(): Boolean { val i = q.indexOfFirst { isOn(it.b) }; if (i < 0) return false; q.removeAt(i); return true }
    /** Nothing sounds and no message is due before [frame]. */
    @Synchronized fun idleBefore(frame: Long): Boolean = voices.isEmpty() && (q.isEmpty() || q[0].f >= frame)
    /** Start out like [a]: its edit buffer, bank, profile, volumes and effect settings; no notes, nothing queued. */
    @Synchronized fun copyFrom(a: Fm1Synth) {
        voices.clear(); q.clear(); sustain = false; tune = 0.0
        synchronized(a) {
            buf = a.buf.copyOf(); bank = a.bank; profile = a.profile; master = a.master; volume = a.volume; fxCh = a.fxCh
            for (k in 0 until 24) fx.set(k, a.fx.cc[k])
        }
    }
}

/** The FM-1's effect section on CC 0-23 of the effect channel (port of FM1Fx in app/fm1-synth.js). */
class Fm1Fx(private val sr: Int) {
    val cc = IntArray(24).also { c ->
        listOf(2 to 80, 3 to 2, 5 to 1, 6 to 50, 7 to 30, 9 to 40, 10 to 40, 11 to 30, 13 to 30, 14 to 50, 15 to 50,
            17 to 30, 18 to 50, 19 to 40, 21 to 30, 22 to 50, 23 to 40).forEach { (k, v) -> c[k] = v }
    }
    private fun buf(s: Double) = FloatArray(ceil(s * sr).toInt() + 2)
    private val svf = DoubleArray(2); private var toneZ = 0.0
    private val dl = buf(1.05); private var dlw = 0
    private val chb = buf(0.04); private var chw = 0; private var chPh = 0.0
    private val ap = DoubleArray(4); private var apA = 0.0; private var phPh = 0.0; private var phFb = 0.0; private var phN = 0
    private class Comb(val b: FloatArray) { var i = 0; var z = 0.0 }
    private class Ap(val b: FloatArray) { var i = 0 }
    private val combs = intArrayOf(1116, 1188, 1277, 1356).map { Comb(FloatArray((it * sr / 44100.0 * 1.25).roundToInt())) }
    private val aps = intArrayOf(556, 441).map { Ap(FloatArray((it * sr / 44100.0).roundToInt())) }
    private var distOn = false; private var drive = 1.0; private var toneA = 1.0; private var level = 1.0
    private var filtOn = false; private var ftype = 0; private var g = 0.0; private var k = 1.0
    private var revOn = false; private var revLen = IntArray(4); private var revFb = 0.0; private var revDamp = 0.0; private var revMix = 0.0
    private var dlOn = false; private var dlFb = 0.0; private var dlLen = 1; private var dlMix = 0.0
    private var chOn = false; private var chRate = 0.0; private var chDepth = 0.0; private var chMix = 0.0
    private var phOn = false; private var phRate = 0.0; private var phDepth = 0.0; private var phMix = 0.0
    init { update() }

    fun set(n: Int, v: Int) { if (n < 24) { cc[n] = v; update() } }
    private fun update() {
        val c = cc
        distOn = c[12] > 0; drive = 10.0.pow(c[13] * 0.36 / 20)
        toneA = 1 - exp(-2 * PI * 800 * 15.0.pow(c[14] / 100.0) / sr); level = 10.0.pow((c[15] - 50) * 0.47 / 20)
        filtOn = c[0] > 0; ftype = min(2, c[1])
        g = tan(PI * min(sr * 0.45, 20 * 2.0.pow(min(107, c[2]) / 107.0 * 10)) / sr)
        k = 1 / (0.5 + min(10, c[3]) * 1.2)
        revOn = c[4] > 0; val size = doubleArrayOf(0.55, 1.0, 0.8)[min(2, c[5])]
        revLen = IntArray(4) { max(1, floor(combs[it].b.size * size).toInt()) }
        revFb = 0.7 + min(100, c[6]) / 100.0 * 0.27; revDamp = doubleArrayOf(0.35, 0.25, 0.1)[min(2, c[5])]; revMix = min(100, c[7]) / 100.0
        dlOn = c[8] > 0; dlFb = min(100, c[9]) / 100.0 * 0.9
        dlLen = min(dl.size - 2, ((40 + min(100, c[10]) * 9.6) / 1000 * sr).roundToInt()); dlMix = min(100, c[11]) / 100.0
        chOn = c[16] > 0; chRate = 0.1 * 50.0.pow(c[17] / 100.0); chDepth = c[18] / 100.0 * 0.008 * sr; chMix = min(100, c[19]) / 100.0
        phOn = c[20] > 0; phRate = 0.05 * 80.0.pow(c[21] / 100.0); phDepth = min(100, c[22]) / 100.0; phMix = min(100, c[23]) / 100.0
    }
    fun process(buf: FloatArray) {
        for (i in buf.indices) {
            var x = buf[i].toDouble()
            if (distOn) { x = tanh(x * drive); toneZ += toneA * (x - toneZ); x = toneZ * level }
            if (filtOn) {
                val a1 = 1 / (1 + g * (g + k)); val a2 = g * a1; val a3 = g * a2
                val v3 = x - svf[1]; val v1 = a1 * svf[0] + a2 * v3; val v2 = svf[1] + a2 * svf[0] + a3 * v3
                svf[0] = 2 * v1 - svf[0]; svf[1] = 2 * v2 - svf[1]
                x = when (ftype) { 0 -> v2; 1 -> v1 * k; else -> x - k * v1 - v2 }
            }
            if (chOn) {
                val L = chb.size
                chb[chw] = x.toFloat(); chPh = (chPh + chRate / sr) % 1.0
                var r = chw - (0.012 * sr + chDepth * (0.5 + 0.5 * sin(2 * PI * chPh)))
                while (r < 0) r += L
                val r0 = r.toInt(); val f = r - r0
                val y = chb[r0] * (1 - f) + chb[(r0 + 1) % L] * f
                chw = (chw + 1) % L
                x = x * (1 - chMix * 0.5) + y * chMix * 0.5
            }
            if (phOn) {
                if ((phN++ and 15) == 0) {
                    phPh = (phPh + 16 * phRate / sr) % 1.0
                    val f = 300 * 2.0.pow(phDepth * 3 * (0.5 + 0.5 * sin(2 * PI * phPh))); val t = tan(PI * min(f, sr * 0.45) / sr)
                    apA = (t - 1) / (t + 1)
                }
                var u = x + phFb * 0.5
                for (s in 0 until 4) { val y = apA * u + ap[s]; ap[s] = u - apA * y; u = y }
                phFb = u
                x = x * (1 - phMix * 0.5) + u * phMix * 0.5
            }
            if (dlOn) {
                val L = dl.size
                var r = dlw - dlLen; if (r < 0) r += L
                val y = dl[r].toDouble()
                dl[dlw] = (x + y * dlFb).toFloat(); dlw = (dlw + 1) % L
                x += y * dlMix
            }
            if (revOn) {
                var wet = 0.0
                val inp = x * 0.03
                for (c in 0 until 4) {
                    val cb = combs[c]; val y = cb.b[cb.i].toDouble()
                    cb.z = y * (1 - revDamp) + cb.z * revDamp
                    cb.b[cb.i] = (inp + cb.z * revFb).toFloat()
                    if (++cb.i >= revLen[c]) cb.i = 0
                    wet += y
                }
                for (a in aps) { val y = a.b[a.i].toDouble(); a.b[a.i] = (wet + y * 0.5).toFloat(); wet = y - wet; if (++a.i >= a.b.size) a.i = 0 }
                x += wet * revMix * 3
            }
            buf[i] = x.toFloat()
        }
    }
}
