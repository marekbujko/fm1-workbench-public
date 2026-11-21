package com.fm1.workbench.core

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.log10

/** The unit's other engines, Additive and Grains: the same results as the web app's `unit.js`, `additive.js` and
 *  `grains.js` (vectors: android/tools/make_expansion_vectors.cjs), and what the Engine sends for them on simulated
 *  time. What they are on the unit is `test_engines.py` and `test_web_engine.py`. */
class ExpansionTest {
    private val vec = JSONObject(javaClass.getResource("/expansion_vectors.json")!!.readText())
    private fun hex(v: IntArray) = v.joinToString("") { "%02x".format(it) }
    private fun unhex(s: String) = IntArray(s.length / 2) { s.substring(it * 2, it * 2 + 2).toInt(16) }
    private fun JSONArray.arrays() = List(length()) { getJSONArray(it) }
    private fun JSONArray.objects() = List(length()) { getJSONObject(it) }
    private fun JSONArray.strings() = List(length()) { getString(it) }
    private fun JSONArray.ints() = List(length()) { getInt(it) }
    private fun near(what: String, want: Double, got: Double, tol: Double) = assertTrue("$what: $got for $want", abs(want - got) <= tol)

    // ---- the unit's engines ----
    @Test fun erasePresetIsPressedAsTheWebAppPressesIt() {
        val u = vec.getJSONObject("unit")
        val erase = u.getJSONArray("erase").arrays()
        assertEquals(erase.map { it.getString(0) to it.getString(1) }, UnitEngine.ENGINES)
        for (e in erase) {
            val id = e.getString(0)
            assertEquals(id, e.getJSONArray(3).arrays().map { it.ints() }, UnitEngine.erase(id).map { listOf(it.ms, it.cc, it.value) })
            assertEquals(id, e.getInt(2), UnitEngine.eraseMs(id))
        }
        // FX then EDIT, down to row 18, the question, the engine, HOME: nothing among them that could store
        val va = UnitEngine.erase("va").filter { it.value == 127 }.map { it.cc }
        assertEquals(listOf(102, 106) + List(18) { 119 } + listOf(103, 119, 103, 119, 103, 108), va)
        assertTrue(runCatching { UnitEngine.erase("organ") }.isFailure)
    }

    @Test fun virtualAnalogSettingsAreSentAsTheWebAppSendsThem() {
        val u = vec.getJSONObject("unit"); val va = u.getJSONArray("va").objects()
        assertEquals(va.map { it.getString("id") }, UnitEngine.VA.map { it.id })
        for (j in va) {
            val id = j.getString("id"); val s = UnitEngine.va(id)
            assertEquals(id, j.getInt("cc"), s.cc); assertEquals(id, j.getString("label"), s.label); assertEquals(id, j.getInt("def"), s.def)
            assertEquals(id, if (j.isNull("choices")) null else j.getJSONArray("choices").strings(), s.choices)
            j.getJSONArray("values").arrays().forEachIndexed { x, w ->
                assertEquals("$id $x", w.getInt(0), UnitEngine.vaValue(id, x)); assertEquals("$id $x", w.getString(1), UnitEngine.vaLabel(id, x))
            }
            assertEquals(id, j.getJSONArray("outside").ints(), listOf(-3, 250).map { UnitEngine.vaValue(id, it) })
            assertEquals(id, j.getJSONArray("kept").ints(), List(128) { UnitEngine.vaKept(id, it) })
            // what goes out comes back: the unit keeps the value that was meant
            for (x in 0..(s.choices?.let { it.size - 1 } ?: 100)) assertEquals("$id $x", x, UnitEngine.vaKept(id, UnitEngine.vaValue(id, x)))
        }
        for (a in u.getJSONArray("all").arrays()) {
            val c = if (a.isNull(0)) null else a.getJSONObject(0).let { o -> o.keys().asSequence().associateWith { o.getInt(it) } }
            assertEquals("$c", a.getJSONArray(1).arrays().map { it.getInt(0) to it.getInt(1) }, UnitEngine.vaAll(c))
        }
        assertEquals(UnitEngine.vaDefaults(), UnitEngine.vaClean(null))
        assertEquals("20 Hz", UnitEngine.vaLabel("cutoff", 0)); assertEquals("20 k", UnitEngine.vaLabel("cutoff", 100))
    }

