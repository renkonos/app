#!/usr/bin/env bun
/**
 * Cross-compile RenkonOS backend apps into standalone binaries.
 * See docs/BINARY_DISTRIBUTABLES.md for caveats.
 */
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type { BunPlugin } from "bun";

type AppTarget = {
  entry: string;
  outName: string;
};

type BunTarget =
  | "bun-linux-x64"
  | "bun-linux-arm64"
  | "bun-darwin-x64"
  | "bun-darwin-arm64";

const APPS: AppTarget[] = [
  { entry: "apps/mcp-server/index.ts", outName: "renkonos-mcp-server" },
  {
    entry: "apps/ingestion-worker/index.ts",
    outName: "renkonos-ingestion-worker",
  },
  { entry: "apps/web-extractor/index.ts", outName: "renkonos-web-extractor" },
];

const TARGETS = (process.env.BINARY_TARGETS?.split(",") ?? [
  "bun-linux-x64",
  "bun-linux-arm64",
  "bun-darwin-x64",
  "bun-darwin-arm64",
]) as BunTarget[];

/** pdfjs reads DOMMatrix at import, so the shim must load before the app. */
const DOM_PRELOAD = join(
  import.meta.dir,
  "../packages/content-extract/compiled-dom-preload.ts",
);

/**
 * Prepends the DOM shim to the entry file. `--aot` rejects `--banner`, and a
 * wrapper entry would turn off the apps' `import.meta.main` guards.
 */
const domShimPlugin = (entry: string): BunPlugin => ({
  name: "dom-shim",
  setup(build) {
    build.onLoad({ filter: /index\.ts$/ }, async ({ path }) =>
      path === entry
        ? {
            loader: "ts",
            contents: `import ${JSON.stringify(DOM_PRELOAD)};\n${await Bun.file(path).text()}`,
          }
        : undefined,
    );
  },
});

/**
 * AOT cannot cross-compile, so only the host's own target gets it. macOS stays
 * on bytecode: AOT halves memory there too, but starts slower than bytecode.
 */
const usesAot = (target: BunTarget): boolean =>
  process.platform === "linux" && target === `bun-linux-${process.arch}`;

/** anydoc's per-platform native package for each target (glibc on Linux). */
const ANYDOC_NATIVE: Record<BunTarget, string> = {
  "bun-linux-x64": "@firecrawl/anydoc-linux-x64-gnu",
  "bun-linux-arm64": "@firecrawl/anydoc-linux-arm64-gnu",
  "bun-darwin-x64": "@firecrawl/anydoc-darwin-x64",
  "bun-darwin-arm64": "@firecrawl/anydoc-darwin-arm64",
};

/**
 * A cross-compiled binary embeds only native packages that are installed. A
 * plain `bun install` fetches the host's alone, so other targets would ship
 * without anydoc. Install with `--os='*' --cpu='*'` first.
 */
function assertNativeInstalled(targets: readonly BunTarget[]): void {
  const anydocDir = dirname(
    Bun.resolveSync(
      "@firecrawl/anydoc/package.json",
      join(import.meta.dir, "../packages/content-extract"),
    ),
  );
  const missing = targets
    .map((target) => ANYDOC_NATIVE[target])
    .filter((pkg) => {
      try {
        Bun.resolveSync(`${pkg}/package.json`, anydocDir);
        return false;
      } catch {
        return true;
      }
    });
  if (missing.length > 0) {
    throw new Error(
      `native packages missing: ${missing.join(", ")}. Run: bun install --os='*' --cpu='*'`,
    );
  }
}

const outRoot = process.env.BINARY_OUT_DIR ?? "dist/binaries";

const targetSuffix = (target: BunTarget): string => target.replace(/^bun-/, "");

async function compileApp(app: AppTarget, target: BunTarget): Promise<void> {
  const dir = join(outRoot, targetSuffix(target));
  await mkdir(dir, { recursive: true });
  const outfile = join(dir, app.outName);
  const entry = resolve(import.meta.dir, "..", app.entry);
  const aot = usesAot(target);
  await Bun.build({
    entrypoints: [entry],
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [domShimPlugin(entry)],
    ...(aot ? {} : { bytecode: true, format: "esm" as const }),
    // AOT turns .env loading off by default; the other targets have it on.
    compile: { target, outfile, aot, autoloadDotenv: true },
  });
  console.log(`built ${outfile} (${aot ? "aot" : "bytecode"})`);
}

assertNativeInstalled(TARGETS);

for (const target of TARGETS) {
  for (const app of APPS) {
    await compileApp(app, target);
  }
}
