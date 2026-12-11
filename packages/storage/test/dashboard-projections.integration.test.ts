import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  type Artifact,
  ArtifactSchema,
  ChunkSchema,
  EMBEDDING_DIMENSION,
  EmbeddingSchema,
  type Entity,
  EntitySchema,
  EvidenceSchema,
  RelationSchema,
  unwrapOk,
} from "@renkonos/core";
import { ArtifactRepository } from "../repositories/artifact";
import { ChunkRepository } from "../repositories/chunk";
import { EmbeddingRepository } from "../repositories/embedding";
import { EntityRepository } from "../repositories/entity";
import { RelationRepository } from "../repositories/relation";
import {
  createTestWorkspace,
  setupTestDatabase,
  teardownTestDatabase,
} from "../test-helpers";

const artifactRepo = new ArtifactRepository();
const chunkRepo = new ChunkRepository();
const embeddingRepo = new EmbeddingRepository();
const entityRepo = new EntityRepository();
const relationRepo = new RelationRepository();

beforeAll(setupTestDatabase);
afterAll(teardownTestDatabase);

type ArtifactOverrides = { title?: string; metadata?: Record<string, unknown> };

const makeArtifact = (
  workspaceId: string,
  overrides: ArtifactOverrides = {},
): Artifact =>
  ArtifactSchema.parse({
    id: crypto.randomUUID(),
    workspaceId,
    type: "text",
    title: overrides.title ?? `Artifact ${crypto.randomUUID()}`,
    content: "content",
    contentHash: `hash-${crypto.randomUUID()}`,
    metadata: overrides.metadata ?? {},
  });

async function seedArtifact(
  workspaceId: string,
  overrides: ArtifactOverrides = {},
): Promise<Artifact> {
  const artifact = makeArtifact(workspaceId, overrides);
  unwrapOk(await artifactRepo.create(artifact));
  return artifact;
}

async function seedChunk(
  workspaceId: string,
  artifactId: string,
  index = 0,
): Promise<string> {
  const id = crypto.randomUUID();
  unwrapOk(
    await chunkRepo.create(
      ChunkSchema.parse({
        id,
        workspaceId,
        artifactId,
        content: `chunk ${index}`,
        index,
      }),
    ),
  );
  return id;
}

const seedEntity = async (
  workspaceId: string,
  name: string,
  type: Entity["type"] = "Concept",
): Promise<Entity> =>
  unwrapOk(
    await entityRepo.upsert(
      EntitySchema.parse({ id: crypto.randomUUID(), workspaceId, name, type }),
    ),
  );

async function seedRelation(
  workspaceId: string,
  fromId: string,
  toId: string,
  type = "RELATES_TO",
): Promise<string> {
  const relation = unwrapOk(
    await relationRepo.upsert(
      RelationSchema.parse({
        id: crypto.randomUUID(),
        workspaceId,
        fromId,
        toId,
        type,
      }),
    ),
  );
  return relation.id;
}

type EvidenceFields = { entityId?: string; relationId?: string };

async function seedEvidence(
  workspaceId: string,
  chunkId: string,
  fields: EvidenceFields = {},
): Promise<void> {
  unwrapOk(
    await relationRepo.createEvidence(
      EvidenceSchema.parse({
        id: crypto.randomUUID(),
        workspaceId,
        chunkId,
        ...fields,
      }),
    ),
  );
}

const dummyVector = (): number[] =>
  Array.from({ length: EMBEDDING_DIMENSION }, () => Math.random());

async function seedEmbedding(
  workspaceId: string,
  chunkId: string,
): Promise<void> {
  unwrapOk(
    await embeddingRepo.create(
      EmbeddingSchema.parse({
        id: crypto.randomUUID(),
        workspaceId,
        chunkId,
        vector: dummyVector(),
        model: "test-model",
      }),
    ),
  );
}

