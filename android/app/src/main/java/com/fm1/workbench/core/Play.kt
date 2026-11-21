package com.fm1.workbench.core

import kotlin.math.abs
import kotlin.math.ceil

/**
 * Play aids: what a key plays. Keys locked to a scale (snapped to it, the white keys as its notes, or laid out as a
 * kalimba's tines), one-key chords, strum, and an arpeggiator with latch whose modes are those of the arpeggiator in
 * Baud Girl's FM-1+VA firmware (its manual, "Arpeggiator"), and four mbira patterns after the pattern player of the
 * FiMba-1 firmware (Kalimba.kt). Note logic only, keys in and notes out, so it plays the FM-1 on any firmware as well
 * as the Software FM-1. A port of the web app's `play.js`, kept identical: `PlayTest` checks it against vectors made
 * from the JS by `android/tools/make_play_vectors.cjs`.
 */
object Play {
    /** id, label, the scale's notes in semitones above its first. */
    val SCALES: List<Triple<String, String, IntArray>> = listOf(
        Triple("major", "Major", intArrayOf(0, 2, 4, 5, 7, 9, 11)), Triple("minor", "Minor", intArrayOf(0, 2, 3, 5, 7, 8, 10)),
        Triple("dorian", "Dorian", intArrayOf(0, 2, 3, 5, 7, 9, 10)), Triple("phrygian", "Phrygian", intArrayOf(0, 1, 3, 5, 7, 8, 10)),
        Triple("lydian", "Lydian", intArrayOf(0, 2, 4, 6, 7, 9, 11)), Triple("mixolydian", "Mixolydian", intArrayOf(0, 2, 4, 5, 7, 9, 10)),
        Triple("locrian", "Locrian", intArrayOf(0, 1, 3, 5, 6, 8, 10)), Triple("harmonic", "Harmonic minor", intArrayOf(0, 2, 3, 5, 7, 8, 11)),
        Triple("melodic", "Melodic minor", intArrayOf(0, 2, 3, 5, 7, 9, 11)), Triple("penta", "Major pentatonic", intArrayOf(0, 2, 4, 7, 9)),
        Triple("pentam", "Minor pentatonic", intArrayOf(0, 3, 5, 7, 10)), Triple("blues", "Blues", intArrayOf(0, 3, 5, 6, 7, 10)),
        Triple("hirajoshi", "Hirajoshi", intArrayOf(0, 2, 3, 7, 8)), Triple("whole", "Whole tone", intArrayOf(0, 2, 4, 6, 8, 10)),
        Triple("dim", "Diminished", intArrayOf(0, 2, 3, 5, 6, 8, 9, 11)), Triple("chromatic", "Chromatic", IntArray(12) { it }))
    /** How the keys follow the scale. snap: every key moves to the scale's nearest note. white: the white keys are the
     *  scale's notes in turn, from the keyboard's lowest C; a black key is the white key on its left, a semitone up.
     *  tine: the white keys as a kalimba's tines, the lowest note on the keyboard's middle white key and the scale going
     *  up by turns to its left and its right; mirror: to its right first. */
    val LOCKS = listOf("off" to "Off", "snap" to "Snap to scale", "white" to "White keys", "tine" to "Tines", "mirror" to "Tines, mirrored")
    /** A chord in steps of the scale and in semitones. In a scale of seven notes it is built from the scale (so each key
     *  gets the chord that belongs on it); otherwise it has the fixed shape. */
    class Chord(val id: String, val label: String, val steps: IntArray?, val semis: IntArray?)
    val CHORDS = listOf(Chord("off", "Off", null, null), Chord("triad", "Triad", intArrayOf(0, 2, 4), intArrayOf(0, 4, 7)),
        Chord("seventh", "Seventh", intArrayOf(0, 2, 4, 6), intArrayOf(0, 4, 7, 10)), Chord("ninth", "Ninth", intArrayOf(0, 2, 4, 6, 8), intArrayOf(0, 4, 7, 10, 14)),
        Chord("sixth", "Sixth", intArrayOf(0, 2, 4, 5), intArrayOf(0, 4, 7, 9)), Chord("sus2", "Sus 2", intArrayOf(0, 1, 4), intArrayOf(0, 2, 7)),
        Chord("sus4", "Sus 4", intArrayOf(0, 3, 4), intArrayOf(0, 5, 7)), Chord("add9", "Add 9", intArrayOf(0, 2, 4, 8), intArrayOf(0, 4, 7, 14)),
        Chord("power", "Power", intArrayOf(0, 4, 7), intArrayOf(0, 7, 12)))
    val STRUMS = listOf("up" to "Up", "down" to "Down", "alt" to "Up and down")
    /** The arpeggiator's modes, as FM-1+VA has them. inclusive: up and down again, the top and bottom notes twice at each
     *  turn. exclusive: the same, those notes once. random: the held notes shuffled. order: as the keys were pressed.
     *  repeat: every held note together on each step. */
    val MODES = listOf("up" to "Up", "down" to "Down", "inclusive" to "Inclusive", "exclusive" to "Exclusive", "random" to "Random",
        "order" to "Order", "repeat" to "Repeat",
        "thumbs" to "Mbira: thumbs", "cascade" to "Mbira: cascade", "three2" to "Mbira: 3 over 2", "interlock" to "Mbira: interlock")
    /** The mbira patterns: a cycle of twelve pulses, three to a beat (a rate of 1/8T), of a bass line (the chord's root
     *  and fifth, an octave under it) and a treble line (the chord's notes counted up from its root, through as many
     *  octaves as Octaves says). [bass]: 0 the root, 1 the fifth. [treble]: which note of the chord. -1: a rest.
     *  thumbs: the two thumbs by turns, the left on the bass. cascade: the treble falls from the top, the bass on the
     *  beats. three2: the bass three pulses apart under a treble two apart. interlock: a second player answers each note
     *  of the first a pulse later and an octave lower. The first pulse is the loudest, then each beat's. */
    private class Mbira(val bass: IntArray, val treble: IntArray = IntArray(0), val fall: Boolean = false, val answer: Boolean = false)
    private const val X = -1
    private val MBIRA = mapOf(
        "thumbs" to Mbira(intArrayOf(0, X, 1, X, 0, X, 1, X, 0, X, 1, X), intArrayOf(X, 0, X, 1, X, 2, X, 1, X, 3, X, 2)),
        "cascade" to Mbira(intArrayOf(0, X, X, 1, X, X, 0, X, X, 1, X, X), fall = true),
        "three2" to Mbira(intArrayOf(0, X, X, 1, X, X, 0, X, X, 1, X, X), intArrayOf(0, X, 1, X, 2, X, 3, X, 2, X, 1, X)),
        "interlock" to Mbira(intArrayOf(0, X, X, X, X, X, 1, X, X, X, X, X), intArrayOf(0, X, 2, X, 1, X, 3, X, 2, X, 4, X), answer = true))
    /** label, beats a step */
    val RATES = listOf("1/1" to 4.0, "1/2" to 2.0, "1/4" to 1.0, "1/4T" to 2.0 / 3, "1/8" to 1.0 / 2, "1/8T" to 1.0 / 3, "1/16" to 1.0 / 4,
        "1/16T" to 1.0 / 6, "1/32" to 1.0 / 8, "1/32T" to 1.0 / 12)

