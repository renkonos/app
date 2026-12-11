import { afterAll, beforeAll, expect, test } from "bun:test";
import { sql as drizzleSql } from "drizzle-orm";
import { getDb } from "../index";
import { setupTestDatabase, teardownTestDatabase } from "../test-helpers";

beforeAll(setupTestDatabase);
afterAll(teardownTestDatabase);

test("Database tables exist", async () => {
  const result = await getDb().execute(drizzleSql`
    SELECT table_name 
    FROM information_schema.tables 
    WHERE table_schema = 'public'
    AND table_name IN ('artifacts', 'chunks', 'embeddings')
  `);
  const tables = result as unknown as Record<string, unknown>[];
  expect(tables.length).toBe(3);
});

test("Artifacts table has correct columns", async () => {
  const result = await getDb().execute(drizzleSql`
    SELECT column_name, data_type 
    FROM information_schema.columns 
    WHERE table_name = 'artifacts'
  `);
  const columns = result as unknown as { column_name: string }[];
  const columnNames = columns.map((c) => c.column_name);
  expect(columnNames).toContain("id");
  expect(columnNames).toContain("workspace_id");
  expect(columnNames).toContain("type");
  expect(columnNames).toContain("title");
  expect(columnNames).toContain("content");
  expect(columnNames).toContain("content_hash");
  expect(columnNames).toContain("metadata");
});
