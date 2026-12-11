/**
 * `bun check:server-fns` — verifies every dashboard server function declares
 * middleware.
 *
 * Server functions are RPC endpoints reachable on their own, independently of
 * whichever route renders the calling UI, so the root route's `beforeLoad`
 * redirect is route UX rather than the data boundary (issue #278). Each one
 * therefore has to chain `.middleware([authMiddleware])` — or
 * `.middleware([sessionMiddleware])` for the few that must answer before
 * login.
 *
 * Nothing in the type system requires this, and a new server function that
 * forgets it is silently public, so it is checked here instead. Start's own
 * types fix the method order (`middleware()` before `validator()` before
 * `handler()`), which is what makes "the call right after `createServerFn(…)`"
 * a sound thing to assert on.
 *
 * A Biome Grit plugin was tried first; its matching is non-adjacent, so it
 * both missed a bare `.handler()` and flagged an already-guarded chain.
 */
import { Glob } from "bun";
import { bold, cyan, dim, fromRoot, green, red } from "./lib";

const SRC_DIR = fromRoot("apps/dashboard/src");

export type Finding = {
  file: string;
  line: number;
  /** The method chained directly off `createServerFn(…)`, or null if none. */
  method: string | null;
};

/**
 * Matches a `createServerFn(...)` call and whatever method is chained onto it.
 * The argument list never contains a `)` of its own in practice — it is either
 * empty or a single object literal like `{ method: "GET" }`.
 */
const SERVER_FN = /createServerFn\s*\([^)]*\)\s*(?:\.\s*(\w+))?/g;

const lineOf = (source: string, index: number): number =>
  source.slice(0, index).split("\n").length;

export function findingsIn(file: string, source: string): Finding[] {
  const findings: Finding[] = [];
  for (const match of source.matchAll(SERVER_FN)) {
    const method = match[1] ?? null;
    if (method === "middleware") continue;
    findings.push({
      file,
      line: lineOf(source, match.index),
      method,
    });
  }
  return findings;
}

// The spec imports findingsIn; only a direct run scans the tree.
if (import.meta.main) {
  const files = new Glob("**/*.{ts,tsx}").scan({ cwd: SRC_DIR });
  const findings: Finding[] = [];
  let scanned = 0;

  for await (const relative of files) {
    // The spec for this check deliberately contains unguarded examples.
    if (relative.endsWith("check-server-fn-middleware.spec.ts")) continue;
    const source = await Bun.file(`${SRC_DIR}/${relative}`).text();
    if (!source.includes("createServerFn")) continue;
    scanned += 1;
    findings.push(...findingsIn(relative, source));
  }

  if (findings.length === 0) {
    console.log(
      `${green("✓")} ${scanned} file${scanned === 1 ? "" : "s"}: every server function declares middleware`,
    );
    process.exit(0);
  }

  console.error(`${red(bold("✗ unguarded server functions"))}\n`);
  for (const file of new Set(findings.map((f) => f.file))) {
    console.error(cyan(`apps/dashboard/src/${file}`));
    for (const f of findings.filter((x) => x.file === file)) {
      const chained = f.method ? `.${f.method}()` : "no method";
      console.error(`  ${red(`line ${f.line}`)} ${dim(`(${chained})`)}`);
    }
    console.error("");
  }
  console.error(
    dim(
      "Chain .middleware([authMiddleware]) from ~/server/middleware/session.\nUse .middleware([sessionMiddleware]) only if it must answer before login.\n",
    ),
  );
  process.exit(1);
}