    data class Config(val lock: String = "off", val root: Int = 0, val scale: String = "major", val chord: String = "off", val strum: Int = 0,
                      val strumDir: String = "up", val arp: Boolean = false, val mode: String = "up", val oct: Int = 1, val rate: String = "1/8",
                      val gate: Int = 60, val swing: Int = 50, val latch: Boolean = false)

    /** A stored configuration, made valid. */
    fun clean(c: Config): Config {
        val d = Config()
        return c.copy(lock = if (LOCKS.any { it.first == c.lock }) c.lock else d.lock, root = c.root.coerceIn(0, 11),
            scale = if (SCALES.any { it.first == c.scale }) c.scale else d.scale, chord = if (CHORDS.any { it.id == c.chord }) c.chord else d.chord,
            strum = c.strum.coerceIn(0, 120), strumDir = if (STRUMS.any { it.first == c.strumDir }) c.strumDir else d.strumDir,
            mode = if (MODES.any { it.first == c.mode }) c.mode else d.mode, oct = c.oct.coerceIn(1, 4),
            rate = if (RATES.any { it.first == c.rate }) c.rate else d.rate, gate = c.gate.coerceIn(20, 100), swing = c.swing.coerceIn(50, 75))
    }

    // ---- keys to notes ----
    private val WHITE = intArrayOf(0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6)
    private val SHARP = intArrayOf(0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0)
    private fun white(key: Int) = 7 * Math.floorDiv(key, 12) + WHITE[Math.floorMod(key, 12)]      // which white key, counted from key 0
    private fun steps(cfg: Config) = (SCALES.firstOrNull { it.first == cfg.scale } ?: SCALES[0]).third
    /** The note [d] steps up a scale, in semitones above its first. */
    private fun degree(sc: IntArray, d: Int) = 12 * Math.floorDiv(d, sc.size) + sc[Math.floorMod(d, sc.size)]
    /** The step of a scale nearest to [semis] above its first note; of two as near, the lower. */
    private fun nearest(sc: IntArray, semis: Int): Int {
        val oct = Math.floorDiv(semis, 12); val rel = semis - 12 * oct
        var best = 0; var dist = 99
        for (i in 0..sc.size) { val s = if (i < sc.size) sc[i] else 12; if (abs(s - rel) < dist) { dist = abs(s - rel); best = i } }
        return oct * sc.size + best
    }
    /** Where a key is in the scale: its note is at + degree(d) + sharp. null: the keys are not locked. */
    private class Place(val at: Int, val d: Int, val sharp: Int)
    private fun place(cfg: Config, key: Int, base: Int, whites: Int): Place? = when (cfg.lock) {
        "snap" -> Place(cfg.root, nearest(steps(cfg), key - cfg.root), 0)
        "white", "tine", "mirror" -> {
            var d = white(key) - white(base)
            if (cfg.lock != "white") { val x = (d - (whites shr 1)) * (if (cfg.lock == "mirror") -1 else 1); d = if (x < 0) -2 * x - 1 else 2 * x }   // out from the middle: left, right, left...
            Place(base + cfg.root, d, SHARP[Math.floorMod(key, 12)])
        }
        else -> null
    }
    /** The notes a key plays, lowest first. [base]: the keyboard's lowest C, where the white keys start the scale.
     *  [whites]: how many white keys the keyboard has (the tines are laid out from its middle one). */
    fun notes(cfg: Config, key: Int, base: Int = 60, whites: Int = 15): List<Int> {
        val sc = steps(cfg); val p = place(cfg, key, base, whites); val ch = CHORDS.firstOrNull { it.id == cfg.chord }
        val one = if (p != null) p.at + degree(sc, p.d) + p.sharp else key
        var out = listOf(one)
        if (ch?.steps != null) {
            out = if (p != null && sc.size == 7) ch.steps.map { p.at + degree(sc, p.d + it) + p.sharp }
            else ch.semis!!.mapIndexed { i, s -> if (p == null || i == 0) one + s else cfg.root + degree(sc, nearest(sc, one + s - cfg.root)) }   // the shape, kept in the scale
        }
        return out.distinct().filter { it in 0..127 }.sorted()
    }
    /** The one note a key plays (its chord's lowest), or null when that is off the end of the range. */
    fun note(cfg: Config, key: Int, base: Int = 60, whites: Int = 15): Int? = notes(cfg.copy(chord = "off"), key, base, whites).firstOrNull()

