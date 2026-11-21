package com.fm1.workbench

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import com.fm1.workbench.core.Additive
import com.fm1.workbench.core.Dx7
import com.fm1.workbench.core.Grains
import com.fm1.workbench.core.Kalimba
import com.fm1.workbench.core.Organ
import com.fm1.workbench.core.Play
import com.fm1.workbench.core.UnitEngine
import com.fm1.workbench.core.VoiceGen

private val NOTE_NAMES = listOf("C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B")
internal fun noteName(n: Int) = NOTE_NAMES[n % 12] + (n / 12 - 1)

/** How each parameter is shown (label, formatter). */
private val OP_LABELS = mapOf("OL" to "Level", "FC" to "Coarse", "FF" to "Fine", "DT" to "Detune", "MODE" to "Fixed", "KVS" to "Vel sens",
    "AMS" to "AM sens", "RS" to "Rate scl", "R1" to "R1", "R2" to "R2", "R3" to "R3", "R4" to "R4", "L1" to "L1", "L2" to "L2", "L3" to "L3", "L4" to "L4",
    "BP" to "Break pt", "LD" to "L depth", "RD" to "R depth", "LC" to "L curve", "RC" to "R curve")
private val OP_ORDER = listOf("OL", "FC", "FF", "DT", "MODE", "KVS", "AMS", "RS", "R1", "R2", "R3", "R4", "L1", "L2", "L3", "L4", "BP", "LD", "RD", "LC", "RC")
private val G_LAYOUT = listOf("FB" to "Feedback", "TRNP" to "Transpose", "OKS" to "Osc sync", "LFW" to "LFO wave", "LFS" to "LFO speed", "LFD" to "LFO delay",
    "LPMD" to "LFO pitch", "LAMD" to "LFO amp", "LPMS" to "Pitch sens", "LFKS" to "LFO sync", "PR1" to "PEG R1", "PR2" to "PEG R2", "PR3" to "PEG R3",
    "PR4" to "PEG R4", "PL1" to "PEG L1", "PL2" to "PEG L2", "PL3" to "PEG L3", "PL4" to "PEG L4")

private fun fmt(field: String, v: Int): String = when (field) {
    "DT" -> (if (v - 7 > 0) "+" else "") + (v - 7)
    "MODE" -> if (v == 1) "fixed" else "ratio"
    "BP" -> noteName(v + 21)
    "LC", "RC" -> listOf("-LIN", "-EXP", "+EXP", "+LIN")[v]
    "TRNP" -> noteName(v + 36)
    "OKS", "LFKS" -> if (v == 1) "on" else "off"
    "LFW" -> listOf("TRI", "SAW↓", "SAW↑", "SQR", "SINE", "S/H")[v]
    else -> v.toString()
}

