<p align="center">
  <img src="docs/assets/hero.svg" alt="AfterShock — say what's happening, get an AI emergency report on the phone, with no signal" width="100%">
</p>

<p align="center">
  <a href="https://aftershock-3712b.web.app"><img alt="Web app" src="https://img.shields.io/badge/Web_app-live-2fd27a?style=for-the-badge&logo=googlechrome&logoColor=white"></a>
  <a href="https://github.com/brianacevedo2001-lab/aftershock/releases/tag/v1.0.0"><img alt="Android APK" src="https://img.shields.io/badge/Android-APK-3ddc84?style=for-the-badge&logo=android&logoColor=white"></a>
  <a href="https://aftershock-3712b.web.app/command"><img alt="Command center" src="https://img.shields.io/badge/Command_center-live-38bdf8?style=for-the-badge&logo=firebase&logoColor=white"></a>
  <br>
  <img alt="Firebase AI Logic" src="https://img.shields.io/badge/Firebase_AI_Logic-hybrid-ffca28?style=flat-square&logo=firebase&logoColor=black">
  <img alt="Gemini Nano" src="https://img.shields.io/badge/Gemini_Nano-on--device-8e75ff?style=flat-square&logo=googlegemini&logoColor=white">
  <img alt="Kotlin" src="https://img.shields.io/badge/Kotlin-Jetpack_Compose-7f52ff?style=flat-square&logo=kotlin&logoColor=white">
  <img alt="PWA" src="https://img.shields.io/badge/PWA-offline--first-5a0fc8?style=flat-square&logo=pwa&logoColor=white">
  <img alt="License" src="https://img.shields.io/badge/license-Apache_2.0-blue?style=flat-square">
</p>

<h3 align="center">AfterShock turns what someone says or types into an AI-triaged emergency report — on the phone, with no signal.</h3>

---

## 🚨 The problem

