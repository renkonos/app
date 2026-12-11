import type { Directory } from "@dagger.io/dagger";

/**
 * Single source of truth for the Bun version used by every Bun-based image
 * (dev, prod, and CI via bun-version-file). Reads the repo-root .bun-version
 * file so there is exactly one place to bump it.
 */
export async function bunVersion(source: Directory): Promise<string> {
  const raw = await source.file(".bun-version").contents();
  const version = raw.trim();
  if (!version) {
    throw new Error(
      ".bun-version is empty — expected a Bun version string (e.g. 1.4.0)",
    );
  }
  return version;
}

/**
 * Dagger CLI version to bake into the self-hosted runner image, read from
 * `dagger/dagger.json`'s `engineVersion`. A CLI older than the engine it drives
 * is the one skew that actually breaks builds, so the runner tracks the module
 * instead of carrying its own pin to forget about.
 */
export async function daggerVersion(source: Directory): Promise<string> {
  const raw = await source.file("dagger/dagger.json").contents();
  const engineVersion = (JSON.parse(raw) as { engineVersion?: string })
    .engineVersion;
  if (!engineVersion) {
    throw new Error("dagger/dagger.json has no engineVersion");
  }
  // The install script takes a bare version; dagger.json writes it "v0.21.7".
  return engineVersion.replace(/^v/, "");
}
