package com.fm1.workbench.core

import java.util.PriorityQueue

/**
 * Timing + device engine (port of engine.js, just-in-time mode). Pure Kotlin: the clock and the MIDI sink are
 * injected so unit tests can run it on simulated time; on Android a high-priority thread calls [tick] every ~1 ms.
 *
 * Hardware facts it is built on (FINDINGS.md):
 *  - single-parameter SysEx changes apply to the NEXT note with 0 ms latency; ringing notes keep their voice
 *  - full VCED dumps stall the FM-1 for 20-450 ms at random, so real-time voice changes send parameter diffs only
 *  - the FM-1 ignores CC120/CC123 and plays every channel: panic sends explicit note-offs on all 16 channels
 *  - the FM-1 matches a note-off using the transpose (TRNP) in effect at note-OFF time: if TRNP changes while a note is
 *    held, the note hangs forever. So the device's TRNP stays at 24 (none) and each voice's transpose is applied by
 *    shifting the note number instead.
 */
class Engine(private val now: () -> Double, private val sink: (IntArray, Double) -> Unit) {
    interface Producer { fun schedule(horizon: Double) }

    /** Planned work from producers; merged across producers and executed in time order after each planning pass. */
    private class Plan(val t: Double, val seq: Long, val vced: IntArray?, val note: Int, val vel: Int, val gate: Double?,
                       val bytes: IntArray?, val onPlayed: ((Double) -> Unit)?, val opMask: Int = 63, val melodic: Boolean = false)
    private val plans = ArrayList<Plan>()
    private var planSeq = 0L

    companion object {
        const val LOOKAHEAD = 120.0      // ms planned ahead
        const val PREP_LEAD = 30.0       // how early a voice diff may go out before its note
        const val MS_PER_PARAM = 0.17    // measured transmit+parse cost per 7-byte param message
        const val PLAN_EVERY = 15.0
    }

    var ch = 0
    /** Hand queued messages to the sink this many ms early, with their intended time. On Android the MIDI service then
     *  delivers them at that timestamp, so a late wake-up of our tick thread (screen off) no longer delays notes. */
    var sendAhead = 0.0
    var connected = true                 // false: sends are dropped (no device)
    var dev: IntArray? = null            // mirror of the FM-1 edit buffer (156 values), null = unknown
        private set
    var lastOnAt = 0.0
        private set
    /** When the most recently scheduled voice diff has been sent. The device mirror changes when a diff is *scheduled*,
     *  so a later note that needs no diff of its own must still wait for it (e.g. the 2nd note of a chord). */
    private var voiceReadyAt = 0.0
    private val lastOn = IntArray(128) { -1 }
    private var onSeq = 0
    /** Transpose of the loaded voice (semitones), applied to note numbers. */
    var trn = 0; private set
    private val keyOf = HashMap<Int, Int>()           // note id -> key actually sent, so note-offs match their note-on
    /** A stack (core/Additive.kt): a melodic note is one note-on of its key for each of these voices, each after its
     *  voice's changes. The FM-1 gives every note-on of a key a voice of its own and lets one go for each note-off
     *  (FINDINGS.md, "One key holds several voices"), so the note is as many note-offs later. Null: no stack. */
    @Volatile var layers: List<IntArray>? = null
    private val stackOf = HashMap<Int, Int>()         // note id -> how many note-ons it was (a stacked note)
    /** For each note-on message still on its way: the note as played and the transpose it was sent with. Messages reach
     *  the sink later than they are planned, when [trn] may already be the next voice's; FMX's split and its engines'
     *  own transposes need the note's (SoftFm1Output). Keyed by the message itself, held weakly: gone once it is. */
    private val playedOf = java.util.WeakHashMap<IntArray, Pair<Int, Int>>()
    @Synchronized fun played(bytes: IntArray): Pair<Int, Int>? = playedOf[bytes]
    private data class Off(val t: Double, val note: Int, val id: Int)
    private val offQueue = PriorityQueue<Off>(compareBy { it.t })
    private data class Out(val t: Double, val seq: Long, val bytes: IntArray)
    private val outQ = PriorityQueue<Out>(compareBy<Out> { it.t }.thenBy { it.seq })
    private var outSeq = 0L
    private val producers = LinkedHashSet<Producer>()
    private var lastPlan = -1e9
    var switches = 0; private set
    var paramsSent = 0L; private set

