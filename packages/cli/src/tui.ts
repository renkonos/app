import { join } from "node:path";
import * as p from "@clack/prompts";
import type {
  ArmComparison,
  EvalRun,
  EvalTargetEnv,
  LlmModel,
  LongMemEvalArm,
  LongMemEvalVariant,
  MetricDelta,
} from "@renkonos/core";
import {
  compareHotpotAnswerRuns,
  compareHotpotRuns,
  compareLongmemevalRuns,
  describeHotpotAnswerMismatches,
  describeHotpotRunMismatches,
  describeLongmemevalMismatches,
  LongMemEvalArmSchema,
  LongMemEvalVariantSchema,
  longmemevalSubsetRelPath,
  preflightLongmemevalLaunch,
} from "@renkonos/core";
import {
  DEFAULT_CHECKOUT,
  type DeployAction,
  deployCommand,
  findComposeFileCandidates,
} from "./commands/deploy.ts";
import { doctorCommand } from "./commands/doctor.ts";
import {
  collectTargetEnvWarnings,
  type EvalSuite,
  evalCommand,
} from "./commands/eval.ts";
import {
  evalHistoryCommand,
  formatRunLabel,
  RECORDED_EVAL_SUITES,
  type RecordedEvalSuite,
} from "./commands/eval-history.ts";
import {
  type EvalPreset,
  loadEvalPresets,
  saveEvalPreset,
} from "./commands/eval-presets.ts";
import { initCommand } from "./commands/init.ts";
import { loadModelCatalog } from "./commands/model-catalog.ts";
import { hasEvalHarness } from "./commands/stack.ts";
import { type TestTier, testCommand } from "./commands/test.ts";
import { traceCommand } from "./commands/trace.ts";
import { bold, dim, green, red, repoRoot } from "./lib.ts";

type LongmemevalLaunchKnobs = {
  longmemevalVariant: LongMemEvalVariant;
  longmemevalArm?: LongMemEvalArm;
};

type EvalProvider = "ollama" | "openrouter";
type ProviderModelChoice = { provider: EvalProvider; model: string };
type EvalProviderConfig = {
  embedding: ProviderModelChoice;
  extraction: ProviderModelChoice;
};

function cancelled(): void {
  p.cancel("Cancelled.");
}

async function runDoctorInteractive(): Promise<void> {
  const spinner = p.spinner();
  spinner.start("Running doctor checks");
  const report = await doctorCommand({});
  spinner.stop(report.ok ? "Environment looks healthy" : "Issues found");
  for (const check of report.checks) {
    const lines = [
      `${check.name}: ${check.message}`,
      ...(check.hint ? [`  why: ${check.hint}`] : []),
      ...(check.fix ?? []).map((step) => `  fix: ${step}`),
    ];
    p.log[DOCTOR_LOG_LEVEL[check.status]](lines.join("\n"));
  }
}

const DOCTOR_LOG_LEVEL = {
  pass: "success",
  warn: "warn",
  skip: "info",
  fail: "error",
} as const;

/** Resolves to the compose file, `undefined` if the user cancelled or left it blank. */
async function promptComposeFile(
  checkout: string,
): Promise<string | undefined> {
  const candidates = findComposeFileCandidates(checkout);
  const composeFile =
    candidates.length > 0
      ? await p.select({
          message: "PROD_COMPOSE_FILE (required — no silent default)",
          options: [
            ...candidates.map((name) => ({ value: name, label: name })),
            { value: "__other__", label: "Other (type a path)" },
          ],
        })
      : await p.text({
          message: "PROD_COMPOSE_FILE (required — no silent default)",
          placeholder: "iac/docker-compose.prod-gpu.yml",
        });
  if (p.isCancel(composeFile) || !composeFile) return undefined;
  if (composeFile !== "__other__") return composeFile;

  const typed = await p.text({
    message: "PROD_COMPOSE_FILE",
    placeholder: "iac/docker-compose.prod-gpu.yml",
  });
  return p.isCancel(typed) || !typed ? undefined : typed;
}

