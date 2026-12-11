import type { Directory } from "@dagger.io/dagger";

/**
 * Derives a directory containing only the root + workspace manifests
 * (mirrors the old COPY --parents apps glob, BuildKit-labs), so the install
 * layer busts only on manifest changes.
 */
export const workspaceManifests = (source: Directory): Directory => source.filter({
    include: [
      "package.json",
      "bun.lock",
      "apps/*/package.json",
      "packages/*/package.json",
    ],
  });

/**
 * Fails the build with the exact offending directory name if any apps/*
 * or packages/* workspace member is missing a package.json — this is what
 * turns bun's opaque "Workspace dependency not found" into a build-time
 * failure that names the broken directory, instead of a silent COPY miss.
 */
export async function assertWorkspaceManifestsComplete(
  source: Directory,
): Promise<void> {
  for (const group of ["apps", "packages"]) {
    const entries = await source.directory(group).entries();
    for (const entry of entries) {
      const dirName = entry.replace(/\/$/, "");
      const memberDir = source.directory(`${group}/${dirName}`);
      const hasManifest = await memberDir.exists("package.json");
      if (!hasManifest) {
        throw new Error(
          `Workspace member "${group}/${dirName}" is missing a package.json — ` +
            "it will not be included in the workspace install and bun install " +
            `--frozen-lockfile will fail with an opaque "Workspace dependency not found" ` +
            "error the first time something depends on it. Add the manifest or remove the directory.",
        );
      }
    }
  }
}
