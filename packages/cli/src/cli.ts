import cac, { type CAC } from "cac";
import { type DbAction, dbCommand } from "./commands/db.ts";
import { type DeployAction, deployCommand } from "./commands/deploy.ts";
import { doctorCommand } from "./commands/doctor.ts";
import { type EvalSuite, evalCommand } from "./commands/eval.ts";
import { evalHistoryCommand, formatRunLabel } from "./commands/eval-history.ts";
import { type InitOptions, initCommand } from "./commands/init.ts";
import { inspectChatCommand } from "./commands/inspect-chat.ts";
import { podcastCommand } from "./commands/podcast.ts";
import { replayMemoryQueryCommand } from "./commands/replay-memory-query.ts";
import {
  dashboardCommand,
  dbUpgradeCommand,
  hasEvalHarness,
  INSTALL_ACTIONS,
  installCommand,
  isInstallAction,
  mcpCommand,
  updateCommand,
} from "./commands/stack.ts";
import { type TestTier, testCommand } from "./commands/test.ts";
import { traceCommand } from "./commands/trace.ts";
import { uninstallCommand } from "./commands/uninstall.ts";
import { bold, green, red } from "./lib.ts";

function finish(ok: boolean, json: boolean | undefined, report: unknown): void {
  if (json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(ok ? green(bold("OK")) : red(bold("FAILED")));
    if (
      !ok &&
      report &&
      typeof report === "object" &&
      "error" in report &&
      report.error
    ) {
      console.log(red(String((report as { error?: string }).error)));
    }
  }
  process.exitCode = ok ? 0 : 1;
}

interface DeployFlags {
  checkout?: string;
  composeFile?: string;
  hostMode?: boolean;
  yes?: boolean;
  json?: boolean;
}

interface DoctorFlags {
  json?: boolean;
}

interface TestFlags {
  filter?: string;
  json?: boolean;
}

interface EvalFlags {
  embeddingProvider?: "ollama" | "openrouter";
  embeddingModel?: string;
  extractionProvider?: "ollama" | "openrouter";
  extractionModel?: string;
  concurrency?: string;
  targetEnv?: "dev" | "prod";
  forceTargetEnv?: boolean;
  longmemevalVariant?: "oracle" | "s" | "m";
  longmemevalArm?: "asOf" | "no-asOf";
  resume?: string;
  json?: boolean;
}

interface TraceFlags {
  artifact?: string;
  query?: string;
  conversation?: string;
  workspace?: string;
  json?: boolean;
}

interface PodcastFlags {
  query?: string;
  workspace?: string;
  turns?: string;
  out?: string;
  scriptOnly?: boolean;
  json?: boolean;
}

interface InspectChatFlags {
  traces?: boolean;
  full?: boolean;
  tail?: string;
  json?: boolean;
  db?: string;
  logs?: boolean;
  logsService?: string;
}

interface ReplayFlags {
  workspace: string;
  file?: string;
  timeout?: string;
  db?: string;
}

interface InstallFlags {
  build?: boolean;
}

interface UpdateFlags {
  check?: boolean;
  pull?: boolean;
}

interface DashboardFlags {
  print?: boolean;
}

interface UninstallFlags {
  purge?: boolean;
  yes?: boolean;
}

interface DbFlags {
  yes?: boolean;
  workspace?: string;
  force?: boolean;
  batch?: string;
}

const DB_ACTIONS = new Set<DbAction>([
  "wipe",
  "retype-vectors",
  "reembed",
  "migrate",
]);

/** `upgrade` is a stack lifecycle step, not a `db:*` script wrapper. */
const DB_HELP = "wipe | retype-vectors | reembed | migrate | upgrade";

async function runDeployAction(
  action: DeployAction,
  args: string[],
  flags: DeployFlags,
): Promise<void> {
  const report = await deployCommand({
    action,
    checkout: flags.checkout,
    composeFile: flags.composeFile,
    hostMode: flags.hostMode,
    args,
    yes: flags.yes,
    json: flags.json,
  });
  finish(report.ok, flags.json, report);
}

