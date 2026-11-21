package com.fm1.workbench

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.fm1.workbench.core.Fmx
import com.fm1.workbench.core.FmxRoom
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.ln
import kotlin.math.log10
import kotlin.math.log2
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.sin

/**
 * FMX Stage: Room (core/FmxRoom.kt) full screen, as on the web app: the room seen from above (drag the engines and the
 * microphones; tap one to pick it), or on a march the street with the band walking down it; the picked engine's
 * distance, Doppler shift and level as heard now; the curve of what the paths do to a note every engine plays (the comb
 * filtering); and the room's settings. Where everyone is comes from the audio thread ([AppModel.roomPhase],
 * [AppModel.roomTravelled]): while anything moves the plan is redrawn every frame (only its canvas: the frame clock is
 * read in its draw phase), the line and the curve ten times a second, and the controls not at all.
 */
@Composable
fun FmxRoomDialog(vm: AppModel, onClose: () -> Unit) {
    Dialog(onDismissRequest = onClose, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Surface(Modifier.fillMaxSize(), color = Color(0xFF111317)) {
            val r = vm.fmx.room
            var pick by remember { mutableIntStateOf(0) }
            val frame = remember { mutableLongStateOf(0L) }
            val moving = r.spin != 0.0 || r.marching
            LaunchedEffect(moving) { while (moving) withFrameNanos { frame.longValue = it } }
            val tenth = remember { derivedStateOf { frame.longValue / 100_000_000L } }   // changes ten times a second
            val n = vm.fmx.count
            if (pick >= n) pick = 0
            Column(Modifier.verticalScroll(rememberScrollState()).padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(if (r.marching) "FMX: the street" else "FMX: the room", fontSize = 16.sp, modifier = Modifier.weight(1f))
                    TextButton(onClick = onClose) { Text("Close") }
                }
                Plan(vm, r, n, pick, frame) { pick = it }
                Info(vm, r, n, pick, tenth)
                Response(vm, r, n, pick, tenth)
                Controls(vm, r)
            }
        }
    }
}

/** How far the arrangement has turned and how far along the street the march is, `back` seconds ago. */
private class Motion(val phase: Double, val along: Double?) {
    companion object {
        fun of(vm: AppModel, r: FmxRoom.Room, back: Double = 0.0) = Motion(vm.roomPhase() - 2 * PI * r.spin * back,
            if (r.marching) FmxRoom.marchAt(r.march.mode, r.march.reach, vm.roomTravelled() - r.march.speed * back) else null)
    }
}
private fun where(r: FmxRoom.Room, e: Int, n: Int, m: Motion) = FmxRoom.place(r, e, n, m.phase, m.along)

/** Metres <-> pixels: a room to scale, centred; a street squeezed along its length to fit. y is drawn upwards. */
private class View(val w: Float, val h: Float, val r: FmxRoom.Room) {
    private val m = 28f
    val street = r.marching
    private val span = 2 * r.march.reach + 8
    private val x0 = r.listener.x - span / 2
    val kx: Double; val ky: Double; private val ox: Double; private val oy: Double
    init {
        if (street) { kx = (w - 2 * m) / span; ky = (h - 2 * m - 24) / r.d; ox = m - kx * x0; oy = (h - m).toDouble() }
        else { val k = min((w - 2 * m) / r.w, (h - 2 * m) / r.d); kx = k; ky = k; ox = (w - k * r.w) / 2; oy = h - (h - k * r.d) / 2 }
    }
    fun X(x: Double) = (ox + kx * x).toFloat()
    fun Y(y: Double) = (oy - ky * y).toFloat()
    fun x(px: Float) = (px - ox) / kx
    fun y(py: Float) = (oy - py) / ky
    val left get() = if (street) x(0f) else 0.0
    val right get() = if (street) x(w) else r.w
}

