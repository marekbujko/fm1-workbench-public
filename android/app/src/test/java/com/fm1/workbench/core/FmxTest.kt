package com.fm1.workbench.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.log10
import kotlin.math.sqrt

/** FMX routing, placement, capacity and mix: the same cases as the web app's `app/test_fmx.cjs`. */
class FmxTest {
    private fun on(k: Int, v: Int = 100) = intArrayOf(0x90, k, v)
    private fun off(k: Int) = intArrayOf(0x80, k, 0)
    private fun cfg(mode: Fmx.Mode, count: Int, octaves: List<Int> = List(Fmx.MAX) { 0 }, splits: List<Int> = Fmx.defaultSplits(count),
                    levels: List<Double> = List(Fmx.MAX) { 1.0 }, spread: Double = 1.0, detune: Int = 8) =
        Fmx.Config(mode, count = count, octaves = octaves, splits = splits, levels = levels, spread = spread, detune = detune)
    private fun oct(vararg o: Int) = List(Fmx.MAX) { o.getOrElse(it) { 0 } }
    private fun voice(trn: Int = 24) = Dx7.initVoice("X").copyOf(155).also { it[144] = trn }
    private val edit = Dx7.paramSysex(10, 5)
    private fun show(r: List<Pair<Int, IntArray>>) = r.joinToString(" ") { (e, b) -> "$e:${b.joinToString(",")}" }
    private fun check(r: List<Pair<Int, IntArray>>, vararg want: Pair<Int, IntArray>) = assertEquals(show(want.toList()), show(r))
    private fun own(vararg v: IntArray?) = Array(Fmx.MAX) { v.getOrNull(it) }

    @Test fun unisonOnTwoEnginesIsFm2Twin() {
        val st = Fmx.State(); var c = cfg(Fmx.Mode.UNISON, 2, oct(0, 1))
        check(Fmx.route(c, st, on(60)), 0 to on(60), 1 to on(72))
        check(Fmx.route(c, st, edit), 0 to edit, 1 to edit)
        c = c.copy(octaves = oct(0, 0))
        check(Fmx.route(c, st, off(60)), 0 to off(60), 1 to off(72))
        check(Fmx.route(c, st, off(60)), 0 to off(60))           // a stray note-off goes where one FM-1 would get it
    }

    @Test fun layerKeepsVoiceDataOffEnginesWithTheirOwnVoice() {
        val st = Fmx.State(); val c = cfg(Fmx.Mode.LAYER, 2, oct(0, -1))
        val live = Fmx.Live(own(null, voice()))
        check(Fmx.route(c, st, on(60), live), 0 to on(60), 1 to on(48))
        check(Fmx.route(c, st, edit, live), 0 to edit)
        check(Fmx.route(c, st, intArrayOf(0xB1, 1, 64), live), 0 to intArrayOf(0xB1, 1, 64), 1 to intArrayOf(0xB1, 1, 64))
        check(Fmx.route(c, st, intArrayOf(0xE0, 0, 96), live), 0 to intArrayOf(0xE0, 0, 96), 1 to intArrayOf(0xE0, 0, 96))
        check(Fmx.route(c, st, intArrayOf(0xB0, 76, 10), live), 0 to intArrayOf(0xB0, 76, 10))
        check(Fmx.route(c, st, intArrayOf(0xC0, 3), live), 0 to intArrayOf(0xC0, 3), 1 to Fmx.ENV_OFF)   // B keeps its voice; only FM-1+VA's envelope goes off
        check(Fmx.route(c, st, on(5), live), 0 to on(5))           // a key B cannot reach plays on A alone
        check(Fmx.route(c, st, off(5), live), 0 to off(5))
        check(Fmx.route(c, st, edit), 0 to edit, 1 to edit)       // without its own voice B follows the editor
    }

