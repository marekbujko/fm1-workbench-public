package com.fm1.workbench.core

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs

/**
 * The organ, the pattern tools and the MIDI clock: the same answers as the web app's `organ.js`, `patgen.js` and
 * `clock.js` (vectors: android/tools/make_play_vectors.cjs), the sequencer's clock on a simulated time line, and
 * FM-1+VA's knob controllers in the Engine and the Software FM-1. What each is, in sound, is the web app's tests
 * (`app/test_organ.cjs`, `test_patgen.cjs`, `test_clock.cjs`, `test_knobs.cjs`).
 */
class GenTest {
    private val vectors by lazy { JSONObject(javaClass.getResource("/gen_vectors.json")!!.readText()) }
    private fun hex(v: IntArray) = v.joinToString("") { "%02x".format(it) }

    // ---- organ ----
    @Test fun makesTheOrganVoicesTheWebAppMakes() {
        val lines = vectors.getJSONArray("organ")
        for (i in 0 until lines.length()) {
            val f = lines.getString(i).split('|')
            val made = Organ.voices(Organ.Options(f[0], f[1], f[2].toInt()), f[3].toInt())
            assertEquals("${f[0]} ${f[1]}: the drawbars not heard", f[4], made.silent.joinToString(","))
            assertEquals("${f[0]} ${f[1]} on ${f[3]}: how many voices", f.size - 5, made.voices.size)
            made.voices.forEachIndexed { e, v -> assertEquals("${f[0]} ${f[1]} vib ${f[2]}, engine $e", f[5 + e], hex(v)) }
        }
        assertTrue(lines.length() >= 100)
    }

    @Test fun anOrganVoiceIsKnownAndItsSettingsAreMadeValid() {
        assertTrue(Organ.made(Organ.voices().voices[0]) && Organ.made(Organ.voices(Organ.Options("888888888"), 2).voices[1]))
        assertFalse(Organ.made(Dx7.initVoice()))
        assertEquals(Organ.Options(listOf(8, 8, 0, 0, 0, 0, 0, 0, 0)), Organ.clean(Organ.Options("98x", "loud", 9)))
        assertEquals("888000000", Organ.Options().digits)
    }

    // ---- pattern tools ----
    private fun text(s: Step) = listOf(if (s.on) 1 else 0, s.vel, s.prob, s.rat, s.nudge, s.pitch, s.pl ?: "", s.gate ?: "", if (s.acc) 1 else 0, if (s.slide) 1 else 0).joinToString(",")
    private fun text(l: List<Step>) = l.joinToString(";") { text(it) }
    private fun steps(t: String) = t.split(';').map { f -> f.split(',').let { Step(it[0] == "1", it[1].toInt(), it[2].toInt(), it[3].toInt(), it[4].toInt(), it[5].toInt(),
        it[6].toIntOrNull(), it[7].toIntOrNull(), it[8] == "1", it[9] == "1") } }

    @Test fun theDiceThrowsWhatTheWebAppsDoes() {
        val t = vectors.getJSONArray("throws")
        for (i in 0 until t.length()) {
            val r = PatGen.rng(t.getJSONArray(i).getLong(0)); val want = t.getJSONArray(i).getJSONArray(1)
            for (k in 0 until want.length()) assertEquals("seed ${t.getJSONArray(i).getLong(0)}, throw $k", want.getDouble(k), r(), 0.0)
        }
    }

    @Test fun acidLinesAndTrackToolsMatchTheWebApp() {
        val acids = vectors.getJSONArray("acids")
        for (i in 0 until acids.length()) {
            val a = acids.getJSONObject(i)
            val line = PatGen.acid(a.getInt("len"), Play.SCALES.first { it.first == a.getString("scale") }.third, a.getInt("octaves"), a.getInt("density"),
                a.getInt("accents"), a.getInt("slides"), PatGen.rng(a.getLong("seed")))
            assertEquals("acid line $i", a.getString("out"), text(line))
        }
        val tools = vectors.getJSONArray("tools")
        for (i in 0 until tools.length()) {
            val t = tools.getJSONObject(i); val track = steps(t.getString("track")); val len = t.getInt("len")
            assertEquals("dice $i", t.getString("dice"), text(PatGen.dice(track, len, t.getInt("amount"), PatGen.rng(t.getLong("seed") and 0xFFFFFFFFL))))
            assertEquals("reverse $i", t.getString("reverse"), text(PatGen.reverse(track, len)))
            assertEquals("shift $i", t.getString("shift"), text(PatGen.shift(track, len, t.getInt("by"))))
            assertEquals("the track itself is left as it was", t.getString("track"), text(track))
        }
        assertTrue(acids.length() >= 20 && tools.length() >= 20)
    }