    @Test fun theKeysOfAn8BitPresetAreWhereTheWebAppHasThem() {
        val u = vec.getJSONObject("unit"); val parts = u.getJSONArray("parts")
        for (k in 0 until 128) {
            val p = UnitEngine.part(k)
            if (parts.isNull(k)) { assertNull("key $k", p); continue }
            val w = parts.getJSONArray(k)
            assertEquals("key $k", listOf<Any?>(w.getString(0), w.getInt(1), if (w.isNull(2)) null else w.getInt(2), if (w.isNull(3)) null else w.getString(3)),
                listOf(p!!.part, p.key, p.sounds, p.name))
        }
        assertEquals(u.getJSONArray("partList").arrays().map { listOf<Any>(it.getString(0), it.getString(1), it.getInt(2), it.getInt(3), it.getInt(4)) },
            UnitEngine.PARTS.map { listOf<Any>(it.id, it.label, it.lo, it.hi, it.octave) })
        assertEquals(u.getJSONArray("drums").arrays().map { it.getString(0) to it.getInt(1) }, UnitEngine.drumTracks())
        // a part's octave puts the top C of the editor's keyboard (an octave and a C) inside it
        for (p in UnitEngine.PARTS) assertEquals(p.id, p.id, UnitEngine.part(12 * (p.octave + 1) + 12)?.part)
    }

    // ---- Additive ----
    @Test fun additiveRatesAndRecipesAreTheWebApps() {
        val r = vec.getJSONObject("rates")
        assertEquals(r.getJSONArray("speeds").ints(), List(100) { Additive.speedOf(it) })
        for (f in r.getJSONArray("fall").arrays()) assertEquals("a fall of ${f.getDouble(0)} dB a second", f.getInt(1), Additive.rateForFall(f.getDouble(0)))
        for (f in r.getJSONArray("rise").arrays()) assertEquals("a rise of ${f.getDouble(0)} ms", f.getInt(1), Additive.rateForRise(f.getDouble(0)))
        val recipes = vec.getJSONArray("recipes").arrays()
        assertEquals(Additive.WAVES.size * 4, recipes.size)
        for (j in recipes) {
            val what = "${j.getString(0)} ${j.getInt(1)}"; val an = Additive.recipe(j.getString(0), j.getInt(1)); val want = j.getJSONArray(3).arrays()
            assertEquals(what, j.getString(2), an.name); assertEquals(what, want.size, an.partials.size)
            want.forEachIndexed { i, w -> assertEquals(what, w.getDouble(0), an.partials[i].ratio, 0.0); near("$what partial $i", w.getDouble(1), an.partials[i].db, 1e-9) }
        }
    }

    @Test fun additiveMakesTheVoicesTheWebAppMakes() {
        val made = vec.getJSONArray("made").arrays()
        for (j in made) {
            val id = j.getString(0); val nv = j.getInt(1)
            val vs = Additive.voices(Additive.recipe(id, nv * Additive.PER_VOICE), nv, j.getDouble(2), id.uppercase().take(4), j.getString(3))
            assertEquals("$id $nv ${j.getDouble(2)} ${j.getString(3)}", j.getJSONArray(4).strings(), vs.map(::hex))
            assertTrue(vs.all { Additive.made(it) && it[Dx7.ALG] == 31 })
        }
        val drawn = vec.getJSONArray("drawn").objects()
        for ((k, j) in drawn.withIndex()) {
            val ps = j.getJSONArray("partials").arrays().map { Additive.Partial(it.getDouble(0), it.getDouble(1), it.getDouble(2), it.getDouble(3), if (it.isNull(4)) null else it.getDouble(4), it.getDouble(5)) }
            val vs = Additive.voices(Additive.Analysis(null, ps, null), j.getInt("voices"), j.getDouble("cents"), j.getString("name"), j.getString("release"))
            assertEquals("drawn $k", j.getJSONArray("out").strings(), vs.map(::hex))
        }
        assertTrue(made.size >= 80 && drawn.size >= 60)
        assertFalse(Additive.made(Dx7.initVoice()))
    }

