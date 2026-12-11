ALTER TABLE "artifacts" ADD COLUMN "occurred_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "artifacts" ADD COLUMN "occurred_at_source" text;--> statement-breakpoint
CREATE INDEX "idx_artifacts_workspace_occurred" ON "artifacts" USING btree ("workspace_id","occurred_at" DESC);