    val running get() = synchronized(this) { producers.isNotEmpty() || offQueue.isNotEmpty() || outQ.isNotEmpty() }

    private fun raw(b: IntArray, at: Double = 0.0) { if (connected) sink(b, at) }

    /** Send now, or queue for time [t] (ms on the engine clock). */
    @Synchronized fun send(bytes: IntArray, t: Double? = null) {
        if (t == null || t <= now() + 0.5) raw(bytes) else outQ.add(Out(t, outSeq++, bytes))
    }

    @Synchronized fun forgetDevice() { dev = null; lfoSent.clear() }
    /** "stock" (M-VAVE) or "va" (Baud Girl's FM-1+VA firmware). Whatever the unit's engine was made here, it is not known now. */
    @Volatile var firmware = "stock"
        set(v) { field = v; hardwareUnit = "fm" }
    /** The engine of the unit's working preset, as far as this app set it: "fm", "va" or "8bit" (FM-1+VA: core/UnitEngine.kt). */
    @Volatile private var hardwareUnit = "fm"
    /** Software outputs play FM without changing the working preset remembered for the hardware output. */
    @Volatile var softwareOutput = false
    val unit get() = if (softwareOutput) "fm" else hardwareUnit
    /** FM-1+VA 96 and later: the unit's working preset erased to a plain one on another engine, "va" or "8bit", by its
     *  own buttons' controllers ([UnitEngine.erase]). Nothing is stored on the unit, and [program] brings the stored
     *  preset back. While it lasts no FM voice is sent, and notes go out untransposed. */
    @Synchronized fun setUnit(engine: String, t: Double? = null): Boolean {
        if (softwareOutput || firmware != "va" || engine == "fm") return false
        val t0 = (t ?: now()) + 1
        for (p in UnitEngine.erase(engine)) send(intArrayOf(0xB0 or ch, p.cc, p.value), t0 + p.ms)
        forgetDevice(); envOn = false; trn = 0; hardwareUnit = engine
        return true
    }
    private val lfoSent = HashMap<Int, Int>()

    /**
     * FM-1+VA's knob controllers on the MIDI channel (its manual, "Controlling the FM-1 From a Controller"), as
     * measured on the unit (test_knob_ccs.py, FINDINGS.md). Feedback (71), algorithm (58) and brightness (74) are
     * written to the voice the unit holds, by laws the mirror follows (Dx7.brighten is brightness's). The envelope's
     * four (73 attack, 75 decay, 70 sustain, 72 release) leave the voice alone: they switch on an envelope of
     * FM-1+VA's own, over every voice, which stays on until a preset is selected on the unit ([program]).
     */
    @Synchronized fun knob(cc: Int, v: Int, t: Double? = null): Boolean {
        if (firmware != "va") return false
        send(intArrayOf(0xB0 or ch, cc, v), t)
        if (cc == 70 || cc == 72 || cc == 73 || cc == 75) envOn = true
        val d = dev ?: return true
        when (cc) {
            71 -> d[135] = Math.round(v * 7 / 127.0).toInt()
            58 -> d[134] = v shr 2
            74 -> Dx7.brighten(d[134], IntArray(6) { d[(5 - it) * 21 + 16] }, v).forEachIndexed { i, l -> d[(5 - i) * 21 + 16] = l }
        }
        return true
    }
    /** FM-1+VA's envelope, as far as this app switched it. */
    var envOn = false; private set
    /** Select a preset on the unit (0-127). It drops what was sent: the unit then holds the stored preset, its effects
     *  and its envelope (off in the presets FM-1+VA comes with), so nothing is known of its voice until one is sent. */
    @Synchronized fun program(n: Int, t: Double? = null) {
        send(intArrayOf(0xC0 or ch, n.coerceIn(0, 127)), t); forgetDevice(); envOn = false
        if (!softwareOutput) hardwareUnit = "fm"
    }

