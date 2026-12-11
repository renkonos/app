/**
 * Minimal WAV encoder for stitching the podcast command's per-turn TTS
 * output into one file. There is no existing WAV encoder anywhere in this
 * repo (grep for RIFF/WAVE returns nothing), so this is genuinely new,
 * self-contained code — 16-bit signed little-endian PCM, mono, the only
 * shape the pocket-tts sidecar emits.
 */

const CHANNELS = 1;
const BYTES_PER_SAMPLE = 2;
const BITS_PER_SAMPLE = BYTES_PER_SAMPLE * 8;
const DEFAULT_GAP_MS = 300;

/** Size in bytes of the canonical 44-byte WAV header this module writes. */
export const WAV_HEADER_SIZE = 44;

function writeAsciiString(view: DataView, offset: number, value: string): void {
  for (let i = 0; i < value.length; i++) {
    view.setUint8(offset + i, value.charCodeAt(i));
  }
}

/**
 * Canonical 44-byte RIFF/WAVE header for 16-bit mono PCM at `sampleRate`,
 * describing `dataLength` bytes of audio to follow.
 */
function writeWavHeader(dataLength: number, sampleRate: number): Uint8Array {
  const buffer = new ArrayBuffer(WAV_HEADER_SIZE);
  const view = new DataView(buffer);
  const blockAlign = CHANNELS * BYTES_PER_SAMPLE;
  const byteRate = sampleRate * blockAlign;

  writeAsciiString(view, 0, "RIFF");
  view.setUint32(4, 36 + dataLength, true);
  writeAsciiString(view, 8, "WAVE");
  writeAsciiString(view, 12, "fmt ");
  view.setUint32(16, 16, true); // fmt chunk size
  view.setUint16(20, 1, true); // audio format: 1 = PCM
  view.setUint16(22, CHANNELS, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, BITS_PER_SAMPLE, true);
  writeAsciiString(view, 36, "data");
  view.setUint32(40, dataLength, true);

  return new Uint8Array(buffer);
}

/** `ms` of digital silence at `sampleRate` — an all-zero PCM buffer. */
function silenceBytes(sampleRate: number, ms: number): Uint8Array {
  const sampleCount = Math.round((sampleRate * ms) / 1000);
  return new Uint8Array(sampleCount * BYTES_PER_SAMPLE);
}

/**
 * Concatenates per-turn 16-bit mono PCM buffers with a short silence gap
 * between turns, then wraps the result once in a WAV header. Buffering the
 * whole episode in memory is fine: 5 minutes at 24kHz/16-bit mono is ~14 MB.
 */
export function stitchWav(
  pcmChunks: Uint8Array[],
  sampleRate: number,
  gapMs: number = DEFAULT_GAP_MS,
): Uint8Array {
  if (pcmChunks.length === 0) {
    throw new Error("stitchWav: at least one PCM chunk is required");
  }

  const gap = silenceBytes(sampleRate, gapMs);
  const dataLength =
    pcmChunks.reduce((total, chunk) => total + chunk.length, 0) +
    gap.length * (pcmChunks.length - 1);

  const out = new Uint8Array(WAV_HEADER_SIZE + dataLength);
  out.set(writeWavHeader(dataLength, sampleRate), 0);

  let offset = WAV_HEADER_SIZE;
  pcmChunks.forEach((chunk, i) => {
    out.set(chunk, offset);
    offset += chunk.length;
    if (i < pcmChunks.length - 1) {
      out.set(gap, offset);
      offset += gap.length;
    }
  });

  return out;
}
