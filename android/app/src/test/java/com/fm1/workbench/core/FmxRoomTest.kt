package com.fm1.workbench.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.log10
import kotlin.math.sin
import kotlin.math.sqrt

/** The FMX room and march: the same cases as the room part of the web app's `app/test_fmx.cjs`. */
class FmxRoomTest {
    private val sr = 48000
    private fun near(a: Double, b: Double, tol: Double, msg: String) = assertTrue("$msg: $a vs $b", abs(a - b) <= tol)
    private fun room(on: Boolean = true, mics: FmxRoom.Mics = FmxRoom.Mics.ORTF, order: Int = 1, refl: Double = 0.5,
                     listener: FmxRoom.Pt = FmxRoom.Pt(5.0, 2.0), pos: List<FmxRoom.Pt> = List(Fmx.MAX) { FmxRoom.Pt(5.0, 5.0) },
                     march: FmxRoom.Marching = FmxRoom.Marching(), w: Double = 10.0, d: Double = 8.0, spin: Double = 0.0) =
        FmxRoom.Room(on = on, mics = mics, order = order, refl = refl, listener = listener, pos = pos, march = march, w = w, d = d, spin = spin)
    private fun pts(vararg p: Pair<Double, Double>) = List(Fmx.MAX) { p.getOrNull(it)?.let { (x, y) -> FmxRoom.Pt(x, y) } ?: FmxRoom.Pt(5.0, 5.0) }
    private fun arr(n: Int) = DoubleArray(FmxRoom.STRIDE * n)

    @Test fun pathsAndImages() {
        assertEquals(listOf(1, 5, 13, 25), (0..3).map { FmxRoom.paths(it) })
        assertEquals(listOf(1, 3, 5, 7), (0..3).map { FmxRoom.paths(it, true) })
        assertEquals(listOf(3.0, 17.0, -3.0, 23.0, -17.0, 37.0), listOf(0, 1, -1, 2, -2, 3).map { FmxRoom.image(3.0, it, 10.0) })
    }

    @Test fun directPathsAndMicrophones() {
        // one omni, no walls: 1/distance (2 m = 0 dB), distance / 343 m/s late
        var l = arr(1); var r = arr(1)
        assertTrue(FmxRoom.trace(room(mics = FmxRoom.Mics.MONO, order = 0), 5.0, 5.0, 1.0, sr, l, r) === l)
        near(l[0], 3 / 343.0 * sr, 1e-6, "delay of 3 m"); near(l[1], 2 / 3.0, 1e-9, "gain at 3 m"); assertEquals(0.0, l[2], 0.0)
        // ORTF: ahead the same both sides; from the right, louder and earlier on the right
        FmxRoom.trace(room(order = 0), 5.0, 5.0, 1.0, sr, l, r)
        near(l[0], r[0], 1e-9, "ahead: same time"); near(l[1], r[1], 1e-9, "ahead: same level")
        FmxRoom.trace(room(order = 0), 8.0, 2.0, 1.0, sr, l, r)
        assertTrue(r[1] > 2 * l[1] && l[0] - r[0] > 0.17 / 343 * sr * 0.99)
        // XY: no time difference; AB: level by distance only
        FmxRoom.trace(room(mics = FmxRoom.Mics.XY, order = 0), 8.0, 3.0, 1.0, sr, l, r)
        near(l[0], r[0], 1e-9, "XY: same time"); assertTrue(r[1] > l[1])
        FmxRoom.trace(room(mics = FmxRoom.Mics.AB, order = 0), 8.0, 3.0, 1.0, sr, l, r)
        assertTrue(r[0] < l[0]); near(l[1] * hypot(8 - 4.7, 1.0), r[1] * hypot(8 - 5.3, 1.0), 1e-9, "AB")
        // one bounce: 4 more paths, each half as strong at its own distance; the back wall's image at y = -5 (7 m)
        l = arr(5); r = arr(5)
        FmxRoom.trace(room(mics = FmxRoom.Mics.MONO, order = 1), 5.0, 5.0, 1.0, sr, l, l)
        val walls = (0 until 5).map { it * FmxRoom.STRIDE }.filter { l[it + 2] != 0.0 }
        assertEquals(4, walls.size)
        for (k in walls) near(l[k + 1], 0.5 * 2 / (l[k] / sr * 343), 1e-9, "a bounce")
        assertTrue(walls.any { abs(l[it] - 7 / 343.0 * sr) < 1e-6 })
    }

