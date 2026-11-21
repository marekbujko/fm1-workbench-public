package com.fm1.workbench.core

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The play aids: the same answers as the web app's `play.js` (vectors: android/tools/make_play_vectors.cjs), and the
 *  player's messages on a simulated clock, as `app/test_play.cjs` checks them. */
class PlayTest {
    private val vectors by lazy { JSONObject(javaClass.getResource("/play_vectors.json")!!.readText()) }
    private fun config(j: JSONObject) = Play.Config(j.getString("lock"), j.getInt("root"), j.getString("scale"), j.getString("chord"), j.getInt("strum"),
        j.getString("strumDir"), j.getBoolean("arp"), j.getString("mode"), j.getInt("oct"), j.getString("rate"), j.getInt("gate"), j.getInt("swing"), j.getBoolean("latch"))

    @Test fun keysPlayTheNotesTheWebAppPlays() {
        val lines = vectors.getJSONArray("notes")
        for (i in 0 until lines.length()) {
            val f = lines.getString(i).split('|')
            val cfg = Play.Config(lock = f[0], root = f[1].toInt(), scale = f[2], chord = f[3])
            assertEquals(lines.getString(i), f[7], Play.notes(cfg, f[4].toInt(), f[5].toInt(), f[6].toInt()).joinToString(" "))
        }
        assertTrue(lines.length() > 6000)
    }

    @Test fun sessionsOfKeysAndStepsMatchTheWebApp() {
        val runs = vectors.getJSONArray("runs")
        for (r in 0 until runs.length()) {
            val run = runs.getJSONObject(r); val cfg = config(run.getJSONObject("cfg"))
            var seed = run.getLong("seed")
            val dice = { seed = seed * 16807 % 2147483647; seed / 2147483647.0 }
            val st = Play.State(); val ops = run.getJSONArray("ops"); val out = run.getJSONArray("out")
            for (k in 0 until ops.length()) {
                val op = ops.getJSONArray(k)
                val got: Any = when (op.getString(0)) {
                    "d" -> JSONArray(Play.down(cfg, st, op.getInt(1), op.getInt(2), 48).map { JSONArray(listOf(it.note, it.vel, it.delay)) })
                    "u" -> { Play.up(cfg, st, op.getInt(1)); JSONArray(st.chord.map { it.key }) }
                    "x" -> { Play.unlatch(st); JSONArray(st.chord.map { it.key }) }
                    else -> JSONArray((0 until op.getInt(1)).map { JSONArray(Play.step(cfg, st, dice).map { h -> JSONArray(listOf(h.note, h.vel)) }) })
                }
                assertEquals("session $r (${cfg.mode}, ${cfg.oct} octaves), step $k: $op", out.get(k).toString(), got.toString())
            }
        }
        assertTrue(runs.length() >= 40)
    }

    @Test fun stepsSwingAndGateLastAsLongAsInTheWebApp() {
        val t = vectors.getJSONArray("time")
        for (i in 0 until t.length()) {
            val a = t.getJSONArray(i); val bpm = a.getDouble(1)
            val cfg = Play.Config(rate = a.getString(0), swing = a.getInt(2), gate = a.getInt(3))
            assertEquals(a.getDouble(4), Play.stepMs(cfg, bpm), 1e-9)
            assertEquals(a.getDouble(5), Play.swingMs(cfg, bpm, 0), 1e-9)
            assertEquals(a.getDouble(6), Play.swingMs(cfg, bpm, 1), 1e-9)
            assertEquals(a.getDouble(7), Play.gateMs(cfg, bpm), 1e-9)
        }
    }

    @Test fun aStoredConfigurationIsMadeValid() {
        assertEquals(Play.Config(root = 11, oct = 4, gate = 20, arp = true),
            Play.clean(Play.Config(lock = "nonsense", root = 40, scale = "?", chord = "?", strumDir = "?", mode = "?", oct = 9, rate = "?", gate = 3, arp = true)))
    }

    // ---- the player and the Engine: what is sent, and when ----
    private class Rig(var beat: Double? = null) {
        var t = 1000.0
        val sent = ArrayList<Pair<Double, IntArray>>()          // (the time each message is for, the message)
        val engine = Engine({ t }) { b, at -> sent += (if (at > 0) at else t) to b }
        val player = Play.Player(engine, { t }, { 120.0 }, { 60 }, grid = { beat })
        fun run(untilMs: Double) { while (t < untilMs) { engine.tick(); t += 1.0 } }
        fun ons() = sent.filter { it.second[0] and 0xF0 == 0x90 }.map { it.first to it.second[1] }
        fun offs() = sent.filter { it.second[0] and 0xF0 == 0x80 }.map { it.first to it.second[1] }
        /** Every note-on has its note-off at or after it, on the same key: nothing hangs. */
        fun balanced(): Boolean {
            val open = IntArray(128)
            for ((_, m) in sent.sortedWith(compareBy<Pair<Double, IntArray>> { it.first }.thenBy { it.second[0] and 0xF0 })) {
                if (m[0] and 0xF0 == 0x90) open[m[1]]++ else if (m[0] and 0xF0 == 0x80) open[m[1]]--
            }
            return open.all { it <= 0 }
        }
    }