@Composable
private fun Plan(vm: AppModel, r: FmxRoom.Room, n: Int, pick: Int, frame: State<Long>, onPick: (Int) -> Unit) {
    val text = rememberTextMeasurer()
    var size by remember { mutableStateOf(Size.Zero) }
    val currentRoom by rememberUpdatedState(r)
    val currentPick by rememberUpdatedState(pick)
    fun hit(o: Offset): Int {
        val v = View(size.width, size.height, currentRoom)
        var best = -2; var bd = 48f
        for (e in 0 until n) { val p = where(currentRoom, e, n, Motion.of(vm, currentRoom)); val d = hypot(v.X(p[0]) - o.x, v.Y(p[1]) - o.y); if (d < bd) { bd = d; best = e } }
        if (hypot(v.X(currentRoom.listener.x) - o.x, v.Y(currentRoom.listener.y) - o.y) < min(bd, 44f)) best = -1
        return best
    }
    val height = if (r.marching) 190.dp else 300.dp
    Canvas(Modifier.fillMaxWidth().height(height)
        .pointerInput(n) { detectTapGestures { o -> hit(o).takeIf { it != -2 }?.let(onPick) } }
        .pointerInput(n) {
            var who = -2
            detectDragGestures(onDragStart = { o -> who = hit(o); if (who != -2) onPick(who) }) { change, _ ->
                if (who == -2) return@detectDragGestures
                change.consume()
                val v = View(size.width, size.height, currentRoom)
                vm.moveInRoom(currentPick, v.x(change.position.x), v.y(change.position.y))
            }
        }) {
        frame.value                                            // read here: a new frame redraws, it does not recompose
        size = this.size
        val v = View(this.size.width, this.size.height, r)
        drawPlan(v, r, n, pick, Motion.of(vm, r), text, vm)
    }
}

private fun DrawScope.drawPlan(v: View, r: FmxRoom.Room, n: Int, pick: Int, now: Motion, text: TextMeasurer, vm: AppModel) {
    val small = TextStyle(color = Dim, fontSize = 10.sp)
    drawRect(Panel2, Offset.Zero, size)
    drawRect(Panel, Offset(v.X(v.left), v.Y(r.d)), Size((v.kx * (v.right - v.left)).toFloat(), (v.ky * r.d).toFloat()))
    if (v.street) {                                            // every 10 m along the street; the house fronts its sides
        var m = -(r.march.reach / 10).toInt() * 10.0
        while (m <= r.march.reach) {
            drawLine(Panel2, Offset(v.X(r.listener.x + m), v.Y(0.0)), Offset(v.X(r.listener.x + m), v.Y(r.d)), 2f)
            if ((m.roundToInt() % 20) == 0) drawText(text, if (m == 0.0) "0" else "${abs(m).roundToInt()} m", Offset(v.X(r.listener.x + m) - 18f, v.Y(0.0) + 6f), small)
            m += 10
        }
        for (y in listOf(0.0, r.d)) drawLine(Dim, Offset(v.X(v.left), v.Y(y)), Offset(v.X(v.right), v.Y(y)), 2f + 6f * r.refl.toFloat())
        drawText(text, "street ${fmt(r.d)} m wide, ${r.march.reach.roundToInt()} m each way · not to scale along it", Offset(v.X(v.left) + 4f, v.Y(r.d) - 34f), small)
    } else {                                                   // the room, a metre grid
        for (x in 1 until r.w.toInt() + 1) if (x < r.w) drawLine(Panel2, Offset(v.X(x.toDouble()), v.Y(0.0)), Offset(v.X(x.toDouble()), v.Y(r.d)), 2f)
        for (y in 1 until r.d.toInt() + 1) if (y < r.d) drawLine(Panel2, Offset(v.X(0.0), v.Y(y.toDouble())), Offset(v.X(r.w), v.Y(y.toDouble())), 2f)
        drawRect(Dim, Offset(v.X(0.0), v.Y(r.d)), Size((v.kx * r.w).toFloat(), (v.ky * r.d).toFloat()), style = Stroke(2f + 4f * r.refl.toFloat()))
        drawText(text, "${fmt(r.w)} × ${fmt(r.d)} m · grid 1 m · front ↑", Offset(v.X(0.0) + 8f, v.Y(r.d) + 6f), small)
    }
    val lx = r.listener.x; val ly = r.listener.y
    val p = List(n) { where(r, it, n, now) }
    if (pick in 0 until n) {                                   // the picked engine's paths: direct, and one bounce off each wall
        val sx = p[pick][0]; val sy = p[pick][1]
        val dash = PathEffect.dashPathEffect(floatArrayOf(10f, 10f))
        val walls = if (v.street) listOf(sx to -sy, sx to 2 * r.d - sy) else listOf(-sx to sy, 2 * r.w - sx to sy, sx to -sy, sx to 2 * r.d - sy)
        if (r.order >= 1) for ((ix, iy) in walls) {
            val t = if (ix != sx) ((if (ix < 0) 0.0 else r.w) - lx) / (ix - lx) else ((if (iy < 0) 0.0 else r.d) - ly) / (iy - ly)
            val wx = lx + t * (ix - lx); val wy = ly + t * (iy - ly)
            val path = Path().apply { moveTo(v.X(sx), v.Y(sy)); lineTo(v.X(wx), v.Y(wy)); lineTo(v.X(lx), v.Y(ly)) }
            drawPath(path, Accent.copy(alpha = 0.45f), style = Stroke(2f, pathEffect = dash))
        }
        drawLine(Accent.copy(alpha = 0.8f), Offset(v.X(sx), v.Y(sy)), Offset(v.X(lx), v.Y(ly)), 3f)
    }
    // the microphones: a head with each capsule's direction
    val hx = v.X(lx); val hy = v.Y(ly); val head = if (pick < 0) Accent else Color(0xFFE4E7EC)
    drawCircle(Panel, 20f, Offset(hx, hy)); drawCircle(head, 20f, Offset(hx, hy), style = Stroke(if (pick < 0) 5f else 3.5f))
    drawPath(Path().apply { moveTo(hx - 10, hy - 17); lineTo(hx, hy - 32); lineTo(hx + 10, hy - 17) }, head, style = Stroke(3.5f))
    for (s in if (r.mics.mono) listOf(0) else listOf(-1, 1)) {
        val a = s * r.mics.angle * PI / 180; val mx = hx + s * max(7f, (r.mics.spacing / 2 * v.kx).toFloat())
        drawLine(head, Offset(mx, hy), Offset((mx + 30 * sin(a)).toFloat(), (hy - 30 * cos(a)).toFloat()), 3.5f)
    }
    // the engines: small FM-1s (dots down a street), the picked one highlighted with, moving, its pitch heard now
    val label = TextStyle(color = Panel, fontSize = 11.sp)
    for (k in (0 until n).filter { it != pick } + listOf(pick).filter { it in 0 until n }) {
        val x = v.X(p[k][0]); val y = v.Y(p[k][1]); val sel = k == pick
        if (v.street && !sel) { drawCircle(Accent2.copy(alpha = 0.85f), 9f, Offset(x, y)); continue }
        val bw = if (v.street) 40f else 54f; val bh = if (v.street) 28f else 34f
        drawRoundRect(if (sel) Accent else Accent2.copy(alpha = 0.85f), Offset(x - bw / 2, y - bh / 2), Size(bw, bh), CornerRadius(8f))
        drawText(text, Fmx.NAMES[k].toString(), Offset(x - 8f, y - 16f), label)
        if (sel && (v.street || r.spin != 0.0)) {
            val c = heard(vm, r, n, k, now).cents.roundToInt()
            drawText(text, "${if (c > 0) "+" else ""}$c ¢", Offset(x - 30f, y - bh / 2 - 38f), TextStyle(color = Accent, fontSize = 11.sp))
        }
    }
}

