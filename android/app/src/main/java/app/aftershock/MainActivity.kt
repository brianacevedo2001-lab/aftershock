@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package app.aftershock

import android.Manifest
import android.content.Intent
import android.os.Bundle
import android.os.VibrationEffect
import android.os.Vibrator
import android.speech.RecognizerIntent
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.*
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.aftershock.ai.Engine
import app.aftershock.ai.GuidedForm
import app.aftershock.ai.TriageEngine
import app.aftershock.ai.TriageResult
import app.aftershock.ai.instructionsFor
import app.aftershock.data.Profile
import app.aftershock.data.Report
import app.aftershock.ui.S
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

// ---------- palette (same tokens as the web app) ----------
private val Bg = Color(0xFF0B0E13)
private val Card = Color(0xFF161C26)
private val Card2 = Color(0xFF1C2431)
private val Line = Color(0xFF273041)
private val Txt = Color(0xFFF4F6FA)
private val Muted = Color(0xFF9AA5B8)
private val Accent = Color(0xFF5AA9FF)
private val Accent2 = Color(0xFF7C6BFF)
private val Red = Color(0xFFFF3B47)
private val Red2 = Color(0xFFC81E2B)
private val Green = Color(0xFF2FD27A)
private val Yellow = Color(0xFFFFD23F)
private val SevColor = mapOf("RED" to Red, "ORANGE" to Color(0xFFFF8A1F), "YELLOW" to Yellow, "GREEN" to Green)

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            MaterialTheme(colorScheme = darkColorScheme(background = Bg, surface = Card, primary = Accent, onSurface = Txt, onBackground = Txt)) {
                Surface(Modifier.fillMaxSize(), color = Bg) { AfterShockApp() }
            }
        }
    }
}

private enum class Screen { ONBOARDING, REPORT, ANALYZING, QUESTION, RESULT, HISTORY }

@Composable
private fun AfterShockApp() {
    val ctx = LocalContext.current
    // Language: ES/EN button in the top bar (remembered); the device language is only the first default.
    val prefs = remember { ctx.getSharedPreferences("aftershock", android.content.Context.MODE_PRIVATE) }
    var s by remember { mutableStateOf(S(prefs.getString("lang", null)?.let { it == "es" } ?: S.forDevice().es)) }
    val queue = ctx.app.queue
    val reports by queue.reports.collectAsState()
    val online by queue.online.collectAsState()
    var profile by remember { mutableStateOf(ProfileStore.load(ctx)) }
    var screen by remember { mutableStateOf(if (profile == null) Screen.ONBOARDING else Screen.REPORT) }
    var form by remember { mutableStateOf(GuidedForm()) }
    var text by remember { mutableStateOf("") }
    var engineNow by remember { mutableStateOf(Engine.LOCAL_RULES) }
    var expected by remember { mutableStateOf(Engine.LOCAL_RULES) }
    var pending by remember { mutableStateOf<Pair<TriageResult, app.aftershock.data.Location>?>(null) }
    var currentId by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val speaker = remember { Speaker(ctx) }
    DisposableEffect(Unit) { onDispose { speaker.shutdown() } }

    LaunchedEffect(online) { engineNow = TriageEngine.engineNow(ctx) }

    fun finish(result: TriageResult, loc: app.aftershock.data.Location, finalText: String) {
        val r = Report.assemble(result.triage, result.engine, finalText, form, profile ?: Profile(), loc)
        queue.enqueue(r)
        currentId = r.reportId
        text = ""; form = GuidedForm(); pending = null
        vibrate(ctx, longArrayOf(0, 30, 40, 30))
        screen = Screen.RESULT
    }

    fun submit() {
        expected = engineNow
        screen = Screen.ANALYZING
        val t = text
        scope.launch {
            val loc = async { Gps.locate(ctx) }
            val minWait = async { delay(1100) } // the person sees what is happening; never more than ~1 s added
            val result = TriageEngine.triage(ctx, t, form)
            val location = loc.await(); minWait.await()
            if (result.triage.followUpQuestion != null && pending == null) {
                pending = result to location
                screen = Screen.QUESTION
            } else finish(result, location, t)
        }
    }

    Scaffold(
        containerColor = Bg,
        topBar = {
            TopBar(s, online, reports.count { it.syncStatus != "sent" }) {
                speaker.stop()
                s = S(!s.es)
                prefs.edit().putString("lang", if (s.es) "es" else "en").apply()
                Dictation(ctx).prepareOffline(s.es)   // offline speech pack for the new language (downloads while there is signal)
            }
        },
        bottomBar = {
            if (screen != Screen.ONBOARDING || profile != null) BottomTabs(s, screen) { target ->
                speaker.stop()
                screen = target
            }
        },
    ) { pad ->
        Box(Modifier.padding(pad).fillMaxSize()) {
            AnimatedContent(screen, transitionSpec = { (fadeIn(tween(260)) + slideInVertically(tween(320)) { it / 12 }) togetherWith fadeOut(tween(160)) }, label = "screen") { sc ->
                when (sc) {
                    Screen.ONBOARDING -> Onboarding(s, profile) { p -> ProfileStore.save(ctx, p); profile = p; screen = Screen.REPORT }
                    Screen.REPORT -> ReportScreen(s, text, { text = it }, form, { form = it }, engineNow, online, onSend = ::submit)
                    Screen.ANALYZING -> Analyzing(s, expected)
                    Screen.QUESTION -> Question(s, pending?.first?.triage?.followUpQuestion.orEmpty()) { answer ->
                        val (res, loc) = pending ?: return@Question
                        if (answer == null) finish(res, loc, text)
                        else {
                            val t2 = "$text\nQ: ${res.triage.followUpQuestion} A: $answer".trim()
                            screen = Screen.ANALYZING
                            scope.launch { finish(TriageEngine.triage(ctx, t2, form), loc, t2) }
                        }
                    }
                    Screen.RESULT -> reports.firstOrNull { it.reportId == currentId }?.let { ResultScreen(s, it, speaker) { screen = Screen.REPORT } }
                    Screen.HISTORY -> History(s, reports) { currentId = it; screen = Screen.RESULT }
                }
            }
        }
    }
}

