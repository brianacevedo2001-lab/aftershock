#!/usr/bin/env bash
# Downloads the Vosk offline speech models bundled in the Android app (English + Spanish, ~80 MB zipped).
# Run once before building the APK: bash tools/get-vosk-models.sh
set -euo pipefail
A="android/app/src/main/assets"; T="$(mktemp -d)"
mkdir -p "$A"
for pair in "en:vosk-model-small-en-us-0.15" "es:vosk-model-small-es-0.42"; do
  lang="${pair%%:*}"; name="${pair#*:}"
  curl -fsSL -o "$T/$name.zip" "https://alphacephei.com/vosk/models/$name.zip"
  unzip -q -o "$T/$name.zip" -d "$T"
  rm -rf "$A/model-$lang"; mv "$T/$name" "$A/model-$lang"
  echo "$name" > "$A/model-$lang/uuid"
  echo "model-$lang ready"
done