    @Test fun splitDividesTheKeyboardWhereTheKeyWasPlayed() {
        val st = Fmx.State(); val c = cfg(Fmx.Mode.SPLIT, 2)
        assertEquals(60, c.splits[1])
        check(Fmx.route(c, st, on(59)), 0 to on(59))
        check(Fmx.route(c, st, on(60)), 1 to on(60))
        check(Fmx.route(c, st, off(60)), 1 to off(60))
        check(Fmx.route(c, st, off(59)), 0 to off(59))
        check(Fmx.route(c, st, on(50), Fmx.Live(own(null, voice(24)), trn = -12)), 1 to on(62))
        check(Fmx.route(c, Fmx.State(), on(61), Fmx.Live(played = 61 to 59)), 0 to on(61))
        val c4 = cfg(Fmx.Mode.SPLIT, 4, splits = List(Fmx.MAX) { listOf(0, 72, 48, 60).getOrElse(it) { 0 } })
        assertEquals(listOf(0, 2, 2, 3, 3, 1, 1), listOf(30, 48, 59, 60, 71, 72, 100).map { Fmx.route(c4, Fmx.State(), on(it))[0].first })
        assertEquals(listOf(0, 48, 60, 72), Fmx.defaultSplits(4).take(4))
        val s16 = Fmx.defaultSplits(16).subList(1, 16)
        assertTrue(s16.all { it in 0..127 } && s16.zipWithNext().all { (a, b) -> b > a })
    }

    @Test fun rotateTakesTurnsAndPrefersAnEngineWithNoNote() {
        var st = Fmx.State(); var c = cfg(Fmx.Mode.ROTATE, 2, oct(0, 2))
        check(Fmx.route(c, st, on(60)), 0 to on(60))
        check(Fmx.route(c, st, on(64)), 1 to on(64))
        check(Fmx.route(c, st, on(67)), 0 to on(67))
        check(Fmx.route(c, st, off(64)), 1 to off(64))
        check(Fmx.route(c, st, off(60)), 0 to off(60))
        assertTrue(Fmx.Mode.ROTATE.shared && Fmx.Mode.UNISON.shared && !Fmx.Mode.LAYER.shared && !Fmx.Mode.SPLIT.shared)
        st = Fmx.State()                                           // the same key twice: one note-off releases both
        Fmx.route(c, st, on(62)); Fmx.route(c, st, on(62))
        check(Fmx.route(c, st, off(62)), 0 to off(62), 1 to off(62))
        st = Fmx.State(); c = cfg(Fmx.Mode.ROTATE, 4)
        assertEquals(listOf(0, 1, 2), listOf(60, 64, 67).map { Fmx.route(c, st, on(it))[0].first })
        Fmx.route(c, st, off(60))
        check(Fmx.route(c, st, on(72)), 3 to on(72))
        check(Fmx.route(c, st, on(74)), 0 to on(74))
        check(Fmx.route(c, st, on(76)), 1 to on(76))
    }

    @Test fun moreEnginesOwnTransposesAndCountChanges() {
        var st = Fmx.State(); var c = cfg(Fmx.Mode.LAYER, 3)
        val live = Fmx.Live(own(null, null, voice(36)))
        check(Fmx.route(c, st, on(60), live), 0 to on(60), 1 to on(60), 2 to on(72))
        check(Fmx.route(c, st, edit, live), 0 to edit, 1 to edit)
        c = c.copy(count = 2)
        check(Fmx.route(c, st, off(60), live), 0 to off(60), 1 to off(60))
        assertEquals(-1, st.held[2 * 128 + 60])
        st = Fmx.State(); c = cfg(Fmx.Mode.UNISON, 2)
        Fmx.route(c, st, on(60)); c = c.copy(octaves = oct(0, 1))
        check(Fmx.route(c, st, on(60)), 0 to on(60), 1 to off(60), 1 to on(72))
    }

    @Test fun microtuningMovesAnOwnVoiceByTheSameShift() {
        val st = Fmx.State(); val c = cfg(Fmx.Mode.LAYER, 2)
        val v1 = voice().also { it[105 + 17] = 1; it[105 + 20] = 3; it[0 + 20] = 13 }
        val live = Fmx.Live(own(null, v1), shift = Fmx.Shift(2, 3))
        val r = Fmx.route(c, st, on(60), live)
        val params = r.filter { it.first == 1 && it.second[0] == 0xF0 }.map { (_, b) -> listOf((b[3] shl 7) or b[4], b[5]) }
        assertEquals(listOf(listOf(130, 52), listOf(131, 52), listOf(132, 52), listOf(133, 52), listOf(20, 14), listOf(41, 10),
            listOf(62, 10), listOf(83, 10), listOf(104, 10)), params)
        assertEquals("1:144,60,100", show(r.takeLast(1)))
        assertEquals("1:144,62,100", show(Fmx.route(c, st, on(62), live).filter { it.first == 1 }))
        assertEquals(9, Fmx.route(c, st, on(64), Fmx.Live(own(null, v1))).count { it.first == 1 && it.second[0] == 0xF0 })
        val msgs = Fmx.loadVoice(st, 1, Fmx.Voice("X", voice(36), 62))
        assertEquals(146, msgs.size)
        assertEquals(listOf(1, 16, 24), msgs[144].slice(3..5)); assertEquals(listOf(1, 27, 62), msgs[145].slice(3..5))
        assertEquals(Fmx.Shift(0, 0), st.tuned[1])
    }

