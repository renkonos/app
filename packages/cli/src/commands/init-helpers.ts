import { match } from "@onrails/pattern";
import { err, ok, okAsync, type Result } from "@onrails/result";
import {
  DEFAULT_OPENROUTER_EXTRACTION_MODEL,
  EMBEDDING_DIMENSION,
  type LlmModel,
  LlmModelSchema,
  type LlmModelUpsertInput,
} from "@renkonos/core";
import type { LlmModelUpsertSink } from "@renkonos/inference";

export type InferenceSetupMode = "openrouter" | "ollama" | "hybrid";
export type HttpsMode = "caddy" | "none";
export type RunMode = "services" | "dev";

export type InitPlan = {
  inferenceMode: InferenceSetupMode;
  openrouterApiKey?: string;
  openrouterCompletionModel?: string;
  openrouterExtractionModel?: string;
  openrouterEmbeddingModel?: string;
  ollamaHost?: string;
  ollamaCompletionModel?: string;
  ollamaEmbeddingModel?: string;
  databaseUrl: string;
  httpsMode: HttpsMode;
  hostname?: string;
  dashboardPort: number;
  mcpPort: number;
  exposeMcpHttps: boolean;
  startDb: boolean;
  runMode: RunMode;
};

export type ModelOption = {
  value: string;
  label: string;
  hint?: string;
};

export const DEFAULT_DATABASE_URL =
  "postgres://postgres:postgres@localhost:5433/postgres";
export const DEFAULT_OLLAMA_HOST = "http://localhost:11434";
export const DEFAULT_DASHBOARD_PORT = 4860;
export const DEFAULT_MCP_PORT = 4861;

/**
 * In-memory catalog sink so `refreshOpenRouterCatalog` / `refreshOllamaCatalog`
 * can run live model discovery during `init` before Postgres is started.
 */
export function createMemoryCatalogSink(): LlmModelUpsertSink {
  return {
    upsert: (input: LlmModelUpsertInput) =>
      okAsync(
        LlmModelSchema.parse({
          ...input,
          displayName: input.displayName ?? input.modelId,
        }),
      ),
    disableStale: () => okAsync(0),
  };
}

const formatContextHint = (contextLength: number | null): string | undefined =>
  contextLength ? `${Math.round(contextLength / 1000)}k ctx` : undefined;

const completionHint = (model: LlmModel): string | undefined => {
  const parts = [
    model.toolCalling ? "tools" : undefined,
    formatContextHint(model.contextLength),
  ].filter((part): part is string => Boolean(part));
  return parts.length > 0 ? parts.join(" · ") : undefined;
};

const embeddingHint = (model: LlmModel): string | undefined => {
  if (model.embeddingDim === null) return undefined;
  return model.embeddingDim === EMBEDDING_DIMENSION
    ? `${model.embeddingDim}-dim (compatible)`
    : `${model.embeddingDim}-dim (mismatch: need ${EMBEDDING_DIMENSION})`;
};

/**
 * Converts live-discovered `LlmModel` rows into sorted picker options for a
 * given role. Completion models prioritize tool-calling; embedding models
 * prioritize rows known to match `EMBEDDING_DIMENSION` (1024).
 */
export function toModelOptions(
  models: readonly LlmModel[],
  role: "completion" | "embedding",
  recommended?: string,
): ModelOption[] {
  const matching = models.filter(
    (m) => m.enabled && (m.role === role || m.role === "both"),
  );

  const rank = (m: LlmModel): number => {
    if (role === "completion") return m.toolCalling ? 0 : 1;
    if (m.embeddingDim === EMBEDDING_DIMENSION) return 0;
    if (m.embeddingDim === null) return 1;
    return 2;
  };

  const sorted = [...matching].sort((a, b) => {
    const diff = rank(a) - rank(b);
    return diff !== 0 ? diff : a.modelId.localeCompare(b.modelId);
  });

  const options = sorted.map((m) => ({
    value: m.modelId,
    label: m.modelId,
    hint: role === "completion" ? completionHint(m) : embeddingHint(m),
  }));
  // Enter takes the first option, so a known-good pick goes on top.
  const pick = options.find((opt) => opt.value === recommended);
  if (!pick) return options;
  return [
    { ...pick, hint: ["recommended", pick.hint].filter(Boolean).join(" · ") },
    ...options.filter((opt) => opt !== pick),
  ];
}

