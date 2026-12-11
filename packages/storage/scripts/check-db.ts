#!/usr/bin/env bun

/**
 * Query the RenkonOS Postgres DB and print table counts.
 * Usage: bun run scripts/check-db.ts (from packages/storage) or bun packages/storage/scripts/check-db.ts (from repo root)
 * Uses DATABASE_URL from env or default postgres://postgres:postgres@localhost:5432/postgres
 */

import { isErr } from "@onrails/result";
import { SettingsLoader } from "@renkonos/core/settings-loader";
import { count } from "drizzle-orm";
import {
  artifacts,
  chunks,
  closeStorage,
  embeddings,
  entities,
  getDb,
  initializeStorage,
  relations,
} from "../index";

const loaded = await new SettingsLoader().load();
if (isErr(loaded)) {
  console.error("Failed to load settings:", loaded.error.message);
  process.exit(1);
}

initializeStorage(loaded.value);
const db = getDb();

const [artifactsRow, chunksRow, embeddingsRow, entitiesRow, relationsRow] =
  await Promise.all([
    db.select({ count: count() }).from(artifacts),
    db.select({ count: count() }).from(chunks),
    db.select({ count: count() }).from(embeddings),
    db.select({ count: count() }).from(entities),
    db.select({ count: count() }).from(relations),
  ]);

const a = Number(artifactsRow[0]?.count ?? 0);
const c = Number(chunksRow[0]?.count ?? 0);
const e = Number(embeddingsRow[0]?.count ?? 0);
const n = Number(entitiesRow[0]?.count ?? 0);
const r = Number(relationsRow[0]?.count ?? 0);

console.log("RenkonOS DB counts:");
console.log("artifacts:", a);
console.log("chunks:", c);
console.log("embeddings:", e);
console.log("entities:", n);
console.log("relations:", r);
console.log("");
const total = a + c + e + n + r;
if (total === 0) {
  console.log("No data in the database.");
} else {
  console.log("Total rows:", total);
}

await closeStorage();
process.exit(0);
