import { isErr } from "@onrails/result";
import type {
  Message,
  PodcastEpisode,
  PodcastLengthPreset,
} from "@renkonos/core";
import {
  checkSidecarHealth,
  DEFAULT_LENGTH_PRESET,
  type EpisodeContext,
  ensurePodcastsDir,
  generateScript,
  type PodcastProgress,
  podcastOutputPath,
  renderEpisode,
  resolveEpisodeContext,
  type TtsSidecarConfig,
  turnCountFor,
} from "@renkonos/podcast";
import { getDashboardServices } from "~/server/agent/services";

export type PodcastCapability = { enabled: boolean };

export type StartPodcastInput = {
  workspaceId: string;
  /** The conversation the episode is an artifact of; absent for a
   * standalone, query-driven episode. */
  conversationId?: string;
  /** Title/query for a standalone episode — ignored when `conversationId`
   * is set, since the conversation's own title is the topic. */
  topic?: string;
  /** Free-text steer: "what should the hosts dig into?". */
  focus?: string;
  lengthPreset?: PodcastLengthPreset;
};

export type StartPodcastOutcome =
  | { kind: "started"; episode: PodcastEpisode }
  | { kind: "already-running"; episode: PodcastEpisode }
  | { kind: "unavailable"; error: string };

/** Whether the TTS sidecar is configured — mirrors the check
 * `voice-sidecar.ts`'s `loadTtsSidecarConfig` uses to gate chat voice. */
export async function getPodcastCapability(): Promise<PodcastCapability> {
  const { settings } = await getDashboardServices();
  return { enabled: Boolean(settings.voice?.tts?.sidecar) };
}

export async function getEpisode(
  id: string,
  workspaceId: string,
): Promise<PodcastEpisode | null> {
  const { podcastEpisodeRepo } = await getDashboardServices();
  const found = await podcastEpisodeRepo.findById(id, workspaceId);
  return isErr(found) ? null : found.value;
}

export async function listEpisodesForConversation(
  conversationId: string,
  workspaceId: string,
): Promise<PodcastEpisode[]> {
  const { podcastEpisodeRepo } = await getDashboardServices();
  const found = await podcastEpisodeRepo.listForConversation(
    conversationId,
    workspaceId,
  );
  return isErr(found) ? [] : found.value;
}

export async function listEpisodesForWorkspace(
  workspaceId: string,
): Promise<PodcastEpisode[]> {
  const { podcastEpisodeRepo } = await getDashboardServices();
  const found = await podcastEpisodeRepo.listForWorkspace(workspaceId);
  return isErr(found) ? [] : found.value;
}

type Services = Awaited<ReturnType<typeof getDashboardServices>>;

/**
 * Loads the conversation the episode was requested from. A missing or
 * unreadable conversation isn't fatal: `resolveEpisodeContext` treats an
 * empty message list as "nothing to ground on" and falls back to search.
 */
async function loadConversationContext(
  services: Services,
  input: StartPodcastInput,
): Promise<{ title: string | null; messages: Message[] }> {
  if (!input.conversationId) {
    return { title: input.topic ?? null, messages: [] };
  }
  const loaded = await services.conversationRepo.getWithMessages(
    input.conversationId,
    input.workspaceId,
  );
  return isErr(loaded) || !loaded.value
    ? { title: input.topic ?? null, messages: [] }
    : { title: loaded.value.title, messages: loaded.value.messages };
}

/**
 * The episode row *is* the progress snapshot the UI polls, so every progress
 * callback is a write. That's ~1 write per rendered turn (tens per episode),
 * which is cheap next to the TTS call it reports on.
 */
const persistProgress = (
  services: Services,
  id: string,
  turnsTotal: number,
  progress: PodcastProgress,
): void => {
  void services.podcastEpisodeRepo.updateProgress({
    id,
    stage: progress.stage,
    turnsDone: progress.stage === "rendering" ? progress.turnsDone : 0,
    turnsTotal:
      progress.stage === "rendering" ? progress.turnsTotal : turnsTotal,
  });
};

/** Failure of a stage, or the value it produced. */
type StageOutcome<T> = { ok: true; value: T } | { ok: false; error: string };

/**
 * The sidecar is checked before the LLM call, not after: a dead voice service
 * should cost a round trip, not tens of seconds of generation.
 */
async function readySidecar(
  services: Services,
): Promise<StageOutcome<TtsSidecarConfig>> {
  const sidecar = services.settings.voice?.tts?.sidecar;
  if (!sidecar) {
    return { ok: false, error: "TTS sidecar not configured." };
  }
  const health = await checkSidecarHealth(sidecar.url);
  return isErr(health)
    ? {
        ok: false,
        error: `TTS sidecar unreachable at ${sidecar.url}: ${health.error.message}`,
      }
    : { ok: true, value: sidecar };
}