@Composable
fun EditorScreen(vm: AppModel) {
    val rev = vm.revision
    val v = vm.edit
    var style by remember { mutableStateOf("any") }
    var amount by remember { mutableFloatStateOf(12f) }
    var open by remember { mutableIntStateOf(1) }
    var morph by remember { mutableFloatStateOf(0f) }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        // name + actions
        var name by remember(rev) { mutableStateOf(Dx7.name(v).trimEnd()) }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(name, { s -> name = s.take(10); Dx7.name(v).let { _ -> Dx7.setName(v, name); for (i in 0 until 10) vm.engine.setParam(145 + i, v[145 + i]); vm.renamed() } },
                label = { Text("Name") }, singleLine = true, modifier = Modifier.width(180.dp), textStyle = TextStyle(fontFamily = FontFamily.Monospace))
            Column { Text("Algorithm ${v[Dx7.ALG] + 1}", fontWeight = FontWeight.Bold); if (rev < 0) Text("") }
        }
        vm.editTarget?.let { t ->
            Button(onClick = vm::saveEditToTarget, colors = ButtonDefaults.buttonColors(containerColor = Accent2)) { Text("Save to ${t.first}") }
        }
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            OutlinedButton(onClick = { vm.sendEdit(); vm.audition(v) }) { Text("▶ Play") }
            OutlinedButton(onClick = vm::saveEditToMine) { Text("Save to My patches") }
            OutlinedButton(onClick = { val f = vm.exportEditSyx(); vm.toast("Exported ${f.name}") }) { Text("Export .syx") }
            OutlinedButton(onClick = { vm.pushUndo(); vm.setEdit(Dx7.initVoice(), keepTarget = true) }) { Text("Init") }
            OutlinedButton(onClick = vm::undo, enabled = vm.canUndo) { Text("Undo") }
        }
        // keyboard (one octave, press/release), through the play aids: scale, chords, the arpeggiator
        val pc = vm.playCfg
        val octave = vm.keyOctave
        Row(Modifier.fillMaxWidth().height(64.dp), horizontalArrangement = Arrangement.spacedBy(2.dp)) {
            OutlinedButton(onClick = { vm.keyOctave = (octave - 1).coerceAtLeast(0) }, contentPadding = PaddingValues(0.dp), modifier = Modifier.width(40.dp).fillMaxHeight()) { Text("−") }
            for (i in 0 until 13) {
                val n = 12 * (octave + 1) + i
                val black = i % 12 in setOf(1, 3, 6, 8, 10)
                Box(Modifier.weight(1f).fillMaxHeight().clip(RoundedCornerShape(4.dp)).background(if (black) Color(0xFF2A2E36) else Color(0xFFDADDE2))
                    .pointerInput(n) {
                        detectTapGestures(onPress = {
                            vm.keyDown(n, 100)
                            tryAwaitRelease()
                            vm.keyUp(n)
                        })
                    }, contentAlignment = Alignment.BottomCenter) {
                    // keys locked to a scale show the note they play
                    val plays = if (pc.lock == "off") (if (i % 12 == 0) n else null) else if (black) null else Play.note(pc, n, 12 * (octave + 1), vm.KEY_WHITES)
                    if (plays != null) Text(noteName(plays), fontSize = 9.sp, color = Color.DarkGray, maxLines = 1)
                }
            }
            OutlinedButton(onClick = { vm.keyOctave = (octave + 1).coerceAtMost(7) }, contentPadding = PaddingValues(0.dp), modifier = Modifier.width(40.dp).fillMaxHeight()) { Text("+") }
        }
        PlayAids(vm)
        UnitCard(vm)
        // algorithm
        Card(colors = CardDefaults.cardColors(containerColor = Panel)) {
            Row(Modifier.padding(8.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    OutlinedButton(onClick = { vm.pushUndo(); vm.setParam(Dx7.ALG, (v[Dx7.ALG] + 31) % 32) }) { Text("◀") }
                    Text("${v[Dx7.ALG] + 1}", fontSize = 22.sp, fontWeight = FontWeight.Bold)
                    OutlinedButton(onClick = { vm.pushUndo(); vm.setParam(Dx7.ALG, (v[Dx7.ALG] + 1) % 32) }) { Text("▶") }
                }
                AlgorithmDiagram(v[Dx7.ALG], vm.opOn, Modifier.weight(1f).height(170.dp))
            }
        }
        // generate + morph
        Card(colors = CardDefaults.cardColors(containerColor = Panel)) {
            Column(Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    VoiceGen.STYLES.forEach { (id, label) -> FilterChip(style == id, { style = id }, label = { Text(label) }) }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Button(onClick = { vm.randomize(style) }) { Text("Randomize") }
                    Button(onClick = { vm.mutate(amount.toInt()) }) { Text("Mutate") }
                }
                Row(verticalAlignment = Alignment.CenterVertically) {                 // own row: squeezed beside the buttons on phones
                    Text("Mutate amount", Modifier.width(120.dp), fontSize = 13.sp, color = Dim)
                    Slider(amount, { amount = it }, valueRange = 1f..50f, modifier = Modifier.weight(1f))
                    Text("${amount.toInt()}%", Modifier.width(48.dp), fontFamily = FontFamily.Monospace, fontSize = 12.sp)
                }
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    OutlinedButton(onClick = { vm.morphA = v.copyOf(); vm.touched() }) { Text("Set A") }
                    OutlinedButton(onClick = { vm.morphB = v.copyOf(); vm.touched() }) { Text("Set B") }
                    Text("A", color = Dim)
                    Slider(morph, { morph = it; vm.morph(it) }, enabled = vm.morphA != null && vm.morphB != null,
                        onValueChangeFinished = { vm.audition(vm.edit) }, modifier = Modifier.weight(1f))
                    Text("B", color = Dim)
                }
            }
        }
        KalimbaCard(vm)
        OrganCard(vm)
        AdditiveCard(vm)
        // global parameters
        Card(colors = CardDefaults.cardColors(containerColor = Panel)) {
            Column(Modifier.padding(10.dp)) {
                Text("Global", fontWeight = FontWeight.Bold, color = Accent)
                for ((f, label) in G_LAYOUT) ParamRow(vm, Dx7.paramIndex(null, f), label) { fmt(f, it) }
            }
        }
        // operators
        val alg = Dx7.ALGS[v[Dx7.ALG]]
        for (n in 1..6) {
            val car = n in alg.carriers
            Card(colors = CardDefaults.cardColors(containerColor = if (vm.opOn[n - 1]) Panel else Color(0xFF15171B))) {
                Column(Modifier.padding(10.dp)) {
                    Row(Modifier.fillMaxWidth().clickable { open = if (open == n) 0 else n }, verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(vm.opOn[n - 1], { vm.toggleOp(n) })
                        Text("OP$n", fontWeight = FontWeight.Bold, color = if (car) Accent2 else Color.White)
                        Text(if (car) "  carrier" else "  mod → " + alg.edges.filter { it.first == n }.joinToString(",") { it.second.toString() }, color = Dim, fontSize = 12.sp)
                        Spacer(Modifier.weight(1f))
                        Text("L ${v[Dx7.paramIndex(n, "OL")]}  ${Dx7.freqLabel(v, n)}", fontFamily = FontFamily.Monospace, color = Accent, fontSize = 12.sp)
                        Text(if (open == n) "  ▴" else "  ▾")
                    }
                    if (open == n) {
                        EnvelopeGraph(v, n, Modifier.fillMaxWidth().height(56.dp))
                        for (f in OP_ORDER) ParamRow(vm, Dx7.paramIndex(n, f), OP_LABELS[f]!!) { fmt(f, it) }
                    }
                }
            }
        }
    }
}