async function runDeployInteractive(): Promise<void> {
  const action = await p.select({
    message: "Which deploy action?",
    options: [
      {
        value: "deploy",
        label: "deploy — build + migrate + recreate app services",
      },
      { value: "status", label: "status" },
      { value: "logs", label: "logs" },
      { value: "up", label: "up" },
      { value: "down", label: "down (destructive — stops Postgres too)" },
      { value: "build", label: "build" },
      { value: "backup", label: "backup" },
      { value: "push", label: "push" },
      {
        value: "restore-check",
        label: "restore-check — restore dump into throwaway container",
      },
      {
        value: "prune",
        label: "prune — dangling images + Dagger cache",
      },
    ],
  });
  if (p.isCancel(action)) return cancelled();

  const checkout = await p.text({
    message: "Checkout path",
    placeholder: DEFAULT_CHECKOUT,
    initialValue: DEFAULT_CHECKOUT,
  });
  if (p.isCancel(checkout)) return cancelled();

  const composeFile = await promptComposeFile(checkout);
  if (!composeFile) {
    p.log.error("A compose file is required.");
    return;
  }

  let yes = false;
  if (action === "down") {
    const confirmed = await p.confirm({
      message: "This stops the whole stack, including Postgres. Continue?",
      initialValue: false,
    });
    if (p.isCancel(confirmed) || !confirmed) return cancelled();
    yes = true;
  }

  const spinner = p.spinner();
  spinner.start(`Running ${action}`);
  const report = await deployCommand({
    action: action as DeployAction,
    checkout,
    composeFile,
    yes,
  });
  spinner.stop(report.ok ? "Done" : "Failed");
  if (!report.ok && report.error) p.log.error(report.error);
}

async function runTestInteractive(): Promise<void> {
  const tier = await p.select({
    message: "Which tier?",
    options: [
      { value: "unit", label: "unit — no deps" },
      { value: "integration", label: "integration — needs Postgres" },
      { value: "smoke", label: "smoke — needs Ollama (slow)" },
      { value: "e2e", label: "e2e — needs Postgres + graph/MCP" },
      { value: "all", label: "all — every tier in sequence" },
    ],
  });
  if (p.isCancel(tier)) return cancelled();

  const spinner = p.spinner();
  spinner.start(`Running test:${tier}`);
  const report = await testCommand({ tier: tier as TestTier });
  spinner.stop(report.ok ? "Passed" : "Failed");
  if (!report.ok && report.error) p.log.error(report.error);
}

const EVAL_PROVIDER_OPTIONS: { value: EvalProvider; label: string }[] = [
  { value: "ollama", label: "ollama" },
  { value: "openrouter", label: "openrouter" },
];

const EMBEDDING_DEFAULTS: ProviderModelChoice = {
  provider: "ollama",
  model: "bge-m3:latest",
};
const EXTRACTION_DEFAULTS: ProviderModelChoice = {
  provider: "ollama",
  model: "qwen3.6:35b-a3b-mtp-q4_K_M",
};

/**
 * Prompts provider then model for one category, model list scoped to
 * whichever provider was just picked. Falls back to the static provider
 * list + free-text model entry when the catalog has nothing for it (offline
 * Postgres, or a provider the catalog hasn't discovered yet) instead of
 * blocking the eval on a catalog read.
 */
async function pickProviderAndModel(
  label: string,
  catalogModels: LlmModel[],
  defaults: ProviderModelChoice,
): Promise<ProviderModelChoice | undefined> {
  const provider = await p.select({
    message: `${label} provider`,
    options: EVAL_PROVIDER_OPTIONS,
    initialValue: defaults.provider,
  });
  if (p.isCancel(provider)) return undefined;

  const modelsForProvider = catalogModels.filter(
    (m) => m.provider === provider,
  );
  const modelChoice = await p.select({
    message: `${label} model`,
    options: [
      ...modelsForProvider.map((m) => ({
        value: m.modelId,
        label: m.isDefault ? `${m.modelId} (catalog default)` : m.modelId,
        hint: m.embeddingDim ? `${m.embeddingDim}-dim` : undefined,
      })),
      { value: "__other__", label: "Other (type manually)" },
    ],
    initialValue: modelsForProvider.some((m) => m.modelId === defaults.model)
      ? defaults.model
      : "__other__",
  });
  if (p.isCancel(modelChoice)) return undefined;
  if (modelChoice !== "__other__") {
    return { provider, model: modelChoice };
  }

  const typed = await p.text({
    message: `${label} model id`,
    placeholder: defaults.model,
    initialValue: defaults.model,
  });
  return p.isCancel(typed) || !typed ? undefined : { provider, model: typed };
}

