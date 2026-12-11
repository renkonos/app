import { homedir } from "node:os";
import { join } from "node:path";
import { getEnv } from "../lib/env";

/** Per-file ceiling for manual uploads and web URL fetches (25 MiB). */
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

/** The RenkonOS instance home — `$RENKONOS_HOME` or `~/.renkonos`. */
export const renkonosHome = (): string =>
  getEnv().RENKONOS_HOME ?? join(homedir(), ".renkonos");

/** Directory where manual-upload bytes are staged until the worker extracts them. */
export const uploadsDir = (): string => join(renkonosHome(), "uploads");

/** Absolute path for one staged upload's bytes, keyed by an opaque upload id. */
export const uploadStagingPath = (uploadId: string): string =>
  join(uploadsDir(), uploadId);

/** Directory where original PDF/Markdown bytes live for the artifact's lifetime. */
export const originalsDir = (): string => join(renkonosHome(), "originals");

/** Durable path for an artifact's original bytes (`originals/<artifactId>.<ext>`). */
export const originalPath = (artifactId: string, ext: string): string =>
  join(originalsDir(), `${artifactId}.${ext}`);

/** A content type whose original bytes are worth keeping (issue #196). */
export type OriginalKind = {
  mimeType: "application/pdf" | "text/markdown";
  ext: "pdf" | "md";
};

const MARKDOWN_MIME_TYPES = new Set(["text/markdown", "text/x-markdown"]);
const MARKDOWN_FILE_EXT = /\.(md|markdown|mdx)$/i;

/**
 * Classifies whether a source file's original bytes should be persisted.
 * Only PDF and Markdown qualify — the two formats with a real "view the
 * original" use case. Browsers often report an empty mime type for `.md`
 * files, so the filename extension is a fallback signal.
 */
export function detectOriginalKind(
  mimeType: string,
  filename: string,
): OriginalKind | null {
  const mime = mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
  if (mime === "application/pdf" || /\.pdf$/i.test(filename)) {
    return { mimeType: "application/pdf", ext: "pdf" };
  }
  if (MARKDOWN_MIME_TYPES.has(mime) || MARKDOWN_FILE_EXT.test(filename)) {
    return { mimeType: "text/markdown", ext: "md" };
  }
  return null;
}