const withDeployFlags = (cmd: ReturnType<CAC["command"]>) =>
  cmd
    .option(
      "--checkout <path>",
      "Dedicated prod checkout (default /opt/renkonos)",
    )
    .option(
      "--compose-file <file>",
      "PROD_COMPOSE_FILE — required, no silent default",
    )
    .option(
      "--host-mode",
      "Run from the dedicated production checkout itself (explicit override)",
    )
    .option("--json", "Emit machine-readable JSON");

function registerInitCommand(cli: CAC): void {
  cli
    .command(
      "init",
      "Setup wizard (OpenRouter/Ollama, Postgres, local HTTPS/PWA, services)",
    )
    .option("--yes", "Do not prompt: use flags, env and defaults (plain http)")
    .option("--inference <mode>", "openrouter | hybrid | ollama")
    .option("--completion-model <id>", "Chat model (default: pick later)")
    .option("--extraction-model <id>", "OpenRouter graph-extraction model")
    .option("--embedding-model <id>", "Embedding model (1024-dim)")
    .option(
      "--ollama-host <url>",
      "Ollama URL (default: http://localhost:11434)",
    )
    .option("--run <mode>", "services | dev (default: services)")
    .option("--no-db", "Do not start Postgres or run migrations")
    .example(
      "RENKONOS_OPENROUTER_API_KEY=sk-or-... renkonos init --yes --inference openrouter",
    )
    .action(async (options: InitOptions) => {
      const report = await initCommand(options);
      if (!report.ok && !report.cancelled) {
        process.exitCode = 1;
      }
    });
}

function registerDoctorCommand(cli: CAC): void {
  cli
    .command(
      "doctor",
      "Check the environment, database, inference and services",
    )
    .option("--json", "Emit machine-readable JSON")
    .action(async (options: DoctorFlags) => {
      const report = await doctorCommand(options);
      finish(report.ok, options.json, report);
    });
}

function registerDeployCommand(cli: CAC): void {
  withDeployFlags(
    cli.command(
      "deploy [...services]",
      "[prod] Build + migrate + recreate app services (default: all)",
    ),
  ).action(async (services: string[], options: DeployFlags) => {
    await runDeployAction("deploy", services, options);
  });
}

// Local services have their own verbs under `install`; say so where they clash.
const PROD_ACTION_HELP = {
  status: "[prod] Stack status (local services: renkonos install status)",
  up: "[prod] Start the stack (local services: renkonos install start)",
  build: "[prod] Build the app image",
} as const;

function registerSimpleDeployActions(cli: CAC): void {
  for (const action of ["status", "up", "build"] as const) {
    withDeployFlags(cli.command(action, PROD_ACTION_HELP[action])).action(
      async (options: DeployFlags) => {
        await runDeployAction(action, [], options);
      },
    );
  }
}

function registerDownCommand(cli: CAC): void {
  withDeployFlags(
    cli.command("down", "[prod] Stop the whole stack, including Postgres"),
  )
    .option("--yes", "Confirm — required, this is destructive")
    .action(async (options: DeployFlags) => {
      await runDeployAction("down", [], options);
    });
}

function registerLogsBackupPushCommands(cli: CAC): void {
  withDeployFlags(
    cli.command(
      "logs [service]",
      "[prod] Container logs (all services, or one)",
    ),
  ).action(async (service: string | undefined, options: DeployFlags) => {
    await runDeployAction("logs", service ? [service] : [], options);
  });

  withDeployFlags(
    cli.command("backup [dir]", "[prod] pg_dump into dir (default ./backups)"),
  ).action(async (dir: string | undefined, options: DeployFlags) => {
    await runDeployAction("backup", dir ? [dir] : [], options);
  });

  withDeployFlags(
    cli.command("push [tag]", "[prod] Build & push the image to REGISTRY"),
  ).action(async (tag: string | undefined, options: DeployFlags) => {
    await runDeployAction("push", tag ? [tag] : [], options);
  });

  withDeployFlags(
    cli.command(
      "restore-check [target]",
      "[prod] Restore a dump into a throwaway container and sanity-check it",
    ),
  ).action(async (target: string | undefined, options: DeployFlags) => {
    await runDeployAction("restore-check", target ? [target] : [], options);
  });

  withDeployFlags(
    cli.command(
      "prune",
      "[prod] Reclaim disk: dangling images + (if available) Dagger build cache",
    ),
  ).action(async (options: DeployFlags) => {
    await runDeployAction("prune", [], options);
  });
}

