import { describe, expect, it } from "bun:test";
import {
  DEFAULT_AUDIO_DEVICE_ID,
  readAudioInputDeviceId,
  readAudioOutputDeviceId,
} from "./audio-settings";

describe("audio settings", () => {
  it("uses the system default during SSR", () => {
    expect(readAudioInputDeviceId()).toBe(DEFAULT_AUDIO_DEVICE_ID);
    expect(readAudioOutputDeviceId()).toBe(DEFAULT_AUDIO_DEVICE_ID);
  });
});
