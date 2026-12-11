import { z } from "zod";

/**
 * Combinators for the recurring column shapes in core's persisted-row
 * schemas. Mirrors the repo-kit approach in packages/storage: tiny named
 * builders over zod, no factory layer.
 */

/** Nullable telemetry counter — `int >= 0`, defaults to `null`. */
export const nullableCount = () =>
  z.number().int().nonnegative().nullable().default(null);

export const nullableString = () => z.string().nullable().default(null);

export const nullableUuid = () => z.uuid().nullable().default(null);

export const nullableDate = () => z.date().nullable().default(null);

/** Free-form JSON metadata column; defaults to `{}`. */
export const metadataRecord = () =>
  z.record(z.string(), z.unknown()).default({});

/** UUID primary key generated app-side when absent. */
export const generatedUuid = () =>
  z
    .string()
    .uuid()
    .default(() => crypto.randomUUID());
