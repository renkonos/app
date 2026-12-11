/**
 * Which repository files are worth ingesting. Shared by the HTTP
 * enumerator (github-repo.ts) and the git-clone walker (@renkonos/ingestion)
 * so the two repo-ingestion paths filter identically.
 */

/** Default per-file byte ceiling; larger blobs are usually data/generated. */
export const DEFAULT_MAX_FILE_BYTES = 1024 * 1024;

/** Extension allowlist — text/source we can usefully extract + embed. */
export const TEXT_EXTENSIONS: ReadonlySet<string> = new Set([
  "md",
  "mdx",
  "txt",
  "rst",
  "adoc",
  "ts",
  "tsx",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "py",
  "go",
  "rs",
  "java",
  "kt",
  "rb",
  "php",
  "c",
  "h",
  "cpp",
  "hpp",
  "cs",
  "swift",
  "scala",
  "clj",
  "ex",
  "exs",
  "sh",
  "bash",
  "zsh",
  "json",
  "yaml",
  "yml",
  "toml",
  "ini",
  "cfg",
  "xml",
  "html",
  "css",
  "scss",
  "sql",
  "graphql",
  "proto",
]);

/** Path segments whose subtrees are skipped wholesale. */
export const VENDORED_DIRS: ReadonlySet<string> = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  "out",
  ".next",
  ".turbo",
  "vendor",
  "target",
  ".venv",
  "__pycache__",
  ".cache",
  "coverage",
]);

/** Generated lockfiles — noise for a knowledge base. */
export const LOCKFILES: ReadonlySet<string> = new Set([
  "bun.lock",
  "package-lock.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "Cargo.lock",
  "poetry.lock",
  "Gemfile.lock",
  "composer.lock",
]);

/**
 * True when a repo file should be ingested: within the size cap, not in a
 * vendored dir, not a lockfile, and a recognized text/source extension.
 */
export function isIngestibleRepoFile(
  path: string,
  size: number,
  maxFileBytes: number = DEFAULT_MAX_FILE_BYTES,
): boolean {
  if (size > maxFileBytes) return false;
  const segments = path.split("/");
  if (segments.some((s) => VENDORED_DIRS.has(s))) return false;
  const filename = segments.at(-1) ?? "";
  if (LOCKFILES.has(filename)) return false;
  const ext = filename.includes(".")
    ? (filename.split(".").at(-1) ?? "").toLowerCase()
    : "";
  return TEXT_EXTENSIONS.has(ext);
}

/**
 * Extensions valid inside a zip/folder bundle beyond plain source text —
 * binary/document formats the upload extractor registry can handle, unlike
 * git's clone walker which only ever reads files as UTF-8 text.
 */
export const BUNDLE_EXTRA_EXTENSIONS: ReadonlySet<string> = new Set([
  "pdf",
  "markdown",
  "text",
  "log",
  "csv",
  "tsv",
]);

/**
 * True when a zip/folder bundle entry should be ingested: same vendored-dir
 * and lockfile exclusions as a git clone, plus a broader extension allow
 * list (source text + upload-capable document formats) and a leading-dot
 * filter for OS/editor junk (`.DS_Store`, `.env`, ...) that has no business
 * being ingested from an uploaded archive.
 */
export function isIngestibleBundleEntry(
  path: string,
  size: number,
  maxFileBytes: number = DEFAULT_MAX_FILE_BYTES,
): boolean {
  if (size > maxFileBytes) return false;
  const segments = path.split("/");
  if (segments.some((s) => VENDORED_DIRS.has(s))) return false;
  const filename = segments.at(-1) ?? "";
  if (filename.startsWith(".")) return false;
  if (LOCKFILES.has(filename)) return false;
  const ext = filename.includes(".")
    ? (filename.split(".").at(-1) ?? "").toLowerCase()
    : "";
  return TEXT_EXTENSIONS.has(ext) || BUNDLE_EXTRA_EXTENSIONS.has(ext);
}
