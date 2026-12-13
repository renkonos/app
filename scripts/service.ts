/**
 * Native user-service installer for RenkonOS — the app services run straight
 * on Bun instead of in containers.
 *
 *   macOS  launchd LaunchAgents (dashboard, worker, mcp) under
 *          ~/Library/LaunchAgents; env comes from the repo `.env`.
 *   Linux  systemd --user units (dashboard, mcp-server, web-extractor,
 *          ingestion-worker) for the prod host; env is `.env.prod` translated
 *          from docker hostnames to the loopback ports compose publishes
 *          (scripts/lib/native-env.ts). Needs `loginctl enable-linger`.
 *
 * Usage:
 *   bun run scripts/service.ts install [--no-build] [svc...]
 *   bun run scripts/service.ts restart [svc...]
 *   bun run scripts/service.ts deploy        # build dashboard, restart it
 *   bun run scripts/service.ts sync [--dry-run]  # only what changed (macOS)
 *   bun run scripts/service.ts update [--dry-run] # git pull --ff-only, then sync (macOS)
 *   bun run scripts/service.ts stop|start [svc...] # keep the install, toggle it
 *   bun run scripts/service.ts uninstall
 *   bun run scripts/service.ts status
 */
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { match as foldMaybe, fromNullable, type Maybe } from "@onrails/maybe";
import { match } from "@onrails/pattern";
import {
  $,
  err,
  match as foldResult,
  fromResult,
  map,
  ok,
  type Result,
  type ResultAsync,
  tryAsync,
  tryGen,
  trySync,
} from "@onrails/result";
import { parseEnv } from "./lib/env";
import { renderEnvFile, toNativeEnv } from "./lib/native-env";
import { renkonosHome } from "./lib/path";
import {
  blocksStartup,
  classifyPg,
  describePg,
  fixFor,
  probePg,
} from "./lib/pg-image";
import { renderUnit, unitName } from "./lib/systemd-unit";

export type ServiceSpec = {
  readonly name: string;
  readonly label: string;
  /** Workspace package the service runs, as `belt-fanout affected` names it. */
  readonly pkg: string;
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string>>;
  /** Any HTTP answer here means the service is up (auth redirects count). */
  readonly healthUrl?: string;
};

const REPO = resolve(import.meta.dir, "..");
const HOME = homedir();
const AGENTS_DIR = join(HOME, "Library/LaunchAgents");
const LOGS_DIR = join(renkonosHome(), "logs");
/**
 * Homebrew's `execPath` is a versioned Cellar dir (`…/Cellar/bun/1.4.0/bin/bun`)
 * that `brew upgrade` + cleanup deletes, leaving every service unable to
 * start. Prefer the prefix symlink `…/bin/bun`, which follows upgrades.
 */
export const stableBunPath = (
  execPath: string,
  exists: (path: string) => boolean = existsSync,
): string => {
  const prefix = execPath.match(/^(.*)\/Cellar\/bun\/[^/]+\/bin\/bun$/)?.[1];
  const linked = prefix ? `${prefix}/bin/bun` : undefined;
  return linked && exists(linked) ? linked : execPath;
};

const BUN_BIN = stableBunPath(process.execPath);

export const SERVICES: readonly ServiceSpec[] = [
  {
    name: "dashboard",
    label: "local.renkonos.dashboard",
    pkg: "@renkonos/dashboard",
    args: [BUN_BIN, "run", "apps/dashboard/scripts/serve.ts"],
    env: {
      NODE_ENV: "production",
      HOST: "127.0.0.1",
      PORT: "4860",
    },
    healthUrl: "http://127.0.0.1:4860/",
  },
  {
    name: "worker",
    label: "local.renkonos.worker",
    pkg: "@renkonos/ingestion-worker",
    args: [BUN_BIN, "run", "apps/ingestion-worker/index.ts"],
    env: {
      NODE_ENV: "production",
    },
  },
  {
    name: "mcp",
    label: "local.renkonos.mcp",
    pkg: "@renkonos/mcp-server",
    args: [BUN_BIN, "run", "apps/mcp-server/index.ts"],
    env: {
      NODE_ENV: "production",
      TRANSPORT: "sse",
      MCP_BIND_HOST: "127.0.0.1",
      RENKONOS_PORT: "4861",
    },
    healthUrl: "http://127.0.0.1:4861/mcp",
  },
];