    @Test fun placementAndTuning() {
        var p = Fmx.placement(cfg(Fmx.Mode.UNISON, 2))
        assertEquals(-1.0, p[0].pan, 1e-9); assertEquals(1.0, p[1].pan, 1e-9)
        assertEquals(1.0, p[0].left, 1e-9); assertEquals(0.0, p[0].right, 1e-9); assertEquals(1.0, p[1].right, 1e-9)
        for (n in listOf(2, 3, 5, 8, 16)) {
            val q = Fmx.placement(cfg(Fmx.Mode.UNISON, n, spread = 0.7))
            assertEquals(n, q.size)
            assertEquals(2.0, q.sumOf { it.left * it.left + it.right * it.right }, 1e-9)
            assertEquals(-0.7, q[0].pan, 1e-9); assertEquals(0.7, q[n - 1].pan, 1e-9)
        }
        p = Fmx.placement(cfg(Fmx.Mode.ROTATE, 4))
        assertEquals(1.0, p[0].left, 1e-9); assertTrue(p.all { abs(it.gain - 1) < 1e-9 })
        p = Fmx.placement(cfg(Fmx.Mode.SPLIT, 3, levels = List(Fmx.MAX) { listOf(1.0, 0.5, 0.0).getOrElse(it) { 1.0 } }))
        assertEquals(listOf(1.0, 0.5, 0.0), p.map { it.gain })
        p = Fmx.placement(cfg(Fmx.Mode.UNISON, 3, levels = List(Fmx.MAX) { 0.0 }))
        assertTrue(p.all { it.gain > 0 })
        assertEquals(listOf(-0.05, 0.05), Fmx.tuning(cfg(Fmx.Mode.UNISON, 2, detune = 10)))
        val t = Fmx.tuning(cfg(Fmx.Mode.UNISON, 5, detune = 20))
        assertEquals(-0.1, t[0], 1e-12); assertEquals(0.0, t[2], 1e-12); assertEquals(0.1, t[4], 1e-12)
        assertEquals(listOf(0.0, 0.0, 0.0), Fmx.tuning(cfg(Fmx.Mode.LAYER, 3, detune = 10)))
    }

    @Test fun planFitsTheDevice() {
        val fast = Fmx.Bench(100.0, 400.0); val slow = Fmx.Bench(540.0, 1730.0)
        assertEquals(Fmx.Plan(11, 6, 6, 24), Fmx.plan(fast, 48000, 8))
        assertEquals(Fmx.Plan(11, 6, 11, 23), Fmx.plan(fast, 48000, 8, 11))
        assertEquals(Fmx.plan(fast, 48000, 8, 11), Fmx.plan(fast, 48000, 8, 40))
        assertEquals(Fmx.Plan(2, 2, 2, 5), Fmx.plan(slow, 48000, 4))
        assertTrue(Fmx.plan(fast, 48000, 2).max < Fmx.plan(fast, 48000, 4).max)
        assertTrue(Fmx.plan(fast, 32000, 8).max > Fmx.plan(fast, 48000, 8).max)
        assertEquals(Fmx.Plan(16, 8, 8, 128), Fmx.plan(Fmx.Bench(1.0, 1.0), 48000, 8))
        assertEquals(Fmx.Plan(16, 8, 16, 256), Fmx.plan(Fmx.Bench(1.0, 1.0), 48000, 8, 16))
        val b = Fmx.measure(5.0)
        assertTrue("$b", b.nsEngine > 0 && b.nsNote > 0 && b.nsNote.isFinite())
    }