async function resolveContext(
  services: Services,
  input: StartPodcastInput,
): Promise<StageOutcome<EpisodeContext>> {
  const conversation = await loadConversationContext(services, input);
  const resolved = await resolveEpisodeContext({
    conversation: { title: conversation.title },
    messages: conversation.messages,
    workspaceId: input.workspaceId,
    ...(input.focus ? { focus: input.focus } : {}),
    chunkPort: services.chunkRepo,
    searchService: services.searchService,
  });
  return isErr(resolved)
    ? { ok: false, error: resolved.error.message }
    : { ok: true, value: resolved.value };
}

async function runInBackground(
  episode: PodcastEpisode,
  input: StartPodcastInput,
): Promise<void> {
  const services = await getDashboardServices();
  const { podcastEpisodeRepo } = services;
  const fail = (error: string) =>
    podcastEpisodeRepo.finish({ id: episode.id, status: "failed", error });

  const sidecar = await readySidecar(services);
  if (!sidecar.ok) {
    await fail(sidecar.error);
    return;
  }

  const context = await resolveContext(services, input);
  if (!context.ok) {
    await fail(context.error);
    return;
  }
  const episodeContext = context.value;

  const script = await generateScript({
    query: episodeContext.topic,
    workspaceId: input.workspaceId,
    turnCount: episode.turnsTotal,
    searchService: services.searchService,
    inference: services.inference,
    episodeContext,
    onProgress: (progress) =>
      persistProgress(services, episode.id, episode.turnsTotal, progress),
  });
  if (!script.ok) {
    await fail(script.error);
    return;
  }

  // Persisted before rendering starts: a render failure then leaves a row
  // that still has its script, which is what makes retry-render possible.
  await podcastEpisodeRepo.attachScript({
    id: episode.id,
    script: script.turns,
    sources: episodeContext.sources,
    contextOrigin: episodeContext.origin,
  });

  await ensurePodcastsDir();
  const report = await renderEpisode(script.turns, {
    query: episodeContext.topic,
    workspaceId: input.workspaceId,
    searchService: services.searchService,
    inference: services.inference,
    sidecar: sidecar.value,
    outPath: podcastOutputPath(episode.id),
    onProgress: (progress) =>
      persistProgress(services, episode.id, script.turns.length, progress),
  });

  if (report.ok) {
    await podcastEpisodeRepo.finish({
      id: episode.id,
      status: "succeeded",
      ...(report.durationMs === undefined
        ? {}
        : { durationMs: report.durationMs }),
    });
    return;
  }
  await fail(report.error ?? "Podcast generation failed.");
}

/**
 * Starts an episode for a workspace, refusing a second concurrent one.
 *
 * The refusal is the `podcast_episodes_one_running_per_workspace` partial
 * unique index, not a check in this process: a losing insert returns no row.
 * That makes single-flight per-workspace (the old module global was
 * dashboard-wide) and survives a page reload, since the row, not memory,
 * holds the run.
 */
export async function startPodcastRun(
  input: StartPodcastInput,
): Promise<StartPodcastOutcome> {
  const capability = await getPodcastCapability();
  if (!capability.enabled) {
    return {
      kind: "unavailable",
      error:
        "Audio generation is unavailable — the voice service isn't configured.",
    };
  }

  const { podcastEpisodeRepo } = await getDashboardServices();
  const lengthPreset = input.lengthPreset ?? DEFAULT_LENGTH_PRESET;
  const title = await resolveTitle(input);

  const created = await podcastEpisodeRepo.createRunning({
    workspaceId: input.workspaceId,
    conversationId: input.conversationId ?? null,
    title,
    focus: input.focus?.trim() || null,
    lengthPreset,
    turnsTotal: turnCountFor(lengthPreset),
  });
  if (isErr(created)) {
    return { kind: "unavailable", error: created.error.message };
  }

  if (!created.value) {
    const running = await podcastEpisodeRepo.findRunning(input.workspaceId);
    return isErr(running) || !running.value
      ? {
          kind: "unavailable",
          error: "Another episode just started and finished; try again.",
        }
      : { kind: "already-running", episode: running.value };
  }

  const episode = created.value;
  void runInBackground(episode, input).catch(async (cause) => {
    await podcastEpisodeRepo.finish({
      id: episode.id,
      status: "failed",
      error: cause instanceof Error ? cause.message : String(cause),
    });
  });

  return { kind: "started", episode };
}

/**
 * The row's title, resolved up front so the card has something to show while
 * the pipeline is still deciding what the context is. An untitled
 * conversation (no user turn yet) falls back to the focus text.
 */
async function resolveTitle(input: StartPodcastInput): Promise<string> {
  const explicit = input.topic?.trim();
  if (explicit) return explicit;

  if (input.conversationId) {
    const { conversationRepo } = await getDashboardServices();
    const found = await conversationRepo.findById(
      input.conversationId,
      input.workspaceId,
    );
    if (!isErr(found) && found.value?.title?.trim()) {
      return found.value.title.trim();
    }
  }
  return input.focus?.trim() || "Audio overview";
}
