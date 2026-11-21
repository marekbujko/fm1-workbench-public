package com.fm1.workbench.core

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sign
import kotlin.math.sin
import kotlin.math.sqrt
import kotlin.math.tanh

/**
 * FMX: several FM-1 engines played as one instrument, spread across the stereo field; how many is set by what the
 * device renders in time ([measure], [plan]). Port of the web app's `fmx.js` and of its mix (`FMXMix` in
 * `fm1-synth.js`), kept identical: `FmxTest` uses the cases of `app/test_fmx.cjs`.
 *
 *   UNISON  every engine plays every note with the editor's voice, the engines tuned apart: a wide unison
 *   LAYER   every engine plays every note, each engine with its own voice
 *   SPLIT   each engine plays its own range of keys, with its own voice
 *   ROTATE  notes go to the engines in turn, with the editor's voice: each note has its own place in the stereo picture
 *
 * Stage: the engines sit side by side across the stereo field (Spread), or stand in a room (Config.room, [FmxRoom])
 * where they can be moved about, spun and marched down a street: each heard from where it stands, through a pair of
 * microphones.
 *
 * Engine A always plays the editor's voice. In LAYER and SPLIT an engine given its own voice keeps it; the others
 * follow the editor. Voice data (parameter changes, dumps, program changes, the FM-1+VA's LFO controllers CC 76-78)
 * goes to the engines that follow the editor; notes, the other controllers, effects and pitch bend go to all of them.
 */
object Fmx {
    const val MAX = 16
    /** FM-1+VA's controllers that change the voice it holds: algorithm, feedback, brightness, the LFO's three. They go
     *  to the engines that follow the editor; its envelope's (70, 72, 73, 75) go to every engine. */
    private val VOICE_CCS = setOf(58, 71, 74, 76, 77, 78)
    /** The Software FM-1's own message: FM-1+VA's envelope off (Fm1Synth.sysex). */
    val ENV_OFF = intArrayOf(0xF0, 0x7D, 0x45, 0xF7)
    /** Auto stops here: past eight engines a unison no longer thickens, and split ranges get narrower than half an octave. */
    const val AUTO = 8
    const val NAMES = "ABCDEFGHIJKLMNOP"

    enum class Mode(val label: String) {
        UNISON("Unison (one voice, tuned apart)"), LAYER("Layer (own voices, every note)"),
        SPLIT("Split (own voices, key ranges)"), ROTATE("Rotate (note by note)");
        /** Do all the engines play the editor's voice? */
        val shared get() = this == UNISON || this == ROTATE
    }

    /** Where each engine's range starts in SPLIT: 12 keys apart around middle C (fewer when there are many engines).
     *  Engine A has no lower limit. */
    fun defaultSplits(n: Int): List<Int> {
        val w = min(12, 96 / n)
        return List(MAX) { e -> if (e == 0 || e >= n) 0 else (60 + w * (e - 1 - (n - 2) / 2.0)).toInt() }
    }

    /** [auto]: play with [plan]'s auto count, else [count]. [spread] 0..1, [detune] cents in all (UNISON), and per engine
     *  its octave, level (LAYER, SPLIT) and the lowest key it plays (SPLIT); [room]: the Room stage when it is on. */
    data class Config(val mode: Mode = Mode.UNISON, val auto: Boolean = true, val count: Int = 2, val spread: Double = 1.0,
                      val detune: Int = 8, val octaves: List<Int> = List(MAX) { 0 }, val levels: List<Double> = List(MAX) { 1.0 },
                      val splits: List<Int> = defaultSplits(2), val room: FmxRoom.Room = FmxRoom.Room())

    /** An engine's own voice: a VCED (155 values), its operator on/off mask and its name. */
    class Voice(val name: String, val vced: IntArray, val mask: Int = 63)

    data class Shift(val peg: Int, val detune: Int)

    /** Where each sounding key went, per engine, so its note-off follows it even if the mode, the octaves or the voices
     *  have changed since; and what each engine with its own voice was last retuned to. */
    class State {
        val held = IntArray(MAX * 128) { -1 }
        val busy = IntArray(MAX)
        var next = 0
        val tuned = Array(MAX) { Shift(0, 0) }
    }

