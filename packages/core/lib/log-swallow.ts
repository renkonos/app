import { match, type Result } from "@onrails/result";
import { recordFallback } from "./fallback-metrics";
import { logger } from "./logger";

/**
 * Curried "log on error, ignore on success" terminal handler for best-effort
 * side effects. Composes with `ResultAsync.then(logSwallow(...))` after await.
 *
 * Every swallowed error also increments a fallback counter keyed by `label`,
 * so silent-degradation paths (e.g. a sidecar fallback) stay observable via
 * `getFallbackCounts()` even though nothing throws.
 */
export const logSwallow =
  (label: string, ctx?: Record<string, unknown>) =>
  <T>(result: Result<T, Error>): void => {
    match(
      result,
      () => undefined,
      (error) => {
        recordFallback(label);
        logger.warn({ ...(ctx ?? {}), err: error.message }, label);
      },
    );
  };