function registerTestCommand(cli: CAC): void {
  cli
    .command(
      "test [tier]",
      "Run a test tier: unit (default) | integration | smoke | e2e | all",
    )
    .option("--filter <pkg>", "Scope to one workspace, e.g. @renkonos/storage")
    .option("--json", "Emit machine-readable JSON")
    .action(async (tier: string | undefined, options: TestFlags) => {
      const report = await testCommand({
        tier: (tier ?? "unit") as TestTier,
        filter: options.filter,
        json: options.json,
      });
      finish(report.ok, options.json, report);
    });
}

const evalFlagsToOptions = (
  suite: string | undefined,
  options: EvalFlags,
): Parameters<typeof evalCommand>[0] => ({
  suite: (suite ?? "hotpot") as EvalSuite,
  embeddingProvider: options.embeddingProvider,
  embeddingModel: options.embeddingModel,
  extractionProvider: options.extractionProvider,
  extractionModel: options.extractionModel,
  concurrency: options.concurrency ? Number(options.concurrency) : undefined,
  targetEnv: options.targetEnv,
  forceTargetEnv: options.forceTargetEnv,
  longmemevalVariant: options.longmemevalVariant,
  longmemevalArm: options.longmemevalArm,
  resumeRunId: options.resume,
  json: options.json,
});

function registerEvalCommand(cli: CAC): void {
  cli
    .command("eval [suite]", "Run a HotPotQA eval suite (default: hotpot)")
    .option("--embedding-provider <provider>", "ollama (default) or openrouter")
    .option(
      "--embedding-model <model>",
      "HOTPOT_EMBEDDING_MODEL — must match the corpus",
    )
    .option(
      "--extraction-provider <provider>",
      "ollama (default) or openrouter",
    )
    .option(
      "--extraction-model <model>",
      "RENKONOS_EXTRACTION_MODEL (either provider)",
    )
    .option("--concurrency <n>", "HOTPOT_CONCURRENCY (default 2 — local-safe)")
    .option(
      "--target-env <env>",
      "dev (default) or prod — recorded on the eval_runs row",
    )
    .option(
      "--force-target-env",
      "Allow targetEnv that disagrees with DATABASE_URL shape (footgun escape)",
    )
    .option(
      "--longmemeval-variant <variant>",
      "oracle (default) | s | m — s required for asOf A/B",
    )
    .option(
      "--longmemeval-arm <arm>",
      "asOf | no-asOf — single arm (required on oracle; omit for A/B on s)",
    )
    .option(
      "--resume <runId>",
      "Resume a prior run (skip journaled scores under runs/<runId>/)",
    )
    .option("--json", "Emit machine-readable JSON")
    .action(async (suite: string | undefined, options: EvalFlags) => {
      const report = await evalCommand(evalFlagsToOptions(suite, options));
      finish(report.ok, options.json, report);
    });
}

interface EvalHistoryFlags {
  suite?: "hotpot" | "hotpot-answers" | "longmemeval";
  limit?: number;
  json?: boolean;
}

function registerEvalHistoryCommand(cli: CAC): void {
  cli
    .command(
      "eval-history",
      "List recorded eval runs, newest first (see also: `renkonos` → eval-history for a compare view)",
    )
    .option(
      "--suite <suite>",
      "hotpot | hotpot-answers | longmemeval (default: all recorded suites)",
    )
    .option("--limit <n>", "Max runs to return (default 20)")
    .option("--json", "Emit machine-readable JSON")
    .action(async (options: EvalHistoryFlags) => {
      const report = await evalHistoryCommand({
        suite: options.suite,
        limit: options.limit ? Number(options.limit) : undefined,
      });
      if (options.json) {
        console.log(JSON.stringify(report, null, 2));
      } else if (!report.ok) {
        console.log(red(report.error ?? "Failed to load eval history."));
      } else if (report.runs.length === 0) {
        console.log("No recorded eval runs yet.");
      } else {
        for (const run of report.runs) {
          console.log(formatRunLabel(run));
        }
      }
      process.exitCode = report.ok ? 0 : 1;
    });
}

