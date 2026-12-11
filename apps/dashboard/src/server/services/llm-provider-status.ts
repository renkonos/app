import type { InferenceProviderType, Settings } from "@renkonos/core";
import { SettingsLoader } from "@renkonos/core/settings-loader";
import { ClaudeCliProvider } from "@renkonos/inference";
import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "~/server/middleware/session";

export type LlmProviderStatusDto = {
  id: InferenceProviderType;
  name: string;
  role: string;
  url: string | null;
  configured: boolean;
  online: boolean;
  latencyMs: number | null;
  details?: string;
};

const PROVIDER_PING_TIMEOUT_MS = 4000;

type PingResult = {
  ok: boolean;
  latencyMs: number | null;
  status: number;
};

async function tryPing(
  url: string,
  headers?: HeadersInit,
): Promise<PingResult> {
  try {
    const start = performance.now();
    const res = await fetch(url, {
      headers,
      signal: AbortSignal.timeout(PROVIDER_PING_TIMEOUT_MS),
    });
    const latencyMs = Math.round(performance.now() - start);
    return { ok: res.ok, latencyMs, status: res.status };
  } catch {
    return { ok: false, latencyMs: null, status: 0 };
  }
}

const withTrailingSlashStripped = (url: string): string =>
  url.endsWith("/") ? url.slice(0, -1) : url;

/**
 * Ollama is always "configured" (it defaults to localhost:11434), so its
 * status only ever distinguishes online vs offline — never unconfigured.
 */
async function checkOllama(host: string): Promise<LlmProviderStatusDto> {
  const result = await tryPing(`${withTrailingSlashStripped(host)}/api/tags`);
  return {
    id: "ollama",
    name: "Ollama",
    role: "Local inference host for embeddings & completions",
    url: host,
    configured: true,
    online: result.ok,
    latencyMs: result.ok ? result.latencyMs : null,
    details: result.ok
      ? `${result.latencyMs}ms latency`
      : result.status
        ? `HTTP ${result.status}`
        : "Unreachable — is Ollama running?",
  };
}

async function checkOpenRouter(
  apiKey: string | undefined,
): Promise<LlmProviderStatusDto> {
  const base = {
    id: "openrouter" as const,
    name: "OpenRouter",
    role: "Hosted completion & embedding models",
    url: "https://openrouter.ai",
    configured: Boolean(apiKey),
  };
  if (!apiKey) {
    return {
      ...base,
      online: false,
      latencyMs: null,
      details: "No API key configured",
    };
  }

  // /api/v1/key echoes back key metadata (rate limits, usage) rather than
  // just listing models, so an invalid or revoked key surfaces as a 401
  // instead of a false "online".
  const result = await tryPing("https://openrouter.ai/api/v1/key", {
    Authorization: `Bearer ${apiKey}`,
  });
  return {
    ...base,
    online: result.ok,
    latencyMs: result.ok ? result.latencyMs : null,
    details: result.ok
      ? `${result.latencyMs}ms latency`
      : result.status === 401
        ? "API key rejected"
        : result.status
          ? `HTTP ${result.status}`
          : "Unreachable",
  };
}

async function checkOpenAiCompatible(
  baseUrl: string | undefined,
  apiKey: string | undefined,
): Promise<LlmProviderStatusDto> {
  const base = {
    id: "openai-compatible" as const,
    name: "OpenAI-compatible",
    role: "vLLM, LM Studio, or a hosted compatible API",
    url: baseUrl ?? null,
    configured: Boolean(baseUrl),
  };
  if (!baseUrl) {
    return {
      ...base,
      online: false,
      latencyMs: null,
      details: "No base URL configured",
    };
  }

  const target = `${withTrailingSlashStripped(baseUrl)}/models`;
  const result = await tryPing(
    target,
    apiKey ? { Authorization: `Bearer ${apiKey}` } : undefined,
  );
  return {
    ...base,
    online: result.ok,
    latencyMs: result.ok ? result.latencyMs : null,
    details: result.ok
      ? `${result.latencyMs}ms latency`
      : result.status
        ? `HTTP ${result.status}`
        : "Unreachable",
  };
}

const usesClaudeCli = (inf: Settings["inference"]): boolean =>
  inf.claudeCli !== undefined ||
  [inf.provider, inf.completionProvider, inf.extraction?.provider].includes(
    "claude-cli",
  );

/**
 * "Configured" means selected or given a `claudeCli` block — so an unused
 * provider never spawns `claude --version` on every status poll.
 */
async function checkClaudeCli(
  settings: Settings | null,
): Promise<LlmProviderStatusDto> {
  const binaryPath = settings?.inference.claudeCli?.binaryPath ?? "claude";
  const base = {
    id: "claude-cli" as const,
    name: "Claude CLI",
    role: "Claude Code in headless mode, completion only",
    url: null,
    configured: settings ? usesClaudeCli(settings.inference) : false,
  };
  if (!settings || !base.configured) {
    return { ...base, online: false, latencyMs: null, details: "Not selected" };
  }
  const provider = new ClaudeCliProvider({
    ...settings,
    inference: {
      ...settings.inference,
      requestTimeoutMs: PROVIDER_PING_TIMEOUT_MS,
    },
  });
  const start = performance.now();
  const error = await provider.verifyAvailability().match(
    () => null,
    (e) => e.message,
  );
  const latencyMs = Math.round(performance.now() - start);
  return {
    ...base,
    online: error === null,
    latencyMs: error === null ? latencyMs : null,
    details: error ?? `${binaryPath} responded in ${latencyMs}ms`,
  };
}

/**
 * Live connectivity check for the inference providers, mirroring
 * `getSidecarsStatus` for the "Providers" settings card: a per-provider
 * online/offline/unconfigured badge instead of the lagging "N models
 * discovered" signal the catalog alone gives.
 */
export const getLlmProviderStatus = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async (): Promise<LlmProviderStatusDto[]> => {
    try {
      const loader = new SettingsLoader();
      const loaded = await loader.load();
      const settings = loaded._tag === "Ok" ? loaded.value : null;
      const inf = settings?.inference;
      const ollamaHost =
        inf?.ollama?.host ?? settings?.ollamaHost ?? "http://localhost:11434";

      return await Promise.all([
        checkOllama(ollamaHost),
        checkOpenRouter(inf?.openrouter?.apiKey ?? settings?.apiKey),
        checkOpenAiCompatible(
          inf?.openaiCompatible?.baseUrl,
          inf?.openaiCompatible?.apiKey,
        ),
        checkClaudeCli(settings),
      ]);
    } catch {
      return [];
    }
  });
