import { IngestionJobStatusSchema } from "@renkonos/core";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import * as React from "react";
import { z } from "zod";
import { fetchServerValue } from "~/server/response";
import {
  type BatchIngestItemResult,
  type EnqueueIngestWebResult,
  enqueueIngestText,
} from "~/server/services";
import { useBatchJobStatuses } from "./batch-use-job-statuses";
import {
  pasteToRows,
  type SubmitResult,
  uploadToRows,
} from "./upload-result-mapping";
import { useIngestionReadiness } from "./use-ingestion-readiness";
import { recentJobsKey } from "./use-web-ingestion-recent";

export type UploadSource = "file" | "paste";

const UploadItemResultSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    filename: z.string(),
    jobId: z.string(),
    status: IngestionJobStatusSchema,
    deduped: z.boolean(),
  }),
  z.object({
    ok: z.literal(false),
    filename: z.string(),
    message: z.string(),
  }),
]);

const UploadArtifactsResponseSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), results: z.array(UploadItemResultSchema) }),
  z.object({
    ok: z.literal(false),
    error: z.object({ code: z.string(), message: z.string() }),
  }),
]);

async function postUpload(
  workspaceId: string,
  files: File[],
  extractGraph: boolean,
  excludeGlobs: string,
): Promise<SubmitResult> {
  const form = new FormData();
  form.set("workspaceId", workspaceId);
  form.set("extractGraph", String(extractGraph));
  if (excludeGlobs.trim()) form.set("excludeGlobs", excludeGlobs);
  for (const file of files) form.append("file", file);
  const res = await fetch("/api/artifacts/upload", {
    method: "POST",
    body: form,
  });
  if (!res.ok) {
    return { ok: false, message: `Upload failed (HTTP ${res.status}).` };
  }
  const parsed = UploadArtifactsResponseSchema.safeParse(await res.json());
  if (!parsed.success) {
    return {
      ok: false,
      message: "Upload returned an unexpected response. Reload and try again.",
    };
  }
  if (!parsed.data.ok) {
    return { ok: false, message: parsed.data.error.message };
  }
  return uploadToRows(parsed.data);
}

type UploadSubmitCtx = {
  workspaceId: string;
  source: UploadSource;
  files: File[];
  pasted: string;
  title: string;
  extractGraph: boolean;
  excludeGlobs: string;
  qc: ReturnType<typeof useQueryClient>;
  onJobIdsChange?: (jobIds: string[]) => void;
  setRows: (rows: BatchIngestItemResult[] | null) => void;
  setError: (message: string | null) => void;
};

const useUploadSubmit = (ctx: UploadSubmitCtx) =>
  useMutation<SubmitResult, Error, void>({
    mutationFn: async () => {
      if (ctx.source === "file") {
        return postUpload(
          ctx.workspaceId,
          ctx.files,
          ctx.extractGraph,
          ctx.excludeGlobs,
        );
      }
      const result = await fetchServerValue<EnqueueIngestWebResult>(
        () =>
          enqueueIngestText({
            data: {
              workspaceId: ctx.workspaceId,
              title: ctx.title,
              content: ctx.pasted,
              extractGraph: ctx.extractGraph,
            },
          }),
        {
          ok: false,
          error: { code: "enqueue_empty_response", message: "No response." },
        },
      );
      return pasteToRows(result, ctx.title.trim() || "Pasted note");
    },
    onSuccess: (result) => {
      ctx.setRows(result.ok ? result.rows : null);
      ctx.setError(result.ok ? null : result.message);
      ctx.onJobIdsChange?.(
        result.ok
          ? result.rows.flatMap((row) => (row.ok ? [row.jobId] : []))
          : [],
      );
      if (result.ok) {
        void ctx.qc.invalidateQueries({
          queryKey: recentJobsKey(ctx.workspaceId),
        });
      }
    },
    onError: (err) => {
      ctx.setRows(null);
      ctx.setError(err.message);
    },
  });

export function useUploadIngestion(
  workspaceId: string,
  source: UploadSource,
  onJobIdsChange?: (jobIds: string[]) => void,
) {
  const qc = useQueryClient();
  const [files, setFiles] = React.useState<File[]>([]);
  const [pasted, setPasted] = React.useState("");
  const [title, setTitle] = React.useState("");
  const [extractGraph, setExtractGraph] = React.useState(false);
  const [excludeGlobs, setExcludeGlobs] = React.useState("");
  const [rows, setRows] = React.useState<BatchIngestItemResult[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const readiness = useIngestionReadiness(workspaceId, extractGraph);
  const statuses = useBatchJobStatuses(workspaceId, rows);

  const submit = useUploadSubmit({
    workspaceId,
    source,
    files,
    pasted,
    title,
    extractGraph,
    excludeGlobs,
    qc,
    onJobIdsChange,
    setRows,
    setError,
  });

  const ready = source === "file" ? files.length > 0 : pasted.trim().length > 0;

  return {
    files,
    setFiles,
    pasted,
    setPasted,
    title,
    setTitle,
    extractGraph,
    setExtractGraph,
    excludeGlobs,
    setExcludeGlobs,
    readiness,
    statuses,
    submit,
    ready,
    error,
  };
}
