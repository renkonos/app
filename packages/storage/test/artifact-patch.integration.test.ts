import { afterAll, beforeAll, expect, test } from "bun:test";
import { ArtifactSchema, isErr, isOk } from "@renkonos/core";
import { getSql } from "../index";
import { ArtifactRepository } from "../repositories/artifact";
import { ChunkRepository } from "../repositories/chunk";
import {
  createTestWorkspace,
  setupTestDatabase,
  teardownTestDatabase,
} from "../test-helpers";

const repo = new ArtifactRepository();
const chunkRepo = new ChunkRepository();

beforeAll(setupTestDatabase);
afterAll(teardownTestDatabase);

const makeArtifact = (workspaceId: string, hash: string) =>
  ArtifactSchema.parse({
    id: crypto.randomUUID(),
    workspaceId,
    type: "note",
    title: "Original",
    content: "body text that must survive a rename",
    contentHash: hash,
    metadata: { source: "seed" },
  });

test("patch renames without touching content, hash, or chunks", async () => {
  const workspaceId = await createTestWorkspace("artifact-patch-rename");
  const artifact = makeArtifact(workspaceId, "hash-rename");
  expect(isOk(await repo.create(artifact))).toBe(true);

  const before = await repo.findById(artifact.id, workspaceId);
  const updatedAtBefore = isOk(before) ? before.value?.updatedAt : undefined;

  const patched = await repo.patch(artifact.id, workspaceId, {
    title: "Renamed",
  });

  expect(isOk(patched)).toBe(true);
  if (isOk(patched)) {
    expect(patched.value.title).toBe("Renamed");
    // The whole point: the body and its hash are untouched, so nothing
    // downstream needs re-chunking or re-embedding.
    expect(patched.value.content).toBe(artifact.content);
    expect(patched.value.contentHash).toBe("hash-rename");
    expect(patched.value.type).toBe("note");
    expect(patched.value.metadata).toEqual({ source: "seed" });
  }

  const chunks = await chunkRepo.findByArtifactId(artifact.id, workspaceId);
  if (isOk(chunks)) expect(chunks.value).toHaveLength(0);

  const after = await repo.findById(artifact.id, workspaceId);
  if (isOk(after) && updatedAtBefore) {
    expect(after.value?.updatedAt.getTime()).toBeGreaterThanOrEqual(
      updatedAtBefore.getTime(),
    );
  }
});

test("patch updates the generated title_tsv so lexical title search follows the rename", async () => {
  const workspaceId = await createTestWorkspace("artifact-patch-tsv");
  const artifact = makeArtifact(workspaceId, "hash-tsv");
  expect(isOk(await repo.create(artifact))).toBe(true);

  expect(
    isOk(await repo.patch(artifact.id, workspaceId, { title: "Kestrel" })),
  ).toBe(true);

  // `title_tsv` is a STORED generated column — this asserts a plain UPDATE
  // refreshes it, which is what lets search find the new title with no
  // re-embedding pass.
  const rows = await getSql()`
    SELECT title_tsv @@ plainto_tsquery('english', 'kestrel') AS hit
    FROM artifacts WHERE id = ${artifact.id}
  `;
  expect(rows[0]?.hit).toBe(true);
});

test("patch can change type and metadata independently", async () => {
  const workspaceId = await createTestWorkspace("artifact-patch-fields");
  const artifact = makeArtifact(workspaceId, "hash-fields");
  expect(isOk(await repo.create(artifact))).toBe(true);

  const typed = await repo.patch(artifact.id, workspaceId, {
    type: "documentation",
  });
  expect(isOk(typed)).toBe(true);
  if (isOk(typed)) {
    expect(typed.value.type).toBe("documentation");
    expect(typed.value.title).toBe("Original");
  }

  const tagged = await repo.patch(artifact.id, workspaceId, {
    metadata: { source: "manual" },
  });
  expect(isOk(tagged)).toBe(true);
  if (isOk(tagged)) {
    // Replace-whole, not merge — documented in the tool description.
    expect(tagged.value.metadata).toEqual({ source: "manual" });
    expect(tagged.value.type).toBe("documentation");
  }
});

test("patch rejects an empty patch rather than bumping updatedAt for nothing", async () => {
  const workspaceId = await createTestWorkspace("artifact-patch-empty");
  const artifact = makeArtifact(workspaceId, "hash-empty");
  expect(isOk(await repo.create(artifact))).toBe(true);

  const result = await repo.patch(artifact.id, workspaceId, {});
  expect(isErr(result)).toBe(true);
});

test("patch errors for a missing artifact", async () => {
  const workspaceId = await createTestWorkspace("artifact-patch-missing");
  const result = await repo.patch(crypto.randomUUID(), workspaceId, {
    title: "Ghost",
  });
  expect(isErr(result)).toBe(true);
});

test("patch is scoped to the workspace", async () => {
  const owner = await createTestWorkspace("artifact-patch-owner");
  const other = await createTestWorkspace("artifact-patch-other");
  const artifact = makeArtifact(owner, "hash-scope");
  expect(isOk(await repo.create(artifact))).toBe(true);

  const cross = await repo.patch(artifact.id, other, { title: "Hijacked" });
  expect(isErr(cross)).toBe(true);

  const found = await repo.findById(artifact.id, owner);
  if (isOk(found)) expect(found.value?.title).toBe("Original");
});
