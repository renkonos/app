ALTER TABLE "relations" ADD COLUMN "confidence" double precision DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "relations" ADD COLUMN "valid_from" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "relations" ADD COLUMN "valid_to" timestamp with time zone;