/** The play aids (core/Play.kt): what the keys above play. Keys locked to a scale, one-key chords, strum, and the
 *  arpeggiator with latch, at the drums' tempo. */
@Composable
private fun PlayAids(vm: AppModel) {
    val c = vm.playCfg
    val bpm = remember(vm.revision) { vm.pattern.bpm }
    Card(colors = CardDefaults.cardColors(containerColor = Panel)) {
        Column(Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(Modifier.horizontalScroll(rememberScrollState()), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Pick("Keys", Play.LOCKS, c.lock) { vm.updatePlay(c.copy(lock = it)) }
                if (c.lock != "off") {
                    Pick("Key", NOTE_NAMES.mapIndexed { i, n -> i.toString() to n }, c.root.toString()) { vm.updatePlay(c.copy(root = it.toInt())) }
                    Pick("Scale", Play.SCALES.map { it.first to it.second }, c.scale) { vm.updatePlay(c.copy(scale = it)) }
                }
                Pick("Chord", Play.CHORDS.map { it.id to it.label }, c.chord) { vm.updatePlay(c.copy(chord = it)) }
            }
            if (c.chord != "off" && !c.arp) Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Strum", Modifier.width(52.dp), fontSize = 13.sp, color = Dim)
                Slider(c.strum.toFloat(), { vm.updatePlay(c.copy(strum = Math.round(it / 5) * 5)) }, valueRange = 0f..120f, modifier = Modifier.weight(1f))
                Text(if (c.strum == 0) "off" else "${c.strum} ms", Modifier.width(52.dp), fontFamily = FontFamily.Monospace, fontSize = 12.sp)
                Pick("", Play.STRUMS, c.strumDir) { vm.updatePlay(c.copy(strumDir = it)) }
            }
            Row(Modifier.horizontalScroll(rememberScrollState()), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Switch(c.arp, { vm.updatePlay(c.copy(arp = it)) }); Text("Arp")
                if (c.arp) {
                    Pick("Mode", Play.MODES, c.mode) { vm.updatePlay(c.copy(mode = it)) }
                    Pick("Octaves", (1..4).map { it.toString() to it.toString() }, c.oct.toString()) { vm.updatePlay(c.copy(oct = it.toInt())) }
                    Pick("Rate", Play.RATES.map { it.first to it.first }, c.rate) { vm.updatePlay(c.copy(rate = it)) }
                    FilterChip(c.latch, { vm.updatePlay(c.copy(latch = !c.latch)) }, label = { Text("Latch") })
                }
            }
            if (c.arp) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("Gate", Modifier.width(52.dp), fontSize = 13.sp, color = Dim)
                    Slider(c.gate.toFloat(), { vm.updatePlay(c.copy(gate = Math.round(it / 5) * 5)) }, valueRange = 20f..100f, modifier = Modifier.weight(1f))
                    Text("${c.gate}%", Modifier.width(52.dp), fontFamily = FontFamily.Monospace, fontSize = 12.sp)
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("Swing", Modifier.width(52.dp), fontSize = 13.sp, color = Dim)
                    Slider(c.swing.toFloat(), { vm.updatePlay(c.copy(swing = Math.round(it))) }, valueRange = 50f..75f, modifier = Modifier.weight(1f))
                    Text(if (c.swing == 50) "off" else "${c.swing}%", Modifier.width(52.dp), fontFamily = FontFamily.Monospace, fontSize = 12.sp)
                }
                Text("$bpm BPM: the drums' tempo, and their beat while they play. Latch keeps the arpeggio going with the keys up; the next key starts a new chord, and Panic lets it go.",
                    color = Dim, fontSize = 11.sp)
            }
            // Grains (core/Grains.kt): the keys held become a cloud of very short notes of the voice. Not with Arp.
            val g = vm.grainCfg
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Switch(g.on, { vm.updateGrains(g.copy(on = it)) }); Text("Grains")
                if (g.on) Text("${g.density} a second, ${g.length} ms each", color = Dim, fontSize = 12.sp)
            }
            if (g.on) {
                GrainRow("Density", g.density, 1, 60, "${g.density} /s") { vm.updateGrains(g.copy(density = it)) }
                GrainRow("Length", g.length, 8, 400, "${g.length} ms", step = 4) { vm.updateGrains(g.copy(length = it)) }
                GrainRow("Jitter", g.jitter, 0, 100, "${g.jitter}%", step = 5) { vm.updateGrains(g.copy(jitter = it)) }
                GrainRow("Scatter", g.scatter, 0, 24, if (g.scatter == 0) "off" else "±${g.scatter}") { vm.updateGrains(g.copy(scatter = it)) }
                GrainRow("Octaves", g.octaves, 0, 3, if (g.octaves == 0) "off" else "+${g.octaves}") { vm.updateGrains(g.copy(octaves = it)) }
                GrainRow("Timbre", g.timbre, 0, 100, if (g.timbre == 0) "off" else "${g.timbre}%", step = 5) { vm.updateGrains(g.copy(timbre = it)) }
                GrainRow("Soften", g.soften, 0, 100, if (g.soften == 0) "off" else "${g.soften}%", step = 5) { vm.updateGrains(g.copy(soften = it)) }
                Text("A cloud of short notes for as long as keys are held (with Keys and Chord: the notes those give). Jitter moves a grain off its place in time, " +
                    "Scatter off its note, Octaves up; Timbre turns each grain's tone down by another amount, Soften gives each a swell and a fade of its own.",
                    color = Dim, fontSize = 11.sp)
            }
        }
    }
}

