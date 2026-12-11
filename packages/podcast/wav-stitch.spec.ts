import { describe, expect, test } from "bun:test";
import { stitchWav, WAV_HEADER_SIZE } from "./wav-stitch";

const asciiAt = (bytes: Uint8Array, offset: number, length: number): string =>
  String.fromCharCode(...bytes.subarray(offset, offset + length));

describe("stitchWav", () => {
  test("writes a canonical 44-byte RIFF/WAVE header for 16-bit mono PCM", () => {
    const sampleRate = 24000;
    const chunk = new Uint8Array([1, 2, 3, 4]);
    const wav = stitchWav([chunk], sampleRate, 0);
    const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);

    expect(asciiAt(wav, 0, 4)).toBe("RIFF");
    expect(view.getUint32(4, true)).toBe(36 + chunk.length);
    expect(asciiAt(wav, 8, 4)).toBe("WAVE");
    expect(asciiAt(wav, 12, 4)).toBe("fmt ");
    expect(view.getUint32(16, true)).toBe(16); // fmt chunk size
    expect(view.getUint16(20, true)).toBe(1); // PCM
    expect(view.getUint16(22, true)).toBe(1); // mono
    expect(view.getUint32(24, true)).toBe(sampleRate);
    expect(view.getUint32(28, true)).toBe(sampleRate * 2); // byte rate
    expect(view.getUint16(32, true)).toBe(2); // block align
    expect(view.getUint16(34, true)).toBe(16); // bits per sample
    expect(asciiAt(wav, 36, 4)).toBe("data");
    expect(view.getUint32(40, true)).toBe(chunk.length);
    expect(wav.length).toBe(WAV_HEADER_SIZE + chunk.length);
  });

  test("inserts a zero-filled silence gap of the requested duration between turns", () => {
    const sampleRate = 1000; // 1 sample = 1ms, easy math
    const gapMs = 50; // 50 samples = 100 bytes (16-bit)
    const a = new Uint8Array([9, 9]);
    const b = new Uint8Array([7, 7]);

    const wav = stitchWav([a, b], sampleRate, gapMs);
    const gapBytes = ((sampleRate * gapMs) / 1000) * 2;

    const dataStart = WAV_HEADER_SIZE;
    const gapStart = dataStart + a.length;
    const gap = wav.subarray(gapStart, gapStart + gapBytes);
    expect(gap.every((byte) => byte === 0)).toBe(true);

    const bStart = gapStart + gapBytes;
    expect(Array.from(wav.subarray(bStart, bStart + b.length))).toEqual([7, 7]);
    expect(wav.length).toBe(WAV_HEADER_SIZE + a.length + gapBytes + b.length);
  });

  test("never inserts a gap after the last turn", () => {
    const wav = stitchWav(
      [new Uint8Array([1, 1]), new Uint8Array([2, 2])],
      8000,
      300,
    );
    const lastTwoBytes = wav.subarray(wav.length - 2);
    expect(Array.from(lastTwoBytes)).toEqual([2, 2]);
  });

  test("throws on an empty chunk list rather than emitting a bare header", () => {
    expect(() => stitchWav([], 24000)).toThrow();
  });
});