function formatPresetHint(preset: EvalPreset): string {
  const concurrency =
    preset.concurrency != null ? ` · c=${preset.concurrency}` : "";
  return `${preset.embeddingProvider}/${preset.embeddingModel} · ${preset.extractionProvider}/${preset.extractionModel}${concurrency}`;
}

/** Walks provider + model for both categories (preset save happens after concurrency). */
async function configureEvalProvidersManually(): Promise<
  EvalProviderConfig | undefined
> {
  const spinner = p.spinner();
  spinner.start("Loading known models from the catalog");
  const catalog = await loadModelCatalog();
  spinner.stop(
    catalog.ok
      ? "Catalog loaded"
      : "Catalog unavailable — falling back to manual entry",
  );
  if (!catalog.ok) {
    p.log.warn(catalog.error ?? "Could not read the model catalog.");
  }

  const embedding = await pickProviderAndModel(
    "Embedding",
    catalog.embedding,
    EMBEDDING_DEFAULTS,
  );
  if (!embedding) return undefined;
  if (embedding.provider === "openrouter") {
    p.log.warn(
      "OpenRouter has no bge-m3:latest; its id there is baai/bge-m3. With an id that it does not serve, the vector arm scores 0% (renkonos-eval/SKILL.md).",
    );
  }

  const extraction = await pickProviderAndModel(
    "Extraction",
    catalog.completion,
    EXTRACTION_DEFAULTS,
  );
  return !extraction ? undefined : { embedding, extraction };
}

async function promptConcurrency(initial: number): Promise<number | undefined> {
  const typed = await p.text({
    message: "HOTPOT_CONCURRENCY",
    initialValue: String(initial),
    placeholder: "2",
    validate: (value) => {
      const n = Number(value);
      if (!Number.isInteger(n) || n < 1) return "Must be a positive integer";
    },
  });
  return p.isCancel(typed) || !typed ? undefined : Number(typed);
}

async function offerSavePreset(
  config: EvalProviderConfig,
  concurrency: number,
): Promise<void> {
  const save = await p.confirm({
    message: "Save this configuration as a preset?",
    initialValue: false,
  });
  if (p.isCancel(save) || !save) return;
  const name = await p.text({ message: "Preset name" });
  if (p.isCancel(name) || !name) return;
  await saveEvalPreset({
    name,
    embeddingProvider: config.embedding.provider,
    embeddingModel: config.embedding.model,
    extractionProvider: config.extraction.provider,
    extractionModel: config.extraction.model,
    concurrency,
  });
  p.log.success(`Saved preset "${name}".`);
}

const EVAL_SUITE_OPTIONS: { value: EvalSuite; label: string }[] = [
  { value: "hotpot", label: "hotpot — full per-arm retrieval breakdown" },
  {
    value: "hotpot-hybrid",
    label: "hotpot-hybrid — hybrid/fusion retrieval only",
  },
  {
    value: "hotpot-answers",
    label: "hotpot-answers — answer generation (QA end-to-end)",
  },
  { value: "hotpot-report", label: "hotpot-report — render markdown report" },
  {
    value: "hotpot-compare-embed",
    label: "hotpot-compare-embed — A/B two embedding models",
  },
  { value: "longmemeval", label: "longmemeval — long-term memory eval" },
  { value: "smoke", label: "smoke — legacy corpus smoke" },
  { value: "legacy", label: "legacy — legacy corpus eval" },
];

type ResolvedEvalConfig = {
  config: EvalProviderConfig;
  concurrencyDefault: number;
  manual: boolean;
};

async function resolveEvalProviderConfig(): Promise<
  ResolvedEvalConfig | undefined
> {
  const presets = await loadEvalPresets();
  const presetChoice =
    presets.length > 0
      ? await p.select({
          message: "Provider/model configuration",
          options: [
            ...presets.map((preset) => ({
              value: preset.name,
              label: preset.name,
              hint: formatPresetHint(preset),
            })),
            { value: "__manual__", label: "Configure manually" },
          ],
        })
      : "__manual__";
  if (p.isCancel(presetChoice)) return undefined;

  if (presetChoice !== "__manual__") {
    const preset = presets.find((pr) => pr.name === presetChoice);
    return !preset
      ? undefined
      : {
          config: {
            embedding: {
              provider: preset.embeddingProvider,
              model: preset.embeddingModel,
            },
            extraction: {
              provider: preset.extractionProvider,
              model: preset.extractionModel,
            },
          },
          concurrencyDefault: preset.concurrency ?? 2,
          manual: false,
        };
  }

  const configured = await configureEvalProvidersManually();
  return !configured
    ? undefined
    : { config: configured, concurrencyDefault: 2, manual: true };
}