@Composable
private fun GrainRow(label: String, value: Int, lo: Int, hi: Int, shown: String, step: Int = 1, set: (Int) -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(label, Modifier.width(64.dp), fontSize = 13.sp, color = Dim)
        Slider(value.toFloat(), { x -> set((Math.round(x / step) * step).coerceIn(lo, hi)) }, valueRange = lo.toFloat()..hi.toFloat(), modifier = Modifier.weight(1f))
        Text(shown, Modifier.width(56.dp), fontFamily = FontFamily.Monospace, fontSize = 12.sp)
    }
}

/** The unit's engine (core/UnitEngine.kt). FM-1+VA 96 and later has two more engines, and a preset is on one of them:
 *  Virtual Analog and 8-Bit make the unit's working preset a plain one on that engine by pressing its own buttons from
 *  here. Nothing is stored on the unit; FM selects the stored preset again. With FM-1+VA as the firmware only. */
@Composable
private fun UnitCard(vm: AppModel) {
    if (vm.firmware != "va") return
    val unit = vm.unit
    Card(colors = CardDefaults.cardColors(containerColor = Panel)) {
        Column(Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(Modifier.horizontalScroll(rememberScrollState()), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Text("Unit's engine", fontSize = 13.sp, color = Dim)
                UnitEngine.ENGINES.forEach { (id, label) -> FilterChip(unit == id, { vm.setUnit(id) }, label = { Text(label) }) }
            }
            if (unit == "va") {
                val s = vm.vaSet
                Row(Modifier.horizontalScroll(rememberScrollState()), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    for (c in UnitEngine.VA.filter { it.choices != null })
                        Pick(c.label, c.choices!!.mapIndexed { i, l -> i.toString() to l }, s.getValue(c.id).toString()) { vm.setVa(c.id, it.toInt()) }
                    OutlinedButton(onClick = { vm.vaSendAll() }) { Text("Send all") }
                }
                for (c in UnitEngine.VA.filter { it.choices == null })
                    UnitRow(c.label, s.getValue(c.id), 100, UnitEngine.vaLabel(c.id, s.getValue(c.id))) { vm.setVa(c.id, it) }
                for ((cc, label) in listOf(76 to "LFO speed", 77 to "LFO pitch", 78 to "LFO delay"))
                    UnitRow(label, vm.vaLfo.getValue(cc), 99, vm.vaLfo.getValue(cc).toString()) { vm.setVaLfo(cc, it) }
            }
            if (unit == "8bit") {
                Row(Modifier.horizontalScroll(rememberScrollState()), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("Keys on", fontSize = 13.sp, color = Dim)
                    val top = 12 * (vm.keyOctave + 1) + 12
                    UnitEngine.PARTS.forEach { p -> FilterChip(UnitEngine.part(top)?.part == p.id, { vm.chipPart(p.id) }, label = { Text(p.label) }) }
                }
                Text("A console's kit, each part on its own keys: twelve drums (${UnitEngine.keyName(17)} to ${UnitEngine.keyName(28)}), twelve sound effects " +
                    "(${UnitEngine.EFFECTS.joinToString(", ")}), a bass, and a lead that sounds an octave lower. Its tone is set on the unit. " +
                    "8-Bit kit in the Drums tab makes twelve tracks on the drums' keys.", color = Dim, fontSize = 11.sp)
            }
            Text(when (unit) {
                "fm" -> "Virtual Analog and 8-Bit press the unit's own buttons from here (Erase Preset, about 1.3 seconds) to make its working preset a plain one on " +
                    "that engine. Nothing is stored on the unit: FM selects preset 1 again. To the unit only."
                "va" -> "The unit's working preset is a plain Virtual Analog one, each setting on its own controller and heard at once. The envelope is the knobs' " +
                    "Attack, Decay, Sustain and Release (under ⚙). Not stored: FM brings the stored preset back, and the editor's voice."
                else -> "The unit's working preset is a plain 8-Bit one. No FM voice is sent meanwhile. Not stored: FM brings the stored preset back, and the editor's voice."
            }, color = Dim, fontSize = 11.sp)
        }
    }
}

