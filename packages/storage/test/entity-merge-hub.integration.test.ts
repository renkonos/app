import { afterAll, beforeAll, expect, test } from "bun:test";
import { isOk } from "@renkonos/core";
import type { SQL } from "bun";
import { getSql } from "../index";
import { EntityRepository } from "../repositories/entity";
import {
  createTestWorkspace,
  setupTestDatabase,
  teardownTestDatabase,
} from "../test-helpers";

/**
 * `mergeEntities` redirects relations set-based. These tests pin it to the
 * per-relation loop it replaced: the same hub fixture is merged once by the
 * repository and once by a verbatim port of the legacy loop, and the
 * resulting relation + evidence rows must match.
 */

const entityRepo = new EntityRepository();

beforeAll(setupTestDatabase);
afterAll(teardownTestDatabase);

type RelationSpec = {
  label: string;
  from: string;
  to: string;
  type: string;
  weight: number;
  confidence: number;
  invalidated: boolean;
  evidenceCount: number;
};

type Fixture = {
  workspaceId: string;
  ids: Map<string, string>;
  labels: Map<string, string>;
};

type RelationSnapshotRow = {
  id: string;
  from_id: string;
  to_id: string;
  type: string;
  weight: number;
  confidence: number;
  invalidated: boolean;
  chunk_ids: string | string[] | null;
};

type LegacyRelationRow = {
  id: string;
  from_id: string;
  to_id: string;
  type: string;
};

type IdRow = { id: string };

const HUB_DEGREE = 40;

const rel = (
  label: string,
  from: string,
  to: string,
  type: string,
  extra: Partial<RelationSpec> = {},
): RelationSpec => ({
  label,
  from,
  to,
  type,
  weight: 1,
  confidence: 1,
  invalidated: false,
  evidenceCount: 1,
  ...extra,
});

/** Hub S with many relations, a third of them duplicating target T's. */
const hubRelations = (): RelationSpec[] => {
  const specs: RelationSpec[] = [];
  for (let i = 0; i < HUB_DEGREE; i++) {
    const x = `X${i}`;
    specs.push(rel(`out${i}`, "S", x, "KNOWS", { weight: 1 + i / 100 }));
    if (i % 2 === 0)
      specs.push(
        rel(`tout${i}`, "T", x, "KNOWS", { weight: 2, confidence: 0.5 }),
      );
    if (i % 3 === 0)
      specs.push(rel(`in${i}`, x, "S", "WORKS_WITH", { evidenceCount: 2 }));
    if (i % 6 === 0) specs.push(rel(`tin${i}`, x, "T", "WORKS_WITH"));
    if (i % 5 === 0) specs.push(rel(`use${i}`, "S", x, "USES"));
    if (i % 4 === 1) specs.push(rel(`tmention${i}`, "T", x, "MENTIONS"));
    if (i % 7 === 0) specs.push(rel(`rev${i}`, x, "S", "KNOWS"));
  }
  specs.push(rel("loopST", "S", "T", "KNOWS", { evidenceCount: 2 }));
  specs.push(rel("loopTS", "T", "S", "KNOWS"));
  specs.push(rel("loopSS", "S", "S", "SELF"));
  // A believed source edge whose redirected key matches a *retracted*
  // target edge: the legacy lookup ignored invalidated_at, so it collapses.
  specs.push(rel("tfoo", "T", "X0", "FOO", { invalidated: true }));
  specs.push(rel("foo", "S", "X0", "FOO"));
  specs.push(rel("unrelated", "X1", "X2", "KNOWS"));
  return specs;
};

