package com.fm1.workbench

import android.app.Application
import android.content.Intent
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.ContextCompat
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.fm1.workbench.audio.AudioLooper
import com.fm1.workbench.core.Additive
import com.fm1.workbench.core.Dx7
import com.fm1.workbench.core.Fmx
import com.fm1.workbench.core.FmxRoom
import com.fm1.workbench.core.Grains
import com.fm1.workbench.core.Kalimba
import com.fm1.workbench.core.Looper
import com.fm1.workbench.core.MidiPlayer
import com.fm1.workbench.core.Organ
import com.fm1.workbench.core.PatGen
import com.fm1.workbench.core.Pattern
import com.fm1.workbench.core.Play
import com.fm1.workbench.core.Sequencer
import com.fm1.workbench.core.StarterKit
import com.fm1.workbench.core.Track
import com.fm1.workbench.core.TrackVoice
import com.fm1.workbench.core.UnitEngine
import com.fm1.workbench.core.VoiceGen
import com.fm1.workbench.core.Wav
import com.fm1.workbench.data.Assets
import com.fm1.workbench.data.Kit
import com.fm1.workbench.data.LibVoice
import com.fm1.workbench.midi.Fm1Midi
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import android.content.ContentValues
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.provider.MediaStore
import com.fm1.workbench.core.Fm1Synth
import com.fm1.workbench.core.Speech
import com.fm1.workbench.core.SpeechPlayer
import java.nio.ByteBuffer
import java.nio.ByteOrder

/** App state: MIDI connection + engine, drum sequencer, loopers, voice editor, MIDI file player, library and kits. */
class AppModel(app: Application) : AndroidViewModel(app) {
    var status by mutableStateOf<String?>(null); private set
    var library by mutableStateOf<List<LibVoice>>(emptyList()); private set
    var myVoices by mutableStateOf<List<LibVoice>>(emptyList()); private set
    var kits by mutableStateOf<List<Kit>>(emptyList()); private set
    var loading by mutableStateOf(true); private set
    var revision by mutableIntStateOf(0); private set          // bump to recompose after model edits
    var activeTrack by mutableIntStateOf(0)
    var kitName by mutableStateOf("Starter kit"); private set
    var message by mutableStateOf<String?>(null)

    private val main = android.os.Handler(android.os.Looper.getMainLooper())
    // MIDI callbacks arrive on the MIDI thread; UI state is only written on the main thread.
    val midi = Fm1Midi(app, onStatus = { s -> main.post { status = s } }, onKey = ::onFm1Key)
    val engine get() = midi.engine
    private val patDir = File(app.filesDir, "patterns").apply { mkdirs() }
    val seq = Sequencer(engine, midi.clock, loadPatternFile(File(patDir, "current.json")) ?: StarterKit.defaultPattern())
    /** The pattern being played/edited (the chain can swap it while playing). */
    val pattern: Pattern get() = seq.pattern
    val looper = Looper(engine, midi.clock)
    val audioLooper = AudioLooper(app)
    val player = MidiPlayer(engine, midi.clock) { seq.trackForGm(it) }.also { p -> p.onEnded = { main.post { touched() } } }

    private val debug = DebugControl(this).also { it.register(app) }
    private val myFile = File(app.filesDir, "my_voices.json")

    init {
        seq.chainNext = ::nextInChain
        seq.onPatternChanged = { main.post { if (chainSlots.isNotEmpty()) chainPos = seq.chainPosition % chainSlots.size; touched() } }
        // MIDI clock (core/Clock.kt): out to the FM-1 only, in from it; the drums may be started and stopped by it
        seq.hardware = { !midi.usingSoft }
        seq.onTransport = { main.post { touched() } }
        midi.onClock = { status, t -> seq.clockIn(status, t) }
        viewModelScope.launch {
            val (lib, k) = withContext(Dispatchers.IO) { Assets.library(app) to Assets.kits(app) }
            library = lib; kits = k; loading = false
            myVoices = withContext(Dispatchers.IO) { loadMine() }
            loadSpeech()                                   // speech data (dictionary, units, tagger) in the background
            if (midi.usingSoft) withContext(Dispatchers.Default) { if (output == Fm1Midi.Output.FMX) midi.soft.measure() else midi.soft.warmUp() }
            if (output == Fm1Midi.Output.FMX) applyFmx(resend = false)
        }
        viewModelScope.launch { keepAliveWhilePlaying() }
    }

    fun touched() { revision++; scheduleAutosave() }

    // ---------------------------------------------------------------- pattern files, slots, chain (web-compatible JSON)
    private fun loadPatternFile(f: File): Pattern? = runCatching { com.fm1.workbench.core.PatternJson.parse(f.readText()) }.getOrNull()
    private var autosave: kotlinx.coroutines.Job? = null
    private fun scheduleAutosave() {
        autosave?.cancel()
        autosave = viewModelScope.launch(Dispatchers.IO) { delay(800); runCatching { File(patDir, "current.json").writeText(com.fm1.workbench.core.PatternJson.write(pattern)) } }
    }
    fun slotFile(n: Int) = File(patDir, "slot$n.json")
    fun slotFilled(n: Int) = slotFile(n).exists()
    fun saveSlot(n: Int) { slotFile(n).writeText(com.fm1.workbench.core.PatternJson.write(pattern)); toast("Pattern saved to slot $n"); touched() }
    fun loadSlot(n: Int) {
        val p = loadPatternFile(slotFile(n)) ?: return toast("Slot $n is empty")
        seq.pattern = p; activeTrack = 0; syncTempo(); touched(); toast("Loaded slot $n")
    }
    var chainOn by mutableStateOf(false)
    var chainSlots by mutableStateOf(listOf<Int>())
    var chainPos by mutableIntStateOf(0); private set
    private fun nextInChain(): Pattern? {
        if (!chainOn || chainSlots.isEmpty()) return null
        val next = (seq.chainPosition + 1) % chainSlots.size
        val p = loadPatternFile(slotFile(chainSlots[next])) ?: return null
        main.post { chainPos = next }
        return p
    }
    fun exportPattern(): File = File(getApplication<Application>().getExternalFilesDir(null), "fm1-pattern-${System.currentTimeMillis()}.json")
        .apply { writeText(com.fm1.workbench.core.PatternJson.write(pattern)) }
    fun importPattern(text: String, name: String) {
        runCatching { com.fm1.workbench.core.PatternJson.parse(text) }
            .onSuccess { seq.pattern = it; activeTrack = 0; syncTempo(); touched(); toast("Imported $name") }
            .onFailure { toast("Not a pattern file: ${it.message}") }
    }
    private fun syncTempo() { looper.bpm = pattern.bpm; audioLooper.bpm = pattern.bpm }
    private var lastBusy = false
    fun touchIfBusyChanged() { val b = busy; if (b != lastBusy) { lastBusy = b; touched() } }
    fun toast(s: String) { message = s }

    // ---------------------------------------------------------------- background playback
    /** Run the foreground service (screen-off playback, wakelock) while anything is playing or recording. */
    private suspend fun keepAliveWhilePlaying() {
        var idleFor = 0
        var on = false
        var micOn = false
        while (true) {
            delay(500)
            val busy = seq.playing || player.playing || looper.state in setOf(Looper.State.PLAYING, Looper.State.RECORDING, Looper.State.OVERDUBBING) ||
                audioLooper.state in setOf(AudioLooper.State.RECORDING, AudioLooper.State.PLAYING, AudioLooper.State.OVERDUBBING) || speechPlayer.playing || play.running || grains.running
            idleFor = if (busy) 0 else idleFor + 1
            val mic = audioLooper.state != AudioLooper.State.EMPTY && audioLooper.state != AudioLooper.State.STOPPED
            // (re)start with the microphone type when the audio looper becomes active: Android silences background
            // capture unless the foreground service includes it
            if (busy && (!on || mic != micOn)) { startService(mic); on = true; micOn = mic }
            else if (on && idleFor >= 4) { getApplication<Application>().stopService(Intent(getApplication(), PlaybackService::class.java)); on = false; micOn = false }
        }
    }

