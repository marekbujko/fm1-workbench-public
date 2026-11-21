package com.fm1.workbench

import android.Manifest
import android.content.pm.PackageManager
import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.lifecycle.viewmodel.compose.viewModel
import com.fm1.workbench.audio.AudioLooper
import com.fm1.workbench.core.DrumMacros
import com.fm1.workbench.core.Fmx
import com.fm1.workbench.core.Looper
import com.fm1.workbench.data.Assets
import java.io.File

internal val Accent = Color(0xFFF0A23B)
internal val Accent2 = Color(0xFF5CC8C2)
internal val Panel = Color(0xFF1A1D23)
internal val Panel2 = Color(0xFF22262E)
internal val Dim = Color(0xFF8B93A1)

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Screen-off playback is handled by PlaybackService; its notification needs this permission on Android 13+.
        if (android.os.Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
        setContent {
            MaterialTheme(colorScheme = darkColorScheme(primary = Accent, secondary = Accent2, background = Color(0xFF111317), surface = Panel)) {
                Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) { App(viewModel()) }
            }
        }
    }
}

@Composable
fun App(vm: AppModel) {
    var tab by rememberSaveable { mutableIntStateOf(0) }
    val snack = remember { SnackbarHostState() }
    // Keep the screen awake while something plays with the app in front (power button still turns it off; playback
    // then continues in PlaybackService).
    val activity = LocalContext.current as? ComponentActivity
    val busy = vm.revision.let { vm.busy }
    LaunchedEffect(Unit) { while (true) { kotlinx.coroutines.delay(500); vm.touchIfBusyChanged() } }
    LaunchedEffect(busy) {
        if (busy) activity?.window?.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        else activity?.window?.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    }
    LaunchedEffect(vm.message) { vm.message?.let { snack.showSnackbar(it); vm.message = null } }
    if (vm.roomOpen) FmxRoomDialog(vm) { vm.roomOpen = false }
    Scaffold(
        snackbarHost = { SnackbarHost(snack) },
        topBar = {
            Row(Modifier.fillMaxWidth().background(Panel).statusBarsPadding().padding(horizontal = 12.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("◆ FM-1", fontWeight = FontWeight.Bold, color = Accent)
                val ok = vm.status != null
                Text(if (ok) vm.status!! else "FM-1 not connected (USB-C)", color = if (ok) Color(0xFF46A758) else Color(0xFFE5484D),
                    fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                if (!ok || vm.midi.usingSoft) TextButton(onClick = { vm.midi.scan() }) { Text("Scan") }
                SettingsMenu(vm)
                OutlinedButton(onClick = vm::panic) { Text("Panic") }
            }
        },
        bottomBar = {
            NavigationBar(containerColor = Panel) {
                listOf("🥁" to "Drums", "⟳" to "Looper", "✎" to "Editor", "▶" to "Player", "🗣" to "Speech", "☰" to "Library").forEachIndexed { i, (ic, label) ->
                    NavigationBarItem(selected = tab == i, onClick = { tab = i }, icon = { Text(ic, fontSize = 20.sp) }, label = { Text(label) })
                }
            }
        },
    ) { pad ->
        Box(Modifier.padding(pad).fillMaxSize()) {
            val toEditor = { tab = 2 }
            when (tab) { 0 -> DrumsScreen(vm, toEditor); 1 -> LooperScreen(vm); 2 -> EditorScreen(vm); 3 -> PlayerScreen(vm); 4 -> SpeechScreen(vm); else -> LibraryScreen(vm, toEditor) }
        }
    }
}

/** FMX (core/Fmx.kt), in the settings menu while it is the output: mode, how many engines (what this device renders, or
 *  fewer), the stage (stereo, or the room, which opens full screen: FmxRoomScreen.kt), spread and detune, and one engine
 *  at a time: its own voice, octave, level and lowest key. */
@Composable
private fun FmxSettings(vm: AppModel, close: () -> Unit) {
    val c = vm.fmx
    val plan = vm.fmxPlan
    val label = Modifier.padding(horizontal = 12.dp)
    val wide = Modifier.width(220.dp).padding(horizontal = 12.dp)
    HorizontalDivider()
    Text("FMX", color = Dim, fontSize = 11.sp, modifier = label)
    for (m in Fmx.Mode.values()) {
        DropdownMenuItem(text = { Text((if (c.mode == m) "● " else "○ ") + m.label) }, onClick = { vm.updateFmx(c.copy(mode = m)) })
    }
    if (plan == null) Text("Measuring this device…", color = Dim, fontSize = 11.sp, modifier = label)
    else {
        Text(if (plan.max > 1) "This device: up to ${plan.max} engines. Playing ${plan.engines}, ${plan.notes} notes at once in all."
            else "This device: not even two engines fit, so FMX plays one, and every mode sounds as one Software FM-1" +
                (if (c.room.on) " (the room costs engines: without it, more may fit)" else "") + ". ${plan.notes} note${if (plan.notes > 1) "s" else ""} at once.",
            color = Dim, fontSize = 11.sp, modifier = wide)
        DropdownMenuItem(text = { Text((if (c.auto) "● " else "○ ") + "Engines: Auto (${plan.auto})") }, onClick = { vm.updateFmx(c.copy(auto = true)) })
        if (plan.max > 2) {
            Text((if (c.auto) "○ " else "● ") + "Engines: ${plan.engines}", fontSize = 13.sp, modifier = label)
            Slider(plan.engines.toFloat(), { vm.updateFmx(c.copy(auto = false, count = Math.round(it))) },
                valueRange = 2f..plan.max.toFloat(), steps = plan.max - 3, modifier = wide)
        }
        DropdownMenuItem(text = { Text("Measure again") }, onClick = { vm.measureFmx() })
    }
    Text("Stage", color = Dim, fontSize = 11.sp, modifier = label)
    DropdownMenuItem(text = { Text((if (!c.room.on) "● " else "○ ") + "Stereo: side by side") }, onClick = { vm.updateRoom(c.room.copy(on = false)) })
    DropdownMenuItem(text = { Text((if (c.room.on) "● " else "○ ") + "Room: move them about, spin, march") }, onClick = { vm.updateRoom(c.room.copy(on = true)) })
    if (c.room.on) DropdownMenuItem(text = { Text(if (c.room.marching) "Open the street…" else "Open the room…", color = Accent) },
        onClick = { close(); vm.roomOpen = true })
    else {
        Text("Spread: ${(c.spread * 100).toInt()}%", color = Dim, fontSize = 11.sp, modifier = label)
        Slider(c.spread.toFloat(), { vm.updateFmx(c.copy(spread = it.toDouble())) }, valueRange = 0f..1f, modifier = wide)
    }
    if (c.mode == Fmx.Mode.UNISON) {
        Text("Detune: ${c.detune} cents in all", color = Dim, fontSize = 11.sp, modifier = label)
        Slider(c.detune.toFloat(), { vm.updateFmx(c.copy(detune = it.toInt())) }, valueRange = 0f..50f, modifier = wide)
    }
    if (c.mode == Fmx.Mode.ROTATE) return
    var sel by remember { mutableIntStateOf(1) }
    val n = plan?.engines ?: c.count
    val e = sel.coerceIn(0, n - 1)
    Row(label, verticalAlignment = Alignment.CenterVertically) {
        TextButton(onClick = { sel = (e - 1 + n) % n }) { Text("◀") }
        val voice = when { c.mode.shared -> ""; e == 0 -> " · editor"; else -> " · " + (vm.fmxVoices[e] ?: "follows A") }
        Text("Engine ${Fmx.NAMES[e]}$voice", fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.widthIn(max = 150.dp))
        TextButton(onClick = { sel = (e + 1) % n }) { Text("▶") }
    }
    if (!c.mode.shared && e > 0) {
        DropdownMenuItem(text = { Text("${Fmx.NAMES[e]} = editor voice") }, onClick = { vm.setFmxVoice(e) })
        if (vm.fmxVoices[e] != null) DropdownMenuItem(text = { Text("${Fmx.NAMES[e]} follows A") }, onClick = { vm.setFmxVoice(e, follow = true) })
    }
    val oct = c.octaves[e]
    Text("Octave: ${if (oct > 0) "+" else ""}$oct", color = Dim, fontSize = 11.sp, modifier = label)
    Slider(oct.toFloat(), { vm.updateFmx(c.copy(octaves = c.octaves.toMutableList().also { l -> l[e] = Math.round(it) })) },
        valueRange = -3f..3f, steps = 5, modifier = wide)
    if (!c.mode.shared) {
        Text("Level: ${(c.levels[e] * 100).toInt()}%", color = Dim, fontSize = 11.sp, modifier = label)
        Slider(c.levels[e].toFloat(), { vm.updateFmx(c.copy(levels = c.levels.toMutableList().also { l -> l[e] = it.toDouble() })) },
            valueRange = 0f..1f, modifier = wide)
    }
    if (c.mode == Fmx.Mode.SPLIT && e > 0) {
        Text("From key ${noteName(c.splits[e])} (${c.splits[e]})", color = Dim, fontSize = 11.sp, modifier = label)
        Slider(c.splits[e].toFloat(), { vm.updateFmx(c.copy(splits = c.splits.toMutableList().also { l -> l[e] = Math.round(it) })) },
            valueRange = 0f..127f, modifier = wide)
    }
}

/** Output (FM-1 / Software FM-1 / FMX), firmware (M-VAVE / Baud Girl's FM-1+VA) and master volume (FM-1+VA, CC 7). */
@Composable
fun SettingsMenu(vm: AppModel) {
    var open by remember { mutableStateOf(false) }
    Box {
        TextButton(onClick = { open = true }) { Text("⚙", fontSize = 18.sp) }
        DropdownMenu(open, { open = false }) {
            Text("Output", color = Dim, fontSize = 11.sp, modifier = Modifier.padding(horizontal = 12.dp))
            for ((o, l) in listOf(com.fm1.workbench.midi.Fm1Midi.Output.AUTO to "Auto (FM-1 if connected)",
                    com.fm1.workbench.midi.Fm1Midi.Output.HARDWARE to "FM-1 only", com.fm1.workbench.midi.Fm1Midi.Output.SOFTWARE to "Software FM-1",
                    com.fm1.workbench.midi.Fm1Midi.Output.FMX to "FMX: several Software FM-1s")) {
                DropdownMenuItem(text = { Text((if (vm.output == o) "● " else "○ ") + l) }, onClick = { vm.setOutputMode(o) })
            }
            if (vm.output == com.fm1.workbench.midi.Fm1Midi.Output.FMX) FmxSettings(vm) { open = false }
            HorizontalDivider()
            Text("Firmware", color = Dim, fontSize = 11.sp, modifier = Modifier.padding(horizontal = 12.dp))
            for ((f, l) in listOf("stock" to "M-VAVE", "va" to "FM-1+VA (Baud Girl)")) {
                DropdownMenuItem(text = { Text((if (vm.firmware == f) "● " else "○ ") + l) }, onClick = { vm.setFirmwareMode(f) })
            }
            if (vm.firmware == "va") {
                HorizontalDivider()
                Text("Volume (CC 7): ${vm.volume}", color = Dim, fontSize = 11.sp, modifier = Modifier.padding(horizontal = 12.dp))
                Slider(vm.volume.toFloat(), { vm.setMasterVolume(it.toInt()) }, valueRange = 0f..127f, modifier = Modifier.width(220.dp).padding(horizontal = 12.dp))
                // FM-1+VA's knob controllers, as measured on the unit; the Software FM-1 does the same
                Text("Knobs. Brightness and feedback are written to the voice the unit holds, and the editor follows them.",
                    color = Dim, fontSize = 11.sp, modifier = Modifier.width(220.dp).padding(horizontal = 12.dp))
                val knobRow = @Composable { cc: Int, label: String ->
                    val v = vm.knobValue(cc)
                    Text(label, color = Dim, fontSize = 11.sp, modifier = Modifier.padding(horizontal = 12.dp))
                    Slider(v.toFloat(), { vm.knob(cc, it.toInt()) }, valueRange = 0f..127f, modifier = Modifier.width(220.dp).padding(horizontal = 12.dp))
                }
                if (vm.unit == "fm") {
                    knobRow(74, "Brightness (CC 74): modulators at ${com.fm1.workbench.core.Dx7.brightLevel(vm.knobValue(74))}")
                    knobRow(71, "Feedback (CC 71): ${Math.round(vm.knobValue(71) * 7 / 127.0)}")
                } else Text("The unit is on another engine: there these two are the filter's cutoff and resonance, in the Editor's panel.",
                    color = Dim, fontSize = 11.sp, modifier = Modifier.width(220.dp).padding(horizontal = 12.dp))
                Text("Envelope: ${if (vm.envOn) "on" else "off"}. FM-1+VA's own, over every voice: on from the first of its knobs until a preset is selected on the unit. " +
                    "On, a held note settles at 80 % at most and a voice's own longer release is cut to this one's.",
                    color = Dim, fontSize = 11.sp, modifier = Modifier.width(220.dp).padding(horizontal = 12.dp))
                val step = { cc: Int -> Math.round(vm.knobValue(cc) * 100 / 127.0).toInt() }
                val secs = { s: Double -> "%.2f s".format(java.util.Locale.US, s) }
                knobRow(73, "Attack (CC 73): ${secs(step(73) * 0.008)}")
                knobRow(75, "Decay (CC 75): ${secs(0.1 + step(75) * 0.008)}")
                knobRow(70, "Sustain (CC 70): ${Math.round(10 + step(70) * 0.7)} %")
                knobRow(72, "Release (CC 72): ${secs(0.1 + step(72) * 0.0192)}")
                DropdownMenuItem(text = { Text("Envelope off (selects preset 1 on the unit)") }, enabled = vm.envOn, onClick = { vm.envelopeOff() })
            }
        }
    }
}

// ---------------------------------------------------------------- Looper
@Composable
fun LooperScreen(vm: AppModel) {
    val ctx = LocalContext.current
    var lstate by remember { mutableStateOf(vm.looper.state) }
    var lpos by remember { mutableFloatStateOf(0f) }
    var astate by remember { mutableStateOf(vm.audioLooper.state) }
    var apos by remember { mutableFloatStateOf(0f) }
    var level by remember { mutableFloatStateOf(0f) }
    var tick by remember { mutableIntStateOf(0) }
    LaunchedEffect(Unit) {
        while (true) {
            withFrameMillis { }
            lstate = vm.looper.state; lpos = vm.looper.position().toFloat()
            astate = vm.audioLooper.state; apos = vm.audioLooper.position().toFloat(); level = vm.audioLooper.level
            tick++
        }
    }
    var hasMic by remember { mutableStateOf(ContextCompat.checkSelfPermission(ctx, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { hasMic = it }
    var exported by remember { mutableStateOf<String?>(null) }

    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        // MIDI looper
        Card(colors = CardDefaults.cardColors(containerColor = Panel)) {
            Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("MIDI looper", fontWeight = FontWeight.Bold, color = Accent)
                Text("Records notes from the FM-1's keys, the pads and library auditions — each with the voice it was played on — and replays them through the FM-1.",
                    fontSize = 12.sp, color = Dim)
                val lp = vm.looper
                Text("${lstate.name.lowercase()} · ${if (lp.lengthMs > 0) "%.2f s".format(lp.lengthMs / 1000) else "no loop"} · ${lp.layers} layer(s)",
                    fontFamily = FontFamily.Monospace)
                LinearProgressIndicator(progress = { lpos }, modifier = Modifier.fillMaxWidth().height(8.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.horizontalScroll(rememberScrollState())) {
                    Button(onClick = vm::looperRecord, colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFE5484D))) {
                        Text(when (lstate) { Looper.State.EMPTY -> "● Rec"; Looper.State.RECORDING -> "● Close loop"; Looper.State.OVERDUBBING -> "● End dub"; else -> "● Overdub" })
                    }
                    OutlinedButton(onClick = vm::looperPlay) { Text("▶") }
                    OutlinedButton(onClick = lp::stop) { Text("■") }
                    OutlinedButton(onClick = lp::undo) { Text("Undo") }
                    OutlinedButton(onClick = lp::clear) { Text("Clear") }
                }
                // one switch per row: side by side they overflow on phones with large display/text size
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Switch(lp.syncBars, { lp.syncBars = it; tick++ }); Text("  Snap to bars (${vm.pattern.bpm} BPM)", Modifier.weight(1f))
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Switch(lp.quantize, { lp.quantize = it; tick++ }); Text("  Quantize 16ths", Modifier.weight(1f))
                }
                // quick input pads
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    vm.pattern.tracks.take(6).forEachIndexed { ti, t ->
                        Box(Modifier.weight(1f).height(56.dp).clip(RoundedCornerShape(8.dp)).background(Panel2)
                            .pointerInput(ti) { detectTapGestures(onPress = { vm.hitPad(ti) }) }, contentAlignment = Alignment.Center) {
                            Text(t.name.take(5), fontSize = 11.sp)
                        }
                    }
                }
            }
        }
        // Audio looper
        Card(colors = CardDefaults.cardColors(containerColor = Panel)) {
            Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Audio looper", fontWeight = FontWeight.Bold, color = Accent)
                Text("Records the FM-1's USB audio (effects included) and loops it on the phone, with overdub.", fontSize = 12.sp, color = Dim)
                if (!hasMic) {
                    Button(onClick = { ask.launch(Manifest.permission.RECORD_AUDIO) }) { Text("Allow audio recording") }
                } else {
                    val al = vm.audioLooper
                    Text("${astate.name.lowercase()} · ${if (al.lengthMs > 0) "%.2f s".format(al.lengthMs / 1000) else "no loop"} · input: ${al.inputName ?: "—"}",
                        fontFamily = FontFamily.Monospace, fontSize = 12.sp)
                    LinearProgressIndicator(progress = { apos }, modifier = Modifier.fillMaxWidth().height(8.dp))
                    LinearProgressIndicator(progress = { level.coerceIn(0f, 1f) }, modifier = Modifier.fillMaxWidth().height(4.dp), color = Accent2)
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.horizontalScroll(rememberScrollState())) {
                        Button(onClick = vm::audioRecord, colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFE5484D))) {
                            Text(when (astate) { AudioLooper.State.EMPTY -> "● Rec"; AudioLooper.State.RECORDING -> "● Close loop"; AudioLooper.State.OVERDUBBING -> "● End dub"; else -> "● Overdub" })
                        }
                        OutlinedButton(onClick = vm::audioPlay) { Text("▶") }
                        OutlinedButton(onClick = al::stop) { Text("■") }
                        OutlinedButton(onClick = al::undo, enabled = al.canUndo) { Text("Undo") }
                        OutlinedButton(onClick = al::clear) { Text("Clear") }
                        OutlinedButton(onClick = {
                            val f = File(ctx.getExternalFilesDir(null), "fm1-loop-${System.currentTimeMillis()}.wav")
                            exported = al.exportWav(f).absolutePath
                        }, enabled = al.lengthMs > 0) { Text("Save WAV") }
                    }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Switch(al.syncBars, { al.syncBars = it; tick++ }); Text("  Snap to bars")
                    }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("Overdub latency", Modifier.width(120.dp), fontSize = 13.sp)
                        Slider(al.latencyMs.toFloat(), { al.latencyMs = it.toInt(); tick++ }, valueRange = 0f..200f, modifier = Modifier.weight(1f))
                        Text("${al.latencyMs} ms", fontFamily = FontFamily.Monospace, fontSize = 12.sp)
                    }
                    exported?.let { Text("Saved: $it", fontSize = 11.sp, color = Dim) }
                }
            }
        }
        Text("tick $tick", fontSize = 1.sp, color = Color.Transparent)
    }
}