    // A tone made by additions and multiplications only, as the vector generator makes it: the same samples to the bit.
    private fun tone(spec: JSONObject): FloatArray {
        val n = spec.getInt("n"); val out = DoubleArray(n)
        for (p in spec.getJSONArray("partials").arrays()) {
            val c = p.getDouble(0); val s = p.getDouble(1); val attack = p.getInt(3); val decay = p.getDouble(4); val knee = p.getInt(5); val decay2 = p.getDouble(6)
            var x = 0.0; var y = 1.0; var g = p.getDouble(2)
            for (i in 0 until n) {
                val env = g * (if (i < attack) i.toDouble() / attack else 1.0)
                out[i] += x * env
                val nx = x * c + y * s; val ny = y * c - x * s; x = nx; y = ny
                g *= if (i < knee) decay else decay2
            }
        }
        return FloatArray(n) { out[it].toFloat() }
    }

    @Test fun additiveFindsThePartialsOfARecordingAsTheWebAppDoes() {
        val tones = vec.getJSONArray("tones").objects()
        for (j in tones) {
            val what = j.getString("what")
            val an = Additive.analyse(tone(j), j.getInt("sr"), j.getInt("count"), if (j.isNull("note")) null else j.getInt("note"))
            near("$what: its pitch", j.getDouble("f0"), an.f0!!, j.getDouble("f0") * 1e-7)
            val want = j.getJSONArray("found").arrays()
            assertEquals(what, want.size, an.partials.size)
            want.forEachIndexed { i, w ->
                val p = an.partials[i]
                near("$what, partial $i: ratio", w.getDouble(0), p.ratio, 1e-6); near("$what, partial $i: level", w.getDouble(1), p.db, 1e-5)
                near("$what, partial $i: attack", w.getDouble(2), p.attackMs, 1e-6); near("$what, partial $i: fall", w.getDouble(3), p.fall1, 1e-5)
                assertEquals("$what, partial $i: a knee or none", w.isNull(4), p.knee == null)
                if (p.knee != null) near("$what, partial $i: knee", w.getDouble(4), p.knee!!, 1e-5)
                near("$what, partial $i: second fall", w.getDouble(5), p.fall2, 1e-5)
            }
            assertEquals(what, j.getJSONArray("out").strings(), Additive.voices(an, Additive.MAX_VOICES, 0.9, "REC", "ring").map(::hex))
        }
        assertEquals(5, tones.size)
        assertTrue(runCatching { Additive.analyse(FloatArray(8000), 22050) }.exceptionOrNull()?.message == "the recording is silent")
        assertTrue(runCatching { Additive.analyse(FloatArray(1000) { 0.5f }, 22050) }.exceptionOrNull()?.message == "the recording is too short")
    }

