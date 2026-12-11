import fs from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isErr, isOk } from "@onrails/result";
import {
  buildEvalEnv,
  type DbEndpoint,
  EVAL_PROVENANCE_RUN_ID_ENV,
  EVAL_RUN_DIR_ENV,
  type EvalJob,
  type EvalLaunchOptions,
  type EvalSuite,
  type EvalTargetEnv,
  type EvalTerminalPayload,
  evalSuiteScript,
  formatDbEndpoint,
  formatRunId,
  logger,
  longmemevalSubsetRelPath,
  parseDbEndpoint,
  preflightLongmemevalLaunch,
  RENKONOS_EVAL_ROW_ID_ENV,
  targetEnvAlignmentWarnings,
} from "@renkonos/core";
import { SettingsLoader } from "@renkonos/core/settings-loader";
import { EvalJobRepository, EvalRunRepository } from "@renkonos/storage";

/**
 * Directory of this module. Prefer Bun's `import.meta.dir`; Vite/TanStack SSR
 * leaves it undefined, so fall back to `import.meta.url` (same pattern as
 * `packages/storage/migrations-dir.ts`).
 */
const evalRunnerModuleDir = (): string =>
  typeof import.meta.dir === "string" && import.meta.dir.length > 0
    ? import.meta.dir
    : dirname(fileURLToPath(import.meta.url));

const LOG_RING_MAX = 500;
/** Cap persisted forensic tail — full ring stays in-memory until TTL. */
const LOG_TAIL_PERSIST_MAX = 100;
const TERMINAL_RUN_TTL_MS = 10 * 60_000;
/** Orphan: pid dead and job/heartbeat stale longer than this. */
const ORPHAN_STALE_MS = 5 * 60_000;
const LOG_POLL_MS = 500;

export type EvalChildStatus = "running" | "succeeded" | "failed" | "canceled";

export type EvalRunnerSnapshot = {
  id: string;
  suite: EvalSuite;
  targetEnv: EvalTargetEnv;
  status: EvalChildStatus;
  startedAt: number;
  finishedAt: number | null;
  exitCode: number | null;
  errorMessage: string | null;
  /** Newest-last ring buffer of stdout/stderr lines. */
  logLines: string[];
  /** Score-journal line count when runDir is known. */
  scoredCount: number | null;
  /** Planned journal keys from manifest (questions × arms). */
  plannedTotal: number | null;
  /** `recordedAt` of the first journal entry — scoring clock for ETA. */
  firstScoredAt: number | null;
  provenanceRunId: string | null;
  runDir: string | null;
};

type RunnerEntry = {
  id: string;
  suite: EvalSuite;
  targetEnv: EvalTargetEnv;
  status: EvalChildStatus;
  startedAt: number;
  finishedAt: number | null;
  exitCode: number | null;
  errorMessage: string | null;
  logLines: string[];
  proc: ReturnType<typeof Bun.spawn> | null;
  promise: Promise<void>;
  /** Set by cancel before kill — status stays running until persist finishes. */
  cancelRequested: boolean;
  runDir: string;
  provenanceRunId: string;
  logPath: string;
  logOffset: number;
  logFd: number | null;
  pollTimer: ReturnType<typeof setInterval> | null;
  scoredCount: number;
  plannedTotal: number | null;
  firstScoredAt: number | null;
};

/** Single-flight: at most one eval child at a time. */
let active: RunnerEntry | null = null;
const recent = new Map<string, RunnerEntry>();
let reconcilePromise: Promise<void> | null = null;

function pruneTerminal(now = Date.now()): void {
  for (const [id, entry] of recent) {
    if (entry.status === "running" || entry.finishedAt === null) continue;
    if (now - entry.finishedAt > TERMINAL_RUN_TTL_MS) recent.delete(id);
  }
}

