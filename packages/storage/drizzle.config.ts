import { getEnv } from "@renkonos/core";
import { defineConfig } from "drizzle-kit";

/**
 * drizzle-kit reads this at CLI time (db:generate, db:push, db:studio).
 * It runs outside the runtime Settings pipeline, so we can't plumb
 * through SettingsLoader — but we still want a single typed env
 * surface, so we go through `@renkonos/core`'s `getEnv()` rather than
 * touching `process.env` directly.
 */
const DEFAULT_DATABASE_URL =
  "postgres://postgres:postgres@localhost:5432/postgres";

export default defineConfig({
  schema: "./schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url: getEnv().DATABASE_URL ?? DEFAULT_DATABASE_URL,
  },
});
