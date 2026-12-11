import { describe, expect, test } from "bun:test";
import { okAsync } from "@onrails/result";
import { estimateTokensFromChars } from "@renkonos/core";
import type {
  IngestionJobEventRepository,
  InsertIngestionJobEventInput,
} from "@renkonos/storage";
import { createInferenceTelemetry } from "./inference-telemetry";

describe("estimateTokensFromChars", () => {
  test("rounds up char count to tokens", () => {
    expect(estimateTokensFromChars(0)).toBe(0);
    expect(estimateTokensFromChars(4)).toBe(1);
    expect(estimateTokensFromChars(5)).toBe(2);
    expect(estimateTokensFromChars(8000)).toBe(2000);
  });
});

describe("createInferenceTelemetry error classification", () => {
  const collectFailedEvent = async (error: Error) => {
    const inserted: InsertIngestionJobEventInput[] = [];
    const eventRepo = {
      insert: (event: InsertIngestionJobEventInput) => {
        inserted.push(event);
        return okAsync(undefined);
      },
      listByJobId: () => okAsync([]),
      summarizePhaseDurations: () => okAsync([]),
    } as unknown as IngestionJobEventRepository;
    const telemetry = createInferenceTelemetry({ eventRepo });
    const handle = await telemetry.start({
      jobId: "00000000-0000-4000-8000-000000000001",
      workspaceId: "00000000-0000-4000-8000-000000000002",
      phase: "extraction.persist",
      inputChars: 100,
    });
    await telemetry.fail(handle, { error });
    const failed = inserted.at(-1);
    if (!failed) throw new Error("no failed event written");
    return failed;
  };

  test("classifies a wrapped db error by SQLSTATE, not message text", async () => {
    // Regression for issue #200: Drizzle's wrapper message dumps the SQL +
    // bound params; a param value "Tool" used to match the "tool" substring
    // and mislabel a deadlock as tool_output_missing.
    const dbError = Object.assign(
      new Error(
        "Failed query: INSERT INTO entities ...\nparams: S3,Tool,DynamoDB,Tool",
      ),
      {
        cause: Object.assign(new Error("deadlock detected"), {
          code: "40P01",
        }),
      },
    );
    const failed = await collectFailedEvent(dbError);
    expect(failed.errorCode).toBe("deadlock_detected");
  });

  test("still classifies provider errors by message substring", async () => {
    const failed = await collectFailedEvent(
      new Error("model returned no tool call"),
    );
    expect(failed.errorCode).toBe("tool_output_missing");
  });
});

describe("createInferenceTelemetry", () => {
  test("start and succeed write durable events without throwing", async () => {
    const inserted: unknown[] = [];
    const eventRepo = {
      insert: (event: InsertIngestionJobEventInput) => {
        inserted.push(event);
        return okAsync(undefined);
      },
      listByJobId: () => okAsync([]),
      summarizePhaseDurations: () => okAsync([]),
    } as unknown as IngestionJobEventRepository;
    const telemetry = createInferenceTelemetry({ eventRepo });

    const handle = await telemetry.start({
      jobId: "00000000-0000-4000-8000-000000000001",
      workspaceId: "00000000-0000-4000-8000-000000000002",
      phase: "embedding.chunk",
      inputChars: 100,
      model: "nomic-embed-text",
      provider: "ollama",
    });
    await telemetry.succeed(handle, { outputChars: 0 });

    expect(inserted).toHaveLength(2);
  });

  test("succeed records real provider usage and cost when present (#107)", async () => {
    const inserted: InsertIngestionJobEventInput[] = [];
    const eventRepo = {
      insert: (event: InsertIngestionJobEventInput) => {
        inserted.push(event);
        return okAsync(undefined);
      },
      listByJobId: () => okAsync([]),
      summarizePhaseDurations: () => okAsync([]),
    } as unknown as IngestionJobEventRepository;
    const telemetry = createInferenceTelemetry({ eventRepo });

    const handle = await telemetry.start({
      jobId: "00000000-0000-4000-8000-000000000001",
      workspaceId: "00000000-0000-4000-8000-000000000002",
      phase: "extraction.chunk",
      inputChars: 100,
    });
    await telemetry.succeed(handle, {
      outputChars: 40,
      actualInputTokens: 25,
      actualOutputTokens: 10,
      costUsd: 0.00042,
    });

    const succeeded = inserted.at(-1);
    if (!succeeded) throw new Error("no succeeded event written");
    expect(succeeded.actualInputTokens).toBe(25);
    expect(succeeded.actualOutputTokens).toBe(10);
    expect(succeeded.costUsd).toBe(0.00042);
  });
});