    /** What the Engine knows as it sends: the engines' own voices (VCEDs; null = follows the editor), the editor voice's
     *  transpose (already in the key), the microtuning shift, and [played] = key to the note as played for that key. */
    class Live(val own: Array<IntArray?>? = null, val trn: Int = 0, val shift: Shift = Shift(0, 0), val played: Pair<Int, Int>? = null)

    // Microtuning moves the editor voice's pitch-EG levels and ratio operators' detunes before a tuned note; an engine
    // with its own voice does not get those (voice data), so its own voice is moved by the same shift. (The Android app
    // has no microtuning yet: the shift is always none, kept for parity with fmx.js.)
    private val TUNED = listOf(130, 131, 132, 133, 20, 41, 62, 83, 104, 125)
    private fun tunedValue(v: IntArray, p: Int, s: Shift) =
        if (p >= 130) (v[p] + s.peg).coerceIn(0, 99) else if (v[p - 3] != 0) v[p] else (v[p] + s.detune).coerceIn(0, 14)
    private fun retune(v: IntArray, from: Shift, to: Shift, ch: Int): List<IntArray> =
        TUNED.mapNotNull { p -> tunedValue(v, p, to).takeIf { it != tunedValue(v, p, from) }?.let { Dx7.paramSysex(p, it, ch) } }

    /** Which engines get a message, as (engine, bytes) pairs. */
    fun route(cfg: Config, state: State, bytes: IntArray, live: Live = Live()): List<Pair<Int, IntArray>> {
        val n = cfg.count.coerceIn(1, MAX); val st = bytes[0]; val type = st and 0xF0; val ch = st and 15
        val out = ArrayList<Pair<Int, IntArray>>()
        fun own(e: Int): IntArray? = if (e > 0 && !cfg.mode.shared) live.own?.getOrNull(e) else null
        val voiceData = st == 0xF0 || type == 0xC0 || (type == 0xB0 && bytes.size > 1 && bytes[1] in VOICE_CCS)
        if (voiceData) {
            // A program change also switches FM-1+VA's envelope off: an engine that keeps its own voice gets that part alone.
            for (e in 0 until n) { if (own(e) == null) out.add(e to bytes) else if (type == 0xC0) out.add(e to ENV_OFF) }
            return out
        }
        if (type != 0x90 && type != 0x80) { for (e in 0 until n) out.add(e to bytes); return out }
        val key = bytes[1]; val held = state.held
        if (type == 0x80 || bytes[2] == 0) {
            for (e in 0 until MAX) {                    // every engine that has the key, as one FM-1 releases every note of it
                val k = held[e * 128 + key]
                if (k < 0) continue
                held[e * 128 + key] = -1; state.busy[e]--
                if (e < n) out.add(e to intArrayOf(st, k, bytes[2]))   // one beyond the count was silenced when it dropped
            }
            if (out.isEmpty()) out.add(0 to bytes)     // a note-off with no note: engine A, as one FM-1 would get it
            return out
        }
        val trn = live.trn; val shift = live.shift
        val targets: List<Int> = when (cfg.mode) {
            Mode.SPLIT -> {                            // the engine whose range starts highest at or below the key played
                val played = live.played?.takeIf { it.first == key }?.second ?: (key - trn)
                fun from(e: Int) = if (e == 0) Int.MIN_VALUE else cfg.splits[e]
                var z = 0
                for (e in 1 until n) if (from(e) <= played && from(e) >= from(z)) z = e
                listOf(z)
            }
            Mode.ROTATE -> {                           // the next engine in turn that has no note, else simply the next
                var z = state.next % n
                for (j in 0 until n) { val e = (state.next + j) % n; if (state.busy[e] == 0) { z = e; break } }
                state.next = (z + 1) % n
                listOf(z)
            }
            else -> (0 until n).toList()
        }
        for (e in targets) {
            val v = own(e)
            // rotate is one instrument, so one register; an own voice brings its own transpose in place of the editor's
            val k = key + (if (cfg.mode == Mode.ROTATE) 0 else 12 * cfg.octaves[e]) + (if (v != null) v[144] - 24 - trn else 0)
            if (k !in 0..127) continue
            if (v != null && state.tuned[e] != shift) {
                retune(v, state.tuned[e], shift, ch).forEach { out.add(e to it) }
                state.tuned[e] = shift
            }
            val i = e * 128 + key; val prev = held[i]
            if (prev >= 0 && prev != k) out.add(e to intArrayOf(0x80 or ch, prev, 0))   // the same key again, sent elsewhere
            if (prev < 0) state.busy[e]++
            held[i] = k
            out.add(e to intArrayOf(st, k, bytes[2]))
        }
        return out
    }

