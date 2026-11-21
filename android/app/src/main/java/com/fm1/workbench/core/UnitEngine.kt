package com.fm1.workbench.core

import kotlin.math.floor
import kotlin.math.pow

/**
 * FM-1+VA's other two engines, reached from outside. Since Version 96 a preset on FM-1+VA plays on one of three
 * engines: FM, Virtual Analog (an oscillator and a filter) or 8-Bit (a console's kit: twelve drums, twelve sound
 * effects, a bass and a lead, each on its own keys). Which one is a property of the preset, set on the unit with
 * Erase Preset. Everything here was read off an FM-1 on FM-1+VA 97 (`python test_engines.py`, FINDINGS.md):
 *
 *  - The unit's buttons have controllers (FX 102, SEL 103, EDIT 106, HOME 108, SELECT up and down 118 and 119), so
 *    Erase Preset can be worked from here: FX then EDIT is the top of the preset's own list from any screen, Erase
 *    Preset is its row 18, and the question and the choice of engine follow. Presses a few milliseconds long are
 *    taken. It changes the unit's working copy only: SAVE has no controller, so nothing here can store anything,
 *    and selecting a preset brings the stored one back.
 *  - A Virtual Analog preset's settings each have a controller on the key channel. The unit keeps round(value * 100
 *    / 127) of an amount, and a choice by equal bands of the 128 values.
 *  - An 8-Bit preset's four parts are on fixed keys, and the lead sounds an octave under its key.
 *
 * A port of the web app's `unit.js` (there the object is `Unit`), kept identical: `ExpansionTest` checks it against
 * the JS's own results (`android/tools/make_expansion_vectors.cjs`).
 */
object UnitEngine {
    const val FX = 102; const val SEL = 103; const val ENV = 104; const val LFO = 105; const val EDIT = 106
    const val GLO = 107; const val HOME = 108; const val UP = 118; const val DOWN = 119
    /** The engines: id to name. */
    val ENGINES = listOf("fm" to "FM", "va" to "Virtual Analog", "8bit" to "8-Bit")
    /** Erase Preset on a preset's own list, counted from 0 (the same on all three engines). */
    const val ERASE_ROW = 18
    private const val PRESS = 12; private const val GAP = 24       // ms a button is held, and between presses

    /** A controller message of a button press: [ms] after the first, [cc], [value] (127 pressed, 0 let go). */
    data class Press(val ms: Int, val cc: Int, val value: Int)

    /** The button presses that make the working copy a plain preset on [engine]. */
    fun erase(engine: String): List<Press> {
        val k = ENGINES.indexOfFirst { it.first == engine }
        require(k >= 0) { "no engine $engine" }
        val seq = listOf(FX, EDIT) + List(ERASE_ROW) { DOWN } + SEL +       // Erase Preset: the question, Cancel highlighted
            DOWN + SEL +                                                      // Erase: the engines, FM highlighted
            List(k) { DOWN } + SEL + HOME
        val out = ArrayList<Press>()
        var t = 0
        for (cc in seq) {
            out += Press(t, cc, 127); out += Press(t + PRESS, cc, 0)
            t += PRESS + if (cc == SEL || cc == EDIT || cc == FX) 4 * GAP else GAP       // a new screen is given a little longer
        }
        return out
    }
    fun eraseMs(engine: String) = erase(engine).last().ms + 60

