package com.fm1.workbench.core

import org.junit.Assert.*
import org.junit.Test

class SeqClockResumeTest {
    @Test fun continueKeepsTheUnheardStepAndChainAfterAClockPause() {
        var now = 1000.0
        val e = Engine({ now }) { _, _ -> }
        fun pattern(note: Int) = StarterKit.defaultPattern().apply {
            len = 4; bpm = 120
            tracks.forEach { it.len = 4; it.note = note; it.steps.forEach { s -> s.on = false } }
        }
        val first = pattern(48); val second = pattern(72)
        val seq = Sequencer(e, { now }, first)
        seq.chainNext = { if ((seq.chainPosition + 1) % 2 == 1) second else first }
        seq.setSync("follow"); seq.clockIn(Clock.START, now)
        fun pulse() { seq.clockIn(Clock.PULSE, now); e.tick(); now += 500.0 / 24 }
        repeat(20) { pulse() }
        seq.clockIn(Clock.STOP, now)
        assertEquals(0, seq.chainPosition); assertSame(first, seq.pattern)
        now += 1500; seq.clockIn(Clock.CONTINUE, now)
        assertSame(first, seq.pattern)
        repeat(14) { pulse() }
        assertEquals(1, seq.chainPosition); assertSame(second, seq.pattern)
        assertEquals(120.0, seq.tempo(), 0.001)
        seq.clockIn(Clock.START, now); assertEquals(0, seq.chainPosition)
        seq.stop()
    }
}
