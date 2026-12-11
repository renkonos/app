import { afterAll, beforeAll, expect, test } from "bun:test";
import { ArtifactSchema, isOk } from "@renkonos/core";
import { ArtifactRepository } from "../index";
import {
  createTestWorkspace,
  setupTestDatabase,
  teardownTestDatabase,
} from "../test-helpers";

let artifactRepo: ArtifactRepository;

beforeAll(async () => {
  await setupTestDatabase();
  artifactRepo = new ArtifactRepository();
});
afterAll(teardownTestDatabase);

const makeArtifact = (workspaceId: string) =>
  ArtifactSchema.parse({
    id: crypto.randomUUID(),
    workspaceId,
    type: "markdown",
    title: "Original bytes",
    content: "# body",
    contentHash: `hash-${crypto.randomUUID()}`,
  });

test("setOriginal records sourcePath + mimeType on the row", async () => {
  const workspaceId = await createTestWorkspace("set-original");
  const artifact = makeArtifact(workspaceId);
  expect(isOk(await artifactRepo.createWithChunks(artifact, []))).toBe(true);

  const path = `/root/.renkonos/originals/${artifact.id}.pdf`;
  expect(
    isOk(
      await artifactRepo.setOriginal(
        artifact.id,
        workspaceId,
        path,
        "application/pdf",
      ),
    ),
  ).toBe(true);

  const found = await artifactRepo.findById(artifact.id, workspaceId);
  expect(isOk(found)).toBe(true);
  if (!isOk(found)) return;
  expect(found.value?.sourcePath).toBe(path);
  expect(found.value?.mimeType).toBe("application/pdf");
});

test("setOriginal is workspace-scoped", async () => {
  const workspaceId = await createTestWorkspace("set-original-scope");
  const otherWorkspaceId = await createTestWorkspace("set-original-other");
  const artifact = makeArtifact(workspaceId);
  expect(isOk(await artifactRepo.createWithChunks(artifact, []))).toBe(true);

  expect(
    isOk(
      await artifactRepo.setOriginal(
        artifact.id,
        otherWorkspaceId,
        "/tmp/evil.pdf",
        "application/pdf",
      ),
    ),
  ).toBe(true);

  const found = await artifactRepo.findById(artifact.id, workspaceId);
  expect(isOk(found)).toBe(true);
  if (!isOk(found)) return;
  expect(found.value?.sourcePath).toBeNull();
});
