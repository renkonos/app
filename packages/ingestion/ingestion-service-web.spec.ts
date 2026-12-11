import { describe, expect, test } from "bun:test";
import { isOk, okAsync } from "@onrails/result";
import type { Artifact, Chunk, Settings } from "@renkonos/core";
import type { InferenceProvider } from "@renkonos/inference";
import type {
  ArtifactRepository,
  ChunkRepository,
  EmbeddingRepository,
} from "@renkonos/storage";
import type { WebFetcher, WebPageContent } from "@renkonos/web";
import type { IngestionRunContext } from "./ingest-run-context";
import { IngestionService } from "./ingestion-service";

const WS = "00000000-0000-4000-8000-000000000098";

const PAGE = {
  url: "https://example.com/post",
  title: "Fetched title",
  content: "", // zero chunks → embed/extract phases no-op
  excerpt: "",
  byline: null,
  siteName: null,
} as unknown as WebPageContent;

/** Persistence echoes the artifact back; fetch returns {@link PAGE}. */
function makeService() {
  const created: Artifact[] = [];
  const artifactRepo = {
    createWithChunks: (artifact: Artifact, chunks: Chunk[]) => {
      created.push(artifact);
      return okAsync({ artifact, chunks, isNew: true });
    },
  } as unknown as ArtifactRepository;
  const webFetcher: WebFetcher = { fetch: () => okAsync(PAGE) };
  const service = new IngestionService(
    artifactRepo,
    {} as unknown as ChunkRepository,
    { insertMany: () => okAsync(undefined) } as unknown as EmbeddingRepository,
    { inference: { provider: "ollama" }, web: {} } as unknown as Settings,
    { inference: {} as unknown as InferenceProvider, webFetcher },
  );
  return { service, created };
}

const makeRunContext = (): IngestionRunContext => ({
  jobId: "job-1",
  telemetry: {
    start: () => Promise.reject(new Error("unused")),
    succeed: () => Promise.resolve(undefined),
    fail: () => Promise.resolve(undefined),
  },
  heartbeat: { currentPhase: "fetching" },
});

describe("IngestionService.ingestWeb", () => {
  test("threads runContext through to the pipeline (heartbeat + artifact id)", async () => {
    const { service } = makeService();
    const runContext = makeRunContext();

    const result = await service.ingestWeb({
      workspaceId: WS,
      url: PAGE.url,
      embeddingModel: "stub-model",
      runContext,
    });

    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(runContext.artifactId).toBe(result.value.artifact.id);
    expect(runContext.heartbeat.currentPhase).not.toBe("fetching");
  });

  test("title override wins and caller metadata merges over page metadata", async () => {
    const { service, created } = makeService();

    const result = await service.ingestWeb({
      workspaceId: WS,
      url: PAGE.url,
      title: "Override",
      metadata: { url: "caller-url", extra: 1 },
      embeddingModel: "stub-model",
    });

    expect(isOk(result)).toBe(true);
    expect(created[0]?.title).toBe("Override");
    expect(created[0]?.metadata).toMatchObject({ url: "caller-url", extra: 1 });
  });
});