function appendLog(entry: RunnerEntry, chunk: string): void {
  const parts = chunk.split(/\r?\n/);
  for (const line of parts) {
    if (line.length === 0) continue;
    const next = [...entry.logLines, line];
    entry.logLines =
      next.length > LOG_RING_MAX ? next.slice(-LOG_RING_MAX) : next;
  }
}

type JournalProgress = {
  scoredCount: number;
  plannedTotal: number | null;
  firstScoredAt: number | null;
};

const plannedTotalFromUnknown = (value: unknown): number | null =>
  typeof value !== "number" || !Number.isFinite(value) || value <= 0
    ? null
    : Math.floor(value);

function recordedAtMsFromUnknown(value: unknown): number | null {
  if (typeof value !== "object" || value === null) return null;
  if (!("recordedAt" in value)) return null;
  const recordedAt = value.recordedAt;
  if (typeof recordedAt !== "string") return null;
  const ms = Date.parse(recordedAt);
  return Number.isFinite(ms) ? ms : null;
}

function readJournalProgress(runDir: string): JournalProgress {
  let plannedTotal: number | null = null;
  try {
    const raw: unknown = JSON.parse(
      fs.readFileSync(join(runDir, "manifest.json"), "utf8"),
    );
    if (typeof raw === "object" && raw !== null && "plannedTotal" in raw) {
      plannedTotal = plannedTotalFromUnknown(raw.plannedTotal);
    }
  } catch {
    // manifest optional until the child opens the journal
  }

  const file = join(runDir, "scores.ndjson");
  if (!fs.existsSync(file)) {
    return { scoredCount: 0, plannedTotal, firstScoredAt: null };
  }
  const text = fs.readFileSync(file, "utf8");
  let scoredCount = 0;
  let firstScoredAt: number | null = null;
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    scoredCount += 1;
    if (firstScoredAt == null) {
      try {
        const parsed: unknown = JSON.parse(trimmed);
        firstScoredAt = recordedAtMsFromUnknown(parsed);
      } catch {
        // skip corrupt first line for timestamp; count still stands
      }
    }
  }
  return { scoredCount, plannedTotal, firstScoredAt };
}

function applyJournalProgress(entry: RunnerEntry): void {
  const progress = readJournalProgress(entry.runDir);
  entry.scoredCount = progress.scoredCount;
  entry.plannedTotal = progress.plannedTotal;
  entry.firstScoredAt = progress.firstScoredAt;
}

const journalFields = (runDir: string) => {
  const progress = readJournalProgress(runDir);
  return {
    scoredCount: progress.scoredCount,
    plannedTotal: progress.plannedTotal,
    firstScoredAt: progress.firstScoredAt,
  };
};

