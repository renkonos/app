import { expect, test } from "bun:test";
import { DEFAULT_WORKSPACE_ID } from "../domain/workspace";
import {
  DEFAULT_FUSION,
  DEFAULT_GRAPH_TRAVERSAL,
  PublicSettingsSchema,
  SettingsSchema,
  toPublicSettings,
} from "./settings";

test("SettingsSchema provides sensible defaults", () => {
  const result = SettingsSchema.safeParse({});
  expect(result.success).toBe(true);
  if (result.success) {
    expect(result.data.ollamaHost).toBe("http://localhost:11434");
    expect(result.data.mcpPort).toBe(4861);
    expect(result.data.defaultWorkspaceId).toBe(DEFAULT_WORKSPACE_ID);
  }
});

// #138: fusion defaults must keep vector dominant and resonance off, or hybrid
// regresses below vector-only on multi-hop retrieval.
test("fusion defaults weight vector above auxiliaries with resonance off", () => {
  const { fusion } = SettingsSchema.parse({});
  expect(fusion.rrfK).toBe(DEFAULT_FUSION.rrfK);
  expect(fusion.vectorWeight).toBe(DEFAULT_FUSION.vectorWeight);
  expect(fusion.graphResonance).toBe(false);
  // Vector must dominate each auxiliary by a wide margin.
  expect(fusion.vectorWeight).toBeGreaterThan(fusion.lexicalWeight * 10);
  expect(fusion.vectorWeight).toBeGreaterThan(fusion.graphWeight * 10);
});

test("graphTraversal defaults to the BFS walk", () => {
  const { graphTraversal } = SettingsSchema.parse({});
  expect(graphTraversal.mode).toBe(DEFAULT_GRAPH_TRAVERSAL.mode);
  expect(graphTraversal.restartProbability).toBe(
    DEFAULT_GRAPH_TRAVERSAL.restartProbability,
  );
});

test("SettingsSchema validates URLs", () => {
  const result = SettingsSchema.safeParse({ ollamaHost: "not-a-url" });
  expect(result.success).toBe(false);
});

// #207: the root loader dehydrates settings into unauthenticated HTML. The
// projection must carry no credential, whatever value it holds — assert by
// deep-scanning the serialized output for every secret sentinel.
test("toPublicSettings strips every credential", () => {
  const settings = SettingsSchema.parse({
    databaseUrl: "postgres://user:SECRET_DSN@db:5432/postgres",
    apiKey: "SECRET_MCP_KEY",
    reranker: { url: "http://reranker:80", token: "SECRET_RERANK" },
    resolution: {
      sidecar: { url: "http://splink:80", token: "SECRET_SPLINK" },
    },
    inference: {
      provider: "openrouter",
      embeddingProvider: "ollama",
      openrouter: { apiKey: "SECRET_OPENROUTER" },
      openaiCompatible: {
        baseUrl: "http://oai:80",
        apiKey: "SECRET_OPENAI",
      },
      extraction: { sidecar: { url: "http://x:80", token: "SECRET_EXTRACT" } },
    },
    web: {
      extractorService: { url: "http://web:80", token: "SECRET_WEBEXTRACT" },
    },
    voice: {
      tts: { sidecar: { url: "http://tts:80", token: "SECRET_TTS" } },
      stt: { sidecar: { url: "http://stt:80", token: "SECRET_STT" } },
    },
    mcpClients: {
      shadcn: {
        transport: "stdio",
        command: "bunx",
        args: ["shadcn@latest", "mcp"],
        env: { API_KEY: "SECRET_MCP_STDIO_ENV" },
      },
      remote: {
        transport: "http",
        url: "http://remote-mcp:80",
        headers: { Authorization: "Bearer SECRET_MCP_HTTP_HEADER" },
      },
    },
  });

  const serialized = JSON.stringify(toPublicSettings(settings));
  expect(serialized).not.toContain("SECRET_");
  // Non-secret fields the app shell reads survive the projection.
  const projected = PublicSettingsSchema.parse(toPublicSettings(settings));
  expect(projected.inference.provider).toBe("openrouter");
  expect(projected.inference.embeddingProvider).toBe("ollama");
  expect(projected.mcpPort).toBe(settings.mcpPort);
});

test.each([
  [{ provider: "claude-cli" }, false],
  [{ provider: "ollama", embeddingProvider: "claude-cli" }, false],
  [{ provider: "claude-cli", embeddingProvider: "ollama" }, true],
  [{ provider: "ollama", completionProvider: "claude-cli" }, true],
] as const)(
  "claude-cli never resolves as the embedding provider: %o",
  (inference, ok) => {
    expect(SettingsSchema.safeParse({ inference }).success).toBe(ok);
  },
);
