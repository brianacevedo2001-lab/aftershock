# AfterShock

> **AfterShock thinks locally when the network is gone, and syncs when it comes back.**

Emergency reporting for earthquakes and disasters that keeps working with **no signal and no data**, on
**any phone**. Built for the **#BuildHybridAI 2026** hackathon with **Firebase AI Logic hybrid inference**
(Gemini Nano on the device, Gemini in the cloud), on **Android (native Kotlin)** and **Web (Chrome PWA)**.

- **Citizen web app:** https://aftershock-3712b.web.app
- **Command center (responders):** https://aftershock-3712b.web.app/command
- **Android APK:** see [Releases](https://github.com/brianacevedo2001-lab/aftershock/releases)

## The problem

After an earthquake the mobile network collapses exactly when people need help. Citizens don't know what
to do in the first minutes, and rescuers don't know where people are trapped. Pereira and the Eje Cafetero
(Colombia) lived this in the 1999 earthquake.

## What it does

1. A citizen **says or types** what is happening — *"my neighbor is trapped, I smell gas"* — or taps big
   buttons (trapped, injured, gas, fire…).
2. AfterShock turns it into a **structured emergency report**: severity, emergency code
   (`ROJO-ATR-GAS` = red, trapped person, gas leak), risks, people affected and help needed.
3. It shows **verified safety instructions** in that order and **reads them aloud** with the phone's own
   offline voice ("Do not light matches or use switches…").
4. The report is **saved on the phone** and **sent automatically as soon as signal returns**, with the GPS
   position (GPS works without data).
5. In the **command center**, responders see a live map, grouped duplicates, charts, an AI situation brief
   and a Kanban board with a **per-stage stopwatch** for every case.

## Hybrid AI, built for every phone

Most people in a disaster zone don't own a flagship. AfterShock picks the best engine available on
**this** phone, **right now**, and tells the user which one it used:

| Tier | When | How |
|---|---|---|
| 1. **Gemini Nano on the device** | Compatible phone/PC, with or without signal | Firebase AI Logic `InferenceMode.PREFER_ON_DEVICE` (Web: Chrome Prompt API; Android: AICore via `firebase-ai-ondevice`) |
| 2. **Gemini in the cloud** | Any device with some signal | Same hybrid model falls back automatically (`gemini-3.5-flash-lite`, structured JSON) |
| 3. **Local rules (no AI)** | No compatible model **and** no signal | Keyword + guided-form triage with the same output schema; **re-triaged by Gemini in the cloud when it syncs** (severity is never downgraded) |

`response.inferenceSource` (`on_device` / `in_cloud`) is stored with every report, so responders know
which engine classified it.

### Design principle: the AI only classifies

The model only picks values from **closed lists** (incident types, severities, protocols, resources) and
returns JSON validated by a schema. It never writes safety advice: instructions come from a verified
catalog (`src/ai/protocols.js`, `Protocols.kt`). Safety rules are enforced **in code** after every model
answer (`sanitize.js` / `Sanitize.kt`): a trapped person, fire or unconscious victim is always RED, two
combined hazards with people are RED, a gas leak always starts with "no sparks". Time, GPS, report ID and the
emergency code are built deterministically by the app.

## Firebase products used

| Product | Use |
|---|---|
| **Firebase AI Logic** | Hybrid inference (`PREFER_ON_DEVICE`) with structured output on Web and Android; cloud-only re-triage; AI situation brief in the command center |
| **App Check** | Required for AI Logic (reCAPTCHA Enterprise on Web, debug provider on the Android hackathon build) |
| **Authentication** | Anonymous sessions for citizens; email/password for responders |
| **Cloud Firestore** | Reports, responder roster, live command center (`onSnapshot`); Security Rules validate every report |
| **Firebase Hosting** | Citizen PWA and command center |

## Repository layout

```
index.html, src/main.js        Citizen web app (offline-first PWA, service worker)
src/ai/triage.js               Hybrid triage (Web): model, schema, prompt, tier selection
src/ai/local-triage.js         Tier 3 rules (no AI, no network), with negation handling
src/ai/sanitize.js             Safety rules enforced in code on every answer
src/ai/protocols.js            Verified safety-instruction catalog (es/en)
src/ai/report.js               Deterministic report assembly (ID, emergency code, masked ID number)
src/queue.js                   Offline queue → Firestore, cloud re-triage on reconnect
src/voice.js                   Reads instructions aloud (offline speech synthesis)
command.html, src/command/     Command center: live map, clusters, charts, board with stopwatches
android/                       Native Android app (Kotlin + Jetpack Compose)
  app/src/main/java/app/aftershock/ai/TriageEngine.kt   Hybrid triage (AI Logic + firebase-ai-ondevice)
  app/src/main/java/app/aftershock/ai/LocalTriage.kt    Tier 3 rules ported to Kotlin
  app/src/main/java/app/aftershock/data/ReportQueue.kt  Offline queue → Firestore
  app/src/main/java/app/aftershock/Dictation.kt         Offline in-app dictation (on-device speech recognizer)
firestore.rules                Citizens create/read their own reports; responders read all and update status
test/                          Unit tests (node:test): local triage, clustering, table UI
tools/e2e-citizen.mjs          Playwright end-to-end test: offline report → signal returns → delivered
tools/seed-demo.mjs            Seeds fictitious demo reports through the real triage tiers
```

## Run it yourself

### 1. Firebase project

1. Create a Firebase project and enable **AI Logic** (Gemini Developer API), **Authentication**
   (Anonymous + Email/Password), **Cloud Firestore** and **Hosting**.
2. Register a **Web app** and an **Android app** (package `app.aftershock`).
3. **App Check:** Web → reCAPTCHA Enterprise provider; Android → debug provider (register the debug token).
4. Deploy the rules: `npx firebase deploy --only firestore:rules`.

### 2. Web (citizen app + command center)

Requirements: Node.js 20+.

```bash
npm install
cp src/firebase-config.example.js src/firebase-config.js   # fill in your web config + reCAPTCHA Enterprise site key
npm run dev            # http://localhost:5173 (citizen) and /command.html (command center)
npm test               # unit tests
npm run build && npx firebase deploy --only hosting
```

On `localhost` the app uses an App Check **debug token**: copy the one printed in the browser console and
register it in Firebase Console → App Check.

**Gemini Nano in Chrome (tier 1):** desktop Chrome with the Prompt API available (see
`chrome://on-device-internals`); `npm run nano:check` reports whether this machine can run it. Otherwise
the app uses tiers 2 and 3 automatically.

**Responder account:** create an Email/Password user in Authentication, then a Firestore document
`responders/{uid}` (any field, e.g. `name`). Only accounts listed there can open the command center.

### 3. Android

Requirements: Android SDK (compileSdk 36), JDK 17+, minSdk 26.

```bash
cd android
# 1. put your google-services.json in android/app/
# 2. App Check debug token (local, never commit it): android/app/src/main/res/values/appcheck_debug.xml
#    <resources><string name="firebase_app_check_debug_token">YOUR-UUID</string></resources>
#    and register it: npx firebase appcheck:debugtokens:create YOUR-UUID --app <android-app-id>
./gradlew assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

Gemini Nano runs on AICore-compatible phones (e.g. recent Pixel and Galaxy flagships); every other phone
uses the cloud or local tiers. For offline dictation, the app asks Android to download the offline speech
pack the first time it opens with signal.

### 4. Demo data (optional)

```bash
npx vite --port 5173 &
node tools/seed-demo.mjs   # fictitious reports in Pereira, through the real triage tiers, tagged demo: true
```

## Privacy and safety

- Only the **last 4 digits** of the ID number leave the phone.
- Citizens can only create and read **their own** reports; nobody can delete reports; responders can only
  change status fields (Security Rules).
- No API keys or tokens are committed: the Firebase web config is a set of public identifiers protected by
  App Check and Security Rules; debug tokens and `google-services.json` are git-ignored.

## License

[Apache License 2.0](LICENSE)
