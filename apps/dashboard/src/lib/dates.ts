import { zonedCalendarDay } from "@renkonos/core";
import type { Viewer } from "~/lib/viewer";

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
export function relativeShort(iso: string, { now }: Viewer): string {
  const ms = now - new Date(iso).getTime();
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

export const absoluteLong = (
  iso: string,
  { locale, timeZone }: Viewer,
): string =>
  new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone,
  }).format(new Date(iso));

/** Month and day, for example `Dec 24`. */
export const shortDay = (iso: string, { locale, timeZone }: Viewer): string =>
  new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    timeZone,
  }).format(new Date(iso));

/** `Today`, `Yesterday` or the short day, by the viewer's calendar. */
export function relativeDay(iso: string, viewer: Viewer): string {
  const startOfDay = (time: string | number) =>
    Date.parse(zonedCalendarDay(new Date(time), viewer.timeZone));
  const daysAgo = Math.round(
    (startOfDay(viewer.now) - startOfDay(iso)) / 86_400_000,
  );
  if (daysAgo === 0) return "Today";
  if (daysAgo === 1) return "Yesterday";
  return shortDay(iso, viewer);
}
