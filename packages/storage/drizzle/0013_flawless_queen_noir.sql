ALTER TABLE "ingestion_job_events" ADD COLUMN "actual_input_tokens" integer;--> statement-breakpoint
ALTER TABLE "ingestion_job_events" ADD COLUMN "actual_output_tokens" integer;--> statement-breakpoint
ALTER TABLE "ingestion_job_events" ADD COLUMN "cost_usd" double precision;