    // ---- the clock ----
    @Test fun thePulsesToSendAreTheWebApps() {
        val d = vectors.getJSONArray("dues"); val st = Clock.Out(1000.0)
        for (i in 0 until d.length()) {
            val c = d.getJSONArray(i); val want = c.getJSONArray(2)
            val got = Clock.due(st, c.getDouble(0), c.getDouble(1))
            assertEquals(want.length(), got.size)
            for (k in got.indices) assertEquals(want.getDouble(k), got[k], 1e-9)
            assertEquals(c.getDouble(3), st.next, 1e-9)
            assertEquals(c.getDouble(4), Clock.pulseAfter(st, c.getDouble(0), c.getDouble(1) - 33.3), 1e-9)
        }
    }

    @Test fun theFollowerReadsAClockAsTheWebAppsDoes() {
        val runs = vectors.getJSONArray("follow")
        for (r in 0 until runs.length()) {
            val run = runs.getJSONObject(r); val f = Clock.Follower(run.getDouble("fallback"))
            val ops = run.getJSONArray("ops"); val out = run.getJSONArray("out")
            var t = 0.0
            for (i in 0 until ops.length()) {
                val op = ops.getJSONArray(i)
                if (op.length() > 1) t = op.getDouble(1)
                when (op.getString(0)) { "p" -> f.pulse(t); "s" -> f.start(t); "x" -> f.stop(); else -> f.cont() }
                val want: JSONArray = out.getJSONArray(i); val where = "run $r, step $i (${op.getString(0)})"
                assertEquals(where, want.getInt(0), f.n)
                if (want.isNull(1)) assertTrue(where, f.at(f.n + 6).isInfinite()) else assertEquals(where, want.getDouble(1), f.at(f.n + 6), 1e-6)
                assertEquals(where, want.getDouble(2), f.bpm(), 1e-9)
                assertEquals(where, want.getBoolean(3), f.heard()); assertEquals(where, want.getBoolean(4), f.running)
                if (op.length() > 1) { assertEquals(where, want.getBoolean(5), f.alive(t)); if (f.heard()) assertEquals(where, want.getInt(6), f.beatAfter(t + 60)) }
            }
            assertTrue(ops.length() > 150)
        }
    }

    /** The sequencer and the Engine on a simulated time line; every message with the time it is for. */
    private class Rig {
        var t = 1000.0
        val sent = ArrayList<Pair<Double, IntArray>>()
        val engine = Engine({ t }) { b, at -> sent += (if (at > 0) at else t) to b }
        val seq = Sequencer(engine, { t }, StarterKit.defaultPattern().apply { bpm = 125 })      // a pulse every 20 ms, a 1/16 every 120
        fun run(untilMs: Double, each: (() -> Unit)? = null) { while (t < untilMs) { each?.invoke(); engine.tick(); t += 1.0 } }
        fun of(status: Int) = sent.filter { it.second[0] == status }.map { it.first }
        fun notes() = sent.filter { it.second[0] and 0xF0 == 0x90 }.map { it.first }
    }