private fun vibrate(ctx: android.content.Context, pattern: LongArray) {
    runCatching { ctx.getSystemService(Vibrator::class.java)?.vibrate(VibrationEffect.createWaveform(pattern, -1)) }
}

// ---------- chrome ----------
@Composable
private fun TopBar(s: S, online: Boolean, pending: Int, toggleLang: () -> Unit) {
    Row(Modifier.fillMaxWidth().statusBarsPadding().padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(Icons.Rounded.MonitorHeart, null, tint = Red, modifier = Modifier.size(26.dp))
        Spacer(Modifier.width(8.dp))
        Text(s.appName, fontWeight = FontWeight.ExtraBold, fontSize = 19.sp, color = Txt)
        Spacer(Modifier.weight(1f))
        if (pending > 0) { Chip(s.pending(pending), Yellow, Icons.Rounded.Schedule); Spacer(Modifier.width(6.dp)) }
        Chip(if (online) s.online else s.offline, if (online) Green else Yellow, null, dot = true)
        Spacer(Modifier.width(6.dp))
        // ES/EN: shows the language you switch TO, like the web app
        Box(
            Modifier.clip(RoundedCornerShape(12.dp)).background(Card2).border(1.dp, Line, RoundedCornerShape(12.dp))
                .clickable(onClick = toggleLang).padding(horizontal = 11.dp, vertical = 6.dp),
        ) { Text(if (s.es) "EN" else "ES", color = Txt, fontWeight = FontWeight.ExtraBold, fontSize = 13.sp) }
    }
}

