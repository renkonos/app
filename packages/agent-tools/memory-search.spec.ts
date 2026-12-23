import { describe, expect, it } from "bun:test";
import { okAsync, unwrapOr } from "@onrails/result";
import { executeMemorySearch, memorySearchOutput } from "./memory-search";
import type { AgentToolServices, ToolCtx } from "./types";

const TEST_WORKSPACE_ID = "00000000-0000-4000-8000-000000000099";
const ENTITY_A = "11111111-1111-4111-8111-111111111111";
const ENTITY_B = "22222222-2222-4222-8222-222222222222";
const RELATION = "55555555-5555-4555-8555-555555555555";

const ctx: ToolCtx = { workspaceId: TEST_WORKSPACE_ID };

const graphContext = {
  entities: [
    { id: ENTITY_A, name: "Ada", type: "Person", score: 1 },
    { id: ENTITY_B, name: "Engine", type: "Project", score: 0.5 },
  ],
  relations: [
    {
      id: RELATION,
      fromId: ENTITY_A,
      toId: ENTITY_B,
      type: "WORKS_ON",
      weight: 2.5,
      confidence: 0.8,
      validFrom: null,
      validTo: null,
    },
  ],
};

type ServiceOverrides = {
  onSearch?: (query: string, workspaceId: string, options: unknown) => void;
  onSearchWithGraphContext?: (
    query: string,
    workspaceId: string,
    options: unknown,
  ) => void;
  onGetEvidence?: (id: string, workspaceId: string) => void;
  onGetRelationPassages?: (ids: string[], workspaceId: string) => void;
  graphContextResult?: typeof graphContext | undefined;
};

const makeServices = (overrides?: ServiceOverrides): AgentToolServices =>
  ({
    searchService: {
      search: (query: string, workspaceId: string, options: unknown) => {
        overrides?.onSearch?.(query, workspaceId, options);
        return okAsync([]);
      },
      searchWithGraphContext: (
        query: string,
        workspaceId: string,
        options: unknown,
      ) => {
        overrides?.onSearchWithGraphContext?.(query, workspaceId, options);
        return okAsync({
          results: [],
          graphContext: overrides?.graphContextResult ?? graphContext,
        });
      },
    } as unknown as AgentToolServices["searchService"],
    graphService: {
      getEvidence: (id: string, workspaceId: string) => {
        overrides?.onGetEvidence?.(id, workspaceId);
        return okAsync([
          {
            artifact: {
              id: "33333333-3333-4333-8333-333333333333",
              title: "Doc",
            },
            chunk: {
              id: "44444444-4444-4444-8444-444444444444",
              content: "some evidence",
            },
          },
        ]);
      },
      getRelationPassages: (ids: string[], workspaceId: string) => {
        overrides?.onGetRelationPassages?.(ids, workspaceId);
        return okAsync(
          ids.map((relationId) => ({
            relationId,
            artifactId: "33333333-3333-4333-8333-333333333333",
            artifactTitle: "Doc",
            chunkId: "44444444-4444-4444-8444-444444444444",
            chunkContent: "Ada works on the engine",
          })),
        );
      },
    } as unknown as AgentToolServices["graphService"],
  }) as AgentToolServices;

