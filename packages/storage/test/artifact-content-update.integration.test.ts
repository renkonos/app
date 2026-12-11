import { afterAll, beforeAll, expect, test } from "bun:test";
import { ArtifactSchema, isErr, isOk } from "@renkonos/core";
import { ArtifactRepository } from "../repositories/artifact";
import {
  createTestWorkspace,
  setupTestDatabase,
  teardownTestDatabase,
} from "../test-helpers";

const repo = new ArtifactRepository();

beforeAll(setupTestDatabase);
afterAll(teardownTestDatabase);

const makeArtifact = (workspaceId: string, hash: string, content: string) =>
  ArtifactSchema.parse({
    id: crypto.randomUUID(),
    workspaceId,
    type: "text",
    title: "Original",
    content,
    contentHash: hash,
  });

test("updateContent replaces content + hash in place", async () => {
  const workspaceId = await createTestWorkspace("artifact-update-replace");
  const artifact = makeArtifact(workspaceId, "hash-old", "old content");
  expect(isOk(await repo.create(artifact))).toBe(true);

  const updated = await repo.updateContent(artifact.id, workspaceId, {
    content: "new content",
    contentHash: "hash-new",
    title: "Revised",
  });
  expect(isOk(updated)).toBe(true);
  if (isOk(updated)) {
    expect(updated.value.content).toBe("new content");
    expect(updated.value.contentHash).toBe("hash-new");
    expect(updated.value.title).toBe("Revised");
    expect(updated.value.id).toBe(artifact.id);
  }

  const found = await repo.findById(artifact.id, workspaceId);
  if (isOk(found)) {
    expect(found.value?.content).toBe("new content");
    expect(found.value?.contentHash).toBe("hash-new");
  }
});

test("updateContent errors when the new hash collides with another artifact", async () => {
  const workspaceId = await createTestWorkspace("artifact-update-collide");
  const a = makeArtifact(workspaceId, "hash-a", "content a");
  const b = makeArtifact(workspaceId, "hash-b", "content b");
  expect(isOk(await repo.create(a))).toBe(true);
  expect(isOk(await repo.create(b))).toBe(true);

  // Revising B to A's hash would collide on (workspace_id, content_hash).
  const result = await repo.updateContent(b.id, workspaceId, {
    content: "content a",
    contentHash: "hash-a",
  });
  expect(isErr(result)).toBe(true);

  // B is left untouched.
  const found = await repo.findById(b.id, workspaceId);
  if (isOk(found)) {
    expect(found.value?.contentHash).toBe("hash-b");
  }
});

test("updateContent errors for a missing artifact", async () => {
  const workspaceId = await createTestWorkspace("artifact-update-missing");
  const result = await repo.updateContent(crypto.randomUUID(), workspaceId, {
    content: "x",
    contentHash: "hash-x",
  });
  expect(isErr(result)).toBe(true);
});

test("updateContent re-applying the same hash is a no-op-ish success", async () => {
  const workspaceId = await createTestWorkspace("artifact-update-same-hash");
  const artifact = makeArtifact(workspaceId, "hash-same", "content");
  expect(isOk(await repo.create(artifact))).toBe(true);

  const result = await repo.updateContent(artifact.id, workspaceId, {
    content: "content",
    contentHash: "hash-same",
  });
  expect(isOk(result)).toBe(true);
  if (isOk(result)) {
    expect(result.value.contentHash).toBe("hash-same");
  }
});
