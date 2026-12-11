import { describe, expect, test } from "bun:test";
import { okAsync, unwrapOk } from "@onrails/result";
import { generatePodcastScript } from "./podcast-script";
import type {
  ChatMessage,
  ChatOptions,
  ChatResponse,
  InferenceProvider,
} from "./provider";

type CapturedChat = { messages: ChatMessage[]; options?: ChatOptions };

/** Only `chat` is exercised here; the rest of the interface is unused. */
const stubProvider = (
  response: ChatResponse,
  captured: CapturedChat[],
): InferenceProvider => ({
  getDefaultEmbeddingModel: () => {
    throw new Error("not used by generatePodcastScript");
  },
  verifyAvailability: () => {
    throw new Error("not used by generatePodcastScript");
  },
  embed: () => {
    throw new Error("not used by generatePodcastScript");
  },
  embedBatch: () => {
    throw new Error("not used by generatePodcastScript");
  },
  complete: () => {
    throw new Error("not used by generatePodcastScript");
  },
  chat: (messages, options) => {
    captured.push({ messages, options });
    return okAsync(response);
  },
});

describe("generatePodcastScript", () => {
  test("includes the context in the prompt and disables thinking", async () => {
    const captured: CapturedChat[] = [];
    const provider = stubProvider(
      {
        content: JSON.stringify({
          turns: [
            { speaker: "host", text: "Welcome back." },
            { speaker: "guest", text: "Glad to be here." },
            { speaker: "host", text: "Tell me more." },
            { speaker: "guest", text: "Sure, here's the gist." },
          ],
        }),
      },
      captured,
    );

    await generatePodcastScript(provider, "## Doc (abc-123)\nSome content.");

    expect(captured.length).toBe(1);
    const [call] = captured;
    const userMessage = call?.messages.find((m) => m.role === "user");
    expect(userMessage?.content).toContain("## Doc (abc-123)\nSome content.");
    expect(call?.options?.think).toBe(false);
    expect(call?.options?.responseFormat).toBeDefined();
  });

  test("parses a well-formed provider response into a PodcastScript", async () => {
    const provider = stubProvider(
      {
        content: JSON.stringify({
          turns: [
            { speaker: "host", text: "So, what's this about?" },
            { speaker: "guest", text: "Let me explain." },
            { speaker: "host", text: "Interesting — go on." },
            { speaker: "guest", text: "Here's the rest." },
          ],
        }),
      },
      [],
    );

    const result = await generatePodcastScript(provider, "context blob");
    const script = unwrapOk(result);

    expect(script.turns).toHaveLength(4);
    expect(script.turns[0]).toEqual({
      speaker: "host",
      text: "So, what's this about?",
    });
  });

  test("fails when the provider response isn't valid JSON", async () => {
    const provider = stubProvider({ content: "not json" }, []);

    const result = await generatePodcastScript(provider, "context blob");

    expect(result._tag).toBe("Err");
  });
});
