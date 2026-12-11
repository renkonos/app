import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  DEFAULT_AUDIO_DEVICE_ID,
  readAudioInputDeviceId,
} from "~/lib/audio-settings";

export type DictationState = "idle" | "recording" | "transcribing";

type SpeechRecognitionResultItem = { transcript: string };
type SpeechRecognitionEvent = {
  results: ArrayLike<ArrayLike<SpeechRecognitionResultItem>>;
};
type SpeechRecognitionErrorEvent = { error: string };

const RECORDING_MIME_TYPES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/mp4",
  "audio/ogg;codecs=opus",
] as const;

/** Pick a codec that the current browser can actually encode. */
export const chooseRecordingMimeType = (
  isSupported: (mimeType: string) => boolean,
): string | undefined =>
  RECORDING_MIME_TYPES.find((mimeType) => isSupported(mimeType));

type BrowserSpeechRecognition = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEvent) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

type SpeechRecognitionConstructor = new () => BrowserSpeechRecognition;

function getNativeSpeechRecognition():
  | SpeechRecognitionConstructor
  | undefined {
  if (typeof window === "undefined") return undefined;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition;
}

/** Check if dictation is supported via STT sidecar OR OS native browser Web Speech API. */
export const isDictationSupported = (enabledByServer: boolean): boolean =>
  enabledByServer || getNativeSpeechRecognition() !== undefined;

/** POST the recording to the dashboard STT proxy and return the transcript. */
async function postAudio(blob: Blob): Promise<string> {
  const form = new FormData();
  const extension = blob.type.includes("mp4")
    ? "mp4"
    : blob.type.includes("ogg")
      ? "ogg"
      : "webm";
  form.append("file", blob, `audio.${extension}`);
  const response = await fetch("/api/voice/stt", {
    method: "POST",
    body: form,
  });
  if (!response.ok) throw new Error(`stt proxy responded ${response.status}`);
  const body = (await response.json()) as { text?: unknown };
  return typeof body.text === "string" ? body.text : "";
}

function startNativeRecognition(
  NativeClass: SpeechRecognitionConstructor,
  onTranscript: (text: string) => void,
  setState: (state: DictationState) => void,
): BrowserSpeechRecognition | null {
  try {
    const recognition = new NativeClass();
    recognition.continuous = true;
    recognition.interimResults = false;
    recognition.lang =
      typeof navigator !== "undefined"
        ? navigator.language || "en-US"
        : "en-US";

    let textAcc = "";
    recognition.onresult = (event) => {
      for (let i = 0; i < event.results.length; i++) {
        const item = event.results[i]?.[0];
        if (item?.transcript) {
          textAcc += `${item.transcript} `;
        }
      }
    };
    recognition.onerror = () => {
      toast.error("Dictation failed", {
        description: "Could not transcribe the recording.",
      });
      setState("idle");
    };
    recognition.onend = () => {
      const finalResult = textAcc.trim();
      if (finalResult) onTranscript(finalResult);
      setState("idle");
    };
    recognition.start();
    setState("recording");
    return recognition;
  } catch {
    toast.error("Dictation failed", {
      description: "Browser Speech Recognition could not start.",
    });
    setState("idle");
    return null;
  }
}

export type DictationOptions = {
  autoStopOnSilence?: boolean;
};

type AudioMonitorHandle = {
  stop: () => void;
};

function stopStreamTracks(stream: MediaStream): void {
  for (const track of stream.getTracks()) track.stop();
}

function setupAudioMonitor(
  stream: MediaStream,
  onLevel: (level: number) => void,
  onSilenceTimeout: () => void,
  autoStopOnSilence: boolean,
): AudioMonitorHandle {
  try {
    const AudioCtx =
      window.AudioContext ||
      (
        window as unknown as {
          webkitAudioContext: typeof AudioContext;
        }
      ).webkitAudioContext;
    const audioCtx = new AudioCtx();
    const source = audioCtx.createMediaStreamSource(stream);
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 256;
    source.connect(analyser);

    const bufferLength = analyser.frequencyBinCount;
    const dataArray = new Uint8Array(bufferLength);
    let animFrame: number | null = null;
    let hasSpoken = false;
    let silenceStart: number | null = null;
    let stopped = false;

    const checkVolume = () => {
      if (stopped) return;
      analyser.getByteFrequencyData(dataArray);
      let sum = 0;
      for (let i = 0; i < bufferLength; i++) {
        sum += dataArray[i];
      }
      const average = sum / bufferLength;
      const normalized = Math.min(1, average / 80);
      onLevel(normalized);

      if (normalized > 0.08) {
        hasSpoken = true;
        silenceStart = null;
      } else if (hasSpoken && normalized < 0.03) {
        if (silenceStart === null) {
          silenceStart = performance.now();
        } else if (
          autoStopOnSilence &&
          performance.now() - silenceStart > 1200
        ) {
          onSilenceTimeout();
          return;
        }
      }
      animFrame = requestAnimationFrame(checkVolume);
    };
    checkVolume();

    return {
      stop: () => {
        if (stopped) return;
        stopped = true;
        if (animFrame !== null) cancelAnimationFrame(animFrame);
        void audioCtx.close();
        onLevel(0);
      },
    };
  } catch {
    return { stop: () => onLevel(0) };
  }
}