export const xmlEscape = (value: string): string =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export const renderPlist = (
  spec: ServiceSpec,
  pathEnv: string,
  repoDir: string = REPO,
  logsDir: string = LOGS_DIR,
): string => {
  const logPath = join(logsDir, `${spec.name}.log`);
  const envEntries = Object.entries({ ...spec.env, PATH: pathEnv })
    .map(
      ([key, value]) =>
        `    <key>${xmlEscape(key)}</key>\n    <string>${xmlEscape(value)}</string>`,
    )
    .join("\n");
  const argEntries = spec.args
    .map((arg) => `    <string>${xmlEscape(arg)}</string>`)
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${xmlEscape(spec.label)}</string>
  <key>ProgramArguments</key>
  <array>
${argEntries}
  </array>
  <key>WorkingDirectory</key>
  <string>${xmlEscape(repoDir)}</string>
  <key>EnvironmentVariables</key>
  <dict>
${envEntries}
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${xmlEscape(logPath)}</string>
  <key>StandardErrorPath</key>
  <string>${xmlEscape(logPath)}</string>
</dict>
</plist>
`;
};

type Named = { readonly name: string };

/** Named subset of `all`; no names means every service. */
export const selectByName = <T extends Named>(
  all: readonly T[],
  names: readonly string[],
): Result<readonly T[], Error> => {
  const known = all.map((s) => s.name);
  const unknown = names.filter((n) => !known.includes(n));
  if (unknown.length > 0) {
    return err(
      new Error(
        `unknown service: ${unknown.join(", ")} (expected: ${known.join(", ")})`,
      ),
    );
  }
  return ok(
    names.length === 0 ? all : all.filter((s) => names.includes(s.name)),
  );
};

const buildDashboard = (): Result<void, Error> =>
  runCmd([BUN_BIN, "run", "--filter", "@renkonos/dashboard", "build"]);

const guiTarget = (): string => {
  const uid = process.getuid?.();
  if (uid === undefined) throw new Error("Unable to resolve current UID");
  return `gui/${uid}`;
};

const bootout = (target: string, label: string): void => {
  Bun.spawnSync(["launchctl", "bootout", `${target}/${label}`]);
  for (let i = 0; i < 50; i++) {
    if (
      Bun.spawnSync(["launchctl", "print", `${target}/${label}`]).exitCode !== 0
    ) {
      return;
    }
    Bun.sleepSync(100);
  }
};

const runCmd = (
  cmd: readonly string[],
  env?: Readonly<Record<string, string>>,
): Result<void, Error> => {
  const result = Bun.spawnSync([...cmd], {
    cwd: REPO,
    stdout: "inherit",
    stderr: "inherit",
    ...(env ? { env: { ...process.env, ...env } } : {}),
  });
  return result.exitCode === 0
    ? ok(undefined)
    : err(new Error(`Command failed (${result.exitCode}): ${cmd.join(" ")}`));
};

/** Throwing adapter for the macOS path, which predates the Result style. */
const orThrow = <T>(result: Result<T, Error>): T =>
  foldResult(
    result,
    (value) => value,
    (error) => {
      throw error;
    },
  );

/** Throwing wrapper for the macOS path, which predates the Result style. */
const runChecked = (cmd: readonly string[]): void => {
  orThrow(runCmd(cmd));
};

const install = (skipBuild: boolean): void => {
  if (!skipBuild) orThrow(buildDashboard());
  mkdirSync(AGENTS_DIR, { recursive: true });
  mkdirSync(LOGS_DIR, { recursive: true });

  const target = guiTarget();
  const pathEnv =
    process.env.PATH ?? "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin";

  for (const spec of SERVICES) {
    const plistPath = join(AGENTS_DIR, `${spec.label}.plist`);
    writeFileSync(plistPath, renderPlist(spec, pathEnv));
    bootout(target, spec.label);
    runChecked(["launchctl", "bootstrap", target, plistPath]);
    console.log(
      `started ${spec.label} (log: ${join(LOGS_DIR, `${spec.name}.log`)})`,
    );
  }
  // A full install deploys every service at HEAD; a --no-build reload may
  // leave dist/ behind, so it doesn't vouch for the dashboard.
  if (!skipBuild) orThrow(gitHead().map(writeDeployedRef));
  linkCli();
};

/** Puts `renkonos` on PATH (~/.bun/bin) for this checkout; best effort. */
const linkCli = (): void =>
  foldResult(
    capture([BUN_BIN, "link", "--cwd", join(REPO, "packages/cli")]),
    () => console.log("linked the renkonos CLI (~/.bun/bin/renkonos)"),
    (error) =>
      console.warn(`could not link the renkonos CLI: ${error.message}`),
  );

/** `kickstart -k` kills and relaunches in place — no plist rewrite. */
const restart = (names: readonly string[]): void => {
  const target = guiTarget();
  for (const spec of orThrow(selectByName(SERVICES, names))) {
    runChecked(["launchctl", "kickstart", "-k", `${target}/${spec.label}`]);
    console.log(`restarted ${spec.label}`);
  }
};

const deploy = (): void => {
  orThrow(buildDashboard());
  restart(["dashboard"]);
};

const plistPath = (spec: ServiceSpec): string =>
  join(AGENTS_DIR, `${spec.label}.plist`);

/** Unload but keep the plist, so `start` brings it back unchanged. */
const stop = (names: readonly string[]): void => {
  const target = guiTarget();
  for (const spec of orThrow(selectByName(SERVICES, names))) {
    bootout(target, spec.label);
    console.log(`stopped ${spec.label}`);
  }
};

const isLoaded = (target: string, label: string): boolean =>
  Bun.spawnSync(["launchctl", "print", `${target}/${label}`]).exitCode === 0;

/** Load installed plists; services never installed are reported, not created. */
const start = (names: readonly string[]): void => {
  const target = guiTarget();
  for (const spec of orThrow(selectByName(SERVICES, names))) {
    if (!existsSync(plistPath(spec))) {
      console.log(`${spec.label}: not installed (bun run service:install)`);
    } else if (isLoaded(target, spec.label)) {
      console.log(`${spec.label}: already running`);
    } else {
      runChecked(["launchctl", "bootstrap", target, plistPath(spec)]);
      console.log(`started ${spec.label}`);
    }
  }
};

const uninstall = (): void => {
  const target = guiTarget();
  for (const spec of SERVICES) {
    bootout(target, spec.label);
    rmSync(join(AGENTS_DIR, `${spec.label}.plist`), { force: true });
    console.log(`removed ${spec.label}`);
  }
};

const status = (): void => {
  const target = guiTarget();
  for (const spec of SERVICES) {
    const res = Bun.spawnSync([
      "launchctl",
      "print",
      `${target}/${spec.label}`,
    ]);
    const out = res.stdout.toString();
    const state = out.match(/state = ([^\n]+)/)?.[1] ?? "not loaded";
    const pid = out.match(/pid = (\d+)/)?.[1];
    console.log(`${spec.label}: ${state}${pid ? ` (pid ${pid})` : ""}`);
  }
};

/* ----------------------------------------------------------------- health */

const HEALTH_TIMEOUT_MS = 30_000;

const answers = async (url: string): Promise<boolean> =>
  fetch(url, { redirect: "manual", signal: AbortSignal.timeout(2000) }).then(
    () => true,
    () => false,
  );

const healthy = async (spec: ServiceSpec, target: string): Promise<boolean> =>
  spec.healthUrl
    ? answers(spec.healthUrl)
    : /state = running/.test(
        Bun.spawnSync([
          "launchctl",
          "print",
          `${target}/${spec.label}`,
        ]).stdout.toString(),
      );

/** Polls each service until it answers; throws naming the ones that never did. */
const waitHealthy = async (names: readonly string[]): Promise<void> => {
  const target = guiTarget();
  const deadline = Date.now() + HEALTH_TIMEOUT_MS;
  let pending = orThrow(selectByName(SERVICES, names));
  while (pending.length > 0 && Date.now() < deadline) {
    const checks = await Promise.all(pending.map((s) => healthy(s, target)));
    pending = pending.filter((_, i) => !checks[i]);
    if (pending.length > 0) await Bun.sleep(1000);
  }
  if (pending.length > 0) {
    const down = pending.map((s) => s.name);
    throw new Error(
      `not healthy after ${HEALTH_TIMEOUT_MS / 1000}s: ${down.join(", ")} ` +
        `(logs: ${LOGS_DIR}/<name>.log)`,
    );
  }
  console.log(`healthy: ${names.join(", ")}`);
};

/* --------------------------------------------------------------- postgres */

/**
 * A compose Postgres bump is invisible to the package diff `sync` plans from,
 * and starting the new image opens an empty database. Refuse until upgraded.
 */
const guardPostgres = (): void =>
  foldResult(
    probePg(),
    (facts) => {
      const state = classifyPg(facts);
      if (state.kind === "current") return;
      const line = `${describePg(state, facts.wantedImage)}; fix: ${fixFor(state)}`;
      if (blocksStartup(state)) throw new Error(`sync: ${line}`);
      console.log(`sync: note: ${line}`);
    },
    (error) =>
      console.warn(`sync: skipped the Postgres check (${error.message})`),
  );

/* ------------------------------------------------------------------- sync */

const STATE_FILE = join(renkonosHome(), "state/deployed-ref");
const MIGRATIONS_DIR = "packages/storage/drizzle/";

/** Packages touched since the last sync; `all` when that is unknowable. */
export type ChangeSet = {
  readonly packages: ReadonlySet<string> | "all";
  /** Repo-relative files changed since the last sync (incl. uncommitted). */
  readonly files: readonly string[];
};

export type SyncPlan = {
  readonly install: boolean;
  readonly migrate: boolean;
  readonly build: boolean;
  readonly restart: readonly string[];
};

const EVERYTHING: ChangeSet = { packages: "all", files: [] };

/** What a sync must do for `changes`: pure, so the policy is testable. */
export const planSync = (
  services: readonly Pick<ServiceSpec, "name" | "pkg">[],
  changes: ChangeSet,
): SyncPlan => {
  const all = changes.packages === "all";
  const touched = (pkg: string): boolean =>
    changes.packages === "all" || changes.packages.has(pkg);
  const restart = services.filter((s) => touched(s.pkg)).map((s) => s.name);
  return {
    install: all || changes.files.includes("bun.lock"),
    migrate: all || changes.files.some((f) => f.startsWith(MIGRATIONS_DIR)),
    build: restart.includes("dashboard"),
    restart,
  };
};

export const describePlan = (plan: SyncPlan): string => {
  const steps = [
    plan.install ? "bun install" : null,
    plan.migrate ? "migrate" : null,
    plan.build ? "build dashboard" : null,
    plan.restart.length > 0 ? `restart ${plan.restart.join(", ")}` : null,
  ].filter((step): step is string => step !== null);
  return steps.length > 0 ? steps.join(" → ") : "nothing to do";
};

const capture = (cmd: readonly string[]): Result<string, Error> =>
  trySync(() => {
    const res = Bun.spawnSync([...cmd], { cwd: REPO, stderr: "pipe" });
    if (res.exitCode !== 0) {
      throw new Error(
        `${cmd.join(" ")} failed: ${res.stderr.toString().trim()}`,
      );
    }
    return res.stdout.toString();
  });

const lines = (text: string): string[] =>
  text.split("\n").filter((line) => line.length > 0);

const gitHead = (): Result<string, Error> =>
  map(capture(["git", "rev-parse", "HEAD"]), (out) => out.trim());

const readDeployedRef = (): Maybe<string> =>
  fromNullable(
    existsSync(STATE_FILE)
      ? readFileSync(STATE_FILE, "utf8").trim() || null
      : null,
  );

const writeDeployedRef = (ref: string): void => {
  mkdirSync(dirname(STATE_FILE), { recursive: true });
  writeFileSync(STATE_FILE, `${ref}\n`);
};

type AffectedRow = { readonly name: string };

const isAffectedRows = (value: unknown): value is AffectedRow[] =>
  Array.isArray(value) &&
  value.every(
    (row) => typeof row === "object" && row !== null && "name" in row,
  );

/** Changed packages + their dependents, via `belt-fanout affected`. */
const affectedSince = (ref: string): Result<ReadonlySet<string>, Error> =>
  tryGen(() => {
    const out = $(
      capture(["belt-fanout", "affected", "--filter", `...[${ref}]`, "--json"]),
    );
    const rows: unknown = JSON.parse(out);
    if (!isAffectedRows(rows)) {
      return err(new Error(`unexpected belt-fanout output: ${out}`));
    }
    return ok(new Set(rows.map((row) => row.name)));
  });

/** Tracked changes vs `ref` (committed or not) plus untracked files. */
const filesSince = (ref: string): Result<string[], Error> =>
  tryGen(() => {
    const tracked = $(capture(["git", "diff", "--name-only", ref]));
    const untracked = $(
      capture(["git", "ls-files", "--others", "--exclude-standard"]),
    );
    return ok([...lines(tracked), ...lines(untracked)]);
  });

const fullDeployOnError = (error: Error): ChangeSet => {
  console.warn(`sync: ${error.message}\nsync: falling back to a full deploy`);
  return EVERYTHING;
};

/** Paths no service runs from: changes there never need a deploy. */
const INERT_PREFIXES = [
  "docs/",
  "apps/www/",
  ".github/",
  ".agents/",
  "iac/",
  "scripts/",
  "dagger/",
] as const;

const appDir = (spec: Pick<ServiceSpec, "args">): string =>
  `${spec.args[2]?.split("/").slice(0, 2).join("/")}/`;

/**
 * Pure: the package set without `belt-fanout` (e.g. the public checkout).
 * Conservative: a change inside one service's app dir touches that service;
 * any other runtime change (shared packages, root config) touches all.
 */
export const packagesFromFiles = (
  services: readonly Pick<ServiceSpec, "pkg" | "args">[],
  files: readonly string[],
): ReadonlySet<string> | "all" => {
  const touched = new Set<string>();
  for (const file of files) {
    if (INERT_PREFIXES.some((prefix) => file.startsWith(prefix))) continue;
    if (file.endsWith(".md")) continue;
    const owner = services.find((s) => file.startsWith(appDir(s)));
    if (owner) touched.add(owner.pkg);
    else if (!file.startsWith("apps/")) return "all";
  }
  return touched;
};

const changesSince = (ref: string): ChangeSet =>
  foldResult(
    filesSince(ref),
    (files): ChangeSet =>
      foldResult(
        affectedSince(ref),
        (packages): ChangeSet => ({ packages, files }),
        (error): ChangeSet => {
          console.log(
            `sync: belt-fanout unavailable (${error.message.split("\n")[0]}); planning from changed paths`,
          );
          return { packages: packagesFromFiles(SERVICES, files), files };
        },
      ),
    fullDeployOnError,
  );

const sync = async (dryRun: boolean): Promise<void> => {
  guardPostgres();
  const head = orThrow(gitHead());
  const changes = foldMaybe(readDeployedRef(), changesSince, () => {
    console.log("sync: no deployed ref recorded; deploying everything");
    return EVERYTHING;
  });
  const plan = planSync(SERVICES, changes);
  console.log(`sync: ${describePlan(plan)}`);
  if (dryRun) return;

  if (plan.install) runChecked([BUN_BIN, "install"]);
  if (plan.migrate) {
    runChecked([BUN_BIN, "run", "packages/storage/scripts/migrate.ts"]);
  }
  if (plan.build) orThrow(buildDashboard());
  if (plan.restart.length > 0) {
    restart(plan.restart);
    await waitHealthy(plan.restart);
  }
  writeDeployedRef(head);
};

/** The one command after a patch lands: fast-forward, then sync. */
const update = async (dryRun: boolean): Promise<void> => {
  if (!dryRun) runChecked(["git", "pull", "--ff-only"]);
  await sync(dryRun);
};

/* ------------------------------------------------------------------ Linux */

/** A native prod service; `name` matches the compose service it replaces. */
export type LinuxServiceSpec = {
  readonly name: string;
  readonly description: string;
  readonly script: string;
  /** compose `deploy.resources.limits`, so native keeps the same ceilings. */
  readonly cpus: number;
  readonly memory: string;
  readonly env: Readonly<Record<string, string>>;
  /** Keys copied from `.env.prod` for this service only (server-side secrets). */
  readonly extraProdKeys?: readonly string[];
};

const PROD_CHECKOUT = "/opt/renkonos";

export const LINUX_SERVICES: readonly LinuxServiceSpec[] = [
  {
    name: "dashboard",
    description: "RenkonOS dashboard",
    script: "apps/dashboard/scripts/serve.ts",
    cpus: 4,
    memory: "2G",
    env: {
      PORT: "4860",
      HOST: "0.0.0.0",
      // Settings -> Sidecars start/stop shells out to `docker compose`.
      RENKONOS_DOCKER_PROJECT_DIR: PROD_CHECKOUT,
      RENKONOS_DOCKER_COMPOSE_FILE: "iac/docker-compose.prod-gpu.yml",
      COMPOSE_ENV_FILES: ".env.prod",
    },
  },
  {
    name: "mcp-server",
    description: "RenkonOS MCP server",
    script: "apps/mcp-server/index.ts",
    cpus: 4,
    memory: "4G",
    env: { TRANSPORT: "sse", MCP_BIND_HOST: "0.0.0.0", RENKONOS_PORT: "4861" },
  },
  {
    name: "web-extractor",
    description: "RenkonOS web extractor",
    script: "apps/web-extractor/index.ts",
    cpus: 8,
    memory: "8G",
    env: { PORT: "4862" },
    extraProdKeys: ["WEB_EXTRACTOR_TOKEN"],
  },
  {
    name: "ingestion-worker",
    description: "RenkonOS ingestion worker",
    script: "apps/ingestion-worker/index.ts",
    cpus: 16,
    memory: "16G",
    env: {},
  },
];

const XDG_CONFIG = process.env.XDG_CONFIG_HOME ?? join(HOME, ".config");
const XDG_DATA = process.env.XDG_DATA_HOME ?? join(HOME, ".local/share");
const ENV_DIR = join(XDG_CONFIG, "renkonos");
const UNIT_DIR = join(XDG_CONFIG, "systemd/user");
/** Replaces the `renkonos-home` docker volume (uploads, originals, settings). */
export const NATIVE_HOME = join(XDG_DATA, "renkonos");

const systemctl = (...args: readonly string[]): Result<void, Error> =>
  runCmd(["systemctl", "--user", ...args]);

const selectLinux = (
  names: readonly string[],
): Result<readonly LinuxServiceSpec[], Error> =>
  selectByName(LINUX_SERVICES, names);

const readProdEnv = (): ResultAsync<Record<string, string>, Error> =>
  tryAsync(parseEnv(join(REPO, ".env.prod")));

/** Short HEAD sha, as the Dagger build passes it; "unknown" outside git. */
const gitSha = (): string => {
  const res = Bun.spawnSync(["git", "rev-parse", "--short", "HEAD"], {
    cwd: REPO,
  });
  return res.exitCode === 0 ? res.stdout.toString().trim() : "unknown";
};

/** The native app env (also the migrate env), from a parsed `.env.prod`. */
const nativeEnvOf = (
  prod: Readonly<Record<string, string>>,
): Result<Record<string, string>, Error> =>
  map(toNativeEnv(prod), (env) => ({
    ...env,
    RENKONOS_HOME: NATIVE_HOME,
    // The checkout is the runtime, so HEAD is the deployed commit.
    GIT_SHA: gitSha(),
  }));

/** Env file (secrets, 0600) + unit file for one service. */
const writeLinuxService = (
  spec: LinuxServiceSpec,
  base: Readonly<Record<string, string>>,
  prod: Readonly<Record<string, string>>,
): void => {
  const extras = Object.fromEntries(
    (spec.extraProdKeys ?? []).map((key) => [key, prod[key] ?? ""]),
  );
  const envFile = join(ENV_DIR, `${spec.name}.env`);
  writeFileSync(envFile, renderEnvFile({ ...base, ...extras }), {
    mode: 0o600,
  });
  chmodSync(envFile, 0o600);
  writeFileSync(
    join(UNIT_DIR, unitName(spec.name)),
    renderUnit({
      name: spec.name,
      description: spec.description,
      args: [BUN_BIN, "run", spec.script],
      workingDir: REPO,
      envFile,
      env: spec.env,
      cpus: spec.cpus,
      memory: spec.memory,
    }),
  );
};

const installLinux = (
  skipBuild: boolean,
  names: readonly string[],
): ResultAsync<void, Error> =>
  readProdEnv().andThen((prod) =>
    fromResult(
      tryGen(() => {
        const services = $(selectLinux(names));
        const base = $(nativeEnvOf(prod));
        if (!skipBuild && services.some((s) => s.name === "dashboard")) {
          $(buildDashboard());
        }
        $(
          trySync(() => {
            for (const dir of [ENV_DIR, UNIT_DIR, NATIVE_HOME]) {
              mkdirSync(dir, { recursive: true });
            }
            chmodSync(ENV_DIR, 0o700);
            for (const spec of services) writeLinuxService(spec, base, prod);
          }),
        );
        const units = services.map((s) => unitName(s.name));
        $(systemctl("daemon-reload"));
        $(systemctl("enable", ...units));
        $(systemctl("restart", ...units));
        for (const unit of units) console.log(`started ${unit}`);
        return ok(undefined);
      }),
    ),
  );

const restartLinux = (names: readonly string[]): Result<void, Error> =>
  tryGen(() => {
    const units = $(selectLinux(names)).map((s) => unitName(s.name));
    $(systemctl("restart", ...units));
    for (const unit of units) console.log(`restarted ${unit}`);
    return ok(undefined);
  });

const deployLinux = (): Result<void, Error> =>
  tryGen(() => {
    $(buildDashboard());
    return restartLinux(["dashboard"]);
  });

/** Runs the DB migration against the host-published postgres. */
const migrateLinux = (): ResultAsync<void, Error> =>
  readProdEnv().andThen((prod) =>
    fromResult(
      tryGen(() =>
        runCmd(
          [BUN_BIN, "run", "packages/storage/scripts/migrate.ts"],
          $(nativeEnvOf(prod)),
        ),
      ),
    ),
  );

const uninstallLinux = (): void => {
  const units = LINUX_SERVICES.map((s) => unitName(s.name));
  Bun.spawnSync(["systemctl", "--user", "disable", "--now", ...units]);
  for (const spec of LINUX_SERVICES) {
    rmSync(join(UNIT_DIR, unitName(spec.name)), { force: true });
    rmSync(join(ENV_DIR, `${spec.name}.env`), { force: true });
    console.log(`removed ${unitName(spec.name)}`);
  }
  Bun.spawnSync(["systemctl", "--user", "daemon-reload"]);
};

const statusLinux = (): void => {
  for (const spec of LINUX_SERVICES) {
    const unit = unitName(spec.name);
    const res = Bun.spawnSync(["systemctl", "--user", "is-active", unit]);
    console.log(`${unit}: ${res.stdout.toString().trim() || "unknown"}`);
  }
};

const COMMANDS = [
  "install",
  "restart",
  "deploy",
  "sync",
  "update",
  "stop",
  "start",
  "migrate",
  "uninstall",
  "status",
] as const;
const PLATFORMS = ["linux", "darwin"] as const;

type Command = (typeof COMMANDS)[number];
type Platform = (typeof PLATFORMS)[number];

type CliArgs = {
  readonly command: Command;
  readonly skipBuild: boolean;
  readonly dryRun: boolean;
  readonly names: readonly string[];
};

/** Argv/platform strings are open input; `Maybe` narrows them to the unions. */
const oneOf = <T extends string>(
  options: readonly T[],
  value: string | undefined,
): Maybe<T> => fromNullable(options.find((option) => option === value));

const usage = (): never => {
  console.error(
    `usage: bun run scripts/service.ts <${COMMANDS.join("|")}> [--no-build] [--dry-run] [svc...]`,
  );
  return process.exit(2);
};

const parseArgs = (argv: readonly string[]): CliArgs => {
  const [command, ...rest] = argv;
  return foldMaybe(
    oneOf(COMMANDS, command),
    (known) => ({
      command: known,
      skipBuild: rest.includes("--no-build"),
      dryRun: rest.includes("--dry-run"),
      names: rest.filter((arg) => !arg.startsWith("--")),
    }),
    usage,
  );
};

const runLinux = ({
  command,
  skipBuild,
  names,
}: CliArgs): ResultAsync<void, Error> =>
  match(command)
    .returnType<ResultAsync<void, Error>>()
    .with("install", () => installLinux(skipBuild, names))
    .with("restart", () => fromResult(restartLinux(names)))
    .with("deploy", () => fromResult(deployLinux()))
    .with("sync", () => usage())
    .with("update", () => usage())
    .with("stop", () =>
      fromResult(
        selectLinux(names).andThen((s) =>
          systemctl("stop", ...s.map((x) => unitName(x.name))),
        ),
      ),
    )
    .with("start", () =>
      fromResult(
        selectLinux(names).andThen((s) =>
          systemctl("start", ...s.map((x) => unitName(x.name))),
        ),
      ),
    )
    .with("migrate", () => migrateLinux())
    .with("uninstall", () => fromResult(ok(uninstallLinux())))
    .with("status", () => fromResult(ok(statusLinux())))
    .exhaustive();

/** launchd has no `migrate`: the macOS flow migrates through `just dev-up`. */
const runDarwin = async ({
  command,
  skipBuild,
  dryRun,
  names,
}: CliArgs): Promise<void> =>
  match(command)
    .returnType<void | Promise<void>>()
    .with("install", () => install(skipBuild))
    .with("restart", () => restart(names))
    .with("deploy", () => deploy())
    .with("sync", () => sync(dryRun))
    .with("update", () => update(dryRun))
    .with("stop", () => stop(names))
    .with("start", () => start(names))
    .with("uninstall", () => uninstall())
    .with("status", () => status())
    .with("migrate", () => usage())
    .exhaustive();

const runPlatform = (platform: Platform, args: CliArgs): Promise<void> =>
  match(platform)
    .returnType<Promise<void>>()
    .with("linux", () =>
      runLinux(args).match(
        () => undefined,
        (error) => {
          console.error(error.message);
          return process.exit(1);
        },
      ),
    )
    .with("darwin", () =>
      runDarwin(args).catch((error: Error) => {
        console.error(error.message);
        process.exit(1);
      }),
    )
    .exhaustive();

if (import.meta.main) {
  await foldMaybe(
    oneOf(PLATFORMS, process.platform),
    (platform) => runPlatform(platform, parseArgs(process.argv.slice(2))),
    () => {
      console.error(
        "scripts/service.ts supports macOS (launchd) and Linux (systemd).",
      );
      return process.exit(1);
    },
  );
}