    /** Send only the parameters that differ from the device mirror. Returns (count, time when done). */
    @Synchronized fun setVoice(vced: IntArray, t: Double? = null, opMask: Int = 63, withName: Boolean = false): Pair<Int, Double> {
        if (unit != "fm") { trn = 0; return 0 to (t ?: now()) }          // the unit is on another engine: no FM voice is sent
        val want = IntArray(156).also { vced.copyInto(it, 0, 0, 155); it[155] = opMask; it[144] = 24 }   // device TRNP stays neutral
        trn = vced[144] - 24
        val idx = (0 until 145) + (if (withName) (145 until 155) else IntRange.EMPTY) + 155
        var n = 0
        val d = dev
        for (p in idx) {
            if (d != null && d[p] == want[p]) continue
            send(Dx7.paramSysex(p, want[p], ch), t); n++
        }
        dev = want
        if (firmware == "va") n += lfoSync(mapOf(137 to want[137], 138 to want[138]), t)
        val doneAt = (t ?: now()) + n * MS_PER_PARAM
        if (n > 0) { switches++; paramsSent += n; voiceReadyAt = maxOf(voiceReadyAt, doneAt + 0.5) }
        return n to doneAt
    }

    /** Baud Girl's FM-1+VA firmware: the DX7 LFO speed and delay parameters never reach the running LFO, but CC 76 (LFO
     *  speed) and CC 78 (LFO delay) on the MIDI channel do. The unit takes no notice of a controller that gives the
     *  value its voice already holds, which is what the parameter change just before has put there, so a neighbouring
     *  value goes first and then the value itself (FINDINGS.md, test_web_engine.py). [values]: the speed and/or the
     *  delay, by parameter number. Returns how many messages went out. */
    private fun lfoSync(values: Map<Int, Int>, t: Double?): Int {
        fun scale(x: Int) = Math.round(x * 127 / 99.0).toInt()
        var n = 0
        for ((p, c) in listOf(137 to 76, 138 to 78)) {
            val x = values[p] ?: continue
            if (lfoSent[c] == scale(x)) continue
            send(intArrayOf(0xB0 or ch, c, scale(if (x < 99) x + 1 else x - 1)), t)
            send(intArrayOf(0xB0 or ch, c, scale(x)), t)
            lfoSent[c] = scale(x); n += 2
        }
        return n
    }

    @Synchronized fun setParam(p: Int, v: Int, t: Double? = null) {
        if (unit != "fm") return
        if (p == 144) { trn = v - 24; return }           // transpose = note shift, never the device's TRNP
        send(Dx7.paramSysex(p, v, ch), t)
        dev?.let { it[p] = v }
        if (firmware == "va" && (p == 137 || p == 138)) lfoSync(mapOf(p to v), t)
    }

    /** A note with a specific voice at time [t]; the diff goes out right after the previous note-on (max PREP_LEAD early).
     *  [melodic]: a note of the keys, which a stack ([layers]) strikes once for each of its voices; a drum hit is not. */
    @Synchronized fun hit(vced: IntArray?, note: Int, vel: Int, t: Double, gateMs: Double?, opMask: Int = 63, withName: Boolean = false,
                          melodic: Boolean = false): Int {
        var noteAt = t
        if (vced != null) {
            val prepAt = maxOf(lastOnAt + 0.5, t - PREP_LEAD, now())
            setVoice(vced, prepAt, opMask, withName)
            noteAt = maxOf(t, voiceReadyAt)
        }
        return note(note, vel, noteAt, gateMs, melodic)
    }