    /** Call from user actions (Play/Record) while the app is visible: Android only grants a foreground service
     *  microphone access when it is started from the foreground, and the audio looper needs that to keep recording
     *  with the screen off. The polling loop above is only a fallback (media playback without microphone). */
    fun ensureBackgroundService() {
        val mic = audioLooper.state != AudioLooper.State.EMPTY && audioLooper.state != AudioLooper.State.STOPPED
        startService(mic)
    }

    val busy: Boolean get() = seq.playing || player.playing || looper.state in setOf(Looper.State.PLAYING, Looper.State.RECORDING, Looper.State.OVERDUBBING) ||
        audioLooper.state in setOf(AudioLooper.State.RECORDING, AudioLooper.State.PLAYING, AudioLooper.State.OVERDUBBING) || speechPlayer.playing || play.running || grains.running

    fun audioRecord() { audioLooper.bpm = pattern.bpm; audioLooper.record(); ensureBackgroundService(); touched() }
    fun audioPlay() { audioLooper.play(); ensureBackgroundService(); touched() }
    fun looperRecord() { looper.record(); ensureBackgroundService(); touched() }
    fun looperPlay() { looper.play(); ensureBackgroundService(); touched() }

    private fun startService(mic: Boolean) {
        PlaybackService.onStop = { main.post { stopAll() } }
        val i = Intent(getApplication(), PlaybackService::class.java).putExtra(PlaybackService.EXTRA_MIC, mic)
        runCatching { ContextCompat.startForegroundService(getApplication(), i) }
    }

    /** Stop every source before clearing the Engine: otherwise a latched arp/cloud can immediately queue new notes.
     *  Notification Stop, output changes and disposal all use this same cleanup while the old output is selected. */
    private fun stopPlayback(emergency: Boolean) {
        synchronized(engine) {
            play.reset(); val restore = grains.reset(restoreVoice = false); cloud.clear()
            seq.stop(); player.stop(); looper.stop(); audioLooper.stop(); speechPlayer.stop()
            if (emergency) engine.panic() else engine.silence()
            if (midi.usingSoft) midi.soft.reset()
            if (restore) engine.setVoice(edit, opMask = Dx7.opMaskValue(opOn))
        }
        touched()
    }
    fun stopAll() = stopPlayback(emergency = false)

    // ---------------------------------------------------------------- output, firmware, volume (persisted)
    private val prefs = app.getSharedPreferences("fm1", android.content.Context.MODE_PRIVATE)
    var output by mutableStateOf(runCatching { Fm1Midi.Output.valueOf(prefs.getString("output", "AUTO")!!) }.getOrDefault(Fm1Midi.Output.AUTO)); private set
    var firmware by mutableStateOf(prefs.getString("firmware", "stock")!!); private set
    var volume by mutableIntStateOf(prefs.getInt("volume", 100)); private set
    fun setOutputMode(o: Fm1Midi.Output) {
        stopAll(); output = o; midi.output = o; prefs.edit().putString("output", o.name).apply(); applyFmx()
        sendEdit()                            // a new FM output needs the voice; a hardware VA/8-Bit output ignores it
    }

    // FMX: several Software FM-1 engines in stereo or in a room (core/Fmx.kt, core/FmxRoom.kt), as many as this device
    // renders. The settings, and the engines' own voices, are kept while another output is in use.
    var fmx by mutableStateOf(loadFmx()); private set
    /** What this device can play ([Fmx.plan]), or null until it has been measured. */
    var fmxPlan by mutableStateOf<Fmx.Plan?>(null); private set
    /** Each engine's own voice name, or null: it follows the editor. */
    var fmxVoices by mutableStateOf(List<String?>(Fmx.MAX) { null }); private set
    private fun csv(key: String, n: Int, def: (Int) -> Int): List<Int> {
        val v = prefs.getString(key, null)?.split(',')?.mapNotNull { it.trim().toIntOrNull() } ?: emptyList()
        return List(n) { v.getOrNull(it) ?: def(it) }
    }
    private fun loadFmx(): Fmx.Config {
        val count = prefs.getInt("fmx.count", 2).coerceIn(1, Fmx.MAX)       // 1: all a slow device fits (Fmx.plan)
        val splits = Fmx.defaultSplits(count)
        return Fmx.Config(mode = runCatching { Fmx.Mode.valueOf(prefs.getString("fmx.mode", "UNISON")!!) }.getOrDefault(Fmx.Mode.UNISON),
            auto = prefs.getBoolean("fmx.auto", true), count = count,
            spread = prefs.getInt("fmx.spread", 100).coerceIn(0, 100) / 100.0, detune = prefs.getInt("fmx.detune", 8).coerceIn(0, 100),
            octaves = csv("fmx.octaves", Fmx.MAX) { 0 }.map { it.coerceIn(-3, 3) },
            levels = csv("fmx.levels", Fmx.MAX) { 100 }.map { it.coerceIn(0, 100) / 100.0 },
            splits = csv("fmx.splits", Fmx.MAX) { splits[it] }.map { it.coerceIn(0, 127) },
            room = runCatching { roomFrom(JSONObject(prefs.getString("fmx.room", null)!!)) }.getOrElse { FmxRoom.Room(pos = FmxRoom.arrange(FmxRoom.Room(), FmxRoom.Arrange.ARC, count)) })
    }
    // The room as JSON (the web app's fm1.fmx room has the same fields).
    private fun roomJson(r: FmxRoom.Room) = JSONObject().put("on", r.on).put("w", r.w).put("d", r.d).put("refl", r.refl).put("damp", r.damp)
        .put("order", r.order).put("mics", r.mics.name).put("spin", r.spin)
        .put("march", JSONObject().put("mode", r.march.mode.name).put("speed", r.march.speed).put("reach", r.march.reach))
        .put("listener", JSONArray().put(r.listener.x).put(r.listener.y))
        .put("pos", JSONArray().apply { r.pos.forEach { put(JSONArray().put(it.x).put(it.y)) } })
        .put("layout", r.layout?.name ?: "custom").put("n", r.n)
    private fun roomFrom(o: JSONObject): FmxRoom.Room {
        val d = FmxRoom.Room()
        fun pt(a: JSONArray?, def: FmxRoom.Pt) = if (a == null || a.length() < 2) def else FmxRoom.Pt(a.optDouble(0, def.x), a.optDouble(1, def.y))
        val m = o.optJSONObject("march")
        val pos = o.optJSONArray("pos")
        return FmxRoom.Room(on = o.optBoolean("on", false), w = o.optDouble("w", d.w), d = o.optDouble("d", d.d), refl = o.optDouble("refl", d.refl),
            damp = o.optDouble("damp", d.damp), order = o.optInt("order", d.order),
            mics = runCatching { FmxRoom.Mics.valueOf(o.optString("mics")) }.getOrDefault(d.mics), spin = o.optDouble("spin", 0.0),
            march = FmxRoom.Marching(runCatching { FmxRoom.March.valueOf(m?.optString("mode") ?: "") }.getOrDefault(FmxRoom.March.OFF),
                m?.optDouble("speed", 1.5) ?: 1.5, m?.optDouble("reach", 50.0) ?: 50.0),
            listener = pt(o.optJSONArray("listener"), d.listener), pos = List(Fmx.MAX) { pt(pos?.optJSONArray(it), d.pos[it]) },
            layout = runCatching { FmxRoom.Arrange.valueOf(o.optString("layout")) }.getOrNull(), n = o.optInt("n", 0)).sanitized()
    }
    private fun saveFmx(c: Fmx.Config) {
        prefs.edit().putString("fmx.mode", c.mode.name).putBoolean("fmx.auto", c.auto).putInt("fmx.count", c.count)
            .putInt("fmx.spread", Math.round(c.spread * 100).toInt()).putInt("fmx.detune", c.detune)
            .putString("fmx.octaves", c.octaves.joinToString(",")).putString("fmx.levels", c.levels.joinToString(",") { Math.round(it * 100).toString() })
            .putString("fmx.splits", c.splits.joinToString(",")).putString("fmx.room", roomJson(c.room).toString()).apply()
    }
    /** The engines' own voices, stored as "name|mask|155 values". */
    private fun loadFmxVoices() {
        for (e in 1 until Fmx.MAX) {
            val parts = prefs.getString("fmx.voice.$e", null)?.split('|') ?: continue
            val vced = parts.getOrNull(2)?.split(',')?.mapNotNull { it.toIntOrNull() } ?: continue
            if (vced.size != 155 || vced.any { it !in 0..127 }) continue
            midi.soft.setOwn(e, Fmx.Voice(parts[0], vced.toIntArray(), parts[1].toIntOrNull()?.and(63) ?: 63))
        }
        fmxVoices = List(Fmx.MAX) { midi.soft.own[it]?.name }
    }
    fun updateFmx(c: Fmx.Config) {
        fmx = if (!c.auto && c.count != fmx.count) c.copy(splits = Fmx.defaultSplits(c.count)) else c
        saveFmx(fmx); applyFmx()
    }
    /** Give engine [e] the editor's voice (the editor and the library go on working on A), or with [follow] the editor's
     *  voice again. */
    fun setFmxVoice(e: Int, follow: Boolean = false, voice: Fmx.Voice? = null, quiet: Boolean = false) {
        val v = if (follow) null else voice ?: Fmx.Voice(Dx7.name(edit).trim().ifEmpty { "voice" }, edit.copyOf(155), Dx7.opMaskValue(opOn))
        midi.soft.setOwn(e, v)
        prefs.edit().apply { if (v == null) remove("fmx.voice.$e") else putString("fmx.voice.$e", "${v.name.replace('|', ' ')}|${v.mask}|${v.vced.joinToString(",")}") }.apply()
        fmxVoices = List(Fmx.MAX) { midi.soft.own[it]?.name }
        if (v == null && output == Fm1Midi.Output.FMX) { engine.forgetDevice(); sendEdit() }
        if (!quiet) toast(if (v == null) "FMX: engine ${Fmx.NAMES[e]} follows the editor" else "FMX: engine ${Fmx.NAMES[e]} plays ${v.name}")
    }

