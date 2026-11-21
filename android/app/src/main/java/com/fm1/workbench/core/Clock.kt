package com.fm1.workbench.core

import kotlin.math.abs
import kotlin.math.ceil

/**
 * MIDI clock: 24 pulses to a beat, with Start, Continue and Stop. Out: the times of the pulses to send, so the FM-1's
 * own arpeggiator and sequencer keep time with the drums here. In: a follower that turns the pulses coming in (from
 * an FM-1 on FM-1+VA 97 or later with Clock Out on, or anything else that sends a clock) into a tempo and the time
 * of every pulse to come. Times are ms on the engine's clock; nothing here sends or schedules anything.
 * A port of the web app's `clock.js`, kept identical: `ClockTest` checks it against the JS's own results
 * (`android/tools/make_play_vectors.cjs`).
 */
object Clock {
    const val PPQ = 24
    const val PULSE = 0xF8
    const val START = 0xFA
    const val CONTINUE = 0xFB
    const val STOP = 0xFC
    private const val FIT = 36           // pulses the follower's line goes through: a beat and a half
    fun pulseMs(bpm: Double) = 60000 / bpm / PPQ

    // ---- out ----
    /** The time of the next pulse to send. */
    class Out(var next: Double = 0.0)
    /** The pulses due before [horizon]: st.next moves on. The tempo may change between calls: the pulses go on from where they were. */
    fun due(st: Out, bpm: Double, horizon: Double): List<Double> {
        val out = ArrayList<Double>(); val ms = pulseMs(bpm)
        while (st.next < horizon) { out += st.next; st.next += ms }
        return out
    }
    /** The first pulse at or after [t] of a clock that is running (for something that must start on the clock). */
    fun pulseAfter(st: Out, bpm: Double, t: Double) = st.next + ceil((t - st.next) / pulseMs(bpm)) * pulseMs(bpm)

    // ---- in ----
    /**
     * The follower. Pulses are numbered: the first one after a Start is 0 (as is the first one ever seen). A straight
     * line through the last beat and a half of them (least squares) gives the tempo and says when pulse n is or was:
     * a pulse that arrives a few ms early or late hardly moves the line (longer would be steadier still, and slower to
     * follow a tempo that is being turned). When the tempo jumps, three pulses in a row land well off the line, and it
     * is drawn again through those. [fallback] is the tempo to go by while only one pulse has come.
     */
    class Follower(fallback: Double = 120.0) {
        var n = -1; private set
        var last = 0.0; private set
        var running = false; private set
        private var pts = ArrayList<DoubleArray>()        // [number, time] of the last pulses
        private var a = 0.0
        private var b = pulseMs(fallback)
        private var armed = false
        private var off = 0

        private fun fit() {
            val m = pts.size
            if (m < 2) { a = pts[0][1] - b * pts[0][0]; return }
            var sn = 0.0; var st = 0.0
            for (p in pts) { sn += p[0]; st += p[1] }
            val mn = sn / m; val mt = st / m
            var num = 0.0; var den = 0.0
            for (p in pts) { num += (p[0] - mn) * (p[1] - mt); den += (p[0] - mn) * (p[0] - mn) }
            b = num / den; a = mt - b * mn
        }
        private fun renumber() { for (p in pts) p[0] -= n + 1; n = -1; if (pts.isNotEmpty()) fit() }      // the next pulse will be number 0

        @Synchronized fun pulse(t: Double) {
            if (pts.isNotEmpty() && t - last > maxOf(250.0, 4 * b)) { pts = ArrayList(); n = -1 }        // the clock had stopped: a new start
            if (armed) { renumber(); armed = false }
            n++; last = t
            off = if (pts.size > 2 && abs(t - (a + b * n)) > maxOf(6.0, 0.3 * b)) off + 1 else 0
            pts.add(doubleArrayOf(n.toDouble(), t))
            if (off >= 3) { pts = ArrayList(pts.takeLast(3)); off = 0 }      // a new tempo: the line through the old one is no use
            if (pts.size > FIT) pts.removeAt(0)
            fit()
        }
        /** Start, at time [now]: the next pulse is number 0, the first of the piece. With the clock already running,
         *  when that pulse will come is known at once; with none (the clock starts with Start), only when it has come. */
        @Synchronized fun start(now: Double) { running = true; if (alive(now)) { renumber(); armed = false } else armed = true }
        /** Continue: on from where it was. A sequencer resuming after Stop fits the new pulses afresh, keeping the
         *  tempo and pulse number: a pause, even shorter than alive's timeout, is not a sudden drop in tempo. */
        @Synchronized fun cont(reanchor: Boolean = false) { running = true; if (reanchor) { pts.clear(); off = 0 } }
        @Synchronized fun stop() { running = false }
        /** When pulse [k] is, was or will be. */
        @Synchronized fun at(k: Int): Double = if (pts.isNotEmpty()) a + b * k else Double.POSITIVE_INFINITY
        @Synchronized fun pulseMs() = b
        @Synchronized fun bpm() = 60000 / (b * PPQ)
        /** A pulse has come (since the last Start). */
        @Synchronized fun heard() = pts.isNotEmpty() && !armed
        /** And they are still coming. */
        @Synchronized fun alive(now: Double) = pts.isNotEmpty() && now - last < maxOf(250.0, 4 * b)
        /** The first pulse on a beat (a multiple of 24) that is at or after time [t]. */
        @Synchronized fun beatAfter(t: Double): Int {
            var k = maxOf(0, ceil((t - a) / b / PPQ).toInt()) * PPQ
            while (at(k) < t) k += PPQ
            return k
        }
    }
}
