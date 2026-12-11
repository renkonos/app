CREATE TABLE "eval_jobs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"suite" text NOT NULL,
	"target_env" text NOT NULL,
	"status" text NOT NULL,
	"pid" integer,
	"run_dir" text NOT NULL,
	"provenance_run_id" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"exit_code" integer,
	"error_message" text
);
--> statement-breakpoint
CREATE INDEX "idx_eval_jobs_status_updated" ON "eval_jobs" USING btree ("status","updated_at" DESC);