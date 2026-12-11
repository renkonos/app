import { describe, expect, test } from "bun:test";
import { isErr, isOk, type Settings, SettingsSchema } from "@renkonos/core";
import { OpenAiCompatibleProvider } from "./openai-compatible-provider";

type CapturedRequest = {
  url: string;
  init?: RequestInit;
};

const settings = (
  openaiCompatible: NonNullable<Settings["inference"]["openaiCompatible"]>,
): Settings =>
  SettingsSchema.parse({
    inference: {
      provider: "openai-compatible",
      openaiCompatible,
    },
  });

const jsonResponse = (value: unknown): Response =>
  new Response(JSON.stringify(value), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

const createFetch = (response: unknown, captured: CapturedRequest[]) =>
  ((url: string | URL | Request, init?: RequestInit) => {
    captured.push({ url: String(url), init });
    return Promise.resolve(jsonResponse(response));
  }) as typeof fetch;

describe("OpenAiCompatibleProvider model resolution", () => {
  test("errs when neither settings nor resolved provides a completion model", () => {
    const provider = new OpenAiCompatibleProvider(
      settings({ baseUrl: "http://localhost:8000/v1" }),
      {},
    );
    expect(isErr(provider.getDefaultCompletionModel())).toBe(true);
  });

  test("uses resolved.completionModel when settings has no pin", () => {
    const provider = new OpenAiCompatibleProvider(
      settings({ baseUrl: "http://localhost:8000/v1" }),
      { completionModel: "Qwen/Qwen2.5-7B-Instruct" },
    );
    const result = provider.getDefaultCompletionModel();
    expect(isOk(result)).toBe(true);
    if (isOk(result)) expect(result.value).toBe("Qwen/Qwen2.5-7B-Instruct");
  });

  test("settings pin wins over resolved default", () => {
    const provider = new OpenAiCompatibleProvider(
      settings({
        baseUrl: "http://localhost:8000/v1",
        completionModel: "pinned-model",
      }),
      { completionModel: "catalog-model" },
    );
    const result = provider.getDefaultCompletionModel();
    expect(isOk(result)).toBe(true);
    if (isOk(result)) expect(result.value).toBe("pinned-model");
  });
});

describe("OpenAiCompatibleProvider requests", () => {
  test("embeds text through /embeddings", async () => {
    const captured: CapturedRequest[] = [];
    const provider = new OpenAiCompatibleProvider(
      settings({
        baseUrl: "http://localhost:8000/v1",
        embeddingModel: "embedding-model",
      }),
      {},
      {
        fetchImpl: createFetch(
          { data: [{ embedding: [0.1, 0.2, 0.3] }] },
          captured,
        ),
      },
    );

    const result = await provider.embed("hello").match(
      (vector) => vector,
      (error) => error,
    );

    expect(result).toEqual([0.1, 0.2, 0.3]);
    expect(captured[0]?.url).toBe("http://localhost:8000/v1/embeddings");
    expect(JSON.parse(String(captured[0]?.init?.body))).toEqual({
      model: "embedding-model",
      input: "hello",
    });
  });

  test("chats through /chat/completions with tools", async () => {
    const captured: CapturedRequest[] = [];
    const provider = new OpenAiCompatibleProvider(
      settings({
        baseUrl: "http://localhost:8000/v1",
        apiKey: "sk-test",
        completionModel: "chat-model",
      }),
      {},
      {
        fetchImpl: createFetch(
          {
            choices: [
              {
                message: {
                  content: "done",
                  tool_calls: [
                    {
                      function: {
                        name: "lookup",
                        arguments: '{"query":"renkonos"}',
                      },
                    },
                  ],
                },
              },
            ],
          },
          captured,
        ),
      },
    );

    const result = await provider
      .chat([{ role: "user", content: "search" }], {
        tools: [
          {
            name: "lookup",
            description: "Search memory",
            parameters: { type: "object" },
          },
        ],
      })
      .match(
        (response) => response,
        (error) => error,
      );

    expect(result).toEqual({
      content: "done",
      toolCalls: [{ name: "lookup", arguments: { query: "renkonos" } }],
    });
    expect(captured[0]?.url).toBe("http://localhost:8000/v1/chat/completions");
    const headers = captured[0]?.init?.headers as
      | Record<string, string>
      | undefined;
    expect(headers?.Authorization).toBe("Bearer sk-test");
    expect(JSON.parse(String(captured[0]?.init?.body))).toEqual({
      model: "chat-model",
      messages: [{ role: "user", content: "search" }],
      tools: [
        {
          type: "function",
          function: {
            name: "lookup",
            description: "Search memory",
            parameters: { type: "object" },
          },
        },
      ],
    });
  });

  test("maps the response usage block to real token counts", async () => {
    const provider = new OpenAiCompatibleProvider(
      settings({
        baseUrl: "http://localhost:8000/v1",
        completionModel: "chat-model",
      }),
      {},
      {
        fetchImpl: createFetch(
          {
            choices: [{ message: { content: "hi" } }],
            usage: {
              prompt_tokens: 12,
              completion_tokens: 5,
              total_tokens: 17,
            },
          },
          [],
        ),
      },
    );

    const result = await provider.chat([{ role: "user", content: "hi" }]).match(
      (response) => response,
      (error) => error,
    );

    expect(result).toEqual({
      content: "hi",
      toolCalls: undefined,
      usage: { promptTokens: 12, completionTokens: 5, totalTokens: 17 },
    });
  });

  test("omits usage when the response has no usage block", async () => {
    const provider = new OpenAiCompatibleProvider(
      settings({
        baseUrl: "http://localhost:8000/v1",
        completionModel: "chat-model",
      }),
      {},
      {
        fetchImpl: createFetch(
          { choices: [{ message: { content: "hi" } }] },
          [],
        ),
      },
    );

    const result = await provider.chat([{ role: "user", content: "hi" }]).match(
      (response) => response,
      (error) => error,
    );

    expect(result).toEqual({ content: "hi", toolCalls: undefined });
  });

  // #140: the request timeout used to be hardcoded (60s), so slow OpenRouter
  // completions aborted and silently dropped entities. It now comes from
  // settings.inference.requestTimeoutMs — prove the provider honours it by
  // configuring a tiny timeout and hanging the request until the abort fires.
  test("aborts a hanging request at the configured requestTimeoutMs", async () => {
    const hangingFetch = ((_url: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(init.signal?.reason ?? new Error("aborted")),
        );
      })) as typeof fetch;

    const provider = new OpenAiCompatibleProvider(
      SettingsSchema.parse({
        inference: {
          provider: "openai-compatible",
          requestTimeoutMs: 10,
          openaiCompatible: {
            baseUrl: "http://localhost:8000/v1",
            completionModel: "chat-model",
          },
        },
      }),
      {},
      { fetchImpl: hangingFetch },
    );

    const result = await provider.chat([{ role: "user", content: "hi" }]);
    expect(isErr(result)).toBe(true);
  });

  test("returns Err for malformed tool-call arguments", async () => {
    const provider = new OpenAiCompatibleProvider(
      settings({
        baseUrl: "http://localhost:8000/v1",
        completionModel: "chat-model",
      }),
      {},
      {
        fetchImpl: createFetch(
          {
            choices: [
              {
                message: {
                  content: "done",
                  tool_calls: [
                    {
                      function: {
                        name: "lookup",
                        arguments: "{not-json",
                      },
                    },
                  ],
                },
              },
            ],
          },
          [],
        ),
      },
    );

    const result = await provider.chat([{ role: "user", content: "search" }]);

    expect(isErr(result)).toBe(true);
  });
});
