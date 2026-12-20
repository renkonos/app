import { describe, expect, test } from "bun:test";
import { isErr, isOk, ok, okAsync } from "@onrails/result";
import type {
  ChatMessage,
  ChatOptions,
  ChatResponse,
  InferenceProvider,
} from "@renkonos/inference";
import { performExtraction } from "./extraction-prompt";

const VALID = '{"entities":[{"name":"Ada","type":"Person"}],"relations":[]}';

const fakeProvider = (
  content: string,
  capture?: (opts?: ChatOptions) => void,
): InferenceProvider => ({
  getDefaultEmbeddingModel: () => ok("test-embed"),
  verifyAvailability: () => okAsync(undefined),
  embed: () => okAsync([]),
  embedBatch: () => okAsync([]),
  complete: () => okAsync(""),
  chat: (_messages: ChatMessage[], opts?: ChatOptions) => {
    capture?.(opts);
    return okAsync({ content } as ChatResponse);
  },
});

describe("performExtraction", () => {
  test("uses schema mode, no tools, no thinking, temperature 0", async () => {
    let opts: ChatOptions | undefined;
    await performExtraction(
      fakeProvider(VALID, (o) => {
        opts = o;
      }),
      "doc",
    );
    expect(opts?.think).toBe(false);
    expect(opts?.temperature).toBe(0);
    // Capped so OpenRouter does not reserve the model's full output budget.
    expect(opts?.maxTokens).toBe(8192);
    expect(opts?.responseFormat).toBeDefined();
    // No tools slot — tool-incapable models (deepseek-r1) reject the request.
    expect(opts?.tools).toBeUndefined();
  });

  test("parses plain JSON content", async () => {
    const result = await performExtraction(fakeProvider(VALID), "doc");
    expect(isOk(result)).toBe(true);
    if (isOk(result)) expect(result.value.result.entities[0]?.name).toBe("Ada");
  });

  test("surfaces provider token usage on the outcome", async () => {
    const provider: InferenceProvider = {
      ...fakeProvider(VALID),
      chat: () =>
        okAsync({
          content: VALID,
          usage: { promptTokens: 40, completionTokens: 8, totalTokens: 48 },
        }),
    };
    const result = await performExtraction(provider, "doc");
    expect(isOk(result)).toBe(true);
    if (isOk(result))
      expect(result.value.usage).toEqual({
        promptTokens: 40,
        completionTokens: 8,
        totalTokens: 48,
      });
  });

  // Small/thinking models wrap the JSON; the hardened parser must salvage it.
  test.each([
    ["```json fence", `\`\`\`json\n${VALID}\n\`\`\``],
    ["bare ``` fence", `\`\`\`\n${VALID}\n\`\`\``],
    ["leading prose", `Here is the extracted data: ${VALID}`],
    ["reasoning leak", `<think>let me find entities…</think>${VALID}`],
    ["reasoning + prose", `<think>hmm</think>\nResult:\n${VALID}\nDone.`],
    // #139: MLX-quantized models (gemma4:12b-mlx) open a ```json fence then get
    // cut off before the closing ```. The JSON object itself is complete.
    ["unterminated ```json fence", `\`\`\`json\n${VALID}`],
    [
      "unterminated fence + reasoning",
      `<think>x</think>\n\`\`\`json\n${VALID}`,
    ],
    // Reasoning emitted in its own fence ahead of the JSON fence: the parser
    // must skip the first (prose) fence and recover the second.
    [
      "reasoning block in its own fence",
      `\`\`\`\nthinking\n\`\`\`\n\`\`\`json\n${VALID}\n\`\`\``,
    ],
  ])("salvages %s", async (_label, content) => {
    const result = await performExtraction(fakeProvider(content), "doc");
    expect(isOk(result)).toBe(true);
    if (isOk(result)) expect(result.value.result.entities[0]?.name).toBe("Ada");
  });

  test.each([
    ["plain prose", "I could not find any entities."],
    ["fence opener with no JSON", "```json"],
    ["truncated mid-object", '```json\n{"entities":[{"name":"Ada"'],
  ])(
    "errors when content has no recoverable JSON (%s)",
    async (_l, content) => {
      const result = await performExtraction(fakeProvider(content), "doc");
      expect(isErr(result)).toBe(true);
      if (isErr(result)) {
        expect(result.error.message).toContain(
          "failed to emit extraction result",
        );
      }
    },
  );
});
