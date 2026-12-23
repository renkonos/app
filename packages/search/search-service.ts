import { V as Collections } from "@authaz/vorpal-ts/fn";
import { err, errAsync, isOk, okAsync, ResultAsync } from "@onrails/result";
import { Railway } from "@onrails/result/railway";
import {
  type ArtifactSummary,
  type Chunk,
  EMBEDDING_DIMENSION,
  type Entity,
  embeddingModelMismatch,
  fromResult,
  isRelationValidAt,
  logSwallow,
  type RetrievalTraceHit,
  readSourceTrust,
  resolveActiveEmbeddingModel,
  resolveSidecarClient,
  type Settings,
  type SourceTrust,
  toError,
} from "@renkonos/core";
import {
  personalizedPageRankScores,
  topByScore,
  walkRelationScores,
} from "@renkonos/graph";
import {
  createInferenceProvider,
  type InferenceProvider,
} from "@renkonos/inference";
import type {
  ArtifactScopeFilter,
  ChunkRepository,
  EmbeddingRepository,
  EntityRepository,
  EntitySimilar,
  QueryTraceRepository,
  RelationRepository,
} from "@renkonos/storage";
import {
  type BranchCandidates,
  type FusionConfig,
  fuseBranches,
  type GraphSearchCandidate,
  type LexicalSearchCandidate,
  type VectorSearchCandidate,
} from "./fusion";
import {
  GRAPH_CANDIDATE_LIMIT,
  rankChunksByEntityEvidence,
} from "./graph-rank";
import { GRAPH_SEMANTIC_MAX_DISTANCE, unionGraphSeeds } from "./graph-seeds";
import {
  HttpReranker,
  type Reranker,
  type RerankScore,
} from "./reranker-client";

export interface SearchOptions {
  limit?: number;
  model?: string;
  /**
   * Optional filter by artifact type (e.g. 'text', 'markdown', 'web')
   */
  type?: string;
  traceId?: string;
  /**
   * Optional **vector cosine-distance ceiling** (lower distance = more
   * similar): vector hits with `distance > minScore` are dropped. It only
   * applies to hits that carry a vector distance — a hit found solely via the
   * lexical or graph branch has no vector distance and is always kept, so the
   * ceiling never silently removes non-vector true positives. Named `minScore`
   * for backwards compatibility; it is a distance max, not a score min.
   */
  minScore?: number;
  /**
   * When true, the search response also carries the entities + relations the
   * graph branch walked out from the query — the structured graph context the
   * chat agent surfaces to the LLM. Off by default so plain search callers
   * don't pay the extra entity/relation hydration. Has no effect when the
   * graph branch is disabled (no entity/relation repos) or matched nothing.
   */
  includeGraphContext?: boolean;
  /**
   * Run only a single retrieval branch instead of the fused hybrid. Intended
   * for evaluation and debugging — comparing each branch's contribution in
   * isolation. Defaults to the full hybrid (all available branches fused).
   */
  isolateArm?: SearchArm;
  /**
   * Force the cross-encoder rerank stage on or off, overriding the default
   * (apply iff a reranker is configured). `false` returns the base hybrid
   * ranking even when a reranker is present; `true` is a no-op when none is.
   */
  rerank?: boolean;
  /**
   * As-of timestamp (ISO 8601) for temporal queries: the graph branch only
   * walks and surfaces relations whose valid-time window contains this
   * instant (`validFrom <= asOf < validTo`, open `validTo` = still valid).
   * Omitted ⇒ current state ("now"). Only the graph branch is affected;
   * lexical and vector retrieval ignore it.
   */
  asOf?: string;
  /**
   * Keep only results whose artifact was created at/after this ISO instant.
   * Applied post-fusion over the hydrated artifact summaries (like
   * `minScore`), with the candidate pool widened to compensate.
   */
  dateFrom?: string;
  /** Keep only results whose artifact was created at/before this ISO instant. */
  dateTo?: string;
  /**
   * Which timestamp `dateFrom`/`dateTo` bound (issue #250): `ingested`
   * (default) is when the artifact was recorded, `occurred` is when its
   * content is about, falling back to ingest time where that is unknown.
   * Orthogonal to `asOf`, which is about graph-fact validity, not artifacts.
   */
  timeField?: "ingested" | "occurred";
  /** Keep only results from this provenance class. */
  sourceTrust?: SourceTrust;
  /**
   * Also return each branch's pre-fusion candidates. Used by the eval harness
   * to archive a run's raw branch output so fusion can be re-tuned and
   * re-scored offline, instead of re-running ingestion and inference for
   * every weighting. Off by default — plain callers don't need the extra
   * payload.
   */
  includeBranchCandidates?: boolean;
}

/** A single retrieval branch, for isolated per-arm evaluation. */
export type SearchArm = "lexical" | "vector" | "graph";

/** An entity reached by the graph walk, with the score it accumulated. */
export type GraphContextEntity = {
  id: string;
  name: string;
  type: string;
  /** Expansion score (seed = 1, attenuated per hop by edge weight × decay). */
  score: number;
};