On **August 10, 2026**, an earthquake left **304 people dead** in Colombia. **Pereira** was among the
hardest-hit cities: **98 dead, 259 injured, 132 missing** and about **120,000 people affected**, with 32,200
damaged homes and hospitals at 98% occupancy ([UNGRD figures via Citytv](https://citytv.eltiempo.com/noticias/nacional/terremoto-en-colombia-deja-304-muertos-y-mantiene-pereira-entre-las-zonas-mas-afectadas_94404)).

In the first minutes after a quake like this, people don't know what to do. A neighbor is trapped, it smells
of gas, and the phone shows no signal or the lines are jammed. Calls don't go through, and rescuers don't know
where people are trapped or which emergency to attend first. Emergency guides are long, and nobody can read
them under shock.

## 💡 The solution

AfterShock turns those first minutes into action. You **say or type what is happening** — or tap a big
button — and AI **on the phone** turns it into an emergency report: how serious it is, what the risks are and
what help is needed. It immediately **reads the safety steps aloud**, even without internet or data. The report
waits on the phone and **reaches rescuers the moment signal returns**, already prioritized and on a live map.
You just say what you see; AfterShock makes sure help knows.

## 📱 See it work — airplane mode, start to finish

<table>
<tr>
<td width="340" valign="top"><img src="docs/assets/demo-offline.gif" alt="Airplane mode: the citizen types a report, taps Trapped, gets ROJO-ATR-GAS with safety steps, and the report is delivered when signal returns" width="320"></td>
<td valign="top">

**1. No signal.** The phone is offline — the app says so, and shows which engine will run.

**2. Say or type it.** *"My neighbor is trapped and I smell gas"* — or tap big buttons.

**3. Instant triage.** `ROJO-ATR-GAS` = 🔴 red · trapped person · gas leak, with people affected,
explosion risk and the help needed.

**4. What to do now — read aloud.** Verified steps, most urgent first (*"Do not light matches or use
switches"*), spoken by the phone's offline voice so nobody has to read under stress.

**5. Signal returns → delivered.** The queued report syncs in **seconds** (≈3.5 s in this recording), gets
a second opinion from Gemini in the cloud and lands live in the command center.

</td>
</tr>
</table>

## 🧠 Hybrid AI, built for every phone

Most people in a disaster zone don't own a flagship. AfterShock picks the **best engine available on this
phone, right now** — and always shows which one it used.

<p align="center"><img src="docs/assets/tiers.svg" alt="Citizen → Gemini Nano on the device, or Gemini in the cloud, or offline rules → emergency report read aloud → queued on the phone → command center when signal returns" width="100%"></p>

| | Tier | When | How |
|---|---|---|---|
| 🟢 | **Gemini Nano on the device** | Compatible phone/PC, with or without signal | Firebase AI Logic `InferenceMode.PREFER_ON_DEVICE` — Web: Chrome Prompt API · Android: AICore via `firebase-ai-ondevice` |
| 🔵 | **Gemini in the cloud** | Any device with some signal | The same hybrid model falls back automatically (`gemini-3.5-flash-lite`, JSON schema output) |
| 🟡 | **Offline rules (no AI)** | No compatible model **and** no signal | Keyword + guided-form triage with the same schema; **re-triaged by Gemini when it syncs** — severity can only go up |

`response.inferenceSource` (`on_device` / `in_cloud`) is stored with every report, so responders know which
engine classified it.

### When the signal comes back

```mermaid
sequenceDiagram
    autonumber
    participant C as 📱 Citizen phone
    participant G as ☁️ Gemini (AI Logic)
    participant F as 🔥 Firestore
    participant R as 🖥️ Command center
    Note over C: Airplane mode — report triaged on the phone,<br/>instructions read aloud, saved in the queue
    C-->>C: signal validated by Android / browser "online"
    C->>G: re-triage reports made by offline rules (max 6 s)
    G-->>C: structured JSON — severity can only go UP
    C->>F: create reports/{id} (Security Rules validate it)
    F-->>R: onSnapshot — live map, grouping, board
    R->>F: responder moves the case → stage_times[status]
```

## 🛡️ The AI only classifies — it never improvises advice

- The model only picks values from **closed lists** (incident types, severities, protocols, resources) and
  returns JSON validated by a **schema**.
- **Safety rules are enforced in code** after every answer (`sanitize.js` / `Sanitize.kt`): a trapped person,
  fire or unconscious victim is always 🔴 RED · two combined hazards with people are 🔴 RED · a gas leak always
  starts with *"no sparks"*. A model mistake can never downplay an emergency.
- Instructions come from a **verified catalog** (`src/ai/protocols.js`, `Protocols.kt`), never from free text.
- Time, GPS, report ID and the emergency code are built **deterministically** by the app.

## 🖥️ Command center for responders

<p align="center"><img src="docs/assets/demo-command.gif" alt="Command center: loading screen, live dark map of Pereira with pulsing cases, KPIs, reports-over-time and incidents-by-type charts, and the Kanban board where every case has a live per-stage stopwatch" width="100%"></p>

- 🗺️ **Live dark map** of Pereira with glowing markers sized by number of reports (red cases pulse).
- 🧩 **Duplicates grouped** into one case (same or related incident within 150 m and 45 min).
- 📈 **Reports over time** and **incidents by type** charts, plus an **AI situation brief** written by Gemini.
- 🗂️ **Kanban board** New → Acknowledged → Dispatched → Resolved, drag & drop, each report of a case movable
  on its own, and a **second-by-second stopwatch per stage** that turns amber and red by severity
  (a 🔴 case waiting 5 minutes is already critical).

## 🔥 Firebase products used

| Product | Use |
|---|---|
| **Firebase AI Logic** | Hybrid inference (`PREFER_ON_DEVICE`) with structured output on Web and Android; cloud-only re-triage; AI situation brief in the command center |
| **App Check** | Required for AI Logic (reCAPTCHA Enterprise on Web, debug provider on the Android hackathon build) |
| **Authentication** | Anonymous sessions for citizens; email/password for responders |
| **Cloud Firestore** | Reports, responder roster, live command center (`onSnapshot`); Security Rules validate every report |
| **Remote Config** | Safety-instruction texts (`protocols_v1`) and command-center stopwatch thresholds (`sla_minutes`) editable live, without a new release; cached on the device so they also apply offline, with the verified catalog as fallback |
| **Firebase Hosting** | Citizen PWA and command center |

## 🗂️ Repository layout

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

## 🚀 Run it yourself

<details>
<summary><b>1. Firebase project</b></summary>

1. Create a Firebase project and enable **AI Logic** (Gemini Developer API), **Authentication**
   (Anonymous + Email/Password), **Cloud Firestore** and **Hosting**.
2. Register a **Web app** and an **Android app** (package `app.aftershock`).
3. **App Check:** Web → reCAPTCHA Enterprise provider; Android → debug provider (register the debug token).
4. Deploy the rules: `npx firebase deploy --only firestore:rules`.

</details>

<details>
<summary><b>2. Web (citizen app + command center)</b></summary>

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

</details>

<details>
<summary><b>3. Android</b></summary>

Requirements: Android SDK (compileSdk 36), JDK 17+, minSdk 26.

```bash
cd android
# 1. put your google-services.json in android/app/
# 2. App Check debug token (local, never commit it): android/app/src/main/res/values/appcheck_debug.xml
#    <resources><string name="firebase_app_check_debug_token">YOUR-UUID</string></resources>
#    and register it: npx firebase appcheck:debugtokens:create YOUR-UUID --app <android-app-id>
bash ../tools/get-vosk-models.sh   # once: offline speech models (Vosk, English + Spanish)
./gradlew assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

Gemini Nano runs on AICore-compatible phones (e.g. recent Pixel and Galaxy flagships); every other phone
uses the cloud or local tiers. Dictation works offline on any phone: with signal it uses the system recognizer; without signal (or without
the system's offline language pack) it uses **Vosk** models bundled in the app (English and Spanish).

</details>

<details>
<summary><b>4. Demo data (optional)</b></summary>

```bash
npx vite --port 5173 &
node tools/seed-demo.mjs   # fictitious reports in Pereira, through the real triage tiers, tagged demo: true
```

</details>

## 🔒 Privacy and safety

- Only the **last 4 digits** of the ID number leave the phone.
- Citizens can only create and read **their own** reports; nobody can delete reports; responders can only
  change status fields (Security Rules).
- No API keys or tokens are committed: the Firebase web config is a set of public identifiers protected by
  App Check and Security Rules; debug tokens and `google-services.json` are git-ignored.

## 📄 License

[Apache License 2.0](LICENSE)