    // ---- the room (Stage: Room) ----
    /** The room's full screen (FmxRoomScreen.kt) is open. */
    var roomOpen by mutableStateOf(false)
    /** New room settings (everything kept in range and inside). */
    fun updateRoom(r: FmxRoom.Room) { fmx = fmx.copy(room = r.sanitized()); saveFmx(fmx); applyFmx() }
    /** Put the engines in an arrangement (Scatter is scattered once: a new count does not scatter them again). */
    fun arrangeRoom(how: FmxRoom.Arrange) {
        val r = fmx.room
        midi.soft.mix.resetTurn()
        updateRoom(r.copy(pos = FmxRoom.arrange(r, how, fmx.count, fmx.spread), layout = how.takeIf { it != FmxRoom.Arrange.SCATTER }, n = fmx.count))
    }
    /** Move engine [e] (or with -1 the microphones) to where it is seen at (x, y): a hand-made arrangement from then on.
     *  On a march only the microphones move, across the street; while it spins, the turn is undone. */
    fun moveInRoom(e: Int, x: Double, y: Double) {
        val r = fmx.room
        if (e < 0) { updateRoom(r.copy(listener = FmxRoom.Pt(if (r.marching) r.listener.x else x, y))); return }
        if (r.marching) return
        val a = -roomPhase(); val c = FmxRoom.centre(r.pos, fmx.count)
        val (ux, uy) = if (a == 0.0) x to y else (c.x + Math.cos(a) * (x - c.x) - Math.sin(a) * (y - c.y)) to (c.y + Math.sin(a) * (x - c.x) + Math.cos(a) * (y - c.y))
        updateRoom(r.copy(pos = r.pos.toMutableList().also { it[e] = FmxRoom.Pt(ux, uy) }, layout = null))
    }
    /** Spin: stopped, the engines stay where the turn has taken them. */
    fun setSpin(spin: Double) {
        val r = fmx.room
        if (spin == 0.0 && r.spin != 0.0) {
            val turn = roomPhase()
            val at = List(Fmx.MAX) { e -> if (e < fmx.count) FmxRoom.place(r, e, fmx.count, turn).let { FmxRoom.Pt(it[0], it[1]) } else r.pos[e] }
            midi.soft.mix.resetTurn()
            updateRoom(r.copy(spin = 0.0, pos = at, layout = null)); return
        }
        updateRoom(r.copy(spin = spin))
    }
    /** March from the far end of the street; the default stage (Arc) marches as a band, any other formation as it is. */
    fun setMarch(mode: FmxRoom.March) {
        var r = fmx.room
        if (!r.marching && mode != FmxRoom.March.OFF && r.layout == FmxRoom.Arrange.ARC)
            r = r.copy(pos = FmxRoom.arrange(r, FmxRoom.Arrange.BAND, fmx.count, fmx.spread), layout = FmxRoom.Arrange.BAND, n = fmx.count)
        updateRoom(r.copy(march = r.march.copy(mode = mode)))
        midi.soft.mix.restartMarch()
    }
    fun restartMarch() = midi.soft.mix.restartMarch()
    /** How far the room has turned (radians) and marched (m), as the audio thread has it now. */
    fun roomPhase() = midi.soft.mix.space?.phase ?: 0.0
    fun roomTravelled() = midi.soft.mix.space?.travelled ?: 0.0

    /** Time the engine on this device again. */
    fun measureFmx() {
        viewModelScope.launch {
            withContext(Dispatchers.Default) { midi.soft.measure() }
            applyFmx(); fmxPlan?.let { toast(if (it.max > 1) "FMX: up to ${it.max} engines on this device, ${it.notes} notes at once"
                else "FMX: not even two engines fit on this device; FMX plays one, ${it.notes} notes at once") }
        }
    }
    /** Push the FMX settings to the audio output. When they change which engines follow the editor, the editor's voice is
     *  sent again: the Engine only sends what differs from what it last sent. [resend] is false at start-up, before there
     *  is an editor voice: new engines start out with engine A's anyway. The device is measured first if it has not been. */
    private fun applyFmx(resend: Boolean = true) {
        val on = output == Fm1Midi.Output.FMX
        val bench = midi.soft.bench
        if (on && bench == null) { viewModelScope.launch { withContext(Dispatchers.Default) { midi.soft.measure() }; applyFmx(resend) }; return }
        val plan = bench?.let { Fmx.plan(it, midi.soft.sr, Runtime.getRuntime().availableProcessors(), if (fmx.auto) 0 else fmx.count, FmxRoom.roomPaths(fmx.room)) }
        fmxPlan = plan
        if (plan != null && plan.engines != fmx.count) { fmx = fmx.copy(count = plan.engines, splits = Fmx.defaultSplits(plan.engines)); saveFmx(fmx) }
        // engines in an arrangement are arranged again for a new count
        val r = fmx.room
        if (r.layout != null && r.n != fmx.count) { fmx = fmx.copy(room = r.copy(pos = FmxRoom.arrange(r, r.layout, fmx.count, fmx.spread), n = fmx.count)); saveFmx(fmx) }
        if (midi.soft.configure(if (on) fmx else null, plan) && resend) { engine.forgetDevice(); sendEdit() }
    }
    fun setFirmwareMode(fw: String) {
        firmware = fw; engine.firmware = fw; engine.forgetDevice(); midi.soft.mix.profile(fw)
        prefs.edit().putString("firmware", fw).apply()
        touched()                                          // the unit's engine is not known any more: FM
        toast(if (fw == "va") "FM-1+VA: voice changes send CC 76/78 (LFO), Volume sends CC 7" else "Firmware: M-VAVE")
    }
    /** Master volume: CC 7 on the key channel (FM-1+VA firmware, and the Software FM-1 in that profile). */
    fun setMasterVolume(v: Int) { volume = v; prefs.edit().putInt("volume", v).apply(); if (firmware == "va") engine.send(intArrayOf(0xB0 or engine.ch, 7, v)) }
    private fun applySettings() {
        midi.output = output
        engine.firmware = firmware
        midi.soft.mix.profile(firmware)
        loadFmxVoices()
    }

