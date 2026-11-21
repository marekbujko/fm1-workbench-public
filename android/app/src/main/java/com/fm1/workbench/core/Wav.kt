package com.fm1.workbench.core

/** Reading a WAV file, for the Additive tool's recordings (core/Additive.kt). */
object Wav {
    /** The file's sound as one channel (the mean of its channels) and its sample rate. PCM of 8, 16, 24 or 32 bits
     *  and 32-bit float; throws IllegalArgumentException for anything else. */
    fun mono(b: ByteArray): Pair<FloatArray, Int> {
        fun u8(i: Int) = b[i].toInt() and 0xFF
        fun u16(i: Int) = u8(i) or (u8(i + 1) shl 8)
        fun i32(i: Int) = u16(i) or (u16(i + 2) shl 16)
        fun tag(i: Int) = String(b, i, 4, Charsets.US_ASCII)
        require(b.size >= 12 && tag(0) == "RIFF" && tag(8) == "WAVE") { "not a WAV file" }
        var format = 0; var channels = 0; var rate = 0; var bits = 0; var data = -1; var size = 0
        var p = 12
        while (p + 8 <= b.size) {
            val id = tag(p); val n = i32(p + 4).let { if (it < 0 || p + 8 + it > b.size) b.size - p - 8 else it }      // a length past the end: to the end
            if (id == "fmt " && n >= 16) {
                format = u16(p + 8); channels = u16(p + 10); rate = i32(p + 12); bits = u16(p + 22)
                if (format == 0xFFFE && n >= 26) format = u16(p + 32)                // extensible: the format is the start of its GUID
            } else if (id == "data") { data = p + 8; size = n; break }
            p += 8 + n + (n and 1)
        }
        require(data >= 0 && channels in 1..32 && rate in 4000..384000) { "not a WAV file" }
        val bytes = bits / 8
        require((format == 1 && bytes in 1..4 && bits % 8 == 0) || (format == 3 && bits == 32)) { "a WAV of a kind not read here (format $format, $bits bits)" }
        val frames = size / (bytes * channels); val out = FloatArray(frames)
        for (f in 0 until frames) {
            var sum = 0.0
            for (c in 0 until channels) {
                val i = data + (f * channels + c) * bytes
                sum += when {
                    format == 3 -> java.lang.Float.intBitsToFloat(i32(i)).toDouble()
                    bytes == 1 -> (u8(i) - 128) / 128.0
                    bytes == 2 -> u16(i).toShort() / 32768.0
                    bytes == 3 -> ((u16(i) or (u8(i + 2) shl 16)) shl 8 shr 8) / 8388608.0
                    else -> i32(i) / 2147483648.0
                }
            }
            out[f] = (sum / channels).toFloat()
        }
        return out to rate
    }
}