@Composable
private fun Chip(label: String, color: Color, icon: ImageVector?, dot: Boolean = false) {
    Row(
        Modifier.clip(RoundedCornerShape(99.dp)).background(color.copy(alpha = .1f)).border(1.dp, color.copy(alpha = .45f), RoundedCornerShape(99.dp))
            .padding(horizontal = 10.dp, vertical = 5.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (dot) Box(Modifier.size(7.dp).clip(CircleShape).background(color))
        icon?.let { Icon(it, null, tint = color, modifier = Modifier.size(14.dp)) }
        Spacer(Modifier.width(6.dp))
        Text(label, color = color, fontSize = 12.sp, fontWeight = FontWeight.Bold, maxLines = 1)
    }
}

@Composable
private fun BottomTabs(s: S, screen: Screen, go: (Screen) -> Unit) {
    val current = when (screen) { Screen.HISTORY -> 1; Screen.ONBOARDING -> 2; else -> 0 }
    NavigationBar(containerColor = Card, tonalElevation = 0.dp) {
        listOf(Triple(s.tabReport, Icons.Rounded.WarningAmber, Screen.REPORT), Triple(s.tabHistory, Icons.Rounded.History, Screen.HISTORY), Triple(s.tabProfile, Icons.Rounded.Person, Screen.ONBOARDING))
            .forEachIndexed { i, (label, icon, target) ->
                NavigationBarItem(
                    selected = i == current, onClick = { go(target) }, icon = { Icon(icon, null) }, label = { Text(label, fontSize = 12.sp) },
                    colors = NavigationBarItemDefaults.colors(selectedIconColor = Accent, selectedTextColor = Txt, indicatorColor = Accent.copy(alpha = .18f), unselectedIconColor = Muted, unselectedTextColor = Muted),
                )
            }
    }
}

@Composable
private fun GlassCard(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    Column(
        modifier.clip(RoundedCornerShape(18.dp)).background(Brush.verticalGradient(listOf(Card2, Card))).border(1.dp, Line, RoundedCornerShape(18.dp)).padding(14.dp),
        content = content,
    )
}

// ---------- onboarding ----------
@Composable
private fun Onboarding(s: S, existing: Profile?, onDone: (Profile) -> Unit) {
    var name by remember { mutableStateOf(existing?.name.orEmpty()) }
    var docType by remember { mutableStateOf(existing?.docType ?: "CC") }
    var doc by remember { mutableStateOf(existing?.docNumber.orEmpty()) }
    var phone by remember { mutableStateOf(existing?.phone.orEmpty()) }
    val ctx = LocalContext.current
    val perms = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        Dictation(ctx).prepareOffline(s.es) // download the offline voice pack now, while there is signal
        onDone(Profile(name, docType, doc, phone))
    }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(s.obTitle, fontSize = 24.sp, fontWeight = FontWeight.ExtraBold, color = Txt)
        Text(s.obSub, color = Muted, fontSize = 14.sp)
        GlassCard(Modifier.fillMaxWidth()) {
            Row(verticalAlignment = Alignment.CenterVertically) { Icon(Icons.Rounded.Person, null, tint = Txt); Spacer(Modifier.width(6.dp)); Text(s.who, fontWeight = FontWeight.Bold, color = Txt) }
            Spacer(Modifier.height(8.dp))
            Field(s.name, name) { name = it }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Bottom) {
                var open by remember { mutableStateOf(false) }
                Box(Modifier.width(96.dp)) {
                    Field(s.docType, docType, readOnly = true, onClick = { open = true }) {}
                    DropdownMenu(open, { open = false }) { listOf("CC", "TI", "CE", "PA", "ID").forEach { d -> DropdownMenuItem({ Text(d) }, { docType = d; open = false }) } }
                }
                Box(Modifier.weight(1f)) { Field(s.docNumber, doc, KeyboardType.Number) { doc = it } }
            }
            Field(s.phone, phone, KeyboardType.Phone) { phone = it }
            Row(verticalAlignment = Alignment.CenterVertically) { Icon(Icons.Rounded.Lock, null, tint = Muted, modifier = Modifier.size(14.dp)); Spacer(Modifier.width(4.dp)); Text(s.privacy, color = Muted, fontSize = 12.sp) }
        }
        GlassCard(Modifier.fillMaxWidth()) {
            Row(verticalAlignment = Alignment.CenterVertically) { Icon(Icons.Rounded.VerifiedUser, null, tint = Green); Spacer(Modifier.width(6.dp)); Text(s.ready, fontWeight = FontWeight.Bold, color = Txt) }
            Text(s.readyHint, color = Muted, fontSize = 13.sp, modifier = Modifier.padding(top = 4.dp))
        }
        GradientButton(s.save, listOf(Accent, Accent2), enabled = name.isNotBlank() && doc.isNotBlank(), icon = Icons.Rounded.ArrowForward) {
            perms.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.RECORD_AUDIO))
        }
    }
}

