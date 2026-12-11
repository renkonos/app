-- M4.1 lexical search: STORED FTS vectors + GIN indexes for the lexical leg.
-- Generated columns backfill implicitly; GIN indexes replace the runtime
-- to_tsvector seq scan in ChunkRepository.searchLexical.
ALTER TABLE "artifacts" ADD COLUMN "title_tsv" "tsvector" GENERATED ALWAYS AS (to_tsvector('english', coalesce("title", ''))) STORED;--> statement-breakpoint
ALTER TABLE "chunks" ADD COLUMN "content_tsv" "tsvector" GENERATED ALWAYS AS (to_tsvector('english', "content")) STORED;--> statement-breakpoint
CREATE INDEX "idx_artifacts_title_tsv" ON "artifacts" USING gin ("title_tsv");--> statement-breakpoint
CREATE INDEX "idx_chunks_content_tsv" ON "chunks" USING gin ("content_tsv");