    @Test fun whilePlayingTheClockGoesOutWithStartAndStop() {
        val r = Rig(); r.seq.setSync("play")
        r.seq.start(); r.run(2000.0); r.seq.stop(); r.run(2300.0)
        val pulses = r.of(Clock.PULSE)
        assertEquals("Start, a moment before the first pulse", listOf(pulses[0] - 1), r.of(Clock.START))
        for (i in 1 until pulses.size) assertEquals("a pulse every 20 ms", 20.0, pulses[i] - pulses[i - 1], 1e-6)
        assertEquals("the first step is on the first pulse", pulses[0], r.notes()[0], 1e-6)
        assertEquals(1, r.of(Clock.STOP).size)
        assertTrue("and no pulse after Stop", pulses.all { it <= r.of(Clock.STOP)[0] + Engine.LOOKAHEAD })
        val n = pulses.size; r.run(2800.0)
        assertEquals("stopped: no more pulses", n, r.of(Clock.PULSE).size)
    }

    @Test fun sentAlwaysTheClockNeverStopsAndPlayStartsOnAPulse() {
        val r = Rig(); r.seq.setSync("always")
        r.run(1500.0)
        assertTrue("pulses with nothing playing", r.of(Clock.PULSE).size > 20 && r.notes().isEmpty())
        r.seq.start(); r.run(2200.0); r.seq.stop(); r.run(2600.0)
        val pulses = r.of(Clock.PULSE)
        for (i in 1 until pulses.size) assertEquals("the pulses are never disturbed", 20.0, pulses[i] - pulses[i - 1], 1e-6)
        assertTrue("the first step is on a pulse", pulses.any { abs(it - r.notes()[0]) < 1e-6 })
        assertTrue("and the pulses go on after Stop", pulses.last() > r.of(Clock.STOP)[0] + 300)
        r.seq.setSync("off"); val n = r.of(Clock.PULSE).size; r.run(3000.0)
        assertTrue("off: none any more, past the few that were on their way", r.of(Clock.PULSE).size <= n + 8)
    }

    @Test fun theSoftwareFm1IsNotSentAClock() {
        val r = Rig(); r.seq.hardware = { false }; r.seq.setSync("play")
        r.seq.start(); r.run(1600.0); r.seq.stop()
        assertTrue(r.of(Clock.PULSE).isEmpty() && r.of(Clock.START).isEmpty() && r.of(Clock.STOP).isEmpty() && r.notes().isNotEmpty())
    }

    @Test fun followingAClockTheStepsAreOnItsPulses() {
        val r = Rig(); r.seq.setSync("follow")
        val ms = 60000.0 / 100 / 24                          // a clock at 100 a minute
        var n = 0; var started = -1; val at = ArrayList<Double>()
        var transport = 0; r.seq.onTransport = { transport++ }
        val feed = { val due = 1010 + n * ms; if (r.t >= due) { r.seq.clockIn(Clock.PULSE, due); at += due; n++ } }
        r.run(1800.0, feed)
        assertTrue("the clock runs, nothing plays", !r.seq.playing && r.notes().isEmpty())
        assertEquals(100.0, r.seq.tempo(), 0.01)
        r.seq.clockIn(Clock.START, r.t); started = n
        r.run(4300.0, feed)
        assertTrue(r.seq.playing)
        val first = at[started]; val step = 6 * ms
        // the first hit of each step (others on it wait a few ms for their voice) is on its pulse
        val firstOfStep = r.notes().groupBy { Math.round((it - first) / step) }.mapValues { e -> e.value.min() - (first + e.key * step) }
        assertTrue("steps were played: ${firstOfStep.size}", firstOfStep.size >= 8)
        assertEquals("the pattern's first step is the first pulse after Start", 0.0, firstOfStep[0]!!, 30.0)   // (the first hit of all loads its whole voice first)
        for ((k, off) in firstOfStep) if (k > 0) assertEquals("step $k on its pulse", 0.0, off, 1.0)
        r.seq.clockIn(Clock.STOP, r.t)
        assertTrue("Stop stops the drums", !r.seq.playing && transport == 2)
    }