    // ---------------------------------------------------------------- speech
    var speech: Speech? by mutableStateOf(null); private set
    var speechLoading by mutableStateOf(false); private set
    var speechText by mutableStateOf("Hello world. I am a synthesizer, made of sine waves. Can you hear me?")
    var speechOpts by mutableStateOf(Speech.Opts(diph = "sweep", diphEdge = 0.15))      // diphthongs as one gliding note
    var speechCharacter by mutableStateOf("natural")
    var speechSource by mutableStateOf("text")                           // "text" or "rec"
    var speechResult by mutableStateOf<Speech.Result?>(null); private set
    var speechRecInfo by mutableStateOf<String?>(null); private set
    var speechRecording by mutableStateOf(false); private set
    private var recFrames: List<Speech.Frame>? = null
    val speechPlayer = SpeechPlayer(engine, midi.clock).also { it.onEnded = { main.post { touched() } } }

    fun loadSpeech() {
        if (speech != null || speechLoading) return
        speechLoading = true
        viewModelScope.launch {
            speech = withContext(Dispatchers.IO) { runCatching { Assets.speech(getApplication()) }.onFailure { toast("Speech data: ${it.message}") }.getOrNull() }
            speechLoading = false
            speechBuild()
        }
    }

    /** Build the plan for the current text or recording and options; returns the MIDI events. */
    fun speechBuild(): List<Speech.Ev> {
        val sp = speech ?: return emptyList()
        // the character preset goes on top of the sliders; "follow" only means something for a recording
        val o = sp.character(speechCharacter, speechOpts.let { if (speechSource == "text" && it.tone == "follow") it.copy(tone = "grammar") else it })
        val r = if (speechSource == "rec") {
            val fr = recFrames ?: return emptyList()
            sp.framesFromRecording(fr, if (o.tone == "flat") "flat" else "follow", o.speed)
        } else sp.speak(speechText, o)
        speechResult = r
        return sp.toEvents(sp.plan(r.frames, r.emax, o), engine.ch, fx = o.fx, fxCh = 1, sync = o.sync)
    }

    fun speak() {
        if (speechPlayer.playing) { speechPlayer.stop(); touched(); return }
        val ev = speechBuild()
        if (ev.isEmpty()) return toast(if (speech == null) "Speech data is still loading" else "Nothing to say")
        seq.stop(); player.stop()
        speechPlayer.play(ev); ensureBackgroundService(); touched()
    }

