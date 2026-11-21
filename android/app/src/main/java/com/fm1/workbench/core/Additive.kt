package com.fm1.workbench.core

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.floor
import kotlin.math.hypot
import kotlin.math.ln
import kotlin.math.log10
import kotlin.math.log2
import kotlin.math.pow
import kotlin.math.sin

/**
 * Additive: a voice maker. Algorithm 32 is six sine waves with an envelope each, so one voice is six partials of a
 * sound; and an FM-1 gives every note-on of a key a voice of its own (FINDINGS.md), so a note struck once for each of
 * several voices is twelve, eighteen or twenty-four partials, at the price of that many of the unit's twelve notes
 * ([Engine.layers] plays a stack). The partials come from a wave's recipe (a saw, a square, a pulse of any width: a
 * console's duty cycles on any firmware) or from a recording: its strongest partials are found, each one's level
 * followed through the note, and an operator set to its pitch, its level and the envelope nearest to how it swelled
 * and died away.
 *
 * What it cannot do: an operator's pitch is a multiple of the note in steps of one hundredth of the whole number
 * under it, trimmed with its detune (so a partial sits within a cent or two, up to 32 times the note); an envelope
 * has four stages; the partials all start in phase, so a wave's spectrum is right and its shape is not; and noise,
 * breath and a hammer's thump are not partials. A recording should be one note, dry.
 *
 * A port of the web app's `additive.js`, kept identical: `ExpansionTest` checks it against the JS's own results
 * (`android/tools/make_expansion_vectors.cjs`).
 */
object Additive {
    const val PER_VOICE = 6
    const val MAX_VOICES = 4
    private const val DB_STEP = 6.0206 * 32 / 256            // one step of an output level or an envelope level, in dB

    // An envelope rate as the Software FM-1 plays it (Fm1Synth): the rate's 64 speeds, as dB a second going down and
    // as the milliseconds an attack takes.
    fun speedOf(r: Int) = minOf(63, (r * 41) shr 6)
    fun fallDb(q: Int) = (4 + (q and 3)) * 2.0.pow(q shr 2) * 0.0633
    fun riseMs(q: Int) = 419.5 / ((4 + (q and 3)) * 2.0.pow(2 + (q shr 2)) / 65536) / 44.1
    private fun nearest(f: (Int) -> Double, want: Double): Int {          // the rate whose speed is nearest in ratio
        var best = 99; var err = Double.POSITIVE_INFINITY
        for (r in 0..99) { val e = abs(ln(f(speedOf(r)) / want)); if (e < err - 1e-9) { err = e; best = r } }
        return best
    }
    fun rateForFall(db: Double) = if (db <= 0.3) 0 else nearest(::fallDb, db)
    fun rateForRise(ms: Double) = if (ms <= 1) 99 else nearest(::riseMs, ms)

    /** A partial: [ratio] times the note, [db] under the loudest, the milliseconds it takes to swell, then [fall1] dB
     *  a second down to [knee] dB under its top and [fall2] after it ([knee] null for one slope, a fall of 0 for a
     *  level that holds). */
    class Partial(val ratio: Double, var db: Double, val attackMs: Double, val fall1: Double, val knee: Double?, val fall2: Double)
    /** The partials of a sound, and the note's own frequency when it came from a recording. */
    class Analysis(val f0: Double?, val partials: List<Partial>, val name: String?)

