// Reads the safety instructions aloud with the phone's own text-to-speech (Web Speech API).
// Works offline with the voices installed on the device, costs no data and runs on low-end phones.
// Chrome only lets a page speak after a user gesture, so unlock() is called from the "Send report" tap.

const synth = globalThis.speechSynthesis;
export const voiceSupported = Boolean(synth && globalThis.SpeechSynthesisUtterance);

let voices = [];
const loadVoices = () => { voices = synth?.getVoices() ?? []; };
if (voiceSupported) { loadVoices(); synth.addEventListener?.("voiceschanged", loadVoices); }

// Prefer an installed (offline) voice in the app language, then any voice in that language.
function pickVoice(lang) {
  const base = lang.slice(0, 2);
  const exact = (v) => v.lang?.replace("_", "-").toLowerCase() === lang.toLowerCase();
  const same = (v) => v.lang?.toLowerCase().startsWith(base);
  return voices.find((v) => exact(v) && v.localService) ?? voices.find((v) => same(v) && v.localService)
    ?? voices.find(exact) ?? voices.find(same) ?? null;
}

let unlocked = false;
export function unlock() {
  if (!voiceSupported || unlocked) return;
  unlocked = true;
  const u = new SpeechSynthesisUtterance(" ");
  u.volume = 0;
  synth.speak(u);
}

let run = 0;
export function stop() {
  run++;
  if (voiceSupported) synth.cancel();
}
export const speaking = () => voiceSupported && (synth.speaking || synth.pending);

/**
 * Speak a list of lines one after another.
 * @param {string[]} lines
 * @param {{lang: string, onLine?: (i: number) => void, onEnd?: (completed: boolean) => void}} opts
 */
export function speakLines(lines, { lang, onLine, onEnd }) {
  if (!voiceSupported || !lines.length) { onEnd?.(false); return; }
  stop();
  const id = run;
  const voice = pickVoice(lang);
  lines.forEach((text, i) => {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = voice?.lang ?? lang;
    if (voice) u.voice = voice;
    u.rate = 0.95; // calm and clear for someone under stress
    u.onstart = () => { if (id === run) onLine?.(i); };
    if (i === lines.length - 1) {
      u.onend = () => { if (id === run) onEnd?.(true); };
      u.onerror = () => { if (id === run) onEnd?.(false); };
    }
    synth.speak(u);
  });
}
