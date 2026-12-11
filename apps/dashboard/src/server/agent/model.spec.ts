import { describe, expect, it } from "bun:test";
import { isErr, type Result } from "@onrails/result";
import { SettingsSchema } from "@renkonos/core";
import { anthropicCacheControl, resolveAgentModel } from "./model";

function unwrap<T, E>(result: Result<T, E>): T {
  if (isErr(result)) {
    throw new Error(`expected Ok, got Err: ${JSON.stringify(result.error)}`);
  }
  return result.value;
}

describe("resolveAgentModel", () => {
  it("returns an Ollama model when the inference provider is ollama", () => {
    const settings = SettingsSchema.parse({
      inference: {
        provider: "ollama",
        ollama: {
          host: "http://localhost:11434",
          completionModel: "llama3.1:8b",
        },
      },
    });
    const model = unwrap(resolveAgentModel(settings));
    expect(model).toBeDefined();
    expect(typeof model === "string" ? model : model.modelId).toBe(
      "llama3.1:8b",
    );
  });

  it("uses the agent.completionModel override when set", () => {
    const settings = SettingsSchema.parse({
      inference: {
        provider: "ollama",
        ollama: { host: "http://localhost:11434", completionModel: "ignored" },
      },
      agent: { completionModel: "qwen2.5:7b" },
    });
    const model = unwrap(resolveAgentModel(settings));
    expect(typeof model === "string" ? model : model.modelId).toBe(
      "qwen2.5:7b",
    );
  });

  it("falls back to the catalog default when settings has no completion model", () => {
    const settings = SettingsSchema.parse({
      inference: { provider: "ollama" },
    });
    const model = unwrap(
      resolveAgentModel(settings, {
        provider: "ollama",
        modelId: "qwen2.5:7b",
        toolCalling: true,
      }),
    );
    expect(typeof model === "string" ? model : model.modelId).toBe(
      "qwen2.5:7b",
    );
  });

  it("returns a structured error when neither settings nor catalog provides a model", () => {
    const settings = SettingsSchema.parse({
      inference: { provider: "ollama" },
    });
    const result = resolveAgentModel(settings);
    expect(isErr(result)).toBe(true);
    if (isErr(result)) {
      expect(result.error.kind).toBe("no_completion_model");
      expect(result.error.provider).toBe("ollama");
      expect(result.error.message).toMatch(/no completion model resolved/);
    }
  });

  it("refuses claude-cli, which cannot drive the tool-calling agent", () => {
    const settings = SettingsSchema.parse({
      inference: {
        provider: "claude-cli",
        embeddingProvider: "ollama",
        claudeCli: { completionModel: "sonnet" },
      },
    });
    const result = resolveAgentModel(settings);
    expect(isErr(result)).toBe(true);
    if (isErr(result)) {
      expect(result.error.kind).toBe("unsupported_provider");
    }
  });

  it("returns an OpenRouter model when the provider is openrouter", () => {
    const settings = SettingsSchema.parse({
      inference: {
        provider: "openrouter",
        openrouter: {
          apiKey: "sk-test",
          completionModel: "openai/gpt-4o-mini",
        },
      },
    });
    const model = unwrap(resolveAgentModel(settings));
    expect(typeof model === "string" ? model : model.modelId).toBe(
      "openai/gpt-4o-mini",
    );
  });

  it("returns an OpenAI-compatible model when the provider is openai-compatible", () => {
    const settings = SettingsSchema.parse({
      inference: {
        provider: "openai-compatible",
        openaiCompatible: {
          baseUrl: "http://localhost:8000/v1",
          completionModel: "Qwen/Qwen2.5-7B-Instruct",
        },
      },
    });
    const model = unwrap(resolveAgentModel(settings));
    expect(typeof model === "string" ? model : model.modelId).toBe(
      "Qwen/Qwen2.5-7B-Instruct",
    );
  });
});

describe("anthropicCacheControl", () => {
  it("opts Anthropic models into ephemeral prompt caching", () => {
    expect(anthropicCacheControl("anthropic/claude-opus-5")).toEqual({
      cache_control: { type: "ephemeral" },
    });
  });

  it("sends nothing for models that would ignore the directive", () => {
    expect(anthropicCacheControl("openai/gpt-5")).toEqual({});
    expect(anthropicCacheControl("qwen/qwen3-235b")).toEqual({});
    // Not a prefix match — an id merely containing the vendor name.
    expect(anthropicCacheControl("someone/anthropic-clone")).toEqual({});
  });
});
