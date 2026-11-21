package com.fm1.workbench.audio

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import android.os.Process
import com.fm1.workbench.core.Fm1Synth
import com.fm1.workbench.core.Fmx
import kotlin.math.max

/**
 * The Software FM-1 as an audio output: MIDI bytes from the Engine (which hands them over ~20 ms early with their
 * intended time) are placed at the matching sample of an [Fm1Synth] rendered into an AudioTrack.
 * Frame f is heard at [t0] + f/sr (engine clock, ms); t0 is set when the track starts and re-anchored after an underrun.
 * The render thread stops after a few seconds of silence and restarts on the next message.
 *
 * With [fmx] set it is several engines ([Fmx.Mix]), fed as [Fmx.route] says; engine 0 is [synth], the one engine
 * played on both channels when FMX is off. [played] tells, for a note-on the Engine queued, the note as played and the
 * transpose it was sent with: the Engine hands messages over later than it plans them, when its transpose may be
 * another voice's.
 */
class SoftFm1Output(private val clock: () -> Double, private val played: (IntArray) -> Pair<Int, Int>? = { null }) {
    /** 32 kHz, not the device rate: the FM-1's output rolls off above ~5.6 kHz anyway, and FM rendering costs per sample
     *  (a single-core emulator could not keep up at 48 kHz). The mixer resamples. */
    val sr: Int = 32000
    val mix = Fmx.Mix(sr)
    val synth: Fm1Synth get() = mix.cores[0]

    /** FMX settings and plan, or null for the one engine on both channels. Set through [configure]. */
    @Volatile var fmx: Fmx.Config? = null; private set
    private var fmxState = Fmx.State()
    /** Each engine's own voice for LAYER and SPLIT, or null: it follows the editor. */
    val own = arrayOfNulls<Fmx.Voice>(Fmx.MAX)
    private val ownVced = arrayOfNulls<IntArray>(Fmx.MAX)

    /** Apply FMX settings with their plan (null switches FMX off). Returns true when which engines follow the editor
     *  changed: the caller then sends the editor's voice again (the Engine only sends what differs from what it last sent). */
    @Synchronized fun configure(cfg: Fmx.Config?, plan: Fmx.Plan? = null): Boolean {
        val before = fmx
        if (cfg == null || plan == null) {
            fmx = null; synth.tune = 0.0; mix.room(null); mix.setCount(1); mix.budget = 16 * Fmx.MAX
            return before != null
        }
        val c = cfg.copy(count = plan.engines)
        fmx = c
        val changed = before == null || before.mode != c.mode || before.count != c.count
        mix.setCount(c.count); mix.budget = plan.notes
        mix.place(Fmx.placement(c)); mix.tune(Fmx.tuning(c))
        mix.room(c.room, Fmx.placement(c).map { it.gain })
        if (changed) { fmxState = Fmx.State(); for (e in 1 until c.count) loadOwn(e) }
        return changed
    }
    /** Give engine [e] its own voice, or null to have it follow the editor again (the caller then resends the editor's). */
    @Synchronized fun setOwn(e: Int, voice: Fmx.Voice?) { own[e] = voice; ownVced[e] = voice?.vced; loadOwn(e) }
    private fun loadOwn(e: Int) {
        val cfg = fmx ?: return
        val v = own[e] ?: return
        if (cfg.mode.shared || e >= cfg.count) return
        Fmx.loadVoice(fmxState, e, v).forEach { mix.queue(e, it, framesWritten) }
    }

    /** What this device renders ([Fmx.measure]), timed once after the warm-up; null until then. */
    @Volatile var bench: Fmx.Bench? = null; private set
    fun measure(): Fmx.Bench { warmUp(); return Fmx.measure().also { bench = it } }

