/**
 * Gapless sequential playback of TTS audio chunks through a single
 * `AudioContext`. Sentences are enqueued in order as they complete; each is
 * streamed in from `fetchAudio` as PCM sub-chunks and each sub-chunk is
 * scheduled to start exactly when the previous one ends, so a streamed reply
 * plays as continuous speech rather than choppy clips — and, because
 * sub-chunks arrive as the sidecar renders them rather than after a whole
 * sentence finishes synthesizing, playback of a long sentence can start well
 * before the sentence is fully rendered.
 *
 * Browser-only (needs `AudioContext`), so playback itself isn't exercised
 * under `bun test` — `audio-queue.spec.ts` covers the injectable draining/
 * error-handling logic against a mocked `fetchAudio`, and the pure chunking
 * that feeds it lives in `sentence-chunker.ts`. The `fetchAudio` port is
 * injected so the queue never imports the transport directly.
 */
export type AudioChunk = {
  /** PCM samples normalized to [-1, 1]. */
  samples: Float32Array<ArrayBuffer>;
  sampleRate: number;
};

export type FetchAudio = (
  text: string,
  signal: AbortSignal,
) => AsyncIterable<AudioChunk>;

export type AudioQueueOptions = {
  fetchAudio: FetchAudio;
  /** Optional output device for browsers that support AudioContext.setSinkId. */
  outputDeviceId?: string;
  /** Fired when the queue drains and playback fully stops (natural end or stop()). */
  onIdle?: () => void;
  /** Fired on a fetch/decode failure so the UI can surface a muted state. */
  onError?: (error: unknown) => void;
};

export type AudioQueue = {
  enqueue: (text: string) => void;
  stop: () => void;
};

class SequentialAudioQueue implements AudioQueue {
  private contextReady: Promise<AudioContext> | null = null;
  private pending: string[] = [];
  private cursor = 0;
  private draining = false;
  private tailEndsAt = 0;
  private readonly sources = new Set<AudioBufferSourceNode>();
  private abort = new AbortController();

  constructor(private readonly options: AudioQueueOptions) {}

  enqueue(text: string): void {
    this.pending.push(text);
    void this.drain();
  }

  stop(): void {
    this.abort.abort();
    this.abort = new AbortController();
    this.pending = [];
    this.cursor = 0;
    for (const source of this.sources) {
      source.onended = null;
      source.stop();
    }
    this.sources.clear();
    this.tailEndsAt = 0;
    this.draining = false;
    this.options.onIdle?.();
  }

  // Created lazily inside the user-gesture-initiated enqueue so the browser
  // autoplay policy lets it start unmuted.
  private async ctx(): Promise<AudioContext> {
    if (this.contextReady) return this.contextReady;
    const context = new AudioContext();
    this.contextReady = this.configureOutput(context).then(() => context);
    return this.contextReady;
  }

  private async configureOutput(context: AudioContext): Promise<void> {
    const setSinkId = (
      context as AudioContext & {
        setSinkId?: (sinkId: string) => Promise<void>;
      }
    ).setSinkId;
    if (!this.options.outputDeviceId || typeof setSinkId !== "function") return;
    try {
      await setSinkId.call(context, this.options.outputDeviceId);
    } catch {
      // A disconnected output should fall back to the system default.
    }
  }

  private settleIfIdle(): void {
    if (
      !this.draining &&
      this.cursor >= this.pending.length &&
      this.sources.size === 0
    ) {
      this.tailEndsAt = 0;
      this.options.onIdle?.();
    }
  }

  // Builds a small AudioBuffer per streamed PCM sub-chunk and schedules it
  // immediately after the previous one — the AudioContext resamples from the
  // sidecar's sample rate automatically, so sub-chunks need no manual
  // resampling to line up.
  private async scheduleChunk(chunk: AudioChunk): Promise<void> {
    const audio = await this.ctx();
    const buffer = audio.createBuffer(
      1,
      chunk.samples.length,
      chunk.sampleRate,
    );
    buffer.copyToChannel(chunk.samples, 0);
    const source = audio.createBufferSource();
    source.buffer = buffer;
    source.connect(audio.destination);
    const startAt = Math.max(audio.currentTime, this.tailEndsAt);
    source.start(startAt);
    this.tailEndsAt = startAt + buffer.duration;
    this.sources.add(source);
    source.onended = () => {
      this.sources.delete(source);
      this.settleIfIdle();
    };
  }

  // Streams and schedules every PCM sub-chunk for one sentence, in order.
  // Chunks are awaited one at a time (not raced) so `tailEndsAt` advances
  // deterministically and sub-chunks never get scheduled out of order.
  private async speakText(text: string): Promise<void> {
    for await (const chunk of this.options.fetchAudio(
      text,
      this.abort.signal,
    )) {
      if (this.abort.signal.aborted) return;
      await this.scheduleChunk(chunk);
    }
  }

  private async drain(): Promise<void> {
    if (this.draining) return;
    this.draining = true;
    while (this.cursor < this.pending.length) {
      const text = this.pending[this.cursor];
      this.cursor += 1;
      try {
        await this.speakText(text);
      } catch (error) {
        if (!this.abort.signal.aborted) {
          this.options.onError?.(error);
          this.stop();
        }
        break;
      }
      if (this.abort.signal.aborted) break;
    }
    this.draining = false;
    this.settleIfIdle();
  }
}

export const createAudioQueue = (options: AudioQueueOptions): AudioQueue =>
  new SequentialAudioQueue(options);