    /** A whole voice as parameter changes, for loading an engine's own voice; its transpose stays neutral on the engine
     *  (route shifts the keys instead, as the Engine does for the editor's voice). */
    fun voiceMessages(vced: IntArray, ch: Int = 0, mask: Int = 63): List<IntArray> =
        (0 until 145).map { p -> Dx7.paramSysex(p, if (p == 144) 24 else vced[p], ch) } + listOf(Dx7.paramSysex(155, mask, ch))
    /** Load engine [e]'s own voice: its retune starts from none. */
    fun loadVoice(state: State, e: Int, voice: Voice, ch: Int = 0): List<IntArray> {
        state.tuned[e] = Shift(0, 0)
        return voiceMessages(voice.vced, ch, voice.mask)
    }

    /** Pan -1..1, gain, and the resulting left and right gains of an engine. */
    class Placement(val pan: Double, val gain: Double, val left: Double, val right: Double)

    /** Evenly from left to right over Spread, equal-power pans as Web Audio pans a mono source. When every engine plays
     *  every note (UNISON, LAYER, or the one engine a slow device has in any mode) they share the level of one FM-1;
     *  when each note has one engine (SPLIT, ROTATE), a note placed hard left is as loud on the left as one FM-1. Level
     *  is per engine (LAYER, SPLIT). */
    fun placement(cfg: Config): List<Placement> {
        val n = cfg.count.coerceIn(1, MAX); val s = cfg.spread.coerceIn(0.0, 1.0)
        val all = n == 1 || cfg.mode == Mode.UNISON || cfg.mode == Mode.LAYER
        val base = if (all) sqrt(2.0 / n) else 1.0
        return List(n) { e ->
            val pan = if (n > 1) s * (2.0 * e / (n - 1) - 1) else 0.0
            val a = (pan + 1) * PI / 4
            val gain = base * (if (cfg.mode.shared) 1.0 else cfg.levels[e].coerceIn(0.0, 1.0))
            Placement(pan, gain, gain * cos(a), gain * sin(a))
        }
    }

    /** How far each engine is tuned from the note, in semitones: UNISON spreads Detune (cents, in all) evenly either side. */
    fun tuning(cfg: Config): List<Double> {
        val n = cfg.count.coerceIn(1, MAX)
        return List(n) { e -> if (cfg.mode == Mode.UNISON && n > 1) cfg.detune / 100.0 * (e.toDouble() / (n - 1) - 0.5) else 0.0 }
    }

    // ---- what the device can render ----
    /** CPU nanoseconds per audio frame: an engine playing nothing (output filter, effects, limiter), each note, and in a
     *  room each path ([FmxRoom.measure]). */
    data class Bench(val nsEngine: Double, val nsNote: Double, val nsPath: Double = 0.0)

