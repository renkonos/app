import { artifactTypeForPath } from "@renkonos/core";

/**
 * Map a filename/path to a shiki language id (the set loaded by
 * `code-block.tsx`). Returns null for extensions we don't highlight —
 * callers fall back to markdown/plain rendering. Used by the artifact
 * viewer to syntax-highlight cloned source files (which carry their
 * path in `metadata.path`).
 */
const EXT_TO_LANGUAGE: Record<string, string> = {
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  tsx: "tsx",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "jsx",
  py: "python",
  go: "go",
  rs: "rust",
  sql: "sql",
  sh: "bash",
  bash: "bash",
  zsh: "bash",
  css: "css",
  scss: "css",
  html: "html",
  json: "json",
  yaml: "yaml",
  yml: "yaml",
  md: "markdown",
  mdx: "markdown",
};

/** Drop empty segments (`a//b` → `["a","b"]`). */
export const splitPathSegments = (value: string): string[] =>
  value.split("/").filter((segment) => segment.length > 0);

export function languageFromPath(path: string | undefined): string | null {
  if (!path) return null;
  const filename = path.split("/").at(-1) ?? "";
  const ext = filename.includes(".")
    ? (filename.split(".").at(-1) ?? "").toLowerCase()
    : "";
  return EXT_TO_LANGUAGE[ext] ?? null;
}

/** A highlightable code language (not markdown, not plain). */
export const isCodeLanguage = (language: string | null): language is string =>
  language !== null && language !== "markdown";

type SourcePathInput = {
  title: string;
  metadata?: unknown;
  /** Flattened path column (tree DTO); wins over metadata.path. */
  path?: string | null;
};

type DisplayArtifactTypeInput = SourcePathInput & {
  type: string;
};

type ArtifactPathMeta = {
  path?: unknown;
  repo?: unknown;
};

const pathMeta = (metadata: unknown): ArtifactPathMeta =>
  metadata && typeof metadata === "object"
    ? (metadata as ArtifactPathMeta)
    : {};

/** Repo-relative path from columns/metadata, or a slashy source-file title. */
export function sourcePathFromArtifact(
  input: SourcePathInput,
): string | undefined {
  if (typeof input.path === "string" && input.path.length > 0) {
    return input.path;
  }
  const path = pathMeta(input.metadata).path;
  if (typeof path === "string" && path.length > 0) return path;
  // HTTP repo ingest historically titled files `repo/path` with no path meta.
  if (input.title.includes("/") && languageFromPath(input.title)) {
    return input.title;
  }
  return undefined;
}

/**
 * Breadcrumb / tree segments for a source file: `[repo?, ...dirs, file]`.
 * Undefined when the artifact is not path-shaped (plain web title, etc.).
 */
export function sourcePathSegments(
  input: SourcePathInput,
): string[] | undefined {
  const meta = pathMeta(input.metadata);
  const path = sourcePathFromArtifact(input);
  if (!path) return undefined;
  const parts = splitPathSegments(path);
  if (parts.length === 0) return undefined;
  // metadata.path is repo-relative; prefix owner/name when present so crumbs
  // match the object-tree root (and don't double-prefix title fallbacks).
  const hasMetaPath = typeof meta.path === "string" && meta.path.length > 0;
  return typeof meta.repo === "string" && meta.repo.length > 0 && hasMetaPath
    ? [meta.repo, ...parts]
    : parts;
}

/**
 * Label for lists/detail chrome. HTTP-ingested repo files were stored as
 * `type: "web"`; when a source path is known, show code/markdown instead.
 */
export const displayArtifactType = (
  type: string,
  path: string | undefined,
): string => (type !== "web" || !path ? type : artifactTypeForPath(path));

/** Resolve path then relabel `web` → code/markdown when appropriate. */
export const displayArtifactTypeFor = (
  input: DisplayArtifactTypeInput,
): string => displayArtifactType(input.type, sourcePathFromArtifact(input));
