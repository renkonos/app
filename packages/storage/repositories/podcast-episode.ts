import type { ResultAsync } from "@onrails/result";
import {
  type ArtifactReference,
  type PodcastContextOrigin,
  type PodcastEpisode,
  PodcastEpisodeSchema,
  type PodcastEpisodeStage,
  type PodcastEpisodeTurn,
  type PodcastLengthPreset,
  tryAsync,
} from "@renkonos/core";
import { and, desc, eq, sql } from "drizzle-orm";
import {
  parseRowOrNull,
  parseRows,
  Repository,
  withValidated,
} from "../repo-kit";
import { podcastEpisodes } from "../schema";

type Row = typeof podcastEpisodes.$inferSelect;

const rowToEpisode = (row: Row): PodcastEpisode =>
  PodcastEpisodeSchema.parse(row);

export type CreatePodcastEpisodeInput = {
  workspaceId: string;
  conversationId: string | null;
  title: string;
  focus: string | null;
  lengthPreset: PodcastLengthPreset;
  turnsTotal: number;
  id?: string;
};

export type UpdateEpisodeProgressInput = {
  id: string;
  stage: PodcastEpisodeStage;
  turnsDone: number;
  turnsTotal: number;
};

export type AttachEpisodeScriptInput = {
  id: string;
  script: PodcastEpisodeTurn[];
  sources: ArtifactReference[];
  contextOrigin: PodcastContextOrigin;
};

export type FinishEpisodeInput = {
  id: string;
  /** `running` is not finishable — the two terminal states only. */
  status: "succeeded" | "failed";
  durationMs?: number;
  error?: string;
};

/**
 * Episodes are created `running` and updated in place as the pipeline
 * advances, so the row *is* the progress snapshot the UI polls — there is no
 * in-memory run registry behind it.
 */
export class PodcastEpisodeRepository extends Repository {
  /**
   * Takes the per-workspace single-flight lock by racing
   * `podcast_episodes_one_running_per_workspace`. `DO NOTHING` (with the
   * index's predicate repeated, which is what lets the upsert match a partial
   * index) means a losing insert returns no row rather than raising — callers
   * read that as "already running" and re-read the live episode.
   */
  createRunning(
    input: CreatePodcastEpisodeInput,
  ): ResultAsync<PodcastEpisode | null, Error> {
    const id = input.id ?? crypto.randomUUID();
    return withValidated(
      () =>
        PodcastEpisodeSchema.parse({
          ...input,
          id,
          status: "running",
          stage: "searching",
          contextOrigin: "search",
          turnsDone: 0,
          script: null,
          sources: null,
          durationMs: null,
          error: null,
          createdAt: new Date(),
          finishedAt: null,
        }),
      (episode) =>
        tryAsync(
          this.db
            .insert(podcastEpisodes)
            .values(episode)
            .onConflictDoNothing({
              target: podcastEpisodes.workspaceId,
              where: sql`${podcastEpisodes.status} = 'running'`,
            })
            .returning()
            .then(([row]) => row),
        ).andThen(parseRowOrNull(rowToEpisode)),
    );
  }

  findById(
    id: string,
    workspaceId: string,
  ): ResultAsync<PodcastEpisode | null, Error> {
    return tryAsync(
      this.db
        .select()
        .from(podcastEpisodes)
        .where(
          and(
            eq(podcastEpisodes.id, id),
            eq(podcastEpisodes.workspaceId, workspaceId),
          ),
        )
        .limit(1)
        .then(([row]) => row),
    ).andThen(parseRowOrNull(rowToEpisode));
  }

  /**
   * By id alone, for the audio route: it has to resolve the episode's
   * workspace *before* it can check the session's access to that workspace.
   */
  findByIdUnscoped(id: string): ResultAsync<PodcastEpisode | null, Error> {
    return tryAsync(
      this.db
        .select()
        .from(podcastEpisodes)
        .where(eq(podcastEpisodes.id, id))
        .limit(1)
        .then(([row]) => row),
    ).andThen(parseRowOrNull(rowToEpisode));
  }