@Composable
private fun UnitRow(label: String, value: Int, max: Int, shown: String, set: (Int) -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(label, Modifier.width(96.dp), fontSize = 13.sp, color = Dim)
        Slider(value.toFloat(), { x -> set(Math.round(x).coerceIn(0, max)) }, valueRange = 0f..max.toFloat(), modifier = Modifier.weight(1f))
        Text(shown, Modifier.width(56.dp), fontFamily = FontFamily.Monospace, fontSize = 12.sp)
    }
}

/** Additive (core/Additive.kt): a wave's recipe or a recording of one note as sine partials on algorithm 32, six to a
 *  voice. With more than one voice, every note of the keys is struck once for each of them (Engine.layers). The button
 *  puts it in the editor; while it is the editor's voice, the settings make it again. */
@Composable
private fun AdditiveCard(vm: AppModel) {
    val a = vm.additive
    val ctx = LocalContext.current
    val made = remember(vm.revision) { Additive.made(vm.edit) }
    val open = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) runCatching { ctx.contentResolver.openInputStream(uri)?.use { vm.additiveWav(it.readBytes(), uri.lastPathSegment?.substringAfterLast('/') ?: "REC") } }
            .onFailure { vm.toast("Additive: the file could not be opened") }
    }
    var hasMic by remember { mutableStateOf(ContextCompat.checkSelfPermission(ctx, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { hasMic = it; if (it) vm.additiveRecordToggle() }
    val set = { x: AppModel.AdditiveSet -> if (made) vm.pushUndo(); vm.updateAdditive(x) }
    Card(colors = CardDefaults.cardColors(containerColor = Panel)) {
        Column(Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(Modifier.horizontalScroll(rememberScrollState()), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Button(onClick = vm::makeAdditive) { Text("Additive") }
                Pick("", Additive.WAVES.map { it.id to it.label } + (if (vm.additiveHeard != null) listOf("file" to "A recording (${vm.additiveHeard?.name})") else emptyList()), a.source) { set(a.copy(source = it)) }
                Pick("Voices", (1..Additive.MAX_VOICES).map { it.toString() to "$it (${it * Additive.PER_VOICE} partials)" }, a.voices.toString()) { set(a.copy(voices = it.toInt())) }
                Pick("Key up", listOf("ring" to "Ring", "damp" to "Damp"), a.release) { set(a.copy(release = it)) }
                OutlinedButton(onClick = { open.launch(arrayOf("audio/x-wav", "audio/wav", "audio/vnd.wave", "application/octet-stream")) }) { Text("WAV file…") }
                OutlinedButton(onClick = { if (hasMic) vm.additiveRecordToggle() else ask.launch(Manifest.permission.RECORD_AUDIO) }) {
                    Text(if (vm.additiveRecording) "■ Stop" else "● Record a note")
                }
            }
            val n = vm.stackSize
            Text(if (!made) "Sine partials on algorithm 32, six to a voice, each with its own level and envelope: a wave by its recipe (a pulse's width is a console's " +
                    "duty cycle, on any firmware) or a recording of one note, dry. With two to four voices, every note is struck once for each."
                else if (n > 1) "A note is struck $n times, once for each voice: ${12 / n} notes at once on an FM-1. The editor shows the first voice; the others are held by the stack while it stays."
                else "One voice: the six strongest partials.", color = Dim, fontSize = 11.sp)
        }
    }
}

/** The kalimba voice maker (core/Kalimba.kt): the button puts it in the editor; while it is the editor's voice, the
 *  settings reshape it. */
@Composable
private fun KalimbaCard(vm: AppModel) {
    val k = vm.kalimba
    Card(colors = CardDefaults.cardColors(containerColor = Panel)) {
        Column(Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(Modifier.horizontalScroll(rememberScrollState()), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Button(onClick = vm::makeKalimba) { Text("Kalimba") }
                Pick("", Kalimba.MATERIALS.map { it.id to it.label }, k.material) { vm.updateKalimba(k.copy(material = it)) }
                Pick("", Kalimba.RELEASES, k.release) { vm.updateKalimba(k.copy(release = it)) }
                FilterChip(vm.playCfg.lock == "tine", { vm.toggleTineKeys() }, label = { Text("Tine keys") })
            }
            KalimbaRow(vm, "Hardness", k.hardness) { vm.updateKalimba(k.copy(hardness = it)) }
            KalimbaRow(vm, "Decay", k.decay) { vm.updateKalimba(k.copy(decay = it)) }
            KalimbaRow(vm, "Tone", k.tone) { vm.updateKalimba(k.copy(tone = it)) }
            KalimbaRow(vm, "Beat", k.beat, step = 20) { vm.updateKalimba(k.copy(beat = it)) }
            KalimbaRow(vm, "Buzz", k.buzz) { vm.updateKalimba(k.copy(buzz = it)) }
            Text("A tine as the FM-1's own operators make it, on any firmware: a fundamental, a twin that beats against it, two upper modes that die away faster, " +
                "and the pluck (thumb to fingernail). Tine keys lays the keys out as a kalimba's, the lowest note in the middle; the Arp's mbira patterns play it.",
                color = Dim, fontSize = 11.sp)
        }
    }
}

@Composable
private fun KalimbaRow(vm: AppModel, label: String, value: Int, step: Int = 1, set: (Int) -> Unit) {
    var started by remember { mutableStateOf(false) }
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(label, Modifier.width(72.dp), fontSize = 13.sp, color = Dim)
        Slider(value.toFloat(), { x -> if (!started) { if (Kalimba.made(vm.edit)) vm.pushUndo(); started = true }; set(Math.round(x / step) * step) },
            valueRange = 0f..100f, onValueChangeFinished = { started = false }, modifier = Modifier.weight(1f))
        Text("$value", Modifier.width(40.dp), fontFamily = FontFamily.Monospace, fontSize = 12.sp)
    }
}

/** The drawbar organ (core/Organ.kt): the button puts it in the editor; while it is the editor's voice, the settings
 *  reshape it. One FM-1 plays six drawbars; with FMX as the output, engine B takes the ones over six. */
@Composable
private fun OrganCard(vm: AppModel) {
    val o = vm.organ
    Card(colors = CardDefaults.cardColors(containerColor = Panel)) {
        Column(Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(Modifier.horizontalScroll(rememberScrollState()), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Button(onClick = vm::makeOrgan) { Text("Organ") }
                Pick("", listOf("" to "Registration") + Organ.PRESETS.map { it.second to "${it.first} (${it.second})" }, if (Organ.PRESETS.any { it.second == o.digits }) o.digits else "") {
                    if (it.isNotEmpty()) { if (Organ.made(vm.edit)) vm.pushUndo(); vm.updateOrgan(Organ.Options(it, o.perc, o.vib)) }
                }
                Pick("Perc", Organ.PERCS, o.perc) { if (Organ.made(vm.edit)) vm.pushUndo(); vm.updateOrgan(o.copy(perc = it)) }
                Pick("Vib", Organ.VIBS.map { it.first.toString() to it.second }, o.vib.toString()) { if (Organ.made(vm.edit)) vm.pushUndo(); vm.updateOrgan(o.copy(vib = it.toInt())) }
            }
            Organ.BARS.forEachIndexed { i, (foot, _) ->
                var started by remember { mutableStateOf(false) }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(foot, Modifier.width(48.dp), fontSize = 13.sp, color = Dim)
                    Slider(o.bars[i].toFloat(), { x ->
                        if (!started) { if (Organ.made(vm.edit)) vm.pushUndo(); started = true }
                        vm.updateOrgan(o.copy(bars = o.bars.toMutableList().also { l -> l[i] = Math.round(x) }))
                    }, valueRange = 0f..8f, steps = 7, onValueChangeFinished = { started = false }, modifier = Modifier.weight(1f))
                    Text("${o.bars[i]}", Modifier.width(28.dp), fontFamily = FontFamily.Monospace, fontSize = 12.sp)
                }
            }
            val silent = vm.organSilent
            Text("A sine wave a drawbar, on algorithm 32, on any firmware. One FM-1 has six operators" +
                (if (silent.isEmpty()) "; FMX as the output plays all nine drawbars, on two layered engines."
                else ": ${silent.joinToString(", ") { Organ.BARS[it].first }} ${if (silent.size > 1) "are" else "is"} not heard. FMX as the output plays them all."),
                color = Dim, fontSize = 11.sp)
        }
    }
}