async function transcribeRecording(
  chunks: Blob[],
  mimeType: string,
  onTranscript: (text: string) => void,
  setState: (state: DictationState) => void,
  setNativeRef: (rec: BrowserSpeechRecognition | null) => void,
  isActive: () => boolean,
): Promise<void> {
  if (!isActive()) return;
  setState("transcribing");
  try {
    const text = await postAudio(
      new Blob(chunks, { type: mimeType || "audio/webm" }),
    );
    if (isActive() && text) {
      onTranscript(text);
      setState("idle");
      return;
    }
  } catch {
    if (!isActive()) return;
    const NativeClass = getNativeSpeechRecognition();
    if (NativeClass) {
      const rec = startNativeRecognition(NativeClass, onTranscript, setState);
      setNativeRef(rec);
      return;
    }
    toast.error("Dictation failed", {
      description: "Could not transcribe the recording.",
    });
  }
  if (isActive()) setState("idle");
}

type DictationRefs = {
  recorderRef: { current: MediaRecorder | null };
  recognitionRef: { current: BrowserSpeechRecognition | null };
  monitorRef: { current: AudioMonitorHandle | null };
};

type TranscriptionCallbacks = {
  onTranscript: (text: string) => void;
  setState: (state: DictationState) => void;
  setNativeRef: (rec: BrowserSpeechRecognition | null) => void;
  isActive: () => boolean;
};

function stopDictation(refs: DictationRefs): void {
  refs.monitorRef.current?.stop();
  refs.monitorRef.current = null;
  const recognition = refs.recognitionRef.current;
  if (recognition) {
    refs.recognitionRef.current = null;
    try {
      recognition.stop();
    } catch {
      // Recognition may already have ended.
    }
    return;
  }
  const recorder = refs.recorderRef.current;
  if (recorder?.state !== "inactive") recorder?.stop();
}

function cancelDictation(refs: DictationRefs): void {
  refs.monitorRef.current?.stop();
  refs.monitorRef.current = null;

  const recognition = refs.recognitionRef.current;
  refs.recognitionRef.current = null;
  if (recognition) {
    recognition.onresult = null;
    recognition.onerror = null;
    recognition.onend = null;
    try {
      recognition.stop();
    } catch {
      // Recognition may already have ended during component teardown.
    }
  }

  const recorder = refs.recorderRef.current;
  refs.recorderRef.current = null;
  if (recorder) {
    stopStreamTracks(recorder.stream);
    recorder.ondataavailable = null;
    recorder.onstop = null;
    if (recorder.state !== "inactive") recorder.stop();
  }
}

function handleRecordingStop(
  stream: MediaStream,
  monitor: AudioMonitorHandle,
  recorder: MediaRecorder,
  chunks: Blob[],
  refs: DictationRefs,
  callbacks: TranscriptionCallbacks,
): void {
  monitor.stop();
  if (refs.monitorRef.current === monitor) refs.monitorRef.current = null;
  if (refs.recorderRef.current === recorder) refs.recorderRef.current = null;
  stopStreamTracks(stream);
  void transcribeRecording(
    chunks,
    recorder.mimeType,
    callbacks.onTranscript,
    callbacks.setState,
    callbacks.setNativeRef,
    callbacks.isActive,
  );
}

function handleRecordingSetupError(
  stream: MediaStream | null,
  monitor: AudioMonitorHandle | null,
  recorder: MediaRecorder | null,
  refs: DictationRefs,
  isActive: () => boolean,
): void {
  monitor?.stop();
  if (refs.monitorRef.current === monitor) refs.monitorRef.current = null;
  if (recorder) {
    if (refs.recorderRef.current === recorder) refs.recorderRef.current = null;
    recorder.ondataavailable = null;
    recorder.onstop = null;
    if (recorder.state !== "inactive") recorder.stop();
  }
  if (stream) stopStreamTracks(stream);
  if (isActive()) {
    toast.error("Microphone blocked", {
      description: "Allow microphone access in your browser to dictate.",
    });
  }
}

