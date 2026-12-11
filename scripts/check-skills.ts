/**
 * `bun check:skills` — verifies every repo path and root script cited by
 * `.agents/skills/**\/SKILL.md` still resolves.
 *
 * The skills are agent-facing docs whose whole value is pointing at the right
 * file. Nothing links them to the code they describe, so a rename silently
 * rots them — a whole "Key files" section can miss every path without a single
 * failing test. This pins them to reality at `bun run check` time.
 *
 * Checked, per skill:
 *   - workspace-relative paths (`packages/…`, `apps/…`, `scripts/…`, …), globs
 *     included — a `*`/`**` pattern must match at least one file.
 *   - `bun run <script>` names, against the root `package.json` (a `--filter`
 *     invocation is resolved against that workspace's `package.json` instead).
 *     The `bun <script>` shorthand counts too — everything but Bun's own
 *     subcommands (`bun test`, `bun install`, …), which aren't scripts.
 *
 * Deliberately not checked: absolute host paths (`/opt/renkonos`), URLs, bare
 * filenames with no directory. Those aren't repo-relative facts, so their
 * accuracy can't be decided here. Gitignored paths are skipped for the same
 * reason — see `isGitIgnored`.
 */
import { readdir } from "node:fs/promises";

import { bold, cyan, dim, fromRoot, green, red } from "./lib";

const SKILLS_DIR = fromRoot(".agents/skills");

/** Top-level dirs a cited path may start with — the anchor that separates a
 *  repo path from an arbitrary slash-bearing token (`postgres://…`, `w/$id/…`). */
const ROOTS = [
  "packages",
  "apps",
  "scripts",
  "docs",
  "systemd",
  "dagger",
  ".github",
  ".agents",
];

const PATH_RE = new RegExp(
  String.raw`(?<![\w./-])((?:${ROOTS.join("|")})/[\w./*$@-]+)`,
  "g",
);
/** Bun's own subcommands — `bun test`, `bun install`, … are not package scripts,
 *  so the `bun <script>` shorthand must not check them against `package.json`. */
const BUN_SUBCOMMANDS =
  "run|test|install|add|remove|update|link|unlink|pm|x|create|init|build|repl|exec|outdated|publish|patch|upgrade|why";

const SCRIPT_RE = new RegExp(
  String.raw`bun (?:run (?:--filter (?<filter>\S+) )?(?<script>[\w:-]+)|(?!(?:${BUN_SUBCOMMANDS})(?![\w:-]))(?<shorthand>[\w:-]+))(?![\w:/-])`,
  "g",
);

type Finding = { skill: string; ref: string; kind: "path" | "script" };

const stripTrailingPunctuation = (s: string) => s.replace(/[.,;:)]+$/, "");

async function pathResolves(ref: string): Promise<boolean> {
  if (ref.includes("*")) {
    for await (const _ of new Bun.Glob(ref).scan({
      cwd: fromRoot("."),
      onlyFiles: false,
    }))
      return true;
    return false;
  }
  // A directory is a legitimate citation ("see `packages/storage/scripts`"),
  // and `Bun.file().exists()` is false for one — stat via readdir instead.
  if (await Bun.file(fromRoot(ref)).exists()) return true;
  return await readdir(fromRoot(ref)).then(
    () => true,
    () => false,
  );
}

/** Generated artifacts (eval result JSON, build output) are legitimate things
 *  for a skill to cite, but they only exist after the run that produces them —
 *  present on the machine that ran it, absent in a fresh CI checkout. Whether
 *  such a path is *stale* can't be decided from the filesystem, so treat
 *  gitignored as unverifiable rather than missing. */
async function isGitIgnored(ref: string): Promise<boolean> {
  const proc = Bun.spawn(["git", "check-ignore", "-q", ref], {
    cwd: fromRoot("."),
    stdout: "ignore",
    stderr: "ignore",
  });
  return (await proc.exited) === 0;
}

async function scriptsOf(pkgJson: string): Promise<Set<string>> {
  const f = Bun.file(pkgJson);
  if (!(await f.exists())) return new Set();
  const parsed = (await f.json()) as { scripts?: Record<string, string> };
  return new Set(Object.keys(parsed.scripts ?? {}));
}

/** `@renkonos/storage` → its `package.json`, via the workspace's own name field. */
async function workspaceManifest(name: string): Promise<string | null> {
  for await (const manifest of new Bun.Glob(
    "{apps,packages}/*/package.json",
  ).scan({ cwd: fromRoot(".") })) {
    const parsed = (await Bun.file(fromRoot(manifest)).json()) as {
      name?: string;
    };
    if (parsed.name === name) return fromRoot(manifest);
  }
  return null;
}

async function checkSkill(name: string, body: string): Promise<Finding[]> {
  const findings: Finding[] = [];
  const rootScripts = await scriptsOf(fromRoot("package.json"));

  const seenPaths = new Set<string>();
  for (const [, raw] of body.matchAll(PATH_RE)) {
    if (!raw) continue;
    const ref = stripTrailingPunctuation(raw);
    if (seenPaths.has(ref)) continue;
    seenPaths.add(ref);
    if (!(await pathResolves(ref)) && !(await isGitIgnored(ref)))
      findings.push({ skill: name, ref, kind: "path" });
  }

  const seenScripts = new Set<string>();
  for (const m of body.matchAll(SCRIPT_RE)) {
    const { filter, script, shorthand } = m.groups as {
      filter?: string;
      script?: string;
      shorthand?: string;
    };
    const ref = script ?? shorthand;
    if (!ref) continue;
    const key = `${filter ?? ""}:${ref}`;
    if (seenScripts.has(key)) continue;
    seenScripts.add(key);

    if (!filter) {
      if (!rootScripts.has(ref))
        findings.push({
          skill: name,
          ref: `bun ${script ? "run " : ""}${ref}`,
          kind: "script",
        });
      continue;
    }
    const manifest = await workspaceManifest(
      filter.replace(/^['"]|['"]$/g, ""),
    );
    if (!manifest) {
      findings.push({
        skill: name,
        ref: `bun run --filter ${filter} (no such workspace)`,
        kind: "script",
      });
      continue;
    }
    if (!(await scriptsOf(manifest)).has(ref))
      findings.push({
        skill: name,
        ref: `bun run --filter ${filter} ${ref}`,
        kind: "script",
      });
  }

  return findings;
}

const skills = (await readdir(SKILLS_DIR, { withFileTypes: true }))
  .filter((e) => e.isDirectory())
  .map((e) => e.name)
  .sort();

const findings: Finding[] = [];
let checked = 0;

for (const skill of skills) {
  const file = Bun.file(`${SKILLS_DIR}/${skill}/SKILL.md`);
  if (!(await file.exists())) {
    findings.push({ skill, ref: "SKILL.md missing", kind: "path" });
    continue;
  }
  checked += 1;
  findings.push(...(await checkSkill(skill, await file.text())));
}

if (findings.length === 0) {
  console.log(
    `${green("✓")} ${checked} skill${checked === 1 ? "" : "s"}: every cited path and script resolves`,
  );
  process.exit(0);
}

console.error(`${red(bold("✗ stale skill references"))}\n`);
for (const skill of new Set(findings.map((f) => f.skill))) {
  console.error(cyan(`.agents/skills/${skill}/SKILL.md`));
  for (const f of findings.filter((x) => x.skill === skill))
    console.error(`  ${red(f.ref)} ${dim(`(${f.kind} not found)`)}`);
  console.error("");
}
console.error(
  dim("Fix the reference, or drop it if the thing it described is gone.\n"),
);
process.exit(1);
