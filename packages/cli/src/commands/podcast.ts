import { isErr } from "@onrails/result";
import type { Settings } from "@renkonos/core";
import {
  bootstrapInferenceDefaults,
  createInferenceProvider,
  type PodcastTurn,
} from "@renkonos/inference";
import {
  type EpisodeReport,
  generateEpisode,
  generateScript,
  type PodcastProgress,
  type TtsSidecarConfig,
} from "@renkonos/podcast";
import { SearchService } from "@renkonos/search";
import {
  ChunkRepository,
  EmbeddingRepository,
  EntityRepository,
  LlmModelRepository,
  RelationRepository,
  WorkspaceRepository,
} from "@renkonos/storage";
import { cyan, dim } from "../lib.ts";
import { withCliStorage } from "./with-cli-storage.ts";

const DEFAULT_TURN_COUNT = 12;

export interface PodcastOptions {
  query?: string;
  workspaceId?: string;
  turns?: number;
  outPath?: string;
  scriptOnly?: boolean;
  json?: boolean;
}

/** Same report shape `@renkonos/podcast` returns — re-exported under the
 * CLI's existing name so `bin/renkonos.ts` callers don't need to change. */
export type PodcastReport = EpisodeReport;

function formatDuration(ms: number): string {
  const totalSeconds = Math.round(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return minutes > 0 ? `${minutes}m${seconds}s` : `${seconds}s`;
}

function printTranscript(turns: PodcastTurn[]): void {
  for (const turn of turns) {
    console.log(`${turn.speaker.toUpperCase()}: ${turn.text}`);
  }
}

/** Maps pipeline progress onto the CLI's existing stderr lines — stdout
 * stays reserved for `--json`/transcript output. */
function printProgress(progress: PodcastProgress): void {
  if (progress.stage !== "rendering" || !progress.speaker) return;
  console.error(
    `${dim(`[${progress.turnsDone + 1}/${progress.turnsTotal}]`)} ` +
      `${cyan(progress.speaker.padEnd(5))} rendering…`,
  );
}

type PodcastFailure = { error: string };

type WorkspaceResolution = { workspaceId: string };

async function resolveWorkspaceId(
  workspaceId: string | undefined,
): Promise<WorkspaceResolution | PodcastFailure> {
  if (workspaceId) return { workspaceId };
  const wsResult = await new WorkspaceRepository().ensureDefault();
  return isErr(wsResult)
    ? {
        error: `Could not resolve default workspace: ${wsResult.error.message}`,
      }
    : { workspaceId: wsResult.value.id };
}

type RenderPreflight = { sidecar: TtsSidecarConfig; outPath: string };

/**
 * Validates everything the render phase needs before the (slow) script
 * generation call runs: the sidecar is configured and `--out` won't clobber
 * an existing file. Sidecar reachability itself is checked inside
 * `generateEpisode` (`checkSidecarHealth`). Skipped entirely for
 * `--script-only` runs.
 */
async function preflightRender(
  opts: PodcastOptions,
  settings: Settings,
  workspaceId: string,
): Promise<RenderPreflight | PodcastFailure> {
  const sidecar = settings.voice?.tts?.sidecar;
  if (!sidecar) {
    return {
      error:
        "TTS sidecar not configured — set RENKONOS_TTS_SIDECAR_URL and " +
        "RENKONOS_TTS_SIDECAR_TOKEN.",
    };
  }

  if (opts.outPath && (await Bun.file(opts.outPath).exists())) {
    return { error: `${opts.outPath} already exists — refusing to overwrite.` };
  }
  const outPath =
    opts.outPath ?? `./podcast-${workspaceId}-${new Date().toISOString()}.mp3`;

  return { sidecar, outPath };
}

type PodcastDeps = {
  inference: ReturnType<typeof createInferenceProvider>;
  searchService: SearchService;
};

/** One-shot CLI invocation has no boot-time hook to seed/resolve the
 * `llm_models` catalog the way the dashboard/mcp-server/ingestion-worker do
 * at startup — thread it through here instead, or a settings.json pin is
 * the only way a bare `createInferenceProvider(settings)` call ever finds a
 * model (see resolveModelDefaults in packages/inference/model-defaults.ts). */
async function buildPodcastDeps(settings: Settings): Promise<PodcastDeps> {
  const resolvedModels = await bootstrapInferenceDefaults(
    new LlmModelRepository(),
    settings,
    "podcast",
  );
  const inference = createInferenceProvider(settings, resolvedModels);
  const chunkRepo = new ChunkRepository();
  const embeddingRepo = new EmbeddingRepository();
  const entityRepo = new EntityRepository();
  const relationRepo = new RelationRepository();
  const searchService = new SearchService(embeddingRepo, chunkRepo, settings, {
    inference,
    entityRepo,
    relationRepo,
  });
  return { inference, searchService };
}

async function runPodcast(
  opts: PodcastOptions,
  settings: Settings,
): Promise<PodcastReport> {
  const resolved = await resolveWorkspaceId(opts.workspaceId);
  if ("error" in resolved) return { ok: false, error: resolved.error };
  const { workspaceId } = resolved;

  // Fail fast on a dead/unconfigured sidecar before the slow script call —
  // skipped for --script-only, which never touches the sidecar.
  let renderPreflight: RenderPreflight | undefined;
  if (!opts.scriptOnly) {
    const preflight = await preflightRender(opts, settings, workspaceId);
    if ("error" in preflight) return { ok: false, error: preflight.error };
    renderPreflight = preflight;
  }

  const { inference, searchService } = await buildPodcastDeps(settings);
  const query = opts.query ?? "";
  const turnCount = opts.turns ?? DEFAULT_TURN_COUNT;

  if (!renderPreflight) {
    const script = await generateScript({
      query,
      workspaceId,
      turnCount,
      searchService,
      inference,
    });
    if (!script.ok) return { ok: false, error: script.error };
    if (!opts.json) printTranscript(script.turns);
    return { ok: true, turns: script.turns.length, script: script.turns };
  }

  const report = await generateEpisode({
    query,
    workspaceId,
    turnCount,
    searchService,
    inference,
    sidecar: renderPreflight.sidecar,
    outPath: renderPreflight.outPath,
    onProgress: opts.json ? undefined : printProgress,
  });

  if (report.ok && !opts.json) {
    console.log(
      `${report.turns} turn(s) → ${report.outPath} ` +
        `(${formatDuration(report.durationMs ?? 0)}, ` +
        `host=${report.hostVoice}, guest=${report.guestVoice})`,
    );
  }
  return report;
}

export async function podcastCommand(
  opts: PodcastOptions,
): Promise<PodcastReport> {
  if (!opts.query) {
    return { ok: false, error: "--query <text> is required." };
  }
  const result = await withCliStorage((settings) => runPodcast(opts, settings));
  return isErr(result)
    ? { ok: false, error: result.error.message }
    : result.value;
}
