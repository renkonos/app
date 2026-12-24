import type { Viewer } from "~/lib/viewer";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

type Dated = { readonly updatedAt: Date };

export type ConversationGroup<T> = {
  readonly label: string;
  readonly items: readonly T[];
};

/** Calendar days between two moments on the viewer's own calendar. */
const daysAgo = (date: Date, { now, timeZone }: Viewer): number => {
  const day = (at: Date | number) =>
    Date.parse(new Intl.DateTimeFormat("en-CA", { timeZone }).format(at));
  return Math.round((day(now) - day(date)) / DAY);
};

const groupLabel = (days: number): string => {
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days <= 7) return "Previous 7 days";
  if (days <= 30) return "Previous 30 days";
  return "Older";
};

/** Splits a list that is already newest-first into dated groups. */
export const groupByAge = <T extends Dated>(
  conversations: readonly T[],
  viewer: Viewer,
): ConversationGroup<T>[] => {
  const groups = new Map<string, T[]>();
  for (const conversation of conversations) {
    const label = groupLabel(daysAgo(conversation.updatedAt, viewer));
    groups.set(label, [...(groups.get(label) ?? []), conversation]);
  }
  return [...groups].map(([label, items]) => ({ label, items }));
};

/** `now`, `12m`, `5h`, `3d`; a date once a week has passed. */
export const shortAge = (
  date: Date,
  { now, locale, timeZone }: Viewer,
): string => {
  const age = now - date.getTime();
  if (age < MINUTE) return "now";
  if (age < HOUR) return `${Math.floor(age / MINUTE)}m`;
  if (age < DAY) return `${Math.floor(age / HOUR)}h`;
  if (age < 7 * DAY) return `${Math.floor(age / DAY)}d`;
  return new Intl.DateTimeFormat(locale, {
    timeZone,
    month: "short",
    day: "numeric",
  }).format(date);
};
