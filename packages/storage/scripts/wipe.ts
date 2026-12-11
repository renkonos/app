#!/usr/bin/env bun

/**
 * Wipes all data from tables in the `public` schema.
 * Keeps schema/migrations intact; truncates rows and resets identities.
 */

import { SettingsSchema } from "@renkonos/core";
import { SQL } from "bun";

const settings = SettingsSchema.parse({});
const sql = new SQL({ url: settings.databaseUrl, prepare: false });

const tables = await sql`
  SELECT tablename
  FROM pg_tables
  WHERE schemaname = 'public'
`;

await sql`
  DO $$
  DECLARE r RECORD;
  BEGIN
    FOR r IN (SELECT tablename FROM pg_tables WHERE schemaname = 'public') LOOP
      EXECUTE 'TRUNCATE TABLE public.' || quote_ident(r.tablename) || ' RESTART IDENTITY CASCADE';
    END LOOP;
  END $$;
`;

console.log(`Wiped data from ${tables.length} public tables.`);
await sql.end();