    // ---- recipes: the level of harmonic n (1, 2, 3...) of a wave
    class Wave(val id: String, val label: String, val level: (Int) -> Double)
    val WAVES = listOf(
        Wave("saw", "Saw") { n -> 1.0 / n },
        Wave("square", "Square (pulse 50 %)") { n -> if (n % 2 != 0) 1.0 / n else 0.0 },
        Wave("pulse25", "Pulse 25 %") { n -> abs(sin(n * PI / 4)) / n },
        Wave("pulse12", "Pulse 12.5 %") { n -> abs(sin(n * PI / 8)) / n },
        Wave("triangle", "Triangle") { n -> if (n % 2 != 0) 1.0 / (n * n) else 0.0 })
    /** The partials of a recipe: the first [count] harmonics that sound, held while the key is down. */
    fun recipe(id: String, count: Int = 12): Analysis {
        val w = WAVES.firstOrNull { it.id == id } ?: WAVES[0]; val out = ArrayList<Partial>()
        var n = 1
        while (out.size < count && n <= 31) {
            val a = w.level(n)
            if (a > 1e-4) out += Partial(n.toDouble(), 20 * log10(a), 0.0, 0.0, null, 0.0)
            n++
        }
        val top = out.maxOf { it.db }
        out.forEach { it.db -= top }
        return Analysis(null, out, w.label)
    }