    /** Render [blocks] blocks of [count] engines' input through the room: (left, right, renderer). */
    private fun through(r: FmxRoom.Room, count: Int, input: (Int, Long) -> FloatArray, blocks: Int, gains: List<Double> = List(Fmx.MAX) { 1.0 }): Triple<FloatArray, FloatArray, FmxRoom.Render> {
        val rr = FmxRoom.Render(sr); rr.set(r, count, gains)
        val l = FloatArray(blocks * 128); val rt = FloatArray(blocks * 128); val bl = FloatArray(128); val br = FloatArray(128)
        for (b in 0 until blocks) {
            bl.fill(0f); br.fill(0f); rr.tick(128)
            for (e in 0 until count) rr.add(e, input(e, b * 128L), b * 128L, bl, br)
            bl.copyInto(l, b * 128); br.copyInto(rt, b * 128)
        }
        return Triple(l, rt, rr)
    }
    private fun tone(hz: Double) = { _: Int, f: Long -> FloatArray(128) { i -> sin(2 * PI * hz * (f + i) / sr).toFloat() } }
    private fun rms(x: FloatArray, from: Int, to: Int = x.size): Double { var e = 0.0; for (i in from until to) e += x[i].toDouble() * x[i]; return sqrt(e / (to - from)) }

    @Test fun theRendererMatchesThePathsAndTheCurve() {
        val one = room(mics = FmxRoom.Mics.MONO, order = 0)
        val (l) = through(one, 1, { _, f -> FloatArray(128).also { if (f == 0L) it[0] = 1f } }, 8)
        var sum = 0.0; var at = 0.0
        l.forEachIndexed { i, x -> sum += x; at += x * i.toDouble() }
        near(sum, 2 / 3.0, 1e-6, "the impulse, 3 m away"); near(at / sum, 3 / 343.0 * sr, 1e-3, "when it arrives")
        // 34.3 cm apart (B's level raised to A's): 500 Hz cancels, 1 kHz doubles; the curve says the same
        val two = room(mics = FmxRoom.Mics.MONO, order = 0, pos = pts(5.0 to 5.0, 5.0 to 5.343))
        val g2 = listOf(1.0, 3.343 / 3)
        near(rms(through(two, 2, tone(500.0), 200, g2).first, 200 * 128 - 4800), 0.0, 2e-3, "500 Hz cancels")
        near(rms(through(two, 2, tone(1000.0), 200, g2).first, 200 * 128 - 4800), 2 * (2 / 3.0) * sqrt(0.5), 2e-3, "1 kHz adds up")
        val traced = listOf(5.0 to 5.0, 5.0 to 5.343).mapIndexed { e, (x, y) -> val t = arr(1); FmxRoom.trace(two, x, y, g2[e], sr, t, t); t to t }
        val resp = FmxRoom.response(traced, 1, doubleArrayOf(500.0, 1000.0), sr, 1.0)
        near(resp[0][0], 0.0, 1e-3, "response at 500 Hz"); near(resp[0][1], 4 / 3.0, 1e-3, "response at 1 kHz")
    }

    @Test fun aMoveIsHeardAsAMoveAndTheArrangementSpins() {
        // a path's delay changes by at most SPEED m/s: one block after a jump of 6 m, it has moved 12 m/s worth
        val r = room(mics = FmxRoom.Mics.MONO, order = 0, pos = pts(5.0 to 3.0))
        val (_, _, rr) = through(r, 1, tone(200.0), 4)
        val before = rr.delayOf(0)
        near(before, 1 / 343.0 * sr, 1e-6, "1 m away")
        rr.set(r.copy(pos = pts(5.0 to 9.0)), 1, listOf(1.0))
        rr.add(0, tone(200.0)(0, 512), 512, FloatArray(128), FloatArray(128))
        near(rr.delayOf(0) - before, FmxRoom.SPEED / 343 * 128, 1e-6, "one block: 12 m/s")
        val sp = room(pos = pts(3.0 to 5.0, 7.0 to 5.0))
        assertEquals(listOf(5.0, 3.0), FmxRoom.place(sp, 0, 2, PI / 2).map { Math.round(it * 1e6) / 1e6 })
        assertEquals(listOf(3.0, 5.0), FmxRoom.place(sp, 1, 2, PI).map { Math.round(it * 1e6) / 1e6 })
        val corner = FmxRoom.place(room(pos = pts(0.5 to 0.5, 9.5 to 7.5)), 0, 2, 0.7)
        assertTrue(corner[0] in 0.1..9.9 && corner[1] in 0.1..7.9)
    }

