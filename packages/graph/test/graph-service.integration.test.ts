import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { fromNullable, isSome } from "@onrails/maybe";
import { isOk } from "@onrails/result";
import {
  ArtifactSchema,
  ChunkSchema,
  EntitySchema,
  EvidenceSchema,
  RelationSchema,
  unwrapOk,
} from "@renkonos/core";
import {
  ArtifactRepository,
  ChunkRepository,
  EntityRepository,
  RelationRepository,
} from "@renkonos/storage";
import {
  createTestWorkspace,
  setupTestDatabase,
  teardownTestDatabase,
} from "@renkonos/storage/test-helpers";
import { GraphService } from "../graph-service";

describe("GraphService", () => {
  const entityRepo = new EntityRepository();
  const relationRepo = new RelationRepository();
  const artifactRepo = new ArtifactRepository();
  const chunkRepo = new ChunkRepository();

  let workspaceId = "";
  const aliceId = crypto.randomUUID();
  const projectId = crypto.randomUUID();
  const artifactId = crypto.randomUUID();
  const chunkId = crypto.randomUUID();

  beforeAll(async () => {
    await setupTestDatabase();
    workspaceId = await createTestWorkspace("traversal-test");

    // 1. Seed Entities
    await entityRepo.upsert(
      EntitySchema.parse({
        id: aliceId,
        workspaceId,
        name: "Alice",
        type: "Person",
      }),
    );

    await entityRepo.upsert(
      EntitySchema.parse({
        id: projectId,
        workspaceId,
        name: "RenkonOS",
        type: "Project",
      }),
    );

    // 2. Seed Relation
    const relId = crypto.randomUUID();
    await relationRepo.upsert(
      RelationSchema.parse({
        id: relId,
        workspaceId,
        fromId: aliceId,
        toId: projectId,
        type: "CONTRIBUTES_TO",
      }),
    );

    // 3. Seed Evidence
    await artifactRepo.create(
      ArtifactSchema.parse({
        id: artifactId,
        workspaceId,
        type: "text",
        title: "Team Docs",
        content: "Alice contributes to RenkonOS.",
        contentHash: "h-trav-1",
      }),
    );

    await chunkRepo.create(
      ChunkSchema.parse({
        id: chunkId,
        workspaceId,
        artifactId,
        content: "Alice contributes to RenkonOS.",
        index: 0,
      }),
    );

    await relationRepo.createEvidence(
      EvidenceSchema.parse({
        id: crypto.randomUUID(),
        workspaceId,
        relationId: relId,
        chunkId,
      }),
    );
  });

  test("getNeighborhood returns entity and its connections", async () => {
    const service = new GraphService(entityRepo, relationRepo);
    const result = await service.getNeighborhood(aliceId, workspaceId);

    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value.entity.name).toBe("Alice");
      expect(result.value.relations.length).toBe(1);
      const firstRel = fromNullable(result.value.relations[0]);
      expect(isSome(firstRel)).toBe(true);
      if (isSome(firstRel)) {
        expect(firstRel.value.neighbor.name).toBe("RenkonOS");
        expect(firstRel.value.direction).toBe("out");
      }
    }
  });

  test("getEvidence returns source context for a relation", async () => {
    const service = new GraphService(entityRepo, relationRepo);

    // Get relation ID first
    const rels = await relationRepo.findBetween(
      aliceId,
      projectId,
      workspaceId,
    );
    expect(isOk(rels)).toBe(true);
    const relation = fromNullable(unwrapOk(rels)[0]);
    expect(isSome(relation)).toBe(true);

    if (isSome(relation)) {
      const relId = relation.value.id;
      const result = await service.getEvidence(relId, workspaceId);

      expect(isOk(result)).toBe(true);
      if (isOk(result)) {
        expect(result.value.length).toBe(1);
        const firstEv = fromNullable(result.value[0]);
        expect(isSome(firstEv)).toBe(true);
        if (isSome(firstEv)) {
          expect(firstEv.value.artifact.title).toBe("Team Docs");
          expect(firstEv.value.chunk.content).toContain("Alice contributes");
        }
      }
    }
  });

  test("getRelationPassages returns the newest passage per relation", async () => {
    const service = new GraphService(entityRepo, relationRepo);
    const [relation] = unwrapOk(
      await relationRepo.findBetween(aliceId, projectId, workspaceId),
    );
    const relationId = relation?.id ?? "";
    const seedPassage = async (title: string, createdAt: Date) => {
      const artifact = ArtifactSchema.parse({
        id: crypto.randomUUID(),
        workspaceId,
        type: "text",
        title,
        content: title,
        contentHash: title,
        createdAt,
      });
      const chunk = ChunkSchema.parse({
        id: crypto.randomUUID(),
        workspaceId,
        artifactId: artifact.id,
        content: `${title} passage`,
        index: 0,
      });
      unwrapOk(await artifactRepo.create(artifact));
      unwrapOk(await chunkRepo.create(chunk));
      unwrapOk(
        await relationRepo.createEvidence(
          EvidenceSchema.parse({
            id: crypto.randomUUID(),
            workspaceId,
            relationId,
            chunkId: chunk.id,
          }),
        ),
      );
    };
    await seedPassage("Older", new Date("2020-01-01"));
    await seedPassage("Newest", new Date("2999-01-01"));

    const passages = unwrapOk(
      await service.getRelationPassages(
        [relationId, crypto.randomUUID()],
        workspaceId,
      ),
    );
    expect(passages).toMatchObject([
      { relationId, artifactTitle: "Newest", chunkContent: "Newest passage" },
    ]);

    expect(
      unwrapOk(
        await service.getRelationPassages([relationId], crypto.randomUUID()),
      ),
    ).toEqual([]);
    expect(
      unwrapOk(await service.getRelationPassages([], workspaceId)),
    ).toEqual([]);
  });

  afterAll(teardownTestDatabase);
});
