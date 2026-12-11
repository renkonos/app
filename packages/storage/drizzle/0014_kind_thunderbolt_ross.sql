CREATE TABLE "query_traces" (
	"id" uuid PRIMARY KEY NOT NULL,
	"trace_id" text NOT NULL,
	"workspace_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"query" text,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "query_traces" ADD CONSTRAINT "query_traces_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_query_traces_trace_created" ON "query_traces" USING btree ("trace_id","created_at" DESC);--> statement-breakpoint
CREATE INDEX "idx_query_traces_workspace_created" ON "query_traces" USING btree ("workspace_id","created_at" DESC);