@Composable
private fun Field(label: String, value: String, keyboard: KeyboardType = KeyboardType.Text, readOnly: Boolean = false, onClick: (() -> Unit)? = null, onChange: (String) -> Unit) {
    Column(Modifier.padding(vertical = 4.dp)) {
        Text(label, color = Muted, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
        Spacer(Modifier.height(4.dp))
        OutlinedTextField(
            value, onChange, readOnly = readOnly, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = keyboard),
            modifier = Modifier.fillMaxWidth().height(54.dp).let { m -> if (onClick != null) m.clickable(onClick = onClick) else m },
            enabled = onClick == null, shape = RoundedCornerShape(12.dp),
            trailingIcon = if (onClick != null) ({ Icon(Icons.Rounded.ExpandMore, null, tint = Muted) }) else null,
            colors = OutlinedTextFieldDefaults.colors(
                focusedBorderColor = Accent, unfocusedBorderColor = Line, disabledBorderColor = Line, disabledTextColor = Txt,
                focusedContainerColor = Color(0xB3080B10), unfocusedContainerColor = Color(0xB3080B10), disabledContainerColor = Color(0xB3080B10),
            ),
        )
    }
}

@Composable
private fun GradientButton(label: String, colors: List<Color>, enabled: Boolean = true, icon: ImageVector? = null, height: Int = 56, onClick: () -> Unit) {
    Box(
        Modifier.fillMaxWidth().height(height.dp).clip(RoundedCornerShape(18.dp))
            .background(if (enabled) Brush.linearGradient(colors) else Brush.linearGradient(listOf(Line, Line)))
            .clickable(enabled = enabled, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            icon?.let { Icon(it, null, tint = Color.White); Spacer(Modifier.width(8.dp)) }
            Text(label, color = Color.White, fontWeight = FontWeight.ExtraBold, fontSize = 18.sp)
        }
    }
}

// ---------- report ----------
private val FLAG_ICONS = mapOf(
    "trapped" to Icons.Rounded.GridOn, "injured" to Icons.Rounded.Healing, "unconscious" to Icons.Rounded.MonitorHeart, "gas" to Icons.Rounded.Air,
    "fire" to Icons.Rounded.LocalFireDepartment, "collapse" to Icons.Rounded.HouseSiding, "flooding" to Icons.Rounded.Water, "safe" to Icons.Rounded.VerifiedUser,
)
private val FLAG_COLORS = mapOf(
    "trapped" to Color(0xFFFF5C66), "injured" to Color(0xFFFF8A1F), "unconscious" to Color(0xFFFF6FB0), "gas" to Color(0xFFFFD23F),
    "fire" to Color(0xFFFF6B2C), "collapse" to Color(0xFFB89CFF), "flooding" to Color(0xFF4FC3FF), "safe" to Green,
)

private fun GuidedForm.isOn(k: String) = when (k) {
    "trapped" -> trapped; "injured" -> injured; "unconscious" -> unconscious; "gas" -> gas; "fire" -> fire; "collapse" -> collapse; "flooding" -> flooding; else -> safe
}
private fun GuidedForm.toggle(k: String): GuidedForm {
    val on = !isOn(k)
    if (k == "safe" && on) return GuidedForm(safe = true, people = people)
    val f = when (k) {
        "trapped" -> copy(trapped = on); "injured" -> copy(injured = on); "unconscious" -> copy(unconscious = on); "gas" -> copy(gas = on)
        "fire" -> copy(fire = on); "collapse" -> copy(collapse = on); "flooding" -> copy(flooding = on); else -> copy(safe = on)
    }
    return if (k != "safe" && on) f.copy(safe = false) else f
}

