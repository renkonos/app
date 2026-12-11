---
name: renkonos-pipeline-trace
description: >
  Debug a document or query as it moves through the RenkonOS pipeline
  (ingest → chunk → embed → extract graph → search arms → fusion), isolating
  which stage dropped the signal. Use when the user says "why did this query
  return X", "doc not showing in search", "entity missing from graph", "no
  results", "embeddings not working", or reports wrong/empty retrieval.
---

# renkonos-pipeline-trace

A retrieval bug is rarely in one package — signal gets dropped at a stage
boundary (a chunk never embedded, an entity never extracted, an arm silently
scoring zero). This skill walks the pipeline stage by stage and checks each
stage's output so you isolate the failing boundary instead of guessing.

**Start with `bun cli trace` (`packages/cli`, or `just trace …`).** It runs
the whole procedure below in one shot and reports `stages[]` plus
`firstFailure` — the boundary that dropped the signal. Take the manual SQL as
the explanation of what each stage means, and as the fallback when you need to
look at something the command doesn't print.

```bash
bun cli trace --artifact <id>              # ingest → chunk → embed → extract
bun cli trace --query "<text>"             # per-arm isolation (vector/lexical/graph)
bun cli trace --artifact <id> --query "…"  # both, and says which arms contain the artifact
bun cli trace --conversation <id>          # a chat's turns + their query_traces
```

`--workspace <id>` targets a non-default workspace; `--json` emits the report
verbatim. At least one of `--artifact` / `--query` / `--conversation` is
required. `--conversation` overlaps `renkonos-inspect-chat` — use that skill
when you want the message bodies and errors rather than the stage verdict.

## The pipeline

```
artifact ─▶ chunk ─▶ embed ─▶ extract graph ─▶ [ search arms ] ─▶ fusion ─▶ results
                                                 vector
                                                 lexical (FTS)
                                                 graph
```

Key files (each package is flat — modules sit at the package root, there is no
`src/` level):
- Ingestion, in `packages/ingestion/`: `ingestion-service.ts` (`IngestionService.ingest` / `.ingestWeb`), `job-worker.ts`, `chunker.ts`, `embed-partial.ts`, `optional-graph.ts`.
- Graph extraction, in `packages/graph/`: `extraction-service.ts` (`ExtractionService.extractChunks`), `extraction-persist.ts`.
- Search, in `packages/search/`: `search-service.ts` — `search()` / `searchWithGraphContext()`; arms: `embeddingRepo.searchSimilar()` (vector), `chunkRepo.searchLexical()` (lexical), `#graphCandidatesWithEmbed()` (graph); fusion `#fuseResults()` (RRF).

## Tables (Postgres, default `postgres://postgres:postgres@localhost:5433/postgres`)

| Table | Holds | Status columns |
|-------|-------|----------------|
| `artifacts` | source doc (id, type, title, content, contentHash, sourcePath) | — |
| `chunks` | text chunks of an artifact | `embeddingStatus`: pending/embedded/failed · `extractionStatus`: pending/extracted/failed/needs_review/skipped (+ `*Error`, `*DurationMs`) |
| `embeddings` | pgvector rows (chunkId, vector, model) | — |
| `entities` | graph nodes (name, type, aliases, embedding) | — |
| `relations` | edges (fromId, toId, type, weight, confidence, validFrom/To) | — |
| `evidence` | links entity/relation → supporting chunk | — |

## Trace procedure

What `cli trace` automates, and what to run by hand when you need more detail.
Work forward from the artifact; stop at the first stage where the expected row
is missing or in a `failed`/`pending` state — that boundary is the bug (the
command reports it as `firstFailure`).

1. **Artifact exists?** `select id, title, content_hash from artifacts where ...`.
   Missing → ingestion never ran / dedup by `contentHash` skipped it.
2. **Chunks exist?** `select count(*) from chunks where artifact_id = $1`.
   Zero → chunker failed or content was empty after extraction.
3. **Chunks embedded?** `select embedding_status, count(*) from chunks where artifact_id=$1 group by 1`.
   Stuck `pending` → worker not running. `failed` → read `embedding_error`
   (a `Model ... does not exist` error is the provider-routing footgun — see
   `renkonos-eval`; query and stored embeds must use the same model/dims, 768-dim
   `nomic-embed-text` via Ollama).
4. **Embeddings row present?** `select count(*) from embeddings e join chunks c on c.id=e.chunk_id where c.artifact_id=$1`.
   Count < embedded chunks → persist gap.
5. **Graph extracted (if graph arm involved)?** Check `chunks.extraction_status`,
   then `entities` / `relations` / `evidence` for the expected node/edge.
   `needs_review`/`skipped`/`failed` → extraction provider issue (slow local
   model, provider hang).
6. **Per-arm scores.** `--query` isolates each arm (`isolateArm`) and reports
   hit counts, marking whether `--artifact`'s doc is in that arm's hits.
   **One arm at 0 while others work = that arm's dep** (vector →
   embedding routing; lexical → `contentTsv`/FTS not populated; graph → no
   entities/edges). Don't blame fusion until each arm is verified individually.
7. **Fusion.** Only if arms return the doc but final results don't — no
   automated stage covers this; inspect `#fuseResults()` (RRF ranks, resonance
   multiplier, optional cross-encoder rerank).

## Inspect intermediate state

- **Dashboard** (fastest visual), all under `apps/dashboard/src/routes/`:
  `w.$workspaceId.ingestion.tsx`, `w.$workspaceId.artifacts.tsx`,
  `w.$workspaceId.entities.tsx`, `w.$workspaceId.graph.tsx`. The unprefixed
  `ingestion.tsx` / `graph.tsx` are legacy redirect stubs (`beforeLoad` resolves
  a workspace and throws a redirect to the `w/$workspaceId/…` route) — real UI
  is never there, so read the workspace-scoped file.
- **Progress aggregate:** `ChunkRepository.countProgressByArtifactId()`.
- **Direct SQL:** connect to the DATABASE_URL above; the status columns are the
  primary diagnostic — most drops show as a `pending`/`failed` status, not a
  crash.
- **Worker down** is the most common "stuck pending" cause — confirm the
  ingestion worker / stack is running (`bun cli doctor`, `tilt get uiresource`).

## Reusable re-drive scripts

Drive re-drive scripts through `bun cli db …` (wrappers over
`packages/ingestion/scripts` + `packages/storage/scripts`):

| Goal | Command |
|------|---------|
| Re-embed corpus (stuck embed stage) | `bun cli db reembed [--workspace <id>] [--force]` |
| Retype pgvector columns (dim change) | `bun cli db retype-vectors --yes` |
| Wipe all public tables | `bun cli db wipe --yes` |
| Apply pending migrations | `bun cli db migrate` |

Destructive actions require `--yes`.
