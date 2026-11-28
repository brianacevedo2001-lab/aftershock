// Firebase setup shared by the citizen app and the command center.
import { initializeApp } from "firebase/app";
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from "firebase/app-check";
import { getAuth } from "firebase/auth";
import { getFirestore } from "firebase/firestore";
import { getAI, GoogleAIBackend } from "firebase/ai";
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
