import { describe, expect, it } from "bun:test";

/**
 * `core` is the shared vocabulary every other package speaks (Zod schemas,
 * settings, domain types), so it must sit at the bottom of the dependency
 * graph: no `@renkonos/*` imports, no UI framework, no database client. The
 * rule that keeps it there is that a provider *id* and its settings block live
 * here while the provider *implementation* lives in its own package — see
 * docs/adr/0007-seams-not-framework.md.
 */

const IMPORT_SOURCE = /(?:from|import)\s*\(?\s*["']([^"']+)["']/g;

/** Runtime/UI dependencies that belong in an app or an adapter, never here. */
const FORBIDDEN_PREFIXES = [
  "@renkonos/",
  "react",
  "@tanstack/",
  "drizzle-orm",
  "@modelcontextprotocol/",
] as const;

type Violation = {
  file: string;
  source: string;
};

const isForbidden = (source: string): boolean =>
  FORBIDDEN_PREFIXES.some(
    (prefix) => source === prefix || source.startsWith(prefix),
  );

const importSources = (contents: string): string[] =>
  [...contents.matchAll(IMPORT_SOURCE)].map((match) => match[1] ?? "");

const collectViolations = async (): Promise<Violation[]> => {
  const glob = new Bun.Glob("**/*.ts");
  const violations: Violation[] = [];

  for await (const file of glob.scan({ cwd: import.meta.dir })) {
    if (file.endsWith(".spec.ts")) continue;
    const contents = await Bun.file(`${import.meta.dir}/${file}`).text();
    for (const source of importSources(contents).filter(isForbidden)) {
      violations.push({ file, source });
    }
  }

  return violations;
};

describe("@renkonos/core boundary", () => {
  it("imports no other @renkonos package and no UI/db framework", async () => {
    const violations = await collectViolations();
    expect(
      violations.map(({ file, source }) => `${file} -> ${source}`),
    ).toEqual([]);
  });

  it("declares no forbidden dependency in package.json", async () => {
    const manifest = await Bun.file(`${import.meta.dir}/package.json`).json();
    const declared = [
      ...Object.keys(manifest.dependencies ?? {}),
      ...Object.keys(manifest.peerDependencies ?? {}),
    ];
    expect(declared.filter(isForbidden)).toEqual([]);
  });

  it("stays private — no npm publishing surface (ADR 0007)", async () => {
    const manifest = await Bun.file(`${import.meta.dir}/package.json`).json();
    expect(manifest.private).toBe(true);
  });
});