    /** Times the engine rendering here: a heavy note (six carriers, feedback, LFO); costs barely depend on the voice.
     *  Each figure is the best of two runs of [ms] milliseconds. */
    fun measure(ms: Double = 12.0, now: () -> Long = System::nanoTime): Bench {
        fun run(notes: Int): Double {
            val s = Fm1Synth(48000); val p = s.buf; val blk = FloatArray(128)
            p[134] = 31; p[135] = 7; p[139] = 40; p[140] = 20; p[143] = 3
            for (o in 0 until 6) { p[o * 21 + 16] = 99; p[o * 21 + 14] = 1 }
            for (k in 0 until notes) s.queue(intArrayOf(0x90, 48 + 5 * k, 100), 0)
            var f = 0L
            repeat(24) { s.render(blk, f); f += 128 }           // compiled before it is timed
            var best = Double.MAX_VALUE
            repeat(2) {
                val t0 = now(); val f0 = f; var t = t0
                while ((t - t0) / 1e6 < ms) { repeat(4) { s.render(blk, f); f += 128 }; t = now() }
                best = min(best, (t - t0).toDouble() / (f - f0))
            }
            return best
        }
        val idle = run(0); val four = run(4)
        return Bench(idle, max(1.0, (four - idle) / 4), FmxRoom.measure(ms))
    }

    /** [max]: the most engines that can each sound two notes, 1 when not even two fit (then every mode plays as one
     *  FM-1); [auto]: a four-note chord each, at most [AUTO]; [engines]: what is played with, two at least unless only
     *  one fits; [notes]: how many notes all of them together may sound at once. */
    data class Plan(val max: Int, val auto: Int, val engines: Int, val notes: Int)

    /** The audio thread renders every engine, and FMX takes at most half of it (a third on one or two cores). In a room
     *  each engine also costs its [paths] ([FmxRoom.roomPaths]). */
    fun plan(bench: Bench, sr: Int, cores: Int, count: Int = 0, paths: Int = 0): Plan {
        val budget = (if (cores in 1..2) 0.35 else 0.5) * 1e9 / sr            // ns of CPU per audio frame
        val nsEngine = bench.nsEngine + paths * bench.nsPath
        fun fit(notes: Int) = floor(budget / (nsEngine + notes * bench.nsNote)).toInt()
        val mx = fit(2).coerceIn(1, MAX); val least = min(2, mx); val auto = fit(4).coerceIn(least, min(mx, AUTO))
        val engines = if (count > 0) count.coerceIn(least, mx) else auto
        val notes = floor((budget - engines * nsEngine) / bench.nsNote).toInt().coerceIn(engines, 16 * engines)
        return Plan(mx, auto, engines, notes)
    }

    /**
     * The engines and their mix: up to [max] [Fm1Synth]s, each placed with its own left and right gain or standing in a
     * room ([space], [FmxRoom.Render]), and one budget
     * of notes for all of them together ([plan]). Over the budget, the engine sounding the most notes drops one. An
     * engine with no note, no message due and nothing heard for longer than its delay line (1.2 s: longer than the
     * room's longest path too) is not rendered. The sum is
     * limited softly above 0.8. Engine 0 is the Software FM-1 on its own when FMX is off.
     */
    class Mix(val sr: Int, val max: Int = MAX) {
        val cores = ArrayList<Fm1Synth>().apply { add(Fm1Synth(sr)) }
        @Volatile var count = 1; private set
        @Volatile var budget = 16 * max
        private val gain = Array(max) { DoubleArray(2) }
        private val target = Array(max) { DoubleArray(2) }
        private val quiet = LongArray(max)
        private var blk = FloatArray(256)
        /** The room while the engines stand in one, else null. */
        @Volatile var space: FmxRoom.Render? = null; private set
        /** The Room stage with the engines' gains ([placement]), or null for the stereo placement. */
        @Synchronized fun room(r: FmxRoom.Room?, gains: List<Double> = emptyList()) {
            if (r == null || !r.on) { space = null; return }
            (space ?: FmxRoom.Render(sr, max).also { space = it }).set(r, count, gains)
        }
        /** Start the turn again from none (an arrangement chosen, or the spin stopped and its turn kept). */
        @Synchronized fun resetTurn() { space?.phase = 0.0 }
        /** Start the march again from the far end of the street. */
        @Synchronized fun restartMarch() { space?.restart(0.0) }

