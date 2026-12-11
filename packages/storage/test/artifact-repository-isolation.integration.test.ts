import { afterAll, beforeAll, describe, expect, test } from "bun:test";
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

describe("ArtifactRepository Isolation", () => {
  test("cannot find artifact from another profile", async () => {
    const id = crypto.randomUUID();
    const profileA = await createTestWorkspace("profile-a");
    const profileB = await createTestWorkspace("profile-b");

    const artifactA = ArtifactSchema.parse({
      id,
      workspaceId: profileA,
      type: "text",
      title: "Private A",
      content: "Secret content A",
      contentHash: "hA",
    });

    await repo.create(artifactA);

    // Should find with correct profile
    const foundA = await repo.findById(id, profileA);
    expect(isOk(foundA)).toBe(true);
    if (isOk(foundA)) {
      expect(foundA.value).not.toBeNull();
    }

    // Should NOT find with different profile
    const foundB = await repo.findById(id, profileB);
    expect(isOk(foundB)).toBe(true);
    if (isOk(foundB)) {
      expect(foundB.value).toBeNull();
    }
  });

  test("cannot delete artifact from another profile", async () => {
    const id = crypto.randomUUID();
    const profileA = await createTestWorkspace("profile-a-del");
    const profileB = await createTestWorkspace("profile-b-del");

    const artifactA = ArtifactSchema.parse({
      id,
      workspaceId: profileA,
      type: "text",
      title: "Private A",
      content: "Secret content A",
      contentHash: "hA2",
    });

    await repo.create(artifactA);

    // Delete with wrong profile should not work (or at least not delete the original)
    await repo.delete(id, profileB);

    // Should still exist for profile A
    const stillExists = await repo.findById(id, profileA);
    expect(isOk(stillExists)).toBe(true);
    if (isOk(stillExists)) {
      expect(stillExists.value).not.toBeNull();
    }

    // Cleanup
    await repo.delete(id, profileA);
  });
});