/** One setting with a short list of choices: a button that opens them. */
@Composable
internal fun Pick(label: String, options: List<Pair<String, String>>, value: String, onPick: (String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box {
        OutlinedButton(onClick = { open = true }, contentPadding = PaddingValues(horizontal = 10.dp)) {
            Text((if (label.isEmpty()) "" else "$label: ") + (options.firstOrNull { it.first == value }?.second ?: value), fontSize = 13.sp, maxLines = 1)
        }
        DropdownMenu(open, { open = false }) {
            options.forEach { (id, l) -> DropdownMenuItem(text = { Text((if (id == value) "● " else "○ ") + l) }, onClick = { onPick(id); open = false }) }
        }
    }
}

@Composable
private fun ParamRow(vm: AppModel, i: Int, label: String, format: (Int) -> String) {
    val max = Dx7.maxOf(i)
    val cur = vm.edit[i]
    var started by remember { mutableStateOf(false) }
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(label, Modifier.width(84.dp), fontSize = 13.sp, color = Dim)
        Slider(cur.toFloat(), { x -> if (!started) { vm.pushUndo(); started = true }; vm.setParam(i, x.toInt()) },
            valueRange = 0f..max.toFloat(), steps = if (max <= 20) max - 1 else 0, onValueChangeFinished = { started = false }, modifier = Modifier.weight(1f))
        Text(format(cur), Modifier.width(56.dp), fontFamily = FontFamily.Monospace, fontSize = 12.sp)
    }
}

