package app.aftershock.data

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.util.Log
import app.aftershock.ai.Engine
import app.aftershock.ai.TriageEngine
import app.aftershock.ai.moreUrgent
import com.google.firebase.Firebase
import com.google.firebase.auth.auth
import com.google.firebase.firestore.FieldValue
import com.google.firebase.firestore.FirebaseFirestoreException
import com.google.firebase.firestore.firestore
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.tasks.await
import org.json.JSONArray

// Offline-first queue: every report is saved on the phone first, then delivered to Firestore when there is
// signal (on reconnect and every 20 s). Reports triaged by local rules get a cloud re-triage before upload
// (severity never goes down). Same behavior as src/queue.js.
class ReportQueue(private val context: Context) {
    private val prefs = context.getSharedPreferences("aftershock", Context.MODE_PRIVATE)
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val lock = Mutex()
    private val _reports = MutableStateFlow(read())
    val reports: StateFlow<List<Report>> = _reports
    private val _online = MutableStateFlow(TriageEngine.isOnline(context))
    val online: StateFlow<Boolean> = _online

    init {
        context.getSystemService(ConnectivityManager::class.java)?.registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) { scope.launch { flush() } }
            override fun onLost(network: Network) { _online.value = false }
            // Android confirms real internet ("validated") a few seconds after the network appears: send right then.
            override fun onCapabilitiesChanged(network: Network, caps: android.net.NetworkCapabilities) {
                val was = _online.value
                _online.value = TriageEngine.isOnline(context)
                if (!was && _online.value) scope.launch { flush() }
            }
        })
        // While something is waiting, retry every 5 s (cheap: flush returns at once without internet).
        scope.launch { while (true) { delay(5_000); if (_reports.value.any { it.syncStatus != "sent" }) flush() } }
    }


    private fun read(): List<Report> = try {
        val arr = JSONArray(prefs.getString(KEY, "[]"))
        (0 until arr.length()).map { Report.fromJson(arr.getJSONObject(it)) }
    } catch (e: Exception) {
        Log.w(TAG, "queue unreadable", e); emptyList()
    }

    private fun write(list: List<Report>) {
        prefs.edit().putString(KEY, JSONArray(list.map { it.toJson() }).toString()).apply()
        _reports.value = list
    }

    private fun update(id: String, f: (Report) -> Report) = write(_reports.value.map { if (it.reportId == id) f(it) else it })

    fun enqueue(r: Report) {
        write(listOf(r) + _reports.value)
        scope.launch { flush() }
    }

    fun get(id: String) = _reports.value.firstOrNull { it.reportId == id }

    suspend fun ensureSignedIn(): String? {
        Firebase.auth.currentUser?.let { return it.uid }
        if (!TriageEngine.isOnline(context)) return null
        return Firebase.auth.signInAnonymously().await().user?.uid
    }

    suspend fun flush() = lock.withLock {
        _online.value = TriageEngine.isOnline(context)
        if (!_online.value) return@withLock
        val uid = try { ensureSignedIn() } catch (e: Exception) { Log.w(TAG, "sign-in failed", e); null } ?: return@withLock
        for (pending in _reports.value.filter { it.syncStatus != "sent" }) {
            if (!TriageEngine.isOnline(context)) break
            update(pending.reportId) { it.copy(syncStatus = "sending") }
            var r = pending
            try {
                if (r.processedBy == Engine.LOCAL_RULES && r.cloudTriage == null) {
                    try {
                        // Short wait: delivery comes first. If Gemini is slow, the local triage goes as is (never downgraded).
                        val cloud = TriageEngine.cloudRetriage(r.originalText, r.form, timeoutMs = 6_000)
                        val severity = moreUrgent(r.incident.severity, cloud.severity) // never downgrade
                        r = r.copy(cloudTriage = cloud, priority = PRIORITY.getValue(severity), emergencyCode = buildEmergencyCode(cloud, severity))
                        update(r.reportId) { it.copy(cloudTriage = r.cloudTriage, priority = r.priority, emergencyCode = r.emergencyCode) }
                    } catch (e: Exception) {
                        Log.w(TAG, "cloud re-triage failed; sending local triage", e)
                    }
                }
                val doc = r.toFirestore(uid) + ("received_at" to FieldValue.serverTimestamp())
                Firebase.firestore.collection("reports").document(r.reportId).set(doc).await()
                update(r.reportId) { it.copy(syncStatus = "sent") }
            } catch (e: Exception) {
                // A retry of an already-stored report is an "update", which citizens can't do: check it exists.
                if ((e as? FirebaseFirestoreException)?.code == FirebaseFirestoreException.Code.PERMISSION_DENIED) {
                    val exists = runCatching { Firebase.firestore.collection("reports").document(r.reportId).get().await().exists() }.getOrDefault(false)
                    if (exists) { update(r.reportId) { it.copy(syncStatus = "sent") }; continue }
                }
                Log.w(TAG, "sync failed ${r.reportId}", e)
                update(r.reportId) { it.copy(syncStatus = if (TriageEngine.isOnline(context)) "error" else "queued_offline") }
            }
        }
    }

    companion object {
        private const val KEY = "reports.v1"
        private const val TAG = "AfterShock"
    }
}
