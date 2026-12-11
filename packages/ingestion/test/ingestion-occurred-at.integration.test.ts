import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { EMBEDDING_DIMENSION, isOk, SettingsSchema } from "@renkonos/core";
import { type InferenceProvider, ok, okAsync } from "@renkonos/inference";
import {
  ArtifactRepository,
  ChunkRepository,
  EmbeddingRepository,
} from "@renkonos/storage";
import {
  createTestWorkspace,
  setupTestDatabase,
  teardownTestDatabase,
} from "@renkonos/storage/test-helpers";
import { IngestionService } from "../ingestion-service";

/**
 * Event time at ingest (issue #250): the artifact's `occurred_at` is when the
 * content is about, `created_at` stays when RenkonOS learned it.
 */
describe("IngestionService event time", () => {
  const settings = SettingsSchema.parse({});

  const mockInference: InferenceProvider = {
    getDefaultEmbeddingModel: () => ok("nomic-embed-text"),
    verifyAvailability: () => okAsync(undefined),
    embed: () => okAsync(new Array(EMBEDDING_DIMENSION).fill(0.1)),
    embedBatch: (texts) =>
      okAsync(texts.map(() => new Array(EMBEDDING_DIMENSION).fill(0.1))),
    complete: () => okAsync("mock response"),
    chat: () => okAsync({ content: "mock response" }),
  };

  const makeService = (artifactRepo: ArtifactRepository) =>
    new IngestionService(
      artifactRepo,
      new ChunkRepository(),
      new EmbeddingRepository(),
      settings,
      { inference: mockInference },
    );

  beforeAll(setupTestDatabase);
  afterAll(teardownTestDatabase);

  test("a 2019 frontmatter date becomes the artifact's event time", async () => {
    const artifactRepo = new ArtifactRepository();
    const service = makeService(artifactRepo);
    const workspaceId = await createTestWorkspace("service-occurred-at");

    const dated = await service.ingest({
      workspaceId,
      title: "Old Journal",
      type: "daily-journal",
      content:
        "---\ntitle: Old Journal\ndate: 2019-05-02\n---\n\nA day in 2019.",
    });
    expect(isOk(dated)).toBe(true);
    if (!isOk(dated)) return;
    expect(dated.value.artifact.occurredAt?.toISOString()).toBe(
      "2019-05-02T00:00:00.000Z",
    );
    expect(dated.value.artifact.occurredAtSource).toBe("frontmatter");
    // Ingest time is still now, so the two axes really are distinct.
    expect(dated.value.artifact.createdAt.getUTCFullYear()).toBeGreaterThan(
      2019,
    );

    // The event date reaches Postgres, not just the returned object.
    const window = await artifactRepo.listWindow(workspaceId, {
      since: new Date("2019-01-01T00:00:00.000Z"),
      until: new Date("2020-01-01T00:00:00.000Z"),
      timeField: "occurred",
      limit: 10,
    });
    expect(isOk(window)).toBe(true);
    if (!isOk(window)) return;
    expect(window.value.total).toBe(1);
  });

  test("content with no date signal stores no event time at all", async () => {
    const service = makeService(new ArtifactRepository());
    const workspaceId = await createTestWorkspace("service-occurred-at-none");

    const undated = await service.ingest({
      workspaceId,
      title: "Plain Note",
      type: "note",
      content: "No frontmatter, no date anywhere in here.",
    });
    expect(isOk(undated)).toBe(true);
    if (!isOk(undated)) return;
    expect(undated.value.artifact.occurredAt).toBeNull();
    expect(undated.value.artifact.occurredAtSource).toBeNull();
  });

  test("frontmatter outranks a git author date; a weaker signal stands alone", async () => {
    const service = makeService(new ArtifactRepository());
    const workspaceId = await createTestWorkspace("service-occurred-at-rank");

    const gitDated = await service.ingest({
      workspaceId,
      title: "README",
      type: "markdown",
      content: "---\ndate: 2019-05-02\n---\n\n# Readme",
      occurredAt: new Date("2026-01-01T00:00:00.000Z"),
      occurredAtSource: "git_author",
    });
    expect(isOk(gitDated)).toBe(true);
    if (!isOk(gitDated)) return;
    expect(gitDated.value.artifact.occurredAtSource).toBe("frontmatter");
    expect(gitDated.value.artifact.occurredAt?.toISOString()).toBe(
      "2019-05-02T00:00:00.000Z",
    );

    const mtimeOnly = await service.ingest({
      workspaceId,
      title: "Scan",
      type: "upload",
      content: "Scanned text with no date markup.",
      occurredAt: new Date("2021-06-01T00:00:00.000Z"),
      occurredAtSource: "file_mtime",
    });
    expect(isOk(mtimeOnly)).toBe(true);
    if (!isOk(mtimeOnly)) return;
    expect(mtimeOnly.value.artifact.occurredAtSource).toBe("file_mtime");
    expect(mtimeOnly.value.artifact.occurredAt?.toISOString()).toBe(
      "2021-06-01T00:00:00.000Z",
    );
  });
});
