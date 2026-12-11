import { describe, expect, it } from "bun:test";
import {
  availablePreference,
  deviceLabel,
  deviceOptions,
  hasUnlabeledDevices,
} from "./audio-settings-card";

const mic = (overrides: Partial<MediaDeviceInfo> = {}): MediaDeviceInfo =>
  ({
    deviceId: "mic-1",
    groupId: "group-1",
    kind: "audioinput",
    label: "Built-in Microphone",
    toJSON: () => ({}),
    ...overrides,
  }) as MediaDeviceInfo;

const speaker = (overrides: Partial<MediaDeviceInfo> = {}): MediaDeviceInfo =>
  ({
    deviceId: "speaker-1",
    groupId: "group-1",
    kind: "audiooutput",
    label: "Built-in Speaker",
    toJSON: () => ({}),
    ...overrides,
  }) as MediaDeviceInfo;

describe("deviceLabel", () => {
  it("uses the real label when present", () => {
    expect(deviceLabel(mic(), "input", 0)).toBe("Built-in Microphone");
  });

  it("falls back to a generic numbered label when blank (no permission granted yet)", () => {
    expect(deviceLabel(mic({ label: "" }), "input", 0)).toBe("Microphone 1");
    expect(deviceLabel(speaker({ label: "" }), "output", 2)).toBe("Speaker 3");
  });
});

describe("deviceOptions", () => {
  it("always includes the system default first", () => {
    expect(deviceOptions([], "input")).toEqual([
      { id: "default", label: "System default" },
    ]);
  });

  it("filters by kind and maps labels", () => {
    const devices = [mic(), speaker()];
    expect(deviceOptions(devices, "input")).toEqual([
      { id: "default", label: "System default" },
      { id: "mic-1", label: "Built-in Microphone" },
    ]);
  });
});

describe("availablePreference", () => {
  const options = [
    { id: "default", label: "System default" },
    { id: "mic-1", label: "Built-in Microphone" },
  ];

  it("keeps a preference still present in the catalog", () => {
    expect(availablePreference("mic-1", options)).toBe("mic-1");
  });

  it("falls back to the default when the preferred device disappeared", () => {
    expect(availablePreference("unplugged-mic", options)).toBe("default");
  });
});

describe("hasUnlabeledDevices", () => {
  it("is false once devices carry real labels", () => {
    expect(hasUnlabeledDevices([mic(), speaker()])).toBe(false);
  });

  it("is true when an audio device is present but unlabeled (no permission yet)", () => {
    expect(hasUnlabeledDevices([mic({ label: "" }), speaker()])).toBe(true);
  });

  it("ignores non-audio devices", () => {
    expect(
      hasUnlabeledDevices([
        { kind: "videoinput", label: "" } as MediaDeviceInfo,
      ]),
    ).toBe(false);
  });
});