    /** A device that cannot render two engines plays one, whatever count was asked for (not two that underrun); two at
     *  least wherever two fit. */
    @Test fun aDeviceTooSlowForTwoPlaysOne() {
        val tooSlow = Fmx.Bench(1500.0, 2500.0); val slow = Fmx.Bench(540.0, 1730.0)   // two of two notes: 13 us a frame, 10.4 there
        assertEquals(Fmx.Plan(1, 1, 1, 3), Fmx.plan(tooSlow, 48000, 4))
        assertEquals(Fmx.plan(tooSlow, 48000, 4), Fmx.plan(tooSlow, 48000, 4, 2))      // two asked for, one fits
        assertEquals(Fmx.plan(tooSlow, 48000, 4), Fmx.plan(tooSlow, 48000, 4, 16))
        assertEquals(Fmx.Plan(1, 1, 1, 3), Fmx.plan(slow, 48000, 2))                    // the slow device on two cores
        assertEquals(Fmx.plan(slow, 48000, 4, 2), Fmx.plan(slow, 48000, 4, 1))          // one kept from a slower plan: two again
        assertEquals(Fmx.Plan(1, 1, 1, 1), Fmx.plan(Fmx.Bench(1e6, 1e6), 48000, 1))    // not even one fits: one, the least there is
        assertEquals(2, Fmx.plan(Fmx.Bench(540.0, 1730.0, 60.0), 48000, 4, 0, 0).max)
        assertEquals(Fmx.Plan(1, 1, 1, 4), Fmx.plan(Fmx.Bench(540.0, 1730.0, 60.0), 48000, 4, 0, 26))   // the room takes the second
    }

    /** One engine: every mode is one FM-1 (notes, voice data and controllers to engine A alone, an own voice on B never
     *  heard), in the middle, as loud on each side as one FM-1, not detuned. */
    @Test fun oneEngineIsOneFm1InEveryMode() {
        for (mode in Fmx.Mode.values()) {
            val st = Fmx.State(); val c = cfg(mode, 1, detune = 20); val live = Fmx.Live(own(null, voice(36)))
            check(Fmx.route(c, st, on(60), live), 0 to on(60))
            check(Fmx.route(c, st, edit, live), 0 to edit)
            check(Fmx.route(c, st, intArrayOf(0xB0, 1, 64), live), 0 to intArrayOf(0xB0, 1, 64))
            check(Fmx.route(c, st, on(64), live), 0 to on(64))
            check(Fmx.route(c, st, off(60), live), 0 to off(60))
            val p = Fmx.placement(c)
            assertEquals(1, p.size); assertEquals(0.0, p[0].pan, 0.0)
            assertEquals("$mode", 1.0, p[0].left, 1e-9); assertEquals("$mode", 1.0, p[0].right, 1e-9)
            assertEquals(listOf(0.0), Fmx.tuning(c))
        }
        for (how in FmxRoom.Arrange.values()) {                       // and stands in the room, in any arrangement
            val at = FmxRoom.arrange(FmxRoom.Room(), how, 1)[0]
            assertTrue("$how $at", at.x > 0 && at.x < 10 && at.y > 0 && at.y < 8)
        }
    }

    private val sr = 48000
    private fun play(mix: Fmx.Mix, c: Fmx.Config, events: List<Pair<Long, IntArray>>, seconds: Double = 1.5): Pair<FloatArray, FloatArray> {
        val st = Fmx.State()
        mix.setCount(c.count); mix.place(Fmx.placement(c)); mix.tune(Fmx.tuning(c))
        for ((f, b) in events) for ((e, m) in Fmx.route(c, st, b)) mix.queue(e, m, f)
        val n = (seconds * sr / 128).toInt() * 128
        val l = FloatArray(n); val r = FloatArray(n); val bl = FloatArray(128); val br = FloatArray(128)
        var i = 0
        while (i < n) { mix.render(bl, br, i.toLong()); bl.copyInto(l, i); br.copyInto(r, i); i += 128 }
        return l to r
    }
    private val init = Fmx.voiceMessages(Dx7.initVoice("X")).map { 0L to it }
    private fun rms(x: FloatArray, from: Int = sr / 2): Double { var e = 0.0; for (i in from until x.size) e += x[i] * x[i]; return sqrt(e / (x.size - from)) }
    private fun corr(a: FloatArray, b: FloatArray): Double { var d = 0.0; var x = 0.0; var y = 0.0; for (i in a.indices) { d += a[i] * b[i]; x += a[i] * a[i]; y += b[i] * b[i] }; return d / sqrt(x * y) }

