import { describe, expect, it } from "bun:test";
import { okAsync, unwrapOr } from "@onrails/result";
import { type ArtifactListOutput, executeArtifactList } from "./artifact-list";
import type { AgentToolServices, ToolCtx } from "./types";

const fallback: ArtifactListOutput = { artifacts: [], total: 0 };

const ctx: ToolCtx = { workspaceId: "00000000-0000-4000-8000-000000000099" };

type ArtifactRepoOverrides = Partial<{
  listPaginated: AgentToolServices["artifactRepo"]["listPaginated"];
  distinctTypes: AgentToolServices["artifactRepo"]["distinctTypes"];
}>;

const servicesWith = (overrides: ArtifactRepoOverrides) =>
  ({
    artifactRepo: {
      listPaginated: () => okAsync({ items: [], total: 0 }),
      distinctTypes: () => okAsync([]),
      ...overrides,
    },
  }) as unknown as AgentToolServices;

describe("executeArtifactList", () => {
  it("omits availableTypes when the type filter matches results", async () => {
    const services = servicesWith({
      listPaginated: () =>
        okAsync({
          items: [
            {
              id: "11111111-1111-4111-8111-111111111111",
              type: "note",
              title: "A note",
              createdAt: null,
            },
          ],
          total: 1,
        }),
    });
    const out = unwrapOr(
      await executeArtifactList(
        { type: "note", limit: 20, offset: 0 },
        services,
        ctx,
      ),
      fallback,
    );
    expect(out.availableTypes).toBeUndefined();
  });

  it("omits availableTypes when no type filter was passed, even with zero results", async () => {
    const services = servicesWith({});
    const out = unwrapOr(
      await executeArtifactList({ limit: 20, offset: 0 }, services, ctx),
      fallback,
    );
    expect(out.availableTypes).toBeUndefined();
  });

  it("surfaces the workspace's actual types when a type filter matches nothing", async () => {
    const services = servicesWith({
      distinctTypes: () => okAsync(["daily-journal", "note"]),
    });
    const out = unwrapOr(
      await executeArtifactList(
        { type: "journal", limit: 20, offset: 0 },
        services,
        ctx,
      ),
      fallback,
    );
    expect(out.availableTypes).toEqual(["daily-journal", "note"]);
    expect(out.total).toBe(0);
  });
});