// ---------------------------------------------------------------- Library
@Composable
fun LibraryScreen(vm: AppModel, toEditor: () -> Unit) {
    var q by rememberSaveable { mutableStateOf("") }
    var cat by rememberSaveable { mutableStateOf("") }
    val cats = listOf("" to "All", "@drums" to "Drums", "kick" to "Kick", "snare" to "Snare", "hat" to "Hat", "tom" to "Tom", "perc" to "Perc",
        "bass" to "Bass", "keys" to "Keys", "pad" to "Pad", "bell" to "Bell", "brass" to "Brass", "strings" to "Strings", "lead" to "Lead")
    val filtered = remember(q, cat, vm.library, vm.myVoices) {
        val ql = q.trim().lowercase()
        (vm.myVoices + vm.library).filter { v ->
            (ql.isEmpty() || v.lname.contains(ql)) &&
                (cat.isEmpty() || (if (cat == "@drums") v.tags.any { it in Assets.DRUM_TAGS } else cat in v.tags))
        }
    }
    Column(Modifier.fillMaxSize().padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        OutlinedTextField(q, { q = it }, label = { Text("Search ${vm.myVoices.size + vm.library.size} voices") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            cats.forEach { (id, label) -> FilterChip(cat == id, { cat = id }, label = { Text(label) }) }
        }
        val tr = vm.pattern.tracks.getOrNull(vm.activeTrack)
        Text(if (vm.loading) "Loading library…" else "${filtered.size} voices · tap = audition · ✎ = edit · + = add to ${tr?.name ?: "track"}", color = Dim, fontSize = 12.sp)
        LazyColumn(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            items(filtered.take(800), key = { it.id }) { v ->
                Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(6.dp)).background(Panel2).clickable { vm.audition(v.vced) }.padding(horizontal = 10.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(v.name, fontFamily = FontFamily.Monospace)
                        Text((v.tags.firstOrNull()?.let { "$it · " } ?: "") + v.bank.substringAfterLast('/'), fontSize = 11.sp, color = Dim,
                            maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    TextButton(onClick = { vm.setEdit(v.vced); toEditor() }) { Text("✎", fontSize = 18.sp, color = Accent) }
                    TextButton(onClick = { vm.addVoiceToTrack(v) }) { Text("+", fontSize = 18.sp, color = Accent2) }
                }
            }
            if (!vm.loading && vm.library.isEmpty()) item {
                NoLibraryNote("Without one, make voices in the Editor (it starts from the init voice, and Randomize makes new ones): “Save to My patches” lists them here.")
            }
        }
    }
}

/** What a voice list ends with in a build without a voice library: index.json is built from the user's own banks and is
 *  not part of the repository ("Voices" in the README). [instead] is what to do without one. */
@Composable
internal fun NoLibraryNote(instead: String) {
    Text("This build has no voice library: no DX7 voices ship with the project. To get one, build it from your own .syx banks " +
        "(“Voices” in the README), then build the app again. $instead", color = Dim, fontSize = 12.sp, modifier = Modifier.padding(4.dp))
}
