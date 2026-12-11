import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { fromNullable, isNone, type Maybe, none, unwrap } from "@onrails/maybe";
import { SettingsSchema } from "@renkonos/core";
import { IngestionJobWorker } from "@renkonos/ingestion";
import {
  createTestWorkspace,
  setupTestDatabase,
  teardownTestDatabase,
} from "@renkonos/storage/test-helpers";
import { bootstrapMCPServices, RecallMCP } from "../server";

type ExtractionSidecarEndpoint = {
  url: string;
};

function parseToolText<T>(content: unknown): T | null {
  if (
    !content ||
    typeof content !== "object" ||
    !("text" in content) ||
    typeof (content as { text: string }).text !== "string"
  ) {
    return null;
  }
  try {
    return JSON.parse((content as { text: string }).text) as T;
  } catch {
    return null;
  }
}

function entityIdFromGraphSearch(content: unknown): Maybe<string> {
  const parsed = parseToolText<{
    found: boolean;
    entity: { id: string } | null;
  }>(content);
  return !parsed?.found || !parsed.entity?.id
    ? none()
    : fromNullable(parsed.entity.id);
}

function firstRelationIdFromNeighborhood(content: unknown): Maybe<string> {
  const parsed = parseToolText<{
    relations: Array<{ relationId: string }>;
  }>(content);
  return fromNullable(parsed?.relations?.[0]?.relationId);
}

async function assertExtractionSidecarReady(
  sidecar: ExtractionSidecarEndpoint,
): Promise<void> {
  const response = await fetch(new URL("/ready", sidecar.url));
  if (!response.ok) {
    throw new Error(
      `Extraction sidecar is not ready: ${response.status} ${response.statusText}`,
    );
  }
}