    /** Note-on with retrigger handling: a newer note on the same key cuts the old one; stale offs are skipped.
     *  After the last voice of a stack the first one's changes go out again, so that the next note can start at once. */
    @Synchronized fun note(note: Int, vel: Int, t: Double, gateMs: Double?, melodic: Boolean = false): Int {
        val key = (note + trn).coerceIn(0, 127)
        if (lastOn[key] >= 0) {
            // The note this key still holds ends at its own time if that comes first (two notes of a key planned in
            // one pass: the first one's length is still in the queue), else it is cut here.
            val prev = lastOn[key]; val own = offQueue.firstOrNull { it.id == prev }
            if (own != null && own.t <= t) { offQueue.remove(own); offs(key, prev, own.t) } else offs(key, prev, t)
        }
        val id = ++onSeq
        lastOn[key] = id; keyOf[id] = key
        val on = intArrayOf(0x90 or ch, key, vel.coerceIn(1, 127))
        playedOf[on] = note to trn
        var at = t
        val stack = layers
        if (melodic && stack != null && stack.size > 1 && unit == "fm") {
            for (v in stack) {
                val (n, done) = setVoice(v, at)
                if (n > 0) at = done + 0.5
                send(on, at)
            }
            stackOf[id] = stack.size
            setVoice(stack[0], at + 0.5)
        } else send(on, t)
        lastOnAt = maxOf(lastOnAt, at)
        if (gateMs != null) offQueue.add(Off(at + gateMs, key, id))
        return id
    }

    /** [note] as played (before transpose); with an [id] the key that note-on actually used is looked up. */
    @Synchronized fun noteOff(note: Int, t: Double? = null, id: Int? = null, raw: Boolean = false) {
        val key = id?.let { keyOf.remove(it) } ?: if (raw) note else (note + trn).coerceIn(0, 127)
        if (id != null && lastOn[key] != id) return
        val was = lastOn[key]
        lastOn[key] = -1
        offs(key, id ?: was, t)
    }
    /** The note-offs of a note: one, or one for each voice it was stacked from. */
    private fun offs(key: Int, id: Int, t: Double?) { repeat(stackOf.remove(id) ?: 1) { send(intArrayOf(0x80 or ch, key, 0), t) } }

    /** Time for catch-up note-offs: note-ons may already be out with timestamps up to [sendAhead] ms ahead, so an
     *  untimed note-off could overtake its own note-on and leave the note hanging. Send the offs just after that window. */
    private fun afterSent() = now() + sendAhead + 1

    /** Settle a stopped session on its current output: drop queued starts, release tracked notes (including stacks
     *  and notes whose offs were already queued), lift the pedal and centre pitch bend. Producers stop first. */
    @Synchronized fun silence() {
        val at = afterSent()
        if (outQ.any { it.bytes[0] == 0xF0 }) forgetDevice()
        outQ.filter { it.bytes[0] and 0xF0 == 0x80 }.forEach { raw(it.bytes, at) }
        for (n in 0 until 128) if (lastOn[n] >= 0) {
            repeat(stackOf[lastOn[n]] ?: 1) { raw(intArrayOf(0x80 or ch, n, 0), at) }
        }
        outQ.clear(); offQueue.clear(); plans.clear()
        lastOn.fill(-1); keyOf.clear(); stackOf.clear(); playedOf.clear()
        lastOnAt = 0.0; voiceReadyAt = 0.0
        raw(intArrayOf(0xB0 or ch, 64, 0), at)
        raw(intArrayOf(0xE0 or ch, 0, 64), at)
    }