    // ---- a recording
    private fun fft(re: DoubleArray, im: DoubleArray) {                  // in place, length a power of two
        val n = re.size
        var j = 0
        for (i in 1 until n) {
            var bit = n shr 1
            while (j and bit != 0) { j = j xor bit; bit = bit shr 1 }
            j = j xor bit
            if (i < j) { val a = re[i]; re[i] = re[j]; re[j] = a; val b = im[i]; im[i] = im[j]; im[j] = b }
        }
        var len = 2
        while (len <= n) {
            val ang = -2 * PI / len; val wr = cos(ang); val wi = sin(ang)
            var i = 0
            while (i < n) {
                var cr = 1.0; var ci = 0.0
                for (k in 0 until len / 2) {
                    val a = i + k; val b = a + len / 2; val xr = re[b] * cr - im[b] * ci; val xi = re[b] * ci + im[b] * cr
                    re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi
                    val t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t
                }
                i += len
            }
            len = len shl 1
        }
    }
    private class Peak(val hz: Double, val amp: Double)
    // The peaks of the loudest stretch, strongest first.
    private fun peaks(x: FloatArray, sr: Int): List<Peak> {
        val n = minOf(16384, Integer.highestOneBit(maxOf(1024, x.size))); val hop = n shr 2
        var at = 0; var best = -1.0
        var s = 0
        while (s + n <= x.size) {
            var e = 0.0
            var i = s
            while (i < s + n) { val v = x[i].toDouble(); e += v * v; i += 4 }
            if (e > best) { best = e; at = s }
            s += hop
        }
        val m = n * 4; val re = DoubleArray(m); val im = DoubleArray(m)
        for (i in 0 until n) { if (at + i >= x.size) break; re[i] = x[at + i] * (0.5 - 0.5 * cos(2 * PI * i / n)) }
        fft(re, im)
        val mag = DoubleArray(m / 2)
        var top = 0.0
        for (k in 0 until m / 2) { mag[k] = hypot(re[k], im[k]); if (mag[k] > top) top = mag[k] }
        val out = ArrayList<Peak>(); val lo = ceil(30.0 * m / sr).toInt(); val span = maxOf(2, Math.round(m.toDouble() / n * 1.5).toInt())
        for (k in lo until m / 2 - 1) {
            if (mag[k] < top * 3e-4 || mag[k] < mag[k - 1] || mag[k] <= mag[k + 1]) continue
            var peak = true
            var j = k - span
            while (j <= k + span && peak) { if (j > 0 && j < m / 2 && mag[j] > mag[k]) peak = false; j++ }
            if (!peak) continue
            val a = ln(mag[k - 1] + 1e-30); val b = ln(mag[k]); val c = ln(mag[k + 1] + 1e-30); val d = 0.5 * (a - c) / (a - 2 * b + c)
            out += Peak((k + d) * sr / m, exp(b - 0.25 * (a - c) * d))
        }
        return out.sortedByDescending { it.amp }.take(80)
    }
    // The note's own frequency: the pitch whose multiples hold most of the peaks, or for a sound with no such pitch
    // (a bell) its lowest strong partial.
    private fun pitch(all: List<Peak>): Double {
        val pk = all.filter { it.amp > all[0].amp * 0.05 }                 // the partials that are heard, not their skirts
        var total = 0.0
        for (p in pk) total += p.amp
        val cands = ArrayList<Double>()
        for (p in pk.take(6)) for (k in 1..6) if (p.hz / k >= 30) cands += p.hz / k
        // a partial is on a pitch when it is within about 20 cents of one of its first 20 multiples; of the pitches that
        // hold nearly as much as the best one, the highest (the others are its octaves and twelfths below)
        // (and a pitch has its first or second multiple among the partials: two partials of a bell can both sit on
        // multiples of some low pitch that is not there)
        val scored = cands.map { c ->
            var hit = 0.0; var low = false
            for (p in pk) {
                val r = p.hz / c; val n = Math.round(r)
                if (n in 1..20 && abs(r / n - 1) < 0.012) { hit += p.amp; if (n <= 2) low = true }
            }
            Peak(c, if (low) hit else 0.0)
        }
        val most = scored.maxOf { it.amp }
        val best = scored.filter { it.amp >= 0.9 * most }.sortedByDescending { it.hz }.firstOrNull()
        if (best == null || best.amp < 0.75 * total) return pk.minByOrNull { it.hz }!!.hz
        // on that pitch, the partial that is nearest a whole multiple says where it is exactly
        val near = pk.filter { val r = it.hz / best.hz; Math.round(r) >= 1 && abs(r / Math.round(r) - 1) < 0.012 }.maxByOrNull { it.amp }
        return if (near != null) near.hz / Math.round(near.hz / best.hz) else best.hz
    }
    // One partial's level through the note, in dB, a value every `hop` samples; `hann` is the window, `win` long.
    private fun follow(x: FloatArray, sr: Int, hz: Double, hop: Int, hann: DoubleArray): DoubleArray {
        val win = hann.size; val c = 2 * cos(2 * PI * hz / sr)
        val out = DoubleArray(if (x.size < win) 0 else (x.size - win) / hop + 1)
        for (f in out.indices) {
            val s = f * hop
            var a = 0.0; var b = 0.0
            for (i in 0 until win) { val v = x[s + i] * hann[i] + c * a - b; b = a; a = v }
            out[f] = 10 * log10((a * a + b * b - c * a * b) / (win.toDouble() * win / 16) + 1e-14)
        }
        return out
    }
    private class Line(val slope: Double, val off: Double, val err: Double)
    private fun line(t: DoubleArray, y: DoubleArray, a: Int, b: Int): Line {      // least squares through points a..b-1
        val n = b - a; var st = 0.0; var sy = 0.0; var stt = 0.0; var sty = 0.0
        for (i in a until b) { st += t[i]; sy += y[i]; stt += t[i] * t[i]; sty += t[i] * y[i] }
        val den = n * stt - st * st
        val slope = if (n > 1) (n * sty - st * sy) / (if (den == 0.0) 1e-9 else den) else 0.0; val off = (sy - slope * st) / n
        var err = 0.0
        for (i in a until b) { val e = y[i] - off - slope * t[i]; err += e * e }
        return Line(slope, off, err)
    }
    private class Shape(val top: Double, val attackMs: Double, val fall1: Double, val knee: Double?, val fall2: Double)
    // How a partial swelled and died away (its level at the top, in dB; dB a second down to `knee` dB under the top,
    // then fall2; knee null for one slope; fall 0 for a level that holds). `half`: half the length of the window the
    // levels were taken through, in seconds.
    private fun shape(db: DoubleArray, dt: Double, half: Double): Shape {
        // Its top: its loudest moment, the last tenth of a second left out (a click where the note is cut off can be
        // louder than the note)
        val last = maxOf(1, db.size - ceil(0.1 / dt).toInt())
        var pk = 0
        for (i in 1 until last) if (db[i] > db[pk]) pk = i
        var from = pk
        while (from > 0 && db[from - 1] > db[pk] - 30) from--
        var up = from
        while (up < pk && db[up] < db[pk] - 3) up++
        val attackMs = (up - from) * dt * 1000
        var end = db.size
        for (i in pk until db.size) if (db[i] < db[pk] - 55) { end = i; break }
        // A note that stops dead (the key let go, the end of the file) is not a partial dying away: what falls 25 dB
        // in its last 80 ms from a level still near the top is left out.
        val cut = end - ceil(0.08 / dt).toInt()
        if (cut > pk + 3 && db[cut] > db[pk] - 20 && db[minOf(end, db.size - 1)] < db[cut] - 25) end = cut
        val n = maxOf(0, end - pk); val t = DoubleArray(n) { it * dt }; val y = DoubleArray(n) { db[pk + it] - db[pk] }
        // A partial that dies quickly has fallen by the middle of the first window it is whole in: its level as it was struck
        fun top(f: Double) = db[pk] + (if (attackMs < 10) f * half else 0.0)
        if (n < 4) return Shape(db[pk], attackMs, 0.0, null, 0.0)
        val one = line(t, y, 0, n)
        var twoErr = 0.0; var twoK = -1; var twoA: Line? = null; var twoB: Line? = null
        for (k in 3 until n - 3) {
            val a = line(t, y, 0, k); val b = line(t, y, k, n)
            if (twoK < 0 || a.err + b.err < twoErr) { twoErr = a.err + b.err; twoK = k; twoA = a; twoB = b }
        }
        fun flat(s: Double) = if (s > -1.5) 0.0 else -s
        if (twoA != null && twoB != null && twoErr < one.err * 0.5 && abs(twoA.slope) > 2 * abs(twoB.slope) + 2) {
            val knee = maxOf(0.0, -(twoA.off + twoA.slope * t[twoK]))
            if (knee > 3) return Shape(top(flat(twoA.slope)), attackMs, flat(twoA.slope), knee, flat(twoB.slope))
            return Shape(db[pk] - minOf(knee, 3.0), attackMs, flat(twoB.slope), null, flat(twoB.slope))      // a click at the start, no more
        }
        return Shape(top(flat(one.slope)), attackMs, flat(one.slope), null, flat(one.slope))
    }
    /** The partials of a recording (mono [samples]), loudest first. [note]: the key it is a recording of, when that is
     *  known (else its pitch is worked out). Throws IllegalArgumentException for a recording that cannot be used. */
    fun analyse(samples: FloatArray, sr: Int, count: Int = 12, note: Int? = null): Analysis {
        var top = 0.0
        for (v in samples) top = maxOf(top, abs(v.toDouble()))
        require(top >= 1e-5) { "the recording is silent" }
        var start = 0
        while (start < samples.size && abs(samples[start].toDouble()) < top * 0.02) start++
        val x = samples.copyOfRange(maxOf(0, start - 256), samples.size)
        require(x.size >= 2048) { "the recording is too short" }
        val pk = peaks(x, sr)
        require(pk.isNotEmpty()) { "no partial found" }
        var f0 = pitch(pk)
        if (note != null) {                                      // the partial nearest that key, if one is within a semitone
            val want = 440 * 2.0.pow((note - 69) / 12.0); val near = pk.filter { abs(log2(it.hz / want)) < 1.0 / 12 }.maxByOrNull { it.amp }
            f0 = near?.hz ?: want
        }
        val chosen = ArrayList<Peak>()
        for (p in pk) {
            val ratio = p.hz / f0
            if (ratio < 0.495 || ratio > 31.99 || chosen.any { abs(it.hz / p.hz - 1) < 0.015 }) continue
            chosen += p
            if (chosen.size >= count) break
        }
        val hop = 256; val win = 2048; val dt = hop.toDouble() / sr
        val hann = DoubleArray(win) { 0.5 - 0.5 * cos(2 * PI * it / win) }
        val partials = chosen.map { p -> val s = shape(follow(x, sr, p.hz, hop, hann), dt, win / 2.0 / sr); Partial(p.hz / f0, s.top, s.attackMs, s.fall1, s.knee, s.fall2) }
        val ref = partials.maxOfOrNull { it.db } ?: 0.0
        partials.forEach { it.db -= ref }
        return Analysis(f0, partials.sortedByDescending { it.db }, null)
    }