    @Test fun aStackOnTheSoftwareFm1IsTheWaveOfItsRecipe() {
        // Two voices of a saw's first twelve harmonics, each struck on the same key as the Engine strikes a stack
        val sr = 44100; val synth = Fm1Synth(sr).apply { profile = "va" }
        val vs = Additive.voices(Additive.recipe("saw", 12), 2, 0.9, "SAW")
        vs.forEachIndexed { k, v -> for (p in 0 until 155) synth.queue(Dx7.paramSysex(p, v[p]), 2L * k); synth.queue(intArrayOf(0x90, 57, 100), 2L * k + 1) }
        val buf = FloatArray(sr * 6 / 10); val blk = FloatArray(128)
        var f = 0
        while (f < buf.size) { synth.render(blk, f.toLong()); blk.copyInto(buf, f, 0, minOf(128, buf.size - f)); f += 128 }
        fun level(hz: Double): Double {                                   // one frequency over 0.1 to 0.5 s (Goertzel), in dB
            val n = (0.4 * sr).toInt(); val s = (0.1 * sr).toInt(); val c = 2 * cos(2 * PI * hz / sr)
            var a = 0.0; var b = 0.0
            for (i in 0 until n) { val x = buf[s + i] * (0.5 - 0.5 * cos(2 * PI * i / n)) + c * a - b; b = a; a = x }
            return 10 * log10((a * a + b * b - c * a * b) / (n.toDouble() * n / 16) + 1e-30)
        }
        val first = level(220.0)
        assertTrue("the note sounds ($first dB)", first > -40)
        for (h in 2..12) near("harmonic $h is 1/$h of the first", -20 * log10(h.toDouble()), level(220.0 * h) - first, 1.2)          // the tolerance of app/test_additive.cjs: a level has steps of 0.75 dB
        for (h in 13..14) assertTrue("and there is no harmonic $h", level(220.0 * h) < first - 50)
        // one voice: its six strongest, and no more
        assertTrue(level(220.0 * 7) > first - 20)
    }

    @Test fun aWavFileIsReadAsOneChannel() {
        fun le(v: Int, n: Int) = ByteArray(n) { (v shr (8 * it)).toByte() }
        fun wav(format: Int, channels: Int, bits: Int, data: ByteArray, extra: ByteArray = ByteArray(0)) =
            "RIFF".toByteArray() + le(36 + extra.size + data.size, 4) + "WAVE".toByteArray() + extra + "fmt ".toByteArray() + le(16, 4) + le(format, 2) + le(channels, 2) +
                le(22050, 4) + le(22050 * channels * bits / 8, 4) + le(channels * bits / 8, 2) + le(bits, 2) + "data".toByteArray() + le(data.size, 4) + data
        // 16 bits, two channels: the mean of the two; a chunk before the format is passed over
        val (a, sr) = Wav.mono(wav(1, 2, 16, le(16384, 2) + le(-16384, 2) + le(32767, 2) + le(32767, 2) + le(-32768, 2) + le(0, 2), "LIST".toByteArray() + le(3, 4) + ByteArray(4)))
        assertEquals(22050, sr); assertEquals(listOf(0f, 32767 / 32768f, -0.5f), a.toList())
        assertEquals(listOf(-1f, 0.5f), Wav.mono(wav(1, 1, 24, le(-8388608, 3) + le(4194304, 3))).first.toList())
        assertEquals(listOf(0.25f, -0.75f), Wav.mono(wav(3, 1, 32, le(java.lang.Float.floatToIntBits(0.25f), 4) + le(java.lang.Float.floatToIntBits(-0.75f), 4))).first.toList())
        assertEquals(listOf(-1f, 0f, 127 / 128f), Wav.mono(wav(1, 1, 8, byteArrayOf(0, 128.toByte(), 255.toByte()))).first.toList())
        assertEquals("not a WAV file", runCatching { Wav.mono("ID3 and so on".toByteArray()) }.exceptionOrNull()?.message)
        assertTrue(runCatching { Wav.mono(wav(85, 2, 16, ByteArray(8))) }.exceptionOrNull() is IllegalArgumentException)
        // a WAV of a tone goes through the analysis like the samples themselves
        val tone = tone(vec.getJSONArray("tones").getJSONObject(0)); val pcm = ByteArray(tone.size * 2)
        tone.forEachIndexed { i, x -> val s = Math.round(x * 32767.0).toInt(); pcm[2 * i] = s.toByte(); pcm[2 * i + 1] = (s shr 8).toByte() }
        val (x, rate) = Wav.mono(wav(1, 1, 16, pcm))
        near("the pitch of the tone in the file", 220.0, Additive.analyse(x, rate).f0!!, 0.05)
    }

    // ---- Grains ----
    private fun grainCfg(j: JSONObject) = Grains.Config(j.getBoolean("on"), j.getInt("density"), j.getInt("length"), j.getInt("jitter"), j.getInt("scatter"),
        j.getInt("octaves"), j.getInt("timbre"), j.getInt("soften"))