    /** Release everything on every channel (the FM-1 ignores All Notes Off and plays all channels). */
    @Synchronized fun panic() {
        offQueue.clear()
        if (outQ.any { it.bytes[0] == 0xF0 }) dev = null
        outQ.clear()                                        // every key gets a note-off below anyway
        val at = afterSent()
        for (c in 0 until 16) {
            for (n in 0 until 128) raw(intArrayOf(0x80 or c, n, 0), at)
            raw(intArrayOf(0xB0 or c, 64, 0), at)
        }
        // A stacked note holds a voice for each of its note-ons, and a note-off lets one go: the others' offs as well
        for ((id, n) in stackOf) keyOf[id]?.let { k -> repeat(n - 1) { raw(intArrayOf(0x80 or ch, k, 0), at) } }
        lastOn.fill(-1); keyOf.clear(); stackOf.clear(); plans.clear()
        lastOnAt = 0.0; voiceReadyAt = 0.0
    }

    @Synchronized fun start(p: Producer) { producers += p; lastPlan = -1e9 }

    /** A producer that has planned everything leaves without [stop]'s cleanup: its queued tail still plays. */
    @Synchronized fun detach(p: Producer) { producers -= p }

    /** Stop a producer. Queued messages are still ours: drop them, release what sounded, resync the voice later. */
    @Synchronized fun stop(p: Producer) {
        producers -= p
        if (producers.isEmpty()) {
            if (outQ.any { it.bytes[0] == 0xF0 }) dev = null
            // Queued note-offs belong to notes that already sounded (their key is no longer marked held): send them now.
            // Dropping them left notes hanging. Queued note-ons and voice diffs are dropped.
            val at = afterSent()
            outQ.filter { it.bytes[0] and 0xF0 == 0x80 }.sortedBy { it.t }.forEach { raw(it.bytes, maxOf(it.t, at)) }
            outQ.clear(); offQueue.clear()
            for (n in 0 until 128) if (lastOn[n] >= 0) { repeat(stackOf[lastOn[n]] ?: 1) { raw(intArrayOf(0x80 or ch, n, 0), at) }; lastOn[n] = -1 }
            keyOf.clear(); stackOf.clear()
            lastOnAt = 0.0; voiceReadyAt = 0.0
        }
    }

    /** For producers inside schedule(): queue a hit. Hits from all producers are sorted by time before they run,
     *  so voice diffs from two producers (sequencer + looper) can't land out of order. */
    fun planHit(vced: IntArray?, note: Int, vel: Int, t: Double, gateMs: Double?, opMask: Int = 63, melodic: Boolean = false,
                onPlayed: ((Double) -> Unit)? = null) {
        plans += Plan(t, planSeq++, vced, note, vel, gateMs, null, onPlayed, opMask, melodic)
    }

    fun planSend(bytes: IntArray, t: Double) { plans += Plan(t, planSeq++, null, 0, 0, null, bytes, null) }

    /** Call every ~1 ms: send due messages; every ~15 ms let producers plan the next LOOKAHEAD ms. */
    @Synchronized fun tick() {
        flush()
        val t = now()
        if (t - lastPlan >= PLAN_EVERY) {
            lastPlan = t
            val horizon = t + LOOKAHEAD
            for (p in producers.toList()) p.schedule(horizon)
            plans.sortWith(compareBy<Plan> { it.t }.thenBy { it.seq })
            for (pl in plans) {
                val at = maxOf(pl.t, now())
                if (pl.bytes != null) send(pl.bytes, at) else { hit(pl.vced, pl.note, pl.vel, at, pl.gate, pl.opMask, melodic = pl.melodic); pl.onPlayed?.invoke(at) }
            }
            plans.clear()
            while (offQueue.isNotEmpty() && offQueue.peek()!!.t <= horizon) {
                val o = offQueue.poll()!!
                noteOff(o.note, o.t, o.id, raw = true)
            }
        }
        flush()
    }

    private fun flush() {
        val lim = now() + 0.7 + sendAhead
        while (outQ.isNotEmpty() && outQ.peek()!!.t <= lim) { val o = outQ.poll()!!; raw(o.bytes, o.t) }
    }
}