async function seedFixture(
  sql: SQL,
  name: string,
  specs: RelationSpec[],
): Promise<Fixture> {
  const workspaceId = await createTestWorkspace(name);
  const ids = new Map<string, string>();
  const labels = new Map<string, string>();
  const idFor = (label: string): string => {
    const existing = ids.get(label);
    if (existing) return existing;
    const id = crypto.randomUUID();
    ids.set(label, id);
    labels.set(id, label);
    return id;
  };
  const entityLabels = [
    "S",
    "T",
    ...Array.from({ length: HUB_DEGREE }, (_, i) => `X${i}`),
  ];
  const artifactId = crypto.randomUUID();
  const chunkLabels = [
    ...specs.flatMap((spec) =>
      Array.from(
        { length: spec.evidenceCount },
        (_, e) => `${spec.label}-ev${e}`,
      ),
    ),
    "S-mention",
  ];
  const relationEvidence = specs.flatMap((spec) =>
    Array.from({ length: spec.evidenceCount }, (_, e) => ({
      id: crypto.randomUUID(),
      workspace_id: workspaceId,
      relation_id: idFor(spec.label),
      chunk_id: idFor(`${spec.label}-ev${e}`),
      entity_id: null,
    })),
  );

  await sql`INSERT INTO entities ${sql(
    entityLabels.map((label) => ({
      id: idFor(label),
      workspace_id: workspaceId,
      name: `${name}-${label}`,
      type: "Person",
    })),
  )}`;
  await sql`
    INSERT INTO artifacts (id, workspace_id, type, title, content, content_hash)
    VALUES (${artifactId}, ${workspaceId}, 'text', 'hub', 'hub', ${`hub-${artifactId}`})
  `;
  await sql`INSERT INTO chunks ${sql(
    chunkLabels.map((label, index) => ({
      id: idFor(label),
      workspace_id: workspaceId,
      artifact_id: artifactId,
      content: label,
      index,
    })),
  )}`;
  await sql`INSERT INTO relations ${sql(
    specs.map((spec) => ({
      id: idFor(spec.label),
      workspace_id: workspaceId,
      from_id: idFor(spec.from),
      to_id: idFor(spec.to),
      type: spec.type,
      weight: spec.weight,
      confidence: spec.confidence,
      invalidated_at: spec.invalidated ? new Date().toISOString() : null,
    })),
  )}`;
  await sql`INSERT INTO evidence ${sql([
    ...relationEvidence,
    {
      id: crypto.randomUUID(),
      workspace_id: workspaceId,
      relation_id: null,
      chunk_id: idFor("S-mention"),
      entity_id: idFor("S"),
    },
  ])}`;
  return { workspaceId, ids, labels };
}

const idOf = (f: Fixture, label: string): string => {
  const id = f.ids.get(label);
  if (!id) throw new Error(`unknown fixture label ${label}`);
  return id;
};

/** The pre-set-based per-relation redirect, ported 1:1 for comparison. */
async function legacyRedirect(sql: SQL, f: Fixture): Promise<void> {
  const s = idOf(f, "S");
  const t = idOf(f, "T");
  const w = f.workspaceId;
  await sql.begin(async (tx) => {
    const rows: LegacyRelationRow[] = await tx`
      SELECT id, from_id, to_id, type FROM relations
      WHERE workspace_id = ${w} AND (from_id = ${s} OR to_id = ${s})
    `;
    for (const r of rows) {
      const nf = r.from_id === s ? t : r.from_id;
      const nt = r.to_id === s ? t : r.to_id;
      if (nf === nt) {
        await tx`DELETE FROM relations WHERE id = ${r.id} AND workspace_id = ${w}`;
        continue;
      }
      const existing: IdRow[] = await tx`
        SELECT id FROM relations
        WHERE workspace_id = ${w} AND from_id = ${nf} AND to_id = ${nt}
          AND type = ${r.type} AND id <> ${r.id}
        LIMIT 1
      `;
      const survivor = existing[0];
      if (survivor) {
        await tx`
          UPDATE evidence SET relation_id = ${survivor.id}
          WHERE relation_id = ${r.id} AND workspace_id = ${w}
        `;
        await tx`DELETE FROM relations WHERE id = ${r.id} AND workspace_id = ${w}`;
        continue;
      }
      await tx`
        UPDATE relations SET from_id = ${nf}, to_id = ${nt}, updated_at = now()
        WHERE id = ${r.id} AND workspace_id = ${w}
      `;
    }
  });
}

const labelOf = (f: Fixture, id: string): string => f.labels.get(id) ?? id;

const chunkList = (raw: string | string[] | null): string[] =>
  raw == null
    ? []
    : Array.isArray(raw)
      ? raw
      : raw.replace(/[{}]/g, "").split(",").filter(Boolean);

