package com.fm1.workbench.core

import kotlin.math.floor

/**
 * Grains: a cloud of very short notes. Granular synthesis builds a sound from grains a few hundredths of a second
 * long, scattered in time and pitch; the grains are usually cut from a recording, which an FM-1 has no memory for,
 * but a grain can as well be a short note of the voice it holds. The FM-1 plays fifty notes a second cleanly, takes
 * each one's voice changes with it, and has twelve notes at once (FINDINGS.md), so the keys held become a cloud:
 * Density grains a second, each Length long, moved off the beat by Jitter, off the note by Scatter and up by
 * Octaves, its tone by Timbre. Soften gives each grain a swell and a fade of its own (the carriers' attack and
 * release, for the cloud only: the editor's voice is put back when it stops). A grain is one note: of an Additive
 * stack a cloud plays the editor's voice, which is its first.
 *
 * A port of the web app's `grains.js`, kept identical: `ExpansionTest` checks it against the JS's own results
 * (`android/tools/make_expansion_vectors.cjs`).
 */
object Grains {
    data class Config(val on: Boolean = false, val density: Int = 20, val length: Int = 60, val jitter: Int = 60, val scatter: Int = 0,
                      val octaves: Int = 0, val timbre: Int = 0, val soften: Int = 50)
    fun clean(c: Config) = Config(c.on, c.density.coerceIn(1, 60), c.length.coerceIn(8, 400), c.jitter.coerceIn(0, 100), c.scatter.coerceIn(0, 24),
        c.octaves.coerceIn(0, 3), c.timbre.coerceIn(0, 100), c.soften.coerceIn(0, 100))

    /** A grain's voice: [vced] with its carriers swelling and fading over part of the grain (soften), and its
     *  modulators turned down by up to 30 levels, each grain by another amount (timbre). Returns a new voice. */
    fun voice(vced: IntArray, cfg: Config, rand: () -> Double): IntArray {
        val v = vced.copyOf(Dx7.SIZE); val car = Dx7.ALGS[v[Dx7.ALG] and 31].carriers
        if (cfg.soften != 0) {
            val ms = cfg.length * cfg.soften / 200.0                     // half the grain at 100
            for (n in car) { v[Dx7.paramIndex(n, "R1")] = Additive.rateForRise(ms); v[Dx7.paramIndex(n, "R4")] = Additive.rateForFall(40000 / maxOf(2.0, ms)) }
        }
        if (cfg.timbre != 0) {
            val down = floor(rand() * (cfg.timbre * 0.3 + 1)).toInt()
            for (n in 1..6) if (n !in car) { val i = Dx7.paramIndex(n, "OL"); v[i] = maxOf(0, v[i] - down) }
        }
        return v
    }
    /** A grain: its note, how hard, [at] ms after the cloud's own beat, and how long. */
    class Grain(val note: Int, val vel: Int, val at: Double, val length: Int)
    /** One grain of a cloud over [notes]. */
    fun grain(cfg: Config, notes: List<Int>, vel: Int, rand: () -> Double): Grain {
        val base = notes[floor(rand() * notes.size).toInt()]
        val off = if (cfg.scatter != 0) Math.round((rand() * 2 - 1) * cfg.scatter).toInt() else 0
        val oct = if (cfg.octaves != 0) floor(rand() * (cfg.octaves + 1)).toInt() else 0
        val v = maxOf(1, Math.round(vel * (0.8 + 0.2 * rand())).toInt())
        return Grain((base + off + 12 * oct).coerceIn(0, 127), v, (rand() - 0.5) * cfg.jitter / 100 * 1000 / cfg.density, cfg.length)
    }

    /** A cloud on the Engine. [source]: the editor's voice; [mask]: its operator switches. */
    class Player(private val engine: Engine, private val now: () -> Double, private val source: () -> IntArray, private val mask: () -> Int,
                 private val rand: () -> Double = Math::random) : Engine.Producer {
        var cfg = Config(); private set
        @Volatile var running = false; private set
        private val held = LinkedHashMap<Int, LinkedHashMap<Int, Int>>() // note -> physical key owner -> velocity
        private var next = 0.0
        private var changed = false

        override fun schedule(horizon: Double) {
            while (running && next < horizon) {
                if (held.isEmpty()) { stop(); return }
                val notes = held.keys.toList(); val g = grain(cfg, notes, held.getValue(notes[0]).values.last(), rand); val t = maxOf(next + g.at, now())
                if (cfg.soften != 0 || cfg.timbre != 0) { engine.planHit(voice(source(), cfg, rand), g.note, g.vel, t, g.length.toDouble(), opMask = mask()); changed = true }
                else engine.planHit(null, g.note, g.vel, t, g.length.toDouble())
                next += 1000.0 / cfg.density
            }
        }
        private fun start() { next = now() + 20; running = true; engine.start(this) }
        // The cloud's last grains keep their length; the voice the grains changed is the editor's again
        private fun stop(restoreVoice: Boolean = true) {
            running = false; engine.detach(this)
            if (changed) { if (restoreVoice) engine.setVoice(source(), maxOf(now(), engine.lastOnAt) + 1, mask()); changed = false }
        }

        fun set(c: Config) = synchronized(engine) { cfg = clean(c); if (!cfg.on) { held.clear(); if (running) stop() } }
        /** Several keys can map to one pitch. A repeated down replaces that owner's velocity; releasing it leaves
         *  the other owners sounding, with the most recently pressed remaining owner's velocity. */
        fun down(note: Int, vel: Int, owner: Int = note) = synchronized(engine) {
            val owners = held.getOrPut(note) { LinkedHashMap() }
            owners.remove(owner); owners[owner] = vel
            if (cfg.on && !running) start()
        }
        fun up(note: Int, owner: Int = note) { synchronized(engine) {
            val owners = held[note] ?: return
            owners.remove(owner)
            if (owners.isEmpty()) held.remove(note)
        } }
        /** Everything let go: no key held, the cloud at rest. Returns whether it altered the voice; a whole-session
         *  stop restores that voice after clearing the Engine's queues instead of queuing a restoration to discard. */
        fun reset(restoreVoice: Boolean = true): Boolean = synchronized(engine) {
            val altered = changed
            held.clear(); if (running) stop(restoreVoice)
            altered
        }
    }
}
