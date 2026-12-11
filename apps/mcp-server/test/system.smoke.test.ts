import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { SettingsSchema } from "@renkonos/core";
import { IngestionJobWorker } from "@renkonos/ingestion";
import {
  createTestWorkspace,
  setupTestDatabase,
  teardownTestDatabase,
} from "@renkonos/storage/test-helpers";
import { RecallMCP } from "../server";

const settings = SettingsSchema.parse({
  databaseUrl:
    process.env.DATABASE_URL ||
    "postgres://postgres:postgres@localhost:5432/postgres",
  ollamaHost: process.env.RENKONOS_OLLAMA_HOST || "http://localhost:11434",
});

async function isOllamaReachable(host: string): Promise<boolean> {
  try {
    const response = await fetch(`${host}/api/tags`, {
      signal: AbortSignal.timeout(1000),
    });
    return response.ok;
  } catch {
    return false;
  }
}

const ollamaReachable = await isOllamaReachable(settings.ollamaHost);
const requireOllama = process.env.RECALLOS_REQUIRE_OLLAMA === "1";

if (!ollamaReachable && requireOllama) {
  throw new Error(
    `Ollama is not reachable at ${settings.ollamaHost}; ` +
      "unset RECALLOS_REQUIRE_OLLAMA to allow this suite to skip",
  );
}

if (!ollamaReachable) {
  console.warn(
    `Ollama is not reachable at ${settings.ollamaHost}; ` +
      "skipping real-inference smoke tests. Set RECALLOS_REQUIRE_OLLAMA=1 " +
      "to make this a hard failure.",
  );
}

const smokeDescribe = ollamaReachable ? describe : describe.skip;

smokeDescribe("RenkonOS System Smoke Test (Real Ollama)", () => {
  // Default service graph — these tests don't request graph extraction
  // (no `extractGraph: true` in any tool call), so the production
  // wiring is what we want. The previous over-the-top "build our own
  // services and assign them onto private fields" dance was a leftover
  // from before constructor-injection landed.
  const mcp = new RecallMCP(settings);

  let workspaceId = "";
  let otherWorkspaceId = "";

  // artifact_ingest{,_web} now go through ingestion_jobs; without a
  // worker draining that queue, the polling tool waits forever. Boot
  // a tight-loop worker that shares mcp's services so the queue and
  // the tool see the same DB rows.
  const workerController = new AbortController();
  let workerRun: Promise<void> | null = null;

  beforeAll(async () => {
    await setupTestDatabase();
    workspaceId = await createTestWorkspace("smoke-test-real");
    otherWorkspaceId = await createTestWorkspace("isolated-smoke");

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

  test("Full Happy Path: Ingest -> Search -> Retrieve", async () => {
    const ingestHandler = mcp.tools.get("artifact_ingest")?.handler;
    const searchHandler = mcp.tools.get("artifact_search")?.handler;

    expect(ingestHandler).toBeDefined();
    expect(searchHandler).toBeDefined();

    const ingestResult = await ingestHandler?.(
      {
        title: "E2E Neural Networks",
        type: "education",
        content:
          "Neural networks are a type of machine learning model that are modeled after the human brain.",
      },
      workspaceId,
    );

    expect(ingestResult).toBeDefined();
    if (ingestResult?.isError) {
      console.error(
        "DEBUG: Ingest Error:",
        JSON.stringify(ingestResult?.content, null, 2),
      );
    }

    expect(ingestResult?.isError).toBeUndefined();
    const ingestText = ingestResult?.content[0];
    if (ingestText && "text" in ingestText) {
      const parsed = JSON.parse(ingestText.text) as {
        artifactId: string;
        title: string;
        type: string;
      };
      expect(parsed.artifactId).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
      );
      expect(parsed.title).toBe("E2E Neural Networks");
      expect(parsed.type).toBe("education");
    } else {
      throw new Error("Invalid ingest result content");
    }

    const searchResult = await searchHandler?.(
      {
        query: "How are neural networks modeled?",
        limit: 1,
      },
      workspaceId,
    );

    expect(searchResult).toBeDefined();
    if (searchResult?.isError) {
      console.error(
        "DEBUG: Search Error:",
        JSON.stringify(searchResult?.content, null, 2),
      );
    }

    expect(searchResult?.isError).toBeUndefined();
    const searchText = searchResult?.content[0];
    if (searchText && "text" in searchText) {
      const parsed = JSON.parse(searchText.text) as {
        results: Array<{ artifactTitle: string; content: string }>;
      };
      expect(parsed.results.length).toBeGreaterThan(0);
      const top = parsed.results[0];
      expect(top?.artifactTitle).toBe("E2E Neural Networks");
      expect(top?.content).toContain("modeled after the human brain");
    } else {
      throw new Error("Invalid search result content");
    }

    const isolatedSearchResult = await searchHandler?.(
      {
        query: "neural networks",
      },
      otherWorkspaceId,
    );

    expect(isolatedSearchResult).toBeDefined();
    const isolatedText = isolatedSearchResult?.content[0];
    if (isolatedText && "text" in isolatedText) {
      const parsed = JSON.parse(isolatedText.text) as {
        results: unknown[];
      };
      expect(parsed.results).toEqual([]);
    } else {
      throw new Error("Invalid isolated search result content");
    }
  }, 30000);

  test("Web Ingestion Path: URL -> Fetch -> Index -> Search", async () => {
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";

    const ingestWebHandler = mcp.tools.get("artifact_ingest_web")?.handler;
    const searchHandler = mcp.tools.get("artifact_search")?.handler;

    expect(ingestWebHandler).toBeDefined();

    const ingestResult = await ingestWebHandler?.(
      {
        url: "https://example.com",
        extractGraph: false,
      },
      workspaceId,
    );

    expect(ingestResult).toBeDefined();
    expect(ingestResult?.isError).toBeUndefined();
    const ingestText = ingestResult?.content[0];
    if (ingestText && "text" in ingestText) {
      const parsed = JSON.parse(ingestText.text) as {
        artifactId: string;
        title: string;
        url: string;
      };
      expect(parsed.artifactId).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
      );
      expect(parsed.url).toBe("https://example.com");
    } else {
      throw new Error("Invalid web ingest result content");
    }

    const searchResult = await searchHandler?.(
      {
        query: "What is this domain used for in illustrative examples?",
        limit: 1,
      },
      workspaceId,
    );

    expect(searchResult).toBeDefined();
    expect(searchResult?.isError).toBeUndefined();
    const searchText = searchResult?.content[0];
    if (searchText && "text" in searchText) {
      const parsed = JSON.parse(searchText.text) as {
        results: Array<{ artifactTitle: string }>;
      };
      expect(parsed.results.length).toBeGreaterThan(0);
      expect(parsed.results[0]?.artifactTitle).toBe("Example Domain");
    } else {
      throw new Error("Invalid search result content");
    }
  }, 30000);
});