function registerTraceCommand(cli: CAC): void {
  cli
    .command(
      "trace",
      "Trace a document/query through the pipeline, or a chat conversation's turns, stage-by-stage",
    )
    .option("--artifact <id>", "Artifact id to trace")
    .option("--query <text>", "Query to isolate per-arm (vector/lexical/graph)")
    .option(
      "--conversation <id>",
      "Chat conversation id to trace (messages + query_traces per turn)",
    )
    .option("--workspace <id>", "Workspace id (default: the default workspace)")
    .option("--json", "Emit machine-readable JSON")
    .action(async (options: TraceFlags) => {
      const report = await traceCommand({
        artifactId: options.artifact,
        query: options.query,
        conversationId: options.conversation,
        workspaceId: options.workspace,
        json: options.json,
      });
      finish(report.ok, options.json, report);
    });
}

function registerPodcastCommand(cli: CAC): void {
  cli
    .command(
      "podcast",
      "Generate a two-host podcast episode from retrieved workspace content",
    )
    .option("--query <text>", "Search query retrieval is scoped to (required)")
    .option("--workspace <id>", "Workspace id (default: the default workspace)")
    .option("--turns <n>", "Target dialogue turn count (default 12)")
    .option(
      "--out <path>",
      "Output .mp3 path (default: ./podcast-<workspace>-<timestamp>.mp3)",
    )
    .option(
      "--script-only",
      "Print the generated dialogue and exit before any TTS call",
    )
    .option("--json", "Emit machine-readable JSON")
    .action(async (options: PodcastFlags) => {
      const report = await podcastCommand({
        query: options.query,
        workspaceId: options.workspace,
        turns: options.turns ? Number(options.turns) : undefined,
        outPath: options.out,
        scriptOnly: options.scriptOnly,
        json: options.json,
      });
      finish(report.ok, options.json, report);
    });
}

function registerInspectChatCommand(cli: CAC): void {
  cli
    .command(
      "inspect-chat <target>",
      "Inspect a dashboard chat (id or URL) from Postgres — status, tools, traces",
    )
    .option("--traces", "Append retrieval/generation query_traces summaries")
    .option("--full", "Don't truncate message content / tool-call args")
    .option("--tail <n>", "Only the last N messages")
    .option("--json", "Raw Message[] JSON (for piping/jq)")
    .option(
      "--db <url>",
      "Explicit DB override (never trusts ambient DATABASE_URL)",
    )
    .option("--logs", "Correlate tool outcomes from prod compose logs")
    .option(
      "--logs-service <name>",
      "Compose service for --logs (default: dashboard)",
    )
    .action(async (target: string, options: InspectChatFlags) => {
      // Script owns the UX (including --json); don't wrap with finish().
      const report = await inspectChatCommand({
        target,
        traces: options.traces,
        full: options.full,
        tail: options.tail ? Number(options.tail) : undefined,
        json: options.json,
        db: options.db,
        logs: options.logs,
        logsService: options.logsService,
      });
      if (!report.ok && report.error && !options.json) {
        console.error(red(report.error));
      }
      process.exitCode = report.ok ? 0 : 1;
    });
}

function registerReplayMemoryQueryCommand(cli: CAC): void {
  cli
    .command(
      "replay-memory-query [code]",
      "Re-run a memory_query sandbox snippet against real data (no chat turn)",
    )
    .option("--workspace <id>", "Workspace id (required)")
    .option(
      "--file <path>",
      "Read code from a file instead of positional/stdin",
    )
    .option("--timeout <ms>", "Sandbox timeout in ms (default 3000)")
    .option("--db <url>", "Explicit DB override")
    .action(async (code: string | undefined, options: ReplayFlags) => {
      if (!options.workspace) {
        console.error(red("--workspace <id> is required"));
        process.exitCode = 1;
        return;
      }
      const report = await replayMemoryQueryCommand({
        workspaceId: options.workspace,
        code,
        file: options.file,
        timeoutMs: options.timeout ? Number(options.timeout) : undefined,
        db: options.db,
      });
      if (!report.ok && report.error) console.error(red(report.error));
      process.exitCode = report.ok ? 0 : 1;
    });
}

