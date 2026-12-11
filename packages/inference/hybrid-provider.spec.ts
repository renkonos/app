import { describe, expect, test } from "bun:test";
import { isOk, ok, okAsync } from "@onrails/result";
import { HybridInferenceProvider } from "./hybrid-provider";
import type { InferenceProvider } from "./provider";

const makeStub = (label: string): InferenceProvider => ({
  getDefaultEmbeddingModel: () => ok(`model-${label}`),
  verifyAvailability: () => okAsync(undefined),
  embed: () => okAsync([0, 0, 0]),
  embedBatch: (texts) => okAsync(texts.map(() => [0, 0, 0])),
  complete: () => okAsync(`complete-${label}`),
  chat: () => okAsync({ content: `chat-${label}` }),
});

describe("HybridInferenceProvider", () => {
  test("routes embed and embedBatch to the embedding provider", async () => {
    const embed = makeStub("E");
    const completion = makeStub("C");
    const hybrid = new HybridInferenceProvider(embed, completion);

    const defaultModel = hybrid.getDefaultEmbeddingModel();
    expect(isOk(defaultModel)).toBe(true);
    if (isOk(defaultModel)) {
      expect(defaultModel.value).toBe("model-E");
    }

    const single = await hybrid.embed("hello");
    expect(isOk(single)).toBe(true);
    if (isOk(single)) expect(single.value).toEqual([0, 0, 0]);

    const batch = await hybrid.embedBatch(["a", "b"]);
    expect(isOk(batch)).toBe(true);
    if (isOk(batch)) expect(batch.value.length).toBe(2);
  });

  test("routes chat and complete to the completion provider", async () => {
    const embed = makeStub("E");
    const completion = makeStub("C");
    const hybrid = new HybridInferenceProvider(embed, completion);

    const c = await hybrid.complete("prompt");
    expect(isOk(c)).toBe(true);
    if (isOk(c)) expect(c.value).toBe("complete-C");

    const ch = await hybrid.chat([{ role: "user", content: "hi" }]);
    expect(isOk(ch)).toBe(true);
    if (isOk(ch)) expect(ch.value.content).toBe("chat-C");
  });

  test("verifyAvailability requires both providers to be ok", async () => {
    const embed = makeStub("E");
    const completion = makeStub("C");
    const hybrid = new HybridInferenceProvider(embed, completion);

    const verified = await hybrid.verifyAvailability();
    expect(isOk(verified)).toBe(true);
  });
});
