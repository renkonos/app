import { afterAll, beforeAll, expect, test } from "bun:test";
import { isOk } from "@onrails/result";
import { sql as drizzleSql } from "drizzle-orm";
import { checkPgVector, getDb } from "../index";
import { setupTestDatabase, teardownTestDatabase } from "../test-helpers";

beforeAll(setupTestDatabase);
afterAll(teardownTestDatabase);

test("Postgres connection is alive", async () => {
  const result = await getDb().execute(drizzleSql`SELECT 1 as connected`);
  const rows = result as unknown as Record<string, unknown>[];
  expect(rows[0]?.connected).toBe(1);
});

test("pgvector extension is installed", async () => {
  const result = await checkPgVector();
  expect(isOk(result)).toBe(true);
  if (isOk(result)) {
    expect(result.value).toBe(true);
  }
});
