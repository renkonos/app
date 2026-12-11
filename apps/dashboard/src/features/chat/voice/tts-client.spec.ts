import { describe, expect, it, spyOn } from "bun:test";
import { cleanTextForSpeech, fetchTtsAudio } from "./tts-client";

describe("cleanTextForSpeech", () => {
  it("strips markdown bold, italic, code ticks, and headers", () => {
    const raw =
      "### Header\nHere is **bold** text and `code_snippet` with *italics*.";
    const cleaned = cleanTextForSpeech(raw);
    expect(cleaned).toBe(
      "Header Here is bold text and code_snippet with italics.",
    );
  });

  it("replaces code blocks with a brief transition phrase", () => {
    const raw =
      "Here is the implementation:\n```js\nconsole.log('hello');\n```\nDone!";
    const cleaned = cleanTextForSpeech(raw);
    expect(cleaned).toBe("Here is the implementation: code block. Done!");
  });

  it("extracts link text from markdown URLs", () => {
    const raw = "Visit [Google Home](https://google.com) for details.";
    const cleaned = cleanTextForSpeech(raw);
    expect(cleaned).toBe("Visit Google Home for details.");
  });

  it("removes list markers", () => {
    const raw = "- Item one\n- Item two\n1. First step";
    const cleaned = cleanTextForSpeech(raw);
    expect(cleaned).toBe("Item one Item two First step");
  });

  it("does not start native fallback after PCM streaming has begun", async () => {
    const streamError = new Error("sidecar stream interrupted");
    let sentPcm = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (!sentPcm) {
          sentPcm = true;
          controller.enqueue(new Uint8Array([0, 0]));
          return;
        }
        controller.error(streamError);
      },
    });
    const fetchSpy = spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(stream, {
        headers: { "x-sample-rate": "24000" },
      }),
    );
    const iterator = fetchTtsAudio("Hello.", new AbortController().signal)[
      Symbol.asyncIterator
    ]();

    try {
      const first = await iterator.next();
      expect(first.value?.samples).toEqual(new Float32Array([0]));
      await expect(iterator.next()).rejects.toThrow(streamError);
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
