import type { Entity } from "@renkonos/core";

/**
 * Parse an LLM-supplied ISO temporal hint into a Date, dropping values Postgres
 * `timestamptz` can't store. The extraction schema validates ISO-8601 shape but
 * not range, and models occasionally emit sentinel/garbage bounds (e.g.
 * `0000-01-01T00:00:00.000Z` — year 0 has no Postgres representation and fails
 * the relation insert). Bad values become undefined → that side stays unbounded.
 */
export const parseTemporalHint = (iso: string): Date | undefined => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return undefined;
  if (date.getUTCFullYear() < 1) return undefined;
  return date;
};

export const spreadTemporalHint = (
  key: "validFrom" | "validTo",
  iso: string | undefined,
): Record<string, Date> => {
  if (!iso) return {};
  const date = parseTemporalHint(iso);
  return date ? { [key]: date } : {};
};

/**
 * Trims and collapses internal whitespace, preserving case. The single
 * source of truth for what an entity `name` looks like at rest — applied
 * both at persist time and here, so within-chunk lookups agree with what
 * actually lands in the database.
 */
export const normalizeEntityName = (name: string): string =>
  name.trim().replace(/\s+/g, " ");

/**
 * Trims, lowercases, and converts spaces/hyphens to underscores.
 * Matches sidecar dedupe (case-insensitive) and enables stable
 * type representation across variants like "WORKS_AT", "works at", "works-at".
 */
export const normalizeRelationType = (type: string): string =>
  type
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");

/**
 * Builds a case/whitespace-insensitive fallback index over an exact-keyed
 * entity map. Keys that collapse to the same normalized form from more than
 * one distinct name are dropped as ambiguous, so the fallback only ever
 * resolves an unambiguous variant.
 */
export function buildLenientEntityLookup(
  entityMap: Map<string, Entity>,
): Map<string, Entity> {
  const out = new Map<string, Entity>();
  const ambiguous = new Set<string>();
  for (const [name, entity] of entityMap) {
    const key = normalizeEntityName(name).toLowerCase();
    if (out.has(key)) {
      ambiguous.add(key);
      continue;
    }
    out.set(key, entity);
  }
  for (const key of ambiguous) out.delete(key);
  return out;
}

/**
 * Resolves a relation endpoint name to an entity: exact match first, then an
 * unambiguous case/whitespace-insensitive fallback. Returns undefined when the
 * name matches nothing the entity pass produced.
 */
export const resolveRelationEndpoint = (
  name: string,
  entityMap: Map<string, Entity>,
  lenient: Map<string, Entity>,
): Entity | undefined =>
  entityMap.get(name) ?? lenient.get(normalizeEntityName(name).toLowerCase());