    @Test fun aRestartedMarchJumpsAndPanicLeavesNoEcho() {
        // 1.6 s at 30 m/s: the band is 8 m past the microphone; restarted, it is at once at an end of the street
        // (where the sound arriving now left it: the end of the pass before), not gliding there at 45 m/s
        val street = room(mics = FmxRoom.Mics.MONO, order = 0, march = FmxRoom.Marching(FmxRoom.March.LR, 30.0, 40.0))
        val (_, _, rr) = through(street, 1, tone(300.0), 600)
        assertTrue(rr.delayOf(0) < 10.0 / 343 * sr)
        rr.restart(0.0)
        rr.tick(128); rr.add(0, tone(300.0)(0, 600 * 128L), 600 * 128L, FloatArray(128), FloatArray(128))
        assertTrue("back at an end at once (a glide would be 17 samples a block): ${rr.delayOf(0)}", rr.delayOf(0) > 30.0 / 343 * sr)
        val c = Fmx.Config(Fmx.Mode.UNISON, count = 2, room = room(mics = FmxRoom.Mics.MONO, order = 0))
        val mix = Fmx.Mix(sr); mix.setCount(2); mix.room(c.room, Fmx.placement(c).map { it.gain })
        for (b in Fmx.voiceMessages(Dx7.initVoice("X")) + listOf(intArrayOf(0x90, 69, 100))) for ((e, m) in Fmx.route(c, Fmx.State(), b)) mix.queue(e, m, 0)
        val l = FloatArray(128); val r = FloatArray(128)
        var f = 0L
        while (f < sr / 5) { mix.render(l, r, f); f += 128 }
        assertTrue(mix.space!!.written(1) > 0)
        mix.setCount(1); mix.setCount(2)
        assertEquals("a returning engine starts silent", 0, mix.space!!.written(1))
        mix.reset()
        repeat(4) { mix.render(l, r, 10L * sr + 128 * it) }
        assertTrue("panic: only what was written since", (0 until 2).all { mix.space!!.written(it) <= 4 * 128 })
    }

    @Test fun arrangementsAndStoredSettings() {
        val r = room()
        for (how in FmxRoom.Arrange.values()) {
            val ps = FmxRoom.arrange(r, how, 8, 1.0) { 0.999 }
            assertEquals(Fmx.MAX, ps.size)
            assertTrue(how.name, ps.all { it.x in 0.1..9.9 && it.y in 0.1..7.9 })
        }
        assertTrue(FmxRoom.arrange(r, FmxRoom.Arrange.STACK, 5).take(5).all { it == FmxRoom.Pt(5.0, 5.0) })
        val line = FmxRoom.arrange(r, FmxRoom.Arrange.LINE, 5); fun dl(p: FmxRoom.Pt) = hypot(p.x - 5, p.y - 2)
        assertTrue(dl(line[2]) < dl(line[1]) && dl(line[1]) < dl(line[0]))
        assertTrue(FmxRoom.arrange(room(listener = FmxRoom.Pt(5.0, 4.0)), FmxRoom.Arrange.CIRCLE, 6).take(6).all { abs(hypot(it.x - 5, it.y - 4) - 2.5) < 0.01 })
        val arc = FmxRoom.arrange(r, FmxRoom.Arrange.ARC, 3, 1.0)
        near(arc[0].x, 5 - 3 * sin(PI / 3), 0.01, "arc: 60 deg left"); near(arc[1].x, 5.0, 1e-9, "arc: middle")
        val band = FmxRoom.arrange(r, FmxRoom.Arrange.BAND, 8).take(8)
        assertEquals(3, band.map { it.y }.toSet().size); near(band[3].x - band[0].x, 1.5, 1e-9, "ranks 1.5 m apart")
        val s = FmxRoom.Room(on = true, w = 100.0, d = 1.0, refl = 3.0, order = 9, spin = -5.0, listener = FmxRoom.Pt(50.0, 50.0),
            pos = listOf(FmxRoom.Pt(-1.0, 99.0)), march = FmxRoom.Marching(FmxRoom.March.BOTH, 900.0, 1.0)).sanitized()
        assertTrue(s.w == 30.0 && s.d == 2.0 && s.refl == 0.95 && s.order == 3 && s.spin == -1.0)
        assertEquals(FmxRoom.Pt(29.9, 1.9), s.listener); assertEquals(FmxRoom.Pt(0.1, 1.9), s.pos[0]); assertEquals(Fmx.MAX, s.pos.size)
        assertEquals(FmxRoom.Marching(FmxRoom.March.BOTH, FmxRoom.MAX_SPEED, 10.0), s.march)
    }