    @android.annotation.SuppressLint("MissingPermission")          // the Speech screen asks for RECORD_AUDIO first
    fun speechRecordToggle() {
        if (speechRecording) { speechRecording = false; return }
        speechRecording = true
        speechRecInfo = "Recording… (tap again to stop, 10 s max)"
        viewModelScope.launch(Dispatchers.Default) {
            val sr = 16000
            val min = AudioRecord.getMinBufferSize(sr, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_FLOAT)
            val rec = AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, sr, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_FLOAT, maxOf(min, 4096 * 4))
            val data = FloatArray(sr * 10); var n = 0
            rec.startRecording()
            while (speechRecording && n < data.size) {
                val k = rec.read(data, n, minOf(1024, data.size - n), AudioRecord.READ_BLOCKING)
                if (k <= 0) break
                n += k
            }
            rec.stop(); rec.release()
            main.post { speechRecording = false; speechRecInfo = "Analysing…" }
            val fr = speech?.analyse(data.copyOf(n), sr)
            main.post {
                recFrames = fr; speechSource = "rec"
                speechRecInfo = "Microphone: %.1f s".format(n / sr.toDouble())
                if (speechOpts.tone == "grammar") speechOpts = speechOpts.copy(tone = "follow")
                speechBuild(); touched()
            }
        }
    }

    /** Render with the Software FM-1 and save as a WAV in Music/FM-1 (MediaStore). */
    fun speechSaveWav() {
        val ev = speechBuild()
        if (ev.isEmpty()) return
        val label = if (speechSource == "text") speechText.take(32).replace(Regex("\\W+"), "_") else "recording"
        viewModelScope.launch(Dispatchers.Default) {
            val sr = 44100
            val synth = Fm1Synth(sr).apply { profile = firmware }
            for (e in ev) synth.queue(e.b, Math.round(e.t / 1000 * sr))
            val n = ((ev.last().t / 1000 + 0.4) * sr).toInt()
            val out = FloatArray(n); val blk = FloatArray(256)
            var f = 0
            while (f < n) { synth.render(blk, f.toLong()); blk.copyInto(out, f, 0, minOf(256, n - f)); f += 256 }
            val peak = maxOf(1e-9f, out.maxOf { kotlin.math.abs(it) })
            val wav = ByteBuffer.allocate(44 + n * 2).order(ByteOrder.LITTLE_ENDIAN)
            wav.put("RIFF".toByteArray()).putInt(36 + n * 2).put("WAVEfmt ".toByteArray()).putInt(16).putShort(1).putShort(1)
                .putInt(sr).putInt(sr * 2).putShort(2).putShort(16).put("data".toByteArray()).putInt(n * 2)
            for (x in out) wav.putShort((x / peak * 0.9f * 32767).toInt().toShort())
            val name = "${label}_fm1.wav"
            val ok = runCatching {
                val cv = ContentValues().apply {
                    put(MediaStore.Audio.Media.DISPLAY_NAME, name); put(MediaStore.Audio.Media.MIME_TYPE, "audio/wav")
                    put(MediaStore.Audio.Media.RELATIVE_PATH, "Music/FM-1")
                }
                val res = getApplication<Application>().contentResolver
                val uri = res.insert(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, cv)!!
                res.openOutputStream(uri)!!.use { it.write(wav.array()) }
            }.isSuccess
            main.post { toast(if (ok) "Saved Music/FM-1/$name" else "Could not save the WAV") }
        }
    }
    init { applySettings() }             // after the settings properties above exist


    // ---------------------------------------------------------------- FM-1 keys
    // The unit already sounds them; the looper records them with the loaded voice.
    private fun onFm1Key(on: Boolean, note: Int, vel: Int) {
        if (on) looper.noteOn(note, vel, engine.dev?.copyOf(155), echo = true) else looper.noteOff(note)
    }

    // ---------------------------------------------------------------- drums
    fun hitPad(ti: Int, vel: Int = 110) {
        val tr = pattern.tracks.getOrNull(ti) ?: return
        val v = tr.voices.firstOrNull() ?: return
        seq.hitPad(ti, vel)
        looper.noteOn(tr.note, vel, v.effective())
        viewModelScope.launch { delay(tr.gate.toLong()); looper.noteOff(tr.note) }   // pads are momentary
    }

    fun toggleStep(ti: Int, i: Int) {
        val st = pattern.tracks.getOrNull(ti)?.steps?.getOrNull(i) ?: return
        st.on = !st.on; touched()
    }

    fun togglePlay() {
        if (seq.playing) seq.stop() else {
            if (chainOn && chainSlots.isNotEmpty()) { loadPatternFile(slotFile(chainSlots[0]))?.let { seq.pattern = it }; chainPos = 0 }
            seq.start(); ensureBackgroundService()
        }
        touched()
    }

    fun setBpm(b: Int) { pattern.bpm = b.coerceIn(30, 300); looper.bpm = pattern.bpm; audioLooper.bpm = pattern.bpm; touched() }

    /** Put a kit's voices on the tracks (match by name, then role, else append); steps are kept. */
    fun applyKit(kit: Kit) {
        val used = HashSet<Int>()
        for (kt in kit.tracks) {
            var ti = pattern.tracks.indices.firstOrNull { it !in used && pattern.tracks[it].name.equals(kt.name, true) } ?: -1
            if (ti < 0) ti = pattern.tracks.indices.firstOrNull { it !in used && pattern.tracks[it].role == kt.role } ?: -1
            if (ti < 0) { pattern.tracks += Track(kt.name, kt.role, kt.note); ti = pattern.tracks.size - 1 }
            used += ti
            pattern.tracks[ti].apply {
                name = kt.name; role = kt.role; note = kt.note; gate = kt.gate; mode = "fixed"
                voices.clear(); voices += TrackVoice(kt.voice.name, kt.voice.vced.copyOf(), kt.voice.macros.toMutableMap(), kt.voice.measured)
            }
        }
        kitName = kit.name; touched()
    }

    fun addVoiceToTrack(v: LibVoice, ti: Int = activeTrack) {
        val tr = pattern.tracks.getOrNull(ti) ?: return
        if (tr.voices.size >= 8) { toast("A track holds up to 8 voices"); return }
        tr.voices += TrackVoice(v.name, v.vced.copyOf()); touched(); toast("Added ${v.name} to ${tr.name}")
    }

    fun audition(vced: IntArray, note: Int = 60, ms: Long = 450) {
        engine.hit(vced, note, 110, midi.clock() + 5, ms.toDouble(), withName = true, melodic = vced === edit)
        looper.noteOn(note, 110, vced)
        viewModelScope.launch { delay(ms); looper.noteOff(note) }
    }

    fun panic() = stopPlayback(emergency = true)

    // ---------------------------------------------------------------- play aids (core/Play.kt): what the editor's keys play
    /** The editor's keyboard is one octave and a C: eight white keys. */
    val KEY_WHITES = 8
    /** Its octave: its lowest C is where the white keys start a scale. */
    var keyOctave by mutableIntStateOf(4)
    var playCfg by mutableStateOf(loadPlay()); private set
    /** The keys go through this: scale, chords, strum, the arpeggiator. It runs at the drums' tempo and, while they play,
     *  on their beat. Every note it starts is told to the looper, which records the notes as they sound. */
    val play = Play.Player(engine, midi.clock, { seq.tempo() }, { 12 * (keyOctave + 1) }, KEY_WHITES, { seq.grid() }).also { p ->
        p.onStart = { n, v, t, gate -> if (gate == null) looper.noteOn(n, v, edit.copyOf()) else looper.noteAt(n, v, edit.copyOf(), t, gate) }
        p.onEnd = { n -> looper.noteOff(n) }
        p.set(playCfg)
    }
    private fun loadPlay(): Play.Config = runCatching {
        val j = JSONObject(prefs.getString("play", null)!!); val d = Play.Config()
        Play.clean(Play.Config(j.optString("lock", d.lock), j.optInt("root", d.root), j.optString("scale", d.scale), j.optString("chord", d.chord),
            j.optInt("strum", d.strum), j.optString("strumDir", d.strumDir), j.optBoolean("arp", d.arp), j.optString("mode", d.mode), j.optInt("oct", d.oct),
            j.optString("rate", d.rate), j.optInt("gate", d.gate), j.optInt("swing", d.swing), j.optBoolean("latch", d.latch)))
    }.getOrDefault(Play.Config())
    fun updatePlay(c: Play.Config) {
        val k = Play.clean(c)
        playCfg = k; play.set(k)
        if (k.arp && grainCfg.on) updateGrains(grainCfg.copy(on = false))          // one or the other
        prefs.edit().putString("play", JSONObject().apply {
            put("lock", k.lock); put("root", k.root); put("scale", k.scale); put("chord", k.chord); put("strum", k.strum); put("strumDir", k.strumDir)
            put("arp", k.arp); put("mode", k.mode); put("oct", k.oct); put("rate", k.rate); put("gate", k.gate); put("swing", k.swing); put("latch", k.latch)
        }.toString()).apply()
    }

    // ---------------------------------------------------------------- Grains (core/Grains.kt): the keys held as a cloud of short notes
    /** A cloud is switched on by hand, each time: its settings are kept, not that it was on. */
    var grainCfg by mutableStateOf(loadGrains()); private set
    val grains = Grains.Player(engine, midi.clock, { edit }, { Dx7.opMaskValue(opOn) }).also { it.set(grainCfg) }
    private val cloud = HashMap<Int, List<Int>>()          // key -> the notes it put in the cloud
    private fun loadGrains(): Grains.Config = runCatching {
        val j = JSONObject(prefs.getString("grains", null)!!); val d = Grains.Config()
        Grains.clean(Grains.Config(false, j.optInt("density", d.density), j.optInt("length", d.length), j.optInt("jitter", d.jitter), j.optInt("scatter", d.scatter),
            j.optInt("octaves", d.octaves), j.optInt("timbre", d.timbre), j.optInt("soften", d.soften)))
    }.getOrDefault(Grains.Config())
    fun updateGrains(c: Grains.Config) {
        val k = Grains.clean(c)
        grainCfg = k; grains.set(k)
        prefs.edit().putString("grains", JSONObject().apply {
            put("density", k.density); put("length", k.length); put("jitter", k.jitter); put("scatter", k.scatter); put("octaves", k.octaves); put("timbre", k.timbre); put("soften", k.soften)
        }.toString()).apply()
        if (!k.on) cloud.clear() else if (playCfg.arp) updatePlay(playCfg.copy(arp = false))
    }
    /** A key of the editor's keyboard: through the play aids, or (Grains on) the notes they give into the cloud. */
    fun keyDown(key: Int, vel: Int = 100) {
        if (!grainCfg.on) { play.down(key, vel); return }
        val ns = Play.notes(playCfg, key, 12 * (keyOctave + 1), KEY_WHITES)
        cloud.remove(key)?.forEach { grains.up(it, key) }
        cloud[key] = ns; ns.forEach { grains.down(it, vel, key) }
    }
    fun keyUp(key: Int) { val ns = cloud.remove(key); if (ns != null) ns.forEach { grains.up(it, key) } else play.up(key) }

    // ---------------------------------------------------------------- kalimba (core/Kalimba.kt): a voice maker in the editor
    var kalimba by mutableStateOf(loadKalimba()); private set
    private fun loadKalimba(): Kalimba.Options = runCatching {
        val j = JSONObject(prefs.getString("kalimba", null)!!); val d = Kalimba.Options()
        Kalimba.clean(Kalimba.Options(j.optString("material", d.material), j.optInt("hardness", d.hardness), j.optInt("decay", d.decay), j.optInt("tone", d.tone),
            j.optInt("beat", d.beat), j.optInt("buzz", d.buzz), j.optString("release", d.release)))
    }.getOrDefault(Kalimba.Options())
    /** Put the kalimba in the editor. */
    fun makeKalimba() { pushUndo(); setEdit(Kalimba.voice(kalimba), keepTarget = true); audition(edit) }
    /** Change a setting. While the editor's voice is the kalimba, it is reshaped. */
    fun updateKalimba(o: Kalimba.Options) {
        val k = Kalimba.clean(o)
        kalimba = k
        prefs.edit().putString("kalimba", JSONObject().apply {
            put("material", k.material); put("hardness", k.hardness); put("decay", k.decay); put("tone", k.tone); put("beat", k.beat); put("buzz", k.buzz); put("release", k.release)
        }.toString()).apply()
        if (Kalimba.made(edit)) setEdit(Kalimba.voice(k), keepTarget = true)
    }
    /** The editor's keys as a kalimba's tines, or as they were. */
    fun toggleTineKeys() = updatePlay(playCfg.copy(lock = if (playCfg.lock == "tine") "off" else "tine"))

    // ---------------------------------------------------------------- organ (core/Organ.kt): a voice maker in the editor
    var organ by mutableStateOf(loadOrgan()); private set
    /** The drawbars that one FM-1 leaves silent (it has six operators), for the screen. */
    var organSilent by mutableStateOf(listOf<Int>()); private set
    private fun loadOrgan(): Organ.Options = runCatching {
        val j = JSONObject(prefs.getString("organ", null)!!)
        Organ.clean(Organ.Options(j.optString("bars", "888000000"), j.optString("perc", "off"), j.optInt("vib", 0)))
    }.getOrDefault(Organ.Options())
    private fun applyOrgan() {
        // With FMX as the output, a second engine takes the drawbars over six: FMX becomes two layered engines (when this
        // device fits two).
        val fmxOut = output == Fm1Midi.Output.FMX
        val made = Organ.voices(organ, if (fmxOut && (fmxPlan?.max ?: 2) > 1) 2 else 1)
        organSilent = made.silent
        setEdit(made.voices[0], keepTarget = true)
        if (!fmxOut) return
        val upper = made.voices.getOrNull(1)
        if (upper != null) {
            if (fmx.mode != Fmx.Mode.LAYER || fmx.auto || fmx.count != 2) updateFmx(fmx.copy(mode = Fmx.Mode.LAYER, auto = false, count = 2))
            setFmxVoice(1, voice = Fmx.Voice("ORG UPPER", upper.copyOf(155), 63), quiet = true)
        } else if (fmxVoices[1]?.startsWith("ORG ") == true) setFmxVoice(1, follow = true, quiet = true)
    }
    /** Put the organ in the editor. */
    fun makeOrgan() { pushUndo(); applyOrgan(); audition(edit) }
    /** Change a setting. While the editor's voice is the organ, it is reshaped. */
    fun updateOrgan(o: Organ.Options) {
        val k = Organ.clean(o)
        organ = k
        prefs.edit().putString("organ", JSONObject().apply { put("bars", k.digits); put("perc", k.perc); put("vib", k.vib) }.toString()).apply()
        if (Organ.made(edit)) applyOrgan() else organSilent = Organ.plan(k).silent
    }

    // ---------------------------------------------------------------- track tools (core/PatGen.kt), on the active track
    private var toolUndo: Pair<Track, List<com.fm1.workbench.core.Step>>? = null
    val canUndoTool get() = revision.let { toolUndo != null }
    private fun tool(what: String, make: (Track) -> List<com.fm1.workbench.core.Step>) {
        val tr = pattern.tracks.getOrNull(activeTrack) ?: return
        toolUndo = tr to tr.steps.map { it.copy() }
        make(tr).forEachIndexed { i, s -> if (i < tr.steps.size) tr.steps[i] = s }
        toast("$what: ${tr.name}"); touched()
    }
    private fun dice() = PatGen.rng(kotlin.random.Random.nextLong(0, 4294967296L))
    /** An acid line into the active track: notes of [scale] (an id of Play.SCALES) above the track's note. */
    fun acidLine(scale: String = "pentam", density: Int = 70) = tool("Acid line") { tr ->
        PatGen.acid(tr.len, Play.SCALES.first { it.first == scale }.third, density = density, rand = dice()) + tr.steps.drop(tr.len).map { it.copy() }
    }
    fun diceTrack(amount: Int = 25) = tool("Dice") { tr -> PatGen.dice(tr.steps.toList(), tr.len, amount, dice()) }
    fun reverseTrack() = tool("Turned round") { tr -> PatGen.reverse(tr.steps.toList(), tr.len) }
    fun shiftTrack(by: Int) = tool(if (by < 0) "A step earlier" else "A step later") { tr -> PatGen.shift(tr.steps.toList(), tr.len, by) }
    fun undoTool() {
        val (tr, steps) = toolUndo ?: return
        steps.forEachIndexed { i, s -> tr.steps[i] = s }
        toolUndo = null; touched()
    }

    // ---------------------------------------------------------------- MIDI clock and FM-1+VA's knobs
    init { seq.setSync(prefs.getString("sync", "off")!!) }
    val sync get() = revision.let { seq.sync }
    fun setSync(mode: String) { seq.setSync(mode); prefs.edit().putString("sync", seq.sync).apply(); touched() }
    /** FM-1+VA's knob controllers (Engine.knob), by the laws measured on the unit. Feedback, algorithm and brightness
     *  are written to the voice the unit holds, so the editor's voice follows them. The envelope's four are not the
     *  voice's: they belong to an envelope of FM-1+VA's own, which stays on until a preset is selected on the unit. */
    var knobs by mutableStateOf(mapOf(73 to 0, 75 to 0, 70 to 127, 72 to 0)); private set
    val envOn get() = revision.let { engine.envOn }
    private fun levels() = IntArray(6) { edit[Dx7.paramIndex(it + 1, "OL")] }
    /** Where a knob's slider stands: the envelope's as they were last put, the voice's three as the voice has them. */
    fun knobValue(cc: Int): Int = revision.let {
        when (cc) {
            71 -> knobs[71]?.takeIf { v -> Math.round(v * 7 / 127.0).toInt() == edit[Dx7.FB] } ?: Math.round(edit[Dx7.FB] * 127 / 7.0).toInt()
            74 -> { val mean = Dx7.brightMean(edit[Dx7.ALG], levels()) ?: 0
                knobs[74]?.takeIf { v -> Dx7.brightLevel(v) == mean } ?: Math.round(mean * 127 / 99.0).toInt() }
            58 -> edit[Dx7.ALG] shl 2
            else -> knobs[cc] ?: 0
        }
    }
    fun knob(cc: Int, v: Int) {
        if (engine.unit != "fm" && cc != 70 && cc != 72 && cc != 73 && cc != 75) return      // there 74 and 71 are the filter's: the panel has them
        if (!engine.knob(cc, v)) return
        knobs = knobs + (cc to v)
        when (cc) {
            71 -> edit[Dx7.FB] = Math.round(v * 7 / 127.0).toInt()
            58 -> edit[Dx7.ALG] = v shr 2
            74 -> Dx7.brighten(edit[Dx7.ALG], levels(), v).forEachIndexed { i, l -> edit[Dx7.paramIndex(i + 1, "OL")] = l }
        }
        touched()
    }
    /** FM-1+VA's envelope goes with the preset, and the presets it comes with have none: preset 1 is selected on the
     *  unit, which puts its stored voice and effects there too, and the editor's voice is sent again after it. */
    fun envelopeOff() = storedPreset()
    private fun storedPreset() {
        engine.program(0)
        knobs = knobs + mapOf(73 to 0, 75 to 0, 70 to 127, 72 to 0)
        viewModelScope.launch { delay(80); sendEdit() }           // the unit is busy for 45 ms after a program change
        touched()
    }

    // ---------------------------------------------------------------- the unit's engine (core/UnitEngine.kt): FM-1+VA's Virtual Analog and 8-Bit
    /** The engine the unit's working preset was put on from here: "fm", "va" or "8bit". */
    val unit get() = revision.let { engine.unit }
    /** A Virtual Analog preset's settings, as the panel has them. */
    var vaSet by mutableStateOf(loadVa()); private set
    /** The LFO's three on the unit (CC 76 speed, 77 pitch, 78 delay), 0 to 99. */
    var vaLfo by mutableStateOf(mapOf(76 to 35, 77 to 0, 78 to 0)); private set
    private fun loadVa(): Map<String, Int> = runCatching {
        val j = JSONObject(prefs.getString("va", null)!!)
        UnitEngine.vaClean(UnitEngine.VA.filter { j.has(it.id) }.associate { it.id to j.getInt(it.id) })
    }.getOrDefault(UnitEngine.vaDefaults())
    private fun lfoValue(x: Int) = Math.round(x * 127 / 99.0).toInt()
    private fun vaSendAll(t: Double) {
        UnitEngine.vaAll(vaSet).forEachIndexed { i, (c, v) -> engine.send(intArrayOf(0xB0 or engine.ch, c, v), t + i * 2) }
        vaLfo.entries.forEachIndexed { i, (c, x) -> engine.send(intArrayOf(0xB0 or engine.ch, c, lfoValue(x)), t + 40 + i * 2) }
    }
    /** Every setting of the panel, to the unit again. */
    fun vaSendAll() { if (engine.unit == "va") vaSendAll(midi.clock() + 5) }
    fun setVa(id: String, x: Int) {
        vaSet = UnitEngine.vaClean(vaSet + (id to x))
        prefs.edit().putString("va", JSONObject(vaSet).toString()).apply()
        if (engine.unit == "va") engine.send(intArrayOf(0xB0 or engine.ch, UnitEngine.va(id).cc, UnitEngine.vaValue(id, vaSet.getValue(id))))
    }
    fun setVaLfo(cc: Int, x: Int) {
        vaLfo = vaLfo + (cc to x.coerceIn(0, 99))
        if (engine.unit == "va") engine.send(intArrayOf(0xB0 or engine.ch, cc, lfoValue(vaLfo.getValue(cc))))
    }
    /** Virtual Analog and 8-Bit: the unit's working preset erased to a plain one on that engine, by its own buttons'
     *  controllers. Nothing is stored on the unit (its SAVE button has no controller). FM: preset 1 is selected again,
     *  which is the stored one, and the editor's voice is sent after it. To the unit only. */
    fun setUnit(e: String) {
        if (e == "fm") { if (engine.unit != "fm") { storedPreset(); toast("Preset 1 selected on the unit again: its stored preset, then the editor's voice") }; return }
        if (firmware != "va") return toast("The other engines are FM-1+VA's (Version 96 and later): choose it under Firmware")
        if (midi.usingSoft) return toast("The Software FM-1 has the FM engine only: Virtual Analog and 8-Bit are on the unit")
        if (!engine.connected) return toast("No FM-1 is connected: Virtual Analog and 8-Bit are on the unit")
        if (!engine.setUnit(e)) return
        if (e == "va") vaSendAll(midi.clock() + UnitEngine.eraseMs(e) + 60)
        touched()
        toast("The unit's working preset erased to a plain ${UnitEngine.ENGINES.first { it.first == e }.second} one (not stored)")
    }
    /** The editor's keys on a part of an 8-Bit preset. */
    fun chipPart(id: String) { keyOctave = UnitEngine.PARTS.first { it.id == id }.octave; touched() }
    /** FM-1+VA's 8-Bit engine: its twelve drums are on twelve keys, and they are the unit's own, so a track only has to
     *  play its key. Twelve tracks, named as the unit names its drums; the steps of the tracks there are kept. Each has
     *  a silent voice, which is what the Software FM-1 plays: the kit is the unit's. */
    fun chipKit() {
        val silent = Dx7.initVoice("8-BIT").also { for (n in 1..6) it[Dx7.paramIndex(n, "OL")] = 0 }
        synchronized(engine) {
            val was = pattern.tracks.toList()
            val made = UnitEngine.drumTracks().mapIndexed { i, (name, key) ->
                val old = was.getOrNull(i)
                Track(name, "perc", key, old?.len ?: 16, 60, "fixed", old?.mute ?: false, old?.solo ?: false, old?.ratPitch ?: 0, -1,
                    mutableListOf(TrackVoice("8-BIT", silent.copyOf())), old?.steps ?: Array(com.fm1.workbench.core.MAX_STEPS) { com.fm1.workbench.core.Step() })
            }
            pattern.tracks.clear(); pattern.tracks += made
        }
        activeTrack = activeTrack.coerceAtMost(pattern.tracks.size - 1); toolUndo = null
        kitName = "8-Bit kit"; touched()
        toast("8-Bit kit: twelve tracks on the keys F0 to E1." + if (engine.unit == "8bit") "" else " Switch the unit's engine to 8-Bit in the Editor to hear it.")
    }

    // ---------------------------------------------------------------- Additive (core/Additive.kt): a voice maker in the editor, and its stack
    /** [source]: a wave of [Additive.WAVES], or "file" for the recording last analysed. [voices]: how many a note is struck with. */
    data class AdditiveSet(val source: String = "saw", val voices: Int = 2, val release: String = "ring")
    var additive by mutableStateOf(loadAdditive()); private set
    /** The partials of the recording last analysed, or null. */
    var additiveHeard by mutableStateOf<Additive.Analysis?>(null); private set
    var additiveRecording by mutableStateOf(false); private set
    private var adStack: List<IntArray>? = null           // the voices made last; the first is the editor's for as long as it stays
    /** How many voices a note of the keys is struck with now. */
    val stackSize get() = revision.let { engine.layers?.size ?: 1 }
    private fun loadAdditive(): AdditiveSet = runCatching {
        val j = JSONObject(prefs.getString("additive", null)!!); val d = AdditiveSet()
        AdditiveSet(j.optString("source", d.source).takeIf { s -> Additive.WAVES.any { it.id == s } } ?: d.source, j.optInt("voices", d.voices).coerceIn(1, Additive.MAX_VOICES),
            if (j.optString("release") == "damp") "damp" else "ring")
    }.getOrDefault(AdditiveSet())
    /** The stack is the voices made last, the first of them as the editor has it now; any other voice ends it. */
    private fun syncStack() {
        val s = adStack
        if (s != null && Additive.made(edit)) engine.layers = if (s.size > 1) listOf(edit) + s.drop(1) else null
        else { engine.layers = null; if (!Additive.made(edit)) adStack = null }
    }
    /** The editor's voice has a new name: a stack goes with a voice made here, by its name. */
    fun renamed() { syncStack(); touched() }
    private fun applyAdditive(play: Boolean) {
        val a = additive; val heard = additiveHeard.takeIf { a.source == "file" }
        val an = heard ?: Additive.recipe(a.source, a.voices * Additive.PER_VOICE)
        val vs = Additive.voices(an, a.voices, if (firmware == "va") 0.9 else 2.8, (if (heard != null) heard.name ?: "REC" else a.source.uppercase()).take(4), a.release)
        if (vs.isEmpty()) return toast("Additive: no partial to make a voice of")
        adStack = vs
        setEdit(vs[0], keepTarget = true)
        if (play) audition(edit)
    }
    /** Put the sound in the editor: its first voice, and the others in the stack. */
    fun makeAdditive() { pushUndo(); applyAdditive(true) }
    /** Change a setting. While the editor's voice is one made here, it is made again. */
    fun updateAdditive(a: AdditiveSet) {
        val k = a.copy(source = if (a.source == "file" && additiveHeard == null || a.source != "file" && Additive.WAVES.none { it.id == a.source }) "saw" else a.source,
            voices = a.voices.coerceIn(1, Additive.MAX_VOICES), release = if (a.release == "damp") "damp" else "ring")
        additive = k
        prefs.edit().putString("additive", JSONObject().apply { put("source", k.source); put("voices", k.voices); put("release", k.release) }.toString()).apply()
        if (Additive.made(edit)) applyAdditive(false)
    }
    /** A recording of one note as the source: its strongest partials are found, and each one's level followed
     *  through the note (the first eight seconds). The voice goes into the editor. */
    fun additiveFrom(samples: FloatArray, sr: Int, name: String) {
        viewModelScope.launch {
            val found = withContext(Dispatchers.Default) {
                runCatching { Additive.analyse(if (samples.size > sr * 8) samples.copyOf(sr * 8) else samples, sr, Additive.MAX_VOICES * Additive.PER_VOICE) }
            }
            val an = found.getOrElse { return@launch toast("Additive: $name could not be used (${it.message})") }
            val tag = name.substringBeforeLast('.').uppercase().filter { it in 'A'..'Z' || it in '0'..'9' }.take(4).ifEmpty { "REC" }
            additiveHeard = Additive.Analysis(an.f0, an.partials, tag)
            pushUndo(); updateAdditive(additive.copy(source = "file"))
            if (!Additive.made(edit) || adStack == null) applyAdditive(true) else audition(edit)
            toast("Additive: $name, a note at %.1f Hz, %d partials".format(java.util.Locale.US, an.f0 ?: 0.0, an.partials.size))
        }
    }
    /** A WAV file of one note. */
    fun additiveWav(bytes: ByteArray, name: String) {
        val (x, sr) = runCatching { Wav.mono(bytes) }.getOrElse { return toast("Additive: $name could not be read (${it.message})") }
        additiveFrom(x, sr, name)
    }
    /** One note from the microphone: start, then stop (six seconds at most). */
    @android.annotation.SuppressLint("MissingPermission")          // the Additive card asks for RECORD_AUDIO first
    fun additiveRecordToggle() {
        if (additiveRecording) { additiveRecording = false; return }
        additiveRecording = true
        viewModelScope.launch(Dispatchers.Default) {
            val sr = 44100
            val min = AudioRecord.getMinBufferSize(sr, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_FLOAT)
            val data = FloatArray(sr * 6); var n = 0
            val ok = runCatching {
                val rec = AudioRecord(MediaRecorder.AudioSource.UNPROCESSED, sr, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_FLOAT, maxOf(min, 4096 * 4))
                rec.startRecording()
                while (additiveRecording && n < data.size) {
                    val k = rec.read(data, n, minOf(1024, data.size - n), AudioRecord.READ_BLOCKING)
                    if (k <= 0) break
                    n += k
                }
                rec.stop(); rec.release()
            }.isSuccess
            main.post {
                additiveRecording = false
                if (ok && n > 0) additiveFrom(data.copyOf(n), sr, "MIC") else toast("Additive: the microphone could not be used")
            }
        }
    }

    // ---------------------------------------------------------------- editor
    var edit: IntArray = Dx7.initVoice()
        private set(v) { field = v; syncStack() }             // an Additive stack follows the editor's voice, or ends with it
    var opOn = BooleanArray(6) { true }; private set
    private val undoStack = ArrayDeque<IntArray>()
    var morphA: IntArray? = null; var morphB: IntArray? = null
    /** Where "Save to …" in the editor writes back (a drum-track voice), or null. */
    var editTarget by mutableStateOf<Pair<String, (IntArray) -> Unit>?>(null)

    fun pushUndo() { undoStack.addLast(edit.copyOf()); if (undoStack.size > 50) undoStack.removeFirst() }
    fun undo() { undoStack.removeLastOrNull()?.let { edit = it; sendEdit() } }
    val canUndo get() = undoStack.isNotEmpty()

    /** Replace the editor voice and load it into the FM-1 (all parameters, via diffs). */
    fun setEdit(v: IntArray, target: Pair<String, (IntArray) -> Unit>? = null, keepTarget: Boolean = false) {
        edit = Dx7.clamp(v); opOn = BooleanArray(6) { true }
        if (!keepTarget) editTarget = target
        sendEdit()
    }

    fun sendEdit() { engine.setVoice(edit, opMask = com.fm1.workbench.core.Dx7.opMaskValue(opOn), withName = true); touched() }

    /** Live single-parameter edit (goes to the FM-1 right away; applies to the next note). */
    fun setParam(i: Int, value: Int) {
        val v = value.coerceIn(0, Dx7.maxOf(i))
        if (edit[i] == v) return
        edit[i] = v; engine.setParam(i, v); touched()
    }

    fun toggleOp(n: Int) { pushUndo(); opOn[n - 1] = !opOn[n - 1]; engine.setParam(155, Dx7.opMaskValue(opOn)); touched() }

    fun randomize(style: String) { pushUndo(); setEdit(VoiceGen.random(style), keepTarget = true); audition(edit) }
    fun mutate(amount: Int) { pushUndo(); setEdit(VoiceGen.mutate(edit, amount), keepTarget = true); audition(edit) }
    fun morph(t: Float) {
        val a = morphA ?: return; val b = morphB ?: return
        edit = VoiceGen.morph(a, b, t.toDouble()); engine.setVoice(edit, opMask = Dx7.opMaskValue(opOn)); touched()
    }

    fun editTrackVoice(tr: Track, v: TrackVoice) {
        setEdit(v.effective(), "${tr.name} · ${v.name}" to { vced: IntArray ->
            v.vced = vced.copyOf(); v.macros.clear(); v.name = Dx7.name(vced).trim(); touched()
        })
    }

    fun saveEditToTarget() { editTarget?.second?.invoke(edit.copyOf()); toast("Saved to ${editTarget?.first}"); editTarget = null }

    // ---------------------------------------------------------------- my patches (persistent)
    private fun loadMine(): List<LibVoice> = runCatching {
        val arr = JSONArray(myFile.readText())
        List(arr.length()) { i ->
            val o = arr.getJSONObject(i)
            val vv = o.getJSONArray("vced")
            LibVoice(-1 - i, o.getString("name"), "My patches", o.optJSONArray("tags")?.let { t -> List(t.length()) { t.getString(it) } } ?: emptyList(),
                null, Dx7.clamp(IntArray(155) { vv.getInt(it) }))
        }
    }.getOrDefault(emptyList())

    fun saveEditToMine() {
        val name = Dx7.name(edit).trim().ifEmpty { "MY PATCH" }
        val list = myVoices + LibVoice(-1 - myVoices.size, name, "My patches", emptyList(), null, edit.copyOf())
        myVoices = list
        viewModelScope.launch(Dispatchers.IO) {
            myFile.writeText(JSONArray(list.map { v -> JSONObject().put("name", v.name).put("tags", JSONArray(v.tags)).put("vced", JSONArray(v.vced.toList())) }).toString())
        }
        toast("Saved \"$name\" to My patches")
    }

    fun exportEditSyx(): File {
        val bytes = Dx7.vcedSysex(edit).map { it.toByte() }.toByteArray()
        val f = File(getApplication<Application>().getExternalFilesDir(null), Dx7.name(edit).trim().replace(Regex("[^A-Za-z0-9_-]+"), "_") + ".syx")
        f.writeBytes(bytes); return f
    }

    // ---------------------------------------------------------------- player
    fun loadMidi(bytes: ByteArray, name: String) {
        runCatching { player.load(bytes, name) }.onSuccess { touched(); toast("Loaded $name: ${player.song!!.notes.size} notes") }
            .onFailure { toast("$name: ${it.message}") }
    }

    fun loadDemo() = loadMidi(getApplication<Application>().assets.open("demo.mid").readBytes(), "demo.mid")

    fun togglePlayer() {
        if (player.playing) player.stop() else { seq.stop(); player.start(); ensureBackgroundService() }
        touched()
    }

    override fun onCleared() {
        debug.unregister(getApplication()); stopAll(); looper.clear(); audioLooper.release(); midi.release()
        getApplication<Application>().stopService(Intent(getApplication(), PlaybackService::class.java))
    }
}
