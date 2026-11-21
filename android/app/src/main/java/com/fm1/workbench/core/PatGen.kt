package com.fm1.workbench.core

import kotlin.math.floor

/**
 * Pattern tools for one track of the drum sequencer: an acid line (a bass line of notes, accents and slides rolled
 * from a seed, as the line generators of the 303s in the X0X firmware do), dice (a variation of what is there, after
 * Groove OS's DICE), and turning a track round or moving it a step (Felucca's SEQ TOOLS). Steps in, steps out.
 * A port of the web app's `patgen.js`, kept identical: `PatGenTest` checks it against the JS's own results
 * (`android/tools/make_play_vectors.cjs`).
 */
object PatGen {
    /** A dice that can be thrown again: the same seed, the same throws (mulberry32, whole numbers of 32 bits). */
    fun rng(seed: Long): () -> Double {
        var a = seed.toInt()
        return {
            a += 0x6D2B79F5
            var t = (a xor (a ushr 15)) * (1 or a)
            t = (t + (t xor (t ushr 7)) * (61 or t)) xor t
            ((t xor (t ushr 14)).toLong() and 0xFFFFFFFFL) / 4294967296.0
        }
    }

    /**
     * An acid line of [len] steps. [scale]: its notes in semitones above the track's note. [octaves]: how far up it may
     * go (1 or 2). [density]: how many of the steps are notes, in percent. [accents], [slides]: how many of the notes
     * have one. The line keeps coming home to the track's note, moves by a step or two of the scale, and now and then
     * leaps. A slide ties a note into the next, so only a note with a note after it gets one.
     */
    fun acid(len: Int, scale: IntArray = intArrayOf(0, 3, 5, 7, 10), octaves: Int = 2, density: Int = 70, accents: Int = 30, slides: Int = 25,
             rand: () -> Double = Math::random): List<Step> {
        val out = List(len) { Step() }; val top = scale.size * octaves
        fun semis(d: Int) = 12 * (d / scale.size) + scale[d % scale.size]
        var deg = 0
        for (i in 0 until len) {
            if (i > 0 && rand() * 100 >= density) continue           // the first step is always a note
            val r = rand()
            deg = when {
                r < 0.35 -> 0
                r < 0.5 -> if (octaves > 1) scale.size else 0        // the octave
                r < 0.85 -> (deg + (if (rand() < 0.5) -1 else 1) * (1 + floor(rand() * 2).toInt())).coerceIn(0, top)
                else -> floor(rand() * (top + 1)).toInt()
            }
            out[i].on = true; out[i].pitch = minOf(24, semis(deg)); out[i].acc = rand() * 100 < accents
        }
        for (i in 0 until len) if (out[i].on && out[(i + 1) % len].on && len > 1) out[i].slide = rand() * 100 < slides
        return out
    }

    /**
     * A variation of a track: [amount] percent of its [len] steps are each changed in one way. A note may move to the
     * empty step beside it, drop out, double (a ratchet), gain or lose its accent, or change how hard it is hit; an
     * empty step may get a quiet note at the pitch of the note before it. Steps past [len] are left as they are.
     */
    fun dice(steps: List<Step>, len: Int, amount: Int = 25, rand: () -> Double = Math::random): List<Step> {
        val out = steps.map { it.copy() }.toMutableList()
        var k = maxOf(1, Math.round(len * amount / 100.0).toInt())
        while (k-- > 0) {
            val i = floor(rand() * len).toInt(); val s = out[i]; val r = rand()
            if (!s.on) {
                if (r < 0.5) {
                    var j = i
                    do j = (j + len - 1) % len while (j != i && !out[j].on)
                    out[i] = Step(on = true, vel = 50 + floor(rand() * 40).toInt(), pitch = if (out[j].on) out[j].pitch else 0)
                }
            } else if (r < 0.3) {
                val j = (i + (if (rand() < 0.5) 1 else len - 1)) % len
                if (!out[j].on) { out[j] = s; out[i] = Step() }
            } else if (r < 0.45) s.on = false
            else if (r < 0.65) s.rat = if (s.rat > 1) 1 else 2
            else if (r < 0.8) s.acc = !s.acc
            else s.vel = (s.vel + Math.round((rand() * 2 - 1) * 30).toInt()).coerceIn(1, 127)
        }
        return out
    }

    /** The first [len] steps the other way round. */
    fun reverse(steps: List<Step>, len: Int): List<Step> = steps.mapIndexed { i, s -> (if (i < len) steps[len - 1 - i] else s).copy() }

    /** The first [len] steps moved [by] steps later (earlier when negative); what falls off one end comes in at the other. */
    fun shift(steps: List<Step>, len: Int, by: Int): List<Step> = steps.mapIndexed { i, s -> (if (i < len) steps[Math.floorMod(i - by, len)] else s).copy() }
}