describe("RenkonOS Graph Intelligence E2E", () => {
  // A configured sidecar is the production fast path. Keep an explicit LLM
  // escape hatch because GLiREL is not semantically equivalent to the LLM
  // extractor for every relation fixture.
  const configuredSidecar =
    process.env.RENKONOS_EXTRACTION_SIDECAR_URL &&
    process.env.RENKONOS_EXTRACTION_SIDECAR_TOKEN
      ? {
          url: process.env.RENKONOS_EXTRACTION_SIDECAR_URL,
          token: process.env.RENKONOS_EXTRACTION_SIDECAR_TOKEN,
          ...(process.env.RENKONOS_EXTRACTION_SIDECAR_MODEL
            ? { model: process.env.RENKONOS_EXTRACTION_SIDECAR_MODEL }
            : {}),
        }
      : undefined;
  const useExtractionSidecar =
    process.env.RENKONOS_E2E_USE_EXTRACTION_SIDECAR !== "0";
  const extractionSidecar = useExtractionSidecar
    ? configuredSidecar
    : undefined;

  const settings = SettingsSchema.parse({
    databaseUrl:
      process.env.DATABASE_URL ||
      "postgres://postgres:postgres@localhost:5432/postgres",
    ollamaHost: process.env.RENKONOS_OLLAMA_HOST || "http://localhost:11434",
    inference: {
      provider: "ollama",
      ollama: {
        completionModel: "gemma4:e4b",
        embeddingModel: "bge-m3:latest",
      },
      ...(extractionSidecar
        ? { extraction: { sidecar: extractionSidecar } }
        : {}),
    },
  });

  let mcp: RecallMCP;
  let workspaceId = "";
  const model = "gemma4:e4b";

  // The artifact_ingest tool now enqueues to ingestion_jobs and polls
  // for completion; without an in-process worker draining the queue,
  // every test would time out. We boot a tight-loop worker (100ms poll)
  // sharing the MCP server's repos so it sees the same DB rows the
  // tool just inserted, then abort it on teardown.
  const workerController = new AbortController();
  let workerRun: Promise<void> | null = null;

  beforeAll(async () => {
    if (extractionSidecar) {
      await assertExtractionSidecarReady(extractionSidecar);
    }
    await setupTestDatabase();
    workspaceId = await createTestWorkspace("graph-smoke-gemma4");
    const services = await bootstrapMCPServices(settings);
    mcp = new RecallMCP(settings, services);
    const worker = new IngestionJobWorker(
      mcp.services.ingestionJobRepo,
      mcp.services.ingestionService,
      { pollIntervalMs: 25 },
    );
    workerRun = worker.run(workerController.signal);
  });
  afterAll(async () => {
    workerController.abort();
    if (workerRun) await workerRun;
    await teardownTestDatabase();
  });

  test("Ingest with graph extraction creates entities and relations", async () => {
    const ingestHandler = mcp.tools.get("artifact_ingest")?.handler;
    const graphSearchHandler = mcp.tools.get("graph_search")?.handler;

    expect(ingestHandler).toBeDefined();
    expect(graphSearchHandler).toBeDefined();

    const ingestResult = await ingestHandler?.(
      {
        title: "Computing History",
        type: "text",
        content:
          "Alan Turing invented the Turing Machine while working at Bletchley Park.",
        extractGraph: true,
        model,
      },
      workspaceId,
    );

    expect(ingestResult).toBeDefined();
    expect(ingestResult?.isError).toBeUndefined();

    const searchResult = await graphSearchHandler?.(
      { query: "Alan Turing" },
      workspaceId,
    );

    expect(searchResult).toBeDefined();
    expect(searchResult?.isError).toBeUndefined();
    const searchText = searchResult?.content[0];
    if (searchText && "text" in searchText) {
      expect(searchText.text).toContain("Alan Turing");
    } else {
      throw new Error("Invalid search result content");
    }
  }, 60000);

  test("Graph Traversal and Evidence Discovery", async () => {
    const ingestHandler = mcp.tools.get("artifact_ingest")?.handler;
    const graphSearchHandler = mcp.tools.get("graph_search")?.handler;
    const neighborhoodHandler = mcp.tools.get(
      "graph_get_neighborhood",
    )?.handler;
    const evidenceHandler = mcp.tools.get("graph_get_evidence")?.handler;

    expect(ingestHandler).toBeDefined();
    expect(graphSearchHandler).toBeDefined();
    expect(neighborhoodHandler).toBeDefined();
    expect(evidenceHandler).toBeDefined();

    await ingestHandler?.(
      {
        title: "Project Alpha",
        type: "text",
        content: "Bob uses TypeScript to build Project Alpha.",
        extractGraph: true,
        model,
      },
      workspaceId,
    );

    const bobResult = await graphSearchHandler?.({ query: "Bob" }, workspaceId);
    expect(bobResult).toBeDefined();
    const bobContent = bobResult?.content[0];
    if (!bobContent || !("text" in bobContent)) {
      throw new Error("No Bob content");
    }

    expect(bobContent.text).toContain("Bob");
    const bobMaybe = entityIdFromGraphSearch(bobContent);
    if (isNone(bobMaybe)) throw new Error("No Bob entity ID in result");
    const bobId = unwrap(bobMaybe);

    const neighborhoodResult = await neighborhoodHandler?.(
      { entityId: bobId },
      workspaceId,
    );
    expect(neighborhoodResult).toBeDefined();
    const neighborhoodContent = neighborhoodResult?.content[0];
    if (!neighborhoodContent || !("text" in neighborhoodContent)) {
      throw new Error("No neighborhood content");
    }

    const neighborhood = parseToolText<{
      entity: { name: string };
      relations: unknown[];
    }>(neighborhoodContent);
    expect(neighborhood?.entity.name).toBe("Bob");
    expect((neighborhood?.relations.length ?? 0) > 0).toBe(true);

    const relMaybe = firstRelationIdFromNeighborhood(neighborhoodContent);
    if (isNone(relMaybe))
      throw new Error("No relation ID in neighborhood content");
    const relId = unwrap(relMaybe);

    const evidenceResult = await evidenceHandler?.({ id: relId }, workspaceId);
    expect(evidenceResult).toBeDefined();
    const evidenceContent = evidenceResult?.content[0];
    if (!evidenceContent || !("text" in evidenceContent)) {
      throw new Error("No evidence content");
    }

    expect(evidenceContent.text).toContain("Bob uses TypeScript");
  }, 60000);

  test("Entity Merging consolidates nodes and relations", async () => {
    const ingestHandler = mcp.tools.get("artifact_ingest")?.handler;
    const graphSearchHandler = mcp.tools.get("graph_search")?.handler;
    const mergeHandler = mcp.tools.get("graph_merge_entities")?.handler;
    const neighborhoodHandler = mcp.tools.get(
      "graph_get_neighborhood",
    )?.handler;

    expect(ingestHandler).toBeDefined();
    expect(graphSearchHandler).toBeDefined();
    expect(mergeHandler).toBeDefined();
    expect(neighborhoodHandler).toBeDefined();

    const name1 = "Captain Ahab";
    const name2 = "Moby Dick";

    await ingestHandler?.(
      {
        title: "Ahab Bio",
        type: "text",
        content: `${name1} is the captain of the Pequod.`,
        extractGraph: true,
      },
      workspaceId,
    );

    await ingestHandler?.(
      {
        title: "Whale Bio",
        type: "text",
        content: `${name2} lives in the Pacific Ocean.`,
        extractGraph: true,
      },
      workspaceId,
    );

    const res1 = await graphSearchHandler?.({ query: name1 }, workspaceId);
    const res1Content = res1?.content[0];
    if (!res1Content || !("text" in res1Content)) throw new Error("No res1");
    const m1 = entityIdFromGraphSearch(res1Content);
    if (isNone(m1)) throw new Error("No entity ID for name1 in result");
    const id1 = unwrap(m1);

    const res2 = await graphSearchHandler?.({ query: name2 }, workspaceId);
    const res2Content = res2?.content[0];
    if (!res2Content || !("text" in res2Content)) throw new Error("No res2");
    const m2 = entityIdFromGraphSearch(res2Content);
    if (isNone(m2)) throw new Error("No entity ID for name2 in result");
    const id2 = unwrap(m2);

    const targetId = id1;
    if (id1 !== id2) {
      const mergeRes = await mergeHandler?.(
        { sourceId: id2, targetId },
        workspaceId,
      );
      expect(mergeRes).toBeDefined();
      expect(mergeRes?.isError).toBeUndefined();
    }

    const neighborhood = await neighborhoodHandler?.(
      { entityId: targetId },
      workspaceId,
    );
    const neighborhoodContent = neighborhood?.content[0];
    if (!neighborhoodContent || !("text" in neighborhoodContent)) {
      throw new Error("No neighborhood");
    }
    expect(neighborhoodContent.text).toContain("Pacific Ocean");

    const aliasSearch = await graphSearchHandler?.(
      { query: name2 },
      workspaceId,
    );
    const aliasSearchContent = aliasSearch?.content[0];
    if (!aliasSearchContent || !("text" in aliasSearchContent)) {
      throw new Error("No alias search content");
    }
    expect(aliasSearchContent.text).toContain(targetId);
  }, 60000);
});
