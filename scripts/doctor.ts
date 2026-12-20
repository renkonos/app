import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { err, isOk, match, ok, type Result } from "@onrails/result";
import { $, SQL } from "bun";
import { z } from "zod";
import {
  classifyVramResidency,
  OllamaPsSchema,
  vramPercent,
} from "../packages/core/llm/ollama-vram";
import {
  resolveBrowserBackend,
  resolveOllamaHost,
  type Settings,
  usesOllama,
  usesProvider,
} from "../packages/core/settings/settings";
import { SettingsLoader } from "../packages/core/settings/settings-loader";
import { caddyAdminUp, resolveCaddyfilePath } from "./lib/caddy";
import { parseEnv, shellEnvOverrides } from "./lib/env";
import { bold, cyan, dim, green, red, yellow } from "./lib/paint";
import { renkonosHome } from "./lib/path";
import {
  blocksStartup,
  classifyPg,
  describePg,
  fixFor,
  probePg,
} from "./lib/pg-image";
import { unitName } from "./lib/systemd-unit";
import { LINUX_SERVICES, SERVICES } from "./service";

/**
 * RenkonOS Doctor - Environment Diagnostic
 * Adheres to Alanstack: Result-based checks, Zod validation at boundaries,
 * and clear actionable feedback.
 */

/**
 * `warn` and `skip` still count as passing (`ok: true`) — `deploy` gates on
 * `ok`, and `eval`/`test` gate on named checks being `ok: false` — but they
 * are worth a look: `warn` is a real issue that doesn't block, `skip` is a
 * check that doesn't apply to this machine right now.
 */
export type CheckStatus = "pass" | "warn" | "skip" | "fail";

type CheckSuccess = {
  message: string;
  status?: Exclude<CheckStatus, "fail">;
  hint?: string;
  fix?: readonly string[];
};
type CheckFailure = {
  message: string;
  /** Why it failed / what it means — context, not instructions. */
  hint?: string;
  /** Exact steps in order. Commands are printed verbatim so they paste. */
  fix?: readonly string[];
};
type CheckResult = Result<CheckSuccess, CheckFailure>;
export type CheckReport = {
  name: string;
  ok: boolean;
  status: CheckStatus;
  message: string;
  hint?: string;
  fix?: readonly string[];
};

/** Facts about this machine every check can prescribe against. */
export interface DoctorContext {
  platform: NodeJS.Platform;
  prodCheckout: boolean;
  /** The file a human should edit to change config on this checkout. */
  envFile: ".env" | ".env.prod";
  docker: DockerProbe;
  /** Keys the shell exports with a value that differs from `envFile`. */
  shellOverrides: readonly string[];
  /** Effective settings (env > settings.json > defaults); null if unloadable. */
  settings: Settings | null;
  /** launchd/systemd services `bun run service:install` put on this machine. */
  services: readonly NativeService[];
}

/** One installed launchd agent or systemd --user unit. */
export type NativeService = {
  /** The name `bun run service:restart <name>` takes. */
  name: string;
  /** launchd label or systemd unit name. */
  id: string;
  manager: "launchd" | "systemd";
};

const launchAgentPath = (label: string): string =>
  join(homedir(), "Library/LaunchAgents", `${label}.plist`);

const systemdUnitPath = (unit: string): string =>
  join(
    process.env.XDG_CONFIG_HOME || join(homedir(), ".config"),
    "systemd/user",
    unit,
  );

function installedServices(platform: NodeJS.Platform): NativeService[] {
  if (platform === "darwin") {
    return SERVICES.filter((s) => existsSync(launchAgentPath(s.label))).map(
      (s) => ({ name: s.name, id: s.label, manager: "launchd" }),
    );
  }
  if (platform === "linux") {
    return LINUX_SERVICES.filter((s) =>
      existsSync(systemdUnitPath(unitName(s.name))),
    ).map((s) => ({ name: s.name, id: unitName(s.name), manager: "systemd" }));
  }
  return [];
}

async function serviceRunning(service: NativeService): Promise<boolean> {
  if (service.manager === "systemd") {
    const out = await $`systemctl --user is-active ${service.id}`
      .quiet()
      .nothrow();
    return out.stdout.toString().trim() === "active";
  }
  const out =
    await $`launchctl print gui/${process.getuid?.() ?? 0}/${service.id}`
      .quiet()
      .nothrow();
  return /state = running/.test(out.stdout.toString());
}

/**
 * A fix step in the form the reader can paste: `renkonos` works from any
 * directory once linked, `bun run` only inside the checkout.
 */
const CLI_LINKED = Bun.which("renkonos") !== null;
const cliOr = (cli: string, bunScript: string): string =>
  CLI_LINKED ? `renkonos ${cli}` : `bun run ${bunScript}`;
const DOCTOR_COMMAND = cliOr("doctor", "doctor");

const MCP_SERVICE_NAMES = new Set(["mcp", "mcp-server"]);

/** The exact command that restarts the MCP server this machine runs. */
function mcpRestartCommand(ctx: DoctorContext): string {
  const native = ctx.services.find((s) => MCP_SERVICE_NAMES.has(s.name));
  if (native) {
    return cliOr(
      `install restart ${native.name}`,
      `service:restart ${native.name}`,
    );
  }
  return ctx.prodCheckout
    ? 'docker compose -f "$PROD_COMPOSE_FILE" up -d mcp-server'
    : "bun run mcp   # or restart however you started it";
}

/** Fix steps for shell exports that shadow the env file. */
const unsetShellOverrides = (
  keys: readonly string[],
  envFile: string,
): string[] => [
  `unset ${keys.join(" ")}`,
  `Remove the export of ${keys.join(", ")} from your shell profile (the services read ${envFile})`,
];

/**
 * Every `process.env` key a check below reads directly. `deploy`'s
 * postVerify (packages/cli/src/commands/deploy.ts) overrides exactly these
 * from the target checkout's own `.env.prod` before running doctor, so a
 * check reflects the checkout that was just deployed rather than whatever
 * ambient env the calling process happens to hold. Add a new check's env
 * key here too, or postVerify will silently read the wrong host's value for
 * it — the failure mode that prompted this list (Postgres Connection was
 * checking the dev host's DATABASE_URL instead of the deployed checkout's).
 */
export const ENV_KEYS_READ_BY_CHECKS = [
  "DATABASE_URL",
  "POSTGRES_PASSWORD",
  "POSTGRES_PORT",
  "RENKONOS_PORT",
  "RENKONOS_API_KEY",
  "RENKONOS_BROWSER_BACKEND",
  "RENKONOS_BROWSER_BELT_PATH",
  "RENKONOS_BROWSER_EXECUTABLE",
  "RENKONOS_BROWSER_CDP_ENDPOINT",
  "RENKONOS_BROWSER_CDP_TOKEN",
  "RENKONOS_SERVICE_USER",
  "RENKONOS_HOME",
  "RENKONOS_INFERENCE_PROVIDER",
  "RENKONOS_EMBEDDING_PROVIDER",
  "RENKONOS_COMPLETION_PROVIDER",
  "RENKONOS_OLLAMA_HOST",
] as const;

