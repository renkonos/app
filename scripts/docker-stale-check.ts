#!/usr/bin/env bun
import { stdin as input, stdout as output } from "node:process";
/**
 * Warn when dangling / Tilt-tag image spam is piling up, offer light prune.
 * Used by explicit image-build workflows. Non-interactive (no TTY): warn only,
 * never block.
 *
 * Skip: RENKONOS_SKIP_STALE_IMAGE_CHECK=1
 */
import { createInterface } from "node:readline/promises";
import {
  countDanglingImages,
  countTiltTags,
  dockerReachable,
  imagesReclaimPercent,
  pruneDocker,
  staleImageReasons,
} from "./lib/docker";
import { yellow } from "./lib/paint";

if (process.env.RENKONOS_SKIP_STALE_IMAGE_CHECK === "1") {
  process.exit(0);
}

if (!(await dockerReachable())) {
  console.error("docker not reachable — skip stale image check");
  process.exit(0);
}

const reasons = staleImageReasons({
  dangling: await countDanglingImages(),
  tiltTags: await countTiltTags(),
  reclaimPercent: await imagesReclaimPercent(),
});

if (reasons.length === 0) {
  process.exit(0);
}

console.log(yellow(`⚠  Docker image hygiene: ${reasons.join(", ")}`));
console.log(
  "   (Tilt/Dagger rebuilds leave dangling layers; prune keeps the VM thin.)",
);

if (!input.isTTY || !output.isTTY) {
  console.log("   Non-interactive — run: bun run docker:prune");
  process.exit(0);
}

const rl = createInterface({ input, output });
const ans = (
  await rl.question("   Prune dangling images + build cache now? [y/N] ")
).trim();
rl.close();

if (/^(y|yes)$/i.test(ans)) {
  // --no-down: do not tear down a stack the user is about to bring up
  await pruneDocker({ noDown: true });
} else {
  console.log(
    "   Skipped. Later: bun run docker:prune   (or: just docker-prune)",
  );
}