        /** Engines beyond [n] are silenced; a new one starts out like engine A (voice, bank, profile, effects). */
        @Synchronized fun setCount(n: Int) {
            val m = n.coerceIn(1, max)
            for (e in count until m) {
                if (e >= cores.size) cores.add(Fm1Synth(sr))
                cores[e].copyFrom(cores[0])
                gain[e][0] = target[e][0]; gain[e][1] = target[e][1]; quiet[e] = 0
                space?.clear(e)
            }
            for (e in m until count) cores[e].reset()
            count = m
        }
        @Synchronized fun place(lr: List<Placement>) { lr.forEachIndexed { e, p -> if (e < max) { target[e][0] = p.left; target[e][1] = p.right } } }
        fun tune(semis: List<Double>) { semis.forEachIndexed { e, s -> if (e < cores.size) cores[e].tune = s } }
        fun queue(e: Int, bytes: IntArray, frame: Long) { if (e < count) cores[e].queue(bytes, frame) }
        /** The firmware profile of every engine (new ones copy engine A's). */
        @Synchronized fun profile(p: String) { for (c in cores) c.profile = p }
        @Synchronized fun reset() { cores.forEachIndexed { e, c -> c.reset(); space?.clear(e) } }
        fun voices(): Int { var v = 0; for (e in 0 until count) v += cores[e].activeVoices; return v }
        /** Keep to the budget before the block from [start] to [start] + [n] is rendered, counting the notes that start
         *  in it: the first block of a burst of note-ons is where the cost is. Over the budget, the engine that would
         *  sound the most notes drops one: a sounding note (a released one first, else its oldest), or when it has
         *  none, the first of its note-ons due, which then never starts (one FM-1 too gives the 17th of 17 note-ons at
         *  once the first one's voice). */
        fun shed(start: Long = 0, n: Int = 0) {
            val due = IntArray(count) { cores[it].onsBefore(start + n) }
            val will = IntArray(count) { min(cores[it].maxVoices, cores[it].activeVoices + due[it]) }   // over 16 an engine steals for itself
            var total = will.sum()
            while (total > budget) {
                var z = 0
                for (e in 1 until count) if (will[e] > will[z]) z = e
                if (will[z] == 0) break
                if (!cores[z].shed()) { cores[z].dropOn(); due[z]-- }
                val was = will[z]
                will[z] = min(cores[z].maxVoices, cores[z].activeVoices + due[z])
                total -= was - will[z]
            }
        }
        @Synchronized fun render(left: FloatArray, right: FloatArray, start: Long) {
            val n = left.size
            left.fill(0f); right.fill(0f)
            shed(start, n)
            if (blk.size != n) blk = FloatArray(n)
            val b = blk; val sp = space
            sp?.tick(n)
            for (e in 0 until count) {
                val c = cores[e]; val g = gain[e]; val t = target[e]
                if (c.idleBefore(start + n) && quiet[e] > sr * 1.2) { g[0] = t[0]; g[1] = t[1]; sp?.idle(e); continue }
                c.render(b, start)
                var peak = 0f
                if (sp != null) {
                    sp.add(e, b, start, left, right)
                    for (i in 0 until n) if (abs(b[i]) > peak) peak = abs(b[i])
                } else {
                    val dl = (t[0] - g[0]) / n; val dr = (t[1] - g[1]) / n   // gains glide over the block: no zipper noise
                    for (i in 0 until n) {
                        val x = b[i]
                        left[i] += ((g[0] + dl * i) * x).toFloat(); right[i] += ((g[1] + dr * i) * x).toFloat()
                        if (abs(x) > peak) peak = abs(x)
                    }
                }
                g[0] = t[0]; g[1] = t[1]
                quiet[e] = if (c.activeVoices > 0 || peak > 1e-5f) 0 else quiet[e] + n
            }
            if (sp != null && sp.mono) left.copyInto(right)
            for (i in 0 until n) { left[i] = limit(left[i].toDouble()).toFloat(); right[i] = limit(right[i].toDouble()).toFloat() }
        }
    }

    fun limit(x: Double): Double { val a = abs(x); return if (a <= 0.8) x else sign(x) * (0.8 + 0.2 * tanh((a - 0.8) / 0.2)) }
}