async function offerPostEvalCompare(suite: EvalSuite): Promise<void> {
  if (!(RECORDED_EVAL_SUITES as readonly string[]).includes(suite)) return;
  const compare = await p.confirm({
    message: "Compare this run against a prior recorded run?",
    initialValue: true,
  });
  if (!p.isCancel(compare) && compare) {
    await runEvalHistoryInteractive(suite as RecordedEvalSuite);
  }
}

async function ensureLongmemevalSubset(
  variant: LongMemEvalVariant,
): Promise<boolean> {
  if (variant === "oracle") return true;
  const subsetPath = join(repoRoot, longmemevalSubsetRelPath(variant));
  if (await Bun.file(subsetPath).exists()) return true;
  p.log.error(
    `No vendored '${variant}' subset at ${subsetPath}. Build it with: bun run eval:longmemeval:vendor ${variant}`,
  );
  return false;
}

/**
 * LongMemEval subset/arm prompts. Returns knobs, `undefined` for non-LME
 * suites, or `"cancelled"` when the user aborts / a subset is missing.
 */
async function promptLongmemevalLaunch(
  suite: EvalSuite,
): Promise<LongmemevalLaunchKnobs | undefined | "cancelled"> {
  if (suite !== "longmemeval") return undefined;

  const variant = await p.select({
    message: "LongMemEval subset variant",
    options: [
      {
        value: "oracle",
        label: "oracle — committed, answer quality only (no A/B)",
      },
      {
        value: "s",
        label: "s — distractors; needed for asOf A/B (vendored)",
      },
    ],
    initialValue: "oracle",
  });
  if (p.isCancel(variant)) return "cancelled";
  const variantParsed = LongMemEvalVariantSchema.safeParse(variant);
  if (!variantParsed.success) return "cancelled";
  const resolvedVariant = variantParsed.data;
  if (!(await ensureLongmemevalSubset(resolvedVariant))) return "cancelled";

  const mode = await p.select({
    message:
      resolvedVariant === "oracle"
        ? "Arm (oracle cannot run asOf A/B — pick one arm)"
        : "Arms",
    options:
      resolvedVariant === "oracle"
        ? [
            { value: "asOf", label: "asOf — answer quality with time bound" },
            { value: "no-asOf", label: "no-asOf — answer quality unbound" },
          ]
        : [
            { value: "__ab__", label: "A/B — asOf vs no-asOf (recommended)" },
            { value: "asOf", label: "asOf only" },
            { value: "no-asOf", label: "no-asOf only" },
          ],
    initialValue: resolvedVariant === "oracle" ? "asOf" : "__ab__",
  });
  if (p.isCancel(mode)) return "cancelled";

  const arm =
    mode === "__ab__" ? undefined : LongMemEvalArmSchema.safeParse(mode);
  if (arm && !arm.success) return "cancelled";

  const knobs: LongmemevalLaunchKnobs = {
    longmemevalVariant: resolvedVariant,
    ...(arm?.success ? { longmemevalArm: arm.data } : {}),
  };
  const gate = preflightLongmemevalLaunch({
    variant: knobs.longmemevalVariant,
    arm: knobs.longmemevalArm,
  });
  if (!gate.ok) {
    for (const v of gate.violations) p.log.error(v);
    return "cancelled";
  }
  return knobs;
}