describe("ArtifactRepository dashboard projections", () => {
  test("listPaginated respects limit/offset and totals every filtered row", async () => {
    const workspaceId = await createTestWorkspace("artifact-page");
    const artifacts = await Promise.all(
      ["Readme A", "Readme B", "Readme C", "Guide D", "Guide E"].map((title) =>
        seedArtifact(workspaceId, { title }),
      ),
    );

    const full = unwrapOk(
      await artifactRepo.listPaginated(workspaceId, { limit: 100, offset: 0 }),
    );
    expect(full.total).toBe(5);
    expect(full.items).toHaveLength(5);

    const page1 = unwrapOk(
      await artifactRepo.listPaginated(workspaceId, { limit: 2, offset: 0 }),
    );
    expect(page1.items).toHaveLength(2);
    expect(page1.total).toBe(5);

    const page2 = unwrapOk(
      await artifactRepo.listPaginated(workspaceId, { limit: 2, offset: 2 }),
    );
    expect(page2.items).toHaveLength(2);
    expect(page2.total).toBe(5);

    const page3 = unwrapOk(
      await artifactRepo.listPaginated(workspaceId, { limit: 2, offset: 4 }),
    );
    expect(page3.items).toHaveLength(1);
    expect(page3.total).toBe(5);

    const seenIds = new Set(
      [...page1.items, ...page2.items, ...page3.items].map((i) => i.id),
    );
    expect(seenIds).toEqual(new Set(artifacts.map((a) => a.id)));
  });

  test("listPaginated search filter ilike-matches title case-insensitively", async () => {
    const workspaceId = await createTestWorkspace("artifact-search");
    const target = await seedArtifact(workspaceId, { title: "Zephyr Notes" });
    await seedArtifact(workspaceId, { title: "Unrelated Doc" });

    const result = unwrapOk(
      await artifactRepo.listPaginated(workspaceId, {
        search: "zephyr",
        limit: 10,
        offset: 0,
      }),
    );
    expect(result.total).toBe(1);
    expect(result.items.map((i) => i.id)).toEqual([target.id]);
  });

  test("listPaginated repo filter matches metadata->>'repo'", async () => {
    const workspaceId = await createTestWorkspace("artifact-repo-filter");
    const one = await seedArtifact(workspaceId, {
      title: "One file",
      metadata: { source: "git", repo: "acme/one" },
    });
    await seedArtifact(workspaceId, {
      title: "Two file",
      metadata: { source: "git", repo: "acme/two" },
    });
    await seedArtifact(workspaceId, { title: "No repo" });

    const result = unwrapOk(
      await artifactRepo.listPaginated(workspaceId, {
        repo: "acme/one",
        limit: 10,
        offset: 0,
      }),
    );
    expect(result.total).toBe(1);
    expect(result.items.map((i) => i.id)).toEqual([one.id]);
  });

  test("listRepoGroups groups only git-sourced artifacts, excluding non-git", async () => {
    const workspaceId = await createTestWorkspace("artifact-repo-groups");
    await seedArtifact(workspaceId, {
      metadata: { source: "git", repo: "acme/one" },
    });
    await seedArtifact(workspaceId, {
      metadata: { source: "git", repo: "acme/one" },
    });
    await seedArtifact(workspaceId, {
      metadata: { source: "git", repo: "acme/two" },
    });
    await seedArtifact(workspaceId); // non-git, must be excluded
    await seedArtifact(workspaceId, { metadata: { repo: "acme/three" } }); // repo without source:git

    const groups = unwrapOk(await artifactRepo.listRepoGroups(workspaceId));
    expect(groups).toHaveLength(2);
    expect(groups).toEqual(
      expect.arrayContaining([
        { repo: "acme/one", count: 2 },
        { repo: "acme/two", count: 1 },
      ]),
    );
  });

  test("listTree returns repo/path from metadata and respects the repo filter", async () => {
    const workspaceId = await createTestWorkspace("artifact-tree");
    const fileA = await seedArtifact(workspaceId, {
      title: "a.ts",
      metadata: { source: "git", repo: "acme/one", path: "src/a.ts" },
    });
    const fileB = await seedArtifact(workspaceId, {
      title: "b.ts",
      metadata: { source: "git", repo: "acme/two", path: "src/b.ts" },
    });
    const nonGit = await seedArtifact(workspaceId, { title: "plain.md" });

    const full = unwrapOk(await artifactRepo.listTree(workspaceId));
    expect(full).toHaveLength(3);
    const byId = new Map(full.map((i) => [i.id, i]));
    expect(byId.get(fileA.id)).toMatchObject({
      repo: "acme/one",
      path: "src/a.ts",
    });
    expect(byId.get(fileB.id)).toMatchObject({
      repo: "acme/two",
      path: "src/b.ts",
    });
    expect(byId.get(nonGit.id)).toMatchObject({ repo: null, path: null });

    const scoped = unwrapOk(
      await artifactRepo.listTree(workspaceId, { repo: "acme/one" }),
    );
    expect(scoped.map((i) => i.id)).toEqual([fileA.id]);
  });

  test("deleteByRepo deletes only matching git-sourced artifacts and returns the count", async () => {
    const workspaceId = await createTestWorkspace("artifact-delete-by-repo");
    const target1 = await seedArtifact(workspaceId, {
      metadata: { source: "git", repo: "acme/target" },
    });
    const target2 = await seedArtifact(workspaceId, {
      metadata: { source: "git", repo: "acme/target" },
    });
    const other = await seedArtifact(workspaceId, {
      metadata: { source: "git", repo: "acme/other" },
    });
    const nonGit = await seedArtifact(workspaceId);

    const deletedCount = unwrapOk(
      await artifactRepo.deleteByRepo(workspaceId, "acme/target"),
    );
    expect(deletedCount).toBe(2);

    expect(
      unwrapOk(await artifactRepo.findById(target1.id, workspaceId)),
    ).toBeNull();
    expect(
      unwrapOk(await artifactRepo.findById(target2.id, workspaceId)),
    ).toBeNull();
    expect(
      unwrapOk(await artifactRepo.findById(other.id, workspaceId)),
    ).not.toBeNull();
    expect(
      unwrapOk(await artifactRepo.findById(nonGit.id, workspaceId)),
    ).not.toBeNull();
  });

  test("deleteByIdWithOrphanSweep sweeps entities left with no evidence, spares entities evidenced elsewhere", async () => {
    const workspaceId = await createTestWorkspace("artifact-orphan-sweep");
    const artifactA = await seedArtifact(workspaceId, { title: "A" });
    const artifactB = await seedArtifact(workspaceId, { title: "B" });
    const chunkA = await seedChunk(workspaceId, artifactA.id);
    const chunkB = await seedChunk(workspaceId, artifactB.id);

    // Evidenced only via artifact A's chunk -> orphaned once A is deleted.
    const onlyInA = await seedEntity(workspaceId, "Only In A");
    await seedEvidence(workspaceId, chunkA, { entityId: onlyInA.id });

    // Evidenced via both artifacts -> survives A's deletion.
    const inBoth = await seedEntity(workspaceId, "In Both");
    await seedEvidence(workspaceId, chunkA, { entityId: inBoth.id });
    await seedEvidence(workspaceId, chunkB, { entityId: inBoth.id });

    const result = unwrapOk(
      await artifactRepo.deleteByIdWithOrphanSweep(workspaceId, artifactA.id),
    );
    expect(result).toEqual({ deleted: true, orphanEntities: 1 });

    expect(
      unwrapOk(await entityRepo.findById(onlyInA.id, workspaceId)),
    ).toBeNull();
    expect(
      unwrapOk(await entityRepo.findById(inBoth.id, workspaceId)),
    ).not.toBeNull();
  });

  test("deleteByIdWithOrphanSweep reports deleted:false for a missing artifact", async () => {
    const workspaceId = await createTestWorkspace("artifact-orphan-missing");
    const result = unwrapOk(
      await artifactRepo.deleteByIdWithOrphanSweep(
        workspaceId,
        crypto.randomUUID(),
      ),
    );
    expect(result).toEqual({ deleted: false, orphanEntities: 0 });
  });

  test("stats counts chunks/embeddings and distinct entities/relations via evidence", async () => {
    const workspaceId = await createTestWorkspace("artifact-stats");
    const artifact = await seedArtifact(workspaceId);
    const chunk1 = await seedChunk(workspaceId, artifact.id, 0);
    const chunk2 = await seedChunk(workspaceId, artifact.id, 1);

    await seedEmbedding(workspaceId, chunk1);

    // Same entity evidenced twice (once per chunk) -> distinct entityCount is 1.
    const entity = await seedEntity(workspaceId, "Repeated Entity");
    await seedEvidence(workspaceId, chunk1, { entityId: entity.id });
    await seedEvidence(workspaceId, chunk2, { entityId: entity.id });

    const other = await seedEntity(workspaceId, "Relation Target");
    const relationId = await seedRelation(workspaceId, entity.id, other.id);
    await seedEvidence(workspaceId, chunk1, { relationId });

    const stats = unwrapOk(await artifactRepo.stats(workspaceId, artifact.id));
    expect(stats).toEqual({
      chunkCount: 2,
      embeddingCount: 1,
      entityCount: 1,
      relationCount: 1,
    });
  });

  test("storageBytes sums artifact-scoped payload sizes", async () => {
    const workspaceId = await createTestWorkspace("artifact-storage");
    const artifact = await seedArtifact(workspaceId, { title: "Sized doc" });
    const chunk1 = await seedChunk(workspaceId, artifact.id, 0);
    await seedEmbedding(workspaceId, chunk1);
    const entity = await seedEntity(workspaceId, "Sized Entity");
    await seedEvidence(workspaceId, chunk1, { entityId: entity.id });

    const storageBytes = unwrapOk(
      await artifactRepo.storageBytes(workspaceId, artifact.id),
    );
    expect(storageBytes).toBeGreaterThan(100);
  });
});

