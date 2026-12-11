---
name: drizzle-flatten-migrations
description: >
  Flatten (squash) Drizzle ORM migrations into a single baseline migration file.
  Use when the user asks to "squash drizzle migrations", "flatten drizzle migrations",
  "reset drizzle migration history", or "consolidate schema migrations".
---

# drizzle-flatten-migrations

Drizzle Kit does not have a native `drizzle-kit squash` or `flatten` command. When a project accumulates dozens or hundreds of incremental migration files, flattening them into a single initial baseline migration (`0000_*.sql`) improves readability, deployment speed, and repository hygiene.

This skill provides a safe, step-by-step procedure to squash Drizzle migrations without breaking existing database environments.

---

## ⚠️ Critical Safety Warnings

- **Destructive to Migration History:** Flattening removes the incremental audit trail of past schema changes.
- **Requires Schema Parity:** The TypeScript Drizzle schema (`schema.ts` / schema packages) MUST exactly match the live database state in all target environments (local, staging, production) before squashing.
- **Database Tracking Table Mismatch:** Existing databases will attempt to run `0000_*.sql` on next startup unless their migration tracking table (`__drizzle_migrations` or `drizzle_migrations`) is manually synchronized.

---

## Standard Workflow: Flattening Migrations

### Step 1: Verify Schema Parity
Ensure your TypeScript schema definitions reflect the current database state.
```bash
# Verify no pending diffs exist before squashing
bunx drizzle-kit check
```
If there are uncommitted schema changes, generate or apply them first so the database and TypeScript code are in 100% agreement.

### Step 2: Back Up Migrations & Database
Create a temporary backup of your current migration directory before deleting files:
```bash
cp -r ./drizzle ./drizzle_backup_$(date +%Y%m%d)
```
*(Optionally perform a database dump if working on staging/production databases).*

### Step 3: Clear the Migration Directory
Remove all existing `.sql` files and the metadata directory from your Drizzle output folder (commonly `drizzle/`, `migrations/`, or `packages/storage/drizzle`):
```bash
rm -rf ./drizzle/*.sql ./drizzle/meta
```

### Step 4: Generate Consolidated Baseline Migration
Generate a single, fresh migration file from your complete Drizzle schema:
```bash
bunx drizzle-kit generate
```
This produces a single baseline file (e.g., `drizzle/0000_initial_schema.sql`) and a fresh `drizzle/meta/_journal.json`.

---

## Step 5: Synchronize Existing Databases

Existing databases already contain the tables defined in `0000_*.sql`. If Drizzle attempts to execute `0000_*.sql`, it will fail with `table already exists` errors.

Choose the appropriate strategy depending on the environment:

### Option A: Deployed Databases (Production / Staging)
To mark the flattened migration as already executed without running the DML/DDL again:

1. **Inspect the new migration record:**
   Open `drizzle/meta/_journal.json` to find the new migration `idx`, `hash`, and `created_at` timestamp.

2. **Clear and update the tracking table:**
   Connect to your database and execute SQL to clear previous migration entries and insert the new baseline record:

   ```sql
   -- For Postgres (Drizzle default tracking table: __drizzle_migrations)
   TRUNCATE TABLE __drizzle_migrations;

   INSERT INTO __drizzle_migrations (hash, created_at)
   VALUES ('<HASH_FROM_JOURNAL_JSON>', <CREATED_AT_TIMESTAMP>);
   ```
   *(Note: Table name may be `drizzle_migrations` or custom depending on your `drizzle.config.ts` configuration).*

### Option B: Local Development / Fresh Databases
For local development databases where wiping data is acceptable:
```bash
# Reset database and apply the new single baseline migration
bun run db:wipe
bunx drizzle-kit migrate
```

---

## Alternative: Dev Prototyping with `drizzle-kit push`

If you are in early development and do not require formal migration files:
```bash
# Sync TypeScript schema directly to the database without generating SQL files
bunx drizzle-kit push
```
Use `push` during rapid iteration, and only generate migration files when preparing for staging/production deployments.

---

## Verification Checklist

- [ ] `drizzle/` contains only `0000_*.sql` and `meta/_journal.json`.
- [ ] Running `bunx drizzle-kit generate` prints "No schema changes detected".
- [ ] Test migration run on a fresh database succeeds (`drizzle-kit migrate`).
- [ ] Test migration run on an updated existing database logs zero executed steps.