@Composable
private fun ReportScreen(
    s: S, text: String, onText: (String) -> Unit, form: GuidedForm, onForm: (GuidedForm) -> Unit,
    engine: Engine, online: Boolean, onSend: () -> Unit,
) {
    val ctx = LocalContext.current
    var error by remember { mutableStateOf<String?>(null) }
    var listening by remember { mutableStateOf(false) }
    val dictation = remember { Dictation(ctx) }
    DisposableEffect(Unit) { onDispose { dictation.stop() } }
    val base = remember { mutableStateOf("") }
    fun listen() {
        if (listening) { dictation.stop(); listening = false; return }
        if (!dictation.available) { error = s.dictationUnavailable; return }
        base.value = text
        listening = true; error = null
        vibrate(ctx, longArrayOf(0, 20))
        val join = { said: String -> listOf(base.value, said).filter { it.isNotBlank() }.joinToString(" ") }
        dictation.start(s.es,
            onPartial = { onText(join(it)) },
            onFinal = { onText(join(it)) },
            onEnd = { err -> listening = false; if (err != null && err != android.speech.SpeechRecognizer.ERROR_NO_MATCH && err != android.speech.SpeechRecognizer.ERROR_SPEECH_TIMEOUT) error = s.dictationOffline })
    }
    val micPerm = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ok -> if (ok) listen() else error = s.dictationUnavailable }
    Column(Modifier.fillMaxSize().padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        GlassCard(Modifier.fillMaxWidth().weight(1f)) {
            Text(s.whatHappening, fontWeight = FontWeight.Bold, fontSize = 17.sp, color = Txt)
            Spacer(Modifier.height(8.dp))
            OutlinedTextField(
                text, { onText(it.take(1000)); error = null }, placeholder = { Text(s.placeholder, color = Muted) },
                modifier = Modifier.fillMaxWidth().weight(1f).heightIn(min = 64.dp), shape = RoundedCornerShape(12.dp),
                colors = OutlinedTextFieldDefaults.colors(focusedBorderColor = Accent, unfocusedBorderColor = Line, focusedContainerColor = Color(0xB3080B10), unfocusedContainerColor = Color(0xB3080B10)),
            )
            Spacer(Modifier.height(10.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                MicButton(listening) {
                    val granted = androidx.core.content.ContextCompat.checkSelfPermission(ctx, Manifest.permission.RECORD_AUDIO) == android.content.pm.PackageManager.PERMISSION_GRANTED
                    if (granted) listen() else micPerm.launch(Manifest.permission.RECORD_AUDIO)
                }
                Spacer(Modifier.width(14.dp))
                Column {
                    Text(if (listening) s.listening else s.tapToSpeak, fontWeight = FontWeight.Bold, color = if (listening) Color(0xFFFF8A92) else Txt)
                    Text(s.voiceSub, color = Muted, fontSize = 12.sp)
                }
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            val ec = when (engine) { Engine.ON_DEVICE -> Green; Engine.IN_CLOUD -> Accent; Engine.LOCAL_RULES -> Yellow }
            val ei = when (engine) { Engine.ON_DEVICE -> Icons.Rounded.Memory; Engine.IN_CLOUD -> Icons.Rounded.Cloud; Engine.LOCAL_RULES -> Icons.Rounded.WifiOff }
            Box(Modifier.weight(1f)) { Chip(s.engine.getValue(engine.key), ec, ei) }
            val gpsOn = androidx.core.content.ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_FINE_LOCATION) == android.content.pm.PackageManager.PERMISSION_GRANTED
            Chip(if (gpsOn) s.gps else "${s.gps} —", if (gpsOn) Green else Muted, Icons.Rounded.LocationOn)
        }
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf("trapped", "injured", "unconscious", "gas", "fire", "collapse", "flooding", "safe").chunked(4).forEach { row ->
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    row.forEach { k -> Flag(s.flags.getValue(k), FLAG_ICONS.getValue(k), FLAG_COLORS.getValue(k), form.isOn(k), Modifier.weight(1f)) { onForm(form.toggle(k)); error = null; vibrate(ctx, longArrayOf(0, 12)) } }
                }
            }
        }
        GlassCard(Modifier.fillMaxWidth()) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Rounded.Groups, null, tint = Muted, modifier = Modifier.size(18.dp)); Spacer(Modifier.width(6.dp))
                Text(s.people, color = Muted, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                RoundBtn(Icons.Rounded.Remove) { onForm(form.copy(people = (form.people - 1).coerceAtLeast(0))) }
                Text("${form.people}", fontSize = 22.sp, fontWeight = FontWeight.ExtraBold, color = Txt, textAlign = TextAlign.Center, modifier = Modifier.width(44.dp))
                RoundBtn(Icons.Rounded.Add) { onForm(form.copy(people = (form.people + 1).coerceAtMost(99))) }
            }
        }
        error?.let { Text(it, color = Red, fontSize = 13.sp, fontWeight = FontWeight.SemiBold) }
        SosButton(s.send) { if (text.isBlank() && !form.any) error = s.needInput else onSend() }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Rounded.WifiOff, null, tint = Muted, modifier = Modifier.size(13.dp)); Spacer(Modifier.width(4.dp)); Text(s.sosHint, color = Muted, fontSize = 12.sp)
        }
    }
}

