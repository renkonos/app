ALTER TABLE "relations" DROP CONSTRAINT "relations_profile_from_to_type_unique";--> statement-breakpoint
ALTER TABLE "relations" ADD COLUMN "recorded_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "relations" ADD COLUMN "invalidated_at" timestamp with time zone;--> statement-breakpoint
--> Existing edges: we learned them when the row was created. `invalidated_at`
--> stays null — no edge is retroactively retracted by this migration.
UPDATE "relations" SET "recorded_at" = "created_at";--> statement-breakpoint
CREATE UNIQUE INDEX "relations_profile_from_to_type_unique" ON "relations" USING btree ("workspace_id","from_id","to_id","type") WHERE "relations"."invalidated_at" is null;