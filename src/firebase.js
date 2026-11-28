// Firebase setup shared by the citizen app and the command center.
import { initializeApp } from "firebase/app";
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from "firebase/app-check";
import { getAuth } from "firebase/auth";
import { getFirestore } from "firebase/firestore";
import { getAI, GoogleAIBackend } from "firebase/ai";
import { getRemoteConfig, ensureInitialized, fetchAndActivate, getString } from "firebase/remote-config";
import { firebaseConfig, RECAPTCHA_SITE_KEY } from "./firebase-config.js";

export const app = initializeApp(firebaseConfig);

// App Check is required by Firebase AI Logic. On localhost a debug token is printed in the console:
// register it in Firebase console → App Check → Apps → ⋮ → Manage debug tokens.
if (location.hostname === "localhost" || location.hostname === "127.0.0.1") {
  // A fixed token can be injected (automated tests); otherwise the SDK generates one per browser.
  self.FIREBASE_APPCHECK_DEBUG_TOKEN = self.FIREBASE_APPCHECK_DEBUG_TOKEN || true;
}
try {
  initializeAppCheck(app, {
    provider: new ReCaptchaEnterpriseProvider(RECAPTCHA_SITE_KEY),
    isTokenAutoRefreshEnabled: true,
  });
} catch (e) {
  console.warn("App Check not initialized (offline?)", e);
}

export const auth = getAuth(app);
export const db = getFirestore(app);
export const ai = getAI(app, { backend: new GoogleAIBackend() });

// Remote Config: safety-instruction texts and command-center thresholds, editable without a new release.
// The last fetched values are cached on the device (IndexedDB), so they also apply offline;
// until the first fetch, the built-in verified catalog is used.
export const remoteConfig = getRemoteConfig(app);
remoteConfig.settings.minimumFetchIntervalMillis = 10 * 60 * 1000;
remoteConfig.defaultConfig = { protocols_v1: "{}", sla_minutes: "{}" };
const parse = (key) => { try { return JSON.parse(getString(remoteConfig, key) || "{}"); } catch { return {}; } };
const listeners = new Set();
export function onRemoteConfig(fn) { listeners.add(fn); fn(parse); return () => listeners.delete(fn); }
ensureInitialized(remoteConfig)
  .then(() => listeners.forEach((fn) => fn(parse)))                       // cached values (works offline)
  .then(() => (navigator.onLine ? fetchAndActivate(remoteConfig) : false))
  .then(() => listeners.forEach((fn) => fn(parse)))                       // fresh values when online
  .catch((e) => console.info("Remote Config not refreshed (offline?)", e?.code ?? e));