const DEFAULT_DATABASE_URL =
  "postgres://postgres:postgres@localhost:5433/postgres";

/**
 * Prod hosts don't export DATABASE_URL (only POSTGRES_PASSWORD, which
 * compose expands to the container-internal `postgres:5432` hostname) —
 * without this, the check silently fell back to DEFAULT_DATABASE_URL's
 * dev-only port 5433, which happens to also be a real Postgres on the GPU
 * host, giving a false "OK" instead of checking the actual target.
 */
function resolveDatabaseUrl(): string {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  if (process.env.POSTGRES_PASSWORD) {
    const port = process.env.POSTGRES_PORT || "5432";
    return `postgres://postgres:${process.env.POSTGRES_PASSWORD}@localhost:${port}/postgres`;
  }
  return DEFAULT_DATABASE_URL;
}

// Suppresses the human-readable console output when a caller (e.g. the
// `renkonos doctor` CLI command) only wants the structured `CheckReport[]`.
let quiet = false;
let reports: CheckReport[] = [];

function formatDatabaseTarget(databaseUrl: string): string {
  const url = new URL(databaseUrl);
  return `${url.hostname}:${url.port || "default"}${url.pathname}`;
}

const errorMessage = (e: unknown): string =>
  e instanceof Error ? e.message : String(e);

const toReport = (name: string, result: CheckResult): CheckReport =>
  match(
    result,
    ({ status = "pass", ...rest }): CheckReport => ({
      name,
      ok: true,
      status,
      ...rest,
    }),
    (failure): CheckReport => ({ name, ok: false, status: "fail", ...failure }),
  );

const STATUS_MARK: Record<CheckStatus, string> = {
  pass: green("✓"),
  warn: yellow("!"),
  skip: dim("–"),
  fail: red("✗"),
};

async function runCheck(
  name: string,
  fn: () => Promise<CheckResult>,
): Promise<boolean> {
  const report = await fn().then(
    (result) => toReport(name, result),
    (e: unknown): CheckReport => ({
      name,
      ok: false,
      status: "fail",
      message: `Check crashed: ${errorMessage(e)}`,
    }),
  );
  reports.push(report);
  return report.ok;
}

/** Fix steps across `reports`, in check order, each listed once. */
export const uniqueSteps = (list: readonly CheckReport[]): string[] => [
  ...new Set(list.flatMap((r) => r.fix ?? [])),
];

const checkRuntime = async () =>
  await runCheck("Bun Runtime", async () => {
    const version = (await $`bun --version`.text()).trim();
    return ok({ message: `v${version}` });
  });

export type ColimaState = "missing" | "running" | "stopped";

/** Everything the Docker checks need, gathered once so diagnosis stays pure. */
export interface DockerProbe {
  platform: NodeJS.Platform;
  cliInstalled: boolean;
  up: boolean;
  serverVersion?: string;
  context?: string;
  /** `docker info` stderr — tells "daemon down" from "socket permission". */
  stderr: string;
  colima: ColimaState;
  desktopInstalled: boolean;
  composeVersion?: string;
}

const shellText = async (cmd: ReturnType<typeof $>): Promise<string> => {
  const out = await cmd.quiet().nothrow();
  return out.exitCode === 0 ? out.stdout.toString().trim() : "";
};

const pathExists = (path: string): boolean => {
  try {
    statSync(path);
    return true;
  } catch {
    return false;
  }
};

async function probeColima(): Promise<ColimaState> {
  if (!Bun.which("colima")) return "missing";
  const status = await $`colima status`.quiet().nothrow();
  return status.exitCode === 0 ? "running" : "stopped";
}

async function probeDocker(platform: NodeJS.Platform): Promise<DockerProbe> {
  const isMac = platform === "darwin";
  const colima = isMac ? await probeColima() : "missing";
  const desktopInstalled = isMac && pathExists("/Applications/Docker.app");
  if (!Bun.which("docker")) {
    return {
      platform,
      cliInstalled: false,
      up: false,
      stderr: "",
      colima,
      desktopInstalled,
    };
  }
  const info = await $`docker info --format ${"{{.ServerVersion}}"}`
    .quiet()
    .nothrow();
  const serverVersion = info.stdout.toString().trim();
  return {
    platform,
    cliInstalled: true,
    up: info.exitCode === 0 && serverVersion.length > 0,
    serverVersion: serverVersion || undefined,
    context: (await shellText($`docker context show`)) || undefined,
    stderr: info.stderr.toString(),
    colima,
    desktopInstalled,
    composeVersion:
      (await shellText($`docker compose version --short`)) || undefined,
  };
}

const contextSuffix = (context?: string): string =>
  context ? ` (context: ${context})` : "";

function diagnoseMacDocker(p: DockerProbe): CheckFailure {
  const where = contextSuffix(p.context);
  if (p.colima === "running" && p.context !== "colima") {
    return {
      message: `Colima is running but docker points elsewhere${where}`,
      fix: ["docker context use colima"],
    };
  }
  if (p.colima === "running") {
    return {
      message: `Colima is running but its engine is unreachable${where}`,
      hint: p.stderr.trim() || undefined,
      fix: ["colima restart"],
    };
  }
  if (p.colima === "stopped") {
    return {
      message: `Docker engine unreachable — the Colima VM is stopped${where}`,
      hint: "Colima does not start on login; 'brew services start colima' makes it.",
      fix: ["colima start"],
    };
  }
  if (p.desktopInstalled) {
    return {
      message: `Docker engine unreachable — Docker Desktop is not running${where}`,
      fix: ["open -a Docker"],
    };
  }
  return {
    message: "No Docker engine installed",
    hint: "macOS runs Docker inside a Linux VM; Colima is the lightweight option.",
    fix: ["brew install colima docker docker-compose", "colima start"],
  };
}

/** Pure: what's wrong with Docker on this machine, and the exact fix. */
export function diagnoseDocker(p: DockerProbe): CheckResult {
  if (p.up) {
    return ok({
      message: `${p.serverVersion}${p.context ? ` (${p.context})` : ""}`,
    });
  }
  if (p.platform === "darwin") return err(diagnoseMacDocker(p));
  if (!p.cliInstalled) {
    return err({
      message: "docker CLI not found on PATH",
      fix: ["Install Docker Engine: https://docs.docker.com/engine/install/"],
    });
  }
  if (/permission denied/i.test(p.stderr)) {
    return err({
      message: "Docker daemon is up but your user cannot reach its socket",
      hint: "Socket access comes from the 'docker' group, which only applies to new login sessions.",
      fix: ["sudo usermod -aG docker $USER", "newgrp docker"],
    });
  }
  return err({
    message: "Docker daemon is not running",
    fix: ["sudo systemctl start docker"],
  });
}

