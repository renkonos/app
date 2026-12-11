#!/usr/bin/env bun

/**
 * Applies any pending migrations from `drizzle/` to the Postgres at
 * `DATABASE_URL`. Idempotent — drizzle skips already-applied migrations
 * via the `__drizzle_migrations` table.
 *
 * Usage:
 *   bun run packages/storage/scripts/migrate.ts          (from repo root)
 *   bun run scripts/migrate.ts                            (from packages/storage)
 */

import { isErr, match } from "@onrails/result";
import { redactUrlCredentials } from "@renkonos/core";
import { SettingsLoader } from "@renkonos/core/settings-loader";
import { initializeStorage, setupDatabase } from "../index";

const loaded = await new SettingsLoader().load();
if (isErr(loaded)) {
  console.error("Failed to load settings:", loaded.error.message);
  process.exit(1);
}
const settings = loaded.value;
console.log(
  `Applying migrations against ${redactUrlCredentials(settings.databaseUrl)} …`,
);
initializeStorage(settings);
const result = await setupDatabase();
match(
  result,
  () => {
    console.log("Migrations applied (or already up to date).");
    process.exit(0);
  },
  (err) => {
    console.error("Migration failed:", err.message);
    process.exit(1);
  },
);