describe("EntityRepository dashboard projections", () => {
  test("listPaginated filters by search and type, and totals correctly", async () => {
    const workspaceId = await createTestWorkspace("entity-page");
    const alice = await seedEntity(workspaceId, "Alice Smith", "Person");
    await seedEntity(workspaceId, "Bob Jones", "Person");
    await seedEntity(workspaceId, "Acme Corp", "Organization");
    await seedEntity(workspaceId, "OpenAI", "Organization");

    const bySearch = unwrapOk(
      await entityRepo.listPaginated(workspaceId, {
        search: "alice",
        limit: 10,
        offset: 0,
      }),
    );
    expect(bySearch.total).toBe(1);
    expect(bySearch.items.map((i) => i.id)).toEqual([alice.id]);

    const byType = unwrapOk(
      await entityRepo.listPaginated(workspaceId, {
        type: "Organization",
        limit: 10,
        offset: 0,
      }),
    );
    expect(byType.total).toBe(2);
    expect(byType.items.map((i) => i.type)).toEqual([
      "Organization",
      "Organization",
    ]);

    const paged = unwrapOk(
      await entityRepo.listPaginated(workspaceId, { limit: 2, offset: 0 }),
    );
    expect(paged.total).toBe(4);
    expect(paged.items).toHaveLength(2);
  });

  test("listTypes returns distinct types sorted", async () => {
    const workspaceId = await createTestWorkspace("entity-types");
    await seedEntity(workspaceId, "Z Entity", "Tool");
    await seedEntity(workspaceId, "A Entity", "Concept");
    await seedEntity(workspaceId, "M Entity", "Location");
    await seedEntity(workspaceId, "M2 Entity", "Location");

    const types = unwrapOk(await entityRepo.listTypes(workspaceId));
    expect(types).toEqual(["Concept", "Location", "Tool"]);
  });

  test("countForWorkspace returns the number of entities in the workspace", async () => {
    const workspaceId = await createTestWorkspace("entity-count");
    await seedEntity(workspaceId, "One");
    await seedEntity(workspaceId, "Two");
    await seedEntity(workspaceId, "Three");

    expect(unwrapOk(await entityRepo.countForWorkspace(workspaceId))).toBe(3);
  });

  test("listGraphNodes returns the full set, an ids-scoped subset, and [] for empty ids", async () => {
    const workspaceId = await createTestWorkspace("entity-graph-nodes");
    const a = await seedEntity(workspaceId, "Node A");
    const b = await seedEntity(workspaceId, "Node B");
    const c = await seedEntity(workspaceId, "Node C");

    const full = unwrapOk(await entityRepo.listGraphNodes(workspaceId));
    expect(new Set(full.map((n) => n.id))).toEqual(new Set([a.id, b.id, c.id]));

    const subset = unwrapOk(
      await entityRepo.listGraphNodes(workspaceId, [a.id, b.id]),
    );
    expect(new Set(subset.map((n) => n.id))).toEqual(new Set([a.id, b.id]));

    const empty = unwrapOk(await entityRepo.listGraphNodes(workspaceId, []));
    expect(empty).toEqual([]);
  });
});