/** Pure: is the compose plugin usable. Skipped when there's no docker CLI. */
export function diagnoseCompose(p: DockerProbe): CheckResult {
  if (p.composeVersion) return ok({ message: `v${p.composeVersion}` });
  if (!p.cliInstalled) {
    return ok({ status: "skip", message: "No docker CLI (see Docker Engine)" });
  }
  return err({
    message: "docker compose plugin not found",
    fix:
      p.platform === "darwin"
        ? ["brew install docker-compose"]
        : ["sudo dnf install docker-compose-plugin  # apt: same package name"],
    hint:
      p.platform === "darwin"
        ? 'Homebrew\'s plugin also needs \'"cliPluginsExtraDirs": ["/opt/homebrew/lib/docker/cli-plugins"]\' in ~/.docker/config.json.'
        : undefined,
  });
}

async function checkDocker(ctx: DoctorContext) {
  const engineOk = await runCheck("Docker Engine", async () =>
    diagnoseDocker(ctx.docker),
  );
  const composeOk = await runCheck("Docker Compose", async () =>
    diagnoseCompose(ctx.docker),
  );
  return engineOk && composeOk;
}

/**
 * `renkonos podcast` shells out to `ffmpeg` to transcode the stitched WAV to
 * MP3 (`packages/podcast/transcode.ts`). The dashboard/mcp-server/
 * ingestion-worker images bundle it (`dagger/src/index.ts`'s `prodImage`),
 * but the CLI runs directly on the host too — check for it here so a
 * missing binary fails loudly instead of mid-run with an opaque `Bun.$`
 * error.
 */
const checkFfmpeg = async (ctx: DoctorContext) =>
  await runCheck("ffmpeg", async () => {
    try {
      const version = (await $`ffmpeg -version`.text())
        .split("\n")[0]
        ?.replace(/^ffmpeg version\s+/, "")
        .replace(/\s+Copyright.*$/, "")
        .trim();
      return ok({ message: version ?? "ffmpeg is on PATH" });
    } catch {
      // Only `renkonos podcast` needs it — worth a warning, not a red doctor.
      return ok({
        status: "warn",
        message: "ffmpeg not found on PATH",
        hint: "'renkonos podcast' shells out to it to transcode audio; nothing else needs it.",
        fix: [
          ctx.platform === "darwin"
            ? "brew install ffmpeg"
            : "sudo dnf install ffmpeg  # apt: sudo apt-get install ffmpeg",
        ],
      });
    }
  });

const checkConfig = async () =>
  await runCheck("Environment Config", async () => {
    if (await Bun.file(".env").exists()) return ok({ message: ".env" });
    // A prod checkout configures itself through .env.prod and never has a .env;
    // reporting that as a failure made `doctor` permanently red on the one host
    // where its verdict is load-bearing (deploy gates on it).
    if (await Bun.file(".env.prod").exists()) {
      return ok({ message: ".env.prod" });
    }
    return err({
      message: ".env missing",
      hint: "The setup wizard writes it. To write it by hand instead, copy .env.example (source install) or .env.docker.example (Docker Compose).",
      fix: [cliOr("init", "cli init")],
    });
  });

const checkShellOverrides = async (ctx: DoctorContext) =>
  await runCheck("Shell Env Overrides", async () =>
    ctx.shellOverrides.length === 0
      ? ok({ message: `none (shell agrees with ${ctx.envFile})` })
      : ok({
          status: "warn",
          message: `Your shell exports ${ctx.shellOverrides.join(", ")} with a different value than ${ctx.envFile}`,
          hint: "Bun prefers the shell value, so the CLI and this doctor use it while the background services read the file.",
          fix: unsetShellOverrides(ctx.shellOverrides, ctx.envFile),
        }),
  );

/**
 * Every dependency a workspace declares must be linked in its own or the root
 * `node_modules`. A `git pull` that adds one (bun.lock changes, nothing
 * reinstalls) otherwise surfaces later as an unresolved import in a build.
 */
