import { describe, expect, test } from "bun:test";
import type {
  EnqueueIngestWebResult,
  UploadArtifactsResult,
} from "~/server/services";
import { pasteToRows, uploadToRows } from "./upload-result-mapping";

describe("uploadToRows", () => {
  test("maps per-file results into batch rows (filename → url)", () => {
    const result: UploadArtifactsResult = {
      ok: true,
      results: [
        {
          ok: true,
          filename: "a.pdf",
          jobId: "j1",
          status: "queued",
          deduped: false,
        },
        { ok: false, filename: "b.docx", message: "unsupported" },
      ],
    };
    const mapped = uploadToRows(result);
    expect(mapped.ok).toBe(true);
    if (mapped.ok) {
      expect(mapped.rows[0]).toEqual({
        ok: true,
        url: "a.pdf",
        jobId: "j1",
        status: "queued",
        deduped: false,
      });
      expect(mapped.rows[1]).toEqual({
        ok: false,
        url: "b.docx",
        message: "unsupported",
      });
    }
  });

  test("preflight failure surfaces the message", () => {
    const result: UploadArtifactsResult = {
      ok: false,
      error: { code: "embedding_model_unset", message: "set a model" },
    };
    expect(uploadToRows(result)).toEqual({ ok: false, message: "set a model" });
  });
});

describe("pasteToRows", () => {
  test("wraps a single enqueue as one labelled row", () => {
    const result: EnqueueIngestWebResult = {
      ok: true,
      jobId: "j9",
      status: "queued",
      deduped: true,
    };
    expect(pasteToRows(result, "My note")).toEqual({
      ok: true,
      rows: [
        {
          ok: true,
          url: "My note",
          jobId: "j9",
          status: "queued",
          deduped: true,
        },
      ],
    });
  });

  test("enqueue failure surfaces the message", () => {
    const result: EnqueueIngestWebResult = {
      ok: false,
      error: { code: "extraction_model_unset", message: "no extractor" },
    };
    expect(pasteToRows(result, "x")).toEqual({
      ok: false,
      message: "no extractor",
    });
  });
});
