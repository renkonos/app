-- M2.4 relation type backfill: normalize relations.type to trim/lower/snake_case
-- (mirrors normalizeRelationType, packages/graph/extraction-persist-internal.ts),
-- applied at persist since f192c110. Runs in the migrator's single transaction.

-- 1a. Build loser->target map for rows colliding on
-- (workspace_id, from_id, to_id, normalized_type) once type is folded.
-- Target = higher weight; tie broken by created_at then id (deterministic).
CREATE TEMP TABLE "relation_type_merge_map" AS
WITH "ranked" AS (
  SELECT
    r."id",
    r."workspace_id",
    r."from_id",
    r."to_id",
    lower(regexp_replace(btrim(r."type"), '[\s-]+', '_', 'g')) AS "ntype",
    r."weight",
    r."created_at"
  FROM "relations" r
),
"grouped" AS (
  SELECT
    "id",
    first_value("id") OVER (
      PARTITION BY "workspace_id", "from_id", "to_id", "ntype"
      ORDER BY "weight" DESC, "created_at" ASC, "id" ASC
    ) AS "target_id",
    count(*) OVER (PARTITION BY "workspace_id", "from_id", "to_id", "ntype") AS "grp_size"
  FROM "ranked"
)
SELECT "id" AS "loser_id", "target_id"
FROM "grouped"
WHERE "grp_size" > 1 AND "id" <> "target_id";--> statement-breakpoint

-- 1b. Redirect loser evidence to the target relation. Dedupe on the
-- (workspace_id, relation_id, chunk_id) unique index first (delete extras,
-- keeping lowest id per resolved key), then move survivors.
DELETE FROM "evidence"
WHERE "id" IN (
  SELECT "id" FROM (
    SELECT ev."id",
      row_number() OVER (
        PARTITION BY ev."workspace_id", COALESCE(rm."target_id", ev."relation_id"), ev."chunk_id"
        ORDER BY ev."id"
      ) AS "rn"
    FROM "evidence" ev
    LEFT JOIN "relation_type_merge_map" rm ON ev."relation_id" = rm."loser_id"
    WHERE ev."relation_id" IS NOT NULL
  ) d
  WHERE d."rn" > 1
);--> statement-breakpoint

UPDATE "evidence" ev
SET "relation_id" = rm."target_id"
FROM "relation_type_merge_map" rm
WHERE ev."relation_id" = rm."loser_id";--> statement-breakpoint

-- 1c. Drop losers now that their evidence is redirected. ADR-0006 owns
-- evidence->observation and relation aggregation; this only redirects FKs.
DELETE FROM "relations" r
USING "relation_type_merge_map" rm
WHERE r."id" = rm."loser_id";--> statement-breakpoint

-- 1d. Fold surviving rows' type in place. Collisions are already resolved
-- above, so this can't violate relations_profile_from_to_type_unique.
UPDATE "relations"
SET
  "type" = lower(regexp_replace(btrim("type"), '[\s-]+', '_', 'g')),
  "updated_at" = now()
WHERE "type" <> lower(regexp_replace(btrim("type"), '[\s-]+', '_', 'g'));
