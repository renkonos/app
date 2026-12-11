CREATE TABLE "podcast_episodes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"conversation_id" uuid,
	"title" text NOT NULL,
	"focus" text,
	"length_preset" text DEFAULT 'default' NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"stage" text DEFAULT 'searching' NOT NULL,
	"context_origin" text DEFAULT 'search' NOT NULL,
	"turns_done" integer DEFAULT 0 NOT NULL,
	"turns_total" integer DEFAULT 0 NOT NULL,
	"script" jsonb,
	"sources" jsonb,
	"duration_ms" integer,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "podcast_episodes" ADD CONSTRAINT "podcast_episodes_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "podcast_episodes" ADD CONSTRAINT "podcast_episodes_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_podcast_episodes_workspace_created" ON "podcast_episodes" USING btree ("workspace_id","created_at" DESC);--> statement-breakpoint
CREATE INDEX "idx_podcast_episodes_conversation" ON "podcast_episodes" USING btree ("conversation_id");--> statement-breakpoint
CREATE UNIQUE INDEX "podcast_episodes_one_running_per_workspace" ON "podcast_episodes" USING btree ("workspace_id") WHERE "podcast_episodes"."status" = 'running';