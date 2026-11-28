// Browser-side entry for tools/seed-demo.mjs (served by the Vite dev server).
export { db, auth } from "../src/firebase.js";
export { ensureSignedIn } from "../src/queue.js";
export { triageReport } from "../src/ai/triage.js";
export { localTriage } from "../src/ai/local-triage.js";
export { sanitizeTriage } from "../src/ai/sanitize.js";
export { assembleReport } from "../src/ai/report.js";
export { doc, setDoc, serverTimestamp, writeBatch, Timestamp } from "firebase/firestore";
export { signInWithEmailAndPassword, signOut } from "firebase/auth";