describe("RelationRepository dashboard projections", () => {
  async function seedGraph(tag: string) {
    const workspaceId = await createTestWorkspace(`relation-${tag}`);
    const alice = await seedEntity(workspaceId, `Alice-${tag}`);
    const bob = await seedEntity(workspaceId, `Bob-${tag}`);
    const carol = await seedEntity(workspaceId, `Carol-${tag}`);
    const worksWithId = await seedRelation(
      workspaceId,
      alice.id,
      bob.id,
      "WORKS_WITH",
    );
    const knowsId = await seedRelation(workspaceId, bob.id, carol.id, "KNOWS");
    return { workspaceId, alice, bob, carol, worksWithId, knowsId };
  }

  test("listPaginated resolves fromName/toName and filters by type", async () => {
    const { workspaceId, alice, bob, carol, knowsId } = await seedGraph("page");

    const full = unwrapOk(
      await relationRepo.listPaginated(workspaceId, { limit: 10, offset: 0 }),
    );
    expect(full.total).toBe(2);
    expect(full.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "WORKS_WITH",
          fromName: alice.name,
          toName: bob.name,
        }),
        expect.objectContaining({
          type: "KNOWS",
          fromName: bob.name,
          toName: carol.name,
        }),
      ]),
    );

    const byType = unwrapOk(
      await relationRepo.listPaginated(workspaceId, {
        type: "KNOWS",
        limit: 10,
        offset: 0,
      }),
    );
    expect(byType.total).toBe(1);
    expect(byType.items.map((i) => i.id)).toEqual([knowsId]);
  });

  test("listTypes returns distinct relation types sorted", async () => {
    const { workspaceId } = await seedGraph("types");
    const types = unwrapOk(await relationRepo.listTypes(workspaceId));
    expect(types).toEqual(["KNOWS", "WORKS_WITH"]);
  });

  test("listForEntityWithNames resolves direction and target name for both directions", async () => {
    const { workspaceId, alice, bob, carol } = await seedGraph("for-entity");

    const rows = unwrapOk(
      await relationRepo.listForEntityWithNames(workspaceId, bob.id),
    );
    expect(rows).toHaveLength(2);
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "WORKS_WITH",
          direction: "incoming",
          targetName: alice.name,
        }),
        expect.objectContaining({
          type: "KNOWS",
          direction: "outgoing",
          targetName: carol.name,
        }),
      ]),
    );
  });

  test("listGraphLinks returns full edge set, edges only among an ids subset, and [] for empty ids", async () => {
    const { workspaceId, alice, bob, carol } = await seedGraph("graph-links");

    const full = unwrapOk(await relationRepo.listGraphLinks(workspaceId));
    expect(full).toHaveLength(2);

    const subset = unwrapOk(
      await relationRepo.listGraphLinks(workspaceId, [alice.id, bob.id]),
    );
    expect(subset).toHaveLength(1);
    expect(subset[0]).toMatchObject({ fromId: alice.id, toId: bob.id });
    // carol is excluded from the subset, so the bob->carol edge must not appear
    expect(subset.some((l) => l.toId === carol.id)).toBe(false);

    const empty = unwrapOk(await relationRepo.listGraphLinks(workspaceId, []));
    expect(empty).toEqual([]);
  });
});

