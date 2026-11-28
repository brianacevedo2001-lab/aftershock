# AfterShock — Devpost submission

**Tagline:** AfterShock turns what someone says or types into an AI-triaged emergency report — on the phone, with no signal.

**Platforms:** Android (native Kotlin) · Web (Chrome PWA)

**Links:**
- Web app (citizen): https://aftershock-3712b.web.app
- Command center (responders): https://aftershock-3712b.web.app/command
- Android APK: https://github.com/brianacevedo2001-lab/aftershock/releases/tag/v1.0.0
- Code (Apache 2.0): https://github.com/brianacevedo2001-lab/aftershock

---

## Inspiration — the problem

On **August 10, 2026**, an earthquake left **304 people dead** in Colombia. **Pereira** was among the
hardest-hit cities: **98 dead, 259 injured, 132 missing** and about **120,000 people affected**, with 32,200
damaged homes and hospitals at 98% occupancy ([UNGRD figures via Citytv](https://citytv.eltiempo.com/noticias/nacional/terremoto-en-colombia-deja-304-muertos-y-mantiene-pereira-entre-las-zonas-mas-afectadas_94404)).

In the first minutes after a quake like this, people don't know what to do. A neighbor is trapped, it smells
of gas, and the phone shows no signal or the lines are jammed. Calls don't go through, and rescuers don't know
where people are trapped or which emergency to attend first. Emergency guides are long, and nobody can read
them under shock.

This is personal: Pereira is our city. Most people in a disaster zone also don't own a flagship phone. We
wanted AI that helps *in that moment*: offline, on any phone.

## The solution

AfterShock turns those first minutes into action. You **say or type what is happening** — or tap a big
button — and AI **on the phone** turns it into an emergency report: how serious it is, what the risks are and
what help is needed. It immediately **reads the safety steps aloud**, even without internet or data. The report
waits on the phone and **reaches rescuers the moment signal returns**, already prioritized and on a live map.
You just say what you see; AfterShock makes sure help knows.

## What it does

**For citizens (Android app + Web PWA):**
- Say or type what is happening — *"my neighbor is trapped and I smell gas"* — or tap big buttons
  (trapped, injured, unconscious, gas, fire, collapse, flooding, safe).
- AfterShock turns it into a **structured emergency report**: severity, an emergency code (`ROJO-ATR-GAS` =
  red, trapped person, gas leak), people affected, victim status, explosion risk and the help needed.
- It immediately shows **verified safety instructions**, most urgent first ("Do not light matches or use
  switches"), and **reads them aloud** with the phone's offline voice, so a person under stress doesn't have
  to read.
- The report is **saved on the phone** and **sent automatically the moment signal returns**, with GPS
  (which works without data). The app always shows which engine analyzed it.

**For responders (command center):**
- Live map of cases, duplicates **grouped** into one case (same or related incident within 150 m / 45 min),
  reports-over-time and incidents-by-type charts, and an **AI situation brief**.
- A Kanban **board** by status (New → Acknowledged → Dispatched → Resolved) where every card has a
  **live per-stage stopwatch** that turns amber and red according to the severity — a red case waiting
  5 minutes is already critical. Each report of a grouped case can be moved on its own.

## How we used Firebase AI Logic (hybrid inference)

AfterShock picks the best engine available on **this** device, **right now**:

| Tier | When | Implementation |
|---|---|---|
| 1. Gemini Nano on the device | Compatible device, with or without signal | `InferenceMode.PREFER_ON_DEVICE` — Web: Chrome Prompt API; Android: AICore via `firebase-ai-ondevice` |
| 2. Gemini in the cloud | Any device with signal | The same hybrid model falls back automatically (`gemini-3.5-flash-lite`, JSON schema output) |
| 3. Local rules | No on-device model and no signal | Keyword + guided-form triage with the same schema; re-triaged by Gemini in the cloud when it syncs |

- **Structured output** in both modes: a response schema with closed enums (incident types, severities,
  protocols, resources). `response.inferenceSource` is stored with every report.
- **The AI only classifies.** It never writes safety advice: instructions come from a verified catalog, and
  safety rules are enforced **in code** after every answer (a trapped person or fire is always RED; two
  combined hazards with people are RED; a gas leak always starts with "no sparks"). A model mistake can
  never downplay an emergency.
- When signal returns, reports classified offline by local rules get a **cloud re-triage** before upload —
  severity can only go up.
- The command center uses AI Logic too: a hybrid model writes the situation brief from the open cases.

**Other Firebase products:** App Check (reCAPTCHA Enterprise on Web, debug provider on Android),
Authentication (anonymous citizens, email/password responders), Cloud Firestore (reports + live command
center, Security Rules validate every report), **Remote Config** (safety-instruction texts and the command
center's stopwatch thresholds are editable live, cached on the device so they also apply offline, with the
verified catalog as fallback) and Firebase Hosting.

## How we built it

Built with **Claude Code** as the coding agent (code, Android port, Playwright end-to-end tests), on Firebase
AI Logic end to end.

- **Android:** native Kotlin + Jetpack Compose, Firebase AI Logic 18.2 + `firebase-ai-ondevice`, offline
  queue that delivers to Firestore when Android validates internet, offline TextToSpeech, and in-app
  **offline dictation** with Android's on-device speech recognizer.
- **Web:** an offline-first PWA (service worker) with Firebase JS SDK 13 hybrid inference, View Transitions
  and motion that respects `prefers-reduced-motion`, built to fit any phone screen without scrolling.
- **Command center:** Leaflet with a dark basemap, canvas charts without libraries, clustering with
  union-find, live Firestore listeners.
- **Same contract everywhere:** Android, Web, cloud and local rules all produce the exact same report shape,
  so both apps feed the same command center.
- **Tested:** unit tests for the local triage (including negations like *"nobody is hurt"*) and clustering,
  plus a Playwright end-to-end test: offline report → airplane mode → signal returns → delivered to Firestore.

## Challenges we ran into

- **Designing for the phone people actually have.** Our own test phone (Redmi Note 11) can't run Gemini Nano,
  which forced the three-tier design and a genuinely useful no-AI fallback instead of an error screen.
- **Never downplaying an emergency.** Small models can misjudge severity, so safety rules live in code and
  severity can only be escalated.
- **Offline voice in and out.** The system voice-search screen needs internet, so dictation runs inside the
  app with the on-device recognizer, and instructions are read with offline speech synthesis.
- **Language.** Local rules had to understand Spanish negations ("sin heridas", "nadie herido") so a "we are
  safe" report doesn't raise a false red alert.

## Accomplishments that we're proud of

- A complete product, not a demo: two citizen apps (Android + Web) and a responder command center, end to end.
- It works in airplane mode on a budget phone: report → instructions read aloud → queued → delivered when
  signal returns, in seconds.
- The AI is useful *and* safe: closed lists, schema output, safety rules in code, verified instructions.

## What we learned

Hybrid inference is most valuable exactly where connectivity is worst. The right design is not "on-device
or cloud" but **graceful degradation**: the best model available, a transparent label of which one ran, and
a fallback that still helps.

## What's next

- Validate every safety instruction with the Colombian Red Cross and UNGRD, and add local languages.
- Mesh / SMS relay to move reports between phones when there is no network at all.
- Pilot with a municipal emergency office in Pereira.

## Built with

firebase-ai-logic · gemini-nano · gemini · firebase-app-check · firebase-authentication · cloud-firestore ·
firebase-hosting · kotlin · jetpack-compose · android · javascript · pwa · leaflet · playwright
