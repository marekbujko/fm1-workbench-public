package com.fm1.workbench.data

import android.content.Context
import android.util.Log
import com.fm1.workbench.core.Dx7
import com.fm1.workbench.core.TrackVoice
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.util.Base64

/** A packed voice (128 bytes in base64, as index.json and kits.json hold them) as VCED parameters. java.util's decoder,
 *  so the unit tests run it too; the MIME one skips line breaks, as android.util.Base64 does. */
private fun vmemBytes(b64: String): ByteArray = Base64.getMimeDecoder().decode(b64).also {
    require(it.size == 128) { "a packed voice must contain 128 bytes" }
}
private fun vmemVoice(b64: String): IntArray =
    vmemBytes(b64).let { raw -> Dx7.fromVmem(IntArray(128) { raw[it].toInt() and 0xFF }) }

/** One library voice (from the bundled index.json - the same deduplicated sysexFinal library as the web app). */
class LibVoice(val id: Int, val name: String, val bank: String, val tags: List<String>, private val b64: String?,
               private val direct: IntArray? = null) {
    val lname = (name + " " + bank).lowercase()
    val vced: IntArray by lazy { direct ?: vmemVoice(b64!!) }
    val mine get() = direct != null
}

class KitTrack(val name: String, val role: String, val note: Int, val gate: Int, val voice: TrackVoice)
class Kit(val name: String, val source: String, val tracks: List<KitTrack>)

object Assets {
    private const val TAG = "FM1"

    /** Speech data shared with the web app (app/speech): diphone units, compact CMUdict, part-of-speech tagger. */
    fun speech(ctx: Context): com.fm1.workbench.core.Speech {
        fun text(n: String) = ctx.assets.open(n).bufferedReader().use { it.readText() }
        return com.fm1.workbench.core.Speech(JSONObject(text("units.json")), text("cmudict.txt"), JSONObject(text("pos.json")))
    }

    val DRUM_TAGS = setOf("kick", "snare", "hat", "tom", "perc")

    // index.json and kits.json are built from the user's own banks and are not part of the repository ("Voices" in the
    // README): the app is packed with them when they are in app/library at build time, and runs without them otherwise.

    /** A bundled file's text, or null when this build does not have the file. */
    private fun optional(ctx: Context, name: String): String? =
        try { ctx.assets.open(name).bufferedReader().use { it.readText() } }
        catch (e: IOException) { Log.i(TAG, "no $name in this build"); null }

    /** What [parse] makes of a bundled file's [text]: nothing when the file is absent (null) or is not what it should be. */
    private fun <T> listOrEmpty(name: String, text: String?, parse: (JSONObject) -> List<T>): List<T> =
        if (text == null) emptyList() else runCatching { parse(JSONObject(text)) }.getOrElse { Log.w(TAG, "$name: $it"); emptyList() }

    /** The voice library (build_library.py), or an empty one. */
    fun library(ctx: Context): List<LibVoice> = parseLibrary(optional(ctx, "index.json"))

    fun parseLibrary(text: String?): List<LibVoice> = listOrEmpty("index.json", text) { j ->
        val banks = j.getJSONArray("banks")
        val vs = j.getJSONArray("voices")
        List(vs.length()) { i ->
            val r = vs.getJSONArray(i)
            val tags = r.getJSONArray(4).let { t -> List(t.length()) { t.getString(it) } }
            val packed = r.getString(3)
            vmemBytes(packed)                       // reject damaged rows now, rather than crashing later on audition
            LibVoice(i, r.getString(0).trim(), banks.getString(r.getInt(1)), tags, packed)
        }
    }

    /** Factory kits measured on the FM-1 (build_kits.py): voices with a balancing Level macro and gates from decay.
     *  None in a build without them: the sequencer has its starter kit. */
    fun kits(ctx: Context): List<Kit> = parseKits(optional(ctx, "kits.json"))

    fun parseKits(text: String?): List<Kit> = listOrEmpty("kits.json", text) { j ->
        val ks = j.getJSONArray("kits")
        List(ks.length()) { i ->
            val k = ks.getJSONObject(i)
            val tr: JSONArray = k.getJSONArray("tracks")
            Kit(k.getString("name"), k.optString("source"), List(tr.length()) { t ->
                val o = tr.getJSONObject(t)
                val v = o.getJSONObject("voice")
                val macros = mutableMapOf<String, Int?>()
                o.optJSONObject("macros")?.let { m -> m.keys().forEach { key -> macros[key] = if (m.isNull(key)) null else m.getInt(key) } }
                val meas = v.optJSONObject("measured")
                val decay = meas?.optDouble("decay_ms", Double.NaN) ?: Double.NaN
                val gate = if (decay.isNaN()) o.getInt("gate") else (decay + 20).toInt().coerceIn(40, 800)
                KitTrack(o.getString("name"), o.getString("role"), o.getInt("note"), gate,
                    TrackVoice(v.getString("name"), vmemVoice(v.getString("b64")), macros,
                        meas?.let { mapOf("level_db" to it.optDouble("level_db"), "decay_ms" to it.optDouble("decay_ms"), "note" to it.optDouble("note")) }))
            })
        }
    }
}
