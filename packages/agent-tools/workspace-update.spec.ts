import { describe, expect, it } from "bun:test";
import { okAsync } from "@onrails/result";
import type { Workspace, WorkspaceUpdateInput } from "@renkonos/core";
import type { AgentToolServices, ToolCtx } from "./types";
import {
  executeWorkspaceUpdate,
  workspaceUpdateInput,
} from "./workspace-update";

const CTX_WORKSPACE_ID = "00000000-0000-4000-8000-000000000001";
const OTHER_WORKSPACE_ID = "00000000-0000-4000-8000-0000000000ff";

const ctx: ToolCtx = { workspaceId: CTX_WORKSPACE_ID };

const workspace = (over: Partial<Workspace> = {}): Workspace =>
  ({
    id: CTX_WORKSPACE_ID,
    name: "Renamed",
    description: null,
    icon: null,
    themeId: null,
    embeddingProvider: null,
    embeddingModel: null,
    createdAt: new Date("2026-06-01T00:00:00.000Z"),
    updatedAt: new Date("2026-06-01T00:00:00.000Z"),
    ...over,
  }) as Workspace;

const makeServices = (
  patch: (
    input: WorkspaceUpdateInput,
  ) => ReturnType<AgentToolServices["workspaceRepo"]["patch"]>,
): AgentToolServices =>
  ({
    workspaceRepo: { patch } as unknown as AgentToolServices["workspaceRepo"],
  }) as AgentToolServices;

describe("executeWorkspaceUpdate", () => {
  it("patches the workspace from ctx, not from model args", async () => {
    let received: WorkspaceUpdateInput | undefined;
    const services = makeServices((input) => {
      received = input;
      return okAsync(workspace());
    });

    await executeWorkspaceUpdate({ name: "Renamed" }, services, ctx);

    expect(received?.workspaceId).toBe(CTX_WORKSPACE_ID);
  });

  it("cannot be steered at another workspace via tool input", () => {
    // The tool input schema rejects a model-supplied workspaceId outright, so
    // there is no path to target a foreign workspace.
    const parsed = workspaceUpdateInput.safeParse({
      workspaceId: OTHER_WORKSPACE_ID,
      name: "Hijacked",
    });
    expect(parsed.success).toBe(false);
  });
});