@Composable
private fun EnvelopeGraph(v: IntArray, n: Int, modifier: Modifier) {
    Canvas(modifier.clip(RoundedCornerShape(6.dp)).background(Panel2)) {
        val o = (6 - n) * 21
        fun seg(r: Int) = 6f + (99 - r) * 0.5f
        fun lv(l: Int) = size.height - 4 - l / 99f * (size.height - 8)
        val pts = mutableListOf(0f to lv(v[o + 7]))
        var t = 0f
        for (s in 0 until 3) { t += seg(v[o + s]); pts += t to lv(v[o + 4 + s]) }
        t += 30f; pts += t to lv(v[o + 6])
        t += seg(v[o + 3]); pts += t to lv(v[o + 7])
        val sx = (size.width - 8) / t
        for (i in 1 until pts.size) drawLine(Accent, Offset(4 + pts[i - 1].first * sx, pts[i - 1].second), Offset(4 + pts[i].first * sx, pts[i].second), 3f)
    }
}

/** DX7 algorithm diagram (port of drawAlg in app.js): carriers on the bottom row, modulators stacked above. */
@Composable
fun AlgorithmDiagram(algIndex: Int, opOn: BooleanArray, modifier: Modifier) {
    val tm = rememberTextMeasurer()
    Canvas(modifier) {
        val alg = Dx7.ALGS[algIndex]
        val pos = HashMap<Int, Double>(); val depth = HashMap<Int, Int>(); var x = 0
        fun mods(o: Int) = alg.edges.filter { it.second == o }.map { it.first }.sortedDescending()
        fun place(o: Int, d: Int) {
            if (o in pos) return
            depth[o] = d
            val ms = mods(o).filter { it !in pos }
            if (ms.isEmpty()) { pos[o] = (x++).toDouble(); return }
            val start = x
            ms.forEach { place(it, d + 1) }
            val xs = ms.mapNotNull { pos[it] }
            pos[o] = if (xs.isNotEmpty()) (xs.min() + xs.max()) / 2 else start.toDouble()
            if (x == start) x++
        }
        alg.carriers.forEach { place(it, 0) }
        val maxD = depth.values.max(); val cols = maxOf(x, 1)
        val bw = 34.dp.toPx(); val bh = 24.dp.toPx(); val W = size.width; val H = size.height
        val stepY = minOf(40.dp.toPx(), (H - 40.dp.toPx()) / (maxD + 1))
        fun cx(o: Int) = (W / (cols + 1) * (pos[o]!! + 1)).toFloat()
        fun cy(o: Int) = H - 20.dp.toPx() - depth[o]!! * stepY - bh / 2
        for ((f, t) in alg.edges) drawLine(Dim, Offset(cx(f), cy(f) + bh / 2), Offset(cx(t), cy(t) - bh / 2), 3f)
        val busY = H - 8.dp.toPx()
        drawLine(Accent2, Offset(cx(alg.carriers.first()) - 12, busY), Offset(cx(alg.carriers.last()) + 12, busY), 5f)
        for (c in alg.carriers) drawLine(Dim, Offset(cx(c), cy(c) + bh / 2), Offset(cx(c), busY), 3f)
        val fb = alg.fb
        drawRect(Accent, Offset(cx(fb) + bw / 2, cy(fb) - bh / 2 - 6), Size(8f, bh / 2 + 6), style = Stroke(3f))
        for (o in 1..6) {
            val car = o in alg.carriers
            drawRoundRect(if (opOn[o - 1]) Panel2 else Color.Transparent, Offset(cx(o) - bw / 2, cy(o) - bh / 2), Size(bw, bh), CornerRadius(6f))
            drawRoundRect(if (car) Accent2 else Dim, Offset(cx(o) - bw / 2, cy(o) - bh / 2), Size(bw, bh), CornerRadius(6f), style = Stroke(3f))
            val r = tm.measure("$o", TextStyle(color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.Bold))
            drawText(r, topLeft = Offset(cx(o) - r.size.width / 2, cy(o) - r.size.height / 2))
        }
    }
}
