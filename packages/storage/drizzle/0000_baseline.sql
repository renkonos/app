CREATE TABLE "artifacts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"type" text NOT NULL,
	"title" text NOT NULL,
	"content" text NOT NULL,
	"content_hash" text NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "artifacts_workspace_content_hash_unique" UNIQUE("workspace_id","content_hash")
);
--> statement-breakpoint
CREATE TABLE "chunks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"artifact_id" uuid NOT NULL,
	"content" text NOT NULL,
	"index" integer NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"embedding_status" text DEFAULT 'pending' NOT NULL,
	"embedding_error" text,
	"embedding_attempts" integer DEFAULT 0 NOT NULL,
	"extraction_status" text DEFAULT 'pending' NOT NULL,
	"extraction_error" text,
	"extraction_attempts" integer DEFAULT 0 NOT NULL,
	"embedding_started_at" timestamp with time zone,
	"embedding_finished_at" timestamp with time zone,
	"extraction_started_at" timestamp with time zone,
	"extraction_finished_at" timestamp with time zone,
	"embedding_duration_ms" integer,
	"extraction_duration_ms" integer,
	"embedding_provider" text,
	"embedding_model" text,
	"extraction_provider" text,
	"extraction_model" text
);
--> statement-breakpoint
CREATE TABLE "conversations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"title" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "embeddings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"chunk_id" uuid NOT NULL,
	"vector" vector(768) NOT NULL,
	"model" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "entities" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"aliases" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"embedding" vector(768),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "entities_workspace_name_unique" UNIQUE("workspace_id","name")
);
--> statement-breakpoint
CREATE TABLE "evidence" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"entity_id" uuid,
	"relation_id" uuid,
	"chunk_id" uuid NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ingestion_job_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"job_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"artifact_id" uuid,
	"chunk_id" uuid,
	"chunk_index" integer,
	"phase" text NOT NULL,
	"status" text NOT NULL,
	"provider" text,
	"model" text,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"duration_ms" integer,
	"input_chars" integer,
	"output_chars" integer,
	"estimated_input_tokens" integer,
	"estimated_output_tokens" integer,
	"entities_count" integer,
	"relations_count" integer,
	"error_code" text,
	"error_message" text,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ingestion_jobs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"input" jsonb NOT NULL,
	"request_hash" text NOT NULL,
	"artifact_id" uuid,
	"resumed" boolean DEFAULT false NOT NULL,
	"warnings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"error_code" text,
	"error_message" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer DEFAULT 3 NOT NULL,
	"run_after" timestamp with time zone DEFAULT now() NOT NULL,
	"claimed_by" text,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"last_heartbeat_at" timestamp with time zone,
	"heartbeat_metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "llm_models" (
	"id" uuid PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"model_id" text NOT NULL,
	"display_name" text NOT NULL,
	"role" text DEFAULT 'both' NOT NULL,
	"context_length" integer,
	"embedding_dim" integer,
	"tool_calling" boolean DEFAULT true NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"last_seen_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "llm_models_provider_model_id_unique" UNIQUE("provider","model_id")
);
--> statement-breakpoint
CREATE TABLE "messages" (
	"id" uuid PRIMARY KEY NOT NULL,
	"conversation_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"role" text NOT NULL,
	"position" bigserial NOT NULL,
	"content" text DEFAULT '' NOT NULL,
	"tool_calls" jsonb,
	"tool_call_id" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "relations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"from_id" uuid NOT NULL,
	"to_id" uuid NOT NULL,
	"type" text NOT NULL,
	"weight" double precision DEFAULT 1 NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "relations_profile_from_to_type_unique" UNIQUE("workspace_id","from_id","to_id","type")
);
--> statement-breakpoint
CREATE TABLE "workspaces" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"icon_type" text,
	"icon_value" text,
	"theme_id" text,
	"embedding_provider" text,
	"embedding_model" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "artifacts" ADD CONSTRAINT "artifacts_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chunks" ADD CONSTRAINT "chunks_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chunks" ADD CONSTRAINT "chunks_artifact_id_artifacts_id_fk" FOREIGN KEY ("artifact_id") REFERENCES "public"."artifacts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "embeddings" ADD CONSTRAINT "embeddings_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "embeddings" ADD CONSTRAINT "embeddings_chunk_id_chunks_id_fk" FOREIGN KEY ("chunk_id") REFERENCES "public"."chunks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entities" ADD CONSTRAINT "entities_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evidence" ADD CONSTRAINT "evidence_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evidence" ADD CONSTRAINT "evidence_entity_id_entities_id_fk" FOREIGN KEY ("entity_id") REFERENCES "public"."entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evidence" ADD CONSTRAINT "evidence_relation_id_relations_id_fk" FOREIGN KEY ("relation_id") REFERENCES "public"."relations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evidence" ADD CONSTRAINT "evidence_chunk_id_chunks_id_fk" FOREIGN KEY ("chunk_id") REFERENCES "public"."chunks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ingestion_job_events" ADD CONSTRAINT "ingestion_job_events_job_id_ingestion_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."ingestion_jobs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ingestion_job_events" ADD CONSTRAINT "ingestion_job_events_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ingestion_job_events" ADD CONSTRAINT "ingestion_job_events_artifact_id_artifacts_id_fk" FOREIGN KEY ("artifact_id") REFERENCES "public"."artifacts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ingestion_job_events" ADD CONSTRAINT "ingestion_job_events_chunk_id_chunks_id_fk" FOREIGN KEY ("chunk_id") REFERENCES "public"."chunks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ingestion_jobs" ADD CONSTRAINT "ingestion_jobs_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ingestion_jobs" ADD CONSTRAINT "ingestion_jobs_artifact_id_artifacts_id_fk" FOREIGN KEY ("artifact_id") REFERENCES "public"."artifacts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "relations" ADD CONSTRAINT "relations_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "relations" ADD CONSTRAINT "relations_from_id_entities_id_fk" FOREIGN KEY ("from_id") REFERENCES "public"."entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "relations" ADD CONSTRAINT "relations_to_id_entities_id_fk" FOREIGN KEY ("to_id") REFERENCES "public"."entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_artifacts_content_hash" ON "artifacts" USING btree ("content_hash");--> statement-breakpoint