/** How engine [e] is heard now: distance, how fast it comes nearer (m/s, from where it was 50 ms ago), the Doppler shift
 *  (cents) and its level (dB, 0 = 2 m away and still: 1/distance and (1 - v/c)^-2). */
private class Heard(val r: Double, val v: Double, val cents: Double, val db: Double)
private fun heard(vm: AppModel, room: FmxRoom.Room, n: Int, e: Int, now: Motion): Heard {
    val lx = room.listener.x; val ly = room.listener.y
    val p = where(room, e, n, now); val was = where(room, e, n, Motion.of(vm, room, 0.05))
    val r = hypot(p[0] - lx, p[1] - ly); val v = (hypot(was[0] - lx, was[1] - ly) - r) / 0.05; val m = v / FmxRoom.C
    return Heard(r, v, 1200 * log2(1 / (1 - m)), 20 * log10(FmxRoom.R_REF / max(FmxRoom.R_MIN, r) / (1 - m).pow(2)))
}

private fun fmt(x: Double) = if (x == Math.floor(x)) x.toInt().toString() else "%.1f".format(x)

@Composable
private fun Info(vm: AppModel, r: FmxRoom.Room, n: Int, pick: Int, tenth: State<Long>) {
    tenth.value
    Text(info(vm, r, n, pick, Motion.of(vm, r)), color = Dim, fontSize = 12.sp)
}
/** A line about the picked engine (or the microphones): how far and how late; moving, its Doppler shift and level; still,
 *  where its sound and engine A's cancel. */