async function runEvalInteractive(): Promise<void> {
  const suite = await p.select({
    message: "Which eval suite?",
    options: EVAL_SUITE_OPTIONS,
  });
  if (p.isCancel(suite)) return cancelled();

  const targetEnv = await p.select({
    message: "Target environment (recorded on the eval_runs row)",
    options: [
      { value: "dev", label: "dev — local stack" },
      {
        value: "prod",
        label: "prod — only if DATABASE_URL already points at prod",
      },
    ],
    initialValue: "dev",
  });
  if (p.isCancel(targetEnv)) return cancelled();

  if (targetEnv === "prod") {
    const confirmed = await p.confirm({
      message:
        "Confirm DATABASE_URL already points at prod (label does not switch the DB)",
      initialValue: false,
    });
    if (p.isCancel(confirmed) || !confirmed) return cancelled();
  }

  const alignmentWarnings = await collectTargetEnvWarnings(
    targetEnv as EvalTargetEnv,
  );
  if (alignmentWarnings.length > 0) {
    for (const warning of alignmentWarnings) p.log.error(warning);
    p.log.error(
      "Refusing — fix DATABASE_URL or pick the matching targetEnv. CLI escape: --force-target-env",
    );
    return;
  }

  const resolved = await resolveEvalProviderConfig();
  if (!resolved) return cancelled();

  const concurrency = await promptConcurrency(resolved.concurrencyDefault);
  if (concurrency == null) return cancelled();
  if (resolved.manual) {
    await offerSavePreset(resolved.config, concurrency);
  }

  const longmemeval = await promptLongmemevalLaunch(suite);
  if (longmemeval === "cancelled") return cancelled();

  const { embedding, extraction } = resolved.config;
  // No spinner over inherit stdout — child streams stage progress for minutes.
  p.log.step(`Running eval:${suite} (streaming)…`);
  const report = await evalCommand({
    suite,
    embeddingProvider: embedding.provider,
    embeddingModel: embedding.model,
    extractionProvider: extraction.provider,
    extractionModel: extraction.model,
    concurrency,
    targetEnv: targetEnv as EvalTargetEnv,
    ...(longmemeval ?? {}),
  });
  if (report.ok) p.log.success("Done");
  else p.log.error(report.error ?? "Failed");
  if (report.ok) await offerPostEvalCompare(suite);
}

function formatDelta(d: MetricDelta): string {
  const pct = (n: number) => (n * 100).toFixed(1);
  const sign = d.delta >= 0 ? "+" : "";
  const text = `${d.metric.padEnd(10)} ${pct(d.baseline)}%  →  ${pct(d.candidate)}%  (${sign}${pct(d.delta)}pp)`;
  if (Math.abs(d.delta) < 0.005) return dim(text);
  return d.delta > 0 ? green(text) : red(text);
}

function printMismatches(mismatches: string[]): void {
  if (mismatches.length === 0) return;
  p.log.warn("Runs differ in setup — deltas may not be apples-to-apples:");
  for (const m of mismatches) p.log.warn(`  ${m}`);
}

function printMetricGroup(title: string, metrics: MetricDelta[]): void {
  console.log(`\n  ${bold(title)}`);
  for (const d of metrics) console.log(`    ${formatDelta(d)}`);
}

function printRunComparison(baselineRun: EvalRun, candidateRun: EvalRun): void {
  p.log.message(`baseline:  ${formatRunLabel(baselineRun)}`);
  p.log.message(`candidate: ${formatRunLabel(candidateRun)}`);
  const { payload: base } = baselineRun;
  const { payload: cand } = candidateRun;
  if (base.kind !== cand.kind) {
    p.log.error("Selected runs aren't comparable (different payload kinds).");
    return;
  }
  if (base.kind === "hotpot-per-arm" && cand.kind === "hotpot-per-arm") {
    printMismatches(describeHotpotRunMismatches(base, cand));
    for (const c of compareHotpotRuns(base, cand) as ArmComparison[]) {
      if (!c.metrics) {
        p.log.warn(
          `${c.arm}: baseline=${c.baselineStatus} candidate=${c.candidateStatus} — not scored in both runs, skipping`,
        );
        continue;
      }
      printMetricGroup(c.arm, c.metrics);
    }
    return;
  }
  if (base.kind === "hotpot-answers" && cand.kind === "hotpot-answers") {
    printMismatches(describeHotpotAnswerMismatches(base, cand));
    printMetricGroup("answers", compareHotpotAnswerRuns(base, cand));
    return;
  }
  if (base.kind === "longmemeval" && cand.kind === "longmemeval") {
    printMismatches(describeLongmemevalMismatches(base, cand));
    for (const c of compareLongmemevalRuns(base, cand)) {
      if (!c.metrics) {
        p.log.warn(
          `${c.arm}: baseline=${c.baselineStatus} candidate=${c.candidateStatus} — missing in one run, skipping`,
        );
        continue;
      }
      printMetricGroup(c.arm, c.metrics);
    }
  }
}

