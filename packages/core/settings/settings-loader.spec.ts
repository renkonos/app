import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmod, mkdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isOk, unwrap } from "@onrails/result";
import { SettingsLoader } from "./settings-loader";

describe("SettingsLoader", () => {
  const testDir = join(
    tmpdir(),
    `renkonos-test-${Math.random().toString(36).slice(2)}`,
  );
  const testConfigPath = join(testDir, "settings.json");
  const KEYS = [
    "RENKONOS_OLLAMA_HOST",
    "DATABASE_URL",
    "RENKONOS_LOG_LEVEL",
    "RENKONOS_WEB_EXTRACTOR_URL",
    "RENKONOS_WEB_EXTRACTOR_TOKEN",
    "RENKONOS_EXTRACTION_PROVIDER",
    "RENKONOS_EXTRACTION_MODEL",
    "RENKONOS_EXTRACTION_CONCURRENCY",
    "RENKONOS_EXTRACTION_SIDECAR_URL",
    "RENKONOS_EXTRACTION_SIDECAR_TOKEN",
    "RENKONOS_EXTRACTION_SIDECAR_THRESHOLD",
    "RENKONOS_EXTRACTION_SIDECAR_MODEL",
    "RENKONOS_PROVIDER_REQUEST_TIMEOUT_MS",
    "RENKONOS_INFERENCE_PROVIDER",
    "RENKONOS_EMBEDDING_PROVIDER",
    "RENKONOS_COMPLETION_PROVIDER",
    "RENKONOS_OPENROUTER_API_KEY",
    "RENKONOS_OPENAI_BASE_URL",
    "RENKONOS_OPENAI_API_KEY",
    "RENKONOS_OPENAI_EMBEDDING_MODEL",
    "RENKONOS_OPENAI_COMPLETION_MODEL",
  ] as const;
  const snapshot: Partial<Record<(typeof KEYS)[number], string | undefined>> =
    {};

  beforeEach(async () => {
    await mkdir(testDir, { recursive: true });
    for (const k of KEYS) {
      snapshot[k] = process.env[k];
      delete process.env[k];
    }
  });

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true });
    for (const k of KEYS) {
      const v = snapshot[k];
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  test("loads defaults when no file or env exists", async () => {
    const loader = new SettingsLoader(testConfigPath);
    const result = await loader.load();

    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value.ollamaHost).toBe("http://localhost:11434");
    }
  });

  test("loads from config file", async () => {
    const config = { ollamaHost: "http://my-ollama:11434" };
    await writeFile(testConfigPath, JSON.stringify(config));

    const loader = new SettingsLoader(testConfigPath);
    const result = await loader.load();

    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value.ollamaHost).toBe("http://my-ollama:11434");
    }
  });

  test("save replaces the content and keeps the file mode", async () => {
    await writeFile(testConfigPath, " ".repeat(10_000));
    await chmod(testConfigPath, 0o600);

    const loader = new SettingsLoader(testConfigPath);
    const settings = unwrap(await loader.load());
    const saved = await loader.save({
      ...settings,
      ollamaHost: "http://saved:11434",
    });

    expect(isOk(saved)).toBe(true);
    expect(unwrap(await loader.load()).ollamaHost).toBe("http://saved:11434");
    expect((await stat(testConfigPath)).mode & 0o777).toBe(0o600);
  });

  test("env vars override config file", async () => {
    const config = { ollamaHost: "http://my-ollama:11434" };
    await writeFile(testConfigPath, JSON.stringify(config));
    process.env.RENKONOS_OLLAMA_HOST = "http://env-ollama:11434";

    const loader = new SettingsLoader(testConfigPath);
    const result = await loader.load();

    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value.ollamaHost).toBe("http://env-ollama:11434");
    }
  });

  test("handles environment variable DATABASE_URL", async () => {
    process.env.DATABASE_URL = "postgres://env-db:5432/db";
    const loader = new SettingsLoader(testConfigPath);
    const result = await loader.load();

    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value.databaseUrl).toBe("postgres://env-db:5432/db");
    }
  });

  test("env log level overrides saved settings", async () => {
    await writeFile(testConfigPath, JSON.stringify({ logLevel: "warn" }));
    process.env.RENKONOS_LOG_LEVEL = "debug";

    const loader = new SettingsLoader(testConfigPath);
    const result = await loader.load();

    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value.logLevel).toBe("debug");
    }
  });

  test("web.extractorService set when both URL and token env present", async () => {
    process.env.RENKONOS_WEB_EXTRACTOR_URL = "http://extractor:4862";
    process.env.RENKONOS_WEB_EXTRACTOR_TOKEN = "secret";

    const loader = new SettingsLoader(testConfigPath);
    const result = await loader.load();

    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value.web.extractorService).toEqual({
        url: "http://extractor:4862",
        token: "secret",
      });
    }
  });

  test("web.extractorService stays unset when only URL provided", async () => {
    process.env.RENKONOS_WEB_EXTRACTOR_URL = "http://extractor:4862";

    const loader = new SettingsLoader(testConfigPath);
    const result = await loader.load();

    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value.web.extractorService).toBeUndefined();
    }
  });

  test("inference.extraction picks up model + concurrency from env", async () => {
    process.env.RENKONOS_EXTRACTION_PROVIDER = "ollama";
    process.env.RENKONOS_EXTRACTION_MODEL = "qwen3:4b";
    process.env.RENKONOS_EXTRACTION_CONCURRENCY = "8";

    const loader = new SettingsLoader(testConfigPath);
    const result = await loader.load();

    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value.inference.extraction).toEqual({
        provider: "ollama",
        model: "qwen3:4b",
        concurrency: 8,
      });
    }
  });

  test("inference.extraction supports model-only override (concurrency stays unset)", async () => {
    process.env.RENKONOS_EXTRACTION_MODEL = "qwen3:4b";

    const loader = new SettingsLoader(testConfigPath);
    const result = await loader.load();

    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value.inference.extraction).toEqual({
        model: "qwen3:4b",
      });
    }
  });

  test("inference.requestTimeoutMs defaults to 120s when unset", async () => {
    const loader = new SettingsLoader(testConfigPath);
    const result = await loader.load();

    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value.inference.requestTimeoutMs).toBe(120_000);
    }
  });

  test("inference.requestTimeoutMs picks up RENKONOS_PROVIDER_REQUEST_TIMEOUT_MS", async () => {
    process.env.RENKONOS_PROVIDER_REQUEST_TIMEOUT_MS = "300000";

    const loader = new SettingsLoader(testConfigPath);
    const result = await loader.load();

    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value.inference.requestTimeoutMs).toBe(300_000);
    }
  });

  test("openrouter api key env override does not erase saved inference settings", async () => {
    await writeFile(
      testConfigPath,
      JSON.stringify({
        inference: {
          provider: "openrouter",
          completionProvider: "openrouter",
          embeddingProvider: "openrouter",
          openrouter: {
            completionModel: "openai/gpt-4.1-mini",
            embeddingModel: "openai/text-embedding-3-small",
          },
        },
      }),
    );
    process.env.RENKONOS_OPENROUTER_API_KEY = "secret";

    const loader = new SettingsLoader(testConfigPath);
    const result = await loader.load();

    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value.inference.provider).toBe("openrouter");
      expect(result.value.inference.completionProvider).toBe("openrouter");
      expect(result.value.inference.openrouter?.completionModel).toBe(
        "openai/gpt-4.1-mini",
      );
      expect(result.value.inference.embeddingProvider).toBe("openrouter");
      expect(result.value.inference.openrouter?.embeddingModel).toBe(
        "openai/text-embedding-3-small",
      );
      expect(result.value.inference.openrouter?.apiKey).toBe("secret");
    }
  });

  test("openai env overrides merge into saved openai-compatible settings", async () => {
    await writeFile(
      testConfigPath,
      JSON.stringify({
        inference: {
          provider: "openai-compatible",
          openaiCompatible: {
            baseUrl: "http://saved-vllm:8000/v1",
            completionModel: "saved-chat-model",
          },
        },
      }),
    );
    process.env.RENKONOS_OPENAI_API_KEY = "secret";
    process.env.RENKONOS_OPENAI_EMBEDDING_MODEL = "text-embedding-model";

    const loader = new SettingsLoader(testConfigPath);
    const result = await loader.load();

    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value.inference.provider).toBe("openai-compatible");
      expect(result.value.inference.openaiCompatible?.baseUrl).toBe(
        "http://saved-vllm:8000/v1",
      );
      expect(result.value.inference.openaiCompatible?.completionModel).toBe(
        "saved-chat-model",
      );
      expect(result.value.inference.openaiCompatible?.embeddingModel).toBe(
        "text-embedding-model",
      );
      expect(result.value.inference.openaiCompatible?.apiKey).toBe("secret");
    }
  });
});

