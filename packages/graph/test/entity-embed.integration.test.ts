import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { errAsync, ok, okAsync } from "@onrails/result";
import { EMBEDDING_DIMENSION, EntitySchema, unwrapOk } from "@renkonos/core";
import type { InferenceProvider } from "@renkonos/inference";
import { EntityRepository, getSql } from "@renkonos/storage";
import {
  createTestWorkspace,
  setupTestDatabase,
  teardownTestDatabase,
} from "@renkonos/storage/test-helpers";
import { embedEntitiesBestEffort } from "../extraction-persist";

beforeAll(setupTestDatabase);
afterAll(teardownTestDatabase);

const entityRepo = new EntityRepository();

type EmbedCalls = { batch: number; single: number };

const vectorFor = (seed: number): number[] =>
  Array.from({ length: EMBEDDING_DIMENSION }, (_, i) => (i === 0 ? seed : 0));

/** Fake provider; `batchFails` forces the per-entity fallback path. */
const fakeInference = (
  calls: EmbedCalls,
  batchFails: boolean,
): InferenceProvider => ({
  getDefaultEmbeddingModel: () => ok("fake-embed"),
  verifyAvailability: () => okAsync(undefined),
  embed: (text) => {
    calls.single += 1;
    return text.startsWith("Bad")
      ? errAsync(new Error("bad input"))
      : okAsync(vectorFor(text.length));
  },
  embedBatch: (texts) => {
    calls.batch += 1;
    return batchFails
      ? errAsync(new Error("batch down"))
      : okAsync(texts.map((t) => vectorFor(t.length)));
  },
  complete: () => okAsync(""),
  chat: () => okAsync({ content: "{}" }),
});

type EmbeddedRow = { name: string; model: string | null; has: boolean };

async function seedEntities(tag: string, names: string[]) {
  const workspaceId = await createTestWorkspace(`entity-embed-${tag}`);
  const targets = [];
  for (const name of names) {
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
    targets.push({ id: entity.id, name: entity.name, type: entity.type });
  }
  return { workspaceId, targets };
}

const readEmbedded = async (workspaceId: string): Promise<EmbeddedRow[]> =>
  (await getSql()`
    SELECT name, embedding_model AS model, embedding IS NOT NULL AS has
    FROM entities WHERE workspace_id = ${workspaceId} ORDER BY name
  `) as EmbeddedRow[];

describe("embedEntitiesBestEffort", () => {
  test("batches embeds and writes every vector with its model", async () => {
    const names = Array.from({ length: 40 }, (_, i) => `Entity ${i}`);
    const { workspaceId, targets } = await seedEntities("batch", names);
    const calls: EmbedCalls = { batch: 0, single: 0 };

    await embedEntitiesBestEffort(
      fakeInference(calls, false),
      workspaceId,
      targets,
    );

    // 40 entities / batch size 32 → 2 batch calls, no per-entity calls.
    expect(calls).toEqual({ batch: 2, single: 0 });
    const rows = await readEmbedded(workspaceId);
    expect(rows).toHaveLength(40);
    for (const row of rows) {
      expect(row.has).toBe(true);
      expect(row.model).toBe("fake-embed");
    }
  });

  test("failed batch falls back per entity; one bad input doesn't void the rest", async () => {
    const { workspaceId, targets } = await seedEntities("fallback", [
      "Bad Apple",
      "Good One",
      "Good Two",
    ]);
    const calls: EmbedCalls = { batch: 0, single: 0 };

    await embedEntitiesBestEffort(
      fakeInference(calls, true),
      workspaceId,
      targets,
    );

    expect(calls).toEqual({ batch: 1, single: 3 });
    const rows = await readEmbedded(workspaceId);
    expect(rows.map((r) => [r.name, r.has])).toEqual([
      ["Bad Apple", false],
      ["Good One", true],
      ["Good Two", true],
    ]);
  });
});
