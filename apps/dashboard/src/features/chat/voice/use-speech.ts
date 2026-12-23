import type { UIMessage } from "@tanstack/ai";
import { useHydrated } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AUDIO_DEVICE_PREFERENCES_CHANGED_EVENT,
  readAudioOutputDeviceId,
} from "~/lib/audio-settings";
import {
  readAutoSpeakDefault,
  saveAutoSpeakDefault,
} from "~/lib/voice-settings";
import type { ChatStatus } from "../message-list";
import { extractAssistantText } from "./assistant-text";
import { type AudioQueue, createAudioQueue } from "./audio-queue";
import { flushRemainder, takeSentences } from "./sentence-chunker";
import { fetchTtsAudio } from "./tts-client";

/**
 * Enqueue sentences that have completed since `from`, and — when the turn has
 * `settled` — flush the trailing fragment too. Returns the new consumed offset.
 */
function streamSentences(
  queue: AudioQueue,
  text: string,
  from: number,
  settled: boolean,
): number {
  const { sentences, consumed } = takeSentences(text, from);
  for (const sentence of sentences) queue.enqueue(sentence);
  if (!settled) return consumed;
  for (const sentence of flushRemainder(text, consumed))
    queue.enqueue(sentence);
  return text.length;
}

type UseSpeechParams = {
  /** Whether the TTS sidecar is configured (capability flag from the server). */
  enabled: boolean;
  messages: UIMessage[];
  status: ChatStatus;
  onError?: (error: unknown) => void;
};

export type SpeechController = {
  /** True only when the sidecar is configured — the UI gates controls on this. */
  available: boolean;
  autoSpeak: boolean;
  toggleAutoSpeak: () => void;
  /** Id of the message currently being spoken, or null. */
  speakingMessageId: string | null;
  /** Play (or stop, if already playing) a specific finished message. */
  speak: (message: UIMessage) => void;
  stop: () => void;
};

/**
 * Owns the single `AudioContext` playback queue and the progress bookkeeping
 * that both entry points (auto-speak + manual replay) share, so they never
 * overlap. Kept separate from the orchestration below to stay small.
 */
function useSpeechEngine(onError?: (error: unknown) => void) {
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(
    null,
  );
  const queueRef = useRef<AudioQueue | null>(null);
  const autoSpokenIdRef = useRef<string | null>(null);
  const consumedRef = useRef(0);

  const ensureQueue = useCallback((): AudioQueue => {
    queueRef.current ??= createAudioQueue({
      fetchAudio: fetchTtsAudio,
      outputDeviceId: readAudioOutputDeviceId(),
      onIdle: () => setSpeakingMessageId(null),
      onError,
    });
    return queueRef.current;
  }, [onError]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const resetQueue = () => {
      queueRef.current?.stop();
      queueRef.current = null;
      autoSpokenIdRef.current = null;
      consumedRef.current = 0;
      setSpeakingMessageId(null);
    };
    window.addEventListener(AUDIO_DEVICE_PREFERENCES_CHANGED_EVENT, resetQueue);
    return () =>
      window.removeEventListener(
        AUDIO_DEVICE_PREFERENCES_CHANGED_EVENT,
        resetQueue,
      );
  }, []);

  const stop = useCallback(() => {
    queueRef.current?.stop();
    autoSpokenIdRef.current = null;
    consumedRef.current = 0;
    setSpeakingMessageId(null);
  }, []);

  // Tear the queue down on unmount.
  useEffect(() => () => queueRef.current?.stop(), []);

  return {
    speakingMessageId,
    setSpeakingMessageId,
    ensureQueue,
    stop,
    autoSpokenIdRef,
    consumedRef,
  };
}

type Engine = ReturnType<typeof useSpeechEngine>;

/** Drive auto-speak from the streaming turn and interrupt on a new user turn. */
function useAutoSpeak(
  engine: Engine,
  enabled: boolean,
  autoSpeak: boolean,
  messages: UIMessage[],
  status: ChatStatus,
) {
  const {
    ensureQueue,
    stop,
    autoSpokenIdRef,
    consumedRef,
    setSpeakingMessageId,
  } = engine;

  useEffect(() => {
    const isTtsSupported =
      enabled || (typeof window !== "undefined" && "speechSynthesis" in window);
    if (!isTtsSupported || !autoSpeak) return;
    const last = messages.at(-1);
    if (last?.role !== "assistant") return;
    const text = extractAssistantText(last);
    if (autoSpokenIdRef.current !== last.id) {
      autoSpokenIdRef.current = last.id;
      consumedRef.current = 0;
      setSpeakingMessageId(last.id);
    }
    consumedRef.current = streamSentences(
      ensureQueue(),
      text,
      consumedRef.current,
      status === "ready" || status === "error",
    );
  }, [
    enabled,
    autoSpeak,
    messages,
    status,
    ensureQueue,
    autoSpokenIdRef,
    consumedRef,
    setSpeakingMessageId,
  ]);

  useEffect(() => {
    if (status === "submitted") stop();
  }, [status, stop]);
}

/**
 * Text-to-speech for the chat: buffers the streamed assistant reply into
 * sentences and plays them through a single gapless `AudioContext` queue.
 * Auto-speak follows the in-flight turn; `speak(message)` replays a finished
 * message (toggling off if it is already playing). Playback only ever starts
 * from a user gesture or an explicit toggle, satisfying the autoplay policy.
 */
export function useSpeech({
  enabled,
  messages,
  status,
  onError,
}: UseSpeechParams): SpeechController {
  const [autoSpeak, setAutoSpeak] = useState(readAutoSpeakDefault);
  const engine = useSpeechEngine(onError);
  const hydrated = useHydrated();
  const { speakingMessageId, setSpeakingMessageId, ensureQueue, stop } = engine;

  const speak = useCallback(
    (message: UIMessage) => {
      const isTtsSupported =
        enabled ||
        (typeof window !== "undefined" && "speechSynthesis" in window);
      if (!isTtsSupported) return;
      // Clicking the speaker on the message already playing stops it.
      if (speakingMessageId === message.id) {
        stop();
        return;
      }
      stop();
      const text = extractAssistantText(message);
      if (!text) return;
      setSpeakingMessageId(message.id);
      streamSentences(ensureQueue(), text, 0, true);
    },
    [enabled, speakingMessageId, stop, ensureQueue, setSpeakingMessageId],
  );

  const toggleAutoSpeak = useCallback(() => {
    setAutoSpeak((prev) => {
      const next = !prev;
      saveAutoSpeakDefault(next);
      if (!next) stop();
      return next;
    });
  }, [stop]);

  useAutoSpeak(engine, enabled, autoSpeak, messages, status);

  return {
    // The server cannot see browser speech, so hydration must not show it yet.
    available: enabled || (hydrated && "speechSynthesis" in window),
    autoSpeak,
    toggleAutoSpeak,
    speakingMessageId,
    speak,
    stop,
  };
}
