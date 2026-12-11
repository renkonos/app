#!/usr/bin/env bun
/**
 * Cross-compile RenkonOS backend apps into standalone binaries.
 * See docs/BINARY_DISTRIBUTABLES.md for caveats.
 */
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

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

import { COMPILED_DOM_BANNER } from "../packages/content-extract/compiled-dom-shim.ts";

const outRoot = process.env.BINARY_OUT_DIR ?? "dist/binaries";

const targetSuffix = (target: BunTarget): string => target.replace(/^bun-/, "");

async function compileApp(app: AppTarget, target: BunTarget): Promise<void> {
  const dir = join(outRoot, targetSuffix(target));
  await mkdir(dir, { recursive: true });
  const outfile = join(dir, app.outName);
  const proc = Bun.spawn(
    [
      "bun",
      "build",
      app.entry,
      "--compile",
      "--define",
      'process.env.NODE_ENV="production"',
      "--banner",
      COMPILED_DOM_BANNER,
      "--target",
      target,
      "--outfile",
      outfile,
    ],
    { stdout: "inherit", stderr: "inherit" },
  );
  const code = await proc.exited;
  if (code !== 0) {
    throw new Error(`compile failed: ${app.entry} @ ${target} (exit ${code})`);
  }
  console.log(`built ${outfile}`);
}

for (const target of TARGETS) {
  for (const app of APPS) {
    await compileApp(app, target);
  }
}