/** Relation + relation-evidence rows, ids replaced by fixture labels. */
async function snapshot(sql: SQL, f: Fixture): Promise<string[]> {
  const rows: RelationSnapshotRow[] = await sql`
    SELECT r.id, r.from_id, r.to_id, r.type, r.weight, r.confidence,
      r.invalidated_at IS NOT NULL AS invalidated,
      array_agg(e.chunk_id::text ORDER BY e.chunk_id) FILTER (WHERE e.id IS NOT NULL) AS chunk_ids
    FROM relations r
    LEFT JOIN evidence e ON e.relation_id = r.id
    WHERE r.workspace_id = ${f.workspaceId}
    GROUP BY r.id
  `;
  return rows
    .map((r) =>
      [
        labelOf(f, r.id),
        `${labelOf(f, r.from_id)}->${labelOf(f, r.to_id)}`,
        r.type,
        Number(r.weight),
        Number(r.confidence),
        r.invalidated,
        chunkList(r.chunk_ids)
          .map((c) => labelOf(f, c))
          .sort()
          .join("|"),
      ].join(" "),
    )
    .sort();
}

test("set-based merge of a hub matches the legacy per-relation redirect", async () => {
  const sql = getSql();
  const specs = hubRelations();
  const merged = await seedFixture(sql, "merge-hub-new", specs);
  const legacy = await seedFixture(sql, "merge-hub-legacy", specs);

  const result = await entityRepo.mergeEntities(
    idOf(merged, "S"),
    idOf(merged, "T"),
    merged.workspaceId,
  );
  expect(isOk(result)).toBe(true);
  await legacyRedirect(sql, legacy);

  const after = await snapshot(sql, merged);
  expect(after).toEqual(await snapshot(sql, legacy));

  // Spot checks against hand-derived expectations.
  const byLabel = new Map(after.map((row) => [row.split(/\s/)[0], row]));
  // Duplicate S→X0 KNOWS collapsed into T's edge, which keeps its own
  // weight/confidence and gains the source edge's evidence.
  expect(byLabel.get("out0")).toBeUndefined();
  expect(byLabel.get("tout0")).toBe(
    "tout0 T->X0 KNOWS 2 0.5 false out0-ev0|tout0-ev0",
  );
  // Non-duplicate edges move in place.
  expect(byLabel.get("out1")).toBe("out1 T->X1 KNOWS 1.01 1 false out1-ev0");
  expect(byLabel.get("in3")).toBe(
    "in3 X3->T WORKS_WITH 1 1 false in3-ev0|in3-ev1",
  );
  // Direction matters: X7→S KNOWS does not collapse into T→X7 KNOWS.
  expect(byLabel.get("rev7")).toBe("rev7 X7->T KNOWS 1 1 false rev7-ev0");
  // Collapsing ignores invalidated_at, exactly as before.
  expect(byLabel.get("foo")).toBeUndefined();
  expect(byLabel.get("tfoo")).toBe("tfoo T->X0 FOO 1 1 true foo-ev0|tfoo-ev0");
  // Self-loops are gone together with their evidence.
  for (const loop of ["loopST", "loopTS", "loopSS"]) {
    expect(byLabel.get(loop)).toBeUndefined();
  }
  const orphanEvidence: IdRow[] = await sql`
    SELECT e.id FROM evidence e
    WHERE e.workspace_id = ${merged.workspaceId}
      AND e.chunk_id IN (${idOf(merged, "loopST-ev0")}, ${idOf(merged, "loopST-ev1")})
  `;
  expect(orphanEvidence).toEqual([]);
  expect(byLabel.get("unrelated")).toBeDefined();
  expect(after.some((row) => / S->| ->S /.test(row))).toBe(false);

  const sourceRows: IdRow[] = await sql`
    SELECT id FROM entities WHERE id = ${idOf(merged, "S")}
  `;
  expect(sourceRows).toEqual([]);
  const entityEvidence: IdRow[] = await sql`
    SELECT entity_id AS id FROM evidence
    WHERE workspace_id = ${merged.workspaceId} AND entity_id IS NOT NULL
  `;
  expect(entityEvidence).toEqual([{ id: idOf(merged, "T") }]);
}, 30_000);

test("redirected source edges sharing a key collapse onto the believed one", async () => {
  const sql = getSql();
  const fixture = await seedFixture(sql, "merge-hub-tie", [
    rel("retracted", "S", "X0", "KNOWS", { invalidated: true }),
    rel("believed", "S", "X0", "KNOWS"),
  ]);
  const result = await entityRepo.mergeEntities(
    idOf(fixture, "S"),
    idOf(fixture, "T"),
    fixture.workspaceId,
  );
  expect(isOk(result)).toBe(true);
  expect(await snapshot(sql, fixture)).toEqual([
    "believed T->X0 KNOWS 1 1 false believed-ev0|retracted-ev0",
  ]);
});
