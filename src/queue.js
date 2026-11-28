// Offline-first report queue. Reports live on the device (localStorage) until Firestore confirms them.
// Each report is written with its report_id as document id, so retries are idempotent.
import { doc, getDoc, setDoc, serverTimestamp } from "firebase/firestore";
import { signInAnonymously } from "firebase/auth";
import { auth, db } from "./firebase.js";
import { cloudRetriage } from "./ai/triage.js";
import { buildEmergencyCode, PRIORITY } from "./ai/report.js";
import { moreUrgent } from "./ai/sanitize.js";

const KEY = "aftershock.reports.v1";
const listeners = new Set();

function read() {
  try { return JSON.parse(localStorage.getItem(KEY) || "[]"); } catch { return []; }
}
function write(list) {
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch (e) { console.warn("storage full?", e); }
  listeners.forEach((fn) => fn(list));
}

export const allReports = () => read();
export const getReport = (id) => read().find((r) => r.report_id === id);
export const pendingCount = () => read().filter((r) => r.sync_status !== "sent").length;
export function onQueueChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

function update(id, patch) {
  const list = read();
  const i = list.findIndex((r) => r.report_id === id);
  if (i >= 0) { list[i] = { ...list[i], ...patch }; write(list); return list[i]; }
}

export function enqueue(report) {
  write([report, ...read()]);
  flush();
  return report;
}

export async function ensureSignedIn() {
  if (auth.currentUser) return auth.currentUser;
  await auth.authStateReady();
  if (auth.currentUser) return auth.currentUser;
  if (!navigator.onLine) return null;
  return (await signInAnonymously(auth)).user;
}

let flushing = false;
export async function flush() {
  if (flushing || !navigator.onLine) return;
  flushing = true;
  try {
    const user = await ensureSignedIn();
    if (!user) return;
    for (const r of read().filter((x) => x.sync_status !== "sent")) {
      if (!navigator.onLine) break;
      update(r.report_id, { sync_status: "sending" });
      try {
        const payload = { ...r, uid: user.uid, sync_status: "sent", received_at: serverTimestamp() };
        // Reports triaged by local rules get a second opinion from Gemini in the cloud before upload.
        if (r.processed_by === "local_rules" && !r.cloud_triage) {
          try {
            const cloud = await cloudRetriage(r.original_text, r.guided_form);
            const severity = moreUrgent(r.incident.severity, cloud.severity); // never downgrade
            payload.cloud_triage = cloud;
            payload.priority = PRIORITY[severity];
            payload.emergency_code = buildEmergencyCode({ ...cloud, severity });
            update(r.report_id, { cloud_triage: cloud, priority: payload.priority, emergency_code: payload.emergency_code });
          } catch (e) {
            console.warn("cloud re-triage failed; sending local triage", e);
          }
        }
        delete payload.local_only;
        await setDoc(doc(db, "reports", r.report_id), payload);
        update(r.report_id, { sync_status: "sent", sent_at: new Date().toISOString() });
      } catch (e) {
        // A retry of an already-stored report is an "update", which citizens can't do: check it exists.
        if (e?.code === "permission-denied") {
          try {
            const snap = await getDoc(doc(db, "reports", r.report_id));
            if (snap.exists()) { update(r.report_id, { sync_status: "sent" }); continue; }
          } catch {}
        }
        console.warn("sync failed", r.report_id, e);
        update(r.report_id, { sync_status: navigator.onLine ? "error" : "queued_offline", sync_error: String(e?.code ?? e?.message ?? e) });
      }
    }
  } finally {
    flushing = false;
  }
}

addEventListener("online", () => flush());
setInterval(() => { if (pendingCount()) flush(); }, 5000); // cheap: flush returns at once while offline