@Composable
private fun MicButton(live: Boolean, onClick: () -> Unit) {
    val pulse = rememberInfiniteTransition(label = "mic")
    val ring by pulse.animateFloat(1f, 1.7f, infiniteRepeatable(tween(if (live) 1200 else 2400, easing = FastOutSlowInEasing)), label = "ring")
    val color = if (live) Red else Accent
    Box(contentAlignment = Alignment.Center, modifier = Modifier.size(66.dp)) {
        Box(Modifier.size(66.dp).scale(ring).graphicsLayer { alpha = (1.7f - ring) / 0.7f * .5f }.clip(CircleShape).background(color))
        Box(
            Modifier.size(66.dp).clip(CircleShape).background(Brush.linearGradient(if (live) listOf(Red, Red2) else listOf(Accent, Accent2))).clickable(onClick = onClick),
            contentAlignment = Alignment.Center,
        ) { Icon(Icons.Rounded.Mic, null, tint = Color.White, modifier = Modifier.size(30.dp)) }
    }
}

@Composable
private fun Flag(label: String, icon: ImageVector, color: Color, on: Boolean, modifier: Modifier, onClick: () -> Unit) {
    val sc by animateFloatAsState(if (on) 1.06f else 1f, spring(dampingRatio = .5f), label = "flag")
    Column(
        modifier.height(84.dp).clip(RoundedCornerShape(16.dp))
            .background(if (on) color.copy(alpha = .16f) else Card)
            .border(1.dp, if (on) color else Line, RoundedCornerShape(16.dp)).clickable(onClick = onClick).padding(4.dp),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center,
    ) {
        Box(Modifier.size(38.dp).scale(sc).clip(RoundedCornerShape(12.dp)).background(if (on) color else color.copy(alpha = .14f)), contentAlignment = Alignment.Center) {
            Icon(icon, null, tint = if (on) Bg else color, modifier = Modifier.size(22.dp))
        }
        Spacer(Modifier.height(5.dp))
        Text(label, fontSize = 11.sp, fontWeight = FontWeight.Bold, color = Txt, maxLines = 1, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center)
    }
}

@Composable
private fun RoundBtn(icon: ImageVector, onClick: () -> Unit) {
    Box(Modifier.size(42.dp).clip(RoundedCornerShape(12.dp)).background(Card2).border(1.dp, Line, RoundedCornerShape(12.dp)).clickable(onClick = onClick), contentAlignment = Alignment.Center) {
        Icon(icon, null, tint = Txt)
    }
}

@Composable
private fun SosButton(label: String, onClick: () -> Unit) {
    val halo = rememberInfiniteTransition(label = "sos")
    val k by halo.animateFloat(0f, 1f, infiniteRepeatable(tween(2200, easing = LinearOutSlowInEasing)), label = "halo")
    Box(contentAlignment = Alignment.Center) {
        Box(Modifier.fillMaxWidth().height(62.dp).graphicsLayer { scaleX = 1f + .06f * k; scaleY = 1f + .4f * k; alpha = .45f * (1 - k) }.clip(RoundedCornerShape(20.dp)).background(Red))
        GradientButton(label, listOf(Red, Red2), icon = Icons.Rounded.Send, height = 62, onClick = onClick)
    }
}

