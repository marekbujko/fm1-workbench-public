package com.fm1.workbench.core

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.floor
import kotlin.math.hypot
import kotlin.math.ln
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * FMX Room: the engines as FM-1s standing in a room, heard through a pair of microphones. Port of `FMXRoom` in the web
 * app's `fm1-synth.js` and of the room settings in `fmx.js`, kept identical: `FmxRoomTest` uses the cases of
 * `app/test_fmx.cjs`.
 *
 * Each engine reaches each microphone along its direct path and off the walls (image sources: 4 paths for one bounce,
 * 12 for two, 24 for three), each path a delay (its length at 343 m/s) and a gain: 1/distance (an engine 2 m away is as
 * loud as in the stereo placement), the walls' reflectivity once per bounce, and the microphone's pick-up for that
 * direction. Reflections come through the walls' damping, and every path through the air, which takes the treble off
 * long ones (one-pole low-passes). The same note from engines at different distances arrives at different times and the
 * sum cancels at some frequencies (comb filtering); the microphones' spacing makes time differences between left and
 * right, their angles level differences.
 *
 * Moving: Spin turns the arrangement about its centre; March carries it along a street (the room open at both ends, its
 * depth the street's width) past the microphones. A moving FM-1 is heard from where it was when it played: each path's
 * delay is solved for that moment (retarded time), so reading the delay line gives a moving source's Doppler shift,
 * f / (1 - v/c) for v towards the microphone, and its level is 1/distance times (1 - v/c)^-2 (louder coming, quieter
 * going). A move by hand glides at most [SPEED] m/s: heard as a move, never as a click.
 */
object FmxRoom {
    const val C = 343.0
    const val R_REF = 2.0
    const val R_MIN = 0.25
    const val SPEED = 12.0
    const val MAX_ORDER = 3
    const val MAX_SPEED = 40.0
    const val MAX_REACH = 80.0
    /** Per path: delay (samples), gain, 1 if off a wall, air pole. */
    const val STRIDE = 4

    /** Microphone pairs: spacing (m), each capsule's angle off the front (degrees, the left one to the left), and how
     *  directional (0 omni, 0.5 cardioid): pick-up = 1 - k + k cos(angle off its axis). Mono is one omni on both sides. */
    enum class Mics(val label: String, val spacing: Double, val angle: Double, val k: Double, val mono: Boolean = false) {
        ORTF("ORTF (cardioids 17 cm apart, 110°)", 0.17, 55.0, 0.5), AB("AB (omnis 60 cm apart)", 0.6, 0.0, 0.0),
        XY("XY (cardioids together, 90°)", 0.0, 45.0, 0.5), MONO("Mono (one omni)", 0.0, 0.0, 0.0, true)
    }
    enum class March(val label: String) { OFF("Off"), LR("Past, left to right"), RL("Past, right to left"), BOTH("Up and down the street") }
    enum class Arrange(val label: String, val help: String) {
        ARC("Arc", "a stage in front of the microphones, 3 m away (as wide as Spread)"),
        LINE("Line", "a row from wall to wall, 3 m in front: the middle ones are nearer than the ends"),
        CIRCLE("Circle", "round the microphones, 2.5 m away"),
        STACK("Stack", "all in one place: the same note adds up in phase, until one is moved"),
        SCATTER("Scatter", "anywhere in front of the microphones"),
        BAND("Band", "a marching block 4 m in front, ranks of 2 to 4 across, 1.5 m apart (for March)")
    }

    data class Pt(val x: Double, val y: Double)
    data class Marching(val mode: March = March.OFF, val speed: Double = 1.5, val reach: Double = 50.0)

    /** The room, in metres: x across it, y from the back wall to the front; the listener faces the front (+y).
     *  [refl]: what a wall gives back (0..0.95); [damp]: how much duller (0..1); [order]: bounces heard (0..3); [spin]:
     *  turns a second of the arrangement about its centre (-1..1); [march]: the arrangement walking down a street;
     *  [pos]: where each engine stands; [layout]: the arrangement they were put in (null once one was moved by hand),
     *  arranged again for [n] engines when the count changes. */
    data class Room(val on: Boolean = false, val w: Double = 10.0, val d: Double = 8.0, val refl: Double = 0.5, val damp: Double = 0.4,
                    val order: Int = 1, val mics: Mics = Mics.ORTF, val spin: Double = 0.0, val march: Marching = Marching(),
                    val listener: Pt = Pt(5.0, 2.0), val pos: List<Pt> = List(Fmx.MAX) { Pt(5.0, 5.0) },
                    val layout: Arrange? = Arrange.ARC, val n: Int = 0) {
        val marching get() = march.mode != March.OFF
        /** Everything in range, everyone inside (stored settings, a room made smaller). */
        fun sanitized(): Room {
            val w = w.coerceIn(2.0, 30.0); val d = d.coerceIn(2.0, 30.0)
            fun fit(p: Pt) = Pt(p.x.coerceIn(0.1, w - 0.1), p.y.coerceIn(0.1, d - 0.1))
            return copy(w = w, d = d, refl = refl.coerceIn(0.0, 0.95), damp = damp.coerceIn(0.0, 1.0), order = order.coerceIn(0, MAX_ORDER),
                spin = spin.coerceIn(-1.0, 1.0), march = march.copy(speed = march.speed.coerceIn(0.5, MAX_SPEED), reach = march.reach.coerceIn(10.0, MAX_REACH)),
                listener = fit(listener), pos = List(Fmx.MAX) { fit(pos.getOrElse(it) { listener }) }, n = n.coerceIn(0, Fmx.MAX))
        }
    }

    /** Image sources up to [order] bounces, the direct one included; on a street (open at both ends) only off its sides. */
    fun paths(order: Int, open: Boolean = false) = if (open) 2 * order + 1 else 2 * order * (order + 1) + 1
    /** How many paths the room renders per engine (both microphones), for the CPU plan; 0 for the stereo placement. */
    fun roomPaths(room: Room) = if (room.on) paths(room.order, room.marching) * (if (room.mics.mono) 1 else 2) else 0
    /** Along one axis of a room [size] long, image a of a point at p lies at p + a size for even a and at (a + 1) size - p
     *  for odd a, |a| bounces away. */
    fun image(p: Double, a: Int, size: Double) = if (a and 1 == 0) p + a * size else (a + 1) * size - p
    private const val AIR_FROM = 5.0
    private fun airAt(r: Double, sr: Int) = exp(-2 * PI * 8000 * sqrt(30 / r) / sr)
    /** The air as a one-pole low-pass (its pole): none up to 5 m, then a cutoff of about 10 kHz at 30 m and 5.5 kHz at
     *  100 m (roughly ISO 9613 at 20 C and 50 % humidity: 0.1 dB/m at 8 kHz). */
    fun airPole(r: Double, sr: Int) = if (r <= AIR_FROM) 0.0 else max(0.0, airAt(r, sr) - airAt(AIR_FROM, sr))
    /** Where the band's centre is along the street after [travelled] metres, in metres from the microphones (+ to the
     *  right); [reach] is how far the street goes either side. A pass starts at the far end and starts again there. */
    fun marchAt(mode: March, reach: Double, travelled: Double): Double {
        val l = 2 * reach
        fun m(x: Double, p: Double) = ((x % p) + p) % p
        return when (mode) {
            March.RL -> reach - m(travelled, l)
            March.BOTH -> { val x = m(travelled, 2 * l); -reach + (if (x < l) x else 2 * l - x) }
            else -> -reach + m(travelled, l)
        }
    }

    /**
     * The paths from a source to the microphones, written to [l] and [r] ([STRIDE] per path). The source is at (x, y); or,
     * given [at], at(tau, out) says where it was tau seconds ago, and each path's delay is solved for the moment the sound
     * left it (by iteration, starting from the delays already in [l] and [r] when [guess]). Returns [r], or [l] itself
     * for mono (both sides the same).
     */
    fun trace(room: Room, x: Double, y: Double, gain: Double, sr: Int, l: DoubleArray, r: DoubleArray,
              at: ((Double, DoubleArray) -> Unit)? = null, guess: Boolean = false): DoubleArray {
        val m = room.mics; val lx = room.listener.x; val ly = room.listener.y; val order = room.order.coerceIn(0, MAX_ORDER)
        val sides = if (m.mono) 1 else 2; val ax = m.angle * PI / 180; val big = if (room.marching) 0 else order
        val p = doubleArrayOf(x, y); val iters = if (at != null) (if (guess) 2 else 5) else 1
        for (s in 0 until sides) {
            val out = if (s == 1) r else l; val mx = lx + (if (s == 1) 1 else -1) * m.spacing / 2; val axis = if (s == 1) ax else -ax
            var k = 0
            for (a in -big..big) {
                val left = order - abs(a)
                for (b in -left..left) {
                    var tau = if (guess) out[k] / sr else 0.0; var dx = 0.0; var dy = 0.0; var dist = R_MIN
                    repeat(iters) {
                        at?.invoke(tau, p)
                        dx = image(p[0], a, room.w) - mx; dy = image(p[1], b, room.d) - ly
                        dist = max(R_MIN, hypot(dx, dy)); tau = dist / C
                    }
                    val bounces = abs(a) + abs(b); val pick = 1 - m.k + m.k * cos(atan2(dx, dy) - axis)
                    out[k] = max(1.0, tau * sr)
                    out[k + 1] = gain * R_REF / dist * room.refl.pow(bounces) * pick
                    out[k + 2] = if (bounces > 0) 1.0 else 0.0
                    out[k + 3] = airPole(dist, sr)
                    k += STRIDE
                }
            }
        }
        return if (m.mono) l else r
    }

    fun centre(pos: List<Pt>, n: Int): Pt {
        var cx = 0.0; var cy = 0.0
        for (i in 0 until n) { cx += pos[i].x / n; cy += pos[i].y / n }
        return Pt(cx, cy)
    }
    /** Where engine [e] stands: its place in the arrangement, turned by [phase] (radians) about the centre [c] of the
     *  engines, and on a march with that centre [along] metres along the street from the microphones. Kept 10 cm from
     *  the walls; a street has no ends. */
    fun pose(room: Room, e: Int, c: Pt, phase: Double, along: Double?, out: DoubleArray = DoubleArray(2)): DoubleArray {
        val cs = cos(phase); val sn = sin(phase); val dx = room.pos[e].x - c.x; val dy = room.pos[e].y - c.y
        val ox = cs * dx - sn * dy; val oy = sn * dx + cs * dy
        out[0] = if (along == null) (c.x + ox).coerceIn(0.1, room.w - 0.1) else room.listener.x + along + ox
        out[1] = (c.y + oy).coerceIn(0.1, room.d - 0.1)
        return out
    }
    fun place(room: Room, e: Int, n: Int, phase: Double, along: Double? = null) = pose(room, e, centre(room.pos, n), phase, along)
    /** Damping 0..1 is the walls' low-pass from none to 1.5 kHz; the coefficient of the one-pole filter, 1 = none. */
    fun dampCoef(damp: Double, sr: Int) = if (damp <= 0) 1.0 else 1 - exp(-2 * PI * 16000 * (1.5 / 16).pow(damp) / sr)

    /** What the paths do to a sound every engine plays, at the frequencies [hz]: |H| per microphone. [traced] is a list
     *  of (left, right) from [trace], one per engine, all with [count] paths. */
    fun response(traced: List<Pair<DoubleArray, DoubleArray>>, count: Int, hz: DoubleArray, sr: Int, coef: Double): Array<DoubleArray> {
        val out = arrayOf(DoubleArray(hz.size), DoubleArray(hz.size))
        fun pole(re: Double, im: Double, a: Double, w: Double): Pair<Double, Double> {   // (re, im) times a / (1 - (1 - a) e^-jw)
            val q = 1 - a; val dr = 1 - q * cos(w); val di = q * sin(w); val dm = dr * dr + di * di
            val hr = a * dr / dm; val hi = -a * di / dm
            return (re * hr - im * hi) to (re * hi + im * hr)
        }
        for (j in hz.indices) {
            val w = 2 * PI * hz[j] / sr
            for (s in 0 until 2) {
                var re = 0.0; var im = 0.0
                for (t in traced) {
                    val p = if (s == 0) t.first else t.second
                    var k = 0
                    while (k < STRIDE * count) {
                        var v = (cos(w * p[k]) * p[k + 1]) to (-sin(w * p[k]) * p[k + 1])
                        if (p[k + 2] != 0.0) v = pole(v.first, v.second, coef, w)
                        if (p[k + 3] != 0.0) v = pole(v.first, v.second, 1 - p[k + 3], w)
                        re += v.first; im += v.second
                        k += STRIDE
                    }
                }
                out[s][j] = hypot(re, im)
            }
        }
        return out
    }

    /** Where [n] engines stand for an arrangement; the rest of the [Fmx.MAX] keep their places. [rnd] gives 0..1. */
    fun arrange(room: Room, how: Arrange, n: Int, spread: Double = 1.0, rnd: () -> Double = Math::random): List<Pt> {
        val lx = room.listener.x; val ly = room.listener.y; val w = room.w; val d = room.d
        fun fit(x: Double, y: Double) = Pt((Math.round(x * 100) / 100.0).coerceIn(0.1, w - 0.1), (Math.round(y * 100) / 100.0).coerceIn(0.1, d - 0.1))
        fun t(e: Int) = if (n > 1) e.toDouble() / (n - 1) - 0.5 else 0.0
        val across = if (n <= 2) n else if (n <= 6) 2 else if (n <= 12) 3 else 4
        val ranks = ceil(n.toDouble() / across).toInt()
        val by = (ly + 4).coerceIn(0.1 + 0.75 * (across - 1), max(0.1 + 0.75 * (across - 1), d - 0.1 - 0.75 * (across - 1)))
        return List(Fmx.MAX) { e ->
            if (e >= n) room.pos.getOrNull(e)?.let { fit(it.x, it.y) } ?: fit(lx, ly + 3)
            else when (how) {
                Arrange.BAND -> fit(lx + 1.5 * (e / across - (ranks - 1) / 2.0), by + 1.5 * (e % across - (across - 1) / 2.0))
                Arrange.LINE -> fit(0.1 + (w - 0.2) * (if (n > 1) e.toDouble() / (n - 1) else 0.5), ly + 3)
                Arrange.CIRCLE -> { val a = 2 * PI * e / n; fit(lx + 2.5 * sin(a), ly + 2.5 * cos(a)) }
                Arrange.STACK -> fit(lx, ly + 3)
                Arrange.SCATTER -> fit(0.3 + rnd() * (w - 0.6), ly + 0.5 + rnd() * max(0.5, d - ly - 0.8))
                Arrange.ARC -> { val a = 2 * PI / 3 * spread * t(e); fit(lx + 3 * sin(a), ly + 3 * cos(a)) }
            }
        }
    }

    /**
     * The room renderer [Fmx.Mix] uses: a delay line per engine (and a damped copy for the reflections), read along every
     * path with linear interpolation and through the air's low-pass. Delays and gains glide over each block towards
     * where the paths are now. [phase] and [travelled] can be read from another thread to draw where everyone is.
     */
    class Render(val sr: Int, val max: Int = Fmx.MAX) {
        private val size = 1 shl ceil(ln(0.6 * sr) / ln(2.0)).toInt()                   // the longest path: 0.6 s (205 m)
        private val mask = size - 1
        private val all = STRIDE * paths(MAX_ORDER)
        private val dry = arrayOfNulls<FloatArray>(max); private val dull = arrayOfNulls<FloatArray>(max)
        private val z = DoubleArray(max)
        private val cur = Array(max) { arrayOf(DoubleArray(all), DoubleArray(all)) }
        private val tgt = Array(max) { arrayOf(DoubleArray(all), DoubleArray(all)) }
        private val air = Array(max) { arrayOf(DoubleArray(all), DoubleArray(all)) }
        private val n = IntArray(max) { -1 }
        var room = Room(); private set
        private var count = 1
        private val gains = DoubleArray(max) { 1.0 }
        private var coef = 1.0
        private var c = Pt(0.0, 0.0)
        @Volatile var phase = 0.0
        @Volatile var travelled = 0.0                      // metres the band has marched ([marchAt])
        var mono = false; private set
        var slew = SPEED / C; private set                // samples of delay per sample
        private var e0 = 0
        private val at: (Double, DoubleArray) -> Unit = { tau, out -> where(e0, tau, out) }
        private val xy = DoubleArray(2)

        fun set(r: Room, count: Int, gains: List<Double>) {
            room = r; this.count = count.coerceIn(1, max); mono = r.mics.mono
            gains.forEachIndexed { e, g -> if (e < max) this.gains[e] = g }
            coef = dampCoef(r.damp, sr)
            c = centre(r.pos, this.count)
            // A path may change as fast as anything moves on its own (the march, the spin at the arrangement's edge).
            var far = 0.0
            for (e in 0 until this.count) far = max(far, hypot(r.pos[e].x - c.x, r.pos[e].y - c.y))
            val v = (if (r.marching) r.march.speed else 0.0) + 2 * PI * abs(r.spin) * far
            slew = max(SPEED, 1.5 * v) / C
        }
        fun tick(frames: Int) {
            phase = (phase + 2 * PI * room.spin * frames / sr) % (2 * PI)
            if (room.marching) travelled += room.march.speed * frames / sr
        }
        fun moving() = room.spin != 0.0 || room.marching
        fun along(back: Double = 0.0): Double? = if (room.marching) marchAt(room.march.mode, room.march.reach, travelled - room.march.speed * back) else null
        /** Where engine [e] was [tau] seconds ago (turning and marching at the speeds set now). */
        fun where(e: Int, tau: Double, out: DoubleArray): DoubleArray = pose(room, e, c, phase - 2 * PI * room.spin * tau, along(tau), out)
        /** Engine [e] has been silent for longer than its delay line: its paths go straight to where they are now. */
        fun idle(e: Int) { n[e] = -1 }
        /** Engine [e] starts afresh (added, or panic): nothing left in its delay line to be heard again. */
        fun clear(e: Int) { n[e] = -1; z[e] = 0.0; dry[e]?.fill(0f); dull[e]?.fill(0f) }
        /** The march starts again from the far end: the band is there at once (its paths jump, they do not travel). */
        fun restart(t: Double = 0.0) { travelled = t; n.fill(-1) }
        /** For tests: the delay in force on path [k] of engine [e] at microphone [s] (samples), and how many samples of
         *  engine [e]'s delay line are not silent. */
        internal fun delayOf(e: Int, s: Int = 0, k: Int = 0) = cur[e][s][k * STRIDE]
        internal fun written(e: Int) = dry[e]?.count { it != 0f } ?: 0

        /** Add engine [e]'s block [x] (starting at absolute frame [start], ending now) to [l] and [r] through the room. */
        fun add(e: Int, x: FloatArray, start: Long, l: FloatArray, r: FloatArray) {
            val len = x.size; val m = mask
            val p = STRIDE * paths(room.order.coerceIn(0, MAX_ORDER), room.marching)
            val dr = dry[e] ?: FloatArray(size).also { dry[e] = it }
            val du = dull[e] ?: FloatArray(size).also { dull[e] = it }
            var zz = z[e]
            for (i in 0 until len) { val j = ((start + i) and m.toLong()).toInt(); dr[j] = x[i]; zz += coef * (x[i] - zz); du[j] = zz.toFloat() }
            z[e] = zz
            val fresh = n[e] != p
            n[e] = p
            val (tl, tr) = tgt[e]
            if (moving()) { e0 = e; trace(room, 0.0, 0.0, gains[e], sr, tl, tr, at, !fresh) }
            else { where(e, 0.0, xy); trace(room, xy[0], xy[1], gains[e], sr, tl, tr) }
            val step = slew * len; val top = (size - len - 2).toDouble()
            for (s in 0 until (if (mono) 1 else 2)) {
                val cu = cur[e][s]; val t = tgt[e][s]; val zs = air[e][s]; val out = if (s == 1) r else l
                if (fresh) { t.copyInto(cu); zs.fill(0.0) }
                var k = 0
                while (k < p) {
                    val d0 = min(cu[k], top); val d1 = min(top, d0 + (t[k] - d0).coerceIn(-step, step))
                    // Coming nearer (the delay shrinking), louder by (1 - v/c)^-2 = (1 - d')^2, d' the delay's change a sample
                    val dd = (d1 - d0) / len; val g0 = cu[k + 1]; val g1 = t[k + 1] * (1 - dd) * (1 - dd)
                    val buf = if (t[k + 2] != 0.0) du else dr
                    val p0 = cu[k + 3]; val dp = (t[k + 3] - p0) / len; val j = k / STRIDE
                    cu[k] = d1; cu[k + 1] = g1; cu[k + 3] = t[k + 3]
                    if (g0 == 0.0 && g1 == 0.0) { k += STRIDE; continue }
                    val dg = (g1 - g0) / len
                    var za = zs[j]
                    for (i in 0 until len) {
                        val pos = start + i - d0 - dd * i; val q = floor(pos); val f = pos - q; val qi = q.toLong()
                        val s0 = buf[(qi and m.toLong()).toInt()]; val v = s0 + f * (buf[((qi + 1) and m.toLong()).toInt()] - s0)
                        za = v + (p0 + dp * i) * (za - v)
                        out[i] += ((g0 + dg * i) * za).toFloat()
                    }
                    zs[j] = za
                    k += STRIDE
                }
            }
        }
    }

    /** CPU per path per audio frame (ns): a spinning engine through the 26 paths of two bounces, best of two runs. */
    fun measure(ms: Double = 12.0, now: () -> Long = System::nanoTime): Double {
        val sr = 48000; val r = Render(sr, 1); val x = FloatArray(128) { sin(it / 7.0).toFloat() }
        val l = FloatArray(128); val rr = FloatArray(128)
        r.set(Room(on = true, order = 2, damp = 0.5, pos = List(Fmx.MAX) { Pt(3.0, 5.0) }, spin = 0.3), 1, listOf(1.0))
        var f = 0L
        fun block() { r.tick(128); r.add(0, x, f, l, rr); f += 128 }
        repeat(24) { block() }
        var best = Double.MAX_VALUE
        repeat(2) {
            val t0 = now(); val f0 = f; var t = t0
            while ((t - t0) / 1e6 < ms) { repeat(4) { block() }; t = now() }
            best = min(best, (t - t0).toDouble() / (f - f0) / (2 * paths(2)))
        }
        return best
    }
}
