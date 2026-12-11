export const DEFAULT_AUDIO_DEVICE_ID = "default";
export const AUDIO_INPUT_DEVICE_KEY = "renkonos.audio.inputDeviceId";
export const AUDIO_OUTPUT_DEVICE_KEY = "renkonos.audio.outputDeviceId";
export const AUDIO_DEVICE_PREFERENCES_CHANGED_EVENT =
  "renkonos-audio-device-preferences-changed";

function readDevicePreference(key: string): string {
  if (typeof window === "undefined") return DEFAULT_AUDIO_DEVICE_ID;
  try {
    return window.localStorage.getItem(key) || DEFAULT_AUDIO_DEVICE_ID;
  } catch {
    return DEFAULT_AUDIO_DEVICE_ID;
  }
}

function writeDevicePreference(key: string, deviceId: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, deviceId);
    window.dispatchEvent(new Event(AUDIO_DEVICE_PREFERENCES_CHANGED_EVENT));
  } catch {
    // Restricted storage should not break voice controls.
  }
}

export const readAudioInputDeviceId = (): string =>
  readDevicePreference(AUDIO_INPUT_DEVICE_KEY);

export const readAudioOutputDeviceId = (): string =>
  readDevicePreference(AUDIO_OUTPUT_DEVICE_KEY);

export function saveAudioInputDeviceId(deviceId: string): void {
  writeDevicePreference(AUDIO_INPUT_DEVICE_KEY, deviceId);
}

export function saveAudioOutputDeviceId(deviceId: string): void {
  writeDevicePreference(AUDIO_OUTPUT_DEVICE_KEY, deviceId);
}
