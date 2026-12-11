import type { OccurredAtSource } from "@renkonos/core";
import { occurredAtSourceRank } from "@renkonos/core";

/**
 * Event-time resolution for ingest (issue #250). `created_at` records when
 * RenkonOS learned about an artifact; `occurred_at` records when the content
 * is *about*, so a 2019 journal imported today counts as 2019.
 *
 * Only cheap, structural signals live here — frontmatter, git, HTTP metadata,
 * mtime. Reading dates out of prose is a separate, model-shaped job.
 */
export type OccurredAt = {
  occurredAt: Date | null;
  occurredAtSource: OccurredAtSource | null;
};

export const NO_OCCURRED_AT: OccurredAt = {
  occurredAt: null,
  occurredAtSource: null,
};

/**
 * Dates far outside plausible content dates are parse accidents, not event
 * times — a "date: 1" frontmatter line yields 2001-01-01 in Date's hands,
 * and a mis-scaled epoch lands in the far future. Both would silently skew
 * every bucket they fall into.
 */
const MIN_YEAR = 1900;
const MAX_SKEW_MS = 24 * 60 * 60 * 1000;

const isPlausible = (date: Date): boolean =>
  !Number.isNaN(date.getTime()) &&
  date.getUTCFullYear() >= MIN_YEAR &&
  date.getTime() <= Date.now() + MAX_SKEW_MS;

/**
 * Lenient parse of a date-ish value from metadata. Accepts what a Date
 * constructor accepts (ISO 8601, RFC 2822) plus bare `YYYY-MM-DD`, which it
 * reads as UTC midnight rather than local midnight — a frontmatter date is a
 * calendar day, not an instant in the ingesting machine's timezone.
 */
export const parseEventDate = (value: unknown): Date | null => {
  if (value instanceof Date) return isPlausible(value) ? value : null;
  if (typeof value === "number") {
    const fromEpoch = new Date(value);
    return isPlausible(fromEpoch) ? fromEpoch : null;
  }
  if (typeof value !== "string") return null;
  const trimmed = value.trim().replace(/^["']|["']$/g, "");
  // A value with no four-digit year isn't a date we can trust: Date reads
  // "1" as 2001-01-01 and "3/4" as the current year, both plausible-looking
  // and both invented.
  if (!/\d{4}/.test(trimmed)) return null;
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
    ? `${trimmed}T00:00:00.000Z`
    : trimmed;
  const parsed = new Date(normalized);
  return isPlausible(parsed) ? parsed : null;
};

/** Keys a markdown frontmatter block may carry an event date under. */
const FRONTMATTER_DATE_KEYS = ["date", "created", "published"];

const FRONTMATTER_BLOCK = /^﻿?---\r?\n([\s\S]*?)\r?\n---/;

/**
 * Reads a date out of a YAML frontmatter block without a YAML parser: only
 * top-level `key: value` scalars are considered, which is all a date can be.
 * A nested or list-valued key is skipped rather than guessed at.
 */
export const parseFrontmatterDate = (content: string): Date | null => {
  const block = FRONTMATTER_BLOCK.exec(content);
  if (!block?.[1]) return null;
  for (const line of block[1].split(/\r?\n/)) {
    const match = /^([A-Za-z_][\w-]*)\s*:\s*(.+)$/.exec(line);
    if (!match?.[1] || !match[2]) continue;
    if (!FRONTMATTER_DATE_KEYS.includes(match[1].toLowerCase())) continue;
    const parsed = parseEventDate(match[2]);
    if (parsed) return parsed;
  }
  return null;
};

/**
 * Spreadable `occurredAt`/`occurredAtSource` pair for callers building
 * {@link IngestOptions}, so a missing signal contributes no keys rather than
 * an explicit `undefined` that reads as "caller had an opinion".
 */
export const maybeOccurredAt = (
  date: Date | null,
  source: OccurredAtSource,
): { occurredAt?: Date; occurredAtSource?: OccurredAtSource } =>
  date ? { occurredAt: date, occurredAtSource: source } : {};

export type OccurredAtSignals = {
  /** Caller-supplied event time — beats everything we could infer. */
  explicit?: Date | null;
  /** Source to record for `explicit`, when it came from a known signal. */
  explicitSource?: OccurredAtSource;
  /** Artifact body, scanned for a frontmatter date. */
  content?: string;
};

/**
 * Picks the most trustworthy available signal. Order is
 * {@link OCCURRED_AT_SOURCES}: an explicit value (including the git author
 * date, HTTP publish metadata and file mtime that the per-source ingest
 * paths pass in) wins over frontmatter we parsed ourselves only when it
 * actually outranks it — a `git_author` date on a file whose frontmatter
 * says 2019 should lose to the frontmatter.
 */
export const resolveOccurredAt = (signals: OccurredAtSignals): OccurredAt => {
  const explicit = signals.explicit ? parseEventDate(signals.explicit) : null;
  const explicitSource = explicit
    ? (signals.explicitSource ?? "explicit")
    : null;
  const frontmatter = signals.content
    ? parseFrontmatterDate(signals.content)
    : null;

  if (explicit && explicitSource) {
    if (
      !frontmatter ||
      occurredAtSourceRank(explicitSource) <=
        occurredAtSourceRank("frontmatter")
    ) {
      return { occurredAt: explicit, occurredAtSource: explicitSource };
    }
  }
  if (frontmatter) {
    return { occurredAt: frontmatter, occurredAtSource: "frontmatter" };
  }
  return NO_OCCURRED_AT;
};