/** A relation among the expanded entities (both endpoints in the context set). */
export type GraphContextRelation = {
  id: string;
  fromId: string;
  toId: string;
  type: string;
  weight: number;
  /** Extraction confidence in [0,1]. */
  confidence: number;
  /** Validity-window start; ISO string when set, else null (unbounded past). */
  validFrom: string | null;
  /** Former-fact cutoff; ISO string when set, else null. */
  validTo: string | null;
};

/**
 * The structured graph context behind a search: the entities the query
 * expanded to and the relations among them. Lets the chat agent reason over
 * graph facts ("Alan —WORKS_ON→ ProjectX") instead of only the chunks those
 * facts are evidenced in.
 */
export type GraphContext = {
  entities: GraphContextEntity[];
  relations: GraphContextRelation[];
};

export interface SearchResponse {
  results: SearchResult[];
  /** Present only when `includeGraphContext` is set and the graph branch contributed. */
  graphContext?: GraphContext;
  /** Present only when `includeBranchCandidates` is set. */
  branchCandidates?: BranchCandidates;
}

export interface SearchResult {
  chunk: Chunk;
  /** Artifact summary only — never `content` (see chunkRepo.findManyWithArtifact). */
  artifact: ArtifactSummary;
  distance: number;
  hybridScore: number;
  lexicalScore?: number;
  /** Graph-branch score, set when the chunk was reached via entity expansion. */
  graphScore?: number;
  /** Cross-encoder relevance score, set when the rerank stage ran. */
  rerankScore?: number;
}

/** Query vector plus the embedding model it was produced with — the vector
 * branch scopes its SQL search to embeddings written by that same model. */
type QueryEmbedding = { vector: number[]; model: string };

/** A query embed started before the corpus model is known; see `#embedQuery`. */
type SpeculativeEmbed = {
  model: string;
  embedding: ResultAsync<QueryEmbedding, Error>;
};

/** The pipeline stages `#searchInternal` assembles its response from. */
type SearchStage = {
  ranked: SearchResult[];
  graphContext?: GraphContext;
  lexicalCandidates: LexicalSearchCandidate[];
  vectorCandidates: VectorSearchCandidate[];
  graph: GraphBranchResult;
};

/**
 * Assemble the public response, attaching pre-fusion branch candidates only
 * when the caller asked for them.
 */
const toSearchResponse = (
  options: SearchOptions,
  stage: SearchStage,
): SearchResponse => ({
  results: stage.ranked,
  graphContext: stage.graphContext,
  ...(options.includeBranchCandidates
    ? {
        branchCandidates: {
          vector: stage.vectorCandidates,
          lexical: stage.lexicalCandidates,
          graph: stage.graph.candidates,
        },
      }
    : {}),
});

/**
 * Whether a hit clears the `minScore` vector-distance ceiling. The ceiling
 * only governs hits that actually have a vector distance: a lexical-only or
 * graph-only hit has `distance === +Infinity` (see {@link normalizeFusedResult})
 * and is kept regardless, so the floor cannot silently drop non-vector hits.
 * With no `minScore` set, everything passes.
 */
type WithDistance = { distance: number };

export const passesDistanceFloor = (
  result: WithDistance,
  minScore: number | undefined,
): boolean =>
  minScore === undefined ||
  !Number.isFinite(result.distance) ||
  result.distance <= minScore;

type ArtifactFilters = Pick<
  SearchOptions,
  "dateFrom" | "dateTo" | "sourceTrust" | "timeField"
>;

/**
 * Whether a hydrated hit clears the optional artifact-level filters
 * (creation-date window, provenance class). Invalid date strings parse to
 * NaN, whose comparisons are always false — an unparseable bound drops
 * nothing rather than everything.
 *
 * The date window is also pushed into the vector and lexical branches' SQL
 * (see {@link toArtifactScope}), where it governs which rows can become
 * candidates at all. This stays because the graph branch reaches chunks by
 * traversal rather than by a query over `artifacts`, so its candidates arrive
 * unfiltered; for the other two branches it is now a no-op.
 */
export const passesArtifactFilters = (
  result: SearchResult,
  filters: ArtifactFilters,
): boolean => {
  if (filters.dateFrom || filters.dateTo) {
    // Event time where asked for and known, ingest time otherwise — the same
    // coalesce the SQL scope applies, so both layers agree on a row.
    const at = (
      filters.timeField === "occurred"
        ? (result.artifact.occurredAt ?? result.artifact.createdAt)
        : result.artifact.createdAt
    ).getTime();
    if (filters.dateFrom && at < Date.parse(filters.dateFrom)) return false;
    if (filters.dateTo && at > Date.parse(filters.dateTo)) return false;
  }
  return (
    !filters.sourceTrust ||
    readSourceTrust(result.artifact.metadata, result.artifact.type) ===
      filters.sourceTrust
  );
};