async function runEvalHistoryInteractive(
  suiteFilter?: RecordedEvalSuite,
): Promise<void> {
  let suite = suiteFilter;
  if (!suite) {
    const picked = await p.select({
      message: "Which recorded suite?",
      options: [
        { value: "__all__", label: "all recorded suites" },
        ...RECORDED_EVAL_SUITES.map((s) => ({ value: s, label: s })),
      ],
    });
    if (p.isCancel(picked)) return cancelled();
    suite = picked === "__all__" ? undefined : (picked as RecordedEvalSuite);
  }

  const spinner = p.spinner();
  spinner.start("Loading eval history");
  const report = await evalHistoryCommand({ suite });
  spinner.stop(report.ok ? "Loaded" : "Failed");
  if (!report.ok) {
    p.log.error(report.error ?? "Could not load eval history.");
    return;
  }
  if (report.runs.length === 0) {
    p.log.warn(
      "No recorded runs yet — `bun cli eval hotpot|hotpot-answers|longmemeval` records one after each run.",
    );
    return;
  }

  // Prefer a scored run as candidate; failed/canceled forensic rows have no metrics.
  const candidateRun =
    report.runs.find((run) => run.payload.kind !== "eval-terminal") ??
    report.runs[0];
  if (!candidateRun) return;
  if (candidateRun.payload.kind === "eval-terminal") {
    p.log.warn(
      "Only failed/canceled forensic rows in history — nothing to compare.",
    );
    return;
  }
  const priorRuns = report.runs.filter(
    (run) =>
      run.id !== candidateRun.id &&
      run.payload.kind === candidateRun.payload.kind,
  );
  if (priorRuns.length === 0) {
    p.log.info(
      `Only one comparable run so far: ${formatRunLabel(candidateRun)}. Run eval again to compare.`,
    );
    return;
  }

  const baselineId = await p.select({
    message: `Compare latest run (${formatRunLabel(candidateRun)}) against:`,
    options: priorRuns.map((run, i) => ({
      value: run.id,
      label: formatRunLabel(run),
      hint: i === 0 ? "prior run" : undefined,
    })),
  });
  if (p.isCancel(baselineId)) return cancelled();

  const baselineRun = priorRuns.find((run) => run.id === baselineId);
  if (!baselineRun) return;
  printRunComparison(baselineRun, candidateRun);
}

async function runTraceInteractive(): Promise<void> {
  const artifactId = await p.text({
    message: "Artifact id (optional — leave blank to skip)",
  });
  if (p.isCancel(artifactId)) return cancelled();

  const query = await p.text({
    message: "Query to isolate per-arm (optional — leave blank to skip)",
  });
  if (p.isCancel(query)) return cancelled();

  const spinner = p.spinner();
  spinner.start("Tracing");
  const report = await traceCommand({
    artifactId: artifactId || undefined,
    query: query || undefined,
  });
  spinner.stop(
    report.ok
      ? "No stage boundary failed"
      : `First failure: ${report.firstFailure}`,
  );
  for (const stage of report.stages) {
    p.log[stage.ok ? "success" : "error"](`${stage.stage}: ${stage.detail}`);
  }
  if (report.error) p.log.error(report.error);
}

export async function runTui(): Promise<void> {
  p.intro("renkonos");

  const command = await p.select({
    message: "What do you want to do?",
    options: [
      {
        value: "init",
        label:
          "init — interactive setup wizard (provider, HTTPS/PWA, services)",
      },
      { value: "doctor", label: "doctor — environment diagnostics" },
      {
        value: "deploy",
        label: "deploy — build + migrate + recreate prod services",
      },
      { value: "test", label: "test — run a test tier" },
      ...(hasEvalHarness()
        ? [
            { value: "eval", label: "eval — run a HotPotQA eval suite" },
            {
              value: "eval-history",
              label: "eval-history — compare recorded runs over time",
            },
          ]
        : []),
      {
        value: "trace",
        label: "trace — trace a document/query through the pipeline",
      },
    ],
  });
  if (p.isCancel(command)) return cancelled();

  switch (command) {
    case "init":
      await initCommand();
      return;
    case "doctor":
      await runDoctorInteractive();
      break;
    case "deploy":
      await runDeployInteractive();
      break;
    case "test":
      await runTestInteractive();
      break;
    case "eval":
      await runEvalInteractive();
      break;
    case "eval-history":
      await runEvalHistoryInteractive();
      break;
    case "trace":
      await runTraceInteractive();
      break;
  }

  p.outro("Done");
}
