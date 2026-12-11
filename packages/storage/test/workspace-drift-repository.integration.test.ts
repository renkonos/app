import { afterAll, beforeAll, expect, test } from "bun:test";
import {
  ArtifactSchema,
  EntitySchema,
  RelationSchema,
  unwrapOk,
} from "@renkonos/core";
import { ArtifactRepository } from "../repositories/artifact";
import { EntityRepository } from "../repositories/entity";
import { RelationRepository } from "../repositories/relation";
import { WorkspaceDriftRepository } from "../repositories/workspace-drift";
import {
  createTestWorkspace,
  setupTestDatabase,
  teardownTestDatabase,
} from "../test-helpers";

const artifactRepo = new ArtifactRepository();
const entityRepo = new EntityRepository();
const relationRepo = new RelationRepository();
const driftRepo = new WorkspaceDriftRepository();

beforeAll(setupTestDatabase);
afterAll(teardownTestDatabase);

const EPOCH = new Date(0);

async function makeArtifact(workspaceId: string, tag: string): Promise<string> {
  const id = crypto.randomUUID();
  await artifactRepo.create(
    ArtifactSchema.parse({
      id,
      workspaceId,
      type: "text",
      title: `artifact-${tag}`,
      content: "c",
      contentHash: `hash-${tag}-${id}`,
    }),
  );
  return id;
}

async function makeEntity(workspaceId: string, name: string): Promise<string> {
  const entity = unwrapOk(
    await entityRepo.upsert(
      EntitySchema.parse({
        id: crypto.randomUUID(),
        workspaceId,
        name,
        type: "Concept",
      }),
    ),
  );
  return entity.id;
}

test("empty drift returns zero totals and no items", async () => {
  const workspaceId = await createTestWorkspace("drift-empty");
  const drift = unwrapOk(await driftRepo.since(workspaceId, EPOCH));
  expect(drift.artifacts.total).toBe(0);
  expect(drift.entities.total).toBe(0);
  expect(drift.relations.total).toBe(0);
  expect(drift.artifacts.items).toEqual([]);
});

test("since is serialized to an ISO string, not a raw Date", async () => {
  // `since` rides in the workspace_drift tool's result back into the
  // model prompt on the next agent step; a raw Date fails the AI SDK's
  // JSON-value schema check there (see packages/core/domain/workspace.ts).
  const workspaceId = await createTestWorkspace("drift-since-serialization");
  const drift = unwrapOk(await driftRepo.since(workspaceId, EPOCH));
  expect(typeof drift.since).toBe("string");
  expect(drift.since).toBe(EPOCH.toISOString());
});

test("mixed drift reports artifacts, entities, relations with names", async () => {
  const workspaceId = await createTestWorkspace("drift-mixed");
  await makeArtifact(workspaceId, "a");
  const from = await makeEntity(workspaceId, "Anthropic");
  const to = await makeEntity(workspaceId, "Claude");
  unwrapOk(
    await relationRepo.upsert(
      RelationSchema.parse({
        id: crypto.randomUUID(),
        workspaceId,
        fromId: from,
        toId: to,
        type: "BUILDS",
      }),
    ),
  );

  const drift = unwrapOk(await driftRepo.since(workspaceId, EPOCH));
  expect(drift.artifacts.total).toBe(1);
  expect(drift.entities.total).toBe(2);
  expect(drift.relations.total).toBe(1);
  const [relation] = drift.relations.items;
  expect(relation?.type).toBe("BUILDS");
  expect(relation?.fromName).toBe("Anthropic");
  expect(relation?.toName).toBe("Claude");
});

test("since timestamp excludes older rows", async () => {
  const workspaceId = await createTestWorkspace("drift-since");
  await makeEntity(workspaceId, "Old");
  // Everything above was created ~now; a future `since` should see nothing.
  const future = new Date(Date.now() + 60_000);
  const drift = unwrapOk(await driftRepo.since(workspaceId, future));
  expect(drift.entities.total).toBe(0);
});

test("drift is workspace-isolated", async () => {
  const wsA = await createTestWorkspace("drift-iso-a");
  const wsB = await createTestWorkspace("drift-iso-b");
  await makeArtifact(wsA, "only-a");

  const driftB = unwrapOk(await driftRepo.since(wsB, EPOCH));
  expect(driftB.artifacts.total).toBe(0);
  const driftA = unwrapOk(await driftRepo.since(wsA, EPOCH));
  expect(driftA.artifacts.total).toBe(1);
});

test("limit caps items but total reflects the full count", async () => {
  const workspaceId = await createTestWorkspace("drift-limit");
  for (let i = 0; i < 3; i++) await makeEntity(workspaceId, `e-${i}`);
  const drift = unwrapOk(
    await driftRepo.since(workspaceId, EPOCH, { limit: 2 }),
  );
  expect(drift.entities.items.length).toBe(2);
  expect(drift.entities.total).toBe(3);
});
