ALTER TABLE "embeddings" ALTER COLUMN "vector" SET DATA TYPE vector(1024);--> statement-breakpoint
ALTER TABLE "entities" ALTER COLUMN "embedding" SET DATA TYPE vector(1024);