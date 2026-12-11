import { afterAll, beforeAll, expect, test } from "bun:test";
import {
  ArtifactSchema,
  ChunkSchema,
  EntitySchema,
  EvidenceSchema,
  isOk,
} from "@renkonos/core";
import { ArtifactRepository } from "../repositories/artifact";
import { ChunkRepository } from "../repositories/chunk";
import { EntityRepository } from "../repositories/entity";
import { RelationRepository } from "../repositories/relation";
import {
  createTestWorkspace,
  setupTestDatabase,
  teardownTestDatabase,
} from "../test-helpers";

const artifactRepo = new ArtifactRepository();
const chunkRepo = new ChunkRepository();
const entityRepo = new EntityRepository();
const relationRepo = new RelationRepository();

beforeAll(setupTestDatabase);
afterAll(teardownTestDatabase);

test("deleteOrphans removes only entities with no evidence and returns the count", async () => {
  const workspaceId = await createTestWorkspace("entity-orphans");

  // An artifact + chunk to anchor evidence against.
  const artifact = ArtifactSchema.parse({
    id: crypto.randomUUID(),
    workspaceId,
    type: "text",
    title: "Source",
    content: "content",
    contentHash: `hash-${crypto.randomUUID()}`,
  });
  expect(isOk(await artifactRepo.create(artifact))).toBe(true);

  const chunk = ChunkSchema.parse({
    id: crypto.randomUUID(),
    workspaceId,
    artifactId: artifact.id,
    content: "chunk text",
    index: 0,
    metadata: {},
  });
  expect(isOk(await chunkRepo.create(chunk))).toBe(true);

  // Anchored entity: has an evidence row → must survive.
  const anchored = await entityRepo.upsert(
    EntitySchema.parse({
      id: crypto.randomUUID(),
      workspaceId,
      name: "Anchored Entity",
      type: "Person",
    }),
  );
  expect(isOk(anchored)).toBe(true);
  if (!isOk(anchored)) return;

  // Orphan entity: no evidence → must be deleted.
  const orphan = await entityRepo.upsert(
    EntitySchema.parse({
      id: crypto.randomUUID(),
      workspaceId,
      name: "Orphan Entity",
      type: "Person",
    }),
  );
  expect(isOk(orphan)).toBe(true);
  if (!isOk(orphan)) return;

  const evidence = await relationRepo.createEvidence(
    EvidenceSchema.parse({
      id: crypto.randomUUID(),
      workspaceId,
      entityId: anchored.value.id,
      chunkId: chunk.id,
      metadata: {},
    }),
  );
  expect(isOk(evidence)).toBe(true);

  const result = await entityRepo.deleteOrphans(workspaceId);
  expect(isOk(result)).toBe(true);
  if (isOk(result)) {
    expect(result.value).toBe(1);
  }

  const survived = await entityRepo.findById(anchored.value.id, workspaceId);
  if (isOk(survived)) expect(survived.value).not.toBeNull();

  const gone = await entityRepo.findById(orphan.value.id, workspaceId);
  if (isOk(gone)) expect(gone.value).toBeNull();
});