private fun info(vm: AppModel, r: FmxRoom.Room, n: Int, pick: Int, now: Motion): String {
    val all = vm.fmx.mode == Fmx.Mode.UNISON || vm.fmx.mode == Fmx.Mode.LAYER
    val head = if (all) "The curve: every engine playing the same note (no detune). " else "The curve: engine ${Fmx.NAMES[max(0, pick)]} alone (one engine a note). "
    if (pick !in 0 until n) return head + "The microphones: ${r.mics.label}. Drag them; tap an engine to pick it."
    val lx = r.listener.x; val ly = r.listener.y
    fun dist(e: Int) = where(r, e, n, now).let { hypot(it[0] - lx, it[1] - ly) }
    val d = dist(pick)
    var s = head + "${Fmx.NAMES[pick]}: ${if (d < 10) "%.2f".format(d) else "%.1f".format(d)} m away, heard ${"%.1f".format(d / FmxRoom.C * 1000)} ms after it plays"
    if (r.marching || r.spin != 0.0) {
        val h = heard(vm, r, n, pick, now)
        val way = if (abs(h.v) < 0.05) "passing" else if (h.v > 0) "coming at ${"%.1f".format(h.v)} m/s" else "going at ${"%.1f".format(-h.v)} m/s"
        return s + "; $way: pitch ${if (h.cents >= 0) "+" else "−"}${"%.1f".format(abs(h.cents))} cents (Doppler), level ${"%.1f".format(h.db)} dB."
    }
    if (pick > 0 && all) {
        val dd = abs(d - dist(0)); val t = dd / FmxRoom.C
        s += if (dd < 0.005) "; as far as A: in phase with it." else {
            val notches = listOf(1, 3, 5).map { it / (2 * t) }.filter { it < 20000 }.joinToString(", ") { if (it < 1000) "${it.roundToInt()} Hz" else "%.1f kHz".format(it / 1000) }
            "; ${"%.2f".format(dd)} m ${if (d > dist(0)) "farther" else "nearer"} than A (${"%.2f".format(t * 1000)} ms), so with A alone it would cancel at $notches…"
        }
    } else s += "."
    return s
}

private val HZ = DoubleArray(160) { 40 * (16000.0 / 40).pow(it / 159.0) }

/** What the paths do to a note: every engine playing it (UNISON, LAYER), or the picked engine alone. 0 dB is one engine
 *  2 m away, straight ahead of an omni. Worked out again at most ten times a second while anything moves ([tenth]). */
@Composable
private fun Response(vm: AppModel, r: FmxRoom.Room, n: Int, pick: Int, tenth: State<Long>) {
    val sr = vm.midi.soft.sr; val mode = vm.fmx.mode; val slot = tenth.value
    val resp = remember(r, n, pick, mode, slot) {
        val now = Motion.of(vm, r)
        val all = mode == Fmx.Mode.UNISON || mode == Fmx.Mode.LAYER
        val gains = Fmx.placement(vm.fmx).map { it.gain }; val count = FmxRoom.paths(r.order, r.marching)
        val who = if (all) (0 until n).toList() else listOf(max(0, pick))
        val traced = who.map { e ->
            val p = where(r, e, n, now); val l = DoubleArray(FmxRoom.STRIDE * count); val rr = DoubleArray(FmxRoom.STRIDE * count)
            l to FmxRoom.trace(r, p[0], p[1], gains[e], sr, l, rr)
        }
        FmxRoom.response(traced, count, HZ, sr, FmxRoom.dampCoef(r.damp, sr))
    }
    val text = rememberTextMeasurer()
    Canvas(Modifier.fillMaxWidth().height(130.dp)) {
        drawRect(Panel2, Offset.Zero, size)
        val top = 18.0; val bot = -36.0; val w = size.width; val h = size.height
        fun X(f: Double) = (60 + (w - 70) * ln(f / 40) / ln(16000.0 / 40)).toFloat()
        fun Y(db: Double) = (10 + (h - 40) * (top - db) / (top - bot)).toFloat()
        val small = TextStyle(color = Dim, fontSize = 10.sp)
        for (db in listOf(12.0, 0.0, -12.0, -24.0)) { drawLine(Panel, Offset(60f, Y(db)), Offset(w - 10, Y(db)), 2f); drawText(text, "${if (db > 0) "+" else ""}${db.toInt()}", Offset(4f, Y(db) - 16f), small) }
        for ((f, t) in listOf(100.0 to "100", 1000.0 to "1k", 10000.0 to "10k")) { drawLine(Panel, Offset(X(f), 10f), Offset(X(f), h - 30), 2f); drawText(text, t, Offset(X(f) - 12f, h - 28f), small) }
        val sides = if (r.mics.mono) listOf(0 to Accent) else listOf(0 to Accent, 1 to Accent2)
        for ((s, c) in sides) {
            val path = Path()
            HZ.forEachIndexed { i, f -> val y = Y((20 * log10(resp[s][i] + 1e-9)).coerceIn(bot, top)); if (i == 0) path.moveTo(X(f), y) else path.lineTo(X(f), y) }
            drawPath(path, c, style = Stroke(3f))
        }
        drawText(text, if (r.mics.mono) "L = R" else "L", Offset(w - 90f, 8f), TextStyle(color = Accent, fontSize = 10.sp))
        if (!r.mics.mono) drawText(text, "R", Offset(w - 40f, 8f), TextStyle(color = Accent2, fontSize = 10.sp))
    }
}