describe("workspace isolation across dashboard projections", () => {
  test("a second workspace's rows never leak into another workspace's projections", async () => {
    const workspaceA = await createTestWorkspace("isolation-a");
    const workspaceB = await createTestWorkspace("isolation-b");

    // Same repo name and same artifact title in both workspaces.
    const artifactA = await seedArtifact(workspaceA, {
      title: "Shared Title",
      metadata: { source: "git", repo: "shared/repo", path: "a.ts" },
    });
    await seedArtifact(workspaceB, {
      title: "Shared Title",
      metadata: { source: "git", repo: "shared/repo", path: "a.ts" },
    });

    const paginated = unwrapOk(
      await artifactRepo.listPaginated(workspaceA, {
        search: "Shared",
        limit: 10,
        offset: 0,
      }),
    );
    expect(paginated.total).toBe(1);
    expect(paginated.items.map((i) => i.id)).toEqual([artifactA.id]);

    const repoGroups = unwrapOk(await artifactRepo.listRepoGroups(workspaceA));
    expect(repoGroups).toEqual([{ repo: "shared/repo", count: 1 }]);

    const tree = unwrapOk(await artifactRepo.listTree(workspaceA));
    expect(tree).toHaveLength(1);
    expect(tree[0]?.id).toBe(artifactA.id);

    // Same entity/relation names in both workspaces.
    const aliceA = await seedEntity(workspaceA, "Shared Entity");
    const bobA = await seedEntity(workspaceA, "Other Entity");
    await seedRelation(workspaceA, aliceA.id, bobA.id, "SHARED_REL");

    const aliceB = await seedEntity(workspaceB, "Shared Entity");
    const bobB = await seedEntity(workspaceB, "Other Entity");
    await seedRelation(workspaceB, aliceB.id, bobB.id, "SHARED_REL");

    expect(unwrapOk(await entityRepo.countForWorkspace(workspaceA))).toBe(2);

    const entityPage = unwrapOk(
      await entityRepo.listPaginated(workspaceA, {
        search: "Shared",
        limit: 10,
        offset: 0,
      }),
    );
    expect(entityPage.total).toBe(1);
    expect(entityPage.items.map((i) => i.id)).toEqual([aliceA.id]);

    const graphNodes = unwrapOk(await entityRepo.listGraphNodes(workspaceA));
    expect(new Set(graphNodes.map((n) => n.id))).toEqual(
      new Set([aliceA.id, bobA.id]),
    );
    expect(graphNodes.some((n) => n.id === aliceB.id)).toBe(false);

    const relationPage = unwrapOk(
      await relationRepo.listPaginated(workspaceA, {
        type: "SHARED_REL",
        limit: 10,
        offset: 0,
      }),
    );
    expect(relationPage.total).toBe(1);
    expect(relationPage.items[0]).toMatchObject({
      fromId: aliceA.id,
      toId: bobA.id,
    });

    const graphLinks = unwrapOk(await relationRepo.listGraphLinks(workspaceA));
    expect(graphLinks).toHaveLength(1);
    expect(graphLinks[0]).toMatchObject({ fromId: aliceA.id, toId: bobA.id });

    // deleteByRepo scoped to workspace A must not touch workspace B's row.
    const deletedCount = unwrapOk(
      await artifactRepo.deleteByRepo(workspaceA, "shared/repo"),
    );
    expect(deletedCount).toBe(1);
    const bArtifacts = unwrapOk(
      await artifactRepo.listPaginated(workspaceB, {
        search: "Shared",
        limit: 10,
        offset: 0,
      }),
    );
    expect(bArtifacts.total).toBe(1);
  });
});