CREATE INDEX "idx_artifacts_workspace_id" ON "artifacts" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "idx_artifacts_workspace_created" ON "artifacts" USING btree ("workspace_id","created_at" DESC);--> statement-breakpoint
CREATE INDEX "idx_chunks_artifact_id" ON "chunks" USING btree ("artifact_id");--> statement-breakpoint
CREATE INDEX "idx_chunks_workspace_id" ON "chunks" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "idx_chunks_embedding_status_retriable" ON "chunks" USING btree ("embedding_status") WHERE "chunks"."embedding_status" <> 'embedded';--> statement-breakpoint
CREATE INDEX "idx_chunks_extraction_status_retriable" ON "chunks" USING btree ("extraction_status") WHERE "chunks"."extraction_status" <> 'extracted';--> statement-breakpoint
CREATE INDEX "idx_conversations_profile_updated" ON "conversations" USING btree ("workspace_id","updated_at" DESC);--> statement-breakpoint
CREATE INDEX "idx_embeddings_chunk_id" ON "embeddings" USING btree ("chunk_id");--> statement-breakpoint
CREATE INDEX "idx_embeddings_workspace_id" ON "embeddings" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "idx_embeddings_vector_hnsw" ON "embeddings" USING hnsw ("vector" vector_cosine_ops);--> statement-breakpoint
CREATE INDEX "idx_entities_workspace_id" ON "entities" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "idx_entities_name" ON "entities" USING btree ("name");--> statement-breakpoint
CREATE INDEX "idx_entities_type" ON "entities" USING btree ("type");--> statement-breakpoint
CREATE INDEX "idx_entities_aliases" ON "entities" USING gin ("aliases" jsonb_path_ops);--> statement-breakpoint
CREATE INDEX "idx_entities_embedding_hnsw" ON "entities" USING hnsw ("embedding" vector_cosine_ops);--> statement-breakpoint
CREATE INDEX "idx_entities_workspace_created" ON "entities" USING btree ("workspace_id","created_at" DESC);--> statement-breakpoint
CREATE INDEX "idx_evidence_workspace_id" ON "evidence" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "idx_evidence_entity_id" ON "evidence" USING btree ("entity_id");--> statement-breakpoint
CREATE INDEX "idx_evidence_relation_id" ON "evidence" USING btree ("relation_id");--> statement-breakpoint
CREATE INDEX "idx_evidence_chunk_id" ON "evidence" USING btree ("chunk_id");--> statement-breakpoint
CREATE UNIQUE INDEX "evidence_workspace_entity_chunk_unique" ON "evidence" USING btree ("workspace_id","entity_id","chunk_id") WHERE "evidence"."entity_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "evidence_workspace_relation_chunk_unique" ON "evidence" USING btree ("workspace_id","relation_id","chunk_id") WHERE "evidence"."relation_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_ingestion_job_events_job_created" ON "ingestion_job_events" USING btree ("job_id","created_at" DESC);--> statement-breakpoint
CREATE INDEX "idx_ingestion_job_events_job_phase" ON "ingestion_job_events" USING btree ("job_id","phase");--> statement-breakpoint
CREATE INDEX "idx_ingestion_jobs_status_run_after" ON "ingestion_jobs" USING btree ("status","run_after","created_at");--> statement-breakpoint
CREATE INDEX "idx_ingestion_jobs_profile_created" ON "ingestion_jobs" USING btree ("workspace_id","created_at" DESC);--> statement-breakpoint
CREATE INDEX "idx_ingestion_jobs_request_hash" ON "ingestion_jobs" USING btree ("workspace_id","request_hash");--> statement-breakpoint
CREATE INDEX "idx_ingestion_jobs_artifact_id" ON "ingestion_jobs" USING btree ("artifact_id");--> statement-breakpoint
CREATE INDEX "idx_ingestion_jobs_running_heartbeat" ON "ingestion_jobs" USING btree ("last_heartbeat_at") WHERE "ingestion_jobs"."status" = 'running';--> statement-breakpoint
CREATE INDEX "idx_llm_models_provider_role" ON "llm_models" USING btree ("provider","role");--> statement-breakpoint
CREATE INDEX "idx_llm_models_enabled" ON "llm_models" USING btree ("enabled");--> statement-breakpoint
CREATE UNIQUE INDEX "llm_models_default_per_provider_role_unique" ON "llm_models" USING btree ("provider","role") WHERE "llm_models"."is_default" = true;--> statement-breakpoint
CREATE INDEX "idx_messages_conversation_position" ON "messages" USING btree ("conversation_id","position");--> statement-breakpoint
CREATE INDEX "idx_messages_workspace_id" ON "messages" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "idx_relations_workspace_id" ON "relations" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "idx_relations_from_id" ON "relations" USING btree ("from_id");--> statement-breakpoint
CREATE INDEX "idx_relations_to_id" ON "relations" USING btree ("to_id");--> statement-breakpoint
CREATE INDEX "idx_relations_workspace_created" ON "relations" USING btree ("workspace_id","created_at" DESC);