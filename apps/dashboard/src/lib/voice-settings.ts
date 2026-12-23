/**
 * Client-only voice preferences for chat TTS: which voice preset the sidecar
 * should use, and whether assistant replies auto-speak by default. Neither is
 * part of `Settings` (packages/core) — per-browser localStorage preferences,
 * not env-configured sidecar wiring, so they never touch the settings save
 * round-trip or the sidecar-secret redaction boundary.
 */

export const DEFAULT_TTS_VOICE_ID = "default";
const TTS_VOICE_KEY = "renkonos.chat.ttsVoice";
const AUTO_SPEAK_KEY = "renkonos.chat.autoSpeak";

/**
 * Named voice presets pocket-tts ships out of the box
 * (kyutai-labs/pocket-tts `_ORIGINS_OF_PREDEFINED_VOICES`). The sidecar also
 * accepts arbitrary wav paths / `hf://` voice URIs, but there's no discovery
 * endpoint for those, so the picker only offers the built-in catalog.
 *
 * `cosette` (Expresso) and `jean` (EARS) are left out: their recordings are
 * CC BY-NC 4.0 (https://huggingface.co/kyutai/tts-voices).
 */
const TTS_VOICE_PRESET_IDS = [
  "alba",
  "anna",
  "azelma",
  "bill_boerst",
  "caro_davy",
  "charles",
  "eponine",
  "estelle",
  "eve",
  "fantine",
  "george",
  "giovanni",
  "javert",
  "jane",
  "juergen",
  "lola",
  "marius",
  "mary",
  "michael",
  "paul",
  "peter_yearsley",
  "rafael",
  "stuart_bell",
  "vera",
] as const;

const presetLabel = (id: string): string =>
  id
    .split("_")
    .map((word) => word[0]?.toUpperCase() + word.slice(1))
    .join(" ");

export const TTS_VOICE_PRESETS: ReadonlyArray<{ id: string; label: string }> = [
  { id: DEFAULT_TTS_VOICE_ID, label: "Sidecar default" },
  ...TTS_VOICE_PRESET_IDS.map((id) => ({ id, label: presetLabel(id) })),
];

function readPreference(key: string, fallback: string): string {
  if (typeof window === "undefined") return fallback;
  try {
    return window.localStorage.getItem(key) || fallback;
  } catch {
    return fallback;
  }
}

function writePreference(key: string, value: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Restricted storage should not break voice controls.
  }
}

/** A saved voice that the catalog no longer offers reads as the default. */
export const readTtsVoicePreference = (): string => {
  const saved = readPreference(TTS_VOICE_KEY, DEFAULT_TTS_VOICE_ID);
  return TTS_VOICE_PRESETS.some(({ id }) => id === saved)
    ? saved
    : DEFAULT_TTS_VOICE_ID;
};

export const saveTtsVoicePreference = (voiceId: string): void =>
  writePreference(TTS_VOICE_KEY, voiceId);

export const readAutoSpeakDefault = (): boolean =>
  readPreference(AUTO_SPEAK_KEY, "false") === "true";

export const saveAutoSpeakDefault = (enabled: boolean): void =>
  writePreference(AUTO_SPEAK_KEY, String(enabled));
