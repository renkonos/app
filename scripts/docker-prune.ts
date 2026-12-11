#!/usr/bin/env bun
/**
 * RenkonOS Docker container, image, and cache hygiene.
 *
 * Usage:
 *   bun run docker:prune
 *   bun run docker:prune -- --no-down
 *   bun run docker:prune -- --all
 *   bun run docker:clean
 */
import { pruneDocker } from "./lib/docker";

let deepClean = false;
let noDown = false;
for (const arg of process.argv.slice(2)) {
  if (arg === "--all" || arg === "-a") deepClean = true;
  if (arg === "--no-down") noDown = true;
}

await pruneDocker({ deepClean, noDown });
