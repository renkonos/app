/**
 * Artifact `type` for a repo-relative path. Markdown stays `markdown`;
 * every other text/source extension the repo filters allow is `code`.
 */
export function artifactTypeForPath(path: string): "markdown" | "code" {
  const filename = path.split("/").at(-1) ?? path;
  const ext = filename.includes(".")
    ? (filename.split(".").at(-1) ?? "").toLowerCase()
    : "";
  return ext === "md" || ext === "mdx" ? "markdown" : "code";
}
