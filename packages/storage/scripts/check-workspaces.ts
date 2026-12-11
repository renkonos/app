#!/usr/bin/env bun

/**
 * List workspace_id and row counts per table for dashboard debugging.
 * Usage: bun run packages/storage/scripts/check-workspaces.ts (from repo root)
 */

import { V } from "@authaz/vorpal-ts/fn";
import { isErr, pipe } from "@onrails/result";
import { SettingsLoader } from "@renkonos/core/settings-loader";
import { count } from "drizzle-orm";
import {
  artifacts,
  entities,
  getDb,
  initializeStorage,
  relations,
} from "../index";

const loaded = await new SettingsLoader().load();
if (isErr(loaded)) {
  console.error("Failed to load settings:", loaded.error.message);
  process.exit(1);
}
initializeStorage(loaded.value);

const db = getDb();

const [artifactCounts, entityCounts, relationCounts] = await Promise.all([
  db
    .select({
      workspaceId: artifacts.workspaceId,
      count: count(),
    })
    .from(artifacts)
    .groupBy(artifacts.workspaceId)
    .orderBy(artifacts.workspaceId),
  db
    .select({
      workspaceId: entities.workspaceId,
      count: count(),
    })
    .from(entities)
    .groupBy(entities.workspaceId)
    .orderBy(entities.workspaceId),
  db
    .select({
      workspaceId: relations.workspaceId,
      count: count(),
    })
    .from(relations)
    .groupBy(relations.workspaceId)
    .orderBy(relations.workspaceId),
]);

type WorkspaceCounts = {
  artifacts: number;
  entities: number;
  relations: number;
};
type CountKind = keyof WorkspaceCounts;
type TaggedCount = { id: string; kind: CountKind; n: number };

const total = (c: WorkspaceCounts) => c.artifacts + c.entities + c.relations;

// Fold the three per-table count queries into one record per workspace.
const tagged = [
  ...artifactCounts.map((r) => ({
    id: r.workspaceId,
    kind: "artifacts" as const,
    n: Number(r.count),
  })),
  ...entityCounts.map((r) => ({
    id: r.workspaceId,
    kind: "entities" as const,
    n: Number(r.count),
  })),
  ...relationCounts.map((r) => ({
    id: r.workspaceId,
    kind: "relations" as const,
    n: Number(r.count),
  })),
];
const byWorkspace = V.aggregateBy(
  (r: TaggedCount) => r.id,
  (): WorkspaceCounts => ({ artifacts: 0, entities: 0, relations: 0 }),
  (acc: WorkspaceCounts, r: TaggedCount) => ({ ...acc, [r.kind]: r.n }),
  tagged,
);

console.log(
  "Workspace ID                           | artifacts | entities | relations\n",
);
for (const [workspaceId, counts] of pipe(
  [...byWorkspace.entries()],
  V.sortBy(([id]: [string, WorkspaceCounts]) => id),
)) {
  const marker = total(counts) > 0 ? "  ← has data" : "";
  console.log(
    `${workspaceId} | ${String(counts.artifacts).padStart(9)} | ${String(counts.entities).padStart(8)} | ${String(counts.relations).padStart(9)}${marker}`,
  );
}

const [best] = pipe(
  [...byWorkspace.entries()],
  V.filter(([, c]: [string, WorkspaceCounts]) => total(c) > 0),
  V.sortByDesc(([, c]: [string, WorkspaceCounts]) => total(c)),
);

if (best) {
  console.log("\n→ Use workspace:", best[0], "(most data)");
} else {
  console.log(
    "\n→ No workspace has data yet. Ingest artifacts to get started.",
  );
}
process.exit(0);
