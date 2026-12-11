import { expect, test } from "bun:test";
import { DEFAULT_WORKSPACE_ID } from "./domain/workspace";
import { ArtifactSchema } from "./index";

const testWorkspaceId = crypto.randomUUID();

test("ArtifactSchema validates correct data", () => {
  const validData = {
    id: crypto.randomUUID(),
    workspaceId: testWorkspaceId,
    type: "text",
    title: "Test",
    content: "Content",
    contentHash: "hash",
    metadata: {},
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const result = ArtifactSchema.safeParse(validData);
  expect(result.success).toBe(true);
  if (result.success) {
    expect(result.data.workspaceId).toBe(testWorkspaceId);
  }
});

test("ArtifactSchema provides default values", () => {
  const dataWithoutDefaults = {
    type: "text",
    title: "Test",
    content: "Content",
    contentHash: "hash",
  };

  const result = ArtifactSchema.safeParse(dataWithoutDefaults);
  expect(result.success).toBe(true);
  if (result.success) {
    expect(result.data.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
    expect(result.data.workspaceId).toBe(DEFAULT_WORKSPACE_ID);
  }
});

test("ArtifactSchema fails on invalid data", () => {
  const invalidData = {
    id: "not-a-uuid",
    type: "text",
  };

  const result = ArtifactSchema.safeParse(invalidData);
  expect(result.success).toBe(false);
});
