package com.fm1.workbench.data

import com.fm1.workbench.core.Dx7
import com.fm1.workbench.core.StarterKit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Base64

/** The voice library and the kits are optional: index.json and kits.json are not part of the repository, so a build may
 *  have neither. Absent or unreadable, they are empty lists; as build_library.py and build_kits.py write them, they load. */
class AssetsTest {
    private val kick = StarterKit.drumVoice("kick").vced
    private val snare = StarterKit.drumVoice("snare").vced
    private fun b64(vced: IntArray) = Base64.getEncoder().encodeToString(Dx7.toVmem(vced).let { m -> ByteArray(128) { m[it].toByte() } })

    private val library = """{"source":"test","banks":["mine/drums","mine/keys"],"voices":[
        ["KICK      ",0,3,"${b64(kick)}",["kick","perc"]],
        ["SNARE",1,0,"${b64(snare)}",[]]]}"""
    private val kits = """{"kits":[{"name":"Mine","source":"mine/drums","tracks":[
        {"name":"Kick","role":"kick","gate":120,"note":36,"macros":{"level":-16,"decay":null},
         "voice":{"name":"KICK","lib":0,"b64":"${b64(kick)}","measured":{"note":36,"level_db":-18.5,"decay_ms":169}}},
        {"name":"Snare","role":"snare","gate":90,"note":38,"voice":{"name":"SNARE","b64":"${b64(snare)}"}}]}],
        "measured":"2026-10-01"}"""

    @Test fun noFileIsAnEmptyLibraryAndNoKits() {
        assertTrue(Assets.parseLibrary(null).isEmpty())
        assertTrue(Assets.parseKits(null).isEmpty())
    }

    @Test fun unreadableFilesAreEmptyToo() {
        val bad = listOf("", "  ", "not json", "<html>404</html>", "null", "[]", "{", "{}", library.take(library.length / 2), kits.take(kits.length / 2))
        for (text in bad) {
            assertTrue("library from: $text", Assets.parseLibrary(text).isEmpty())
            assertTrue("kits from: $text", Assets.parseKits(text).isEmpty())
        }
        // JSON, but not these files: other fields, a row without tags, a bank that is not listed, a voice that is not 128 bytes
        assertTrue(Assets.parseLibrary(kits).isEmpty())
        assertTrue(Assets.parseKits(library).isEmpty())
        assertTrue(Assets.parseLibrary("""{"banks":["b"],"voices":[["A",0,0,"${b64(kick)}"]]}""").isEmpty())
        assertTrue(Assets.parseLibrary("""{"banks":[],"voices":[["A",0,0,"${b64(kick)}",[]]]}""").isEmpty())
        assertTrue(Assets.parseLibrary("""{"banks":["b"],"voices":[["A",0,0,"AAAA",[]]]}""").isEmpty())
        assertTrue(Assets.parseLibrary("""{"banks":["b"],"voices":[["A",0,0,"%%%",[]]]}""").isEmpty())
        assertTrue(Assets.parseKits("""{"kits":[{"name":"k","tracks":[{"name":"Kick","role":"kick","gate":120,"note":36,"voice":{"name":"x","b64":"AAAA"}}]}]}""").isEmpty())
    }

    @Test fun libraryLoads() {
        val lib = Assets.parseLibrary(library)
        assertEquals(listOf(0, 1), lib.map { it.id })
        assertEquals(listOf("KICK", "SNARE"), lib.map { it.name })
        assertEquals(listOf("mine/drums", "mine/keys"), lib.map { it.bank })
        assertEquals(listOf(listOf("kick", "perc"), emptyList()), lib.map { it.tags })
        assertEquals("kick mine/drums", lib[0].lname)
        assertFalse(lib[0].mine)
        assertEquals(kick.toList(), lib[0].vced.toList())
        assertEquals(snare.toList(), lib[1].vced.toList())
        assertTrue("an empty library is still a library", Assets.parseLibrary("""{"banks":[],"voices":[]}""").isEmpty())
    }

    @Test fun voicesMayBeWrappedBase64() {
        val wrapped = b64(snare).chunked(60).joinToString("\\r\\n")
        val lib = Assets.parseLibrary("""{"banks":["b"],"voices":[["SNARE",0,0,"$wrapped",[]]]}""")
        assertEquals(snare.toList(), lib.single().vced.toList())
    }

    @Test fun kitsLoad() {
        val kit = Assets.parseKits(kits).single()
        assertEquals("Mine", kit.name); assertEquals("mine/drums", kit.source)
        val (k, s) = kit.tracks
        assertEquals(listOf("Kick", "kick", 36), listOf(k.name, k.role, k.note))
        assertEquals("the gate follows the measured decay", 189, k.gate)
        assertEquals("KICK", k.voice.name)
        assertEquals(kick.toList(), k.voice.vced.toList())
        assertEquals(mapOf("level" to -16, "decay" to null), k.voice.macros)
        assertEquals(mapOf("level_db" to -18.5, "decay_ms" to 169.0, "note" to 36.0), k.voice.measured)
        assertEquals("unmeasured, the track's own gate", 90, s.gate)
        assertEquals(snare.toList(), s.voice.vced.toList())
        assertTrue(s.voice.macros.isEmpty()); assertNull(s.voice.measured)
    }
}