@Composable
private fun Chips(items: List<Pair<String, Boolean>>, onClick: (Int) -> Unit) {
    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        items.forEachIndexed { i, (t, on) -> FilterChip(selected = on, onClick = { onClick(i) }, label = { Text(t, fontSize = 12.sp) }) }
    }
}
@Composable
private fun Labelled(text: String, content: @Composable () -> Unit) {
    Text(text, color = Dim, fontSize = 11.sp); content()
}

@Composable
private fun Controls(vm: AppModel, r: FmxRoom.Room) {
    Labelled("Arrange") {
        Chips(FmxRoom.Arrange.values().map { it.label to (r.layout == it) }) { vm.arrangeRoom(FmxRoom.Arrange.values()[it]) }
    }
    Labelled("Microphones: ${r.mics.label}") {
        Chips(FmxRoom.Mics.values().map { (if (it.mono) "Mono" else it.name) to (r.mics == it) }) {
            vm.updateRoom(r.copy(mics = FmxRoom.Mics.values()[it]))
        }
    }
    Labelled("Spin: ${(r.spin * 60).roundToInt()} turns a minute (every engine's distance changes as it goes round)") {
        Slider((r.spin * 60).toFloat(), { vm.setSpin((Math.round(it) / 60.0)) }, valueRange = -60f..60f)
    }
    Labelled("March: walk the arrangement down a street past the microphones (higher and louder coming, lower and quieter going)") {
        Chips(FmxRoom.March.values().map { it.label to (r.march.mode == it) }) { vm.setMarch(FmxRoom.March.values()[it]) }
    }
    if (r.marching) {
        val speed = r.march.speed
        val pace = if (speed <= 2) "marching" else if (speed <= 7) "running" else if (speed <= 15) "cycling" else if (speed <= 30) "a car in town" else "a fast car"
        Labelled("Speed: ${if (speed < 10) "%.1f".format(speed) else speed.roundToInt().toString()} m/s, $pace (about ±${(speed / 343 * 1731).roundToInt()} cents as it passes)") {
            Slider((ln(speed / 0.5) / ln(80.0)).toFloat(), { vm.updateRoom(r.copy(march = r.march.copy(speed = Math.round(0.5 * 80.0.pow(it.toDouble()) * 100) / 100.0))) }, valueRange = 0f..1f)
        }
        Labelled("Reach: ${r.march.reach.roundToInt()} m each way") {
            Slider(r.march.reach.toFloat(), { vm.updateRoom(r.copy(march = r.march.copy(reach = (Math.round(it / 5.0) * 5.0)))); vm.restartMarch() }, valueRange = 10f..80f, steps = 13)
        }
    }
    if (!r.marching) Labelled("Width: ${fmt(r.w)} m") { Slider(r.w.toFloat(), { vm.updateRoom(r.copy(w = Math.round(it * 2) / 2.0)) }, valueRange = 2f..30f) }
    Labelled((if (r.marching) "Street: " else "Depth: ") + "${fmt(r.d)} m") { Slider(r.d.toFloat(), { vm.updateRoom(r.copy(d = Math.round(it * 2) / 2.0)) }, valueRange = 2f..30f) }
    Labelled("Bounces off the walls heard (each adds paths and CPU: fewer engines may fit)") {
        Chips((0..3).map { "$it" to (r.order == it) }) { vm.updateRoom(r.copy(order = it)) }
    }
    Labelled("Walls give back ${(r.refl * 100).roundToInt()}%") { Slider(r.refl.toFloat(), { vm.updateRoom(r.copy(refl = it.toDouble())) }, valueRange = 0f..0.95f) }
    Labelled("Damping ${(r.damp * 100).roundToInt()}% (how much duller the walls give it back)") { Slider(r.damp.toFloat(), { vm.updateRoom(r.copy(damp = it.toDouble())) }, valueRange = 0f..1f) }
    vm.fmxPlan?.let { p ->
        Text((if (p.engines > 1) "Playing ${p.engines} engines" else "Playing one engine (not even two fit)") +
            ", ${p.notes} notes at once in all; ${FmxRoom.roomPaths(r)} paths per engine through the room.", color = Dim, fontSize = 11.sp)
    }
}