    @Test fun grainsAndTheirVoicesAreTheWebApps() {
        for (j in vec.getJSONArray("grains").objects()) {
            val cfg = grainCfg(j.getJSONObject("cfg")); val rand = PatGen.rng(j.getLong("seed")); val notes = j.getJSONArray("notes").ints()
            j.getJSONArray("out").arrays().forEachIndexed { i, w ->
                val g = Grains.grain(cfg, notes, j.getInt("vel"), rand)
                assertEquals("$cfg grain $i", listOf(w.getInt(0), w.getInt(1), w.getInt(3)), listOf(g.note, g.vel, g.length))
                near("$cfg grain $i: its time", w.getDouble(2), g.at, 1e-9)
            }
        }
        val voices = vec.getJSONArray("grainVoices").objects()
        for (j in voices) {
            val cfg = grainCfg(j.getJSONObject("cfg")); val rand = PatGen.rng(j.getLong("seed")); val vced = unhex(j.getString("vced"))
            assertEquals("$cfg", j.getJSONArray("out").strings(), List(4) { hex(Grains.voice(vced, cfg, rand)) })
        }
        assertTrue(voices.size >= 40)
        assertEquals(Grains.Config(true, 60, 8, 0, 24, 3, 100, 0), Grains.clean(Grains.Config(true, 900, 1, -5, 99, 7, 101, -1)))
    }

    // ---- the Engine: what is sent, and when ----
    private class Rig(firmware: String = "stock") {
        var t = 1000.0
        val sent = ArrayList<Pair<Double, IntArray>>()          // (the time each message is for, the message)
        val engine = Engine({ t }) { b, at -> sent += (if (at > 0) at else t) to b }.apply { this.firmware = firmware }
        fun run(ms: Double) { val until = t + ms; while (t < until) { engine.tick(); t += 1.0 } }
        fun inOrder() = sent.withIndex().sortedWith(compareBy({ it.value.first }, { it.index })).map { it.value }
        fun ons() = inOrder().filter { it.second[0] and 0xF0 == 0x90 }
        fun offs() = inOrder().filter { it.second[0] and 0xF0 == 0x80 }
        fun params() = sent.count { it.second[0] == 0xF0 }
        /** The voice (its 145 sound values) the unit holds at each note-on, from the parameter changes before it. */
        fun voiceAtOns(start: IntArray): List<IntArray> {
            val dev = start.copyOf(145); val out = ArrayList<IntArray>()
            for ((_, m) in inOrder()) {
                if (m[0] == 0xF0) { val p = (m[3] shl 7) or m[4]; if (p < 145) dev[p] = m[5] } else if (m[0] and 0xF0 == 0x90) out += dev.copyOf()
            }
            return out
        }
        /** Every key has had as many note-offs as note-ons: nothing hangs on a unit that gives each note-on a voice. */
        fun balanced(): Boolean {
            val open = IntArray(128)
            for ((_, m) in sent) { if (m[0] == 0x90) open[m[1]]++ else if (m[0] == 0x80) open[m[1]]-- }
            return open.all { it == 0 }
        }
    }
    private fun sound(v: IntArray) = v.copyOf(145).also { it[144] = 24 }       // as the unit holds it: its transpose stays neutral