    // ---- FM-1+VA's knob controllers ----
    @Test fun theEngineKnowsWhatAKnobDidToTheUnit() {
        val sent = ArrayList<IntArray>()
        val e = Engine({ 0.0 }) { b, _ -> sent += b }
        fun params() = sent.filter { it[0] == 0xF0 }.map { (it[3] shl 7) or it[4] }.sorted()
        fun mods() = listOf(2, 4, 5, 6).map { e.dev!![Dx7.paramIndex(it, "OL")] }
        val v = Dx7.initVoice("KNOBS").also { it[Dx7.FB] = 3; it[Dx7.ALG] = 0 }
        listOf(2 to 60, 4 to 0, 5 to 61, 6 to 96).forEach { (n, l) -> v[Dx7.paramIndex(n, "OL")] = l }
        assertFalse("not FM-1+VA: nothing is sent", e.knob(71, 127)); assertTrue(sent.isEmpty())
        e.firmware = "va"
        e.setVoice(v); sent.clear()
        assertTrue(e.knob(71, 127))
        assertEquals("the controller, on the key channel", listOf(0xB0, 71, 127), sent.single().toList())
        sent.clear(); e.setVoice(v)
        assertEquals("feedback: the unit now has 7, so the voice's own 3 is sent again", listOf(135), params())
        e.knob(58, 67)
        assertEquals("algorithm: the value's upper five bits", 16, e.dev!![134])
        sent.clear(); e.setVoice(v)
        assertEquals(listOf(134), params())
        e.knob(74, 100)                                     // level 78: the mean of 60, 0, 61, 96 is 54, so 24 up
        assertEquals("brightness: the mirror has the levels the unit now has", listOf(84, 24, 85, 99), mods())
        e.knob(74, 64)
        assertEquals("and follows it back: the level that stopped at 99 is no longer the voice's", listOf(61, 1, 62, 76), mods())
        sent.clear(); e.setVoice(v)
        assertEquals("the voice sent again puts its own levels back, and only those", listOf(2, 4, 5, 6).map { Dx7.paramIndex(it, "OL") }.sorted(), params())
        assertFalse(e.envOn)
        for (c in listOf(73, 75, 70, 72)) e.knob(c, 20)
        assertTrue("an envelope controller: the unit's envelope is on from here", e.envOn)
        sent.clear(); e.setVoice(v)
        assertTrue("the envelope is not the voice's: nothing of the voice is sent again", params().isEmpty())
        e.program(4)
        assertEquals("a program change", listOf(0xC0, 4), sent.single().toList())
        assertTrue("the preset's voice is in the unit and its envelope is off", e.dev == null && !e.envOn)
    }

    @Test fun theSoftwareFm1HasTheKnobsAsTheUnitGaveThem() {
        fun synth(profile: String, vararg ccs: Pair<Int, Int>): Fm1Synth {
            val s = Fm1Synth(22050).apply { this.profile = profile }
            val v = Dx7.initVoice("KNOBS")
            v[Dx7.ALG] = 0; listOf(2 to 60, 4 to 0, 5 to 61, 6 to 96, 1 to 99, 3 to 90).forEach { (n, l) -> v[Dx7.paramIndex(n, "OL")] = l }
            for (p in 0 until 155) s.queue(Dx7.paramSysex(p, v[p]), 0)
            s.queue(intArrayOf(0x90, 60, 100), 1)
            ccs.forEachIndexed { i, (cc, x) -> s.queue(if (cc < 0) intArrayOf(0xC0, x) else intArrayOf(0xB0, cc, x), 10L + i) }
            s.render(FloatArray(256), 0)
            return s
        }
        fun after(profile: String, vararg ccs: Pair<Int, Int>) = synth(profile, *ccs).buf
        fun mods(b: IntArray) = listOf(2, 4, 5, 6).map { b[Dx7.paramIndex(it, "OL")] }
        // read back from the unit: levels 60, 0, 61 and 96 came back as 53, 40, 53 and 53 after the knob went 64, 127, 0, 64
        assertEquals(listOf(53, 40, 53, 53), mods(after("va", 74 to 64, 74 to 127, 74 to 0, 74 to 64)))
        assertEquals("up to 99: the mean, 54, moves 45", listOf(99, 45, 99, 99), mods(after("va", 74 to 127)))
        assertEquals("down to 0", listOf(6, 0, 7, 42), mods(after("va", 74 to 0)))
        val b = after("va", 71 to 127, 58 to 67)
        assertEquals("CC 71 = 127 is feedback 7, CC 58 = 67 algorithm 17", listOf(7, 16), listOf(b[Dx7.FB], b[Dx7.ALG]))
        assertEquals("the envelope: off to begin with", listOf(0, 0, 0, 100, 0), synth("va").envelope.toList())
        assertEquals("on from the first of its four; round(value * 100 / 127)", listOf(1, 50, 10, 25, 75), synth("va", 73 to 64, 75 to 13, 70 to 32, 72 to 95).envelope.toList())
        assertEquals("a program change switches it off", listOf(0, 0, 0, 100, 0), synth("va", 73 to 64, -1 to 0).envelope.toList())
        val stock = synth("stock", 74 to 127, 71 to 127, 58 to 127, 73 to 64)
        assertEquals("M-VAVE's firmware has none of these", listOf(60, 0, 61, 96, 0, 0, 0), mods(stock.buf) + listOf(stock.buf[Dx7.FB], stock.buf[Dx7.ALG], stock.envelope[0]))
    }

