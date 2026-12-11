import { logger, type Settings } from "@renkonos/core";
import { SQL } from "bun";
import { drizzle } from "drizzle-orm/bun-sql";
import * as schema from "./schema";

export type Db = ReturnType<typeof drizzle<typeof schema>>;

type StorageState = {
  client: SQL | null;
  db: Db | null;
  url: string | null;
};

const state: StorageState = {
  client: null,
  db: null,
  url: null,
};

/**
 * Initializes (or reuses) the storage client for the given settings.
 *
 * Idempotent: calling it multiple times with the same DATABASE_URL is a
 * no-op, which matters because every integration test file calls this at
 * module load. Without idempotency, 20+ test files would each open a
 * fresh SQL pool and exhaust Postgres's max_connections within a single
 * `bun test` run.
 *
 * If called with a different URL, the previous client is best-effort
 * closed before the new one is created.
 */
export function initializeStorage(settings: Settings) {
  if (state.client && state.url === settings.databaseUrl) return;
  if (state.client) {
    // Fire-and-forget close: keeps the function signature sync and
    // matches the legacy contract callers expect. The new client below
    // is already replacing the reference. Swallow rejections so an
    // in-flight-query close error can't become an unhandled rejection.
    state.client.end().catch((error: unknown) => {
      logger.warn(
        { err: error instanceof Error ? error.message : String(error) },
        "storage: error closing replaced client",
      );
    });
  }
  state.client = new SQL({ url: settings.databaseUrl, prepare: false });
  state.db = drizzle({ client: state.client, schema });
  state.url = settings.databaseUrl;
}

export async function closeStorage() {
  if (state.client) {
    await state.client.end();
    state.client = null;
    state.db = null;
    state.url = null;
  }
}

/**
 * Returns the active Bun.sql client. Requires
 * `initializeStorage(settings)` to have run first — fails loudly
 * otherwise rather than silently opening a second pool against
 * whatever happens to be in `process.env.DATABASE_URL`. The previous
 * fallback hid configuration mismatches between Settings and the
 * env at runtime.
 */
export function getSql(): SQL {
  if (!state.client) {
    throw new Error(
      "storage: client not initialized. Call initializeStorage(settings) before getSql() / getDb().",
    );
  }
  return state.client;
}

export function getDb(): Db {
  if (!state.db) {
    throw new Error(
      "storage: db not initialized. Call initializeStorage(settings) before getSql() / getDb().",
    );
  }
  return state.db;
}