// ---------- analyzing ----------
@Composable
private fun Analyzing(s: S, engine: Engine) {
    val waves = rememberInfiniteTransition(label = "orb")
    Column(Modifier.fillMaxSize().padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
        Box(contentAlignment = Alignment.Center, modifier = Modifier.size(200.dp)) {
            repeat(3) { i ->
                val w by waves.animateFloat(0f, 1f, infiniteRepeatable(tween(2400, delayMillis = i * 800, easing = LinearEasing)), label = "w$i")
                Box(Modifier.size(130.dp).scale(1f + .6f * w).graphicsLayer { alpha = (1 - w) * .5f }.clip(CircleShape).border(2.dp, Accent, CircleShape))
            }
            Box(Modifier.size(130.dp).clip(CircleShape).background(Brush.radialGradient(listOf(Accent2, Accent.copy(alpha = .4f), Bg))), contentAlignment = Alignment.Center) {
                Icon(when (engine) { Engine.ON_DEVICE -> Icons.Rounded.Memory; Engine.IN_CLOUD -> Icons.Rounded.Cloud; else -> Icons.Rounded.WifiOff }, null, tint = Color.White, modifier = Modifier.size(40.dp))
            }
        }
        Spacer(Modifier.height(16.dp))
        Text(s.analyzing.getValue(engine.key), fontWeight = FontWeight.Bold, fontSize = 19.sp, color = Txt)
        Spacer(Modifier.height(12.dp))
        var step by remember { mutableIntStateOf(0) }
        LaunchedEffect(Unit) { while (step < 3) { delay(380); step++ } }
        s.anSteps.forEachIndexed { i, label ->
            Row(Modifier.padding(vertical = 3.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(if (i < step) Icons.Rounded.CheckCircle else Icons.Rounded.RadioButtonUnchecked, null, tint = if (i < step) Green else Muted, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(8.dp)); Text(label, color = if (i < step) Txt else Muted)
            }
        }
    }
}

// ---------- follow-up question (single turn: Gemini Nano is single-turn) ----------
@Composable
private fun Question(s: S, q: String, answer: (String?) -> Unit) {
    Column(Modifier.fillMaxSize().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        GlassCard(Modifier.fillMaxWidth()) {
            Row(verticalAlignment = Alignment.CenterVertically) { Icon(Icons.Rounded.Info, null, tint = Accent, modifier = Modifier.size(16.dp)); Spacer(Modifier.width(6.dp)); Text(s.oneQuestion, color = Accent, fontWeight = FontWeight.Bold) }
            Spacer(Modifier.height(8.dp)); Text(q, fontSize = 22.sp, fontWeight = FontWeight.Bold, color = Txt)
        }
        listOf(s.yes, s.no, s.dontKnow).forEach { a -> GradientButton(a, listOf(Card2, Card2), onClick = { answer(a) }) }
        TextButton({ answer(null) }, Modifier.align(Alignment.CenterHorizontally)) { Text(s.skip, color = Muted) }
    }
}

// ---------- result ----------
@Composable
private fun ResultScreen(s: S, r: Report, speaker: Speaker, again: () -> Unit) {
    val sev = r.incident.severity
    val steps = remember(r.reportId, s.es) { instructionsFor(r.incident.protocols, s.es) }
    var speaking by remember { mutableStateOf(false) }
    var line by remember { mutableIntStateOf(-1) }
    fun read() {
        speaker.onLine = { line = it - 1 }
        speaker.onDone = { speaking = false; line = -1 }
        speaking = true
        speaker.speak(listOf("${s.sev.getValue(sev).replace(" — ", ". ")}. ${s.doNow}.") + steps.mapIndexed { i, x -> "${s.stepN(i + 1)} $x" }, s.es)
    }
    LaunchedEffect(r.reportId) { read() } // reads itself aloud as soon as the result appears
    val pulse = rememberInfiniteTransition(label = "hero")
    val glow by pulse.animateFloat(.35f, .7f, infiniteRepeatable(tween(1100), RepeatMode.Reverse), label = "glow")
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        val sc = SevColor.getValue(sev)
        Column(
            Modifier.fillMaxWidth().clip(RoundedCornerShape(22.dp)).background(Brush.linearGradient(listOf(sc, sc.copy(alpha = .75f))))
                .border(2.dp, Color.White.copy(alpha = if (sev == "RED") glow * .5f else .15f), RoundedCornerShape(22.dp)).padding(18.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(s.sevShort.getValue(sev).uppercase(), color = Color.White, fontWeight = FontWeight.ExtraBold, fontSize = 12.sp, modifier = Modifier.clip(RoundedCornerShape(99.dp)).background(Color.Black.copy(alpha = .22f)).padding(horizontal = 10.dp, vertical = 4.dp))
                Spacer(Modifier.weight(1f))
                Text(s.engine.getValue(r.processedBy.key) + if (r.cloudTriage != null) " · ☁" else "", color = Color.White, fontSize = 11.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.clip(RoundedCornerShape(99.dp)).background(Color.White.copy(alpha = .18f)).padding(horizontal = 10.dp, vertical = 4.dp))
            }
            Spacer(Modifier.height(10.dp))
            Text(r.emergencyCode, color = Color.White, fontSize = 32.sp, fontWeight = FontWeight.ExtraBold, fontFamily = FontFamily.Monospace)
            Text(s.sev.getValue(sev), color = Color.White.copy(alpha = .92f), fontWeight = FontWeight.SemiBold)
        }
        GlassCard(Modifier.fillMaxWidth()) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(s.doNow.uppercase(), color = Muted, fontWeight = FontWeight.ExtraBold, fontSize = 13.sp, letterSpacing = 1.sp, modifier = Modifier.weight(1f))
                Row(
                    Modifier.clip(RoundedCornerShape(99.dp)).background(Brush.linearGradient(if (speaking) listOf(Red, Red2) else listOf(Accent, Accent2)))
                        .clickable { if (speaking) speaker.stop() else read() }.padding(horizontal = 12.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(if (speaking) Icons.Rounded.Stop else Icons.Rounded.VolumeUp, null, tint = Color.White, modifier = Modifier.size(16.dp))
                    Spacer(Modifier.width(5.dp)); Text(if (speaking) s.stop else s.listen, color = Color.White, fontWeight = FontWeight.Bold, fontSize = 13.sp)
                }
            }
            Spacer(Modifier.height(10.dp))
            steps.forEachIndexed { i, x ->
                val hl = i == line
                Row(
                    Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(if (hl) Accent.copy(alpha = .14f) else Color.Transparent).padding(6.dp),
                    verticalAlignment = Alignment.Top,
                ) {
                    Box(Modifier.size(28.dp).clip(RoundedCornerShape(9.dp)).background(Brush.linearGradient(listOf(Accent, Accent2))), contentAlignment = Alignment.Center) {
                        Text("${i + 1}", color = Color.White, fontWeight = FontWeight.ExtraBold, fontSize = 13.sp)
                    }
                    Spacer(Modifier.width(10.dp)); Text(x, color = Txt, fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
                }
            }
        }
        GlassCard(Modifier.fillMaxWidth()) {
            val sc2 = when (r.syncStatus) { "sent" -> Green; "error" -> Red; "sending" -> Accent; else -> Yellow }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(if (r.syncStatus == "sent") Icons.Rounded.CheckCircle else Icons.Rounded.Schedule, null, tint = sc2)
                Spacer(Modifier.width(8.dp)); Text(s.sync[r.syncStatus] ?: r.syncStatus, color = sc2, fontWeight = FontWeight.Bold)
            }
            if (r.cloudTriage != null) Text(s.cloudChecked, color = Accent, fontSize = 12.sp, modifier = Modifier.padding(top = 4.dp))
            val res = (r.cloudTriage ?: r.incident).resourcesNeeded
            if (res.isNotEmpty()) {
                Spacer(Modifier.height(8.dp))
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    res.forEach { Text(s.resources[it] ?: it, color = Txt, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.clip(RoundedCornerShape(99.dp)).background(Card2).border(1.dp, Line, RoundedCornerShape(99.dp)).padding(horizontal = 10.dp, vertical = 5.dp)) }
                }
            }
        }
        GradientButton(s.newReport, listOf(Card2, Card2), icon = Icons.Rounded.Add) { speaker.stop(); again() }
    }
}

// ---------- history ----------
@Composable
private fun History(s: S, reports: List<Report>, open: (String) -> Unit) {
    if (reports.isEmpty()) {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { Text(s.noReports, color = Muted) }
        return
    }
    LazyColumn(Modifier.fillMaxSize().padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(10.dp), contentPadding = PaddingValues(vertical = 12.dp)) {
        items(reports, key = { it.reportId }) { r ->
            val c = SevColor.getValue(r.incident.severity)
            Row(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(Card).border(BorderStroke(1.dp, Line), RoundedCornerShape(16.dp)).clickable { open(r.reportId) }.padding(14.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(Modifier.width(4.dp).height(40.dp).clip(RoundedCornerShape(2.dp)).background(c))
                Spacer(Modifier.width(10.dp))
                Column(Modifier.weight(1f)) {
                    Text(r.emergencyCode, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.ExtraBold, color = Txt)
                    Text(s.sync[r.syncStatus] ?: r.syncStatus, color = if (r.syncStatus == "sent") Green else Yellow, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                Text(r.timestamp.substring(11, 16), color = Muted, fontSize = 13.sp)
            }
        }
    }
}