    // ---- Virtual Analog
    /** A setting: its controller, the [choices] or null for 0 to 100, and what an erased preset starts with. */
    class Setting(val id: String, val cc: Int, val label: String, val choices: List<String>?, val def: Int, val hint: String)
    val VA = listOf(
        Setting("wave", 24, "Waveform", listOf("Sine", "Saw", "Tri", "Square"), 1, "The plain wave each note starts from"),
        Setting("super", 25, "Super", null, 0, "Six more copies of the wave; Detune spreads them apart (a supersaw)"),
        Setting("detune", 26, "Detune", null, 50, "How far the copies Super adds are apart in pitch"),
        Setting("drift", 27, "Drift", null, 0, "Each note a little out of tune; past the middle, on purpose too far"),
        Setting("sub", 28, "Sub", null, 0, "A square wave an octave below"),
        Setting("noise", 29, "Noise", null, 0, "Hiss"),
        Setting("pwm", 30, "PWM", null, 0, "Sweeps the width of the square wave; does nothing on the other waves"),
        Setting("ftype", 31, "Filter", listOf("LP12", "LP24", "BP", "HP"), 0, "Which part of the wave the filter takes away"),
        Setting("cutoff", 74, "Cutoff", null, 100, "Where the filter works from, 20 Hz to 20 kHz"),
        Setting("res", 71, "Resonance", null, 0, "How far the sound at the cutoff is brought out"),
        Setting("fenv", 52, "Envelope", null, 0, "How far the filter envelope moves the cutoff on each note"),
        Setting("fdecay", 53, "Decay", null, 0, "How long the filter envelope takes"),
        Setting("fshape", 54, "Shape", null, 0, "The filter envelope's shape"),
        Setting("fvel", 55, "Velocity", null, 0, "How far harder playing raises the cutoff"),
        Setting("ktrack", 56, "Key tracking", listOf("0", "33", "67", "100"), 0, "How far the cutoff follows the note up the keyboard"),
        Setting("lfocut", 57, "LFO to cutoff", null, 0, "How far the LFO moves the cutoff"))
    fun va(id: String) = VA.first { it.id == id }
    /** The controller value for a setting's value: an amount 0 to 100 (the unit keeps round(value * 100 / 127)), or
     *  the middle of a choice's band. */
    fun vaValue(id: String, x: Int): Int {
        val s = va(id)
        return if (s.choices != null) floor((x.coerceIn(0, s.choices.size - 1) + 0.5) * 128 / s.choices.size).toInt()
        else Math.round(x.coerceIn(0, 100) * 127 / 100.0).toInt()
    }
    /** What the unit keeps of a controller value: the amount, or the choice. */
    fun vaKept(id: String, v: Int): Int { val s = va(id); return if (s.choices != null) v * s.choices.size / 128 else Math.round(v * 100 / 127.0).toInt() }
    fun vaDefaults(): Map<String, Int> = VA.associate { it.id to it.def }
    /** Settings made valid: every setting there, each in its range. */
    fun vaClean(c: Map<String, Int>?): Map<String, Int> =
        VA.associate { s -> s.id to (c?.get(s.id)?.coerceIn(0, s.choices?.let { it.size - 1 } ?: 100) ?: s.def) }
    /** The filter's cutoff in Hz for its 0 to 100: three decades from 20 Hz (the resonant peak measured on the unit). */
    fun cutoffHz(x: Int) = 20 * 10.0.pow(3 * x / 100.0)
    fun vaLabel(id: String, x: Int): String {
        val s = va(id)
        if (s.choices != null) return s.choices[x]
        if (id != "cutoff") return x.toString()
        val hz = cutoffHz(x)
        return if (hz >= 1000) fixed(hz / 1000, if (hz >= 10000) 0 else 1) + " k" else "${Math.round(hz)} Hz"
    }
    // A number with so many decimals, as JavaScript's toFixed writes it (with a point, whatever the phone's language)
    private fun fixed(x: Double, digits: Int) = java.math.BigDecimal(x).setScale(digits, java.math.RoundingMode.HALF_UP).toPlainString()
    /** Every setting as controller messages (controller to value), for a preset just erased or a panel sent whole. */
    fun vaAll(settings: Map<String, Int>?): List<Pair<Int, Int>> { val c = vaClean(settings); return VA.map { it.cc to vaValue(it.id, c.getValue(it.id)) } }

    // ---- 8-Bit
    /** A part: its lowest and highest key, and the octave that puts the on-screen keys on it. */
    class Part(val id: String, val label: String, val lo: Int, val hi: Int, val octave: Int)
    val PARTS = listOf(Part("drums", "Drums", 17, 28, 0), Part("effects", "Effects", 29, 40, 1), Part("bass", "Bass", 41, 76, 3), Part("lead", "Lead", 77, 112, 6))
    val EFFECTS = listOf("Coin", "Jump", "Laser", "Shoot", "Explosion", "Power-Up", "1-Up", "Hurt", "Blip", "Warp", "Alarm", "Fall")
    private val NOTES = listOf("C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B")
    fun keyName(n: Int) = NOTES[n % 12] + (n / 12 - 1)
    /** What a key plays: [key] after folding, [sounds] the note heard (the bass and the lead), [name] an effect's or a drum's. */
    data class Played(val part: String, val key: Int, val sounds: Int?, val name: String?)
    /** Which part a key plays on an 8-Bit preset, and what is heard, or null for a key under the drums. A key over the
     *  lead's top is taken down by octaves. */
    fun part(k: Int): Played? {
        var key = k
        if (key < PARTS[0].lo) return null
        while (key > PARTS[3].hi) key -= 12
        val p = PARTS.first { key >= it.lo && key <= it.hi }
        return Played(p.id, key, when (p.id) { "bass" -> key; "lead" -> key - 12; else -> null },
            when (p.id) { "effects" -> EFFECTS[key - p.lo]; "drums" -> keyName(key); else -> null })
    }
    /** The twelve drums as tracks for the drum sequencer: name to key, named as the unit names them, by their keys. */
    fun drumTracks(): List<Pair<String, Int>> = List(12) { keyName(PARTS[0].lo + it) to PARTS[0].lo + it }
}