/** 1024-dim text embeddings; the same model as the Ollama default `bge-m3`. */
export const RECOMMENDED_OPENROUTER_EMBEDDING_MODEL = "baai/bge-m3";

/** `.env` secret values that mean "not set yet" — the wizard replaces them. */
export const PLACEHOLDER_SECRETS: ReadonlySet<string> = new Set([
  "",
  "change-me",
  "local-dev-token",
]);

const LOOPBACK_HOSTNAMES = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/**
 * True when `databaseUrl` is the compose `postgres` service (loopback, the
 * port `DEFAULT_DATABASE_URL` uses) — the only database `docker compose up
 * postgres` can bring up. Any other URL only gets migrations.
 */
export function isComposePostgres(databaseUrl: string): boolean {
  try {
    const url = new URL(databaseUrl);
    return (
      LOOPBACK_HOSTNAMES.has(url.hostname) &&
      url.port === new URL(DEFAULT_DATABASE_URL).port
    );
  } catch {
    return false;
  }
}

const CADDY_BLOCK_START = "# >>> renkonos-init >>>";
const CADDY_BLOCK_END = "# <<< renkonos-init <<<";

/** True when the hostname needs an `/etc/hosts` entry (`.localhost` resolves natively). */
export function needsHostsEntry(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase();
  return (
    normalized !== "localhost" &&
    !normalized.endsWith(".localhost") &&
    normalized !== "127.0.0.1"
  );
}

/** True when the hostname uses `.local` (reserved for Bonjour/mDNS on macOS). */
export function isDotLocalHostname(hostname: string): boolean {
  return hostname.trim().toLowerCase().endsWith(".local");
}

/** Checks whether `/etc/hosts` already maps `hostname` on an active line. */
export function hostsContainsHostname(
  hostsContent: string,
  hostname: string,
): boolean {
  const target = hostname.trim().toLowerCase();
  for (const rawLine of hostsContent.split("\n")) {
    const line = rawLine.split("#")[0]?.trim() ?? "";
    if (!line) continue;
    const tokens = line.split(/\s+/).slice(1);
    if (tokens.some((token) => token.toLowerCase() === target)) {
      return true;
    }
  }
  return false;
}

/** Validates a bare hostname (no protocol, path, or port). */
export function isValidHostname(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || trimmed.includes("://") || trimmed.includes("/")) {
    return false;
  }
  return /^[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?)*$/.test(
    trimmed,
  );
}