/**
 * Parse an as-of ISO timestamp. Empty/invalid → undefined (no temporal
 * filter, i.e. "now"). ponytail: silent fallback to now on a bad string;
 * make it a hard error if a caller ever needs strict parsing.
 */
const parseAsOf = (iso: string | undefined): Date | undefined => {
  if (!iso) return undefined;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? undefined : d;
};

/**
 * The artifact-level narrowing the vector and lexical branches apply in SQL.
 * Unparseable bounds become undefined, matching
 * {@link passesArtifactFilters}'s NaN behaviour: a bad string drops nothing
 * rather than everything, and the two layers can't disagree about it.
 *
 * `sourceTrust` is deliberately absent — it's derived from artifact metadata
 * by {@link readSourceTrust}, not a column, so it stays a post-hydration
 * filter.
 */
export const toArtifactScope = (
  options: Pick<SearchOptions, "type" | "dateFrom" | "dateTo" | "timeField">,
): ArtifactScopeFilter => ({
  type: options.type,
  dateFrom: parseAsOf(options.dateFrom),
  dateTo: parseAsOf(options.dateTo),
  timeField: options.timeField,
});

/**
 * Reorders the reranker pool by cross-encoder score (desc), stamping
 * `rerankScore` on each scored hit. Scores key off the document's position
 * in `pool` (the order sent to the sidecar). Any hit the sidecar didn't
 * score keeps its original relative order, after the scored ones.
 */
function reorderByRerank(
  pool: SearchResult[],
  scores: RerankScore[],
): SearchResult[] {
  const scoreByIndex = new Map<number, number>();
  for (const { index, score } of scores) scoreByIndex.set(index, score);
  return pool
    .map((result, index) => ({ result, index, score: scoreByIndex.get(index) }))
    .sort(
      (a, b) =>
        (b.score ?? -Infinity) - (a.score ?? -Infinity) || a.index - b.index,
    )
    .map(({ result, score }) =>
      score !== undefined ? { ...result, rerankScore: score } : result,
    );
}

/**
 * Caps how many chunks from a single artifact land in the final top-k, so
 * one over-indexed document can't crowd out the rest of the workspace.
 * Cap is `ceil(limit/3)`. Skipped-for-cap candidates are kept as overflow
 * and used to backfill remaining slots (in original rank order) if the
 * other artifacts run out of candidates before `limit` is reached — the
 * cap only reorders diversity, it never shrinks the result below what's
 * available.
 */
function applyDiversityCap(
  results: SearchResult[],
  limit: number,
): SearchResult[] {
  const cap = Math.ceil(limit / 3);
  const perArtifactCount = new Map<string, number>();
  const selected: SearchResult[] = [];
  const overflow: SearchResult[] = [];
  for (const r of results) {
    const artifactId = r.artifact.id;
    const count = perArtifactCount.get(artifactId) ?? 0;
    if (selected.length < limit && count < cap) {
      selected.push(r);
      perArtifactCount.set(artifactId, count + 1);
    } else {
      overflow.push(r);
    }
  }
  for (const r of overflow) {
    if (selected.length >= limit) break;
    selected.push(r);
  }
  return selected;
}

/**
 * Size of the pre-fusion candidate pool per branch. A wider pool is needed
 * when post-fusion filtering (type filter or a distance floor) can shrink
 * the result set, and when a reranker is configured it must see at least
 * `rerankTopN` candidates to have a deep pool to reorder.
 */
function computeCandidateLimit(
  limit: number,
  needsWiderPool: boolean,
  rerankTopN: number,
): number {
  const base = needsWiderPool ? limit * 5 : limit * 3;
  return Math.max(limit, base, rerankTopN);
}

export interface SearchServiceOptions {
  inference?: InferenceProvider;
  /**
   * Entity + relation repos enable the graph-expanded search branch.
   * Both must be supplied; when either is absent the branch is skipped
   * and search runs as a two-branch (vector + lexical) hybrid.
   */
  entityRepo?: EntityRepository;
  relationRepo?: RelationRepository;
  /**
   * Cross-encoder reranker for the optional rerank stage. When omitted, one
   * is built from `settings.reranker` if configured; absent both ways, search
   * skips reranking and returns the base hybrid ranking.
   */
  reranker?: Reranker;
  /**
   * When supplied together with a per-query `traceId`, each retrieval is
   * recorded as an append-only trace event (#110). Writes fire detached and
   * failures are swallowed — the trace never blocks or breaks the query path.
   */
  queryTraceRepo?: QueryTraceRepository;
}

/** Hops to walk out from query-matched entities. */
const GRAPH_EXPANSION_HOPS = 2;
/** Per-hop score attenuation as the walk moves away from the seed. */
const GRAPH_HOP_DECAY = 0.5;
/** Entities matched per query before expansion. */
const GRAPH_SEED_LIMIT = 10;
/** Cap on entities surfaced as structured context (top by expansion score). */
const GRAPH_CONTEXT_ENTITY_LIMIT = 20;
/** Cap on relations surfaced as structured context. */
const GRAPH_CONTEXT_RELATION_LIMIT = 40;
/** Floor below which an edge is too shaky to walk — prunes noise early. */
const GRAPH_WALK_MIN_CONFIDENCE = 0.25;
/**
 * Entities expanded per hop (top by score). Bounds walk fan-out: without it
 * a hub seed's whole neighborhood becomes the next hop's frontier. Kept
 * generous relative to GRAPH_CANDIDATE_LIMIT; changes retrieval, so any
 * retune goes through the retrieval eval.
 */
