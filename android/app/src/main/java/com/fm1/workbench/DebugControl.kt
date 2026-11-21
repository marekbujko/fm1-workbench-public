package com.fm1.workbench

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ApplicationInfo
import android.os.Handler
import android.os.Looper
import android.util.Log
import java.io.File

/**
 * Debug-build-only remote control for hardware tests over adb (UI taps by coordinate are too fragile):
 *   adb shell am broadcast -a com.fm1.workbench.DEBUG -p com.fm1.workbench --es cmd "looper_rec"
 * Results and state go to logcat tag FM1CTL. Not registered in release builds.
 */
class DebugControl(private val vm: AppModel) {
    private val main = Handler(Looper.getMainLooper())

    private val receiver = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) {
            val cmd = i.getStringExtra("cmd") ?: return
            main.post { Log.i(TAG, "$cmd -> " + runCatching { run(c, cmd.trim().split(" ")) }.getOrElse { "error: $it" }) }
        }
    }

    private fun state(): String {
        val lp = vm.looper; val al = vm.audioLooper
        return "midi=${vm.status} seq=${vm.seq.playing} looper=${lp.state}/${"%.2f".format(lp.lengthMs / 1000)}s/${lp.layers}L" +
            " player=${vm.player.playing}/${"%.1f".format(vm.player.position() / 1000)}s audio=${al.state}/${"%.2f".format(al.lengthMs / 1000)}s in=${al.inputName} sent=${vm.engine.paramsSent}p/${vm.engine.switches}sw"
    }

    private fun run(c: Context, a: List<String>): String {
        val lp = vm.looper; val al = vm.audioLooper
        when (a[0]) {
            "status" -> {}
            "output" -> vm.setOutputMode(com.fm1.workbench.midi.Fm1Midi.Output.valueOf(a[1].uppercase()))
            "firmware" -> vm.setFirmwareMode(a[1])
            "speech_load" -> vm.loadSpeech()
            "speak" -> { if (a.size > 1) vm.speechText = a.drop(1).joinToString(" "); vm.speechSource = "text"; vm.speak() }
            "soft_bench" -> {                        // ms to render 1 s of audio with N voices (real time needs < 1000)
                val n = a.getOrNull(1)?.toInt() ?: 4
                val s = com.fm1.workbench.core.Fm1Synth(vm.midi.soft.sr)
                for (k in 0 until n) s.queue(intArrayOf(0x90, 48 + k * 3, 100), 0)
                val blk = FloatArray(256); val t0 = System.nanoTime(); var f = 0L
                while (f < vm.midi.soft.sr) { s.render(blk, f); f += 256 }
                return "soft_bench $n voices @${vm.midi.soft.sr} Hz: ${(System.nanoTime() - t0) / 1_000_000} ms per second of audio"
            }
            "speech_status" -> return "speech=${vm.speech != null} playing=${vm.speechPlayer.playing} ${vm.speechPlayer.progress} frames=${vm.speechResult?.frames?.size} " +
                "notes=${vm.speechResult?.notes?.size} soft=${vm.midi.usingSoft} softVoices=${if (vm.midi.usingSoft) vm.midi.soft.synth.activeVoices else -1}"
            "seq_play" -> if (!vm.seq.playing) vm.togglePlay()
            "foreground" -> return "app visible: " + (vm.revision >= 0)
            "seq_stop" -> if (vm.seq.playing) vm.togglePlay()
            "bpm" -> vm.setBpm(a[1].toInt())
            "kit" -> vm.kits.firstOrNull { it.name.equals(a.drop(1).joinToString(" "), true) }?.let(vm::applyKit) ?: return "no such kit"
            "pad" -> vm.hitPad(a[1].toInt(), a.getOrNull(2)?.toInt() ?: 110)
            "looper_rec" -> vm.looperRecord()
            "looper_play" -> vm.looperPlay()
            "looper_stop" -> lp.stop()
            "looper_undo" -> lp.undo()
            "looper_clear" -> lp.clear()
            "looper_quantize" -> lp.quantize = a[1] == "on"
            "audio_rec" -> vm.audioRecord()
            "audio_play" -> vm.audioPlay()
            "audio_stop" -> al.stop()
            "audio_clear" -> al.clear()
            "audio_save" -> return "saved " + al.exportWav(File(c.getExternalFilesDir(null), a.getOrElse(1) { "debug" } + ".wav")).absolutePath
            "player_demo" -> vm.loadDemo()
            "player_play" -> { if (!vm.player.playing) vm.togglePlayer() }
            "player_stop" -> { if (vm.player.playing) vm.togglePlayer() }
            "player_voice" -> {                     // player_voice <ch 1-16> <library name>
                val name = a.drop(2).joinToString(" ")
                val v = (vm.myVoices + vm.library).firstOrNull { it.name.equals(name, true) } ?: return "no voice '$name'"
                vm.player.chans[a[1].toInt() - 1]?.let { it.voice = v.vced.copyOf(); it.voiceName = v.name; it.kit = false } ?: return "no channel"
            }
            "player_tempo" -> vm.player.tempoPct = a[1].toInt()
            "edit_random" -> vm.randomize(a.getOrElse(1) { "any" })
            "edit_param" -> vm.setParam(a[1].toInt(), a[2].toInt())
            "panic" -> vm.panic()
            // FMX room: room on|off, room_open [off], arrange band, march lr|rl|both|off [speed m/s], spin <rpm>,
            // mics ortf|ab|xy|mono, note <key> [ms], room_status
            "room" -> vm.updateRoom(vm.fmx.room.copy(on = a[1] == "on"))
            "room_open" -> vm.roomOpen = a.getOrNull(1) != "off"
            "arrange" -> vm.arrangeRoom(com.fm1.workbench.core.FmxRoom.Arrange.valueOf(a[1].uppercase()))
            "march" -> {
                a.getOrNull(2)?.toDoubleOrNull()?.let { v -> vm.updateRoom(vm.fmx.room.copy(march = vm.fmx.room.march.copy(speed = v))) }
                vm.setMarch(com.fm1.workbench.core.FmxRoom.March.valueOf(a[1].uppercase()))
            }
            "spin" -> vm.setSpin(a[1].toDouble() / 60)
            "mics" -> vm.updateRoom(vm.fmx.room.copy(mics = com.fm1.workbench.core.FmxRoom.Mics.valueOf(a[1].uppercase())))
            "note" -> {
                val k = a[1].toInt(); val ch = vm.engine.ch
                vm.engine.send(intArrayOf(0x90 or ch, k, 100))
                main.postDelayed({ vm.engine.send(intArrayOf(0x80 or ch, k, 0)) }, a.getOrNull(2)?.toLong() ?: 2000L)
            }
            "room_status" -> {
                val r = vm.fmx.room; val sp = vm.midi.soft.mix.space
                return "room=${r.on} mics=${r.mics} order=${r.order} spin=${r.spin} march=${r.march} layout=${r.layout} fmx=${vm.output} " +
                    "plan=${vm.fmxPlan} paths=${com.fm1.workbench.core.FmxRoom.roomPaths(r)} space=${sp != null} " +
                    "phase=${"%.2f".format(vm.roomPhase())} travelled=${"%.1f".format(vm.roomTravelled())} voices=${vm.midi.soft.mix.voices()} open=${vm.roomOpen}"
            }
            // Play aids: play lock=white root=9 scale=minor chord=triad arp=true mode=up oct=2 rate=1/16 latch=true ...,
            // key <note> [off] (a key of the editor's keyboard, through the play aids), kalimba (its voice into the editor), play_status
            "play" -> {
                var c = vm.playCfg
                for (kv in a.drop(1)) {
                    val (k, v) = kv.split("=", limit = 2)
                    c = when (k) {
                        "lock" -> c.copy(lock = v); "root" -> c.copy(root = v.toInt()); "scale" -> c.copy(scale = v); "chord" -> c.copy(chord = v)
                        "strum" -> c.copy(strum = v.toInt()); "strumDir" -> c.copy(strumDir = v); "arp" -> c.copy(arp = v.toBoolean()); "mode" -> c.copy(mode = v)
                        "oct" -> c.copy(oct = v.toInt()); "rate" -> c.copy(rate = v); "gate" -> c.copy(gate = v.toInt()); "swing" -> c.copy(swing = v.toInt())
                        "latch" -> c.copy(latch = v.toBoolean()); else -> return "no play setting '$k'"
                    }
                }
                vm.updatePlay(c)
                return "play=${vm.playCfg}"
            }
            "key" -> if (a.getOrNull(2) == "off") vm.keyUp(a[1].toInt()) else vm.keyDown(a[1].toInt(), 100)
            // unit fm|va|8bit, va <id> <value> | va all, chip_part <id>, chip_kit, additive [source] [voices] [ring|damp],
            // additive_wav <file in the app's external files>, grains on|off [density=30 length=24 ...], expansion_status
            "unit" -> { vm.setUnit(a[1]); return expansion() }
            "va" -> { if (a[1] == "all") vm.vaSendAll() else vm.setVa(a[1], a[2].toInt()); return "va=${vm.vaSet} " + expansion() }
            "chip_part" -> { vm.chipPart(a[1]); return expansion() }
            "chip_kit" -> { vm.chipKit(); return "tracks=" + vm.pattern.tracks.joinToString(",") { "${it.name}:${it.note}" } + " kit=" + vm.kitName }
            "additive" -> {
                vm.updateAdditive(vm.additive.copy(source = a.getOrNull(1) ?: vm.additive.source, voices = a.getOrNull(2)?.toInt() ?: vm.additive.voices, release = a.getOrNull(3) ?: vm.additive.release))
                vm.makeAdditive(); return expansion()
            }
            "additive_wav" -> { vm.additiveWav(File(c.getExternalFilesDir(null), a[1]).readBytes(), a[1]); return "analysing ${a[1]}" }
            "grains" -> {
                var g = vm.grainCfg.copy(on = a[1] == "on")
                for (kv in a.drop(2)) {
                    val (k, v) = kv.split("=", limit = 2)
                    g = when (k) {
                        "density" -> g.copy(density = v.toInt()); "length" -> g.copy(length = v.toInt()); "jitter" -> g.copy(jitter = v.toInt()); "scatter" -> g.copy(scatter = v.toInt())
                        "octaves" -> g.copy(octaves = v.toInt()); "timbre" -> g.copy(timbre = v.toInt()); "soften" -> g.copy(soften = v.toInt()); else -> return "no grains setting '$k'"
                    }
                }
                vm.updateGrains(g); return expansion()
            }
            "expansion_status" -> return expansion()
            "kalimba" -> { vm.makeKalimba(); return "edit=" + com.fm1.workbench.core.Dx7.name(vm.edit) }
            // organ [bars] (its voice into the editor), acid / dice / reverse / shift <n> / tool_undo (the active track),
            // sync off|play|always|follow, clock <status> (a clock message, as if it came in), knob <cc> <value>
            "organ" -> { a.getOrNull(1)?.let { vm.updateOrgan(com.fm1.workbench.core.Organ.Options(it, vm.organ.perc, vm.organ.vib)) }; vm.makeOrgan(); return "edit=" + com.fm1.workbench.core.Dx7.name(vm.edit) + " silent=" + vm.organSilent + " fmxB=" + vm.fmxVoices[1] }
            "acid" -> { vm.acidLine(a.getOrElse(1) { "pentam" }); return "steps=" + vm.pattern.tracks[vm.activeTrack].let { tr -> tr.steps.take(tr.len).joinToString("") { s -> if (s.on) (if (s.acc) "A" else if (s.slide) "s" else "x") else "." } } }
            "dice" -> vm.diceTrack(a.getOrNull(1)?.toInt() ?: 25)
            "reverse" -> vm.reverseTrack()
            "shift" -> vm.shiftTrack(a[1].toInt())
            "tool_undo" -> vm.undoTool()
            "sync" -> { vm.setSync(a[1]); return "sync=" + vm.sync }
            "clock" -> { vm.seq.clockIn(a[1].removePrefix("0x").toInt(16), vm.midi.clock()); return "playing=${vm.seq.playing} tempo=${"%.1f".format(vm.seq.tempo())}" }
            // knob <cc> <value>; env_off (FM-1+VA's envelope off: preset 1 selected on the unit, the voice sent again)
            "knob", "env_off" -> {
                if (a[0] == "knob") vm.knob(a[1].toInt(), a[2].toInt()) else vm.envelopeOff()
                val d = com.fm1.workbench.core.Dx7
                return "fb=${vm.edit[d.FB]} alg=${vm.edit[d.ALG] + 1} levels=${(1..6).map { vm.edit[d.paramIndex(it, "OL")] }} envOn=${vm.envOn} knobs=${vm.knobs}" +
                    " soft=${if (vm.midi.usingSoft) vm.midi.soft.synth.envelope.toList() else null}"
            }
            "play_status" -> return "play=${vm.playCfg} running=${vm.play.running} chord=${vm.play.state.chord.map { it.notes }} " +
                "softVoices=${if (vm.midi.usingSoft) vm.midi.soft.synth.activeVoices else -1}"
            else -> return "unknown command"
        }
        return state()
    }

    private fun expansion(): String {
        val d = com.fm1.workbench.core.Dx7
        return "unit=${vm.unit} octave=${vm.keyOctave} edit=${d.name(vm.edit)} alg=${vm.edit[d.ALG] + 1} stack=${vm.stackSize} additive=${vm.additive} heard=${vm.additiveHeard?.let { "${it.name}/${it.partials.size}" }} " +
            "grains=${vm.grainCfg} cloud=${vm.grains.running} arp=${vm.playCfg.arp} soft=${vm.midi.usingSoft} softVoices=${if (vm.midi.usingSoft) vm.midi.soft.synth.activeVoices else -1} sent=${vm.engine.paramsSent}p"
    }

    fun register(ctx: Context) {
        if (ctx.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE == 0) return
        ctx.registerReceiver(receiver, IntentFilter(ACTION), Context.RECEIVER_EXPORTED)
        Log.i(TAG, "debug control ready: " + state())
    }

    fun unregister(ctx: Context) = runCatching { ctx.unregisterReceiver(receiver) }

    companion object {
        const val TAG = "FM1CTL"
        const val ACTION = "com.fm1.workbench.DEBUG"
    }
}
