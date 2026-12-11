/**
 * Minimal cookie store shared by client-side persistence helpers.
 *
 * Reads are SSR-safe (`null` when `document` is unavailable). Writes go
 * through {@link writeCookie} so `useSyncExternalStore` consumers can
 * subscribe to changes via {@link subscribeToCookies} — cookies have no
 * native change event, and the dashboard only mutates them through this
 * module.
 */

const listeners = new Set<() => void>();

export function readCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return match?.[1] ?? null;
}

export function writeCookie(
  name: string,
  value: string,
  maxAgeSeconds: number,
): void {
  if (typeof document === "undefined") return;
  // biome-ignore lint/suspicious/noDocumentCookie: fallback for broad browser support
  document.cookie = `${name}=${value}; path=/; max-age=${maxAgeSeconds}`;
  for (const listener of listeners) listener();
}

/** `useSyncExternalStore`-compatible subscription to writes made via {@link writeCookie}. */
export function subscribeToCookies(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
