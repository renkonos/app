/**
 * Row shapes the Overview charts render. Declared here rather than imported
 * from `@renkonos/storage` so the client bundle never reaches into the
 * server-only storage package for a type.
 */
export type EntityTypeRow = { type: string; count: number };

/** `day` is a UTC `YYYY-MM-DD` key. */
export type DailyCountRow = { day: string; count: number };