  listForWorkspace(
    workspaceId: string,
    limit = 50,
  ): ResultAsync<PodcastEpisode[], Error> {
    return tryAsync(
      this.db
        .select()
        .from(podcastEpisodes)
        .where(eq(podcastEpisodes.workspaceId, workspaceId))
        .orderBy(desc(podcastEpisodes.createdAt))
        .limit(limit),
    ).andThen(parseRows(rowToEpisode));
  }

  listForConversation(
    conversationId: string,
    workspaceId: string,
  ): ResultAsync<PodcastEpisode[], Error> {
    return tryAsync(
      this.db
        .select()
        .from(podcastEpisodes)
        .where(
          and(
            eq(podcastEpisodes.conversationId, conversationId),
            eq(podcastEpisodes.workspaceId, workspaceId),
          ),
        )
        .orderBy(desc(podcastEpisodes.createdAt)),
    ).andThen(parseRows(rowToEpisode));
  }

  /** The in-flight episode for a workspace, if any. Read path only — the
   * lock itself is the partial unique index, not this. */
  findRunning(workspaceId: string): ResultAsync<PodcastEpisode | null, Error> {
    return tryAsync(
      this.db
        .select()
        .from(podcastEpisodes)
        .where(
          and(
            eq(podcastEpisodes.workspaceId, workspaceId),
            eq(podcastEpisodes.status, "running"),
          ),
        )
        .limit(1)
        .then(([row]) => row),
    ).andThen(parseRowOrNull(rowToEpisode));
  }

  updateProgress(input: UpdateEpisodeProgressInput): ResultAsync<void, Error> {
    return tryAsync(
      this.db
        .update(podcastEpisodes)
        .set({
          stage: input.stage,
          turnsDone: input.turnsDone,
          turnsTotal: input.turnsTotal,
        })
        .where(eq(podcastEpisodes.id, input.id))
        .then(() => undefined),
    );
  }

  /** Persists the script the moment it lands, so a later render failure
   * leaves a retryable row rather than a wasted LLM call. */
  attachScript(input: AttachEpisodeScriptInput): ResultAsync<void, Error> {
    return tryAsync(
      this.db
        .update(podcastEpisodes)
        .set({
          script: input.script,
          sources: input.sources,
          contextOrigin: input.contextOrigin,
          turnsTotal: input.script.length,
          stage: "rendering",
        })
        .where(eq(podcastEpisodes.id, input.id))
        .then(() => undefined),
    );
  }

  finish(input: FinishEpisodeInput): ResultAsync<void, Error> {
    return tryAsync(
      this.db
        .update(podcastEpisodes)
        .set({
          status: input.status,
          durationMs: input.durationMs ?? null,
          error: input.error ?? null,
          finishedAt: new Date(),
        })
        .where(eq(podcastEpisodes.id, input.id))
        .then(() => undefined),
    );
  }

  /**
   * Fails every `running` row. Called once at boot: an in-process run cannot
   * survive a restart, and a stranded `running` row holds its workspace's
   * single-flight lock forever (the index predicate can't express liveness).
   * Not time-bounded like `reapOrphanedStreaming` — at boot, by definition,
   * nothing this process owns is in flight yet.
   */
  reapOrphanedRunning(): ResultAsync<number, Error> {
    return tryAsync(
      this.db
        .update(podcastEpisodes)
        .set({
          status: "failed",
          error: "orphaned: server restarted mid-generation",
          finishedAt: new Date(),
        })
        .where(eq(podcastEpisodes.status, "running"))
        .returning({ id: podcastEpisodes.id }),
    ).map((rows) => rows.length);
  }

  delete(id: string, workspaceId: string): ResultAsync<void, Error> {
    return tryAsync(
      this.db
        .delete(podcastEpisodes)
        .where(
          and(
            eq(podcastEpisodes.id, id),
            eq(podcastEpisodes.workspaceId, workspaceId),
          ),
        )
        .then(() => undefined),
    );
  }
}