    @Test fun brightnessIsTheUnits() {
        // read back from FM-1+VA 093 after CC 74 = 64 (level 50): algorithm, operators 1 to 6 before and after
        for ((alg, before, after) in listOf(
            Triple(5, listOf(0, 10, 0, 11, 0, 12), listOf(0, 49, 0, 50, 0, 51)), Triple(5, listOf(0, 0, 0, 1, 0, 0), listOf(0, 50, 0, 51, 0, 50)),
            Triple(5, listOf(0, 50, 0, 51, 0, 99), listOf(0, 33, 0, 34, 0, 82)),
            Triple(23, listOf(0, 0, 10, 0, 0, 11), listOf(0, 0, 49, 0, 0, 50)), Triple(23, listOf(0, 0, 21, 0, 0, 24), listOf(0, 0, 48, 0, 0, 51)),   // a mean of 10.5, 22.5: a half goes up
            Triple(1, listOf(0, 10, 0, 10, 10, 11), listOf(0, 50, 0, 50, 50, 51)), Triple(1, listOf(0, 10, 0, 11, 11, 11), listOf(0, 49, 0, 50, 50, 50)),
            Triple(32, listOf(70, 20, 80, 30, 90, 40), listOf(70, 20, 80, 30, 90, 40))))
            assertEquals("algorithm $alg, $before", after, Dx7.brighten(alg - 1, before.toIntArray(), 64).toList())
        assertEquals("carriers are left alone (algorithm 5, CC 74 = 100)", listOf(70, 68, 80, 78, 90, 88), Dx7.brighten(4, intArrayOf(70, 20, 80, 30, 90, 40), 100).toList())
        assertEquals(null, Dx7.brightMean(31, IntArray(6)))
    }

    @Test fun fmxSendsAKnobWhereItBelongs() {
        val cfg = Fmx.Config(mode = Fmx.Mode.LAYER, count = 2); val st = Fmx.State()
        val live = Fmx.Live(own = arrayOf(null, IntArray(155)))
        for (c in listOf(58, 71, 74)) assertEquals("CC $c changes the voice: not for an engine with its own", listOf(0), Fmx.route(cfg, st, intArrayOf(0xB0, c, 9), live).map { it.first })
        for (c in listOf(70, 72, 73, 75)) assertEquals("CC $c, the envelope, is for every engine", listOf(0, 1), Fmx.route(cfg, st, intArrayOf(0xB0, c, 9), live).map { it.first })
        val pc = Fmx.route(cfg, st, intArrayOf(0xC0, 3), live)
        assertEquals("a program change: the engine with its own voice only has its envelope switched off", listOf(listOf(0xC0, 3), Fmx.ENV_OFF.toList()), pc.map { it.second.toList() })
        val s = Fm1Synth(22050).apply { profile = "va" }
        s.queue(intArrayOf(0xB0, 73, 50), 0); s.queue(Fmx.ENV_OFF, 1); s.render(FloatArray(64), 0)
        assertEquals(0, s.envelope[0])
    }
}
