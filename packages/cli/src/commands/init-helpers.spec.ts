import { describe, expect, test } from "bun:test";
import { isOk } from "@onrails/result";
import { LlmModelSchema } from "@renkonos/core";
import {
  buildEnvUpdates,
  createMemoryCatalogSink,
  DEFAULT_DASHBOARD_PORT,
  DEFAULT_DATABASE_URL,
  DEFAULT_MCP_PORT,
  hostsContainsHostname,
  type InitPlan,
  isComposePostgres,
  isDotLocalHostname,
  isValidHostname,
  mergeSettingsJson,
  needsHostsEntry,
  parseBrowserInstallPath,
  parseEnvContent,
  renderCaddyBlock,
  resolveDashboardUrl,
  toModelOptions,
  upsertCaddyfile,
  upsertEnvContent,
} from "./init-helpers.ts";

const basePlan = (overrides: Partial<InitPlan> = {}): InitPlan => ({
  inferenceMode: "openrouter",
  openrouterApiKey: "sk-or-test-key",
  openrouterCompletionModel: "anthropic/claude-sonnet-4",
  openrouterEmbeddingModel: "baai/bge-m3",
  databaseUrl: DEFAULT_DATABASE_URL,
  httpsMode: "none",
  dashboardPort: DEFAULT_DASHBOARD_PORT,
  mcpPort: DEFAULT_MCP_PORT,
  exposeMcpHttps: false,
  startDb: true,
  runMode: "dev",
  ...overrides,
});

describe("hostname helpers", () => {
  test("needsHostsEntry skips localhost and *.localhost", () => {
    expect(needsHostsEntry("localhost")).toBe(false);
    expect(needsHostsEntry("renkonos.localhost")).toBe(false);
    expect(needsHostsEntry("127.0.0.1")).toBe(false);
    expect(needsHostsEntry("renkonos.lan")).toBe(true);
    expect(needsHostsEntry("renkonos.local")).toBe(true);
  });

  test("isDotLocalHostname detects .local case-insensitively", () => {
    expect(isDotLocalHostname("renkonos.local")).toBe(true);
    expect(isDotLocalHostname("RENKONOS.LOCAL")).toBe(true);
    expect(isDotLocalHostname("renkonos.localhost")).toBe(false);
    expect(isDotLocalHostname("renkonos.lan")).toBe(false);
  });

  test("hostsContainsHostname ignores comments and matches tokens", () => {
    const hosts = [
      "# 127.0.0.1 commented.local",
      "127.0.0.1 localhost",
      "127.0.0.1 renkonos.local mcp.renkonos.local # renkonos",
    ].join("\n");

    expect(hostsContainsHostname(hosts, "renkonos.local")).toBe(true);
    expect(hostsContainsHostname(hosts, "mcp.renkonos.local")).toBe(true);
    expect(hostsContainsHostname(hosts, "commented.local")).toBe(false);
    expect(hostsContainsHostname(hosts, "other.local")).toBe(false);
  });

  test("isValidHostname rejects URLs and paths", () => {
    expect(isValidHostname("renkonos.local")).toBe(true);
    expect(isValidHostname("renkonos.localhost")).toBe(true);
    expect(isValidHostname("my-app.lan")).toBe(true);
    expect(isValidHostname("https://renkonos.local")).toBe(false);
    expect(isValidHostname("renkonos.local/chat")).toBe(false);
    expect(isValidHostname("")).toBe(false);
  });
});

