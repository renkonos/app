/**
 * `bun catalog:outdated` — checks the bun catalog against the npm registry.
 *
 * The whole workspace pins shared deps in one place (`workspaces.catalog` in
 * the root `package.json`); every package references them with `"catalog:"`.
 * This prints the pinned version next to the registry `latest` so a bump is a
 * single informed edit.
 *
 *   bun catalog:outdated            # report only (default) — never writes
 *   bun catalog:outdated --apply    # rewrite behind pins to latest + bun install
 *
 * Report mode exits non-zero when anything is behind, so it can gate CI. The
 * range prefix is preserved on apply (`^1.6.19` → `^1.6.22`, exact stays exact).
 */
import { $ } from "bun";

import { dim, fromRoot, green, red, repoRoot, yellow } from "./lib";

const APPLY = process.argv
  .slice(2)
  .some((a) => a === "--apply" || a === "--upgrade");

type Row = {
  name: string;
  pinned: string;
  latest: string | null;
  behind: boolean;
  major: boolean;
};

/** Drops a range prefix (`^`, `~`, `>=`, …) to a bare `x.y.z` for comparison. */
const clean = (v: string): string => v.replace(/^[\^~>=<\s]+/, "").trim();

/** The range prefix (`^`, `~`, …) kept on apply so the pin style is preserved. */
const prefixOf = (v: string): string => v.match(/^[\^~>=<\s]+/)?.[0] ?? "";

const majorOf = (v: string): string => clean(v).split(".")[0] ?? "";

/** Escapes a package name for use inside a RegExp (handles scoped `@a/b`). */
const escapeRe = (s: string): string =>
  s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

async function latestVersion(name: string): Promise<string | null> {
  try {
    // Plain `/latest` manifest — note the abbreviated `vnd.npm.install-v1+json`
    // Accept header 406s on scoped (`@scope/name`) packages, so we don't set it.
    const res = await fetch(`https://registry.npmjs.org/${name}/latest`);
    if (!res.ok) return null;
    const body = (await res.json()) as { version?: string };
    return body.version ?? null;
  } catch {
    return null;
  }
}

const pkgPath = fromRoot("package.json");
const pkg = (await Bun.file(pkgPath).json()) as {
  workspaces?: { catalog?: Record<string, string> };
};
const catalog = pkg.workspaces?.catalog ?? {};
const names = Object.keys(catalog).sort();

if (names.length === 0) {
  console.log("No catalog deps found in workspaces.catalog.");
  process.exit(0);
}

const rows: Row[] = await Promise.all(
  names.map(async (name): Promise<Row> => {
    const pinned = catalog[name] ?? "";
    const latest = await latestVersion(name);
    const behind = latest != null && clean(pinned) !== latest;
    const major =
      latest != null && behind && majorOf(pinned) !== majorOf(latest);
    return { name, pinned, latest, behind, major };
  }),
);

const pad = (s: string, n: number) => s.padEnd(n);
const wName = Math.max(...names.map((n) => n.length), 7);
const wVer = Math.max(
  ...rows.map((r) => Math.max(r.pinned.length, (r.latest ?? "?").length)),
  6,
);

console.log(
  `\n${dim(`${pad("package", wName)}  ${pad("pinned", wVer)}  ${pad("latest", wVer)}`)}`,
);
for (const r of rows) {
  const latest = r.latest ?? "?";
  const mark = r.latest == null ? "?" : r.behind ? (r.major ? "⇪" : "↑") : "✓";
  const tint =
    r.latest == null ? dim : r.behind ? (r.major ? red : yellow) : green;
  console.log(
    `${tint(mark)} ${pad(r.name, wName)}  ${pad(r.pinned, wVer)}  ${tint(pad(latest, wVer))}`,
  );
}

const behind = rows.filter((r) => r.behind);
const unreachable = rows.filter((r) => r.latest == null);
const current = rows.length - behind.length - unreachable.length;
console.log(
  `\n${(behind.length === 0 ? green : yellow)(`${behind.length} behind`)}` +
    `, ${current} current` +
    (unreachable.length > 0
      ? `, ${dim(`${unreachable.length} unreachable`)}`
      : ""),
);

if (!APPLY) {
  console.log(
    dim(
      "Bump in workspaces.catalog (root package.json) then `bun install`, or re-run with --apply.",
    ),
  );
  process.exit(behind.length > 0 ? 1 : 0);
}

if (behind.length === 0) {
  console.log(dim("Nothing to apply."));
  process.exit(0);
}

// Apply: rewrite only the behind pins in place (preserving each range prefix
// and the rest of the file's formatting), then let bun relink the workspace.
let raw = await Bun.file(pkgPath).text();
for (const r of behind) {
  if (r.latest == null) continue;
  const next = `${prefixOf(r.pinned)}${r.latest}`;
  const line = new RegExp(
    `("${escapeRe(r.name)}"\\s*:\\s*)"${escapeRe(r.pinned)}"`,
  );
  raw = raw.replace(line, `$1"${next}"`);
  console.log(`${yellow("↑")} ${r.name}  ${r.pinned} → ${next}`);
}
await Bun.write(pkgPath, raw);

console.log(dim("Running bun install…"));
const install = await $`bun install`.cwd(repoRoot).nothrow();
process.exit(install.exitCode);