function isPidAlive(pid: number | null | undefined): boolean {
  if (pid == null || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function readHeartbeatMtime(runDir: string): number | null {
  try {
    return fs.statSync(join(runDir, "heartbeat")).mtimeMs;
  } catch {
    return null;
  }
}

function tailLogFile(entry: RunnerEntry): void {
  try {
    if (!fs.existsSync(entry.logPath)) return;
    const size = fs.statSync(entry.logPath).size;
    if (size <= entry.logOffset) return;
    const length = size - entry.logOffset;
    const buf = Buffer.alloc(length);
    const fd = fs.openSync(entry.logPath, "r");
    try {
      fs.readSync(fd, buf, 0, length, entry.logOffset);
    } finally {
      fs.closeSync(fd);
    }
    entry.logOffset = size;
    appendLog(entry, buf.toString("utf8"));
    applyJournalProgress(entry);
    void new EvalJobRepository().heartbeat(entry.id);
  } catch {
    // best-effort tail
  }
}

function startLogPoll(entry: RunnerEntry): void {
  if (entry.pollTimer) return;
  entry.pollTimer = setInterval(() => {
    if (entry.status !== "running") {
      stopLogPoll(entry);
      return;
    }
    tailLogFile(entry);
  }, LOG_POLL_MS);
}

function stopLogPoll(entry: RunnerEntry): void {
  if (entry.pollTimer) {
    clearInterval(entry.pollTimer);
    entry.pollTimer = null;
  }
}

const toSnapshot = (entry: RunnerEntry): EvalRunnerSnapshot => ({
  id: entry.id,
  suite: entry.suite,
  targetEnv: entry.targetEnv,
  status: entry.status,
  startedAt: entry.startedAt,
  finishedAt: entry.finishedAt,
  exitCode: entry.exitCode,
  errorMessage: entry.errorMessage,
  logLines: [...entry.logLines],
  scoredCount: entry.scoredCount,
  plannedTotal: entry.plannedTotal,
  firstScoredAt: entry.firstScoredAt,
  provenanceRunId: entry.provenanceRunId,
  runDir: entry.runDir,
});

const suiteRunsBase = (repoRoot: string, suite: EvalSuite): string =>
  suite === "longmemeval"
    ? join(repoRoot, "packages/e2e/eval/longmemeval/runs")
    : join(repoRoot, "packages/e2e/eval/hotpot/runs");

function loadLogTailFromFile(logPath: string): string[] {
  if (!fs.existsSync(logPath)) return [];
  const text = fs.readFileSync(logPath, "utf8");
  return text
    .split(/\r?\n/)
    .filter((line) => line.length > 0)
    .slice(-LOG_RING_MAX);
}

async function walkForEvalRepoRoot(startDir: string): Promise<string | null> {
  let dir = resolve(startDir);
  for (let i = 0; i < 10; i++) {
    const pkgPath = `${dir}/package.json`;
    const file = Bun.file(pkgPath);
    if (await file.exists()) {
      try {
        const pkg = (await file.json()) as {
          scripts?: Record<string, string>;
        };
        if (pkg.scripts?.["eval:hotpot"]) return dir;
      } catch {
        // keep walking
      }
    }
    const parent = resolve(dir, "..");
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

/**
 * Walk up from this file until we find a package.json that defines
 * `eval:hotpot` (the monorepo root). Returns null in slim prod images.
 * Also tries `process.cwd()` when the module dir is a Vite bundle path.
 */
export async function resolveEvalRepoRoot(
  startDir?: string,
): Promise<string | null> {
  const starts = startDir ? [startDir] : [evalRunnerModuleDir(), process.cwd()];
  for (const start of starts) {
    const found = await walkForEvalRepoRoot(start);
    if (found) return found;
  }
  return null;
}

export async function resolveDatabaseUrl(): Promise<string | undefined> {
  const settingsResult = await new SettingsLoader().load();
  return isOk(settingsResult)
    ? settingsResult.value.databaseUrl
    : process.env.DATABASE_URL;
}

export async function collectTargetEnvWarnings(
  targetEnv: EvalTargetEnv,
): Promise<string[]> {
  const databaseUrl = await resolveDatabaseUrl();
  if (!databaseUrl) return [];
  const endpoint = parseDbEndpoint(databaseUrl);
  return !endpoint ? [] : targetEnvAlignmentWarnings(targetEnv, endpoint);
}

export type EvalCapability = {
  available: boolean;
  repoRoot: string | null;
  dbEndpoint: DbEndpoint | null;
  dbEndpointLabel: string | null;
  /** Vendored `longmemeval-subset-s.json` present under the monorepo root. */
  longmemevalSAvailable: boolean;
};

export async function getEvalCapability(): Promise<EvalCapability> {
  const repoRoot = await resolveEvalRepoRoot();
  const databaseUrl = await resolveDatabaseUrl();
  const dbEndpoint = databaseUrl ? parseDbEndpoint(databaseUrl) : null;
  const sPath = repoRoot ? join(repoRoot, longmemevalSubsetRelPath("s")) : null;
  return {
    available: repoRoot != null,
    repoRoot,
    dbEndpoint,
    dbEndpointLabel: dbEndpoint ? formatDbEndpoint(dbEndpoint) : null,
    longmemevalSAvailable: sPath != null && (await Bun.file(sPath).exists()),
  };
}

export type StartEvalOutcome =
  | { kind: "started"; run: EvalRunnerSnapshot }
  | { kind: "already-running"; run: EvalRunnerSnapshot }
  | { kind: "unavailable"; error: string }
  | { kind: "refused"; error: string; targetEnvWarnings?: string[] };

export type StartEvalInput = EvalLaunchOptions & {
  confirmProd?: boolean;
};

async function refuseIfUnsafe(
  input: StartEvalInput,
  targetEnv: EvalTargetEnv,
  repoRoot: string,
): Promise<StartEvalOutcome | null> {
  if (targetEnv === "prod" && !input.confirmProd) {
    return {
      kind: "refused",
      error:
        "targetEnv=prod requires an explicit confirm — DATABASE_URL must already point at prod (the label does not switch databases).",
    };
  }
  const targetEnvWarnings = await collectTargetEnvWarnings(targetEnv);
  if (targetEnvWarnings.length > 0 && !input.forceTargetEnv) {
    const databaseUrl = await resolveDatabaseUrl();
    const endpoint = parseDbEndpoint(databaseUrl ?? "");
    const where = endpoint
      ? formatDbEndpoint(endpoint)
      : "unparsed DATABASE_URL";
    return {
      kind: "refused",
      targetEnvWarnings,
      error: [
        `Refusing to run: targetEnv=${targetEnv} disagrees with DATABASE_URL (${where}).`,
        "Fix the connection string or the label — or check force targetEnv.",
        ...targetEnvWarnings.map((w) => `  - ${w}`),
      ].join("\n"),
    };
  }
  if (input.suite === "longmemeval") {
    const gate = preflightLongmemevalLaunch({
      variant: input.longmemevalVariant,
      arm: input.longmemevalArm,
    });
    if (!gate.ok) {
      return {
        kind: "refused",
        error: [
          "Refusing longmemeval launch — validity gate:",
          ...gate.violations.map((v) => `  - ${v}`),
        ].join("\n"),
      };
    }
    const subsetPath = join(repoRoot, longmemevalSubsetRelPath(gate.variant));
    if (!(await Bun.file(subsetPath).exists())) {
      return {
        kind: "refused",
        error: `No vendored '${gate.variant}' subset at ${subsetPath}. Build it with: bun run eval:longmemeval:vendor ${gate.variant}`,
      };
    }
  }
  return null;
}

function buildTerminalPayload(entry: RunnerEntry): EvalTerminalPayload {
  const outcome = entry.status === "canceled" ? "canceled" : "failed";
  const durationMs =
    entry.finishedAt != null ? entry.finishedAt - entry.startedAt : null;
  const logTail = entry.logLines.slice(-LOG_TAIL_PERSIST_MAX);
  const dbEndpoint = parseDbEndpoint(process.env.DATABASE_URL ?? "");
  return {
    kind: "eval-terminal",
    outcome,
    exitCode: entry.exitCode,
    errorMessage: entry.errorMessage,
    logTail,
    durationMs: durationMs != null && durationMs >= 0 ? durationMs : null,
    ...(dbEndpoint ? { dbEndpoint } : {}),
  };
}

/**
 * Persist failed/canceled runs so `/evals/$runId` survives the live-ring TTL.
 * Success rows are written by the child via `recordEvalRunBestEffort` with the
 * same UUID — do not insert here on exit 0.
 */
async function persistTerminalEvalRun(entry: RunnerEntry): Promise<void> {
  if (entry.status !== "failed" && entry.status !== "canceled") return;
  const inserted = await new EvalRunRepository().insert({
    id: entry.id,
    suite: entry.suite,
    targetEnv: entry.targetEnv,
    runId: entry.provenanceRunId,
    gitSha: null,
    workspaceTag: process.env.HOTPOT_WORKSPACE_TAG ?? null,
    payload: buildTerminalPayload(entry),
  });
  if (isErr(inserted)) {
    logger.error(
      { id: entry.id, err: inserted.error.message },
      "eval-runner.persist-terminal-failed",
    );
    return;
  }
  logger.info(
    { id: entry.id, outcome: entry.status },
    "eval-runner.persist-terminal",
  );
}

async function markJobTerminal(
  entry: RunnerEntry,
  status: "succeeded" | "failed" | "canceled",
): Promise<void> {
  const marked = await new EvalJobRepository().markTerminal({
    id: entry.id,
    status,
    exitCode: entry.exitCode,
    errorMessage: entry.errorMessage,
    finishedAt: entry.finishedAt ? new Date(entry.finishedAt) : new Date(),
  });
  if (isErr(marked)) {
    logger.error(
      { id: entry.id, err: marked.error.message },
      "eval-runner.mark-job-terminal-failed",
    );
  }
}

function closeLogFd(entry: RunnerEntry): void {
  if (entry.logFd == null) return;
  try {
    fs.closeSync(entry.logFd);
  } catch {
    // already closed
  }
  entry.logFd = null;
}

function spawnEvalProcess(
  entry: RunnerEntry,
  repoRoot: string,
  script: string,
  envOverlay: Record<string, string>,
): void {
  fs.mkdirSync(entry.runDir, { recursive: true });
  if (!fs.existsSync(entry.logPath)) {
    fs.writeFileSync(entry.logPath, "");
  }
  const logFd = fs.openSync(entry.logPath, "a");
  entry.logFd = logFd;
  entry.logOffset = fs.statSync(entry.logPath).size;

  const proc = Bun.spawn(["bun", "run", script], {
    cwd: repoRoot,
    env: { ...process.env, ...envOverlay },
    stdout: logFd,
    stderr: logFd,
  });
  entry.proc = proc;
  const id = entry.id;
  void new EvalJobRepository().setPid(id, proc.pid);
  startLogPoll(entry);

  entry.promise = (async () => {
    const exitCode = await proc.exited;
    stopLogPoll(entry);
    tailLogFile(entry);
    closeLogFd(entry);
    entry.exitCode = exitCode;
    entry.finishedAt = Date.now();
    applyJournalProgress(entry);
    if (entry.cancelRequested) {
      appendLog(entry, `canceled (exit ${exitCode})`);
      entry.status = "canceled";
      await persistTerminalEvalRun(entry);
      await markJobTerminal(entry, "canceled");
      logger.info({ id, exitCode }, "eval-runner.canceled");
      return;
    }
    if (exitCode === 0) {
      entry.status = "succeeded";
      appendLog(entry, "done");
      await markJobTerminal(entry, "succeeded");
      logger.info({ id, suite: entry.suite }, "eval-runner.done");
      return;
    }
    entry.errorMessage = `${script} exited ${exitCode}`;
    appendLog(entry, entry.errorMessage);
    const failed = { ...entry, status: "failed" as const };
    await persistTerminalEvalRun(failed);
    entry.status = "failed";
    await markJobTerminal(entry, "failed");
    logger.error({ id, suite: entry.suite, exitCode }, "eval-runner.failed");
  })().finally(() => {
    stopLogPoll(entry);
    closeLogFd(entry);
    if (active?.id === id) active = null;
    recent.set(id, entry);
  });
}

function rehydrateFromJob(job: EvalJob): RunnerEntry {
  const logPath = join(job.runDir, "run.log");
  const logLines = loadLogTailFromFile(logPath);
  const entry: RunnerEntry = {
    id: job.id,
    suite: job.suite,
    targetEnv: job.targetEnv,
    status: "running",
    startedAt: job.startedAt.getTime(),
    finishedAt: null,
    exitCode: null,
    errorMessage: null,
    logLines,
    proc: null,
    promise: Promise.resolve(),
    cancelRequested: false,
    runDir: job.runDir,
    provenanceRunId: job.provenanceRunId,
    logPath,
    logOffset: fs.existsSync(logPath) ? fs.statSync(logPath).size : 0,
    logFd: null,
    pollTimer: null,
    ...journalFields(job.runDir),
  };
  // Detached child — poll file only; we don't own the Bun.spawn handle.
  startLogPoll(entry);
  entry.promise = (async () => {
    while (entry.status === "running") {
      if (!isPidAlive(job.pid)) {
        stopLogPoll(entry);
        tailLogFile(entry);
        entry.finishedAt = Date.now();
        entry.exitCode = null;
        entry.errorMessage = "Eval process exited while dashboard was down";
        entry.status = "failed";
        await persistTerminalEvalRun(entry);
        await markJobTerminal(entry, "failed");
        break;
      }
      await Bun.sleep(2000);
      tailLogFile(entry);
      const jobRow = await new EvalJobRepository().getById(entry.id);
      if (isOk(jobRow) && jobRow.value && jobRow.value.status !== "running") {
        stopLogPoll(entry);
        entry.status = jobRow.value.status;
        entry.exitCode = jobRow.value.exitCode;
        entry.errorMessage = jobRow.value.errorMessage;
        entry.finishedAt = jobRow.value.finishedAt?.getTime() ?? Date.now();
        break;
      }
    }
  })().finally(() => {
    stopLogPoll(entry);
    if (active?.id === entry.id) active = null;
    recent.set(entry.id, entry);
  });
  return entry;
}

async function failOrphanJob(job: EvalJob, now: number): Promise<void> {
  const logPath = join(job.runDir, "run.log");
  const entry: RunnerEntry = {
    id: job.id,
    suite: job.suite,
    targetEnv: job.targetEnv,
    status: "failed",
    startedAt: job.startedAt.getTime(),
    finishedAt: now,
    exitCode: null,
    errorMessage: "Eval job orphaned (process gone, heartbeat stale)",
    logLines: loadLogTailFromFile(logPath),
    proc: null,
    promise: Promise.resolve(),
    cancelRequested: false,
    runDir: job.runDir,
    provenanceRunId: job.provenanceRunId,
    logPath,
    logOffset: 0,
    logFd: null,
    pollTimer: null,
    ...journalFields(job.runDir),
  };
  await persistTerminalEvalRun(entry);
  await markJobTerminal(entry, "failed");
  recent.set(entry.id, entry);
  logger.warn({ id: job.id }, "eval-runner.orphan-failed");
}

async function reconcileOneJob(job: EvalJob, now: number): Promise<void> {
  if (active?.id === job.id || recent.get(job.id)?.status === "running") return;
  const heartbeat = readHeartbeatMtime(job.runDir) ?? job.updatedAt.getTime();
  const stale = now - heartbeat > ORPHAN_STALE_MS;
  const alive = isPidAlive(job.pid);
  if (alive) {
    const entry = rehydrateFromJob(job);
    active = entry;
    recent.set(entry.id, entry);
    logger.info(
      { id: job.id, pid: job.pid, runDir: job.runDir },
      "eval-runner.reattach",
    );
    return;
  }
  // Just inserted, spawn not yet reflected — skip one cycle.
  if (!stale && job.pid == null) return;
  if (!alive && stale) await failOrphanJob(job, now);
}

/**
 * Mark orphaned `eval_jobs` failed, or rehydrate a still-alive child into the
 * in-memory live ring after dashboard restart.
 */
export async function reconcileEvalJobs(): Promise<void> {
  if (reconcilePromise) return reconcilePromise;
  reconcilePromise = (async () => {
    const listed = await new EvalJobRepository().listRunning();
    if (isErr(listed)) {
      logger.warn(
        { err: listed.error.message },
        "eval-runner.reconcile-list-failed",
      );
      return;
    }
    const now = Date.now();
    for (const job of listed.value) await reconcileOneJob(job, now);
  })().finally(() => {
    reconcilePromise = null;
  });
  return reconcilePromise;
}

type PreparedEvalSpawn = {
  id: string;
  provenanceRunId: string;
  runDir: string;
  script: string;
  envOverlay: Record<string, string>;
  entry: RunnerEntry;
};

function prepareEvalSpawn(
  input: StartEvalInput,
  targetEnv: EvalTargetEnv,
  repoRoot: string,
): PreparedEvalSpawn {
  const id = input.evalRowId ?? crypto.randomUUID();
  const provenanceRunId =
    input.resumeRunId ?? input.provenanceRunId ?? formatRunId(new Date());
  const runDir =
    input.evalRunDir ??
    join(suiteRunsBase(repoRoot, input.suite), provenanceRunId);
  fs.mkdirSync(runDir, { recursive: true });
  const envOverlay = {
    ...buildEvalEnv(
      {
        ...input,
        resumeRunId: input.resumeRunId,
        provenanceRunId,
        evalRunDir: runDir,
        evalRowId: id,
      },
      targetEnv,
    ),
    [RENKONOS_EVAL_ROW_ID_ENV]: id,
    [EVAL_RUN_DIR_ENV]: runDir,
    [EVAL_PROVENANCE_RUN_ID_ENV]: provenanceRunId,
  };
  const entry: RunnerEntry = {
    id,
    suite: input.suite,
    targetEnv,
    status: "running",
    startedAt: Date.now(),
    finishedAt: null,
    exitCode: null,
    errorMessage: null,
    logLines: [],
    proc: null,
    promise: Promise.resolve(),
    cancelRequested: false,
    runDir,
    provenanceRunId,
    logPath: join(runDir, "run.log"),
    logOffset: 0,
    logFd: null,
    pollTimer: null,
    ...journalFields(runDir),
  };
  return {
    id,
    provenanceRunId,
    runDir,
    script: evalSuiteScript(input.suite),
    envOverlay,
    entry,
  };
}

function logEvalSpawnBanner(
  entry: RunnerEntry,
  repoRoot: string,
  script: string,
  envOverlay: Record<string, string>,
  targetEnvWarnings: string[],
  forceTargetEnv: boolean | undefined,
): void {
  appendLog(entry, `$ bun run ${script} (cwd=${repoRoot})`);
  appendLog(entry, `runDir=${entry.runDir}`);
  for (const [k, v] of Object.entries(envOverlay)) {
    appendLog(entry, `env ${k}=${v}`);
  }
  if (targetEnvWarnings.length > 0 && forceTargetEnv) {
    for (const w of targetEnvWarnings) {
      appendLog(entry, `⚠ forced past targetEnv guard: ${w}`);
    }
  }
}

async function insertEvalJobRow(
  prepared: PreparedEvalSpawn,
  suite: EvalSuite,
  targetEnv: EvalTargetEnv,
): Promise<StartEvalOutcome | null> {
  const inserted = await new EvalJobRepository().insert({
    id: prepared.id,
    suite,
    targetEnv,
    runDir: prepared.runDir,
    provenanceRunId: prepared.provenanceRunId,
    startedAt: new Date(prepared.entry.startedAt),
  });
  return !isErr(inserted)
    ? null
    : {
        kind: "unavailable",
        error: `Failed to insert eval_jobs row: ${inserted.error.message}`,
      };
}

export async function startEvalChild(
  input: StartEvalInput,
): Promise<StartEvalOutcome> {
  await reconcileEvalJobs();
  pruneTerminal();
  if (active?.status === "running") {
    return { kind: "already-running", run: toSnapshot(active) };
  }

  const repoRoot = await resolveEvalRepoRoot();
  if (!repoRoot) {
    return {
      kind: "unavailable",
      error:
        "Eval scripts aren't available in this deploy (monorepo root not found). Run via `bun cli eval` on a checkout.",
    };
  }

  const targetEnv = input.targetEnv ?? "dev";
  const refused = await refuseIfUnsafe(input, targetEnv, repoRoot);
  if (refused) return refused;

  const targetEnvWarnings = await collectTargetEnvWarnings(targetEnv);
  const prepared = prepareEvalSpawn(input, targetEnv, repoRoot);
  const insertFailed = await insertEvalJobRow(prepared, input.suite, targetEnv);
  if (insertFailed) return insertFailed;

  logEvalSpawnBanner(
    prepared.entry,
    repoRoot,
    prepared.script,
    prepared.envOverlay,
    targetEnvWarnings,
    input.forceTargetEnv,
  );
  logger.info(
    {
      id: prepared.id,
      suite: input.suite,
      targetEnv,
      script: prepared.script,
      runDir: prepared.runDir,
      provenanceRunId: prepared.provenanceRunId,
    },
    "eval-runner.start",
  );
  spawnEvalProcess(
    prepared.entry,
    repoRoot,
    prepared.script,
    prepared.envOverlay,
  );
  active = prepared.entry;
  recent.set(prepared.id, prepared.entry);
  return { kind: "started", run: toSnapshot(prepared.entry) };
}

export async function getEvalChildProgress(
  id?: string,
): Promise<EvalRunnerSnapshot | null> {
  await reconcileEvalJobs();
  pruneTerminal();
  if (id) {
    const entry = recent.get(id) ?? (active?.id === id ? active : null);
    if (entry) {
      if (entry.status === "running") tailLogFile(entry);
      return toSnapshot(entry);
    }
    const job = await new EvalJobRepository().getById(id);
    if (isOk(job) && job.value) {
      const row = job.value;
      return {
        id: row.id,
        suite: row.suite,
        targetEnv: row.targetEnv,
        status: row.status,
        startedAt: row.startedAt.getTime(),
        finishedAt: row.finishedAt?.getTime() ?? null,
        exitCode: row.exitCode,
        errorMessage: row.errorMessage,
        logLines: loadLogTailFromFile(join(row.runDir, "run.log")),
        ...journalFields(row.runDir),
        provenanceRunId: row.provenanceRunId,
        runDir: row.runDir,
      };
    }
    return null;
  }
  if (active) {
    if (active.status === "running") tailLogFile(active);
    return toSnapshot(active);
  }
  let newest: RunnerEntry | null = null;
  for (const entry of recent.values()) {
    if (!newest || entry.startedAt > newest.startedAt) newest = entry;
  }
  return newest ? toSnapshot(newest) : null;
}

export type CancelEvalOutcome =
  | { kind: "canceled"; run: EvalRunnerSnapshot }
  | { kind: "not-running" };

export async function cancelEvalChild(id?: string): Promise<CancelEvalOutcome> {
  await reconcileEvalJobs();
  const entry =
    (id ? recent.get(id) : null) ??
    (active && (!id || active.id === id) ? active : null);
  if (entry?.status !== "running") {
    return { kind: "not-running" };
  }
  entry.cancelRequested = true;
  entry.errorMessage = "Canceled by user";
  appendLog(entry, "cancel requested…");
  try {
    entry.proc?.kill();
  } catch {
    // already exited / reattached without handle
  }
  // Reattached orphan: kill by job pid if we have no spawn handle.
  if (!entry.proc) {
    const job = await new EvalJobRepository().getById(entry.id);
    if (isOk(job) && job.value?.pid != null) {
      try {
        process.kill(job.value.pid, "SIGTERM");
      } catch {
        // gone
      }
    }
  }
  await entry.promise.catch(() => undefined);
  entry.finishedAt = entry.finishedAt ?? Date.now();
  logger.info({ id: entry.id }, "eval-runner.cancel");
  return { kind: "canceled", run: toSnapshot(entry) };
}