/** Parses an existing `.env` file into key-value pairs (ignores comments/blanks). */
export function parseEnvContent(content: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of content.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    let value = trimmed.slice(eq + 1).trim();
    const hash = value.indexOf(" #");
    if (hash !== -1) value = value.slice(0, hash).trim();
    out[trimmed.slice(0, eq).trim()] = value.replace(/^['"]|['"]$/g, "");
  }
  return out;
}

const formatEnvValue = (value: string): string =>
  /[\s#"'$]/.test(value) ? JSON.stringify(value) : value;

const trimTrailingEmptyLines = (lines: readonly string[]): string[] => {
  let end = lines.length;
  while (end > 0 && lines[end - 1] === "") end -= 1;
  return lines.slice(0, end);
};

/**
 * Updates active keys in `.env` in place and appends any missing keys at the
 * bottom, preserving existing comments, blank lines, and unrelated variables.
 */
export function upsertEnvContent(
  existing: string,
  updates: Readonly<Record<string, string>>,
): string {
  const remaining = new Map(Object.entries(updates));
  const lines =
    existing.length > 0 ? existing.replace(/\r\n/g, "\n").split("\n") : [];

  const updatedLines = lines.map((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) return line;
    const eq = trimmed.indexOf("=");
    if (eq === -1) return line;
    const key = trimmed.slice(0, eq).trim();
    const nextValue = remaining.get(key);
    if (nextValue === undefined) return line;
    remaining.delete(key);
    return `${key}=${formatEnvValue(nextValue)}`;
  });

  const trimmedLines = trimTrailingEmptyLines(updatedLines);
  const appended =
    remaining.size > 0
      ? [
          ...(trimmedLines.length > 0 ? [""] : []),
          ...Array.from(
            remaining,
            ([key, value]) => `${key}=${formatEnvValue(value)}`,
          ),
        ]
      : [];

  return `${[...trimmedLines, ...appended].join("\n").replace(/\n+$/, "")}\n`;
}

/** Mirrors the MCP server's default Host allowlist for a loopback bind. */
const MCP_LOOPBACK_HOSTS = "localhost,127.0.0.1,[::1],::1";

/** Appends `entry` to a comma-separated list, trimming and de-duplicating. */
const mergeCsv = (list: string | undefined, entry: string): string =>
  Array.from(
    new Set([
      ...(list ?? "")
        .split(",")
        .map((h) => h.trim())
        .filter(Boolean),
      entry,
    ]),
  ).join(",");

/** The value, unless it is unset or a placeholder. */
const realSecret = (value: string | undefined): string | undefined =>
  value && !PLACEHOLDER_SECRETS.has(value) ? value : undefined;

/** `renkonos init --yes` answers; unset ones fall back to env, then defaults. */
export type InitFlags = {
  inference?: string;
  completionModel?: string;
  extractionModel?: string;
  embeddingModel?: string;
  ollamaHost?: string;
  run?: string;
  /** `--no-db` sets false: skip starting Postgres and migrating. */
  db?: boolean;
};

const INFERENCE_MODES: readonly InferenceSetupMode[] = [
  "openrouter",
  "hybrid",
  "ollama",
];
const RUN_MODES: readonly RunMode[] = ["services", "dev"];

const oneOf = <T extends string>(
  values: readonly T[],
  value: string,
): value is T => values.some((v) => v === value);

/**
 * The non-interactive twin of the wizard's prompts. `env` is the process env
 * (shell over `.env`); the OpenRouter key comes only from there, never a flag,
 * so it stays out of shell history. Local HTTPS needs sudo prompts, so this
 * path always plans plain http.
 */
export function planFromFlags(
  flags: InitFlags,
  existing: Readonly<Record<string, string>>,
  env: Readonly<Record<string, string | undefined>>,
): Result<InitPlan, string> {
  const key = realSecret(env.RENKONOS_OPENROUTER_API_KEY);
  const inference = flags.inference ?? (key ? "openrouter" : "ollama");
  if (!oneOf(INFERENCE_MODES, inference)) {
    return err(`--inference must be one of: ${INFERENCE_MODES.join(", ")}`);
  }
  const run = flags.run ?? "services";
  if (!oneOf(RUN_MODES, run)) {
    return err(`--run must be one of: ${RUN_MODES.join(", ")}`);
  }
  const usesOpenRouter = inference !== "ollama";
  if (usesOpenRouter && !key) {
    return err(
      "Export RENKONOS_OPENROUTER_API_KEY (or set it in .env) for --inference openrouter|hybrid",
    );
  }
  const usesOllama = inference !== "openrouter";
  return ok({
    inferenceMode: inference,
    ...(usesOpenRouter
      ? {
          openrouterApiKey:
            key !== existing.RENKONOS_OPENROUTER_API_KEY ? key : undefined,
          openrouterCompletionModel: flags.completionModel,
          openrouterExtractionModel:
            flags.extractionModel ?? DEFAULT_OPENROUTER_EXTRACTION_MODEL,
          openrouterEmbeddingModel:
            inference === "openrouter"
              ? (flags.embeddingModel ?? RECOMMENDED_OPENROUTER_EMBEDDING_MODEL)
              : undefined,
        }
      : {}),
    ...(usesOllama
      ? {
          ollamaHost:
            flags.ollamaHost ??
            (existing.RENKONOS_OLLAMA_HOST || DEFAULT_OLLAMA_HOST),
          // Unset falls back to the provider default (bge-m3:latest).
          ollamaEmbeddingModel: flags.embeddingModel,
          ollamaCompletionModel:
            inference === "ollama" ? flags.completionModel : undefined,
        }
      : {}),
    databaseUrl: existing.DATABASE_URL || DEFAULT_DATABASE_URL,
    httpsMode: "none",
    dashboardPort: DEFAULT_DASHBOARD_PORT,
    mcpPort: DEFAULT_MCP_PORT,
    exposeMcpHttps: false,
    startDb: flags.db !== false,
    runMode: run,
  });
}

/** Builds the `.env` key-value updates for a given {@link InitPlan}. */
export function buildEnvUpdates(
  plan: InitPlan,
  existing: Readonly<Record<string, string>>,
  randomSecret: () => string,
  shell: Readonly<Record<string, string | undefined>> = {},
): Record<string, string> {
  const updates: Record<string, string> = {
    DATABASE_URL: plan.databaseUrl,
  };

  const existingAuthSecret = existing.RENKONOS_AUTH_SECRET ?? "";
  if (PLACEHOLDER_SECRETS.has(existingAuthSecret)) {
    updates.RENKONOS_AUTH_SECRET = randomSecret();
  }

  const existingApiKey = existing.RENKONOS_API_KEY ?? "";
  if (PLACEHOLDER_SECRETS.has(existingApiKey)) {
    // MCP clients may already send a key the shell exports; keep it working.
    updates.RENKONOS_API_KEY =
      realSecret(shell.RENKONOS_API_KEY) ?? randomSecret();
  }

  match(plan.inferenceMode)
    .with("openrouter", () => {
      updates.RENKONOS_INFERENCE_PROVIDER = "openrouter";
      updates.RENKONOS_EMBEDDING_PROVIDER = "openrouter";
      updates.RENKONOS_COMPLETION_PROVIDER = "openrouter";
      if (plan.openrouterApiKey) {
        updates.RENKONOS_OPENROUTER_API_KEY = plan.openrouterApiKey;
      }
    })
    .with("ollama", () => {
      updates.RENKONOS_INFERENCE_PROVIDER = "ollama";
      updates.RENKONOS_EMBEDDING_PROVIDER = "ollama";
      updates.RENKONOS_COMPLETION_PROVIDER = "ollama";
      if (plan.ollamaHost) {
        updates.RENKONOS_OLLAMA_HOST = plan.ollamaHost;
      }
    })
    .with("hybrid", () => {
      updates.RENKONOS_INFERENCE_PROVIDER = "openrouter";
      updates.RENKONOS_EMBEDDING_PROVIDER = "ollama";
      updates.RENKONOS_COMPLETION_PROVIDER = "openrouter";
      if (plan.openrouterApiKey) {
        updates.RENKONOS_OPENROUTER_API_KEY = plan.openrouterApiKey;
      }
      if (plan.ollamaHost) {
        updates.RENKONOS_OLLAMA_HOST = plan.ollamaHost;
      }
    })
    .exhaustive();

  if (plan.httpsMode === "caddy" && plan.hostname) {
    updates.RENKONOS_SECURE_COOKIES = "1";
    if (needsHostsEntry(plan.hostname)) {
      updates.RENKONOS_ALLOWED_HOSTS = mergeCsv(
        existing.RENKONOS_ALLOWED_HOSTS,
        plan.hostname,
      );
    }
    if (plan.exposeMcpHttps) {
      // A set list replaces the MCP server's loopback default, so keep loopback.
      updates.MCP_ALLOWED_HOSTS = mergeCsv(
        existing.MCP_ALLOWED_HOSTS ?? MCP_LOOPBACK_HOSTS,
        `mcp.${plan.hostname}`,
      );
    }
  }

  return updates;
}

const asRecord = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

/**
 * Merges inference provider & model pins into an existing `settings.json`
 * object without clobbering unrelated settings or writing API keys to disk.
 */
export function mergeSettingsJson(
  existing: Record<string, unknown>,
  plan: InitPlan,
): Record<string, unknown> {
  const prevInference = asRecord(existing.inference);
  const prevOpenRouter = asRecord(prevInference.openrouter);
  const prevOllama = asRecord(prevInference.ollama);
  const prevExtraction = asRecord(prevInference.extraction);

  const providers = match(plan.inferenceMode)
    .with("openrouter", () => ({
      provider: "openrouter",
      embeddingProvider: "openrouter",
      completionProvider: "openrouter",
    }))
    .with("ollama", () => ({
      provider: "ollama",
      embeddingProvider: "ollama",
      completionProvider: "ollama",
    }))
    .with("hybrid", () => ({
      provider: "openrouter",
      embeddingProvider: "ollama",
      completionProvider: "openrouter",
    }))
    .exhaustive();

  const nextOpenRouter: Record<string, unknown> = {
    ...prevOpenRouter,
    ...(plan.openrouterCompletionModel
      ? { completionModel: plan.openrouterCompletionModel }
      : {}),
    ...(plan.openrouterEmbeddingModel
      ? { embeddingModel: plan.openrouterEmbeddingModel }
      : {}),
  };

  const nextOllama: Record<string, unknown> = {
    ...prevOllama,
    ...(plan.ollamaCompletionModel
      ? { completionModel: plan.ollamaCompletionModel }
      : {}),
    ...(plan.ollamaEmbeddingModel
      ? { embeddingModel: plan.ollamaEmbeddingModel }
      : {}),
  };

  return {
    ...existing,
    ...(plan.ollamaHost ? { ollamaHost: plan.ollamaHost } : {}),
    inference: {
      ...prevInference,
      ...providers,
      ...(Object.keys(nextOpenRouter).length > 0
        ? { openrouter: nextOpenRouter }
        : {}),
      ...(Object.keys(nextOllama).length > 0 ? { ollama: nextOllama } : {}),
      ...(plan.openrouterExtractionModel
        ? {
            extraction: {
              ...prevExtraction,
              model: plan.openrouterExtractionModel,
            },
          }
        : {}),
    },
  };
}

/** The Caddyfile without the `renkonos-init` block, or null when it has none. */
export function removeCaddyBlock(existing: string): string | null {
  if (!existing.includes(CADDY_BLOCK_START)) return null;
  const rest = upsertCaddyfile(existing, "");
  return rest.trim().length > 0 ? rest : "";
}

/** Renders the marked Caddyfile block for RenkonOS local HTTPS. */
export function renderCaddyBlock(plan: InitPlan): string {
  const host = plan.hostname?.trim();
  if (!host) return "";

  const blocks = [
    `${host} {\n\ttls internal\n\treverse_proxy 127.0.0.1:${plan.dashboardPort}\n}`,
  ];

  if (plan.exposeMcpHttps) {
    blocks.push(
      `mcp.${host} {\n\ttls internal\n\treverse_proxy 127.0.0.1:${plan.mcpPort}\n}`,
    );
  }

  return `${CADDY_BLOCK_START}\n${blocks.join("\n\n")}\n${CADDY_BLOCK_END}`;
}

/**
 * Replaces an existing `renkonos-init` block in a Caddyfile, or appends it at
 * the end, preserving every other site block untouched.
 */
export function upsertCaddyfile(existing: string, block: string): string {
  const normalized = existing.replace(/\r\n/g, "\n");
  const startIdx = normalized.indexOf(CADDY_BLOCK_START);
  const endIdx = normalized.indexOf(CADDY_BLOCK_END);

  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    const before = normalized.slice(0, startIdx).replace(/\n+$/, "");
    const after = normalized
      .slice(endIdx + CADDY_BLOCK_END.length)
      .replace(/^\n+/, "");
    const parts = [before, block, after].filter((part) => part.length > 0);
    return `${parts.join("\n\n")}\n`;
  }

  const trimmed = normalized.replace(/\n+$/, "");
  return trimmed.length > 0 ? `${trimmed}\n\n${block}\n` : `${block}\n`;
}

/** Returns the user-facing dashboard URL for the completed setup. */
export function resolveDashboardUrl(plan: InitPlan): string {
  return plan.httpsMode === "caddy" && plan.hostname
    ? `https://${plan.hostname}`
    : `http://localhost:${plan.dashboardPort}`;
}

/**
 * Binary path from `@puppeteer/browsers install` output, whose result line is
 * `<browser>@<buildId> <path>`. Null when no such line is printed.
 */
export function parseBrowserInstallPath(output: string): string | null {
  const line = output
    .trim()
    .split("\n")
    .findLast((l) => /^\S+@\S+ \//.test(l));
  return line ? line.slice(line.indexOf(" ") + 1).trim() : null;
}

/** Where `bun link` puts global commands: `$BUN_INSTALL/bin`, default `~/.bun/bin`. */
export const bunGlobalBin = (
  bunInstall: string | undefined,
  home: string,
): string => `${bunInstall || `${home}/.bun`}/bin`;

/** Whether `dir` is an entry of a `PATH` value (trailing slashes ignored). */
export const isOnPath = (pathVar: string | undefined, dir: string): boolean =>
  (pathVar ?? "")
    .split(":")
    .some((entry) => entry.replace(/\/+$/, "") === dir.replace(/\/+$/, ""));