    @Test fun whatTheRoomCosts() {
        assertEquals(listOf(2, 10, 26), (0..2).map { FmxRoom.roomPaths(room(order = it)) })
        assertEquals(5, FmxRoom.roomPaths(room(mics = FmxRoom.Mics.MONO, order = 1)))
        assertEquals(0, FmxRoom.roomPaths(room(on = false)))
        assertEquals(6, FmxRoom.roomPaths(room(march = FmxRoom.Marching(FmxRoom.March.LR))))
        val fast = Fmx.Bench(100.0, 400.0, 20.0)
        assertEquals(Fmx.plan(Fmx.Bench(100.0, 400.0), 48000, 8), Fmx.plan(fast, 48000, 8, 0, 0))
        assertTrue(Fmx.plan(fast, 48000, 8, 0, 26).max < Fmx.plan(fast, 48000, 8).max)
        assertTrue(FmxRoom.measure(5.0) > 0)
    }

    @Test fun theMixInARoom() {
        // unison of two engines in one place, in mono: one engine twice as loud (in phase) at 3 m; an omni has no pan law
        val c = Fmx.Config(Fmx.Mode.UNISON, count = 2, detune = 0, room = room(mics = FmxRoom.Mics.MONO, order = 0))
        val one = Fm1Synth(sr); Fmx.voiceMessages(Dx7.initVoice("X")).forEach { one.queue(it, 0) }; one.queue(intArrayOf(0x90, 69, 100), 0)
        val single = FloatArray(sr * 3 / 2 / 128 * 128); val blk = FloatArray(128)
        var i = 0
        while (i < single.size) { one.render(blk, i.toLong()); blk.copyInto(single, i); i += 128 }
        val mix = Fmx.Mix(sr); mix.setCount(2); mix.room(c.room, Fmx.placement(c).map { it.gain })
        val st = Fmx.State()
        for (m in Fmx.voiceMessages(Dx7.initVoice("X")) + listOf(intArrayOf(0x90, 69, 100))) for ((e, b) in Fmx.route(c, st, m)) mix.queue(e, b, 0)
        val l = FloatArray(single.size); val r = FloatArray(single.size); val bl = FloatArray(128); val br = FloatArray(128)
        i = 0
        while (i < l.size) { mix.render(bl, br, i.toLong()); bl.copyInto(l, i); br.copyInto(r, i); i += 128 }
        assertTrue("mono: left is right", l.contentEquals(r))
        near(rms(l, sr / 2), 2 * rms(single, sr / 2) * 2 / 3, 0.02 * rms(single, sr / 2), "two in phase at 3 m")
        mix.room(null); assertEquals(null, mix.space)
    }

    // ---- march ----
    @Test fun theStreet() {
        assertEquals(listOf(-50.0, -25.0, -50.0, -20.0), listOf(0.0, 25.0, 100.0, 130.0).map { FmxRoom.marchAt(FmxRoom.March.LR, 50.0, it) })
        assertEquals(listOf(50.0, 25.0, 50.0), listOf(0.0, 25.0, 100.0).map { FmxRoom.marchAt(FmxRoom.March.RL, 50.0, it) })
        assertEquals(listOf(-50.0, 50.0, 0.0, -50.0, 0.0), listOf(0.0, 100.0, 150.0, 200.0, 250.0).map { FmxRoom.marchAt(FmxRoom.March.BOTH, 50.0, it) })
        val street = room(mics = FmxRoom.Mics.MONO, order = 1, march = FmxRoom.Marching(FmxRoom.March.LR, 1.5, 50.0))
        val l = arr(3); FmxRoom.trace(street, 60.0, 5.0, 1.0, sr, l, l)
        assertEquals(listOf(0.0, 1.0, 1.0), listOf(l[2], l[6], l[10]).sorted())
        assertEquals(50.0, FmxRoom.place(street, 0, 1, 0.0, 45.0)[0], 1e-12)
        assertTrue(FmxRoom.airPole(3.0, sr) == 0.0 && FmxRoom.airPole(30.0, sr) > 0 && FmxRoom.airPole(80.0, sr) > FmxRoom.airPole(30.0, sr))
        fun airDb(r: Double): Double {
            val t = arr(1); FmxRoom.trace(room(mics = FmxRoom.Mics.MONO, order = 0, listener = FmxRoom.Pt(0.0, 0.0), w = 30.0, d = 30.0), 0.0, r, 1.0, sr, t, t)
            val h = FmxRoom.response(listOf(t to t), 1, doubleArrayOf(100.0, 8000.0), sr, 1.0)[0]; return 20 * log10(h[1] / h[0])
        }
        assertTrue(abs(airDb(3.0)) < 1e-6 && airDb(29.0) < -1 && airDb(29.0) > -6)
        val rr = FmxRoom.Render(sr); rr.set(street.copy(march = FmxRoom.Marching(FmxRoom.March.LR, 30.0, 50.0)), 1, listOf(1.0))
        assertTrue(rr.slew >= 45 / 343.0 && rr.moving())
        rr.restart(0.0); assertEquals(0.0, rr.travelled, 0.0)
    }

