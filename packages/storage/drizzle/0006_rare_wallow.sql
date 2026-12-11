-- M2.2 entity name canonicalization.
-- Runs inside the migrator's single transaction (all statements share one
-- connection), so the TEMP tables below persist across statement-breakpoints.

-- 1a. Normalize in place: trim + collapse internal whitespace, case preserved.
UPDATE "entities"
SET "name" = btrim(regexp_replace("name", '\s+', ' ', 'g'))
WHERE "name" <> btrim(regexp_replace("name", '\s+', ' ', 'g'));--> statement-breakpoint

-- 1b. Build loser->target map for rows now colliding on (workspace_id, lower(name)).
-- Target = the row with the most relations; tie broken by created_at then id
-- (deterministic, keeps the earliest writer's display casing).
CREATE TEMP TABLE "entity_merge_map" AS
WITH "ranked" AS (
  SELECT
    e."id",
    e."workspace_id",
    lower(e."name") AS "lname",
    e."created_at",
    (
      SELECT count(*) FROM "relations" r
      WHERE r."workspace_id" = e."workspace_id"
        AND (r."from_id" = e."id" OR r."to_id" = e."id")
    ) AS "rel_count"
  FROM "entities" e
),
"grouped" AS (
  SELECT
    "id",
    "workspace_id",
    first_value("id") OVER (
      PARTITION BY "workspace_id", "lname"
      ORDER BY "rel_count" DESC, "created_at" ASC, "id" ASC
    ) AS "target_id",
    count(*) OVER (PARTITION BY "workspace_id", "lname") AS "grp_size"
  FROM "ranked"
)
SELECT "id" AS "loser_id", "target_id", "workspace_id"
FROM "grouped"
WHERE "grp_size" > 1 AND "id" <> "target_id";--> statement-breakpoint

-- 1b-i. Fold loser display names + aliases into the target's alias set
-- (mirrors mergeEntitiesInTx). Must precede the loser delete.
UPDATE "entities" t
SET
  "aliases" = COALESCE((
    SELECT to_jsonb(array_agg(DISTINCT s."alias"))
    FROM (
      SELECT jsonb_array_elements_text(t."aliases") AS "alias"
      UNION
      SELECT l."name"
      FROM "entities" l
      JOIN "entity_merge_map" m ON l."id" = m."loser_id"
      WHERE m."target_id" = t."id"
      UNION
      SELECT jsonb_array_elements_text(l."aliases")
      FROM "entities" l
      JOIN "entity_merge_map" m ON l."id" = m."loser_id"
      WHERE m."target_id" = t."id"
    ) s
  ), '[]'::jsonb),
  "updated_at" = now()
WHERE t."id" IN (SELECT DISTINCT "target_id" FROM "entity_merge_map");--> statement-breakpoint

-- 1b-ii. Redirect entity evidence to the target, deduping collisions on the
-- (workspace_id, entity_id, chunk_id) unique index first (delete extras,
-- keeping the lowest id per resolved key), then move the survivors.
DELETE FROM "evidence"
WHERE "id" IN (
  SELECT "id" FROM (
    SELECT ev."id",
      row_number() OVER (
        PARTITION BY ev."workspace_id", COALESCE(m."target_id", ev."entity_id"), ev."chunk_id"
        ORDER BY ev."id"
      ) AS "rn"
    FROM "evidence" ev
    LEFT JOIN "entity_merge_map" m ON ev."entity_id" = m."loser_id"
    WHERE ev."entity_id" IS NOT NULL
  ) d
  WHERE d."rn" > 1
);--> statement-breakpoint

UPDATE "evidence" ev
SET "entity_id" = m."target_id"
FROM "entity_merge_map" m
WHERE ev."entity_id" = m."loser_id";--> statement-breakpoint

-- 1b-iii. Delete relations that become self-loops once endpoints resolve to
-- the target (mirrors mergeEntitiesInTx). Relation evidence cascades off the
-- FK ON DELETE cascade.
DELETE FROM "relations" r
WHERE COALESCE((SELECT m."target_id" FROM "entity_merge_map" m WHERE m."loser_id" = r."from_id"), r."from_id")
    = COALESCE((SELECT m."target_id" FROM "entity_merge_map" m WHERE m."loser_id" = r."to_id"), r."to_id")
  AND (
    EXISTS (SELECT 1 FROM "entity_merge_map" m WHERE m."loser_id" = r."from_id")
    OR EXISTS (SELECT 1 FROM "entity_merge_map" m WHERE m."loser_id" = r."to_id")
  );--> statement-breakpoint

-- 1b-iv. Build relation loser->keep map for relations that collapse onto the
-- same (workspace_id, from_id, to_id, type) once endpoints resolve.
CREATE TEMP TABLE "relation_merge_map" AS
WITH "resolved" AS (
  SELECT
    r."id",
    r."workspace_id",
    r."type",
    COALESCE(mf."target_id", r."from_id") AS "rf",
    COALESCE(mt."target_id", r."to_id") AS "rt"
  FROM "relations" r
  LEFT JOIN "entity_merge_map" mf ON r."from_id" = mf."loser_id"
  LEFT JOIN "entity_merge_map" mt ON r."to_id" = mt."loser_id"
),
"ranked" AS (
  SELECT
    "id",
    first_value("id") OVER (
      PARTITION BY "workspace_id", "rf", "rt", "type" ORDER BY "id"
    ) AS "keep_id",
    count(*) OVER (PARTITION BY "workspace_id", "rf", "rt", "type") AS "grp"
  FROM "resolved"
)
SELECT "id" AS "loser_rel", "keep_id" AS "target_rel"
FROM "ranked"
WHERE "grp" > 1 AND "id" <> "keep_id";--> statement-breakpoint

-- 1b-v. Move evidence off redundant relations onto the kept relation, deduping
-- on (workspace_id, relation_id, chunk_id) first, then delete the redundant
-- relations (any remaining relation evidence cascades).
DELETE FROM "evidence"
WHERE "id" IN (
  SELECT "id" FROM (
    SELECT ev."id",
      row_number() OVER (
        PARTITION BY ev."workspace_id", COALESCE(rm."target_rel", ev."relation_id"), ev."chunk_id"
        ORDER BY ev."id"
      ) AS "rn"
    FROM "evidence" ev
    LEFT JOIN "relation_merge_map" rm ON ev."relation_id" = rm."loser_rel"
    WHERE ev."relation_id" IS NOT NULL
  ) d
  WHERE d."rn" > 1
);--> statement-breakpoint

UPDATE "evidence" ev
SET "relation_id" = rm."target_rel"
FROM "relation_merge_map" rm
WHERE ev."relation_id" = rm."loser_rel";--> statement-breakpoint

DELETE FROM "relations" r
USING "relation_merge_map" rm
WHERE r."id" = rm."loser_rel";--> statement-breakpoint

-- 1b-vi. Redirect the surviving relations' endpoints to the target. Safe
-- against the relations unique constraint: self-loops (iii) and collisions
-- (iv/v) are already gone, so every survivor resolves to a distinct key.
UPDATE "relations" r
SET
  "from_id" = COALESCE((SELECT m."target_id" FROM "entity_merge_map" m WHERE m."loser_id" = r."from_id"), r."from_id"),
  "to_id" = COALESCE((SELECT m."target_id" FROM "entity_merge_map" m WHERE m."loser_id" = r."to_id"), r."to_id"),
  "updated_at" = now()
WHERE EXISTS (SELECT 1 FROM "entity_merge_map" m WHERE m."loser_id" = r."from_id")
   OR EXISTS (SELECT 1 FROM "entity_merge_map" m WHERE m."loser_id" = r."to_id");--> statement-breakpoint

-- 1b-vii. Delete loser entities (evidence + relations already redirected).
DELETE FROM "entities" e
USING "entity_merge_map" m
WHERE e."id" = m."loser_id";--> statement-breakpoint

DROP TABLE "entity_merge_map";--> statement-breakpoint
DROP TABLE "relation_merge_map";--> statement-breakpoint

-- 1c. Swap the plain unique constraint for the case-folded expression index.
ALTER TABLE "entities" DROP CONSTRAINT "entities_workspace_name_unique";--> statement-breakpoint
CREATE UNIQUE INDEX "entities_workspace_lower_name_unique" ON "entities" USING btree ("workspace_id",lower("name"));
