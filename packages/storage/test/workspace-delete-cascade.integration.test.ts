import { afterAll, beforeAll, expect, test } from "bun:test";
import {
  ArtifactSchema,
  ChunkSchema,
  DEFAULT_WORKSPACE_ID,
  isErr,
  isOk,
} from "@renkonos/core";
import { getSql } from "../index";
import { ArtifactRepository } from "../repositories/artifact";
import { ChunkRepository } from "../repositories/chunk";
import { WorkspaceRepository } from "../repositories/workspace";
import {
  createTestWorkspace,
  setupTestDatabase,
  teardownTestDatabase,
} from "../test-helpers";

const workspaceRepo = new WorkspaceRepository();
const artifactRepo = new ArtifactRepository();
const chunkRepo = new ChunkRepository();

beforeAll(setupTestDatabase);
afterAll(teardownTestDatabase);

/** An artifact with one chunk, so the cascade has something to walk. */
async function seed(workspaceId: string, hash: string) {
  const artifact = ArtifactSchema.parse({
    id: crypto.randomUUID(),
    workspaceId,
    type: "text",
    title: "Cascade fixture",
    content: "body",
    contentHash: hash,
  });
  expect(isOk(await artifactRepo.create(artifact))).toBe(true);
  const chunk = ChunkSchema.parse({
    id: crypto.randomUUID(),
    artifactId: artifact.id,
    workspaceId,
    content: "body",
    index: 0,
    metadata: { kind: "prose" },
  });
  expect(isOk(await chunkRepo.createMany([chunk]))).toBe(true);
  return artifact;
}

test("deleteWithCascade empties the workspace and leaves no orphaned rows", async () => {
  const workspaceId = await createTestWorkspace("ws-delete-cascade");
  const artifact = await seed(workspaceId, "hash-cascade");

  const result = await workspaceRepo.deleteWithCascade(workspaceId);

  expect(isOk(result)).toBe(true);
  if (isOk(result)) {
    expect(result.value.workspaceId).toBe(workspaceId);
    expect(result.value.artifactsDeleted).toBe(1);
  }

  const sql = getSql();
  // Every workspace_id FK is NO ACTION, so a missed table shows up as a
  // surviving row rather than a database error.
  for (const table of [
    "artifacts",
    "chunks",
    "embeddings",
    "entities",
    "relations",
    "conversations",
    "ingestion_jobs",
    "query_traces",
  ]) {
    const rows = await sql`
      SELECT count(*)::int AS n FROM ${sql(table)} WHERE workspace_id = ${workspaceId}`;
    expect(rows[0]?.n, `${table} still has rows`).toBe(0);
  }

  // The workspace row itself is keyed by `id`, not `workspace_id`.
  const wsRows = await sql`
    SELECT count(*)::int AS n FROM workspaces WHERE id = ${workspaceId}`;
  expect(wsRows[0]?.n).toBe(0);

  // The chunk went with the artifact rather than being left dangling.
  const chunks = await chunkRepo.findByArtifactId(artifact.id, workspaceId);
  if (isOk(chunks)) expect(chunks.value).toHaveLength(0);
});

test("deleteWithCascade refuses the Default workspace", async () => {
  const result = await workspaceRepo.deleteWithCascade(DEFAULT_WORKSPACE_ID);

  expect(isErr(result)).toBe(true);
  if (isErr(result)) expect(result.error.message).toMatch(/Default workspace/);

  // Still there — a refusal, not a silent partial delete.
  const found = await workspaceRepo.findById(DEFAULT_WORKSPACE_ID);
  if (isOk(found)) expect(found.value?.id).toBe(DEFAULT_WORKSPACE_ID);
});

test("deleteWithCascade errors for a missing workspace", async () => {
  const result = await workspaceRepo.deleteWithCascade(crypto.randomUUID());
  expect(isErr(result)).toBe(true);
});

test("deleteWithCascade leaves other workspaces untouched", async () => {
  const doomed = await createTestWorkspace("ws-delete-doomed");
  const keeper = await createTestWorkspace("ws-delete-keeper");
  await seed(doomed, "hash-doomed");
  const kept = await seed(keeper, "hash-keeper");

  expect(isOk(await workspaceRepo.deleteWithCascade(doomed))).toBe(true);

  const survivor = await artifactRepo.findById(kept.id, keeper);
  if (isOk(survivor)) expect(survivor.value?.id).toBe(kept.id);
  const keeperRow = await workspaceRepo.findById(keeper);
  if (isOk(keeperRow)) expect(keeperRow.value?.id).toBe(keeper);
});