const GRAPH_FRONTIER_LIMIT = 50;
/** Strongest relations (weight × confidence) fetched per hop. */
const GRAPH_HOP_RELATION_LIMIT = 2000;
/** Strongest relations kept per frontier entity, so one hub can't fill the hop. */
const GRAPH_ENTITY_RELATION_LIMIT = 200;
/** Top-scored entities whose evidence chunks are looked up for ranking. */
const GRAPH_CHUNK_ENTITY_LIMIT = 200;

/** Graph branch output: chunk candidates plus the entity scores behind them. */
type GraphBranchResult = {
  candidates: GraphSearchCandidate[];
  entityScores: Map<string, number>;
};

const emptyGraphBranch = (): GraphBranchResult => ({
  candidates: [],
  entityScores: new Map(),
});

/** Which sub-step of the graph branch produced an error. */
type GraphBranchStage = "seeds" | "expand";

/**
 * Tags a graph-branch failure with the stage it originated in (seed lookup
 * vs. relation-walk expansion), so the eventual degrade-to-empty recovery
 * doesn't erase where the error actually came from.
 */
class GraphBranchStageError extends Error {
  readonly stage: GraphBranchStage;

  constructor(stage: GraphBranchStage, cause: unknown) {
    super(`graph branch failed at "${stage}" stage`, { cause });
    this.name = "GraphBranchStageError";
    this.stage = stage;
  }
}

export class SearchService {
  readonly #embeddingRepo: EmbeddingRepository;
  readonly #chunkRepo: ChunkRepository;
  readonly #inference: InferenceProvider;
  readonly #entityRepo?: EntityRepository;
  readonly #relationRepo?: RelationRepository;
  readonly #reranker?: Reranker;
  readonly #rerankTopN: number;
  readonly #searchMinScore?: number;
  readonly #fusion: FusionConfig;
  readonly #graphTraversal: Settings["graphTraversal"];
  readonly #queryTraceRepo?: QueryTraceRepository;

