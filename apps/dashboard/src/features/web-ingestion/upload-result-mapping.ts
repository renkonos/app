import type {
  BatchIngestItemResult,
  EnqueueIngestWebResult,
  UploadArtifactsResult,
} from "~/server/services";

export type SubmitResult =
  | { ok: true; rows: BatchIngestItemResult[] }
  | { ok: false; message: string };

/** Map the route's per-file result into the shared batch-row shape (filename → url). */
export function uploadToRows(result: UploadArtifactsResult): SubmitResult {
  if (!result.ok) return { ok: false, message: result.error.message };
  return {
    ok: true,
    rows: result.results.map((row) =>
      row.ok
        ? {
            ok: true,
            url: row.filename,
            jobId: row.jobId,
            status: row.status,
            deduped: row.deduped,
          }
        : { ok: false, url: row.filename, message: row.message },
    ),
  };
}

/** Map a single paste enqueue into one batch row, labelled by title. */
export const pasteToRows = (
  result: EnqueueIngestWebResult,
  label: string,
): SubmitResult =>
  !result.ok
    ? { ok: false, message: result.error.message }
    : {
        ok: true,
        rows: [
          {
            ok: true,
            url: label,
            jobId: result.jobId,
            status: result.status,
            deduped: result.deduped,
          },
        ],
      };