    @Test fun unisonSpreadsAndKeepsTheLevelOfOneFm1() {
        val one = Fm1Synth(sr); init.forEach { one.queue(it.second, 0) }; one.queue(on(69), 0)
        val single = FloatArray(sr * 3 / 2 / 128 * 128); val blk = FloatArray(128)
        var i = 0
        while (i < single.size) { one.render(blk, i.toLong()); blk.copyInto(single, i); i += 128 }
        val (l, r) = play(Fmx.Mix(sr), cfg(Fmx.Mode.UNISON, 4, detune = 12), init + (0L to on(69)))
        assertTrue("detuned engines spread out: ${corr(l, r)}", corr(l, r) < 0.9)
        val level = 20 * log10(hypot(rms(l), rms(r)) / (sqrt(2.0) * rms(single)))
        assertTrue("unison of four within 2 dB of one FM-1: $level", abs(level) < 2)
        val (l2, r2) = play(Fmx.Mix(sr), cfg(Fmx.Mode.SPLIT, 2), init + (0L to on(48)))
        assertTrue(rms(l2) > 0.01 && rms(r2) == 0.0)
    }

    @Test fun theNoteBudgetIsSharedOut() {
        val mix = Fmx.Mix(sr); mix.budget = 4
        play(mix, cfg(Fmx.Mode.UNISON, 3), init + listOf(0L to on(60), 0L to on(64), 0L to on(67)), 0.1)
        assertEquals(4, mix.voices())
        assertTrue((0 until 3).all { mix.cores[it].activeVoices >= 1 })
    }

    /** From the first block of a burst on: the notes due in a block are counted before it is rendered. Two engines, two
     *  notes in all, sixteen note-ons at once on each (as app/test_fmx.cjs). */
    @Test fun theNoteBudgetHoldsFromTheFirstBlockOfABurst() {
        val mix = Fmx.Mix(sr); mix.setCount(2); mix.budget = 2
        val l = FloatArray(128); val r = FloatArray(128)
        for (e in 0..1) for (k in 0 until 16) mix.queue(e, on(48 + k), 0)
        mix.render(l, r, 0)
        assertEquals(listOf(1, 1), (0..1).map { mix.cores[it].activeVoices })
        var worst = 0
        for (k in 0 until 8) mix.queue(k % 2, on(30 + k), 128L + 128 * k)
        for (f in 128L until 128L * 11 step 128) { mix.render(l, r, f); worst = maxOf(worst, mix.voices()) }
        assertEquals("bursts block after block stay within the budget", 2, worst)
    }

    @Test fun anIdleEngineIsNotRenderedUntilItsNextMessage() {
        val mix = Fmx.Mix(sr); mix.setCount(2)
        val l = FloatArray(128); val r = FloatArray(128)
        var f = 0L
        while (f < 2L * sr) { mix.render(l, r, f); f += 128 }
        assertTrue(mix.cores[1].idleBefore(f + 128))
        mix.queue(1, on(60), f + 64)
        assertTrue(!mix.cores[1].idleBefore(f + 128))
        mix.render(l, r, f)
        assertEquals(1, mix.cores[1].activeVoices)
        val m = Fmx.Mix(sr)
        m.cores[0].queue(Dx7.paramSysex(134, 7), 0); m.cores[0].queue(intArrayOf(0xB1, 4, 1), 0); m.cores[0].render(l, 0)
        m.cores[0].volume = 0.5
        m.setCount(3)
        assertTrue(m.cores[2].buf[134] == 7 && m.cores[2].fx.cc[4] == 1 && m.cores[2].volume == 0.5)
        assertTrue(Fmx.limit(0.5) == 0.5 && Fmx.limit(-0.8) == -0.8 && Fmx.limit(1.0) < 1 && Fmx.limit(5.0) <= 1 && Fmx.limit(-5.0) >= -1)
    }

    @Test fun theEngineTellsWhichNoteAKeyWasAndWithWhichTranspose() {
        var t = 0.0
        val sent = ArrayList<IntArray>()
        val engine = Engine({ t }) { b, _ -> sent.add(b) }
        engine.setVoice(Dx7.initVoice("X").also { it[144] = 12 })   // transposed down an octave
        engine.note(60, 100, 0.0, null)
        val on = sent.last()
        assertEquals(48, on[1])
        assertEquals(60 to -12, engine.played(on))
        assertEquals(null, engine.played(intArrayOf(0x90, 48, 100)))   // only that very message
    }
}
