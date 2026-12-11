import { describe, expect, it } from "bun:test";
import { chooseRecordingMimeType } from "./use-dictation";

describe("chooseRecordingMimeType", () => {
  it("prefers WebM/Opus when the browser supports it", () => {
    expect(
      chooseRecordingMimeType((mimeType) => mimeType === "audio/webm"),
    ).toBe("audio/webm");
  });

  it("uses MP4 when WebM is unavailable", () => {
    expect(
      chooseRecordingMimeType((mimeType) => mimeType === "audio/mp4"),
    ).toBe("audio/mp4");
  });

  it("returns undefined when no recording codec is available", () => {
    expect(chooseRecordingMimeType(() => false)).toBeUndefined();
  });
});