    // ---- voices
    /** The voices for an analysis or a recipe: up to [voices] of them, six partials each, the loudest six in the first
     *  so that it is the best the sound can be on one voice. All of them together are as loud as one operator at full
     *  level. [cents]: a step of detune (0.9 on FM-1+VA, 2.8 on M-VAVE's firmware). [release]: the key let go, a
     *  partial that was dying away goes on as it was ("ring") or is damped ("damp"). */
    fun voices(an: Analysis, voices: Int = 2, cents: Double = 0.9, name: String = "ADDITIVE", release: String = "ring"): List<IntArray> {
        val nv = voices.coerceIn(1, MAX_VOICES)
        val ps = an.partials.sortedByDescending { it.db }.take(nv * PER_VOICE)
        var sum = 0.0
        for (p in ps) sum += 10.0.pow(p.db / 20)
        if (sum == 0.0) sum = 1.0
        val drop = 20 * log10(sum)
        val made = ArrayList<IntArray>()
        var k = 0
        while (k * PER_VOICE < ps.size) {
            val part = ps.subList(k * PER_VOICE, minOf(ps.size, (k + 1) * PER_VOICE)).sortedBy { it.ratio }
            val v = Dx7.initVoice(("ADD $name").take(8).padEnd(8) + " " + (k + 1))
            fun g(f: String, x: Int) { v[Dx7.paramIndex(null, f)] = x }
            g("ALG", 31); g("FB", 0); g("OKS", 1); g("LFS", 35); g("LFD", 0); g("LPMD", 0); g("LAMD", 0); g("LPMS", 0); g("TRNP", 24)
            for (n in 1..6) {
                fun set(f: String, x: Int) { v[Dx7.paramIndex(n, f)] = x }
                set("OL", 0); set("KVS", 1); set("RS", 0); set("AMS", 0); set("LD", 0); set("RD", 0)
                for (i in 1..3) { set("R$i", 99); set("L$i", 99) }
                set("R4", 70); set("L4", 0); set("MODE", 0); set("FC", 1); set("FF", 0); set("DT", 7)
                val p = part.getOrNull(n - 1) ?: continue
                // The operator at `ratio` times the note: coarse, fine (hundredths of the coarse) and detune for what is left
                val base = if (p.ratio < 1) 0.5 else minOf(31.0, floor(p.ratio))
                val ff = Math.round((p.ratio / base - 1) * 100).toInt().coerceIn(0, 99)
                set("FC", if (p.ratio < 1) 0 else base.toInt()); set("FF", ff)
                val left = 1200 * log2(p.ratio / (base * (1 + ff / 100.0)))
                set("DT", 7 + Math.round(left / cents).toInt().coerceIn(-7, 7))
                set("OL", Math.round(99 + (p.db - drop) / DB_STEP).toInt().coerceIn(0, 99))
                set("R1", rateForRise(p.attackMs))
                val holds = p.fall1 == 0.0 && p.fall2 == 0.0
                if (p.knee != null) {
                    val l2 = maxOf(0, Math.round(99 - p.knee / DB_STEP).toInt())
                    set("R2", rateForFall(p.fall1)); set("L2", l2); set("R3", rateForFall(p.fall2)); set("L3", if (p.fall2 != 0.0) 0 else l2)
                } else if (!holds) { set("R2", rateForFall(p.fall1)); set("L2", 0); set("L3", 0) }
                // the key let go: a held partial goes quickly, one that was dying away goes on as it was (ring) or is damped
                set("R4", if (holds || release == "damp") 62 else maxOf(rateForFall(if (p.fall2 != 0.0) p.fall2 else p.fall1), 30))
            }
            made += Dx7.clamp(v)
            k++
        }
        return made
    }
    /** Is this voice one made here? While it is the editor's, the stack it belongs to is played. */
    fun made(v: IntArray) = Dx7.name(v).startsWith("ADD ")
}
