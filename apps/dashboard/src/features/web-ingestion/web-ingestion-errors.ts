import { match } from "@onrails/pattern";
import type { IngestWebFailureError } from "~/server/services";

export const webIngestionErrorTitle = (
  code: IngestWebFailureError["code"],
): string =>
  match(code)
    .with("forbidden", () => "URL not allowed")
    .with("not_html", () => "Unsupported content type")
    .with("oversize", () => "Source too large")
    .with("parse_failed", () => "Couldn't extract content")
    .with("fetch_failed", () => "Couldn't reach the page")
    .otherwise(() => "Ingestion failed");

export const webIngestionErrorHelper = (
  code: IngestWebFailureError["code"],
): string =>
  match(code)
    .with(
      "forbidden",
      () =>
        "The URL points at a private or disallowed address. Use a public web URL.",
    )
    .with(
      "not_html",
      () =>
        "We ingest HTML pages, PDFs, Markdown, and plain text. Images, JSON, and other binaries are not supported.",
    )
    .with(
      "oversize",
      () =>
        "The source exceeds the 25 MiB size cap. Try a smaller file or upload it instead.",
    )
    .with(
      "parse_failed",
      () =>
        "Couldn't extract readable text from this source. JS-only pages, scanned PDFs, paywalled content, and home pages often hit this.",
    )
    .with(
      "fetch_failed",
      () =>
        "The remote server didn't respond, or returned an error status. This is usually transient.",
    )
    .otherwise(() => "Something went wrong inside the pipeline.");