describe("executeMemorySearch", () => {
  it("default scopes call searchWithGraphContext without isolateArm", async () => {
    let capturedOptions: Record<string, unknown> | undefined;
    const services = makeServices({
      onSearchWithGraphContext: (_query, _wsId, options) => {
        capturedOptions = options as Record<string, unknown>;
      },
    });

    const result = await executeMemorySearch(
      {
        query: "ada",
        scopes: ["artifacts", "graph"],
        limit: 5,
        includeEvidence: false,
      },
      services,
      ctx,
    );

    expect(unwrapOr(result, undefined)?.graphContext).toBeDefined();
    expect(capturedOptions?.isolateArm).toBeUndefined();
  });

  it("scopes: ['graph'] calls searchWithGraphContext with isolateArm: graph", async () => {
    let capturedOptions: Record<string, unknown> | undefined;
    const services = makeServices({
      onSearchWithGraphContext: (_query, _wsId, options) => {
        capturedOptions = options as Record<string, unknown>;
      },
    });

    await executeMemorySearch(
      { query: "ada", scopes: ["graph"], limit: 5, includeEvidence: false },
      services,
      ctx,
    );

    expect(capturedOptions?.isolateArm).toBe("graph");
  });

  it("passes asOf through to the search service", async () => {
    let graphOptions: Record<string, unknown> | undefined;
    let plainOptions: Record<string, unknown> | undefined;
    const services = makeServices({
      onSearchWithGraphContext: (_query, _wsId, options) => {
        graphOptions = options as Record<string, unknown>;
      },
      onSearch: (_query, _wsId, options) => {
        plainOptions = options as Record<string, unknown>;
      },
    });
    const asOf = "2024-03-01T00:00:00.000Z";

    await executeMemorySearch(
      {
        query: "ada",
        scopes: ["artifacts", "graph"],
        limit: 5,
        includeEvidence: false,
        asOf,
      },
      services,
      ctx,
    );
    await executeMemorySearch(
      {
        query: "ada",
        scopes: ["artifacts"],
        limit: 5,
        includeEvidence: false,
        asOf,
      },
      services,
      ctx,
    );

    expect(graphOptions?.asOf).toBe(asOf);
    expect(plainOptions?.asOf).toBe(asOf);
  });

  it("omits asOf when not given, leaving the service to default to now", async () => {
    let capturedOptions: Record<string, unknown> | undefined;
    const services = makeServices({
      onSearchWithGraphContext: (_query, _wsId, options) => {
        capturedOptions = options as Record<string, unknown>;
      },
    });

    await executeMemorySearch(
      {
        query: "ada",
        scopes: ["artifacts", "graph"],
        limit: 5,
        includeEvidence: false,
      },
      services,
      ctx,
    );

    expect(capturedOptions?.asOf).toBeUndefined();
  });

  it("scopes: ['artifacts'] calls plain search and omits graphContext", async () => {
    let searchCalled = false;
    let graphSearchCalled = false;
    const services = makeServices({
      onSearch: () => {
        searchCalled = true;
      },
      onSearchWithGraphContext: () => {
        graphSearchCalled = true;
      },
    });

    const result = await executeMemorySearch(
      { query: "ada", scopes: ["artifacts"], limit: 5, includeEvidence: false },
      services,
      ctx,
    );

    expect(searchCalled).toBe(true);
    expect(graphSearchCalled).toBe(false);
    const out = unwrapOr(result, undefined);
    expect(out?.graphContext).toBeUndefined();
    expect(memorySearchOutput.safeParse(out).success).toBe(true);
  });

  it("includeEvidence: true with non-empty entities fetches evidence per entity", async () => {
    const seenIds: string[] = [];
    const services = makeServices({
      onGetEvidence: (id) => {
        seenIds.push(id);
      },
    });

    const result = await executeMemorySearch(
      {
        query: "ada",
        scopes: ["artifacts", "graph"],
        limit: 5,
        includeEvidence: true,
      },
      services,
      ctx,
    );

    expect(seenIds).toEqual([ENTITY_A, ENTITY_B]);
    const out = unwrapOr(result, undefined);
    expect(out?.evidence?.length).toBe(2);
    expect(memorySearchOutput.safeParse(out).success).toBe(true);
  });

  it("includeEvidence: true returns the passage behind each relation", async () => {
    const batches: string[][] = [];
    const services = makeServices({
      onGetRelationPassages: (ids) => {
        batches.push(ids);
      },
    });

    const result = await executeMemorySearch(
      {
        query: "ada",
        scopes: ["artifacts", "graph"],
        limit: 5,
        includeEvidence: true,
      },
      services,
      ctx,
    );

    expect(batches).toEqual([[RELATION]]);
    const out = unwrapOr(result, undefined);
    expect(out?.graphContext?.relations[0]?.relationId).toBe(RELATION);
    expect(out?.relationEvidence).toMatchObject([
      { relationId: RELATION, chunkContent: "Ada works on the engine" },
    ]);
    expect(memorySearchOutput.safeParse(out).success).toBe(true);
  });

  it("includeEvidence: true with empty graph context skips evidence fetch", async () => {
    let getEvidenceCalled = false;
    const services = makeServices({
      onGetEvidence: () => {
        getEvidenceCalled = true;
      },
      graphContextResult: { entities: [], relations: [] },
    });

    const result = await executeMemorySearch(
      {
        query: "ada",
        scopes: ["artifacts", "graph"],
        limit: 5,
        includeEvidence: true,
      },
      services,
      ctx,
    );

    expect(getEvidenceCalled).toBe(false);
    const out = unwrapOr(result, undefined);
    expect(out?.evidence).toBeUndefined();
  });
});
