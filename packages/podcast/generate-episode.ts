import {
  errAsync,
  isErr,
  okAsync,
  type ResultAsync,
  tryAsync,
} from "@onrails/result";
import type { Settings } from "@renkonos/core";
import {
  generatePodcastScript,
  type InferenceProvider,
  type PodcastTurn,
} from "@renkonos/inference";
import { buildContext, SEARCH_LIMIT, type SearchPort } from "./context";
import type { EpisodeContext } from "./conversation-context";
import { transcodeWavToMp3 } from "./transcode";
import { stitchWav, WAV_HEADER_SIZE } from "./wav-stitch";

/** Same derivation the CLI and dashboard each need from core's `Settings` —
 * kept local rather than importing either app's own alias, since this
 * package sits below both. */
export type TtsSidecarConfig = NonNullable<
  NonNullable<NonNullable<Settings["voice"]>["tts"]>["sidecar"]
>;

// Presets the pocket-tts sidecar ships (`services/tts-sidecar/README.md`);
// two distinct voices for host/guest.
const HOST_VOICE = "alba";
const GUEST_VOICE = "marius";

export const DEFAULT_TURN_COUNT = 12;

export type PodcastProgress =
  | { stage: "searching" }
  | { stage: "scripting" }
  | {
      stage: "rendering";
      turnsDone: number;
      turnsTotal: number;
      /** The turn about to render, when `turnsDone < turnsTotal` — absent
       * on the final "all turns done" progress event. */
      speaker?: PodcastTurn["speaker"];
    };

export interface GenerateScriptInput {
  query: string;
  workspaceId: string;
  turnCount?: number;
  searchService: SearchPort;
  inference: InferenceProvider;
  onProgress?: (progress: PodcastProgress) => void;
  /**
   * Pre-resolved source material (`resolveEpisodeContext`). When present the
   * search step is skipped entirely — the dashboard resolves context from the
   * conversation before starting, the CLI leaves this unset and searches.
   */
  episodeContext?: EpisodeContext;
}

export type ScriptOutcome =
  | { ok: true; turns: PodcastTurn[] }
  | { ok: false; error: string };

export interface GenerateEpisodeInput extends GenerateScriptInput {
  /** Absolute path the final MP3 is written to — caller decides (CLI:
   * `--out` or a default; dashboard: `podcastOutputPath(runId)`). */
  outPath: string;
  sidecar: TtsSidecarConfig;
}

export interface EpisodeReport {
  ok: boolean;
  turns?: number;
  outPath?: string;
  durationMs?: number;
  hostVoice?: string;
  guestVoice?: string;
  /** Present on every success — the generated dialogue. */
  script?: PodcastTurn[];
  error?: string;
}

const voiceFor = (speaker: PodcastTurn["speaker"]): string =>
  speaker === "host" ? HOST_VOICE : GUEST_VOICE;

const truncate = (text: string, maxLength: number): string =>
  text.length > maxLength ? `${text.slice(0, maxLength)}…` : text;

const trimTrailingSlashes = (url: string): string => url.replace(/\/+$/, "");

/** `GET {url}/health`, expecting `{"status":"ok"}` — run before script
 * generation so a dead sidecar fails fast instead of after tens of seconds
 * of LLM time. */
export const checkSidecarHealth = (url: string): ResultAsync<void, Error> =>
  tryAsync(fetch(`${trimTrailingSlashes(url)}/health`)).andThen((response) => {
    if (!response.ok) {
      return errAsync(new Error(`/health returned ${response.status}`));
    }
    return tryAsync(response.json() as Promise<{ status?: string }>).andThen(
      (body) =>
        body?.status === "ok"
          ? okAsync(undefined)
          : errAsync(
              new Error(`unexpected /health response: ${JSON.stringify(body)}`),
            ),
    );
  });

type TurnRender = { pcm: Uint8Array; sampleRate: number };

/** `POST {url}/tts` for a single turn — same contract
 * `apps/dashboard/src/routes/api/voice/tts.ts` proxies server-side. */
const renderTurn = (
  sidecar: TtsSidecarConfig,
  turn: PodcastTurn,
): ResultAsync<TurnRender, Error> =>
  tryAsync(
    fetch(`${trimTrailingSlashes(sidecar.url)}/tts`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${sidecar.token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ text: turn.text, voice: voiceFor(turn.speaker) }),
    }),
  ).andThen((response) => {
    if (!response.ok) {
      return errAsync(new Error(`sidecar returned ${response.status}`));
    }
    const sampleRateHeader = response.headers.get("x-sample-rate");
    return !sampleRateHeader
      ? errAsync(new Error("sidecar response missing X-Sample-Rate header"))
      : tryAsync(response.arrayBuffer()).map((buffer) => ({
          pcm: new Uint8Array(buffer),
          sampleRate: Number(sampleRateHeader),
        }));
  });

/**
 * Renders an already-written script: TTS per turn → stitch → MP3. Exported
 * so a caller that persists the script the moment it lands (the dashboard
 * runner) can drive the two halves separately, and so a failed render can
 * later be retried without paying for the LLM again.
 */