    // ---- the keys held, and the arpeggiator's chord ----
    class Entry(val key: Int, val notes: List<Int>, val vel: Int)
    /** [keys]: the keys that are down, each with the notes it plays. [chord]: what the arpeggiator plays, in the order
     *  the keys were pressed; with latch it outlives the keys. [i]: the arpeggiator's step. [flip]: the next strum goes down. */
    class State { val keys = LinkedHashMap<Int, Entry>(); var chord = listOf<Entry>(); var i = 0; var flip = false; var perm = IntArray(0) }
    data class Start(val note: Int, val vel: Int, val delay: Int)
    data class Hit(val note: Int, val vel: Int)

    /** A key goes down. Returns the notes to start now, each with its delay in ms (the strum); none while the
     *  arpeggiator is on, which plays them from its clock ([step]). */
    fun down(cfg: Config, st: State, key: Int, vel: Int, base: Int = 60, whites: Int = 15): List<Start> {
        val e = Entry(key, notes(cfg, key, base, whites), vel)
        if (cfg.arp && cfg.latch && st.keys.isEmpty()) { st.chord = emptyList(); st.i = 0 }      // latched: the next key starts a new chord
        st.keys[key] = e
        if (cfg.arp) { st.chord = st.chord.filter { it.key != key } + e; return emptyList() }
        val dn = cfg.strumDir == "down" || (cfg.strumDir == "alt" && st.flip)
        if (e.notes.size > 1) st.flip = !st.flip
        return (if (dn) e.notes.reversed() else e.notes).mapIndexed { i, n -> Start(n, vel, i * cfg.strum) }
    }
    fun up(cfg: Config, st: State, key: Int) {
        st.keys.remove(key)
        if (!(cfg.arp && cfg.latch)) st.chord = st.chord.filter { it.key != key }
    }
    /** Latch switched off: the chord is the keys still down. */
    fun unlatch(st: State) { st.chord = st.chord.filter { it.key in st.keys } }