    @Test fun theArpeggiatorStepsOnItsClockAndStopsWithTheKeys() {
        val r = Rig(); val p = r.player
        p.set(Play.Config(arp = true))                              // 1/8 at 120 a minute: a step every 250 ms, sounding for 60% of it
        p.down(60, 100); p.down(64, 100); p.down(67, 100)
        assertTrue(p.running)
        r.run(1700.0)
        assertEquals(listOf(1025.0 to 60, 1275.0 to 64, 1525.0 to 67), r.ons().take(3))
        assertEquals(listOf(1175.0 to 60, 1425.0 to 64), r.offs().take(2))
        p.up(60); p.up(64); p.up(67)
        r.run(2600.0)
        assertFalse("no keys, no arpeggio", p.running)
        assertTrue("nothing new after the keys are up, past what was already on its way", r.ons().all { it.first <= 1700 + Engine.LOOKAHEAD + 5 })
        assertTrue("every note is ended", r.balanced())
        assertEquals("the last note keeps its length", listOf(1675.0 to 67), r.offs().filter { it.first == 1675.0 })
    }

    @Test fun withTheDrumsPlayingTheFirstStepWaitsForTheirBeat() {
        val r = Rig(beat = 940.0); val p = r.player                 // the beat fell 60 ms ago: the next 1/8 is in 190 ms
        p.set(Play.Config(arp = true))
        p.down(60, 100)
        r.run(1300.0)
        assertEquals(1190.0 to 60, r.ons()[0])
    }

    @Test fun aLatchedChordPlaysOnUntilLatchIsOff() {
        val r = Rig(); val p = r.player
        p.set(Play.Config(arp = true, latch = true, mode = "repeat", rate = "1/4"))
        p.down(60, 100); p.down(67, 100); p.up(60); p.up(67)
        r.run(2200.0)
        assertTrue("latched", p.running && r.ons().size >= 4)
        assertEquals("repeat: the chord on one step", listOf(60, 67), r.ons().take(2).map { it.second })
        assertEquals(r.ons()[0].first, r.ons()[1].first, 0.0)
        p.set(Play.Config(arp = true, mode = "repeat", rate = "1/4"))
        r.run(3400.0)
        assertTrue("latch off lets the chord go", !p.running && r.balanced())
    }

    @Test fun aStrummedChordEndsEveryNoteEvenWhenLetGoEarly() {
        val r = Rig(); val p = r.player
        val started = ArrayList<Int>(); val ended = ArrayList<Int>()
        p.onStart = { n, _, _, gate -> if (gate == null) started += n }; p.onEnd = { n -> ended += n }
        p.set(Play.Config(lock = "white", chord = "triad", strum = 30))
        p.down(62, 90)                                              // D in C major: D minor
        r.run(1040.0)
        p.up(62)
        r.run(1200.0)
        assertEquals(listOf(1000.0 to 62, 1030.0 to 65, 1060.0 to 69), r.ons())
        assertEquals("the note not yet started ends just after it starts", listOf(1040.0 to 62, 1040.0 to 65, 1061.0 to 69), r.offs().sortedBy { it.first })
        assertEquals(listOf(62, 65, 69), started); assertEquals(listOf(62, 65, 69), ended)
        assertTrue(r.balanced())
    }

    @Test fun switchingTheArpeggiatorOnLetsGoOfTheKeysAndPanicOfEverything() {
        val r = Rig(); val p = r.player
        p.set(Play.Config()); p.down(60, 100)
        p.set(Play.Config(arp = true))
        assertEquals(listOf(60), r.offs().map { it.second })
        p.set(Play.Config(arp = true, latch = true)); p.down(64, 100); p.up(64)
        p.reset()
        assertTrue(!p.running && p.state.chord.isEmpty() && p.state.keys.isEmpty())
        r.run(1700.0)
        assertTrue(r.balanced())
    }

    @Test fun theArpeggiatorTellsTheLooperEachNoteWithItsTimeAndLength() {
        val r = Rig(); val p = r.player
        val heard = ArrayList<String>()
        p.onStart = { n, v, t, gate -> heard += "$n $v ${t.toInt()} ${gate?.toInt()}" }
        p.set(Play.Config(arp = true, rate = "1/16"))
        p.down(60, 90)
        r.run(1300.0)
        assertEquals(listOf("60 90 1025 75", "60 90 1150 75"), heard.take(2))
    }
}