describe("env helpers", () => {
  test("upsertEnvContent updates existing keys in place and appends new ones", () => {
    const existing = [
      "# Core",
      "DATABASE_URL=postgres://old",
      "KEEP_ME=hello",
      "",
    ].join("\n");

    const updated = upsertEnvContent(existing, {
      DATABASE_URL: DEFAULT_DATABASE_URL,
      RENKONOS_INFERENCE_PROVIDER: "openrouter",
    });

    expect(updated).toContain("# Core");
    expect(updated).toContain("KEEP_ME=hello");
    expect(updated).toContain(`DATABASE_URL=${DEFAULT_DATABASE_URL}`);
    expect(updated).toContain("RENKONOS_INFERENCE_PROVIDER=openrouter");
    expect(updated).not.toContain("postgres://old");

    const parsed = parseEnvContent(updated);
    expect(parsed.KEEP_ME).toBe("hello");
    expect(parsed.DATABASE_URL).toBe(DEFAULT_DATABASE_URL);
    expect(parsed.RENKONOS_INFERENCE_PROVIDER).toBe("openrouter");
  });

  test("buildEnvUpdates preserves real secrets and replaces placeholders", () => {
    let counter = 0;
    const gen = () => `secret-${++counter}`;

    const updates = buildEnvUpdates(
      basePlan({
        httpsMode: "caddy",
        hostname: "renkonos.local",
      }),
      {
        RENKONOS_AUTH_SECRET: "already-real-secret",
        RENKONOS_API_KEY: "change-me",
        RENKONOS_ALLOWED_HOSTS: "existing.lan",
      },
      gen,
    );

    expect(updates.RENKONOS_AUTH_SECRET).toBeUndefined();
    expect(updates.RENKONOS_API_KEY).toBe("secret-1");
    expect(updates.RENKONOS_INFERENCE_PROVIDER).toBe("openrouter");
    expect(updates.RENKONOS_EMBEDDING_PROVIDER).toBe("openrouter");
    expect(updates.RENKONOS_COMPLETION_PROVIDER).toBe("openrouter");
    expect(updates.RENKONOS_OPENROUTER_API_KEY).toBe("sk-or-test-key");
    expect(updates.RENKONOS_SECURE_COOKIES).toBe("1");
    expect(updates.RENKONOS_ALLOWED_HOSTS).toBe("existing.lan,renkonos.local");
  });

  test("buildEnvUpdates allows the MCP HTTPS host and keeps loopback", () => {
    const plan = basePlan({
      httpsMode: "caddy",
      hostname: "renkonos.lan",
      exposeMcpHttps: true,
    });
    const fresh = buildEnvUpdates(plan, {}, () => "s");
    expect(fresh.MCP_ALLOWED_HOSTS).toBe(
      "localhost,127.0.0.1,[::1],::1,mcp.renkonos.lan",
    );
    const rerun = buildEnvUpdates(
      plan,
      { MCP_ALLOWED_HOSTS: "localhost, mcp.renkonos.lan" },
      () => "s",
    );
    expect(rerun.MCP_ALLOWED_HOSTS).toBe("localhost,mcp.renkonos.lan");
    expect(
      buildEnvUpdates({ ...plan, exposeMcpHttps: false }, {}, () => "s")
        .MCP_ALLOWED_HOSTS,
    ).toBeUndefined();
  });

  test("buildEnvUpdates sets hybrid providers correctly", () => {
    const updates = buildEnvUpdates(
      basePlan({
        inferenceMode: "hybrid",
        ollamaHost: "http://localhost:11434",
      }),
      {
        RENKONOS_AUTH_SECRET: "ok-1",
        RENKONOS_API_KEY: "ok-2",
      },
      () => "unused",
    );

    expect(updates.RENKONOS_INFERENCE_PROVIDER).toBe("openrouter");
    expect(updates.RENKONOS_EMBEDDING_PROVIDER).toBe("ollama");
    expect(updates.RENKONOS_COMPLETION_PROVIDER).toBe("openrouter");
    expect(updates.RENKONOS_OLLAMA_HOST).toBe("http://localhost:11434");
  });
});

describe("mergeSettingsJson", () => {
  test("merges model pins without clobbering unrelated settings or writing api keys", () => {
    const merged = mergeSettingsJson(
      {
        logLevel: "debug",
        inference: {
          requestTimeoutMs: 60_000,
        },
      },
      basePlan(),
    );

    expect(merged.logLevel).toBe("debug");
    const inference = merged.inference as Record<string, unknown>;
    expect(inference.requestTimeoutMs).toBe(60_000);
    expect(inference.provider).toBe("openrouter");
    expect(inference.openrouter).toEqual({
      completionModel: "anthropic/claude-sonnet-4",
      embeddingModel: "baai/bge-m3",
    });
    expect(inference.extraction).toBeUndefined();
  });

  test("pins the extraction model and keeps other extraction knobs", () => {
    const merged = mergeSettingsJson(
      { inference: { extraction: { concurrency: 8 } } },
      basePlan({ openrouterExtractionModel: "google/gemini-2.5-flash-lite" }),
    );

    const inference = merged.inference as Record<string, unknown>;
    expect(inference.extraction).toEqual({
      concurrency: 8,
      model: "google/gemini-2.5-flash-lite",
    });
  });
});

