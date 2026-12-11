import { afterAll, beforeAll, expect, test } from "bun:test";
import { ArtifactSchema, isOk } from "@renkonos/core";
import { ArtifactRepository } from "../repositories/artifact";
import {
  createTestWorkspace,
  setupTestDatabase,
  teardownTestDatabase,
} from "../test-helpers";

const repo = new ArtifactRepository();

beforeAll(setupTestDatabase);
afterAll(teardownTestDatabase);

test("ArtifactRepository CRUD operations", async () => {
  const artifactId = crypto.randomUUID();
  const workspaceId = await createTestWorkspace("artifact-repo");
  const artifact = ArtifactSchema.parse({
    id: artifactId,
    workspaceId,
    type: "text",
    title: "Repository Test",
    content: "Test Content",
    contentHash: "hash123",
  });

  // Create
  const createResult = await repo.create(artifact);
  expect(isOk(createResult)).toBe(true);

  // Find
  const findResult = await repo.findById(artifactId, workspaceId);
  expect(isOk(findResult)).toBe(true);
  if (isOk(findResult)) {
    const found = findResult.value;
    expect(found).not.toBeNull();
    expect(found?.title).toBe("Repository Test");
    expect(found?.contentHash).toBe("hash123");
  }

  // Delete
  const deleteResult = await repo.delete(artifactId, workspaceId);
  expect(isOk(deleteResult)).toBe(true);

  const findAfterDeleteResult = await repo.findById(artifactId, workspaceId);
  expect(isOk(findAfterDeleteResult)).toBe(true);
  if (isOk(findAfterDeleteResult)) {
    expect(findAfterDeleteResult.value).toBeNull();
  }
});
