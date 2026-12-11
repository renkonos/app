CREATE TABLE "eval_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"suite" text NOT NULL,
	"target_env" text NOT NULL,
	"run_id" text NOT NULL,
	"git_sha" text,
	"workspace_tag" text,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "idx_eval_runs_suite_created" ON "eval_runs" USING btree ("suite","created_at" DESC);--> statement-breakpoint
CREATE INDEX "idx_eval_runs_target_env_created" ON "eval_runs" USING btree ("target_env","created_at" DESC);