    /** The arpeggiator's next step: the notes to start; none when no chord is held.
     *  Octaves: how many octaves the run climbs before it starts again. */
    fun step(cfg: Config, st: State, rand: () -> Double = Math::random): List<Hit> {
        val flat = ArrayList<Hit>(); val seen = HashSet<Int>()
        for (e in st.chord) for (n in e.notes) if (seen.add(n)) flat += Hit(n, e.vel)
        if (flat.isEmpty()) return emptyList()
        val sorted = flat.sortedBy { it.note }; val i = st.i++; val oct = cfg.oct
        fun climb(src: List<Hit>) = (0 until oct).flatMap { o -> src.map { Hit(it.note + 12 * o, it.vel) } }
        fun hit(h: Hit): Hit { var n = h.note; while (n > 127) n -= 12; return Hit(n, h.vel) }
        MBIRA[cfg.mode]?.let { mb ->
            val p = i % 12; val loud = if (p == 0) 1.0 else if (p % 3 != 0) 0.74 else 0.88
            val count = sorted.size * oct; val root = sorted[0]; val out = ArrayList<Hit>()
            fun tone(k: Int): Hit { val m = Math.floorMod(k, count); val s = sorted[m % sorted.size]; return Hit(s.note + 12 * (m / sorted.size), s.vel) }
            val fifth = listOf(7, 6, 8).firstNotNullOfOrNull { iv -> sorted.firstOrNull { (it.note - root.note) % 12 == iv } }    // the chord's own fifth, perfect or not
            fun add(note: Int, v: Int) {
                var n = note; while (n < 0) n += 12; while (n > 127) n -= 12
                if (out.none { it.note == n }) out += Hit(n, maxOf(1, Math.round(v * loud).toInt()))
            }
            if (mb.bass[p] == 0) add(root.note - 12, root.vel)
            else if (mb.bass[p] == 1) add((fifth?.note ?: (root.note + 7)) - 12, root.vel)
            val tr = if (mb.fall) count - 1 - p % count else mb.treble[p]
            if (tr >= 0) tone(tr).let { add(it.note, it.vel) }
            if (mb.answer && p % 2 == 1) tone(mb.treble[p - 1]).let { add(it.note - 12, it.vel) }
            return out
        }
        if (cfg.mode == "repeat") return sorted.map { hit(Hit(it.note + 12 * (i % oct), it.vel)) }
        var run = climb(if (cfg.mode == "order") flat else sorted)
        when (cfg.mode) {
            "down" -> run = run.reversed()
            "inclusive" -> run = run + run.reversed()
            "exclusive" -> run = run + run.drop(1).dropLast(1).reversed()
            "random" -> {
                val k = i % run.size
                if (k == 0 || st.perm.size != run.size) {                 // a new shuffle each time round: every note once
                    st.perm = IntArray(run.size) { it }
                    for (j in run.size - 1 downTo 1) { val r = (rand() * (j + 1)).toInt(); val x = st.perm[j]; st.perm[j] = st.perm[r]; st.perm[r] = x }
                }
                return listOf(hit(run[st.perm[k]]))
            }
        }
        return listOf(hit(run[i % run.size]))
    }

