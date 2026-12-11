#!/usr/bin/env bun

/**
 * Retype the pgvector columns to the current `EMBEDDING_DIMENSION` (#163).
 *
 * pgvector columns are fixed-width, so moving to an embedding model of a
 * different dimension needs an `ALTER ... TYPE vector(N)` — and existing
 * vectors can't be cast to the new width, so they're cleared first. After this,
 * run `db:reembed` to repopulate from stored chunk text.
 *
 * Destructive: wipes all embedding vectors. Dry-run by default; pass --yes to
 * execute.
 *
 * Usage (from repo root):
 *   bun run db:retype-vectors          # print plan only
 *   bun run db:retype-vectors --yes    # execute
 */

import { isErr } from "@onrails/result";
import { EMBEDDING_DIMENSION } from "@renkonos/core";
import { SettingsLoader } from "@renkonos/core/settings-loader";
import { sql } from "drizzle-orm";
import { closeStorage, getDb, initializeStorage } from "../index";

const execute = process.argv.includes("--yes");
const dim = EMBEDDING_DIMENSION;

const statements = [
  "TRUNCATE TABLE embeddings",
  `ALTER TABLE embeddings ALTER COLUMN vector TYPE vector(${dim})`,
  "UPDATE entities SET embedding = NULL, embedding_model = NULL WHERE embedding IS NOT NULL",
  `ALTER TABLE entities ALTER COLUMN embedding TYPE vector(${dim})`,
];

console.log(`Retype vector columns to vector(${dim}):`);
for (const s of statements) console.log(`  ${s};`);

if (!execute) {
  console.log("\nDry run. Re-run with --yes to execute, then run db:reembed.");
  process.exit(0);
}

const loaded = await new SettingsLoader().load();
if (isErr(loaded)) {
  console.error("Failed to load settings:", loaded.error.message);
  process.exit(1);
}
initializeStorage(loaded.value);
const db = getDb();

console.log("\nExecuting...");
for (const s of statements) {
  await db.execute(sql.raw(s));
  console.log(`  ok: ${s.slice(0, 60)}...`);
}

console.log(
  `\nDone. Columns are now vector(${dim}). Run db:reembed to repopulate.`,
);
await closeStorage();
process.exit(0);
