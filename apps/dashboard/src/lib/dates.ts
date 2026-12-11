/**
 * Compact relative-time string for "minutes/hours/days ago" callouts.
 *
 * Returns short forms like `3s ago`, `2h ago`, `5d ago`, `4w ago`. Pair
 * with a `title={absoluteTimestamp}` on the rendering element so users
 * who hover get the precise time without sacrificing list scannability.
 *
 * Single source of truth for the dashboard — don't roll a per-feature
 * variant. If a longer form is ever needed, add a parameter rather than
 * a parallel function.
 */
export function relativeShort(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  const sec = Math.round(ms / 1000);
  if (sec < 60) return `${sec}s ago`;
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const d = Math.round(hr / 24);
  if (d < 7) return `${d}d ago`;
  const w = Math.round(d / 7);
  if (w < 5) return `${w}w ago`;
  const mo = Math.round(d / 30);
  if (mo < 12) return `${mo}mo ago`;
  const y = Math.round(d / 365);
  return `${y}y ago`;
}

export const absoluteLong = (iso: string): string =>
  new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(iso));
