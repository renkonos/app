import { chmodSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import * as p from "@clack/prompts";
import { isErr, isOk } from "@onrails/result";
import {
  type BrowserBackend,
  DEFAULT_OPENROUTER_EXTRACTION_MODEL,
  type LlmModel,
  resolveBrowserBackend,
} from "@renkonos/core";
import {
  refreshOllamaCatalog,
  refreshOpenRouterCatalog,
} from "@renkonos/inference";
import { exec } from "../exec.ts";
import {
  caddyAdminUp,
  repoRoot,
  resolveCaddyfilePath,
  shellEnvOverrides,
} from "../lib.ts";
import {
  buildEnvUpdates,
  bunGlobalBin,
  createMemoryCatalogSink,
  DEFAULT_DASHBOARD_PORT,
  DEFAULT_DATABASE_URL,
  DEFAULT_MCP_PORT,
  DEFAULT_OLLAMA_HOST,
  type HttpsMode,
  hostsContainsHostname,
  type InferenceSetupMode,
  type InitFlags,
  type InitPlan,
  isComposePostgres,
  isDotLocalHostname,
  isOnPath,
  isValidHostname,
  type ModelOption,
  mergeSettingsJson,
  needsHostsEntry,
  PLACEHOLDER_SECRETS,
  parseBrowserInstallPath,
  parseEnvContent,
  planFromFlags,
  RECOMMENDED_OPENROUTER_EMBEDDING_MODEL,
  type RunMode,
  renderCaddyBlock,
  resolveDashboardUrl,
  toModelOptions,
  upsertCaddyfile,
  upsertEnvContent,
} from "./init-helpers.ts";

export type InitCommandResult = {
  ok: boolean;
  cancelled?: boolean;
  dashboardUrl?: string;
  error?: string;
};

type CancelSignal = symbol;

const isCancelled = (value: unknown): value is CancelSignal =>
  p.isCancel(value);

const randomHexSecret = (): string => {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
};

async function readTextIfExists(path: string): Promise<string> {
  const file = Bun.file(path);
  return (await file.exists()) ? file.text() : "";
}

async function readJsonObjectIfExists(
  path: string,
): Promise<Record<string, unknown>> {
  const raw = await readTextIfExists(path);
  if (!raw.trim()) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed !== null &&
      typeof parsed === "object" &&
      !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function resolveHome(env: Readonly<Record<string, string>>): string {
  return (
    env.RENKONOS_HOME ||
    process.env.RENKONOS_HOME ||
    join(homedir(), ".renkonos")
  );
}

function resolveSettingsPath(env: Readonly<Record<string, string>>): string {
  return join(resolveHome(env), "settings.json");
}

async function discoverModels(
  label: string,
  fetch: () => ReturnType<typeof refreshOpenRouterCatalog>,
): Promise<LlmModel[]> {
  const s = p.spinner();
  s.start(`Fetching live models from ${label}`);
  const result = await fetch();
  if (isErr(result)) {
    s.stop(`Could not fetch ${label} catalog (${result.error.message})`);
    return [];
  }
  s.stop(`Found ${result.value.length} ${label} models`);
  return result.value;
}

async function promptModelChoice(
  message: string,
  options: readonly ModelOption[],
  placeholder: string,
): Promise<string | undefined | CancelSignal> {
  if (options.length === 0) {
    const typed = await p.text({
      message: `${message} (leave blank to pick later in Dashboard Settings)`,
      placeholder,
    });
    if (isCancelled(typed)) return typed;
    const trimmed = typed.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }

  const choice = await p.autocomplete({
    message,
    placeholder: "Type to filter...",
    maxItems: 12,
    options: [
      ...options.map((opt) => ({
        value: opt.value,
        label: opt.label,
        hint: opt.hint,
      })),
      { value: "__custom__", label: "Custom model ID" },
      {
        value: "__skip__",
        label: "Skip (pick later in Dashboard Settings)",
      },
    ],
  });
  if (isCancelled(choice)) return choice;
  if (choice === "__skip__") return undefined;
  if (choice !== "__custom__") return String(choice);

  const typed = await p.text({
    message: `${message} (custom ID)`,
    placeholder,
    validate: (val) =>
      val && val.trim().length > 0 ? undefined : "Model ID is required",
  });
  return isCancelled(typed) ? typed : typed.trim();
}

type OpenRouterPromptResult = {
  apiKey?: string;
  completionModel?: string;
  extractionModel?: string;
  embeddingModel?: string;
};

type OllamaPromptResult = {
  host: string;
  embeddingModel?: string;
  completionModel?: string;
};

type HttpsPromptResult = {
  httpsMode: HttpsMode;
  hostname?: string;
  exposeMcpHttps: boolean;
};

type ApiKeyPromptResult = {
  enteredKey?: string;
  effectiveKey: string;
};

async function promptOpenRouterApiKey(
  existingEnv: Readonly<Record<string, string>>,
): Promise<ApiKeyPromptResult | CancelSignal> {
  const existingKey = existingEnv.RENKONOS_OPENROUTER_API_KEY ?? "";
  const hasExistingKey = !PLACEHOLDER_SECRETS.has(existingKey);

  if (hasExistingKey) {
    const keepKey = await p.confirm({
      message: "Keep existing RENKONOS_OPENROUTER_API_KEY from .env?",
      initialValue: true,
    });
    if (isCancelled(keepKey)) return keepKey;
    if (keepKey) return { effectiveKey: existingKey };
  }

  const entered = await p.password({
    message: "OpenRouter API key (sk-or-...)",
    validate: (val) =>
      val && val.trim().length > 0 ? undefined : "API key is required",
  });
  if (isCancelled(entered)) return entered;
  const trimmed = entered.trim();
  return { enteredKey: trimmed, effectiveKey: trimmed };
}

async function promptOpenRouterSection(
  existingEnv: Readonly<Record<string, string>>,
  needsEmbedding: boolean,
): Promise<OpenRouterPromptResult | CancelSignal> {
  const keyRes = await promptOpenRouterApiKey(existingEnv);
  if (isCancelled(keyRes)) return keyRes;

  const models = await discoverModels("OpenRouter", () =>
    refreshOpenRouterCatalog(keyRes.effectiveKey, createMemoryCatalogSink()),
  );

  const completionModel = await promptModelChoice(
    "OpenRouter completion model",
    toModelOptions(models, "completion"),
    "e.g. anthropic/claude-sonnet-5.6",
  );
  if (isCancelled(completionModel)) return completionModel;

  // Extraction runs one call per chunk, so a cheap fast model pays off most here.
  const extractionModel = await promptModelChoice(
    "OpenRouter graph-extraction model (runs once per chunk; pick a fast, cheap model — skip to reuse the completion model)",
    toModelOptions(models, "completion", DEFAULT_OPENROUTER_EXTRACTION_MODEL),
    `e.g. ${DEFAULT_OPENROUTER_EXTRACTION_MODEL}`,
  );
  if (isCancelled(extractionModel)) return extractionModel;

  let embeddingModel: string | undefined;
  if (needsEmbedding) {
    p.log.info(
      "RenkonOS pgvector columns expect 1024-dim embeddings (1536-dim models will fail validation).",
    );
    const chosenEmbed = await promptModelChoice(
      "OpenRouter embedding model (pick a 1024-dim model)",
      toModelOptions(
        models,
        "embedding",
        RECOMMENDED_OPENROUTER_EMBEDDING_MODEL,
      ),
      "e.g. baai/bge-m3",
    );
    if (isCancelled(chosenEmbed)) return chosenEmbed;
    embeddingModel = chosenEmbed;
  }

  return {
    apiKey: keyRes.enteredKey,
    completionModel,
    extractionModel,
    embeddingModel,
  };
}

async function promptOllamaSection(
  existingEnv: Readonly<Record<string, string>>,
  needsCompletion: boolean,
): Promise<OllamaPromptResult | CancelSignal> {
  const host = await p.text({
    message: "Ollama host URL",
    initialValue: existingEnv.RENKONOS_OLLAMA_HOST || DEFAULT_OLLAMA_HOST,
    validate: (val) => {
      if (!val) return "URL is required";
      try {
        new URL(val);
        return undefined;
      } catch {
        return "Enter a valid URL (e.g. http://localhost:11434)";
      }
    },
  });
  if (isCancelled(host)) return host;

  const trimmedHost = host.trim();
  const models = await discoverModels("Ollama", () =>
    refreshOllamaCatalog(trimmedHost, createMemoryCatalogSink()),
  );

  const embeddingModel = await promptModelChoice(
    "Ollama embedding model (1024-dim)",
    toModelOptions(models, "embedding"),
    "e.g. bge-m3:latest",
  );
  if (isCancelled(embeddingModel)) return embeddingModel;

  let completionModel: string | undefined;
  if (needsCompletion) {
    const chosen = await promptModelChoice(
      "Ollama completion model",
      toModelOptions(models, "completion"),
      "e.g. gemma4:12b",
    );
    if (isCancelled(chosen)) return chosen;
    completionModel = chosen;
  }

  return { host: trimmedHost, embeddingModel, completionModel };
}

async function promptHttpsSection(): Promise<HttpsPromptResult | CancelSignal> {
  const httpsMode = await p.select<HttpsMode>({
    message: "Local HTTPS for PWA installability?",
    options: [
      {
        value: "caddy",
        label: "Yes — Caddy with trusted local HTTPS",
        hint: "enables PWA install & service worker",
      },
      {
        value: "none",
        label: "No — plain http://localhost:4860",
        hint: "simplest dev setup",
      },
    ],
  });
  if (isCancelled(httpsMode)) return httpsMode;
  if (httpsMode === "none") {
    return { httpsMode, exposeMcpHttps: false };
  }

  const hostChoice = await p.select({
    message: "Local hostname",
    options: [
      {
        value: "renkonos.localhost",
        label: "renkonos.localhost",
        hint: "Recommended — zero /etc/hosts setup, instant on macOS",
      },
      {
        value: "renkonos.lan",
        label: "renkonos.lan",
        hint: "needs /etc/hosts, no mDNS delay",
      },
      {
        value: "renkonos.local",
        label: "renkonos.local",
        hint: "needs /etc/hosts (macOS Bonjour can add lookup delay)",
      },
      { value: "__custom__", label: "Custom hostname" },
    ],
  });
  if (isCancelled(hostChoice)) return hostChoice;

  let hostname: string = hostChoice;
  if (hostChoice === "__custom__") {
    const typed = await p.text({
      message: "Custom hostname (no https://)",
      placeholder: "renkonos.lan",
      validate: (val) =>
        val && isValidHostname(val)
          ? undefined
          : "Enter a bare hostname like renkonos.lan",
    });
    if (isCancelled(typed)) return typed;
    hostname = typed.trim();
  }

  if (isDotLocalHostname(hostname)) {
    p.log.warn(
      "Heads up: macOS reserves .local for Bonjour/mDNS, which can add a brief delay even with /etc/hosts.",
    );
  }

  const exposeMcpHttps = await p.confirm({
    message: `Also expose MCP server at https://mcp.${hostname}?`,
    initialValue: false,
  });
  if (isCancelled(exposeMcpHttps)) return exposeMcpHttps;

  return { httpsMode, hostname, exposeMcpHttps };
}

/**
 * What is left for the user at the end: steps they chose to defer (`todo`)
 * and steps that were attempted and failed (`failed`, which makes the wizard
 * exit non-zero).
 */
type SetupSteps = { todo: string[]; failed: string[] };

const lastLine = (text: string): string => text.trim().split("\n").at(-1) ?? "";

async function ensureCaddyInstalled(steps: SetupSteps): Promise<string | null> {
  const existing = Bun.which("caddy");
  if (existing) return existing;

  if (process.platform === "darwin" && Bun.which("brew")) {
    const installNow = await p.confirm({
      message: "Caddy is not installed. Install it via Homebrew now?",
      initialValue: true,
    });
    if (isCancelled(installNow) || !installNow) {
      steps.todo.push("brew install caddy");
      return null;
    }
    const s = p.spinner();
    s.start("Installing Caddy via Homebrew");
    const res = await exec(["brew", "install", "caddy"], { capture: true });
    if (res.ok) {
      s.stop("Caddy installed");
      return Bun.which("caddy");
    }
    s.stop("Homebrew install failed");
    p.log.error(res.stderr.trim() || res.stdout.trim());
    steps.failed.push("brew install caddy");
    return null;
  }

  p.log.warn("Caddy not found in PATH.");
  steps.todo.push("Install Caddy: https://caddyserver.com/docs/install");
  return null;
}

async function ensureHostsEntries(
  plan: InitPlan,
  steps: SetupSteps,
): Promise<void> {
  const hostname = plan.hostname;
  if (!hostname || !needsHostsEntry(hostname)) return;

  const hostsContent = await readTextIfExists("/etc/hosts");
  const hostsToMap = plan.exposeMcpHttps
    ? [hostname, `mcp.${hostname}`]
    : [hostname];
  const missingHosts = hostsToMap.filter(
    (h) => !hostsContainsHostname(hostsContent, h),
  );
  if (missingHosts.length === 0) return;

  const lines = missingHosts
    .map((h) => `127.0.0.1 ${h}\\n::1 ${h}`)
    .join("\\n");
  const cmd = `printf "${lines}\\n" | sudo tee -a /etc/hosts`;
  // Without the entry the URL in the summary does not resolve, so default yes.
  const addNow = await p.confirm({
    message: `Add ${missingHosts.join(", ")} to /etc/hosts now (requires sudo)?`,
    initialValue: true,
  });
  if (isCancelled(addNow) || !addNow) {
    steps.todo.push(cmd);
    return;
  }

  const res = await exec(["sh", "-c", cmd]);
  if (res.ok) {
    p.log.success(`Added ${missingHosts.join(", ")} to /etc/hosts`);
  } else {
    p.log.warn("Could not update /etc/hosts automatically.");
    steps.failed.push(cmd);
  }
}

async function waitForCaddy(): Promise<boolean> {
  for (let attempt = 0; attempt < 10; attempt++) {
    if (await caddyAdminUp()) return true;
    await Bun.sleep(500);
  }
  return false;
}

/**
 * Reloads a running Caddy (a rejected config leaves every site on the old
 * one) or starts it. Returns whether Caddy ends up serving, which
 * `caddy trust` needs: it fetches the root CA from the admin API.
 */
async function startCaddy(
  caddyBin: string,
  caddyfilePath: string,
  steps: SetupSteps,
): Promise<boolean> {
  const s = p.spinner();
  if (await caddyAdminUp()) {
    s.start("Reloading Caddy");
    const reload = await exec(
      [caddyBin, "reload", "--config", caddyfilePath, "--adapter", "caddyfile"],
      { capture: true },
    );
    if (reload.ok) {
      s.stop("Caddy reloaded (other sites it serves stayed up)");
    } else {
      s.stop("Caddy rejected the reload and kept its previous config");
      p.log.error(lastLine(reload.stderr));
      steps.failed.push(
        `caddy reload --config ${caddyfilePath} --adapter caddyfile`,
      );
    }
    return true;
  }

  if (process.platform !== "darwin" || !Bun.which("brew")) {
    steps.todo.push(`caddy run --config ${caddyfilePath}`);
    return false;
  }

  s.start("Starting Caddy via Homebrew services");
  await exec(["brew", "services", "restart", "caddy"], { capture: true });
  // `brew services` exits 0 even when Caddy dies right after; ask Caddy.
  if (await waitForCaddy()) {
    s.stop("Caddy running via Homebrew services");
    return true;
  }
  const log = join(dirname(caddyfilePath), "../var/log/caddy.log");
  s.stop("Caddy did not start");
  p.log.error(`See ${log} for the reason.`);
  steps.failed.push(`brew services restart caddy   # after fixing ${log}`);
  return false;
}

async function trustCaddy(running: boolean, steps: SetupSteps): Promise<void> {
  if (!running) {
    steps.todo.push("caddy trust   # once Caddy is running");
    return;
  }
  const trustNow = await p.confirm({
    message:
      "Trust Caddy's local root CA in your system keychain now (may prompt for password)?",
    initialValue: true,
  });
  if (isCancelled(trustNow) || !trustNow) {
    steps.todo.push("caddy trust");
    return;
  }

  const trust = await exec(["caddy", "trust"]);
  if (trust.ok) {
    p.log.success(
      "Trusted Caddy local CA (restart your browser once if it was already open)",
    );
  } else {
    p.log.warn("caddy trust did not complete cleanly.");
    steps.failed.push("caddy trust");
  }
}

/** Writes the site blocks, keeping the old Caddyfile if Caddy rejects them. */
async function writeCaddyfile(
  caddyBin: string | null,
  caddyfilePath: string,
  plan: InitPlan,
  steps: SetupSteps,
): Promise<void> {
  const existingCaddyfile = await readTextIfExists(caddyfilePath);
  mkdirSync(dirname(caddyfilePath), { recursive: true });
  await Bun.write(
    caddyfilePath,
    upsertCaddyfile(existingCaddyfile, renderCaddyBlock(plan)),
  );

  // A rejected Caddyfile (e.g. hosts already served by a hand-written block)
  // stops every site Caddy serves, so roll back rather than restart into it.
  const validation = caddyBin
    ? await exec(
        [
          caddyBin,
          "validate",
          "--config",
          caddyfilePath,
          "--adapter",
          "caddyfile",
        ],
        { capture: true },
      )
    : null;
  if (validation && !validation.ok) {
    await Bun.write(caddyfilePath, existingCaddyfile);
    p.log.warn(
      `Caddy rejected the new site blocks; kept ${caddyfilePath} unchanged.\n${lastLine(validation.stderr)}`,
    );
    steps.failed.push(
      `Add ${plan.hostname} to ${caddyfilePath} by hand (check: caddy validate --config ${caddyfilePath})`,
    );
    return;
  }
  p.log.success(`Updated Caddyfile: ${caddyfilePath}`);
}

async function applyCaddySetup(
  plan: InitPlan,
  existingEnv: Readonly<Record<string, string>>,
  steps: SetupSteps,
): Promise<void> {
  if (!plan.hostname) return;

  const caddyBin = await ensureCaddyInstalled(steps);
  const caddyfilePath = resolveCaddyfilePath(
    existingEnv.RENKONOS_HOME || process.env.RENKONOS_HOME,
  );
  await writeCaddyfile(caddyBin, caddyfilePath, plan, steps);
  await ensureHostsEntries(plan, steps);
  if (!caddyBin) {
    steps.todo.push("brew services start caddy && caddy trust");
    return;
  }
  await trustCaddy(await startCaddy(caddyBin, caddyfilePath, steps), steps);
}

type InferencePromptBundle = {
  inferenceMode: InferenceSetupMode;
  openrouterApiKey?: string;
  openrouterCompletionModel?: string;
  openrouterExtractionModel?: string;
  openrouterEmbeddingModel?: string;
  ollamaHost?: string;
  ollamaCompletionModel?: string;
  ollamaEmbeddingModel?: string;
};

async function promptInferenceBundle(
  existingEnv: Readonly<Record<string, string>>,
): Promise<InferencePromptBundle | CancelSignal> {
  const inferenceMode = await p.select<InferenceSetupMode>({
    message: "Choose your inference setup",
    options: [
      {
        value: "openrouter",
        label: "OpenRouter (minimal — no local Ollama needed)",
        hint: "cloud chat + 1024-dim embeddings",
      },
      {
        value: "hybrid",
        label: "Hybrid (Ollama embeddings + OpenRouter chat)",
        hint: "free local embeddings, cloud chat",
      },
      {
        value: "ollama",
        label: "Ollama (fully local)",
        hint: "local embeddings + chat",
      },
    ],
  });
  if (isCancelled(inferenceMode)) return inferenceMode;

  const orRes =
    inferenceMode === "openrouter" || inferenceMode === "hybrid"
      ? await promptOpenRouterSection(
          existingEnv,
          inferenceMode === "openrouter",
        )
      : undefined;
  if (isCancelled(orRes)) return orRes;

  const ollamaRes =
    inferenceMode === "ollama" || inferenceMode === "hybrid"
      ? await promptOllamaSection(existingEnv, inferenceMode === "ollama")
      : undefined;
  if (isCancelled(ollamaRes)) return ollamaRes;

  return {
    inferenceMode,
    openrouterApiKey: orRes?.apiKey,
    openrouterCompletionModel: orRes?.completionModel,
    openrouterExtractionModel: orRes?.extractionModel,
    openrouterEmbeddingModel: orRes?.embeddingModel,
    ollamaHost: ollamaRes?.host,
    ollamaCompletionModel: ollamaRes?.completionModel,
    ollamaEmbeddingModel: ollamaRes?.embeddingModel,
  };
}

async function promptInitPlan(
  existingEnv: Readonly<Record<string, string>>,
): Promise<InitPlan | CancelSignal> {
  const inference = await promptInferenceBundle(existingEnv);
  if (isCancelled(inference)) return inference;

  const httpsRes = await promptHttpsSection();
  if (isCancelled(httpsRes)) return httpsRes;

  const databaseUrl = existingEnv.DATABASE_URL || DEFAULT_DATABASE_URL;
  const startDb = await p.confirm({
    message: isComposePostgres(databaseUrl)
      ? "Start local Postgres (Docker) and run migrations now?"
      : `Run migrations against ${describeDatabase(databaseUrl)} now? (no Docker container is started)`,
    initialValue: true,
  });
  if (isCancelled(startDb)) return startDb;

  const runMode = await p.select<RunMode>({
    message: "How do you want to run RenkonOS?",
    options: [
      {
        value: "services",
        label:
          process.platform === "darwin"
            ? "Always-on background services (macOS LaunchAgents)"
            : "Always-on background services (systemd --user)",
        hint: "best for an installed PWA — builds dashboard & auto-starts",
      },
      {
        value: "dev",
        label: "Manual dev mode (just dashboard)",
        hint: "fast Vite HMR when developing",
      },
    ],
  });
  if (isCancelled(runMode)) return runMode;

  return {
    ...inference,
    databaseUrl,
    httpsMode: httpsRes.httpsMode,
    hostname: httpsRes.hostname,
    dashboardPort: DEFAULT_DASHBOARD_PORT,
    mcpPort: DEFAULT_MCP_PORT,
    exposeMcpHttps: httpsRes.exposeMcpHttps,
    startDb,
    runMode,
  };
}

const MIGRATE_SCRIPT = "packages/storage/scripts/migrate.ts";
const MIGRATE_COMMAND = `bun run ${MIGRATE_SCRIPT}`;

/** `host:port/db` without credentials, for prompts. */
function describeDatabase(databaseUrl: string): string {
  try {
    const url = new URL(databaseUrl);
    return `${url.hostname}:${url.port || "5432"}${url.pathname}`;
  } catch {
    return "DATABASE_URL";
  }
}

async function applyDatabaseSetup(
  root: string,
  plan: InitPlan,
  envUpdates: Readonly<Record<string, string>>,
  steps: SetupSteps,
): Promise<void> {
  const composeDb = isComposePostgres(plan.databaseUrl);
  if (!plan.startDb) {
    steps.todo.push(composeDb ? "just dev-up" : MIGRATE_COMMAND);
    return;
  }

  const s = p.spinner();
  if (composeDb) {
    // A compose Postgres major bump would open an empty DB over real data.
    const guard = await exec(
      [process.execPath, "run", "scripts/pg-upgrade.ts", "guard"],
      { cwd: root, capture: true },
    );
    if (!guard.ok) {
      p.log.error(guard.stderr.trim());
      steps.failed.push("just db-upgrade");
      return;
    }
    s.start("Starting Postgres container");
    const pg = await exec(
      ["docker", "compose", "up", "-d", "--wait", "postgres"],
      { cwd: root, capture: true },
    );
    if (!pg.ok) {
      s.stop("Postgres failed to start");
      p.log.error(pg.stderr.trim() || pg.stdout.trim());
      steps.failed.push("just dev-up");
      return;
    }
    s.message("Running database migrations");
  } else {
    s.start(`Running migrations against ${describeDatabase(plan.databaseUrl)}`);
  }

  const mig = await exec([process.execPath, "run", MIGRATE_SCRIPT], {
    cwd: root,
    env: { ...envUpdates },
    capture: true,
  });
  if (mig.ok) {
    s.stop(composeDb ? "Postgres running & migrated" : "Migrations applied");
  } else {
    s.stop("Database migration failed");
    p.log.error(mig.stderr.trim() || mig.stdout.trim());
    steps.failed.push(MIGRATE_COMMAND);
  }
}

const LINK_CLI_COMMAND = "bun link --cwd packages/cli";

async function applyRunMode(
  root: string,
  plan: InitPlan,
  steps: SetupSteps,
): Promise<void> {
  if (plan.runMode !== "services") {
    // service.ts install links the CLI in services mode; dev mode needs it too.
    const link = await exec(
      [process.execPath, "link", "--cwd", join(root, "packages/cli")],
      { capture: true },
    );
    if (!link.ok) steps.failed.push(LINK_CLI_COMMAND);
    steps.todo.push("just dashboard");
    steps.todo.push(
      "bun run ingestion-worker   # in a second terminal when ingesting docs/URLs",
    );
    return;
  }

  p.log.step("Building dashboard & installing background services...");
  const svc = await exec(
    [process.execPath, "run", "scripts/service.ts", "install"],
    { cwd: root },
  );
  if (svc.ok) {
    p.log.success("Background services installed and running");
  } else {
    p.log.error("Service installation failed");
    steps.failed.push("bun run service:install");
  }
}

const BELT_INSTALL =
  "curl -fsSL https://raw.githubusercontent.com/alanrsoares/belt/main/install.sh | sh -s -- belt webdriver";

const asBrowserBackend = (
  value: string | undefined,
): BrowserBackend | undefined =>
  value === "belt" || value === "cdp" ? value : undefined;

/**
 * The `belt` backend of `browser_run` (#438): belt webdriver plus a Chromium.
 * belt's installer is a remote script, so it stays a remaining step; the
 * browser is installed on request. Returns the `.env` entries to add.
 */
async function applyBrowserSetup(
  env: Readonly<Record<string, string>>,
  steps: SetupSteps,
  interactive: boolean,
): Promise<Record<string, string>> {
  const backend = resolveBrowserBackend({
    backend: asBrowserBackend(env.RENKONOS_BROWSER_BACKEND),
    cdpEndpoint: env.RENKONOS_BROWSER_CDP_ENDPOINT || undefined,
  });
  if (backend === "cdp") return {};
  if (!Bun.which(env.RENKONOS_BROWSER_BELT_PATH || "belt-webdriver")) {
    steps.todo.push(`${BELT_INSTALL}   # for browser_run`);
  }
  if (env.RENKONOS_BROWSER_EXECUTABLE) return {};

  const dir = join(resolveHome(env), "browsers");
  const args = [
    "@puppeteer/browsers",
    "install",
    "chrome-headless-shell@stable",
    "--path",
    dir,
  ];
  const command = `bunx ${args.join(" ")}`;
  // --yes skips the optional download; the summary lists it as a step.
  const installNow =
    interactive &&
    (await p.confirm({
      message: "Install chrome-headless-shell for the browser_run tool now?",
      initialValue: true,
    }));
  if (isCancelled(installNow) || !installNow) {
    steps.todo.push(`${command}   # then set RENKONOS_BROWSER_EXECUTABLE`);
    return {};
  }
  const s = p.spinner();
  s.start("Installing chrome-headless-shell");
  const res = await exec([process.execPath, "x", ...args], { capture: true });
  const path = res.ok ? parseBrowserInstallPath(res.stdout) : null;
  if (!path) {
    s.stop("chrome-headless-shell install failed");
    p.log.error(res.stderr.trim() || res.stdout.trim());
    steps.failed.push(command);
    return {};
  }
  s.stop(`chrome-headless-shell installed: ${path}`);
  return { RENKONOS_BROWSER_EXECUTABLE: path };
}

const cliLinked = (steps: SetupSteps): boolean =>
  !steps.failed.includes("bun run service:install") &&
  !steps.failed.includes(LINK_CLI_COMMAND);

const cliBin = (): string => bunGlobalBin(process.env.BUN_INSTALL, homedir());

const cliPathStep = (): string =>
  `Add ${cliBin()} to PATH in your shell profile: export PATH="${cliBin()}:$PATH"`;

/** `bun link` succeeds even when its bin dir is not on PATH (distro/Homebrew Bun). */
function checkCliOnPath(steps: SetupSteps): void {
  if (cliLinked(steps) && !isOnPath(process.env.PATH, cliBin())) {
    steps.todo.push(cliPathStep());
  }
}

const indentAll = (list: readonly string[]): string[] =>
  list.map((step) => `  ${step}`);

function printSummary(plan: InitPlan, steps: SetupSteps): string {
  const url = resolveDashboardUrl(plan);
  const summaryLines = [
    `Dashboard: ${url}`,
    ...(plan.exposeMcpHttps && plan.hostname
      ? [`MCP:       https://mcp.${plan.hostname}/mcp`]
      : []),
    // Only claim the CLI when the step that links it ran clean.
    ...(cliLinked(steps) && !steps.todo.includes(cliPathStep())
      ? ["CLI:       renkonos (try: renkonos doctor)"]
      : []),
    ...(plan.httpsMode === "caddy"
      ? [
          "",
          "Install as PWA:",
          "  Chrome / Arc / Brave: click the Install icon in the address bar",
          "  Safari:               File -> Add to Dock",
        ]
      : []),
    ...(steps.failed.length > 0
      ? ["", "Failed (fix, then run again):", ...indentAll(steps.failed)]
      : []),
    ...(steps.todo.length > 0
      ? ["", "Remaining steps:", ...indentAll(steps.todo)]
      : []),
  ];

  const [title, outro] =
    steps.failed.length > 0
      ? ["Setup incomplete", "Some steps failed — see above."]
      : steps.todo.length > 0
        ? ["Almost there", "Finish the remaining steps above."]
        : ["RenkonOS ready", "All set!"];
  p.note(summaryLines.join("\n"), title);
  p.outro(outro);
  return url;
}

/**
 * Bun lets an exported shell variable win over `.env`, so the CLI and doctor
 * would see different values than the background services, which read `.env`.
 */
function warnShellOverrides(
  existingEnv: Readonly<Record<string, string>>,
  steps: SetupSteps,
): void {
  const keys = shellEnvOverrides(existingEnv, process.env);
  if (keys.length === 0) return;
  p.log.warn(
    `Your shell exports ${keys.join(", ")} with a different value than .env. ` +
      "CLI commands use the shell value; background services read .env.",
  );
  steps.todo.push(
    `Remove the export of ${keys.join(", ")} from your shell profile, then open a new shell`,
  );
}

export type InitOptions = InitFlags & {
  /** Take answers from flags, env and defaults; never prompt. */
  yes?: boolean;
};

/** Keys this run adds that `.env` did not have before. */
const newKeys = (
  updates: Readonly<Record<string, string>>,
  existing: Readonly<Record<string, string>>,
): Record<string, string> =>
  Object.fromEntries(Object.entries(updates).filter(([k]) => !(k in existing)));

async function resolvePlan(
  opts: InitOptions,
  existingEnv: Readonly<Record<string, string>>,
): Promise<InitPlan | CancelSignal | string> {
  if (!opts.yes) return await promptInitPlan(existingEnv);
  const planned = planFromFlags(opts, existingEnv, process.env);
  return isOk(planned) ? planned.value : planned.error;
}

export async function initCommand(
  opts: InitOptions = {},
): Promise<InitCommandResult> {
  const root = repoRoot;
  const envPath = join(root, ".env");
  const existingEnvText = await readTextIfExists(envPath);
  const existingEnv = parseEnvContent(existingEnvText);

  p.intro("RenkonOS setup wizard");
  if (Object.keys(existingEnv).length > 0) {
    p.note(
      `Found ${envPath}. Answers default to its values; re-running updates it in place and keeps keys the wizard doesn't manage.`,
      "Existing setup detected",
    );
  }

  const steps: SetupSteps = { todo: [], failed: [] };
  warnShellOverrides(existingEnv, steps);

  const plan = await resolvePlan(opts, existingEnv);
  if (typeof plan === "string") {
    p.cancel(plan);
    return { ok: false, error: plan };
  }
  if (isCancelled(plan)) {
    p.cancel("Setup cancelled.");
    return { ok: false, cancelled: true };
  }

  const envUpdates = {
    ...buildEnvUpdates(plan, existingEnv, randomHexSecret, process.env),
    ...(await applyBrowserSetup(existingEnv, steps, !opts.yes)),
  };
  // The check above only saw keys .env already had; a fresh install has none.
  warnShellOverrides(newKeys(envUpdates, existingEnv), steps);
  await Bun.write(envPath, upsertEnvContent(existingEnvText, envUpdates));
  chmodSync(envPath, 0o600);
  p.log.success(`Updated ${envPath}`);

  const settingsPath = resolveSettingsPath({ ...existingEnv, ...envUpdates });
  const existingSettings = await readJsonObjectIfExists(settingsPath);
  mkdirSync(dirname(settingsPath), { recursive: true });
  await Bun.write(
    settingsPath,
    `${JSON.stringify(mergeSettingsJson(existingSettings, plan), null, 2)}\n`,
  );
  p.log.success(`Updated ${settingsPath}`);

  // A stale node_modules (deps added upstream since the last install) breaks
  // the migration and dashboard build steps below.
  const deps = await exec([process.execPath, "install"], { cwd: root });
  if (!deps.ok) steps.failed.push("bun install");

  await applyDatabaseSetup(root, plan, envUpdates, steps);
  if (plan.httpsMode === "caddy") {
    await applyCaddySetup(plan, existingEnv, steps);
  }
  await applyRunMode(root, plan, steps);
  checkCliOnPath(steps);

  const dashboardUrl = printSummary(plan, steps);
  return steps.failed.length === 0
    ? { ok: true, dashboardUrl }
    : {
        ok: false,
        dashboardUrl,
        error: `${steps.failed.length} setup step(s) failed`,
      };
}
