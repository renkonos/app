import { describe, expect, it } from "bun:test";
import { errAsync, isErr, isOk, okAsync } from "@onrails/result";
import { SettingsSchema } from "@renkonos/core";
import type { AgentToolServices, ToolCtx } from "./types";
import { executeWorkspaceForget } from "./workspace-forget";

const CALLER_WORKSPACE = "00000000-0000-4000-8000-000000000099";
const TARGET_WORKSPACE = "11111111-1111-4111-8111-111111111111";

type Existing = { id: string; name: string } | null;

const makeServices = (existing: Existing, deleted: string[]) =>
  ({
    settings: SettingsSchema.parse({}),
    workspaceRepo: {
      findById: () => okAsync(existing),
      deleteWithCascade: (id: string) => {
        deleted.push(id);
        return okAsync({
          workspaceId: id,
          name: existing?.name ?? "",
          artifactsDeleted: 500,
          entitiesDeleted: 3729,
          conversationsDeleted: 0,
          ingestionJobsDeleted: 0,
          queryTracesDeleted: 0,
          podcastEpisodesDeleted: 0,
        });
      },
    } as unknown as AgentToolServices["workspaceRepo"],
  }) as AgentToolServices;

const ctx: ToolCtx = { workspaceId: CALLER_WORKSPACE };

describe("executeWorkspaceForget", () => {
  it("deletes when confirmName matches the workspace's name", async () => {
    const deleted: string[] = [];
    const result = await executeWorkspaceForget(
      { workspaceId: TARGET_WORKSPACE, confirmName: "hotpot-pool" },
      makeServices({ id: TARGET_WORKSPACE, name: "hotpot-pool" }, deleted),
      ctx,
    );

    expect(isOk(result)).toBe(true);
    if (isOk(result)) expect(result.value.artifactsDeleted).toBe(500);
    expect(deleted).toEqual([TARGET_WORKSPACE]);
  });

  it("refuses — and deletes nothing — when confirmName does not match", async () => {
    // The guard that turns a mistyped id into a refusal rather than an
    // unrecoverable deletion.
    const deleted: string[] = [];
    const result = await executeWorkspaceForget(
      { workspaceId: TARGET_WORKSPACE, confirmName: "hotpot-pool" },
      makeServices({ id: TARGET_WORKSPACE, name: "kermit" }, deleted),
      ctx,
    );

    expect(isErr(result)).toBe(true);
    if (isErr(result))
      expect(result.error.message).toMatch(/refusing to delete/);
    expect(deleted).toEqual([]);
  });

  it("is case-sensitive and whitespace-sensitive about the name", async () => {
    const deleted: string[] = [];
    for (const confirmName of ["Hotpot-Pool", " hotpot-pool", "hotpot-pool "]) {
      const result = await executeWorkspaceForget(
        { workspaceId: TARGET_WORKSPACE, confirmName },
        makeServices({ id: TARGET_WORKSPACE, name: "hotpot-pool" }, deleted),
        ctx,
      );
      expect(isErr(result)).toBe(true);
    }
    expect(deleted).toEqual([]);
  });

  it("errors when the workspace does not exist", async () => {
    const deleted: string[] = [];
    const result = await executeWorkspaceForget(
      { workspaceId: TARGET_WORKSPACE, confirmName: "hotpot-pool" },
      makeServices(null, deleted),
      ctx,
    );

    expect(isErr(result)).toBe(true);
    if (isErr(result)) expect(result.error.message).toMatch(/not found/);
    expect(deleted).toEqual([]);
  });

  it("targets the requested workspace, not the caller's own", async () => {
    // Deliberately unlike every other workspace tool, which reads
    // ctx.workspaceId — deleting the workspace you are scoped to is not the
    // operation anyone means.
    const deleted: string[] = [];
    await executeWorkspaceForget(
      { workspaceId: TARGET_WORKSPACE, confirmName: "hotpot-pool" },
      makeServices({ id: TARGET_WORKSPACE, name: "hotpot-pool" }, deleted),
      ctx,
    );

    expect(deleted).toEqual([TARGET_WORKSPACE]);
    expect(deleted).not.toContain(CALLER_WORKSPACE);
  });

  it("propagates a repository failure", async () => {
    const services = {
      settings: SettingsSchema.parse({}),
      workspaceRepo: {
        findById: () => okAsync({ id: TARGET_WORKSPACE, name: "hotpot-pool" }),
        deleteWithCascade: () =>
          errAsync(new Error("refusing to delete the Default workspace")),
      } as unknown as AgentToolServices["workspaceRepo"],
    } as AgentToolServices;

    const result = await executeWorkspaceForget(
      { workspaceId: TARGET_WORKSPACE, confirmName: "hotpot-pool" },
      services,
      ctx,
    );

    expect(isErr(result)).toBe(true);
  });
});