function registerDbCommands(cli: CAC): void {
  cli
    .command("db <action>", `Database maintenance: ${DB_HELP}`)
    .option("--yes", "Confirm destructive actions (wipe, retype-vectors)")
    .option("--workspace <id>", "reembed: scope to one workspace")
    .option("--force", "reembed: every chunk, not only stale")
    .option("--batch <n>", "reembed: batch size (default 128)")
    .action(async (action: string, options: DbFlags) => {
      if (action === "upgrade") {
        const report = await dbUpgradeCommand();
        finish(report.ok, false, report);
        return;
      }
      if (!DB_ACTIONS.has(action as DbAction)) {
        finish(false, false, {
          ok: false,
          error: `Unknown db action '${action}'. Use: ${DB_HELP}`,
        });
        return;
      }
      const report = await dbCommand({
        action: action as DbAction,
        yes: options.yes,
        workspace: options.workspace,
        force: options.force,
        batch: options.batch ? Number(options.batch) : undefined,
      });
      finish(report.ok, false, report);
    });
}

function registerUninstallCommand(cli: CAC): void {
  cli
    .command(
      "uninstall",
      "Remove the local services, CLI link and Caddy sites (keeps data)",
    )
    .option("--purge", "Also delete the Postgres volume and ~/.renkonos")
    .option("--yes", "Skip the --purge confirmation")
    .action(async (options: UninstallFlags) => {
      const report = await uninstallCommand(options);
      finish(report.ok, false, report);
    });
}

function registerStackCommands(cli: CAC): void {
  cli
    .command(
      "install <action> [...services]",
      `Local background services: ${INSTALL_ACTIONS.join(" | ")}`,
    )
    .option(
      "--no-build",
      "apply: reload services without rebuilding the dashboard",
    )
    .action(
      async (action: string, services: string[], options: InstallFlags) => {
        if (!isInstallAction(action)) {
          finish(false, false, {
            ok: false,
            error: `Unknown install action '${action}'. Use: ${INSTALL_ACTIONS.join(" | ")}`,
          });
          return;
        }
        const report = await installCommand({
          action,
          services,
          noBuild: options.build === false,
        });
        finish(report.ok, false, report);
      },
    );

  cli
    .command("update", "Pull and deploy what changed to the local services")
    .option("--check", "Print the plan only")
    .option("--no-pull", "Deploy the checkout as it is (no git pull)")
    .action(async (options: UpdateFlags) => {
      const report = await updateCommand({
        check: options.check,
        noPull: options.pull === false,
      });
      finish(report.ok, false, report);
    });

  cli
    .command("dashboard", "Open the dashboard in the browser")
    .option("--print", "Print the URL only")
    .action(async (options: DashboardFlags) => {
      const report = await dashboardCommand(options.print ?? false);
      if (!report.ok && report.error) console.error(red(report.error));
      process.exitCode = report.ok ? 0 : 1;
    });

  cli
    .command("mcp", "Run the MCP server over stdio (for MCP client configs)")
    .action(async () => {
      process.exitCode = await mcpCommand();
    });
}

export async function runCli(argv: string[]): Promise<void> {
  const cli = cac("renkonos");

  registerInitCommand(cli);
  registerDoctorCommand(cli);
  registerStackCommands(cli);
  registerUninstallCommand(cli);
  registerDeployCommand(cli);
  registerSimpleDeployActions(cli);
  registerDownCommand(cli);
  registerLogsBackupPushCommands(cli);
  registerTestCommand(cli);
  if (hasEvalHarness()) {
    registerEvalCommand(cli);
    registerEvalHistoryCommand(cli);
  }
  registerTraceCommand(cli);
  registerPodcastCommand(cli);
  registerInspectChatCommand(cli);
  registerReplayMemoryQueryCommand(cli);
  registerDbCommands(cli);

  cli.help();
  cli.parse(argv);
}
