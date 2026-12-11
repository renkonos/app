import { fromPromise } from "@onrails/result";
import {
  DEFAULT_TTS_VOICE_ID,
  readTtsVoicePreference,
} from "~/lib/voice-settings";
import type { AudioChunk, FetchAudio } from "./audio-queue";

/** Clean up markdown symbols and formatting so SpeechSynthesis sounds smooth and conversational. */
export const cleanTextForSpeech = (text: string): string =>
  text
    // Replace code blocks with brief transition phrase
    .replace(/```[\s\S]*?```/g, " code block. ")
    // Remove inline code ticks
    .replace(/`([^`]+)`/g, "$1")
    // Replace markdown links with just the link text
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    // Remove header markers (#, ##, etc.)
    .replace(/^#{1,6}\s+/gm, "")
    // Remove bold and italic formatting
    .replace(/(\*\*|__)(.*?)\1/g, "$2")
    .replace(/(\*|_)(.*?)\1/g, "$2")
    // Remove bullet and numbered list prefixes
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*\d+\.\s+/gm, "")
    // Replace repetitive dashes/underscores
    .replace(/[-_]{2,}/g, " ")
    // Normalize whitespace
    .replace(/\s+/g, " ")
    .trim();

/**
 * Select the highest-quality available English voice from SpeechSynthesis.
 * Prioritizes natural neural voices (Microsoft Natural, Google, Siri, Samantha, Ava, Premium, etc.)
 * over generic legacy default voices.
 */
function getBestWebSpeechVoice(): SpeechSynthesisVoice | null {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    return null;
  }
  const voices = window.speechSynthesis.getVoices();
  if (!voices || voices.length === 0) return null;

  // 1. High-quality neural / natural / enhanced voices
  const premium = voices.find(
    (v) =>
      v.lang.startsWith("en") &&
      (v.name.includes("Natural") ||
        v.name.includes("Enhanced") ||
        v.name.includes("Premium") ||
        v.name.includes("Online (Natural)") ||
        v.name.includes("Google") ||
        v.name.includes("Siri") ||
        v.name.includes("Samantha") ||
        v.name.includes("Ava") ||
        v.name.includes("Karen") ||
        v.name.includes("Daniel")),
  );
  if (premium) return premium;

  // 2. Default English voice
  const defaultEnglish = voices.find(
    (v) => v.lang.startsWith("en") && v.default,
  );
  if (defaultEnglish) return defaultEnglish;

  // 3. Any English voice
  const english = voices.find((v) => v.lang.startsWith("en"));
  return english ? english : (voices[0] ?? null);
}

// Warm up voices when SpeechSynthesis initializes asynchronously in Chrome/Safari
if (typeof window !== "undefined" && "speechSynthesis" in window) {
  window.speechSynthesis.onvoiceschanged = () => {
    window.speechSynthesis.getVoices();
  };
}

/** Speak a single sentence using the browser OS native Web Speech API with smooth formatting & natural voice. */
const speakNative = (rawText: string, signal: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      return reject(new Error("Native speech synthesis unavailable"));
    }
    if (signal.aborted) return resolve();

    const text = cleanTextForSpeech(rawText);
    if (!text) return resolve();

    const utterance = new SpeechSynthesisUtterance(text);
    const voice = getBestWebSpeechVoice();
    if (voice) {
      utterance.voice = voice;
      utterance.lang = voice.lang;
    }
    // Rate 0.98 gives a natural, un-rushed speech rhythm
    utterance.rate = 0.98;
    utterance.pitch = 1.0;

    const onAbort = () => {
      window.speechSynthesis.cancel();
      resolve();
    };

    signal.addEventListener("abort", onAbort, { once: true });

    utterance.onend = () => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    };

    utterance.onerror = (event) => {
      signal.removeEventListener("abort", onAbort);
      reject(new Error(`Native speech synthesis failed: ${event.error}`));
    };

    window.speechSynthesis.speak(utterance);
  });

const DEFAULT_SAMPLE_RATE = 24000;

const toError = (cause: unknown): Error =>
  cause instanceof Error ? cause : new Error(String(cause));

const fetchSidecarResponse = (text: string, signal: AbortSignal) => {
  const voice = readTtsVoicePreference();
  return fromPromise(
    fetch("/api/voice/tts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        text,
        ...(voice === DEFAULT_TTS_VOICE_ID ? {} : { voice }),
      }),
      signal,
    }),
    toError,
  )
    .map((response) => (response.ok ? response : null))
    .unwrapOr(null);
};

/**
 * Accumulates raw 16-bit signed little-endian PCM bytes across network reads
 * (which can split mid-sample) and emits normalized Float32 samples as full
 * pairs become available.
 */
function createPcmDecoder() {
  let leftover: Uint8Array | null = null;
  return (bytes: Uint8Array): Float32Array<ArrayBuffer> | null => {
    let buf = bytes;
    if (leftover) {
      const merged = new Uint8Array(leftover.length + bytes.length);
      merged.set(leftover);
      merged.set(bytes, leftover.length);
      buf = merged;
      leftover = null;
    }
    const usable = buf.length - (buf.length % 2);
    if (usable < buf.length) leftover = buf.slice(usable);
    if (usable === 0) return null;
    const view = new DataView(buf.buffer, buf.byteOffset, usable);
    const samples = new Float32Array(usable / 2);
    for (let i = 0; i < samples.length; i++) {
      samples[i] = view.getInt16(i * 2, true) / 32768;
    }
    return samples;
  };
}

/** Reads the proxied sidecar response body as a stream of decoded PCM chunks. */
async function* readPcmChunks(
  response: Response,
  sampleRate: number,
  signal: AbortSignal,
): AsyncGenerator<AudioChunk> {
  const reader = response.body?.getReader();
  if (!reader) return;
  const decode = createPcmDecoder();
  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (done) return;
      const samples = decode(value);
      if (samples) yield { samples, sampleRate };
    }
  } finally {
    reader.releaseLock();
  }
}

/**
 * Synthesizes speech for one sentence. Prefers the dashboard TTS proxy
 * (`/api/voice/tts`), which forwards to the sidecar (pocket-tts) and streams
 * back raw PCM as it renders — playback of a sentence can start before the
 * sidecar has finished synthesizing all of it. Falls back to OS native
 * window.speechSynthesis when the sidecar is unconfigured or unreachable.
 */
export const fetchTtsAudio: FetchAudio = async function* (text, signal) {
  const response = await fetchSidecarResponse(text, signal);

  if (response) {
    const sampleRate =
      Number(response.headers.get("x-sample-rate")) || DEFAULT_SAMPLE_RATE;
    let receivedPcm = false;
    try {
      for await (const chunk of readPcmChunks(response, sampleRate, signal)) {
        receivedPcm = true;
        yield chunk;
      }
      return;
    } catch (error) {
      // Once PCM has been queued, the native fallback would overlap it. Let
      // AudioQueue stop the already scheduled sources and surface the error.
      if (receivedPcm) throw error;
    }
  }

  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    await speakNative(text, signal);
    return;
  }

  throw new Error(
    "Text-to-speech service and OS native fallback are unavailable.",
  );
};
