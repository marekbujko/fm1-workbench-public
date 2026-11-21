package com.fm1.workbench.core

import org.junit.Assert.*
import org.junit.Test

class PlaybackRegressionTest {
    private class Rig {
        var t = 1000.0
        val sent = ArrayList<IntArray>()
        val engine = Engine({ t }) { b, _ -> sent += b.copyOf() }
        fun run(ms: Double) { val until = t + ms; while (t < until) { engine.tick(); t += 0.5 } }
        fun ons() = sent.filter { it[0] and 0xf0 == 0x90 }
    }

    @Test fun sharedGrainPitchKeepsTheRemainingPhysicalKeyAndItsVelocity() {
        for (released in listOf(60, 61)) {
            val r = Rig()
            val g = Grains.Player(r.engine, { r.t }, { Dx7.initVoice() }, { 63 }, { 0.5 })
            g.set(Grains.Config(on = true, jitter = 0, soften = 0))
            g.down(60, 40, 60); g.down(60, 110, 61); g.up(60, released)
            r.run(200.0)
            assertTrue(g.running); assertTrue(r.ons().isNotEmpty())
            assertTrue(r.ons().all { it[2] == if (released == 60) 99 else 36 })
            g.up(60, if (released == 60) 61 else 60); r.run(500.0)
            assertFalse(g.running)
        }
    }

    @Test fun softwareAcceptsFmWithoutForgettingTheHardwareEngine() {
        val r = Rig(); val e = r.engine
        e.firmware = "va"; assertTrue(e.setUnit("va")); r.run(1200.0)
        e.softwareOutput = true; e.forgetDevice()
        assertEquals("fm", e.unit)
        assertTrue(e.setVoice(Dx7.initVoice()).first > 0)
        e.program(0)
        e.softwareOutput = false
        assertEquals("va", e.unit)
        assertEquals(0, e.setVoice(Dx7.initVoice()).first)
    }

    @Test fun stoppingLatchedArpAndGrainsCannotScheduleMoreNotes() {
        val r = Rig(); val e = r.engine
        val p = Play.Player(e, { r.t }, { 120.0 }, { 60 }, 15, { null })
        p.set(Play.Config(arp = true, latch = true)); p.down(60, 100); p.up(60)
        r.run(300.0); assertTrue(p.running)
        p.reset(); e.silence(); val count = r.ons().size
        r.run(600.0); assertFalse(p.running); assertEquals(count, r.ons().size); assertFalse(e.running)
        val g = Grains.Player(e, { r.t }, { Dx7.initVoice() }, { 63 }, { 0.5 })
        g.set(Grains.Config(on = true)); g.down(60, 100); r.run(100.0)
        assertTrue(g.reset(restoreVoice = false)); e.silence(); val grains = r.ons().size
        r.run(600.0); assertFalse(g.running); assertEquals(grains, r.ons().size); assertFalse(e.running)
    }
}
