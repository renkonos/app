import { isOk, match } from "@onrails/result";
import { DEFAULT_WORKSPACE_ID, SettingsSchema } from "@renkonos/core";
import { sql as drizzleSql } from "drizzle-orm";
import { getSql, initializeStorage, setupDatabase } from "./index";
import { WorkspaceRepository } from "./repositories/workspace";

/**
 * Workspace-name prefixes holding eval corpora, exempt from cleanup.
 *
 * These are shared, expensive, and not test fixtures: an ingested HotPotQA
 * pool is 500 artifacts with graph extraction, roughly 40 minutes of GPU time,
 * and ingestion is deliberately idempotent so runs resume against it. Deleting
 * it is never what a test wanted.
 *
 * This is not hypothetical. Running `bun test packages/e2e/eval/` unfiltered
 * picks up `ingest.integration.test.ts`, whose `afterAll` calls this function;
 * that killed an in-flight eval mid-run with a foreign-key violation on the
 * pool workspace, which reads as a data bug rather than a test collision.
 */
export const PRESERVED_WORKSPACE_PREFIXES = ["hotpot-pool", "longmemeval"];

/** Whether a workspace name belongs to a preserved eval corpus. */
export const isPreservedWorkspace = (name: string): boolean =>
  PRESERVED_WORKSPACE_PREFIXES.some((p) => name.startsWith(p));

/**
 * Wipes every domain table for *non-default* workspaces. Schema is preserved.
 *
 * Why preserve the default workspace id: developers run integration / e2e
 * suites against the same Postgres instance their dashboard dev server
 * points at. The default workspace is the dashboard's out-of-the-box
 * workspace; blowing it away on every test run forces re-ingesting
 * fixtures by hand. Tests should always use a unique workspaceId
 * (e.g. `chat_test_${Date.now()}`, `merge-test-profile`) — the default
 * workspace is treated as off-limits for test data.
 *
 * Use between integration test files (or before/after a single file's
 * tests) to avoid:
 *   - leftover entities surfacing in dashboard fixtures
 *   - non-deterministic counts when one test's writes leak into another
 *   - stale "test" profile IDs polluting the /entities page
 *
 * Runs as a single transaction so a partial failure leaves the DB in
 * its prior state. Order is leaf-first so explicit deletes work even
 * if a row's parent has been kept (cross-profile dangling rows
 * shouldn't exist in well-behaved tests, but the order is safe either
 * way and FK ON DELETE CASCADE handles whatever's left).
 *
 * Eval corpora named by {@link PRESERVED_WORKSPACE_PREFIXES} are kept too.
 */
export async function cleanDatabase(): Promise<void> {
  const sql = getSql();
  const rows: { id: string; name: string }[] =
    await sql`SELECT id, name FROM workspaces`;
  const keepIds = [
    DEFAULT_WORKSPACE_ID,
    ...rows.filter((r) => isPreservedWorkspace(r.name)).map((r) => r.id),
  ];

  await sql.begin(async (tx) => {
    await tx`DELETE FROM podcast_episodes WHERE workspace_id NOT IN ${tx(keepIds)}`;
    await tx`DELETE FROM messages WHERE workspace_id NOT IN ${tx(keepIds)}`;
    await tx`DELETE FROM conversations WHERE workspace_id NOT IN ${tx(keepIds)}`;
    await tx`DELETE FROM evidence WHERE workspace_id NOT IN ${tx(keepIds)}`;
    await tx`DELETE FROM embeddings WHERE workspace_id NOT IN ${tx(keepIds)}`;
    await tx`DELETE FROM chunks WHERE workspace_id NOT IN ${tx(keepIds)}`;
    await tx`DELETE FROM relations WHERE workspace_id NOT IN ${tx(keepIds)}`;
    await tx`DELETE FROM entities WHERE workspace_id NOT IN ${tx(keepIds)}`;
    await tx`DELETE FROM artifacts WHERE workspace_id NOT IN ${tx(keepIds)}`;
    await tx`DELETE FROM ingestion_jobs WHERE workspace_id NOT IN ${tx(keepIds)}`;
    await tx`DELETE FROM workspaces WHERE id NOT IN ${tx(keepIds)}`;
  });
}

/**
 * One-shot setup for an integration test file:
 *   1. initialize the Bun.sql client (idempotent across test files)
 *   2. run migrations (also idempotent — drizzle skips applied ones)
 *   3. truncate domain tables to a known clean state
 *
 * Zero-arg by design so tests can pass it directly to `beforeAll(...)`
 * without bun's lifecycle `done` callback being mis-bound to a
 * parameter (Zod parse failure on a function value).
 *
 * Pair with `teardownTestDatabase` in `afterAll` if the suite needs to
 * leave the DB pristine for the next run, or skip teardown if you'd
 * rather inspect leftover data after a run.
 */
let suitePrepared = false;

/**
 * Migrates if needed and initializes the shared pool. Truncates domain data once
 * per process on first call; per-file isolation is handled by `teardownTestDatabase`
 * (afterAll). Do not call `cleanDatabase` on every file's beforeAll — parallel
 * `bun test` would delete other files' workspace rows mid-run.
 */
export async function setupTestDatabase(): Promise<void> {
  const settings = SettingsSchema.parse({});
  initializeStorage(settings);
  const result = await setupDatabase();
  return match(
    result,
    async () => {
      if (!suitePrepared) {
        await cleanDatabase();
        suitePrepared = true;
      }
    },
    (e) => {
      throw e;
    },
  );
}

/**
 * Truncates the domain tables. Does NOT close the connection pool —
 * `bun test` runs the whole suite in one process and other files share
 * the pool. Call `closeStorage()` only at process exit if you want the
 * pool released explicitly.
 */
export async function teardownTestDatabase(): Promise<void> {
  await cleanDatabase();
}

/**
 * Registers an isolated workspace row for integration tests.
 * ArtifactSchema and Postgres FKs require a real UUID workspace.
 */
export async function createTestWorkspace(
  name = `test-${Date.now()}`,
): Promise<string> {
  const result = await new WorkspaceRepository().create({ name });
  if (!isOk(result)) {
    throw result.error;
  }
  return result.value.id;
}

// Suppress unused-import warning when consumers tree-shake.
export { drizzleSql };