    @Test fun aStackedNoteIsStruckOnceForEachVoiceAndLetGoAsOften() {
        val vs = Additive.voices(Additive.recipe("pulse25", 18), 3, name = "PULS")
        val differ = (0 until 145).count { vs[0][it] != vs[1][it] }
        assertEquals(3, vs.size); assertTrue("the voices differ in pitches and levels only ($differ)", differ in 6..18)
        val r = Rig(); r.engine.setVoice(vs[0], withName = true); r.run(60.0); r.sent.clear()
        r.engine.layers = vs
        val id = r.engine.note(60, 100, r.t + 5, null, melodic = true); r.run(60.0)
        val ons = r.ons()
        assertEquals("a note-on for each voice", listOf(60, 60, 60), ons.map { it.second[1] })
        assertEquals("each after its voice's changes", vs.map { hex(sound(it)) }, r.voiceAtOns(vs[0]).map(::hex))
        assertTrue("the last a few ms after the first (${ons[2].first - ons[0].first})", ons[2].first - ons[0].first in 2.0..12.0)
        assertTrue("and the first voice is the unit's again, for the next note", r.engine.dev!!.copyOf(145).contentEquals(sound(vs[0])))
        assertTrue(r.offs().isEmpty())
        r.engine.noteOff(60, null, id); r.run(20.0)
        assertEquals("a note-off for each", 3, r.offs().size); assertTrue(r.balanced())

        // a note with a length, twice on one key: each ends with all its voices; a drum hit is one note-on
        r.sent.clear()
        r.engine.note(64, 90, r.t + 5, 40.0, melodic = true); r.engine.note(64, 90, r.t + 100, 40.0, melodic = true)
        r.engine.hit(vs[0], 36, 110, r.t + 200, 30.0); r.run(400.0)
        assertEquals(listOf(64, 64, 64, 64, 64, 64, 36), r.ons().map { it.second[1] })
        assertEquals(7, r.offs().size); assertTrue(r.balanced())
        val firstOff = r.offs()[0].first; val secondOn = r.ons()[3].first
        assertTrue("the first note ends at its own length, before the second starts ($firstOff, $secondOn)", firstOff < secondOn)

        // panic: the sweep is one note-off a key, and a held stacked note needs the rest
        r.sent.clear(); r.engine.note(67, 100, r.t + 2, null, melodic = true); r.run(30.0); r.engine.panic(); r.run(40.0)
        assertEquals(3, r.sent.count { it.second[0] == 0x80 && it.second[1] == 67 })
        // one voice is no stack, and no stack is played while the unit is on another engine
        r.sent.clear(); r.engine.layers = vs.take(1); r.engine.note(60, 100, r.t + 2, 20.0, melodic = true); r.run(60.0)
        assertEquals(1, r.ons().size)
        r.engine.layers = null
    }

    @Test fun theUnitOnAnotherEngineIsSentNoFmVoice() {
        assertFalse("M-VAVE's firmware has one engine", Rig().engine.setUnit("va"))
        val r = Rig("va"); val organ = Dx7.initVoice().also { it[144] = 36 }
        r.engine.setVoice(organ); r.run(60.0); r.sent.clear()
        assertEquals(12, r.engine.trn)
        assertFalse(r.engine.setUnit("fm")); assertEquals("fm", r.engine.unit)
        assertTrue(r.engine.setUnit("8bit")); assertEquals("8bit", r.engine.unit)
        r.run(UnitEngine.eraseMs("8bit") + 50.0)
        val cc = r.inOrder()
        assertTrue("controllers only", cc.all { it.second[0] == 0xB0 })
        assertEquals(UnitEngine.erase("8bit").map { listOf(it.cc, it.value) }, cc.map { listOf(it.second[1], it.second[2]) })
        UnitEngine.erase("8bit").forEachIndexed { i, p -> assertEquals("press $i", p.ms.toDouble(), cc[i].first - cc[0].first, 1e-6) }
        assertTrue("none of them SAVE's, which has no controller", cc.none { it.second[1] !in setOf(102, 103, 106, 108, 119) })
        // no FM voice goes out, and keys are untransposed: the drums are on their own keys
        r.sent.clear()
        r.engine.setVoice(organ); r.engine.setParam(Dx7.paramIndex(1, "OL"), 80); r.engine.hit(Kalimba.voice(), 17, 100, r.t + 5, 60.0); r.run(120.0)
        assertEquals(0, r.params()); assertEquals(0, r.engine.trn)
        assertEquals(listOf(17), r.ons().map { it.second[1] }); assertTrue(r.balanced())
        // a stack is not played either
        r.sent.clear(); r.engine.layers = Additive.voices(Additive.recipe("saw", 12)); r.engine.note(60, 100, r.t + 2, 20.0, melodic = true); r.run(60.0)
        assertEquals(1, r.ons().size); r.engine.layers = null
        // a preset selected on the unit is FM again, and everything is sent anew
        r.sent.clear(); r.engine.program(0); assertEquals("fm", r.engine.unit)
        r.engine.setVoice(organ); r.run(60.0)
        assertEquals(146, r.params()); assertEquals(12, r.engine.trn)
        // and so is a change of firmware
        r.engine.setUnit("va"); r.engine.firmware = "stock"; assertEquals("fm", r.engine.unit)
    }