  constructor(
    embeddingRepo: EmbeddingRepository,
    chunkRepo: ChunkRepository,
    settings: Settings,
    options: SearchServiceOptions = {},
  ) {
    this.#embeddingRepo = embeddingRepo;
    this.#chunkRepo = chunkRepo;
    this.#inference = options.inference ?? createInferenceProvider(settings);
    this.#entityRepo = options.entityRepo;
    this.#relationRepo = options.relationRepo;
    // Injected reranker wins; otherwise build the HTTP sidecar client from
    // settings when configured. Unset both ways → no rerank stage.
    this.#reranker = resolveSidecarClient(
      options.reranker,
      settings.reranker,
      (c) =>
        new HttpReranker({ baseUrl: c.url, token: c.token, model: c.model }),
    );
    this.#rerankTopN = settings.reranker?.topN ?? 50;
    this.#searchMinScore = settings.searchMinScore;
    this.#fusion = settings.fusion;
    this.#graphTraversal = settings.graphTraversal;
    this.#queryTraceRepo = options.queryTraceRepo;
  }

  /**
   * Records one retrieval trace event (#110), keyed by `options.traceId`.
   * Fire-and-forget: no `await`, and any failure is logged and swallowed so
   * the trace can never block or break the query path.
   */
  #tapRetrievalTrace(
    query: string,
    workspaceId: string,
    options: SearchOptions,
    response: SearchResponse,
    startedAt: number,
  ): SearchResponse {
    const repo = this.#queryTraceRepo;
    if (!repo || !options.traceId) return response;
    const hits: RetrievalTraceHit[] = response.results.map((r) => ({
      chunkId: r.chunk.id,
      // +Infinity is search-service's own "no vector distance" sentinel for
      // lexical/graph-only hits; normalize it so it doesn't fail the trace's
      // own number schema.
      distance: Number.isFinite(r.distance) ? r.distance : null,
      ...(r.lexicalScore !== undefined ? { lexicalScore: r.lexicalScore } : {}),
      ...(r.graphScore !== undefined ? { graphScore: r.graphScore } : {}),
      ...(r.rerankScore !== undefined ? { rerankScore: r.rerankScore } : {}),
    }));
    void repo
      .insert({
        traceId: options.traceId,
        workspaceId,
        kind: "retrieval",
        query,
        payload: {
          kind: "retrieval",
          hits,
          embeddingModel: options.model ?? null,
          latencyMs: Date.now() - startedAt,
        },
      })
      .then(
        logSwallow("query trace: retrieval record failed", {
          traceId: options.traceId,
        }),
      );
    return response;
  }

  /**
   * Performs a semantic search across the knowledge base.
   *
   * Lexical and vector retrieval run as independent branches of the
   * Railway workflow. A missing/invalid embedding model degrades the
   * vector branch to empty results so lexical scoring still answers
   * the query — search stays usable when inference config drifts away
   * from the storage schema.
   */
  search(
    query: string,
    workspaceId: string,
    options: SearchOptions = {},
  ): ResultAsync<SearchResult[], Error> {
    return this.#searchInternal(query, workspaceId, options).map(
      (response) => response.results,
    );
  }

  /**
   * Like {@link search}, but returns the full response rather than just the
   * hits — for callers that need `branchCandidates` or `graphContext` without
   * forcing graph-context hydration on.
   */
  searchWithResponse(
    query: string,
    workspaceId: string,
    options: SearchOptions = {},
  ): ResultAsync<SearchResponse, Error> {
    return this.#searchInternal(query, workspaceId, options);
  }

  /**
   * Like {@link search}, but also returns the graph branch's expanded
   * entities + relations as structured context (forces
   * `includeGraphContext`). The chat agent uses this so the LLM sees the
   * graph facts behind its graph-scored chunks, not just the chunks.
   */
  searchWithGraphContext(
    query: string,
    workspaceId: string,
    options: SearchOptions = {},
  ): ResultAsync<SearchResponse, Error> {
    return this.#searchInternal(query, workspaceId, {
      ...options,
      includeGraphContext: true,
    });
  }

  /**
   * Normalizes raw options (default asOf/limit/minScore) and derives the
   * candidate pool size + a trace start timestamp. Extracted so
   * `#searchInternal` stays a readable pipeline.
   */
  #resolveSearchParams(rawOptions: SearchOptions) {
    // Omitted asOf ⇒ now, fixed before the graph walk and graph-context
    // filter both read it — no unfiltered escape hatch.
    const options: SearchOptions = {
      ...rawOptions,
      asOf: rawOptions.asOf ?? new Date().toISOString(),
    };
    const limit = options.limit ?? 10;
    const minScore = options.minScore ?? this.#searchMinScore;
    // Still widened for a date window even though the vector and lexical
    // branches now filter in SQL: the graph branch's candidates are post-
    // filtered, and minScore/sourceTrust/the diversity cap all thin the pool
    // after the fact.
    const needsWiderPool =
      Boolean(options.type) ||
      minScore !== undefined ||
      Boolean(options.dateFrom || options.dateTo || options.sourceTrust);
    const candidateLimit = computeCandidateLimit(
      limit,
      needsWiderPool,
      this.#reranker ? this.#rerankTopN : 0,
    );
    return {
      options,
      asOf: parseAsOf(options.asOf),
      startedAt: Date.now(),
      limit,
      minScore,
      candidateLimit,
    };
  }

  #searchInternal(
    query: string,
    workspaceId: string,
    rawOptions: SearchOptions,
  ): ResultAsync<SearchResponse, Error> {
    const { options, asOf, startedAt, limit, minScore, candidateLimit } =
      this.#resolveSearchParams(rawOptions);
    return Railway.empty()
      .parallel(
        this.#branchThunks(query, workspaceId, candidateLimit, options, asOf),
      )
      .fromAsync("hydrated", ({ lexicalCandidates, vectorCandidates, graph }) =>
        this.#hydrateResults(
          vectorCandidates,
          lexicalCandidates,
          graph.candidates,
          workspaceId,
        ),
      )
      .fromAsync("graphContext", ({ graph }) =>
        options.includeGraphContext && graph.entityScores.size > 0
          ? this.#buildGraphContext(graph.entityScores, workspaceId, asOf).map(
              (context): GraphContext | undefined => context,
            )
          : okAsync<GraphContext | undefined>(undefined),
      )
      .fromAsync("ranked", ({ hydrated }) =>
        this.#rankAndLimit(query, hydrated, limit, minScore, options),
      )
      .select((stage: SearchStage) => toSearchResponse(options, stage))
      .map((response) =>
        this.#tapRetrievalTrace(
          query,
          workspaceId,
          options,
          response,
          startedAt,
        ),
      );
  }

  /**
   * Applies the minScore floor and artifact-level filters (date window,
   * provenance), then the optional cross-encoder rerank, then
   * the per-artifact diversity cap, then truncates to `limit`. Without a
   * reranker this is just filter + cap + take. With one, the top
   * `rerankTopN` hybrid candidates are reordered by the cross-encoder before
   * the cap runs; a reranker error degrades to the base hybrid order so
   * search never fails because the sidecar is down.
   */
  #rankAndLimit(
    query: string,
    hydrated: SearchResult[],
    limit: number,
    minScore: number | undefined,
    options: SearchOptions,
  ): ResultAsync<SearchResult[], Error> {
    const filtered = Collections.filter(
      (r: SearchResult) =>
        passesDistanceFloor(r, minScore) && passesArtifactFilters(r, options),
      hydrated,
    );
    // `rerank: false` forces the base hybrid ranking even when a reranker exists.
    const reranker = options.rerank === false ? undefined : this.#reranker;
    if (!reranker || filtered.length === 0) {
      return okAsync(applyDiversityCap(filtered, limit));
    }
    const pool = Collections.take(this.#rerankTopN, filtered);
    return reranker
      .rerank(
        query,
        pool.map((r) => r.chunk.content),
      )
      .map((scores) => applyDiversityCap(reorderByRerank(pool, scores), limit))
      .recover((error) => {
        logSwallow("reranker request failed, falling back to hybrid order")(
          err(error),
        );
        return okAsync(applyDiversityCap(filtered, limit));
      });
  }

  /**
   * Build the three branch thunks for the parallel fan-out. When
   * `options.isolateArm` is set, only that branch runs; the others
   * short-circuit to empty so the fused ranking is exactly that branch's
   * contribution (used for per-arm evaluation).
   */
  #branchThunks(
    query: string,
    workspaceId: string,
    candidateLimit: number,
    options: SearchOptions,
    asOf: Date | undefined,
  ) {
    const arm = options.isolateArm;
    const runLexical = !arm || arm === "lexical";
    const runVector = !arm || arm === "vector";
    const runGraph = !arm || arm === "graph";

    // Lazy, single-flight embedding shared between vector & graph branches.
    let cachedEmbed: ResultAsync<QueryEmbedding, Error> | undefined;
    const getQueryEmbedding = (): ResultAsync<QueryEmbedding, Error> => {
      if (!cachedEmbed) {
        cachedEmbed = this.#embedQuery(query, workspaceId, options);
      }
      return cachedEmbed;
    };

    const scope = toArtifactScope(options);

    return {
      lexicalCandidates: () =>
        runLexical
          ? this.#chunkRepo.searchLexical(
              query,
              workspaceId,
              candidateLimit,
              scope,
            )
          : okAsync<LexicalSearchCandidate[], Error>([]),
      vectorCandidates: () =>
        runVector
          ? this.#vectorCandidatesWithEmbed(
              workspaceId,
              candidateLimit,
              scope,
              getQueryEmbedding,
            )
          : okAsync<VectorSearchCandidate[], Error>([]),
      graph: () =>
        runGraph
          ? this.#graphCandidatesWithEmbed(
              query,
              workspaceId,
              candidateLimit,
              asOf,
              getQueryEmbedding,
            )
          : okAsync<GraphBranchResult, Error>(emptyGraphBranch()),
    };
  }

  /**
   * Embed the query once per search call; shared by vector & graph branches.
   * Carries the resolved model alongside the vector so the vector branch can
   * scope its SQL search to embeddings written by that same model. Empty
   * vector + empty model on error (dimension mismatch or inference failure).
   *
   * Without an explicit `options.model`, the configured default is embedded
   * concurrently with the corpus-model read and reused when the corpus
   * agrees (the common case) — so the corpus read never serializes in
   * front of inference. A disagreeing corpus re-embeds with its model; the
   * speculative vector is discarded, never compared (#116).
   */
  #embedQuery(
    query: string,
    workspaceId: string,
    options: SearchOptions,
  ): ResultAsync<QueryEmbedding, Error> {
    const speculative =
      options.model === undefined
        ? this.#speculativeEmbed(query, options)
        : undefined;
    return this.#resolveQueryModel(workspaceId, options).andThen((model) =>
      speculative?.model === model
        ? speculative.embedding
        : this.#embedWith(query, model, options),
    );
  }

  #speculativeEmbed(
    query: string,
    options: SearchOptions,
  ): SpeculativeEmbed | undefined {
    const configured = this.#inference.getDefaultEmbeddingModel();
    return isOk(configured)
      ? {
          model: configured.value,
          embedding: this.#embedWith(query, configured.value, options),
        }
      : undefined;
  }

  #embedWith(
    query: string,
    model: string,
    options: SearchOptions,
  ): ResultAsync<QueryEmbedding, Error> {
    return (
      this.#inference
        .embed(query, {
          model,
          traceId: options.traceId,
          inputType: "query",
        })
        .map(
          (vector): QueryEmbedding => ({
            vector: vector.length !== EMBEDDING_DIMENSION ? [] : vector,
            model,
          }),
        )
        // Inference failure or a dimension mismatch degrades to "no vector
        // branch" — lexical and graph still answer. Deliberately narrower
        // than the whole pipeline: a model *mismatch* (see
        // `#resolveQueryModel`) must not be swallowed the same way, since
        // silently dropping the vector branch is exactly the invisible
        // recall loss #116 is about.
        .recover(() => okAsync({ vector: [], model: "" } as QueryEmbedding))
    );
  }

  /**
   * The model a query must be embedded with to be comparable to this
   * workspace's stored vectors (#116).
   *
   * Precedence: an explicit `options.model` (the eval harness's embedding A/B
   * sweep depends on choosing the embedder per arm), then whatever actually
   * embedded the corpus, and only then the configured default — which is safe
   * solely because an empty corpus has no vectors to be wrong about. The live
   * provider default must never silently win over stored vectors.
   *
   * Fails with `EmbeddingModelMismatchError` when the requested model can't
   * serve the corpus, rather than returning distances computed across models.
   */
  #resolveQueryModel(
    workspaceId: string,
    options: SearchOptions,
  ): ResultAsync<string, Error> {
    return this.#embeddingRepo
      .corpusModels(workspaceId)
      .andThen((corpus) =>
        fromResult(this.#inference.getDefaultEmbeddingModel()).map(
          (configured) => ({ corpus, configured }),
        ),
      )
      .andThen(({ corpus, configured }) => {
        const active = resolveActiveEmbeddingModel({
          corpus,
          // Search never consults `workspaces.embedding_model`: it only matters
          // when the corpus is empty, and an empty corpus returns no vector
          // hits whichever model we pick.
          recorded: null,
          configured,
        });
        const requested = options.model ?? active.model;
        const mismatch = embeddingModelMismatch(active, {
          workspaceId,
          configuredModel: requested,
        });
        return mismatch ? errAsync(mismatch) : okAsync(requested);
      });
  }

  #vectorCandidatesWithEmbed(
    workspaceId: string,
    candidateLimit: number,
    scope: ArtifactScopeFilter,
    getEmbedding: () => ResultAsync<QueryEmbedding, Error>,
  ): ResultAsync<VectorSearchCandidate[], Error> {
    return getEmbedding().andThen(({ vector, model }) =>
      vector.length === 0
        ? okAsync([] as VectorSearchCandidate[])
        : this.#embeddingRepo.searchSimilar(
            vector,
            workspaceId,
            model,
            candidateLimit,
            scope,
          ),
    );
  }

  #hydrateResults(
    vectorResults: VectorSearchCandidate[],
    lexicalResults: LexicalSearchCandidate[],
    graphResults: GraphSearchCandidate[],
    workspaceId: string,
  ): ResultAsync<SearchResult[], Error> {
    const fused = fuseBranches(
      {
        vector: vectorResults,
        lexical: lexicalResults,
        graph: graphResults,
      },
      this.#fusion,
    );
    if (fused.length === 0) {
      return okAsync([]);
    }

    // Single joined query for every candidate's chunk + artifact summary —
    // was 2 round trips per candidate (findById chunk, findById artifact).
    // A chunk whose artifact vanished mid-search (rare race) is silently
    // dropped rather than failing the whole batch.
    return this.#chunkRepo
      .findManyWithArtifact(
        fused.map((raw) => raw.chunkId),
        workspaceId,
      )
      .map((rows) => {
        const byChunkId = new Map(rows.map((row) => [row.chunk.id, row]));
        return fused.flatMap((raw) => {
          const row = byChunkId.get(raw.chunkId);
          return row
            ? [
                {
                  chunk: row.chunk,
                  artifact: row.artifact,
                  distance: raw.distance,
                  hybridScore: raw.hybridScore,
                  lexicalScore: raw.lexicalScore,
                  graphScore: raw.graphScore,
                },
              ]
            : [];
        });
      });
  }

  /**
   * Graph-expanded retrieval branch: match the query to entities, walk
   * the graph out from them (weight-preferring, CO_OCCURS included), and
   * surface evidence-linked chunks as ranked candidates. Returns `[]`
   * when the repos aren't wired or nothing matches — so search degrades
   * cleanly to vector + lexical. Any graph error degrades the same way.
   */
  #graphCandidatesWithEmbed(
    query: string,
    workspaceId: string,
    limit: number,
    asOf: Date | undefined,
    getEmbedding: () => ResultAsync<QueryEmbedding, Error>,
  ): ResultAsync<GraphBranchResult, Error> {
    const empty = emptyGraphBranch();
    const entityRepo = this.#entityRepo;
    const relationRepo = this.#relationRepo;
    if (!entityRepo || !relationRepo) return okAsync(empty);
    return (
      ResultAsync.combineTupleParallel([
        entityRepo.findByNameSearch(query, workspaceId, GRAPH_SEED_LIMIT),
        this.#semanticEntitySeedsWithEmbed(
          entityRepo,
          workspaceId,
          getEmbedding,
        ),
      ])
        .mapErr((cause) => new GraphBranchStageError("seeds", cause))
        .andThen(([likeSeeds, semanticSeeds]) => {
          const { seeds, scores } = unionGraphSeeds(
            likeSeeds,
            semanticSeeds,
            GRAPH_SEED_LIMIT,
          );
          return seeds.length === 0
            ? okAsync<GraphBranchResult>(empty)
            : this.#expandToChunks(
                seeds,
                scores,
                workspaceId,
                relationRepo,
                limit,
                asOf,
              ).mapErr((cause) => new GraphBranchStageError("expand", cause));
        })
        // The branch degrades to empty rather than failing the search, but
        // the stage tag survives into the log so the failure is traceable.
        .recover((error) => {
          logSwallow("graph branch failed, degrading to empty", {
            stage: error.stage,
            cause: toError(error.cause).message,
          })(err(error));
          return okAsync<GraphBranchResult>(empty);
        })
    );
  }

  /**
   * Return entity neighbors within {@link GRAPH_SEMANTIC_MAX_DISTANCE}
   * using pre-computed embedding. Degrades to `[]` on embed error or
   * dimension mismatch so the graph branch can still run on LIKE seeds alone.
   */
  #semanticEntitySeedsWithEmbed(
    entityRepo: EntityRepository,
    workspaceId: string,
    getEmbedding: () => ResultAsync<QueryEmbedding, Error>,
  ): ResultAsync<EntitySimilar[], Error> {
    return getEmbedding().andThen(({ vector }) =>
      vector.length === 0
        ? okAsync([] as EntitySimilar[])
        : entityRepo.searchSimilar(vector, workspaceId, {
            limit: GRAPH_SEED_LIMIT,
            maxDistance: GRAPH_SEMANTIC_MAX_DISTANCE,
          }),
    );
  }

  #expandToChunks(
    seeds: Entity[],
    seedScores: Map<string, number>,
    workspaceId: string,
    relationRepo: RelationRepository,
    limit: number,
    asOf: Date | undefined,
  ): ResultAsync<GraphBranchResult, Error> {
    const scores = new Map(seedScores);
    const fetch = (entityIds: string[]) =>
      relationRepo.findForEntities(
        entityIds,
        workspaceId,
        { minConfidence: GRAPH_WALK_MIN_CONFIDENCE, validAt: asOf },
        GRAPH_HOP_RELATION_LIMIT,
        GRAPH_ENTITY_RELATION_LIMIT,
      );
    const frontier = seeds.map((s) => s.id);
    const walk =
      this.#graphTraversal.mode === "ppr"
        ? personalizedPageRankScores(frontier, scores, fetch, {
            hops: GRAPH_EXPANSION_HOPS,
            asOf,
            restartProbability: this.#graphTraversal.restartProbability,
            iterations: this.#graphTraversal.iterations,
            tolerance: this.#graphTraversal.tolerance,
            frontierLimit: GRAPH_FRONTIER_LIMIT,
          })
        : walkRelationScores(frontier, scores, fetch, {
            hops: GRAPH_EXPANSION_HOPS,
            asOf,
            hopDecay: GRAPH_HOP_DECAY,
            frontierLimit: GRAPH_FRONTIER_LIMIT,
          });
    return walk.andThen((entityScores) =>
      relationRepo
        .findChunkIdsForEntities(
          topByScore(
            [...entityScores.keys()],
            entityScores,
            GRAPH_CHUNK_ENTITY_LIMIT,
          ),
          workspaceId,
        )
        .map((links) => ({
          candidates: rankChunksByEntityEvidence(
            links,
            entityScores,
            Math.min(limit, GRAPH_CANDIDATE_LIMIT),
          ),
          entityScores,
        })),
    );
  }

  /**
   * Hydrates the top-scoring expanded entities + the relations among them
   * into structured graph context. Caps to {@link GRAPH_CONTEXT_ENTITY_LIMIT}
   * entities (by expansion score) so the prompt stays bounded; relations are
   * kept only when both endpoints survive the cap. Only called when the
   * graph branch found entities, so the repos are guaranteed present.
   */
  #buildGraphContext(
    entityScores: Map<string, number>,
    workspaceId: string,
    asOf: Date | undefined,
  ): ResultAsync<GraphContext, Error> {
    const entityRepo = this.#entityRepo;
    const relationRepo = this.#relationRepo;
    if (!entityRepo || !relationRepo) {
      return okAsync({ entities: [], relations: [] });
    }
    const topIds = topByScore(
      [...entityScores.keys()],
      entityScores,
      GRAPH_CONTEXT_ENTITY_LIMIT,
    );
    const topSet = new Set(topIds);
    return ResultAsync.combineTupleParallel([
      entityRepo.findMany(topIds, workspaceId),
      relationRepo.findForEntities(topIds, workspaceId),
    ]).map(([entities, relations]) => ({
      entities: entities
        .map((e) => ({
          id: e.id,
          name: e.name,
          type: e.type,
          score: entityScores.get(e.id) ?? 0,
        }))
        .sort((a, b) => b.score - a.score),
      relations: relations
        .filter(
          (r) =>
            topSet.has(r.fromId) &&
            topSet.has(r.toId) &&
            isRelationValidAt(r, asOf),
        )
        // Strongest edges survive the cap: rank by weight×confidence.
        .sort((a, b) => b.weight * b.confidence - a.weight * a.confidence)
        .slice(0, GRAPH_CONTEXT_RELATION_LIMIT)
        .map((r) => ({
          id: r.id,
          fromId: r.fromId,
          toId: r.toId,
          type: r.type,
          weight: r.weight,
          confidence: r.confidence,
          validFrom: r.validFrom ? r.validFrom.toISOString() : null,
          validTo: r.validTo ? r.validTo.toISOString() : null,
        })),
    }));
  }
}