    // ---- time ----
    private fun beats(cfg: Config) = (RATES.firstOrNull { it.first == cfg.rate } ?: RATES[4]).second
    fun stepMs(cfg: Config, bpm: Double) = 60000.0 / bpm * beats(cfg)
    /** How late step [i] is: every second step by the swing (50: none; 75: three quarters of the way through the pair). */
    fun swingMs(cfg: Config, bpm: Double, i: Int) = if (i % 2 == 1) (cfg.swing - 50) / 50.0 * stepMs(cfg, bpm) else 0.0
    /** How much of each step a note sounds for. */
    fun gateMs(cfg: Config, bpm: Double) = maxOf(10.0, stepMs(cfg, bpm) * cfg.gate / 100)

    /**
     * The player: the keys and the Engine's clock in, notes to the Engine out. [bpm]: the tempo. [base]: the keyboard's
     * lowest C. [whites]: how many white keys it has. [grid]: a time (ms, the Engine's clock) on the beat of whatever
     * else is playing, or null: the arpeggiator then starts on a step of that beat, else at once.
     */
    class Player(private val engine: Engine, private val now: () -> Double, private val bpm: () -> Double, private val base: () -> Int,
                 private val whites: Int = 15, private val grid: () -> Double? = { null }) : Engine.Producer {
        val state = State()
        var cfg = Config(); private set
        @Volatile var running = false; private set
        private var next = 0.0
        private class Own(val note: Int, val id: Int, val t: Double)
        private val own = HashMap<Int, List<Own>>()          // key -> the notes it started itself
        /** Every note started: by a key (gate null) or by the arpeggiator (its length). For the looper, which records them. */
        var onStart: ((note: Int, vel: Int, t: Double, gate: Double?) -> Unit)? = null
        /** A key's own note ended. */
        var onEnd: ((note: Int) -> Unit)? = null

        override fun schedule(horizon: Double) {
            while (running && next < horizon) {
                val b = bpm(); val i = state.i; val hits = step(cfg, state)
                if (hits.isEmpty()) { stop(); return }
                val g = grid(); val ms = stepMs(cfg, b)
                if (g != null) next = g + Math.round((next - g) / ms) * ms          // stay on that beat as its tempo moves
                val t = maxOf(next + swingMs(cfg, b, i), now()); val gate = gateMs(cfg, b)
                for (h in hits) { engine.planHit(null, h.note, h.vel, t, gate, melodic = true); onStart?.invoke(h.note, h.vel, t, gate) }
                next += ms
            }
        }
        // The first step is a moment after the first key, not at once: the other fingers of a chord land in that moment.
        private fun start() {
            val t = now() + 25; val ms = stepMs(cfg, bpm()); val g = grid()
            next = if (g == null) t else g + ceil((t - g) / ms) * ms
            state.i = 0; running = true
            engine.start(this)
        }
        // The clock leaves the Engine without Engine.stop, which would cut what still sounds: the last notes keep their length.
        private fun stop() { running = false; engine.detach(this) }
        // A key's own notes end; one a strum has not started yet ends just after it starts.
        private fun release(key: Int) {
            val t = now()
            for (s in own.remove(key).orEmpty()) { engine.noteOff(s.note, if (s.t > t) s.t + 1 else null, s.id); onEnd?.invoke(s.note) }
        }

        fun set(c: Config) = synchronized(engine) {
            val was = cfg
            cfg = clean(c)
            if (was.arp && !cfg.arp) { stop(); state.chord = emptyList() }
            if (!was.arp && cfg.arp) own.keys.toList().forEach(::release)          // the keys held now wait for their next press
            if (was.latch && !cfg.latch) unlatch(state)
        }
        fun down(key: Int, vel: Int) = synchronized(engine) {
            release(key)
            val t0 = now(); val evs = Play.down(cfg, state, key, vel, base(), whites)
            if (cfg.arp) { if (!running) start(); return }
            own[key] = evs.map { e ->
                val t = t0 + e.delay
                Own(e.note, engine.note(e.note, e.vel, t, null, melodic = true), t).also { onStart?.invoke(e.note, e.vel, t, null) }
            }
        }
        fun up(key: Int) = synchronized(engine) { Play.up(cfg, state, key); release(key) }
        /** Everything let go (panic): no key held, no chord, the arpeggiator at rest. */
        fun reset() = synchronized(engine) { stop(); own.clear(); state.keys.clear(); state.chord = emptyList(); state.i = 0 }
    }
}
