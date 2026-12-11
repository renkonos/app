import { beforeEach, describe, expect, it } from "bun:test";
import { errAsync, okAsync } from "@onrails/result";
import type { WorkspaceRepository } from "@renkonos/storage";
import {
  resetWorkspaceGateCache,
  workspaceToolGate,
} from "./workspace-tool-gate.js";

const WORKSPACE_ID = "00000000-0000-4000-8000-000000000001";

function fakeRepo(exists: boolean) {
  let calls = 0;
  const repo = {
    findById: (id: string) => {
      calls += 1;
      return exists
        ? okAsync({ id, name: "test" })
        : errAsync(new Error("not found"));
    },
    exists: (_id: string) => {
      calls += 1;
      return okAsync(exists);
    },
  } as unknown as WorkspaceRepository;
  return { repo, calls: () => calls };
}

describe("workspaceToolGate", () => {
  beforeEach(resetWorkspaceGateCache);

  it("skips the lookup entirely for exempt tools", async () => {
    const { repo, calls } = fakeRepo(true);

    expect(await workspaceToolGate("workspace_list", WORKSPACE_ID, repo)).toBe(
      null,
    );
    expect(await workspaceToolGate("health_check", WORKSPACE_ID, repo)).toBe(
      null,
    );
    expect(calls()).toBe(0);
  });

  it("queries once and serves the rest of the burst from cache", async () => {
    const { repo, calls } = fakeRepo(true);

    for (let i = 0; i < 5; i++) {
      expect(await workspaceToolGate("memory_search", WORKSPACE_ID, repo)).toBe(
        null,
      );
    }
    expect(calls()).toBe(1);
  });

  it("does not cache a missing workspace", async () => {
    const { repo, calls } = fakeRepo(false);

    const first = await workspaceToolGate("memory_search", WORKSPACE_ID, repo);
    const second = await workspaceToolGate("memory_search", WORKSPACE_ID, repo);

    expect(first?.isError).toBe(true);
    expect(second?.isError).toBe(true);
    expect(calls()).toBe(2);
  });
});
