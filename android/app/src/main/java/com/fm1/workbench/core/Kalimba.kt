package com.fm1.workbench.core

import kotlin.math.floor
import kotlin.math.log10
import kotlin.math.pow

/**
 * Kalimba: a voice maker. A kalimba's tine is a bar clamped at one end: plucked, each of its modes rings as a sine that
 * dies away, the higher the faster. FiMba-1, a firmware for the FM-1 (github.com/jadamsowers/fm1-fimba), builds a tine
 * from resonators: a fundamental, a slightly detuned twin that beats against it, and upper modes. A struck resonator is
 * a decaying sine, which is what a DX7 carrier with an instant attack and a decay to nothing gives, so the FM-1's own
 * six operators can play that model on any firmware. Algorithm 31: operators 1 to 4 are the fundamental, its twin and
 * the two upper modes that are heard; operators 5 and 6 are the pluck, a short burst of rough FM (longer, it is an
 * mbira's buzzers).
 *
 * A port of the web app's `kalimba.js` (which says what is and is not taken from FiMba-1), kept identical:
 * `KalimbaTest` checks it against voices made by the JS (`android/tools/make_play_vectors.cjs`).
 */
object Kalimba {
    /** [mode2], [mode3]: the upper modes as multiples of the fundamental. [sustain]: the fundamental's decay rate (lower
     *  is longer). [bright]: mode 2's level. [loss]: how many rate steps faster than steel's the upper modes die. */
    class Material(val id: String, val label: String, val mode2: Double, val mode3: Double, val sustain: Int, val bright: Int, val loss: Int)
    val MATERIALS = listOf(
        Material("steel", "Steel", 6.27, 17.55, 38, 84, 0), Material("brass", "Brass", 5.92, 16.4, 41, 81, 1),
        Material("bronze", "Bronze", 6.05, 16.9, 36, 85, -1), Material("aluminium", "Aluminium", 6.27, 17.55, 43, 80, 2),
        Material("bamboo", "Bamboo", 5.4, 13.3, 50, 77, 3), Material("glass", "Glass", 6.6, 18.6, 34, 87, -2))
    /** What letting go of a key does: the tine rings on, or a finger damps it. */
    val RELEASES = listOf("ring" to "Ring", "damp" to "Damp")

    /** [hardness]: what plucks, from a thumb's pad (0) to a fingernail (100): brighter, with more of a click; the harder
     *  a key is played, the harder the pluck. [decay]: 50 is the material's own sustain, 0 a quarter of it, 100 four
     *  times. [tone]: how much faster the upper modes die than the fundamental. [beat]: how far the twin is tuned from
     *  the fundamental. [buzz]: an mbira's buzzers, rattling while the tine is loud. */
    data class Options(val material: String = "steel", val hardness: Int = 50, val decay: Int = 50, val tone: Int = 50, val beat: Int = 40,
                       val buzz: Int = 0, val release: String = "ring")
    fun clean(o: Options) = Options(if (MATERIALS.any { it.id == o.material }) o.material else "steel", o.hardness.coerceIn(0, 100), o.decay.coerceIn(0, 100),
        o.tone.coerceIn(0, 100), o.beat.coerceIn(0, 100), o.buzz.coerceIn(0, 100), if (RELEASES.any { it.first == o.release }) o.release else "ring")

    /** Is this voice one made here? While it is the editor's, the settings reshape it. */
    fun made(v: IntArray) = Dx7.name(v).startsWith("KLMB ")

    private fun rate(r: Double) = Math.round(r).toInt().coerceIn(0, 99)

    /** The voice for these settings. */
    fun voice(opts: Options = Options()): IntArray {
        val k = clean(opts); val m = MATERIALS.first { it.id == k.material }
        val v = Dx7.initVoice("KLMB " + m.label.take(5).uppercase()); val hard = k.hardness / 100.0
        fun set(n: Int, f: String, x: Int) { v[Dx7.paramIndex(n, f)] = x }
        // An operator at a multiple of the note (coarse and fine), or at a frequency in Hz whatever the note.
        fun ratio(n: Int, r: Double) { val fc = minOf(31, floor(r).toInt()); set(n, "MODE", 0); set(n, "FC", fc); set(n, "FF", minOf(99, Math.round((r / fc - 1) * 100).toInt())) }
        fun fixed(n: Int, hz: Double) { val l = log10(hz.coerceIn(1.0, 9700.0)); val fc = floor(l).toInt(); set(n, "MODE", 1); set(n, "FC", fc); set(n, "FF", minOf(99, Math.round((l - fc) * 100).toInt())) }
        // A struck resonator: at once to full level, then down to nothing at [r], and on down at the same rate when the
        // key is let go (ring) or quickly (damp). Rate scaling 2: the higher tines are the shorter ones.
        fun struck(n: Int, level: Double, r: Double, kvs: Int, release: String) {
            set(n, "OL", Math.round(level).toInt()); set(n, "KVS", kvs); set(n, "RS", 2)
            set(n, "R1", 99); set(n, "L1", 99); set(n, "R2", rate(r)); set(n, "L2", 0); set(n, "R3", 99); set(n, "L3", 0)
            set(n, "R4", if (release == "damp") 72 else rate(r)); set(n, "L4", 0)
        }
        v[Dx7.ALG] = 30; v[Dx7.FB] = 7                          // algorithm 31: carriers 1 to 5, and 6 into 5 with feedback
        val base = m.sustain - (k.decay - 50) * 12 / 50.0        // six steps of rate double or halve the sustain
        val faster = 8 + k.tone * 0.12 + m.loss
        val split = Math.round(k.beat / 20.0).toInt()            // detune steps between the fundamental and its twin, shared either side of the note
        // Levels: the fundamental under full level, so that a chord of tines is as loud as a chord of the init voice.
        ratio(1, 1.0); set(1, "DT", 7 - (split shr 1)); struck(1, 94.0, base, 2, k.release)
        ratio(2, 1.0); set(2, "DT", 7 + split - (split shr 1)); struck(2, if (split > 0) 83.0 else 0.0, base, 2, k.release)
        // The upper modes: louder from a harder pluck, and fading out up the keyboard before they would pass the top of
        // the engine's range and fold back down as wrong notes.
        ratio(3, m.mode2); struck(3, m.bright - 13 + hard * 16, base + faster, 4, k.release); set(3, "BP", 67); set(3, "RD", 99); set(3, "RC", 0)
        ratio(4, m.mode3); struck(4, m.bright - 23 + hard * 20, base + faster + 8, 5, k.release); set(4, "BP", 49); set(4, "RD", 99); set(4, "RC", 0)
        // The pluck: a carrier at a fixed frequency (a thumb's thud at 500 Hz up to a nail's click at 3.5 kHz), driven hard
        // by a slow modulator that belongs to no note, so the burst is a rough band of sidebands around that frequency and
        // not a pitch. Buzz makes it last: a rattle, 113 times a second.
        val centre = 500 * 7.0.pow(hard); val len = 70 - k.buzz * 0.22
        fixed(5, centre); struck(5, 70 + hard * 16, len, 6, "damp"); set(5, "RS", 0); set(5, "R4", rate(len))
        fixed(6, 113.0); struck(6, 92.0, len, 0, "damp"); set(6, "RS", 0); set(6, "R4", rate(len))
        return Dx7.clamp(v)
    }
}
