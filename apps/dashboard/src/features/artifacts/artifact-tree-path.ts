import { splitPathSegments } from "~/lib/code-language";
import type { ArtifactTreeItem } from "~/server/services";

/**
 * Path under which an artifact lives in the tree. Prefer `repo` + `path`
 * metadata (git/zip expanders). Fall back to splitting a slashy title —
 * HTTP repo ingest historically stuffed `repo/path` into title only.
 * Always returns at least `[title]` so every row has a leaf.
 */
export function segmentsFor(item: ArtifactTreeItem): string[] {
  if (item.repo && item.path) {
    return [item.repo, ...splitPathSegments(item.path)];
  }
  if (item.path) return splitPathSegments(item.path);
  if (item.title.includes("/")) return splitPathSegments(item.title);
  return [item.title];
}
