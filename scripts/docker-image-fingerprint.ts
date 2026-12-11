#!/usr/bin/env bun
/**
 * Content fingerprint for RenkonOS images (working tree, incl. uncommitted).
 *
 * Usage:
 *   bun run scripts/docker-image-fingerprint.ts app
 *   bun run scripts/docker-image-fingerprint.ts sidecar extraction-sidecar
 */
import { type ImageFingerprintKind, imageFingerprint } from "./lib/fingerprint";

const kind = process.argv[2] as ImageFingerprintKind | undefined;
if (kind !== "app" && kind !== "sidecar") {
  console.error("usage: docker-image-fingerprint.ts app|sidecar <dir>");
  process.exit(1);
}

try {
  const fp = await imageFingerprint(kind, process.argv[3]);
  process.stdout.write(`${fp}\n`);
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
