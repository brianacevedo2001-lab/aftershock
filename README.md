# AfterShock

> **AfterShock thinks locally when the network is gone, and syncs when it comes back.**

Built for the **#BuildHybridAI 2026** hackathon (Firebase AI Logic — hybrid inference).

## The problem

After an earthquake, hurricane or flood, mobile networks collapse exactly when people need help most.
Citizens don't know what to do, and rescuers don't know where people are trapped.

## The solution

A citizen types or says a short note — *"my neighbor is trapped, I smell gas"*. AfterShock turns it into a
structured emergency report (severity, emergency code, risks, resources needed) and immediately shows
**verified** safety instructions. The report is queued on the phone and **sent automatically when signal
returns**. In the cloud, duplicates are grouped, prioritized and placed on a command-center map.

### Built for every phone, not just flagships

Most people in a disaster zone don't own a high-end phone. AfterShock picks the best tier available, automatically:

| Tier | When | What happens |
|---|---|---|
| 1. **Gemini Nano on-device** | Compatible device, with or without signal | Full AI triage, fully offline |
| 2. **Gemini in the cloud** (same hybrid SDK) | Any device with some signal | Same triage, transparent to the user |
| 3. **Local rule-based triage** | Low-end device **and** no signal | Big-button guided form + keyword detection → same report schema, same safety instructions. Re-triaged by Gemini in the cloud once it syncs |

### Design principle: the AI only classifies

The model only picks values from closed lists (enums). It never invents data and never writes safety
advice: instructions come from a verified catalog (`src/ai/protocols.js`). Time, GPS, reporter profile,
report ID and the emergency code (e.g. `ROJO-ATR-GAS` = red severity, trapped person, gas leak) are built deterministically by the app.

## Firebase products used

- **Firebase AI Logic** — hybrid inference (`PREFER_ON_DEVICE`) with structured JSON output on Web and Android
- **App Check** — required for AI Logic
- **Authentication** — anonymous for citizens, email/password for responders
- **Cloud Firestore** — offline persistence acts as the sync queue
- **Remote Config** — safety protocols and thresholds without a new release
- **Firebase Hosting** — command center

## Repository layout

```
src/
  firebase-config.js     Web Firebase config (public identifiers)
  ai/report.js           Hybrid report engine (Web): schema, model, prompt, report assembly
  ai/protocols.js        Verified safety-instruction catalog (en/es); the AI only picks codes
android/app/src/main/java/app/aftershock/ai/
  ReportEngine.kt        Hybrid report engine (Android, Kotlin)
```

## Requirements

- **Web on-device:** desktop Chrome 139+ with `chrome://flags/#prompt-api-for-gemini-nano-multimodal-input` enabled; Firebase JS SDK 12.5.0+.
- **Android:** minSdk 26. Gemini Nano runs on AICore-compatible devices; every other device uses the cloud or local tiers.

## Status

🚧 Work in progress — setup instructions will be completed before submission.

## License

[Apache License 2.0](LICENSE)