describe("Caddy helpers", () => {
  test("renderCaddyBlock renders dashboard and optional MCP site blocks", () => {
    const block = renderCaddyBlock(
      basePlan({
        httpsMode: "caddy",
        hostname: "renkonos.local",
        exposeMcpHttps: true,
      }),
    );

    expect(block).toContain("renkonos.local {");
    expect(block).toContain("reverse_proxy 127.0.0.1:4860");
    expect(block).toContain("mcp.renkonos.local {");
    expect(block).toContain("reverse_proxy 127.0.0.1:4861");
  });

  test("upsertCaddyfile is idempotent and preserves other site blocks", () => {
    const existing = 'other.local {\n\trespond "hi"\n}\n';
    const block1 = renderCaddyBlock(
      basePlan({ httpsMode: "caddy", hostname: "renkonos.local" }),
    );
    const first = upsertCaddyfile(existing, block1);
    expect(first).toContain("other.local {");
    expect(first).toContain("renkonos.local {");

    const block2 = renderCaddyBlock(
      basePlan({ httpsMode: "caddy", hostname: "renkonos.lan" }),
    );
    const second = upsertCaddyfile(first, block2);
    expect(second).toContain("other.local {");
    expect(second).toContain("renkonos.lan {");
    expect(second).not.toContain("renkonos.local {");
  });

  test("resolveDashboardUrl returns https for caddy mode and http otherwise", () => {
    expect(
      resolveDashboardUrl(
        basePlan({ httpsMode: "caddy", hostname: "renkonos.local" }),
      ),
    ).toBe("https://renkonos.local");
    expect(resolveDashboardUrl(basePlan({ httpsMode: "none" }))).toBe(
      "http://localhost:4860",
    );
  });
});

describe("live model discovery helpers", () => {
  test("createMemoryCatalogSink parses upserts into LlmModel rows", async () => {
    const sink = createMemoryCatalogSink();
    const res = await sink.upsert({
      provider: "openrouter",
      modelId: "vendor/model-x",
      role: "completion",
      toolCalling: true,
      contextLength: 128_000,
    });
    expect(isOk(res)).toBe(true);
    if (isOk(res)) {
      expect(res.value.modelId).toBe("vendor/model-x");
      expect(res.value.displayName).toBe("vendor/model-x");
    }
  });

  test("toModelOptions prioritizes tool-calling completion models and 1024-dim embeddings", () => {
    const models = [
      LlmModelSchema.parse({
        provider: "openrouter",
        modelId: "z/no-tools",
        displayName: "z/no-tools",
        role: "completion",
        toolCalling: false,
        contextLength: 32_000,
      }),
      LlmModelSchema.parse({
        provider: "openrouter",
        modelId: "a/with-tools",
        displayName: "a/with-tools",
        role: "completion",
        toolCalling: true,
        contextLength: 200_000,
      }),
      LlmModelSchema.parse({
        provider: "ollama",
        modelId: "nomic-embed-text",
        displayName: "nomic-embed-text",
        role: "embedding",
        embeddingDim: 768,
      }),
      LlmModelSchema.parse({
        provider: "ollama",
        modelId: "bge-m3:latest",
        displayName: "bge-m3:latest",
        role: "embedding",
        embeddingDim: 1024,
      }),
      LlmModelSchema.parse({
        provider: "openrouter",
        modelId: "baai/bge-m3",
        displayName: "baai/bge-m3",
        role: "embedding",
        embeddingDim: null,
      }),
    ];

    const completions = toModelOptions(models, "completion");
    expect(completions.map((o) => o.value)).toEqual([
      "a/with-tools",
      "z/no-tools",
    ]);
    expect(completions[0]?.hint).toBe("tools · 200k ctx");

    const embeddings = toModelOptions(models, "embedding");
    expect(embeddings.map((o) => o.value)).toEqual([
      "bge-m3:latest",
      "baai/bge-m3",
      "nomic-embed-text",
    ]);
    expect(embeddings[0]?.hint).toContain("compatible");
    expect(embeddings[2]?.hint).toContain("mismatch");
  });
});

test("isComposePostgres only matches the loopback compose port", () => {
  expect(isComposePostgres(DEFAULT_DATABASE_URL)).toBe(true);
  expect(isComposePostgres("postgres://u:p@127.0.0.1:5433/db")).toBe(true);
  expect(isComposePostgres("postgres://u:p@localhost:5432/db")).toBe(false);
  expect(isComposePostgres("postgres://u:p@db.example.com:5433/db")).toBe(
    false,
  );
  expect(isComposePostgres("not a url")).toBe(false);
});

describe("parseBrowserInstallPath", () => {
  test.each([
    [
      "Downloading...\nchrome-headless-shell@159.0.8154.59 /home/a/.renkonos/browsers/chrome-headless-shell/linux-159/chrome-headless-shell\n",
      "/home/a/.renkonos/browsers/chrome-headless-shell/linux-159/chrome-headless-shell",
    ],
    ["npm ERR! network\n", null],
    ["", null],
  ])("%j → %j", (output, expected) => {
    expect(parseBrowserInstallPath(output)).toBe(expected);
  });
});