    /** Run the render path once off the audio thread so the JIT has compiled it before the first real note. */
    fun warmUp() {
        val s = Fm1Synth(sr)
        for (k in 0 until 3) s.queue(intArrayOf(0x90, 50 + k * 4, 100), 0)
        val blk = FloatArray(256)
        var f = 0L
        while (f < sr / 2) { s.render(blk, f); f += 256 }
    }
    @Volatile private var thread: Thread? = null
    @Volatile private var framesWritten = 0L
    @Volatile private var t0 = 0.0
    @Volatile private var lastActivity = 0.0
    private val block = 256
    private var latencyMs = 40.0

    private var lastT = 0.0
    private var lastFrame = 0L

    /** Queue MIDI bytes to sound at engine time [atMs] (0 or past = as soon as possible). */
    @Synchronized fun send(bytes: IntArray, atMs: Double) {
        ensureRunning()
        lastActivity = clock()
        val t = max(atMs, clock() + 2.0)
        var frame = max(((t - t0) * sr / 1000.0).toLong(), framesWritten)
        // An underrun re-anchors t0 later, which maps later times to earlier frames than before. Never let a message
        // land before one that was sent earlier with an earlier-or-equal time (a note-off before its note-on hangs it).
        if (t >= lastT) frame = max(frame, lastFrame)
        lastT = t; lastFrame = frame
        val cfg = fmx
        if (cfg == null) { synth.queue(bytes, frame); return }
        val tag = if ((bytes[0] and 0xF0) == 0x90) played(bytes) else null
        val live = Fmx.Live(ownVced, trn = tag?.second ?: 0, played = tag?.let { bytes[1] to it.first })
        for ((e, m) in Fmx.route(cfg, fmxState, bytes, live)) mix.queue(e, m, frame)
    }

    @Synchronized fun reset() { mix.reset(); fmxState = Fmx.State() }

    @Synchronized private fun ensureRunning() {
        if (thread != null) return
        val minBuf = AudioTrack.getMinBufferSize(sr, AudioFormat.CHANNEL_OUT_STEREO, AudioFormat.ENCODING_PCM_FLOAT)
        val bytes = max(minBuf, block * 8 * 4)                     // 8 bytes a frame: two float channels
        val track = AudioTrack.Builder()
            .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
            .setAudioFormat(AudioFormat.Builder().setSampleRate(sr).setEncoding(AudioFormat.ENCODING_PCM_FLOAT).setChannelMask(AudioFormat.CHANNEL_OUT_STEREO).build())
            .setBufferSizeInBytes(bytes)
            .setPerformanceMode(AudioTrack.PERFORMANCE_MODE_LOW_LATENCY)
            .setTransferMode(AudioTrack.MODE_STREAM)
            .build()
        latencyMs = bytes / 8.0 / sr * 1000 + 10
        framesWritten = 0; lastT = 0.0; lastFrame = 0L
        t0 = clock() + latencyMs
        lastActivity = clock()
        track.play()
        thread = Thread({
            Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO)
            val a = FloatArray(block); val b = FloatArray(block); val out = FloatArray(block * 2)
            try {
                while (true) {
                    // underrun (thread starved): frames written are already late - re-anchor so new events stay in the future
                    val due = t0 + framesWritten * 1000.0 / sr
                    if (due < clock()) t0 = clock() + latencyMs - framesWritten * 1000.0 / sr
                    if (fmx != null) {
                        mix.render(a, b, framesWritten)
                        for (i in 0 until block) { out[2 * i] = a[i]; out[2 * i + 1] = b[i] }
                    } else {
                        synth.render(a, framesWritten)
                        for (i in 0 until block) { out[2 * i] = a[i]; out[2 * i + 1] = a[i] }
                    }
                    track.write(out, 0, block * 2, AudioTrack.WRITE_BLOCKING)
                    framesWritten += block
                    if (mix.voices() == 0 && clock() - lastActivity > 5000) break
                }
            } finally {
                track.stop(); track.release()
                synchronized(this) { thread = null }
            }
        }, "soft-fm1").apply { isDaemon = true; start() }
    }

    private companion object { const val AudioManagerStream = android.media.AudioManager.STREAM_MUSIC }
}
