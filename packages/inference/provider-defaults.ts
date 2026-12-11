import type { InferenceProviderType, Settings } from "@renkonos/core";

/**
 * Resolved per-provider model ids, typically fetched from the
 * `llm_models` catalog at boot. Threaded into provider constructors
 * so providers don't reach into the DB themselves — keeps the
 * inference package storage-agnostic.
 */
export type ProviderResolvedDefaults = {
  embeddingModel?: string;
  completionModel?: string;
};

export type ResolvedDefaultsMap = Partial<
  Record<InferenceProviderType, ProviderResolvedDefaults>
>;

/**
 * Which provider serves graph extraction: an explicit
 * `inference.extraction.provider` wins, then the completion provider
 * (`inference.completionProvider`), then the global `inference.provider`.
 * Single source of truth for this precedence — was duplicated across the
 * ingestion, catalog-bootstrap, dashboard-agent, and ingestion-worker
 * call sites.
 */
export const resolveExtractionProvider = (
  settings: Settings,
): InferenceProviderType =>
  settings.inference.extraction?.provider ??
  settings.inference.completionProvider ??
  settings.inference.provider;

/**
 * An explicit `inference.extraction.concurrency` wins. claude-cli defaults to
 * 1: each call boots a CLI process and draws on one subscription's rate limit.
 * Otherwise unset, so the pool's own default applies.
 */
export const resolveExtractionConcurrency = (
  settings: Settings,
): number | undefined =>
  settings.inference.extraction?.concurrency ??
  (resolveExtractionProvider(settings) === "claude-cli" ? 1 : undefined);