    /** Upward zero crossings between t0 and t1 (s): Hz. */
    private fun pitch(x: FloatArray, t0: Double, t1: Double): Double {
        val ups = ArrayList<Double>()
        for (i in Math.round(t0 * sr).toInt() until (t1 * sr).toInt()) if (x[i - 1] < 0 && x[i] >= 0) ups.add(i - 1 + x[i - 1] / (x[i - 1] - x[i]).toDouble())
        return (ups.size - 1) / (ups.last() - ups.first()) * sr
    }

    /** One FM-1 marching past at 34.3 m/s (a tenth of the speed of sound), 3 m in front of an omni: heard from where it
     *  was when it played, coming at f / (1 - M cos), going at f / (1 + M cos), and at the same distance louder coming
     *  than going by ((1 + M cos) / (1 - M cos))^2. */
    @Test fun dopplerPitchAndLevel() {
        val m = 0.1; val v = m * 343
        val pass = room(mics = FmxRoom.Mics.MONO, order = 0, pos = pts(5.0 to 5.0), march = FmxRoom.Marching(FmxRoom.March.LR, v, 80.0))
        fun heard(s: Double) = (s + 80) / v + hypot(s, 3.0) / 343
        fun cos(s: Double) = -s / hypot(s, 3.0)
        val (l) = through(pass, 1, tone(1000.0), Math.ceil(4.2 * sr / 128).toInt())
        for (s in listOf(-40.0, 40.0)) near(pitch(l, heard(s) - 0.03, heard(s) + 0.03), 1000 / (1 - m * cos(s)), 2.0, "1 kHz at $s m")
        near(pitch(l, heard(0.0) - 0.01, heard(0.0) + 0.01), 1000.0, 15.0, "as it passes")
        fun lvl(t: Double) = rms(l, Math.round((t - 0.03) * sr).toInt(), Math.round((t + 0.03) * sr).toInt())
        near(lvl(heard(-40.0)) / lvl(heard(40.0)), ((1 + m * cos(-40.0)) / (1 - m * cos(-40.0))).let { it * it }, 0.015, "coming louder than going")
        near(lvl(heard(-40.0)), sqrt(0.5) * 2 / hypot(40.0, 3.0) / (1 - m * cos(-40.0)).let { it * it }, 0.002, "level at 40 m")
        // through the whole mix: the engine's A4 (INIT VOICE is one sine)
        val c = Fmx.Config(Fmx.Mode.UNISON, count = 1, room = pass)
        val mix = Fmx.Mix(sr); mix.setCount(1); mix.room(c.room, Fmx.placement(c).map { it.gain })
        for (b in Fmx.voiceMessages(Dx7.initVoice("X")) + listOf(intArrayOf(0x90, 69, 100))) mix.queue(0, b, 0)
        val n = Math.ceil(4.2 * sr / 128).toInt() * 128
        val out = FloatArray(n); val bl = FloatArray(128); val br = FloatArray(128)
        var i = 0
        while (i < n) { mix.render(bl, br, i.toLong()); bl.copyInto(out, i); i += 128 }
        for (s in listOf(-40.0, 40.0)) near(pitch(out, heard(s) - 0.03, heard(s) + 0.03), 440 / (1 - m * cos(s)), 1.0, "A4 at $s m")
    }
}