export async function findMissingDependencies(root: string): Promise<string[]> {
  const manifests = [
    "package.json",
    ...(await Array.fromAsync(
      new Bun.Glob("{apps,packages}/*/package.json").scan({ cwd: root }),
    )),
  ];
  const missing: string[] = [];
  for (const manifest of manifests) {
    const dir = join(root, manifest, "..");
    const pkg = (await Bun.file(join(root, manifest)).json()) as {
      name?: string;
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    for (const dep of Object.keys({
      ...pkg.dependencies,
      ...pkg.devDependencies,
    })) {
      const linked =
        existsSync(join(dir, "node_modules", dep)) ||
        existsSync(join(root, "node_modules", dep));
      if (!linked) missing.push(`${dep} (${pkg.name ?? manifest})`);
    }
  }
  return missing;
}

const checkDependencies = async () =>
  await runCheck("Dependencies", async () => {
    const missing = await findMissingDependencies(process.cwd());
    return missing.length === 0
      ? ok({ message: "node_modules matches every package.json" })
      : err({
          message: `${missing.length} declared ${missing.length === 1 ? "dependency is" : "dependencies are"} not installed: ${missing.slice(0, 3).join(", ")}${missing.length > 3 ? ", …" : ""}`,
          hint: "bun.lock changed (e.g. after git pull) without a reinstall; builds fail on the missing imports.",
          fix: ["bun install"],
        });
  });

export type PgFailureKind =
  | "refused"
  | "auth"
  | "missing-database"
  | "timeout"
  | "other";

const PG_FAILURE_PATTERNS: ReadonlyArray<readonly [PgFailureKind, RegExp]> = [
  ["auth", /password authentication failed|authentication failed/i],
  ["missing-database", /database "[^"]*" does not exist/i],
  ["timeout", /timed? ?out/i],
  [
    "refused",
    /ECONNREFUSED|connection refused|failed to connect|connection closed/i,
  ],
];

export const classifyPgError = (message: string): PgFailureKind =>
  PG_FAILURE_PATTERNS.find(([, re]) => re.test(message))?.[0] ?? "other";

export interface PostgresProbe {
  /** Display form, credentials stripped: `postgres://localhost:5433/postgres`. */
  target: string;
  host: string;
  /** Raw driver error; absent when `SELECT 1` succeeded. */
  error?: string;
  dockerUp: boolean;
  prodCheckout: boolean;
  envFile: DoctorContext["envFile"];
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

function diagnoseRefused(p: PostgresProbe): CheckFailure {
  const message = `Nothing is listening at ${p.target}`;
  if (!LOCAL_HOSTS.has(p.host)) {
    return {
      message,
      hint: `DATABASE_URL in ${p.envFile} points at a remote host — check it is up and reachable from here.`,
    };
  }
  if (p.prodCheckout) {
    return {
      message,
      hint: "The postgres service of the prod compose stack is down.",
      fix: ['docker compose -f "$PROD_COMPOSE_FILE" up -d postgres'],
    };
  }
  return p.dockerUp
    ? {
        message,
        hint: "The dev Postgres container is not running.",
        fix: ["just dev-up"],
      }
    : {
        message: `${message} — blocked by Docker Engine`,
        hint: "Dev Postgres runs in a container; fix Docker first.",
        fix: ["just dev-up"],
      };
}

/** Pure: why Postgres is unreachable, and the exact fix. */
export function diagnosePostgres(p: PostgresProbe): CheckResult {
  if (p.error === undefined) return ok({ message: p.target });
  const kind = classifyPgError(p.error);
  if (kind === "refused") return err(diagnoseRefused(p));
  if (kind === "auth") {
    return err({
      message: `${p.target} rejected the credentials`,
      hint: `The user/password in DATABASE_URL (${p.envFile}) don't match the server. Dev default: postgres:postgres.`,
      fix: [`Fix DATABASE_URL in ${p.envFile}`],
    });
  }
  if (kind === "missing-database") {
    return err({
      message: `Connected, but the database in ${p.target} does not exist`,
      hint: p.error,
      fix: [`Point DATABASE_URL in ${p.envFile} at an existing database`],
    });
  }
  return err({
    message: `Could not query ${p.target}`,
    hint:
      kind === "timeout"
        ? `Connection timed out — a firewall or a wrong host in DATABASE_URL (${p.envFile}). ${p.error}`
        : p.error,
  });
}

async function probePostgres(ctx: DoctorContext): Promise<PostgresProbe> {
  const databaseUrl = resolveDatabaseUrl();
  const base = {
    dockerUp: ctx.docker.up,
    prodCheckout: ctx.prodCheckout,
    envFile: ctx.envFile,
  };
  let url: URL;
  try {
    url = new URL(databaseUrl);
  } catch {
    return {
      ...base,
      target: "DATABASE_URL",
      host: "",
      error: "DATABASE_URL is not a valid URL",
    };
  }
  const target = formatDatabaseTarget(databaseUrl);
  const sql = new SQL({ url: databaseUrl, prepare: false });
  try {
    await sql`SELECT 1`;
    return { ...base, target, host: url.hostname };
  } catch (e: unknown) {
    return { ...base, target, host: url.hostname, error: errorMessage(e) };
  } finally {
    await sql.end().catch(() => undefined);
  }
}

/** Dev compose only: a Postgres major bump must go through `just db-upgrade`. */
const checkPostgresImage = async (ctx: DoctorContext) =>
  await runCheck("Postgres Image", async () => {
    if (ctx.prodCheckout || !ctx.docker.up) {
      return ok({ status: "skip", message: "dev compose not in use" });
    }
    return match(
      probePg(),
      (facts): CheckResult => {
        const state = classifyPg(facts);
        const message = describePg(state, facts.wantedImage);
        const fix = fixFor(state);
        if (blocksStartup(state)) {
          return err({
            message,
            hint: "Starting the new image opens an empty database; the data stays on the old volume.",
            fix: fix ? [fix] : [],
          });
        }
        return ok(fix ? { status: "warn", message, fix: [fix] } : { message });
      },
      (error): CheckResult =>
        ok({ status: "skip", message: `cannot inspect: ${error.message}` }),
    );
  });

const checkPostgres = async (ctx: DoctorContext) =>
  await runCheck("Postgres Connection", async () =>
    diagnosePostgres(await probePostgres(ctx)),
  );

const MIGRATION_JOURNAL = "packages/storage/drizzle/meta/_journal.json";

const JournalSchema = z.object({
  entries: z.array(z.object({ tag: z.string(), when: z.number() })),
});

/** Journal entries newer than the last migration drizzle recorded as applied. */
export const pendingMigrations = (
  journal: z.infer<typeof JournalSchema>,
  lastAppliedAt: number | null,
): string[] =>
  journal.entries
    .filter((e) => lastAppliedAt === null || e.when > lastAppliedAt)
    .map((e) => e.tag);

const checkMigrations = async (ctx: DoctorContext) =>
  await runCheck("Database Migrations", async () => {
    const journal = JournalSchema.parse(
      await Bun.file(MIGRATION_JOURNAL).json(),
    );
    const sql = new SQL({ url: resolveDatabaseUrl(), prepare: false });
    try {
      const [table] =
        await sql`SELECT to_regclass('drizzle.__drizzle_migrations') AS t`;
      const rows = table?.t
        ? await sql`SELECT max(created_at)::bigint AS at FROM drizzle.__drizzle_migrations`
        : [];
      const at = rows[0]?.at;
      const pending = pendingMigrations(
        journal,
        at === null || at === undefined ? null : Number(at),
      );
      return pending.length === 0
        ? ok({ message: `up to date (${journal.entries.length} applied)` })
        : err({
            message: `${pending.length} pending: ${pending.slice(-3).join(", ")}`,
            hint: "The schema is behind the code; queries against new tables or columns fail.",
            fix: [
              ctx.services.some((s) => s.manager === "systemd")
                ? "bun run scripts/service.ts migrate"
                : cliOr("db migrate", "packages/storage/scripts/migrate.ts"),
            ],
          });
    } finally {
      await sql.end().catch(() => undefined);
    }
  });

const OllamaTagsSchema = z.object({
  models: z.array(
    z.object({
      name: z.string(),
    }),
  ),
});

/** Pure: how to get an Ollama server running on this platform. */
export function ollamaStartFix(
  platform: NodeJS.Platform,
  installed: boolean,
  macAppInstalled: boolean,
): readonly string[] {
  if (platform === "darwin") {
    if (macAppInstalled) return ["open -a Ollama"];
    return installed
      ? ["brew services start ollama"]
      : ["brew install ollama", "brew services start ollama"];
  }
  return installed
    ? ["sudo systemctl start ollama"]
    : ["Install Ollama: https://ollama.com/download"];
}

const DEFAULT_OLLAMA_EMBEDDING_MODEL = "bge-m3:latest";

/** Ollama lists `name:tag`; settings may omit the tag, which means `latest`. */
const withTag = (model: string): string =>
  model.includes(":") ? model : `${model}:latest`;

/** What this machine needs from Ollama, or null when no provider uses it. */
export type OllamaNeeds = { host: string; models: string[] };

export function resolveOllamaNeeds(
  settings: Settings | null,
): OllamaNeeds | null {
  // Unloadable settings: keep the historical assumption (local Ollama, bge-m3).
  if (!settings) {
    return {
      host: "http://localhost:11434",
      models: [DEFAULT_OLLAMA_EMBEDDING_MODEL],
    };
  }
  if (!usesOllama(settings)) return null;
  const { provider, embeddingProvider, completionProvider, ollama } =
    settings.inference;
  const models = [
    ...((embeddingProvider ?? provider) === "ollama"
      ? [ollama?.embeddingModel ?? DEFAULT_OLLAMA_EMBEDDING_MODEL]
      : []),
    ...((completionProvider ?? provider) === "ollama" && ollama?.completionModel
      ? [ollama.completionModel]
      : []),
  ].map(withTag);
  return { host: resolveOllamaHost(settings), models };
}

/** False only on a failure; a skipped (unused) Ollama passes. */
async function checkOllama(ctx: DoctorContext): Promise<boolean> {
  const needs = resolveOllamaNeeds(ctx.settings);
  if (!needs) {
    const provider = ctx.settings?.inference.provider ?? "unknown";
    return await runCheck("Ollama API", async () =>
      ok({ status: "skip", message: `not used (inference: ${provider})` }),
    );
  }
  const host = needs.host.replace(/\/$/, "");
  const display = host.replace(/^https?:\/\//, "");
  const apiOk = await runCheck("Ollama API", async () => {
    try {
      const res = await fetch(`${host}/api/tags`);
      return res.ok
        ? ok({ message: display })
        : err({
            message: `Ollama returned status ${res.status}`,
            fix: [`Restart Ollama, then re-run: ${DOCTOR_COMMAND}`],
          });
    } catch {
      const installed = Bun.which("ollama") !== null;
      return err({
        message: installed
          ? `Ollama is installed but not serving on ${display}`
          : "Ollama is not installed",
        hint: `Your inference settings use Ollama (${needs.models.join(", ") || "completion"}); ingestion and search need it.`,
        fix: ollamaStartFix(
          ctx.platform,
          installed,
          ctx.platform === "darwin" && pathExists("/Applications/Ollama.app"),
        ),
      });
    }
  });

  return apiOk && (await checkOllamaModels(host, needs));
}

const checkOllamaModels = async (host: string, needs: OllamaNeeds) =>
  await runCheck("Required AI Models", async () => {
    if (needs.models.length === 0) {
      return ok({ status: "skip", message: "no Ollama model pinned" });
    }
    try {
      const res = await fetch(`${host}/api/tags`);
      const raw = await res.json();
      const parsed = OllamaTagsSchema.safeParse(raw);

      if (parsed.success) {
        const models = parsed.data.models.map((m) => m.name);
        const required = needs.models;
        const missing = required.filter((m) => !models.includes(m));

        return missing.length === 0
          ? ok({ message: required.join(", ") })
          : err({
              message: `Missing models: ${missing.join(", ")}`,
              fix: missing.map((model) => `ollama pull ${model}`),
            });
      }
      return err({
        message: "Invalid response from Ollama API",
        hint: "Ollama might be out of date.",
      });
    } catch {
      return err({
        message: "Could not verify models (Ollama unreachable)",
      });
    }
  });

const OpenRouterKeySchema = z.object({
  data: z.object({ limit_remaining: z.number().nullable().optional() }),
});

/** Below this many USD left on the key's limit, chat and extraction start failing. */
const OPENROUTER_LOW_CREDIT_USD = 0.5;

const usesOpenRouter = (settings: Settings): boolean =>
  usesProvider(settings, "openrouter") ||
  settings.inference.extraction?.provider === "openrouter";

/** Key accepted and credit left: the failures a green Postgres check hides. */
const checkOpenRouter = async (ctx: DoctorContext) =>
  await runCheck("OpenRouter API", async () => {
    if (!ctx.settings || !usesOpenRouter(ctx.settings)) {
      return ok({ status: "skip", message: "not used" });
    }
    const key = ctx.settings.inference.openrouter?.apiKey;
    const setKey = [
      `Set RENKONOS_OPENROUTER_API_KEY in ${ctx.envFile}, or run: renkonos init`,
    ];
    if (!key) return err({ message: "No API key set", fix: setKey });
    const res = await fetch("https://openrouter.ai/api/v1/key", {
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(10_000),
    }).catch(() => null);
    if (!res) {
      return ok({ status: "warn", message: "openrouter.ai unreachable" });
    }
    if (res.status === 401) {
      return err({ message: "OpenRouter rejected the API key", fix: setKey });
    }
    const parsed = OpenRouterKeySchema.safeParse(
      await res.json().catch(() => null),
    );
    const left = parsed.success ? parsed.data.data.limit_remaining : null;
    if (left === null || left === undefined) return ok({ message: "key ok" });
    return left < OPENROUTER_LOW_CREDIT_USD
      ? ok({
          status: "warn",
          message: `$${left.toFixed(2)} left on the key's limit`,
          hint: "OpenRouter refuses calls it cannot afford, so chat and graph extraction fail.",
          fix: ["Raise the key's limit at https://openrouter.ai/settings/keys"],
        })
      : ok({ message: `key ok, $${left.toFixed(2)} left on its limit` });
  });

const FallbackMetricsSchema = z.object({
  fallbacks: z.record(z.string(), z.number()),
});

/**
 * Silent fallbacks (reranker batch-size 413s, sidecar failures, etc.) never
 * throw past their `.recover()` — the only trace is a `logSwallow` counter.
 * A nonzero count since last process start means something degraded
 * unnoticed; surface it here instead of only in logs no one is tailing.
 */
const checkFallbackMetrics = async (ctx: DoctorContext) =>
  await runCheck("Fallback Metrics", async () => {
    const port = process.env.RENKONOS_PORT || "4861";
    const apiKey = process.env.RENKONOS_API_KEY;

    let res: Response;
    try {
      res = await fetch(`http://localhost:${port}/metrics`, {
        headers: apiKey ? { "X-API-Key": apiKey } : undefined,
      });
    } catch (e: unknown) {
      const native = ctx.services.find((s) => MCP_SERVICE_NAMES.has(s.name));
      // Without an installed service the MCP server is optional locally
      // (dashboard work doesn't need it); an installed one is meant to be up,
      // and on prod deploy gates on this.
      return ctx.prodCheckout || native
        ? err({
            message: `MCP server unreachable on :${port}`,
            hint: native
              ? `The ${native.id} service is installed but not answering. ${errorMessage(e)}`
              : errorMessage(e),
            fix: [mcpRestartCommand(ctx)],
          })
        : ok({
            status: "skip",
            message: `MCP server not running on :${port}`,
          });
    }
    try {
      if (res.status === 401 || res.status === 403) {
        const shadowed = ctx.shellOverrides.includes("RENKONOS_API_KEY");
        return err({
          message: "MCP server rejected RENKONOS_API_KEY",
          hint: shadowed
            ? `Your shell exports a RENKONOS_API_KEY that differs from ${ctx.envFile}. This check sends the shell value; the server uses the file.`
            : `The running server was started with a different key than ${ctx.envFile} holds now.`,
          fix: shadowed
            ? unsetShellOverrides(["RENKONOS_API_KEY"], ctx.envFile)
            : [mcpRestartCommand(ctx)],
        });
      }
      if (!res.ok) {
        return err({ message: `MCP server returned status ${res.status}` });
      }
      const parsed = FallbackMetricsSchema.safeParse(await res.json());
      if (!parsed.success) {
        return err({ message: "Could not parse /metrics response" });
      }
      const active = Object.entries(parsed.data.fallbacks).filter(
        ([, count]) => count > 0,
      );
      return active.length === 0
        ? ok({ message: "none since last restart" })
        : err({
            message: `Fallbacks triggered: ${active
              .map(([label, count]) => `${label} (${count})`)
              .join(", ")}`,
            hint: "A dependency degraded silently — search the MCP server logs for these labels.",
          });
    } catch (e: unknown) {
      return err({
        message: "Could not read MCP server /metrics",
        hint: errorMessage(e),
      });
    }
  });

/**
 * Template/example values shipped unedited in .env.prod.example and the
 * compose files, plus prior incident values — if RENKONOS_API_KEY still
 * matches one of these, every MCP client is authenticating against a
 * publicly-known string.
 */
const PLACEHOLDER_API_KEYS = new Set([
  "your-api-key-here-min-32-chars", // .env.prod.example
  "superSecrectKeyDoNotLook", // prior prod incident value
]);

/** `change-me*`: the docker-compose.dist.yml default and .env.docker.example. */
export const isPlaceholderApiKey = (key: string): boolean =>
  key.startsWith("change-me") || PLACEHOLDER_API_KEYS.has(key);

/**
 * Replaces the key in place. `-i.bak` is the one in-place spelling GNU and BSD
 * sed both accept; hex keeps the value free of sed/shell metacharacters.
 */
export const rotateApiKeyCommand = (envFile: string): string =>
  `sed -i.bak "s|^RENKONOS_API_KEY=.*|RENKONOS_API_KEY=$(openssl rand -hex 32)|" ${envFile} && rm ${envFile}.bak`;

const checkApiKeySecurity = async (ctx: DoctorContext) =>
  await runCheck("MCP API Key", async () => {
    const apiKey = process.env.RENKONOS_API_KEY;
    if (!apiKey) {
      return ok({
        message: "unset (stdio or unauthenticated dev)",
      });
    }
    if (isPlaceholderApiKey(apiKey)) {
      const failure = {
        message: "RENKONOS_API_KEY is a known placeholder",
        hint: "Anything that can reach the MCP port can authenticate.",
        fix: [
          rotateApiKeyCommand(ctx.envFile),
          ctx.prodCheckout
            ? mcpRestartCommand(ctx)
            : `${mcpRestartCommand(ctx)}   # if it is running`,
          "Update the key in your MCP client configs",
        ],
      };
      // Local-only dev servers: worth fixing, not worth a red doctor.
      return ctx.prodCheckout
        ? err(failure)
        : ok({ status: "warn", ...failure });
    }
    return ok({
      message: "set",
    });
  });

const BELT_INSTALL =
  "curl -fsSL https://raw.githubusercontent.com/alanrsoares/belt/main/install.sh | sh -s -- belt webdriver";

/** The REPL escapes, `wait-for-network-idle` and locator-less `type` the backend uses. */
const MIN_BELT_VERSION = "0.19.0";

const CHROME_HEADLESS_SHELL_INSTALL =
  "bunx @puppeteer/browsers install chrome-headless-shell@stable --path ~/.renkonos/browsers";

/**
 * The `belt` backend of `browser_run` (#438): belt webdriver on PATH and able
 * to launch its Chromium. Only `browser_run` needs it, so a miss warns.
 */
const checkBelt = async (ctx: DoctorContext) =>
  await runCheck("Browser (belt)", async () => {
    const browser = ctx.settings?.browser;
    if (!browser) {
      return ok({ status: "skip", message: "settings did not load" });
    }
    if (!browser.enabled) {
      return ok({ status: "skip", message: "browser_run is disabled" });
    }
    if (resolveBrowserBackend(browser) === "cdp") {
      return ok({ status: "skip", message: "cdp backend (browser sidecar)" });
    }
    const belt = browser.beltPath;
    if (Bun.which(belt) === null) {
      return ok({
        status: "warn",
        message: `${belt} not found on PATH`,
        hint: "browser_run drives Chromium through belt webdriver; nothing else needs it.",
        fix: [BELT_INSTALL, CHROME_HEADLESS_SHELL_INSTALL],
      });
    }
    const version = (await $`${belt} --version`.nothrow().text()).trim();
    const semver = version.match(/\d+\.\d+\.\d+/)?.[0];
    if (!semver || Bun.semver.order(semver, MIN_BELT_VERSION) < 0) {
      return ok({
        status: "warn",
        message: `${version || belt} is older than ${MIN_BELT_VERSION}`,
        hint: "browser_run sends REPL commands that older belt releases reject.",
        fix: [BELT_INSTALL],
      });
    }
    const executable = browser.executablePath;
    const browserFlags = executable ? ["--browser", executable] : [];
    // A real launch: the binary existing says nothing about whether it starts.
    const probe = await $`${belt} ${browserFlags} ${"data:text/html,ok"} title`
      .nothrow()
      .quiet();
    if (probe.exitCode !== 0) {
      const detail = `${probe.stdout}${probe.stderr}`.trim().split("\n").at(-1);
      return ok({
        status: "warn",
        message: `${version} cannot launch a browser${detail ? `: ${detail}` : ""}`,
        hint: "Install chrome-headless-shell (the leanest Chromium) and point RENKONOS_BROWSER_EXECUTABLE at its binary.",
        fix: [
          CHROME_HEADLESS_SHELL_INSTALL,
          `echo "RENKONOS_BROWSER_EXECUTABLE=<path printed above>" >> ${ctx.envFile}`,
        ],
      });
    }
    return ok({
      message: `${version}, ${executable ?? "default browser"} launches`,
    });
  });

/**
 * browserless treats an empty `TOKEN` as "authentication disabled". Compose only
 * warns when the variable behind it is unset, so a prod host can end up with an
 * open CDP endpoint on the shared docker network — remote code execution as the
 * browser user for anything else on it. Compose cannot enforce this without
 * failing every command, so assert it here instead.
 */
const checkBrowserSidecarAuth = async (ctx: DoctorContext) =>
  await runCheck("Browser Sidecar Auth", async () => {
    const endpoint = process.env.RENKONOS_BROWSER_CDP_ENDPOINT;
    // An explicit `belt` backend leaves a configured sidecar unused.
    if (!endpoint || ctx.settings?.browser.backend === "belt") {
      return ok({ status: "skip", message: "no browser sidecar in use" });
    }
    if (!process.env.RENKONOS_BROWSER_CDP_TOKEN) {
      return err({
        message: `Sidecar at ${endpoint} is configured without RENKONOS_BROWSER_CDP_TOKEN`,
        hint: "browserless disables auth on an empty TOKEN, leaving the CDP endpoint open to anything on the docker network.",
        fix: [
          'echo "RENKONOS_BROWSER_CDP_TOKEN=$(openssl rand -hex 32)" >> .env.prod',
          'docker compose -f "$PROD_COMPOSE_FILE" up -d --force-recreate browser',
        ],
      });
    }
    return ok({ message: `${endpoint} requires a token` });
  });

/**
 * A `bun` on PATH that only the installing user can reach.
 *
 * The GPU-fallback check in health-check.sh skipped every timer run on the prod
 * host for exactly this: `/usr/local/bin/bun` was a symlink to
 * `/home/<user>/.bun/bin/bun`, and that home is 0700, so `command -v bun`
 * genuinely fails for `User=renkonos` even though the PATH entry looks right and
 * works for the human who installed it. Nothing else on that host needed bun
 * from a unit, so it went unnoticed until a monitor did.
 *
 * Checks the ancestors of the resolved binary for the other-execute bit, which
 * is what a service user (in none of the owner's groups) actually needs.
 */
/**
 * Whether a named-user ACL entry grants `user` execute on `path`, honouring the
 * mask (an entry of `--x` under a mask of `---` grants nothing).
 */
async function aclGrantsExecute(path: string, user: string): Promise<boolean> {
  try {
    const acl = await $`getfacl -pE ${path}`.quiet().text();
    const entry = acl
      .split("\n")
      .find((line) => line.startsWith(`user:${user}:`));
    if (!entry?.includes("x")) return false;
    const maskLine = acl.split("\n").find((line) => line.startsWith("mask::"));
    return maskLine === undefined || maskLine.includes("x");
  } catch {
    // No getfacl, or a filesystem without ACLs: fall back to the mode bits.
    return false;
  }
}

const checkBunReachableByServices = async () =>
  await runCheck("Bun Reachable By Service Units", async () => {
    // Only meaningful where systemd units run scripts as another user. A dev
    // machine's ~/.bun under a 0700 home is fine and reporting it would be the
    // permanently-red noise #284 removed.
    if (!(await Bun.file(".env.prod").exists())) {
      return ok({ status: "skip", message: "not a production checkout" });
    }

    let resolved: string;
    try {
      resolved = (await $`readlink -f $(command -v bun)`.text()).trim();
    } catch {
      return err({ message: "Could not resolve the bun binary on PATH" });
    }
    if (!resolved) {
      return err({ message: "bun is not on PATH" });
    }

    const serviceUser = process.env.RENKONOS_SERVICE_USER || "renkonos";
    const blocked: string[] = [];
    const segments = resolved.split("/").filter(Boolean);
    for (let depth = 0; depth < segments.length; depth++) {
      const path = `/${segments.slice(0, depth + 1).join("/")}`;
      try {
        const { mode } = statSync(path);
        // o+x on a directory is traversal; o+x on the binary is execution.
        if ((mode & 0o001) !== 0) continue;
        // A named-user ACL grants the same traversal without opening the path to
        // everyone — `setfacl -m u:renkonos:x ~` is the least-privilege fix for a
        // per-user bun install, and reporting it as blocked made this check red on
        // a host where the timer demonstrably executes bun.
        if (await aclGrantsExecute(path, serviceUser)) continue;
        blocked.push(path);
      } catch {
        blocked.push(path);
      }
    }

    return blocked.length > 0
      ? err({
          message: `bun at ${resolved} is not reachable by other users (blocked at ${blocked[0]})`,
          hint:
            `systemd units running as ${serviceUser} cannot execute it, and a check that ` +
            "shells out to bun will silently skip. The fix grants traversal only (no read, " +
            "no copy); alternatively install a root-owned binary every user can reach " +
            `("sudo cp ${resolved} /usr/local/bin/bun.real && sudo mv ` +
            '/usr/local/bin/bun.real /usr/local/bin/bun").',
          fix: [`setfacl -m u:${serviceUser}:x ${blocked[0]}`],
        })
      : ok({ message: resolved });
  });

const checkEnvProdPermissions = async () =>
  await runCheck(".env.prod Permissions", async () => {
    const envProdExists = await Bun.file(".env.prod").exists();
    if (!envProdExists) {
      return ok({ status: "skip", message: "no .env.prod (local checkout)" });
    }

    try {
      let mode: string;
      let group: string;
      try {
        // BSD/macOS stat
        mode = (await $`stat -f%Lp .env.prod`.text()).trim();
        group = (await $`stat -f%Sg .env.prod`.text()).trim();
      } catch {
        // GNU Linux stat fallback
        mode = (await $`stat -c%a .env.prod`.text()).trim();
        group = (await $`stat -c%G .env.prod`.text()).trim();
      }

      // Must agree with prod-deploy.sh check_env, which accepts group-readable
      // 640/440 for group docker: the systemd timers run as User=renkonos
      // Group=docker and cannot read an owner-only file a human edits. Demanding
      // 600 here reported a correctly-configured host as broken.
      if (mode === "600" || mode === "400") {
        return ok({ message: `Mode is owner-only (${mode})` });
      }
      if ((mode === "640" || mode === "440") && group === "docker") {
        return ok({
          message: `Mode is ${mode} group docker (readable by the systemd timers)`,
        });
      }
      return err({
        message:
          mode === "640" || mode === "440"
            ? `.env.prod is mode ${mode} but group is '${group}', not 'docker'`
            : `.env.prod has permissive mode: ${mode}`,
        hint: "640 with group docker lets the systemd timers read it; 600 is owner-only.",
        fix: [
          mode === "640" || mode === "440"
            ? "chgrp docker .env.prod"
            : "chmod 640 .env.prod && chgrp docker .env.prod",
        ],
      });
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : String(e);
      return err({
        message: "Could not check .env.prod permissions",
        hint: message,
      });
    }
  });

async function hasNvidiaGpu(): Promise<boolean> {
  try {
    await $`nvidia-smi -L`.quiet();
    return true;
  } catch {
    return false;
  }
}

/**
 * Ollama's GPU discovery can silently time out at service startup ("llama-server
 * GPU discovery watchdog timed out: context deadline exceeded") and fall back to
 * CPU inference with no error surfaced anywhere else — `ollama serve` stays "up",
 * `/api/tags` still responds, and only `ollama ps`'s PROCESSOR column (or VRAM
 * that never moves in `nvidia-smi`) gives it away. Force-load an already-required
 * model and check whether it actually landed in VRAM.
 */
const checkOllamaGpuBacked = async (needs: OllamaNeeds) =>
  await runCheck("Ollama GPU-backed inference", async () => {
    const host = needs.host.replace(/\/$/, "");
    try {
      await fetch(`${host}/api/embed`, {
        method: "POST",
        body: JSON.stringify({
          model: needs.models[0] ?? DEFAULT_OLLAMA_EMBEDDING_MODEL,
          input: "warmup",
        }),
      });
      const res = await fetch(`${host}/api/ps`);
      const parsed = OllamaPsSchema.safeParse(await res.json());
      if (!parsed.success) {
        return err({ message: "Could not parse /api/ps response" });
      }
      const residency = classifyVramResidency(parsed.data);
      if (residency.kind === "idle") {
        return err({
          message: "no model loaded after warmup request",
          hint: "Run 'ollama ps' manually to inspect loaded models.",
        });
      }
      return residency.kind === "gpu"
        ? ok({
            message: `GPU-backed (${vramPercent(residency.fraction)}% VRAM-resident)`,
          })
        : err({
            message: "Ollama is serving inference on CPU, not GPU",
            hint:
              "A GPU is present but Ollama fell back to CPU — likely the GPU-discovery " +
              "watchdog timing out at last service start (a known race, not a driver " +
              "problem). Verify with 'ollama ps': PROCESSOR should show a GPU%, not '100% CPU'.",
            fix: [
              'sudo systemctl restart ollama  # containerised: docker compose -f "$PROD_COMPOSE_FILE" restart ollama',
            ],
          });
    } catch (e: unknown) {
      return err({
        message: "Could not verify GPU-backed inference",
        hint: e instanceof Error ? e.message : String(e),
      });
    }
  });

const checkServices = async (ctx: DoctorContext) =>
  await runCheck("Background Services", async () => {
    if (ctx.services.length === 0) {
      return ok({ status: "skip", message: "none installed" });
    }
    const down: NativeService[] = [];
    for (const service of ctx.services) {
      if (!(await serviceRunning(service))) down.push(service);
    }
    if (down.length === 0) {
      return ok({ message: ctx.services.map((s) => s.name).join(", ") });
    }
    const names = down.map((s) => s.name).join(" ");
    return err({
      message: `Not running: ${down.map((s) => s.id).join(", ")}`,
      hint:
        down[0]?.manager === "launchd"
          ? `Logs: ${renkonosHome()}/logs/<name>.log`
          : `Logs: journalctl --user -u ${down[0]?.id}`,
      fix: [
        cliOr(`install restart ${names}`, `service:restart ${names}`),
        cliOr("install status", "service:status"),
      ],
    });
  });

/**
 * `renkonos init` fronts the dashboard with Caddy for HTTPS. A Caddyfile Caddy
 * rejects (e.g. a host defined twice) stops every site it serves, and
 * `brew services` still reports success, so probe the admin API directly.
 */
const checkCaddy = async (ctx: DoctorContext) =>
  await runCheck("Caddy HTTPS", async () => {
    const caddyfile = resolveCaddyfilePath();
    const file = Bun.file(caddyfile);
    const dashboardPort = SERVICES.find((s) => s.name === "dashboard")?.env
      .PORT;
    const fronted =
      (await file.exists()) &&
      (await file.text()).includes(`reverse_proxy 127.0.0.1:${dashboardPort}`);
    if (!fronted) {
      return ok({ status: "skip", message: "dashboard not behind Caddy" });
    }
    if (await caddyAdminUp()) return ok({ message: caddyfile });
    return err({
      message: "Caddy is configured for the dashboard but not running",
      hint: "An invalid Caddyfile stops every site it serves; validate shows the error.",
      fix: [
        `caddy validate --config ${caddyfile} --adapter caddyfile`,
        ctx.platform === "darwin"
          ? "brew services restart caddy"
          : "sudo systemctl restart caddy",
      ],
    });
  });

export interface RunDoctorOptions {
  quiet?: boolean;
}

export interface RunDoctorResult {
  ok: boolean;
  reports: CheckReport[];
}

async function buildContext(): Promise<DoctorContext> {
  const platform = process.platform;
  const prodCheckout = await Bun.file(".env.prod").exists();
  const envFile = prodCheckout ? ".env.prod" : ".env";
  const settings = await new SettingsLoader().load();
  return {
    platform,
    prodCheckout,
    envFile,
    docker: await probeDocker(platform),
    shellOverrides: shellEnvOverrides(await parseEnv(envFile), process.env),
    settings: isOk(settings) ? settings.value : null,
    services: installedServices(platform),
  };
}

const describeContext = (ctx: DoctorContext): string =>
  [
    ctx.platform,
    // "local", not "dev": a non-prod checkout can still hold real data.
    `${ctx.prodCheckout ? "prod" : "local"} (${ctx.envFile})`,
    `docker: ${ctx.docker.context ?? "n/a"}`,
  ].join(" · ");

const countStatus = (list: readonly CheckReport[], status: CheckStatus) =>
  list.filter((r) => r.status === status).length;

const plural = (n: number, word: string): string =>
  `${n} ${word}${n === 1 ? "" : "s"}`;

const printSteps = (title: string, steps: readonly string[]): void => {
  if (steps.length === 0) return;
  console.log(`\n${bold(title)}`);
  steps.forEach((step, i) => {
    console.log(cyan(`  ${i + 1}. ${step}`));
  });
};

/** One line per check; warn/fail add their "why" beneath. Skips fold into one line. */
function printChecks(list: readonly CheckReport[]): void {
  const shown = list.filter((r) => r.status !== "skip");
  const width = Math.max(...shown.map((r) => r.name.length)) + 2;
  const indent = " ".repeat(width + 4);
  for (const r of shown) {
    console.log(
      `  ${STATUS_MARK[r.status]} ${r.name.padEnd(width)}${r.message}`,
    );
    if (r.hint && r.status !== "pass") console.log(dim(`${indent}${r.hint}`));
  }
  const skipped = list.filter((r) => r.status === "skip").map((r) => r.name);
  if (skipped.length > 0) {
    console.log(dim(`  – skipped: ${skipped.join(", ")}`));
  }
}

function printSummary(list: readonly CheckReport[]): void {
  const failed = list.filter((r) => r.status === "fail");
  const required = uniqueSteps(failed);
  const recommended = uniqueSteps(
    list.filter((r) => r.status === "warn"),
  ).filter((step) => !required.includes(step));
  const counts = [
    `${countStatus(list, "pass")} ok`,
    plural(countStatus(list, "warn"), "warning"),
    `${failed.length} failed`,
  ].join(" · ");

  console.log(
    `\n${failed.length === 0 ? green(bold("Healthy")) : red(bold("Blocked"))} — ${counts}`,
  );
  if (failed.length > 0) {
    const unfixable = failed.filter((r) => !r.fix?.length).map((r) => r.name);
    printSteps("Next steps:", [
      ...required,
      ...(unfixable.length > 0
        ? [`Investigate ${unfixable.join(", ")} (see above)`]
        : []),
      DOCTOR_COMMAND,
    ]);
  }
  printSteps("Recommended:", recommended);
  console.log("");
}

export async function runDoctor(
  opts: RunDoctorOptions = {},
): Promise<RunDoctorResult> {
  quiet = opts.quiet ?? false;
  reports = [];

  const ctx = await buildContext();

  let allOk = true;

  allOk = (await checkRuntime()) && allOk;
  allOk = (await checkDocker(ctx)) && allOk;
  allOk = (await checkFfmpeg(ctx)) && allOk;
  allOk = (await checkConfig()) && allOk;
  allOk = (await checkShellOverrides(ctx)) && allOk;
  allOk = (await checkDependencies()) && allOk;
  allOk = (await checkEnvProdPermissions()) && allOk;
  allOk = (await checkPostgresImage(ctx)) && allOk;
  const postgresOk = await checkPostgres(ctx);
  allOk = postgresOk && allOk;
  if (postgresOk) allOk = (await checkMigrations(ctx)) && allOk;
  const ollamaOk = await checkOllama(ctx);
  allOk = ollamaOk && allOk;
  const ollamaNeeds = resolveOllamaNeeds(ctx.settings);
  if (ollamaOk && ollamaNeeds && (await hasNvidiaGpu())) {
    allOk = (await checkOllamaGpuBacked(ollamaNeeds)) && allOk;
  }
  allOk = (await checkOpenRouter(ctx)) && allOk;
  allOk = (await checkServices(ctx)) && allOk;
  allOk = (await checkCaddy(ctx)) && allOk;
  allOk = (await checkFallbackMetrics(ctx)) && allOk;
  allOk = (await checkApiKeySecurity(ctx)) && allOk;
  allOk = (await checkBelt(ctx)) && allOk;
  allOk = (await checkBrowserSidecarAuth(ctx)) && allOk;
  allOk = (await checkBunReachableByServices()) && allOk;

  if (!quiet) {
    console.log(`\n${bold("RenkonOS doctor")} ${dim(describeContext(ctx))}\n`);
    printChecks(reports);
    printSummary(reports);
  }

  return { ok: allOk, reports };
}

if (import.meta.main) {
  const { ok: healthy } = await runDoctor();
  if (!healthy) process.exitCode = 1;
}
