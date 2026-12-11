import { describe, expect, test } from "bun:test";
import { isErr, isOk, type Settings, SettingsSchema } from "@renkonos/core";
import {
  OpenRouterProvider,
  reasoningOf,
  toOpenRouterResponseFormat,
} from "./openrouter-provider";

// #111: the OpenRouter chat path now forwards responseFormat so schema
// enforcement happens server-side instead of relying on the salvage parser.
describe("toOpenRouterResponseFormat", () => {
  test("returns undefined when no schema is requested", () => {
    expect(toOpenRouterResponseFormat(undefined)).toBeUndefined();
  });

  test("wraps a JSON Schema into the SDK json_schema config", () => {
    const schema = {
      type: "object",
      properties: { answer: { type: "string" } },
      required: ["answer"],
    };
    expect(toOpenRouterResponseFormat(schema)).toEqual({
      type: "json_schema",
      jsonSchema: { name: "renkonos_response", schema, strict: false },
    });
  });
});

// Completion-model resolution lives in the provider constructor:
// config pin → catalog (resolved) default → Err. These assert it directly via
// getDefaultCompletionModel(), keeping the tests hermetic. The previous
// versions called chat() against the real OpenRouter API just to probe
// resolution and flaked whenever CI egress to openrouter.com stalled.
describe("OpenRouterProvider completion-model resolution", () => {
  const settings = (completionModel?: string): Settings =>
    SettingsSchema.parse({
      inference: {
        provider: "openrouter",
        openrouter: { apiKey: "sk-test", completionModel },
      },
    });

  test("errs when neither settings nor resolved provides a model", () => {
    const provider = new OpenRouterProvider(settings(), {});
    expect(isErr(provider.getDefaultCompletionModel())).toBe(true);
  });

  test("uses resolved.completionModel when settings has no pin", () => {
    const provider = new OpenRouterProvider(settings(), {
      completionModel: "openai/gpt-4o-mini",
    });
    const result = provider.getDefaultCompletionModel();
    expect(isOk(result)).toBe(true);
    if (isOk(result)) expect(result.value).toBe("openai/gpt-4o-mini");
  });

  test("settings pin wins over resolved default", () => {
    const provider = new OpenRouterProvider(
      settings("anthropic/claude-3.5-sonnet"),
      { completionModel: "openai/gpt-4o-mini" },
    );
    const result = provider.getDefaultCompletionModel();
    expect(isOk(result)).toBe(true);
    if (isOk(result)) expect(result.value).toBe("anthropic/claude-3.5-sonnet");
  });
});

describe("OpenRouterProvider missing API key", () => {
  const noKeySettings = (): Settings =>
    SettingsSchema.parse({
      inference: {
        provider: "openrouter",
        openrouter: { completionModel: "openai/gpt-4o-mini" },
      },
      apiKey: "",
    });

  test("verifyAvailability errs with an actionable message", async () => {
    const provider = new OpenRouterProvider(noKeySettings(), {});
    const result = await provider.verifyAvailability();
    expect(isErr(result)).toBe(true);
    if (isErr(result))
      expect(result.error.message).toMatch(/API key not configured/);
  });

  test("chat errs on the key before hitting the network", async () => {
    const provider = new OpenRouterProvider(noKeySettings(), {});
    const result = await provider.chat([{ role: "user", content: "hi" }]);
    expect(isErr(result)).toBe(true);
    if (isErr(result))
      expect(result.error.message).toMatch(/API key not configured/);
  });
});

describe("reasoningOf", () => {
  test("turns reasoning off only for think: false", () => {
    expect(reasoningOf(false)).toEqual({ reasoning: { effort: "minimal" } });
    expect(reasoningOf(true)).toEqual({});
    expect(reasoningOf(undefined)).toEqual({});
  });
});

describe("OpenRouterProvider retries", () => {
  test("retries a 429 instead of failing the call", async () => {
    let calls = 0;
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      calls += 1;
      return calls === 1
        ? new Response("rate limited", {
            status: 429,
            headers: { "retry-after-ms": "10" },
          })
        : Response.json({
            object: "list",
            model: "baai/bge-m3",
            data: [{ object: "embedding", index: 0, embedding: [0.6, 0.8] }],
          });
    }) as unknown as typeof fetch;
    try {
      const provider = new OpenRouterProvider(
        SettingsSchema.parse({
          inference: {
            provider: "openrouter",
            openrouter: { apiKey: "sk-test", embeddingModel: "baai/bge-m3" },
          },
        }),
      );
      const result = await provider.embed("hello");
      expect(isOk(result)).toBe(true);
      expect(calls).toBe(2);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
