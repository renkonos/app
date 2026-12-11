import { describe, expect, it, mock } from "bun:test";
import type { AudioChunk } from "./audio-queue";
import { createAudioQueue } from "./audio-queue";

describe("AudioQueue", () => {
  it("stops draining and calls onError only once when fetchAudio fails", async () => {
    const onErrorMock = mock(() => {});
    // biome-ignore lint/correctness/useYield: throwing before any yield simulates a failed fetch
    const fetchAudioMock = mock(async function* (): AsyncGenerator<AudioChunk> {
      throw new Error("Sidecar unreachable");
    });

    const queue = createAudioQueue({
      fetchAudio: fetchAudioMock,
      onError: onErrorMock,
    });

    // Enqueue multiple sentence chunks
    queue.enqueue("Sentence one.");
    queue.enqueue("Sentence two.");
    queue.enqueue("Sentence three.");

    // Wait for microtasks / promises to settle
    await new Promise((resolve) => setTimeout(resolve, 50));

    // Should only have attempted once and called onError once instead of 3 times
    expect(onErrorMock).toHaveBeenCalledTimes(1);
    expect(fetchAudioMock).toHaveBeenCalledTimes(1);
  });
});