describe("SettingsLoader voice sidecar", () => {
  // Own temp config: a bare `new SettingsLoader()` reads the developer's real
  // ~/.renkonos/settings.json, whose tts.sidecar block would supply a token and
  // voice these tests assume are absent. Green on CI, red on a configured box.
  const testDir = join(
    tmpdir(),
    `renkonos-voice-test-${Math.random().toString(36).slice(2)}`,
  );
  const testConfigPath = join(testDir, "settings.json");
  const keys = [
    "RENKONOS_TTS_SIDECAR_URL",
    "RENKONOS_TTS_SIDECAR_TOKEN",
    "RENKONOS_TTS_SIDECAR_VOICE",
    "RENKONOS_STT_SIDECAR_URL",
    "RENKONOS_STT_SIDECAR_TOKEN",
  ] as const;
  const snapshot: Record<string, string | undefined> = {};

  beforeEach(async () => {
    await mkdir(testDir, { recursive: true });
    for (const k of keys) {
      snapshot[k] = process.env[k];
      delete process.env[k];
    }
  });
  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true });
    for (const k of keys) {
      if (snapshot[k] === undefined) delete process.env[k];
      else process.env[k] = snapshot[k];
    }
  });

  test("set when URL + token present (voice optional)", async () => {
    process.env.RENKONOS_TTS_SIDECAR_URL = "http://tts-sidecar:80";
    process.env.RENKONOS_TTS_SIDECAR_TOKEN = "secret";
    process.env.RENKONOS_TTS_SIDECAR_VOICE = "marius";

    const result = await new SettingsLoader(testConfigPath).load();

    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value.voice?.tts?.sidecar).toEqual({
        url: "http://tts-sidecar:80",
        token: "secret",
        voice: "marius",
      });
    }
  });

  test("stays unset when only URL provided", async () => {
    process.env.RENKONOS_TTS_SIDECAR_URL = "http://tts-sidecar:80";

    const result = await new SettingsLoader(testConfigPath).load();

    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value.voice?.tts?.sidecar).toBeUndefined();
    }
  });

  test("stt.sidecar is set when its URL + token are present", async () => {
    process.env.RENKONOS_STT_SIDECAR_URL = "http://stt-sidecar:80";
    process.env.RENKONOS_STT_SIDECAR_TOKEN = "secret";

    const result = await new SettingsLoader(testConfigPath).load();

    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value.voice?.stt?.sidecar).toEqual({
        url: "http://stt-sidecar:80",
        token: "secret",
      });
    }
  });

  test("tts and stt arms configure independently", async () => {
    process.env.RENKONOS_STT_SIDECAR_URL = "http://stt-sidecar:80";
    process.env.RENKONOS_STT_SIDECAR_TOKEN = "secret";

    const result = await new SettingsLoader(testConfigPath).load();

    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value.voice?.stt?.sidecar).toBeDefined();
      expect(result.value.voice?.tts?.sidecar).toBeUndefined();
    }
  });
});