    @Test fun aCloudOfGrainsOnTheEngine() {
        val voice = Kalimba.voice()
        val r = Rig(); r.engine.setVoice(voice, withName = true); r.run(60.0); r.sent.clear()
        val g = Grains.Player(r.engine, { r.t }, { voice }, { 63 }, PatGen.rng(7))
        g.set(Grains.Config(on = true, density = 30, length = 24, jitter = 35, scatter = 5, octaves = 1, timbre = 40, soften = 30))
        g.down(60, 100); g.down(64, 90); assertTrue(g.running)
        r.run(1000.0)
        val during = r.ons().size
        assertTrue("30 grains a second ($during)", during in 28..32)
        assertTrue("each with a voice of its own (${r.params()} parameter changes)", r.params() >= 20)
        assertTrue("on the keys held, scattered 5 semitones and an octave", r.ons().all { it.second[1] in 55..81 })
        assertTrue("on more than the two keys", r.ons().map { it.second[1] }.toSet().size > 4)
        g.up(60); g.up(64); r.run(400.0)
        assertFalse("the cloud ends with its keys", g.running)
        assertTrue("at most a few grains after them (${r.ons().size - during})", r.ons().size - during <= 5)
        assertTrue("every grain ends", r.balanced())
        val gaps = r.ons().zip(r.offs()).map { (on, off) -> off.first - on.first }
        assertTrue("24 ms after it started, or sooner for a key struck again (${gaps.maxOrNull()})", gaps.all { it > 0 && it <= 24.0 + 1e-6 })
        assertTrue("and the voice is the editor's again", r.engine.dev!!.copyOf(145).contentEquals(sound(voice)))

        // neither Soften nor Timbre: the voice is left alone, and nothing but notes goes out
        r.sent.clear()
        g.set(g.cfg.copy(soften = 0, timbre = 0)); g.down(72, 100); r.run(500.0); g.reset(); r.run(200.0)
        assertEquals(0, r.params()); assertTrue(r.balanced())
        assertTrue("half a second of it, and what was planned ahead (${r.ons().size} grains)", r.ons().size in 14..20)
        // over an Additive stack a grain is still one note, of the editor's voice (a key by itself is struck once for
        // each voice of the stack)
        val stack = Additive.voices(Additive.recipe("saw", 12))
        r.engine.setVoice(stack[0]); r.run(60.0); r.engine.layers = stack
        r.sent.clear(); r.engine.note(72, 100, r.t + 5, 50.0, melodic = true); r.run(200.0)
        assertEquals(listOf(72, 72), r.ons().map { it.second[1] })
        for (soften in listOf(0, 60)) {
            r.sent.clear()
            val s = Grains.Player(r.engine, { r.t }, { stack[0] }, { 63 }, PatGen.rng(11))
            s.set(Grains.Config(on = true, density = 20, length = 20, jitter = 0, soften = soften)); s.down(60, 100); r.run(1000.0); s.up(60); r.run(300.0)
            val k = r.ons()
            assertTrue("a grain of a cloud over a stack is one note-on (${k.size} in a second)", k.size in 17..23 && k.zipWithNext().all { (a, b) -> b.first - a.first > 40 })
            assertTrue("and the stack's other voice is not sent (${r.params()} parameter changes)", r.params() <= 24)
            assertEquals(k.size, r.offs().size)
        }
        r.engine.layers = null
        // switched off: keys start nothing
        g.set(g.cfg.copy(on = false)); g.down(72, 100); r.run(100.0)
        assertFalse(g.running)
    }
}