export async function renderEpisode(
  turns: PodcastTurn[],
  input: GenerateEpisodeInput,
): Promise<EpisodeReport> {
  const { sidecar, outPath, onProgress } = input;
  const renders: TurnRender[] = [];
  let sampleRate: number | undefined;

  for (let i = 0; i < turns.length; i++) {
    const turn = turns[i];
    if (!turn) continue;
    onProgress?.({
      stage: "rendering",
      turnsDone: i,
      turnsTotal: turns.length,
      speaker: turn.speaker,
    });

    const rendered = await renderTurn(sidecar, turn);
    if (isErr(rendered)) {
      return {
        ok: false,
        error:
          `Turn ${i + 1} (${turn.speaker}) failed to render: ` +
          `${rendered.error.message} — text: "${truncate(turn.text, 80)}"`,
      };
    }

    const { pcm, sampleRate: turnSampleRate } = rendered.value;
    if (sampleRate === undefined) {
      sampleRate = turnSampleRate;
    } else if (sampleRate !== turnSampleRate) {
      return {
        ok: false,
        error:
          `Turn ${i + 1} (${turn.speaker}) reported sample rate ${turnSampleRate}Hz, ` +
          `but earlier turns used ${sampleRate}Hz — refusing to stitch a mixed-rate file.`,
      };
    }
    renders.push({ pcm, sampleRate: turnSampleRate });
  }
  onProgress?.({
    stage: "rendering",
    turnsDone: turns.length,
    turnsTotal: turns.length,
  });

  // `renders` is non-empty here: `turns` passed the schema's `.min(4)`.
  const finalSampleRate = sampleRate ?? 24000;
  const wavBytes = stitchWav(
    renders.map((r) => r.pcm),
    finalSampleRate,
  );

  const transcoded = await transcodeWavToMp3(wavBytes, outPath);
  if (isErr(transcoded)) {
    return { ok: false, error: transcoded.error.message };
  }

  const durationMs = Math.round(
    ((wavBytes.length - WAV_HEADER_SIZE) / (finalSampleRate * 2)) * 1000,
  );

  return {
    ok: true,
    turns: turns.length,
    outPath,
    durationMs,
    hostVoice: HOST_VOICE,
    guestVoice: GUEST_VOICE,
    script: turns,
  };
}

/**
 * Retrieval → script generation → TTS render → stitch → MP3 transcode, for
 * both the CLI (`packages/cli/src/commands/podcast.ts`) and the dashboard
 * (`apps/dashboard/src/server/services/podcast-runner.ts`). Every
 * dependency is injected — this package never constructs a `SearchService`,
 * repo, or inference provider itself, so each caller wires it from its own
 * composition root (the CLI's `withCliStorage`, the dashboard's
 * `getDashboardServices()`).
 */
export async function generateScript(
  input: GenerateScriptInput,
): Promise<ScriptOutcome> {
  const { query, workspaceId, searchService, inference } = input;

  let episodeContext = input.episodeContext;
  if (!episodeContext) {
    input.onProgress?.({ stage: "searching" });
    const searchResult = await searchService.search(query, workspaceId, {
      limit: SEARCH_LIMIT,
    });
    if (isErr(searchResult)) {
      return {
        ok: false,
        error: `Search failed: ${searchResult.error.message}`,
      };
    }
    if (searchResult.value.length === 0) {
      return {
        ok: false,
        error: `No matching content for query "${query}" in workspace ${workspaceId}.`,
      };
    }
    episodeContext = {
      topic: query,
      sources: searchResult.value.map((r) => ({
        artifactId: r.artifact.id,
        title: r.artifact.title,
      })),
      context: buildContext(searchResult.value),
      origin: "search",
    };
  }

  input.onProgress?.({ stage: "scripting" });
  const scriptResult = await generatePodcastScript(
    inference,
    episodeContext.context,
    {
      turnCount: input.turnCount ?? DEFAULT_TURN_COUNT,
      topic: episodeContext.topic,
      sources: episodeContext.sources,
    },
  );
  return isErr(scriptResult)
    ? {
        ok: false,
        error: `Script generation failed: ${scriptResult.error.message}`,
      }
    : { ok: true, turns: scriptResult.value.turns };
}

/**
 * The full pipeline: {@link generateScript} then {@link renderEpisode}.
 * `--script-only` CLI runs
 * call {@link generateScript} directly instead — the sidecar health check
 * below is the one thing that only matters once rendering is in scope.
 */
export async function generateEpisode(
  input: GenerateEpisodeInput,
): Promise<EpisodeReport> {
  const health = await checkSidecarHealth(input.sidecar.url);
  if (isErr(health)) {
    return {
      ok: false,
      error: `TTS sidecar unreachable at ${input.sidecar.url}: ${health.error.message}`,
    };
  }

  const script = await generateScript(input);
  return !script.ok
    ? { ok: false, error: script.error }
    : renderEpisode(script.turns, input);
}
