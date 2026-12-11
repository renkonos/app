import { z } from "zod";
import {
  nullableCount,
  nullableDate,
  nullableString,
  nullableUuid,
} from "../lib/schema-kit";
import { ArtifactReferenceSchema } from "./conversation";

/**
 * A generated two-host audio overview, persisted as an artifact *of a
 * conversation* rather than a standalone job (see
 * `docs/plans/2026-09-15-podcast-in-chat.md`). Replaces the module-global
 * run entry the dashboard runner used to keep, so an episode survives a page
 * reload and a workspace gets its own single-flight slot.
 */

/**
 * Relative length, mirroring NotebookLM's Shorter/Default/Longer control.
 * Users think in "about how long", not in turns — the turn count each preset
 * maps to is a package-level detail (`packages/podcast/length-preset.ts`).
 */
export const PodcastLengthPresetSchema = z.enum([
  "shorter",
  "default",
  "longer",
]);
export type PodcastLengthPreset = z.infer<typeof PodcastLengthPresetSchema>;

export const PodcastEpisodeStatusSchema = z.enum([
  "running",
  "succeeded",
  "failed",
]);
export type PodcastEpisodeStatus = z.infer<typeof PodcastEpisodeStatusSchema>;

/** Where a running episode is in the pipeline; frozen at its last value once terminal. */
export const PodcastEpisodeStageSchema = z.enum([
  "searching",
  "scripting",
  "rendering",
]);
export type PodcastEpisodeStage = z.infer<typeof PodcastEpisodeStageSchema>;

/**
 * Whether the episode's source material came from the originating
 * conversation or from the standalone-search fallback. Derivable from
 * nothing else once the conversation has moved on, and it's the single
 * measurement that says whether conversation-grounding is actually firing.
 */
export const PodcastContextOriginSchema = z.enum(["conversation", "search"]);
export type PodcastContextOrigin = z.infer<typeof PodcastContextOriginSchema>;

/**
 * One line of dialogue. Deliberately a twin of `podcastTurnSchema` in
 * `packages/inference/podcast-script.ts` rather than an import: `core` sits
 * below `inference`, and `storage` persisting a script shouldn't drag the
 * inference package into its dependency graph. Same duplicate-and-keep-honest
 * choice `podcast-script.ts` already makes for its JSON-Schema twin — a
 * change to one is a change to both.
 */
export const PodcastEpisodeTurnSchema = z.object({
  speaker: z.enum(["host", "guest"]),
  text: z.string().min(1).max(1200),
});
export type PodcastEpisodeTurn = z.infer<typeof PodcastEpisodeTurnSchema>;

export const PodcastEpisodeSchema = z.object({
  id: z.uuid(),
  workspaceId: z.uuid(),
  /** Null once the originating conversation is deleted — the episode outlives it. */
  conversationId: nullableUuid(),
  title: z.string(),
  /** Free-text steer ("what should the hosts dig into?"). */
  focus: nullableString(),
  lengthPreset: PodcastLengthPresetSchema,
  status: PodcastEpisodeStatusSchema,
  stage: PodcastEpisodeStageSchema,
  contextOrigin: PodcastContextOriginSchema,
  turnsDone: z.number().int().nonnegative(),
  turnsTotal: z.number().int().nonnegative(),
  /** Persisted the moment scripting lands, so a failed render keeps its script. */
  script: z.array(PodcastEpisodeTurnSchema).nullable().default(null),
  /** Artifacts the episode drew on; renders as clickable chips. */
  sources: z.array(ArtifactReferenceSchema).nullable().default(null),
  durationMs: nullableCount(),
  error: nullableString(),
  createdAt: z.date(),
  finishedAt: nullableDate(),
});
export type PodcastEpisode = z.infer<typeof PodcastEpisodeSchema>;
