import { afterEach, describe, expect, it } from "bun:test";
import {
  DEFAULT_TTS_VOICE_ID,
  readTtsVoicePreference,
  saveTtsVoicePreference,
} from "./voice-settings";

const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");

const stubStorage = (): void => {
  const store = new Map<string, string>();
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      localStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => store.set(key, value),
      },
    },
  });
};

afterEach(() => {
  if (originalWindow) {
    Object.defineProperty(globalThis, "window", originalWindow);
  } else {
    Reflect.deleteProperty(globalThis, "window");
  }
});

describe("readTtsVoicePreference", () => {
  it.each([
    ["marius", "marius"],
    ["cosette", DEFAULT_TTS_VOICE_ID],
    ["jean", DEFAULT_TTS_VOICE_ID],
  ])("reads a saved %s as %s", (saved, expected) => {
    stubStorage();
    saveTtsVoicePreference(saved);
    expect(readTtsVoicePreference()).toBe(expected);
  });
});
