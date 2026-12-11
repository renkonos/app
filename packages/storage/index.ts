import { match, type ResultAsync } from "@onrails/result";
import { tryAsync } from "@renkonos/core";
import { sql as drizzleSql } from "drizzle-orm";
import { migrate } from "drizzle-orm/bun-sql/migrator";
import { closeStorage, getDb, getSql, initializeStorage } from "./db-state";
import { resolveMigrationsFolder } from "./migrations-dir";
import { WorkspaceRepository } from "./repositories/workspace";

type PgRow = Record<string, unknown>;

export type { Db } from "./db-state";
export { closeStorage, getDb, getSql, initializeStorage };

async function runMigrations() {
  const sql = getSql();
  await sql`CREATE EXTENSION IF NOT EXISTS vector;`;
  await migrate(getDb(), {
    migrationsFolder: resolveMigrationsFolder(),
  });
  const seed = await new WorkspaceRepository().ensureDefault();
  match(
    seed,
    () => undefined,
    (e) => {
      throw e;
    },
  );
}

export const setupDatabase = (): ResultAsync<void, Error> =>
  tryAsync(runMigrations());

async function queryPgVectorExtension() {
  const result = await getDb().execute(
    drizzleSql`SELECT count(*) FROM pg_extension WHERE extname = 'vector'`,
  );
  const rows = Array.from(result as Iterable<PgRow>);
  return Number(rows[0]?.count) > 0;
}

export const checkPgVector = (): ResultAsync<boolean, Error> =>
  tryAsync(queryPgVectorExtension());

export type { Tx } from "./repo-kit";
export * from "./repositories/api-key";
export * from "./repositories/artifact";
export * from "./repositories/artifact-scope";
export * from "./repositories/chunk";
export * from "./repositories/co-occurrence";
export * from "./repositories/conversation";
export * from "./repositories/embedding";
export * from "./repositories/entity";
export * from "./repositories/eval-job";
export * from "./repositories/eval-run";
export * from "./repositories/ingestion-job";
export * from "./repositories/ingestion-job-event";
export * from "./repositories/llm-model";
export * from "./repositories/podcast-episode";
export * from "./repositories/query-trace";
export * from "./repositories/relation";
export * from "./repositories/workspace";
export * from "./repositories/workspace-drift";
export * from "./repositories/workspace-metrics";
export * from "./schema";
