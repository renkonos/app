import { describe, expect, it } from "bun:test";
import { okAsync, unwrapOk } from "@onrails/result";
import type { SearchResult } from "@renkonos/search";
import {
  artifactSearchOutput,
  executeArtifactSearch,
  toHit,
} from "./artifact-search";
import type { AgentToolServices, ToolCtx } from "./types";

const TEST_WORKSPACE_ID = "00000000-0000-4000-8000-000000000099";
const FROM_ID = "11111111-1111-4111-8111-111111111111";
const TO_ID = "22222222-2222-4222-8222-222222222222";
const RELATION_ID = "55555555-5555-4555-8555-555555555555";

const ctx: ToolCtx = { workspaceId: TEST_WORKSPACE_ID };

const graphContext = {
  entities: [
    { id: FROM_ID, name: "Ada", type: "Person", score: 1 },
    { id: TO_ID, name: "Engine", type: "Project", score: 0.5 },
  ],
  relations: [
    {
      id: RELATION_ID,
      fromId: FROM_ID,
      toId: TO_ID,
      type: "WORKS_ON",
      weight: 2.5,
      confidence: 0.8,
      validFrom: null,
      validTo: null,
    },
  ],
};

const services = {
  searchService: {
    search: () => okAsync([]),
    searchWithGraphContext: () => okAsync({ results: [], graphContext }),
  } as unknown as AgentToolServices["searchService"],
} as AgentToolServices;

describe("executeArtifactSearch graph context passthrough (M5.4)", () => {
  it("passes relation weight and confidence through to the tool output", async () => {
    const out = unwrapOk(
      await executeArtifactSearch(
        { query: "ada", limit: 5, includeGraph: true },
        services,
        ctx,
      ),
    );
    const rel = out.graphContext?.relations[0];
    expect(rel?.weight).toBe(2.5);
    expect(rel?.confidence).toBe(0.8);
    // Mapped output conforms to the declared tool schema.
    expect(artifactSearchOutput.safeParse(out).success).toBe(true);
  });

  it("omits graphContext unless includeGraph is set (#205)", async () => {
    const out = unwrapOk(
      await executeArtifactSearch(
        { query: "ada", limit: 5, includeGraph: false },
        services,
        ctx,
      ),
    );
    expect(out.graphContext).toBeUndefined();
    expect(artifactSearchOutput.safeParse(out).success).toBe(true);
  });

  it("output schema requires weight and confidence on relations", () => {
    const withoutStrength = {
      results: [],
      graphContext: {
        entities: [],
        relations: [
          {
            relationId: RELATION_ID,
            fromId: FROM_ID,
            toId: TO_ID,
            type: "WORKS_ON",
            validFrom: null,
            validTo: null,
          },
        ],
      },
    };
    expect(artifactSearchOutput.safeParse(withoutStrength).success).toBe(false);
  });
});

describe("toHit distance sanitization", () => {
  const lexicalOnlyResult = {
    chunk: {
      id: FROM_ID,
      index: 0,
      content: "some content",
    },
    artifact: {
      id: TO_ID,
      title: "Some artifact",
      type: "note",
      metadata: {},
      createdAt: new Date("2026-12-01T00:00:00.000Z"),
      occurredAt: new Date("2023-05-29T15:01:00.000Z"),
    },
    // search-service's sentinel for a hit with no vector distance
    // (lexical/graph-only match).
    distance: Number.POSITIVE_INFINITY,
    hybridScore: 0.5,
  } as unknown as SearchResult;

  it("normalizes a non-finite distance to null instead of leaking Infinity", () => {
    const hit = toHit(lexicalOnlyResult);
    expect(hit.distance).toBeNull();
    // Infinity isn't valid JSON, and this crosses into a tool result — the
    // schema must accept the sanitized null.
    expect(
      artifactSearchOutput.shape.results.element.safeParse(hit).success,
    ).toBe(true);
  });

  it("returns when the content is about, and when it was recorded", () => {
    expect(toHit(lexicalOnlyResult)).toMatchObject({
      createdAt: "2026-12-01T00:00:00.000Z",
      occurredAt: "2023-05-29T15:01:00.000Z",
    });
    const undated = {
      ...lexicalOnlyResult,
      artifact: { ...lexicalOnlyResult.artifact, occurredAt: null },
    };
    expect(toHit(undated).occurredAt).toBeNull();
  });

  it("keeps a real vector distance unchanged", () => {
    const hit = toHit({ ...lexicalOnlyResult, distance: 0.21 } as SearchResult);
    expect(hit.distance).toBe(0.21);
  });
});
