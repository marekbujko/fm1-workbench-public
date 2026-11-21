package com.fm1.workbench.core

import kotlin.math.floor
import kotlin.math.log10
import kotlin.math.log2
import kotlin.math.pow

/**
 * Drawbar organ: a voice maker. A tonewheel organ's note is a few sine waves, one a drawbar, each as loud as its
 * drawbar is pulled out; algorithm 32 is six sine carriers with no modulation, so an FM-1 is a six-drawbar organ on any
 * firmware, and two of them (FMX, layered) hold all nine. A port of the web app's `organ.js`, kept identical:
 * `OrganTest` checks it against voices made by the JS (`android/tools/make_play_vectors.cjs`).
 */
object Organ {
    /** The nine drawbars, in the order they stand on the organ: footage, multiple of the note. */
    val BARS = listOf("16'" to 0.5, "5⅓'" to 1.5, "8'" to 1.0, "4'" to 2.0, "2⅔'" to 3.0, "2'" to 4.0, "1⅗'" to 5.0, "1⅓'" to 6.0, "1'" to 8.0)
    /** Registrations to start from: name, the nine drawbars, 0 (in) to 8 (out). */
    val PRESETS = listOf("Three low" to "888000000", "Full" to "888888888", "Bright" to "888000888", "Hollow" to "808000008",
        "Flute" to "008030000", "Reed" to "006876540")
    /** Percussion: a harmonic that is struck with the key and dies away. As on the organ, it takes the place of the 1' drawbar. */
    val PERCS = listOf("off" to "Off", "2f" to "2nd, fast", "2s" to "2nd, slow", "3f" to "3rd, fast", "3s" to "3rd, slow")
    val VIBS = listOf(0 to "Off", 1 to "V1", 2 to "V2", 3 to "V3")

    data class Options(val bars: List<Int> = listOf(8, 8, 8, 0, 0, 0, 0, 0, 0), val perc: String = "off", val vib: Int = 0) {
        constructor(bars: String, perc: String = "off", vib: Int = 0) : this(bars.map { it.digitToIntOrNull() ?: 0 }, perc, vib)
        val digits get() = bars.joinToString("")
    }
    fun clean(o: Options) = Options(List(9) { (o.bars.getOrNull(it) ?: 0).coerceIn(0, 8) }, if (PERCS.any { it.first == o.perc }) o.perc else "off",
        if (o.vib in 0..3) o.vib else 0)

    /** One thing that sounds: [bar] its place among the nine, or -1 for the percussion. */
    class Part(val bar: Int, val ratio: Double, val db: Double, val out: Int)
    class Plan(val engines: List<List<Part>>, val silent: List<Int>)

    /** What sounds, and on which FM-1. One FM-1 has six operators: with more drawbars out than that, the quietest stay
     *  silent (the higher of two as quiet), unless a second engine takes what is over. */
    fun plan(opts: Options, engines: Int = 1): Plan {
        val k = clean(opts); val perc = k.perc != "off"
        var parts = k.bars.mapIndexed { bar, v -> Part(bar, BARS[bar].second, -3.0 * (8 - v), v) }.filter { it.out > 0 && !(perc && it.bar == 8) }
        var silent = emptyList<Int>()
        val room = (if (engines > 1) 12 else 6) - (if (perc) 1 else 0)
        if (parts.size > room) {
            val keep = parts.sortedWith(compareByDescending<Part> { it.out }.thenBy { it.bar }).take(room)
            silent = parts.filter { it !in keep }.map { it.bar }
            parts = parts.filter { it in keep }
        }
        if (perc) parts = parts + Part(-1, if (k.perc[0] == '2') 2.0 else 3.0, -3.0, 8)
        return Plan(if (parts.size > 6) listOf(parts.take(6), parts.drop(6)) else listOf(parts), silent)
    }

    class Made(val voices: List<IntArray>, val silent: List<Int>)

    /** The voices: one, or two when a second engine takes the drawbars over six. */
    fun voices(opts: Options = Options(), engines: Int = 1): Made {
        val k = clean(opts); val pl = plan(k, engines); val all = pl.engines.flatten()
        // Every part together is as loud as one operator at full level, whatever the registration: a drawbar is 3 dB a step.
        val sum = all.sumOf { 10.0.pow(it.db / 20) }.let { if (it == 0.0) 1.0 else it }
        val made = pl.engines.mapIndexed { e, parts ->
            val v = Dx7.initVoice(if (e > 0) "ORG UPPER" else "ORG " + k.bars.take(6).joinToString(""))
            fun g(f: String, x: Int) { v[Dx7.paramIndex(null, f)] = x }
            v[Dx7.ALG] = 31; v[Dx7.FB] = 0
            // The scanner vibrato: a sine near 7 times a second on FM-1+VA (M-VAVE's firmware has one speed, 5.8), free of the keys.
            g("LFW", 4); g("LFS", 42); g("LFD", 0); g("LFKS", 0); g("LPMS", 2); g("LPMD", listOf(0, 14, 26, 39)[k.vib]); g("LAMD", 0)
            for (n in 1..6) {
                fun set(f: String, x: Int) { v[Dx7.paramIndex(n, f)] = x }
                set("OL", 0); set("KVS", 0); set("RS", 0); set("R1", 99); set("L1", 99); set("R2", 99); set("L2", 99); set("R3", 99); set("L3", 99); set("R4", 90); set("L4", 0)
                val p = parts.getOrNull(n - 1) ?: continue
                set("MODE", 0); set("FC", if (p.ratio == 0.5) 0 else floor(p.ratio).toInt()); set("FF", if (p.ratio == 1.5) 50 else 0)
                set("OL", maxOf(0, Math.round(99 + (p.db - 20 * log10(sum)) / 0.75).toInt()))
                // The upper drawbars fade out up the keyboard before they would pass the top of the engine's range and
                // fold back down as wrong notes (an organ folds its top octave back too).
                if (p.ratio > 2) { set("BP", Math.round(69 + 12 * log2(8000 / (440 * p.ratio))).toInt() - 17); set("RD", 99); set("RC", 0) }
                if (p.bar < 0) { set("R2", if (k.perc[1] == 'f') 58 else 43); set("L2", 0); set("L3", 0); set("R4", 80) }     // the percussion dies away
            }
            Dx7.clamp(v)
        }
        return Made(made, pl.silent)
    }

    /** Is this voice one made here? While it is the editor's, the settings reshape it. */
    fun made(v: IntArray) = Dx7.name(v).startsWith("ORG ")
}
