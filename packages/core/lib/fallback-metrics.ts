const fallbackCounts = new Map<string, number>();

/**
 * Increments the in-process counter for a named fallback path. Wired into
 * `logSwallow` so every existing swallowed-error call site is counted for
 * free, without touching each call site individually.
 */
export function recordFallback(label: string): void {
  fallbackCounts.set(label, (fallbackCounts.get(label) ?? 0) + 1);
}

export const getFallbackCounts = (): Record<string, number> =>
  Object.fromEntries(fallbackCounts);