type StartRecordingOptions = {
  refs: DictationRefs;
  autoStopOnSilence: boolean;
  onTranscript: (text: string) => void;
  setState: (state: DictationState) => void;
  setAudioLevel: (level: number) => void;
  isActive: () => boolean;
  stop: () => void;
};

function createMediaRecorder(stream: MediaStream): MediaRecorder {
  const mimeType = chooseRecordingMimeType((candidate) => {
    try {
      return MediaRecorder.isTypeSupported(candidate);
    } catch {
      return false;
    }
  });
  return mimeType
    ? new MediaRecorder(stream, { mimeType })
    : new MediaRecorder(stream);
}

async function getRecordingStream(): Promise<MediaStream> {
  const inputDeviceId = readAudioInputDeviceId();
  if (inputDeviceId === DEFAULT_AUDIO_DEVICE_ID) {
    return navigator.mediaDevices.getUserMedia({ audio: true });
  }
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: { deviceId: { exact: inputDeviceId } },
    });
  } catch {
    // A selected device can disappear between settings and recording.
    return navigator.mediaDevices.getUserMedia({ audio: true });
  }
}

async function startRecording(options: StartRecordingOptions): Promise<void> {
  let stream: MediaStream | null = null;
  let monitor: AudioMonitorHandle | null = null;
  let recorder: MediaRecorder | null = null;
  try {
    const recordingStream = await getRecordingStream();
    stream = recordingStream;
    if (!options.isActive()) {
      stopStreamTracks(recordingStream);
      return;
    }

    const activeMonitor = setupAudioMonitor(
      recordingStream,
      options.setAudioLevel,
      options.stop,
      options.autoStopOnSilence,
    );
    monitor = activeMonitor;
    options.refs.monitorRef.current = activeMonitor;
    const chunks: Blob[] = [];
    const activeRecorder = createMediaRecorder(recordingStream);
    recorder = activeRecorder;
    activeRecorder.ondataavailable = (event) =>
      event.data.size > 0 && chunks.push(event.data);
    activeRecorder.onstop = () =>
      handleRecordingStop(
        recordingStream,
        activeMonitor,
        activeRecorder,
        chunks,
        options.refs,
        {
          onTranscript: options.onTranscript,
          setState: options.setState,
          setNativeRef: (rec) => {
            options.refs.recognitionRef.current = rec;
          },
          isActive: options.isActive,
        },
      );
    options.refs.recorderRef.current = activeRecorder;
    // Periodic chunks avoid browser-specific finalization gaps when VAD stops
    // the recorder rather than a direct button click.
    activeRecorder.start(250);
    options.setState("recording");
  } catch {
    handleRecordingSetupError(
      stream,
      monitor,
      recorder,
      options.refs,
      options.isActive,
    );
  }
}

/**
 * Push-to-talk dictation for the composer. Uses MediaRecorder / STT sidecar proxy
 * or OS native Web Speech API fallback. Includes real-time audio volume monitoring
 * and automatic VAD silence auto-stop.
 */
export function useDictation(
  onTranscript: (text: string) => void,
  options: DictationOptions = {},
) {
  // Ambient input can trip a client-side VAD before the user speaks. Keep the
  // original manual-stop behavior unless a caller explicitly opts into VAD.
  const { autoStopOnSilence = false } = options;
  const [state, setState] = useState<DictationState>("idle");
  const [audioLevel, setAudioLevel] = useState<number>(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const monitorRef = useRef<AudioMonitorHandle | null>(null);
  const activeRef = useRef(true);
  const refs = useMemo<DictationRefs>(
    () => ({ recorderRef, recognitionRef, monitorRef }),
    [],
  );

  const stop = useCallback(() => stopDictation(refs), [refs]);
  const cancel = useCallback(() => cancelDictation(refs), [refs]);

  useEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
      cancel();
    };
  }, [cancel]);

  const start = useCallback(() => {
    void startRecording({
      refs,
      autoStopOnSilence,
      onTranscript,
      setState,
      setAudioLevel,
      isActive: () => activeRef.current,
      stop,
    });
  }, [onTranscript, autoStopOnSilence, stop, refs]);

  const toggle = useCallback(() => {
    if (state === "recording") stop();
    else if (state === "idle") void start();
  }, [state, start, stop]);

  return { state, toggle, audioLevel };
}
