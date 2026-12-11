import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const STORAGE_ROOT = dirname(fileURLToPath(import.meta.url));

const hasDrizzleJournal = (dir: string): boolean =>
  existsSync(join(dir, "meta", "_journal.json"));

/**
 * Resolve `packages/storage/drizzle` for drizzle-orm's migrator.
 * Vite/TanStack SSR may bundle `@renkonos/storage` so `import.meta.dir` on
 * `index.ts` is not reliable; walk from this module's dir and repo root.
 */
export function resolveMigrationsFolder(): string {
  const candidates = [
    join(STORAGE_ROOT, "drizzle"),
    join(process.cwd(), "packages/storage/drizzle"),
    join(process.cwd(), "../packages/storage/drizzle"),
    join(process.cwd(), "../../packages/storage/drizzle"),
  ];

  for (const folder of candidates) {
    if (hasDrizzleJournal(folder)) return folder;
  }

  throw new Error(
    `Can't find storage drizzle meta/_journal.json (tried: ${candidates.join(", ")})`,
  );
}
