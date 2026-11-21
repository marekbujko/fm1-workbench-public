package com.fm1.workbench.core

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.log10

/** The kalimba voice maker: the same voices as the web app's `kalimba.js` (vectors: android/tools/make_play_vectors.cjs),
 *  and one of them as sound from the Kotlin Software FM-1. What the voice is, mode by mode, is `app/test_kalimba.cjs`. */
class KalimbaTest {
    @Test fun makesTheVoicesTheWebAppMakes() {
        val lines = JSONObject(javaClass.getResource("/kalimba_vectors.json")!!.readText()).getJSONArray("voices")
        for (i in 0 until lines.length()) {
            val f = lines.getString(i).split('|')
            val o = Kalimba.Options(f[0], f[1].toInt(), f[2].toInt(), f[3].toInt(), f[4].toInt(), f[5].toInt(), f[6])
            assertEquals("$o", f[7], Kalimba.voice(o).joinToString("") { "%02x".format(it) })
        }
        assertTrue(lines.length() >= 500)
    }

    @Test fun settingsAreMadeValidAndAVoiceMadeHereIsKnown() {
        assertEquals(Kalimba.Options(hardness = 100, decay = 0), Kalimba.clean(Kalimba.Options("tin", 400, -3, release = "hold")))
        assertTrue(Kalimba.made(Kalimba.voice()))
        assertEquals("KLMB BAMBO", Dx7.name(Kalimba.voice(Kalimba.Options("bamboo"))))
        assertTrue(!Kalimba.made(Dx7.initVoice()))
    }

    @Test fun aTineRingsAtItsNoteAndDiesAwayOnTheSoftwareFm1() {
        val sr = 22050; val synth = Fm1Synth(sr); val v = Kalimba.voice(Kalimba.Options(beat = 0))
        for (p in 0 until 155) synth.queue(Dx7.paramSysex(p, v[p]), 0)
        synth.queue(intArrayOf(0x90, 60, 100), 1)
        val buf = FloatArray(sr); val blk = FloatArray(128)
        var f = 0
        while (f < buf.size) { synth.render(blk, f.toLong()); blk.copyInto(buf, f, 0, minOf(128, buf.size - f)); f += 128 }
        fun level(hz: Double, t0: Double, dur: Double): Double {             // one frequency over a window (Goertzel), in dB
            val n = (dur * sr).toInt(); val s = (t0 * sr).toInt(); val c = 2 * cos(2 * PI * hz / sr)
            var a = 0.0; var b = 0.0
            for (i in 0 until n) { val x = buf[s + i] * (0.5 - 0.5 * cos(2 * PI * i / n)) + c * a - b; b = a; a = x }
            return 10 * log10((a * a + b * b - c * a * b) / (n.toDouble() * n / 16) + 1e-30)
        }
        val note = 261.6256
        val early = level(note, 0.02, 0.08); val late = level(note, 0.6, 0.08)
        assertTrue("the fundamental sounds ($early dB)", early > -30)
        assertTrue("and has fallen by 6 to 30 dB after 0.6 s (${early - late})", early - late in 6.0..30.0)
        assertTrue("a fifth away there is nothing (30 dB down)", level(note * 1.5, 0.02, 0.08) < early - 30)
        assertTrue("the second mode rings at first", level(note * 6.24, 0.005, 0.03) > early - 30)
        assertTrue("and is gone before the fundamental", level(note * 6.24, 0.6, 0.08) < late - 30)
    }
}
