import {
  type AgentMode,
  type ArtifactReference,
  EMBEDDING_DIMENSION,
  type EvalJobStatus,
  type EvalRunPayload,
  type EvalSuite,
  type EvalTargetEnv,
  type InferenceEventPhase,
  type InferenceEventStatus,
  type IngestionJobInput,
  type IngestionWarning,
  type PodcastContextOrigin,
  type PodcastEpisodeStage,
  type PodcastEpisodeStatus,
  type PodcastEpisodeTurn,
  type PodcastLengthPreset,
  type QueryTraceKind,
  type QueryTracePayload,
  RELATION_WEIGHT,
  type WorkerHeartbeatMetadata,
} from "@renkonos/core";
import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigserial,
  boolean,
  customType,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * Embedding vector width, single-sourced from `@renkonos/core`'s
 * EMBEDDING_DIMENSION (the same constant EmbeddingSchema validates
 * against). This is NOT a runtime setting: a pgvector column is
 * `vector(N)` fixed at DDL time, so changing it means retyping the
 * columns plus re-embedding every row with a model that outputs the new
 * width. To change it: bump EMBEDDING_DIMENSION, then run `db:retype-vectors`
 * (clears + `ALTER ... TYPE vector(N)`) followed by `db:reembed` (#163).
 */
export const EMBEDDING_DIMENSIONS = EMBEDDING_DIMENSION;

// Postgres full-text search vector. Populated by STORED generated columns
// (see `chunks.contentTsv` / `artifacts.titleTsv` / `entities.nameTsv`); never written directly.
const tsvector = customType<{ data: string }>({
  dataType() {
    return "tsvector";
  },
});

// Custom type for pgvector
const vector = customType<{ data: number[]; config: { dimensions: number } }>({
  dataType(config) {
    return `vector(${config?.dimensions ?? EMBEDDING_DIMENSIONS})`;
  },
  fromDriver(value: unknown) {
    return typeof value === "string"
      ? value.slice(1, -1).split(",").map(Number)
      : (value as number[]);
  },
  toDriver(value: number[]) {
    return `[${value.join(",")}]`;
  },
});

/**
 * Dashboard account tables, owned by better-auth (email/password + admin
 * plugin). Column set mirrors better-auth's generated schema — do not add
 * app columns here; better-auth `additionalFields` is the extension point.
 * The `role`/`banned`/`impersonatedBy` columns come from the admin plugin.
 */
export const authUsers = pgTable("auth_users", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  role: text("role"),
  banned: boolean("banned").default(false),
  banReason: text("ban_reason"),
  banExpires: timestamp("ban_expires", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export const authSessions = pgTable(
  "auth_sessions",
  {
    id: text("id").primaryKey(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    token: text("token").notNull().unique(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => authUsers.id, { onDelete: "cascade" }),
    impersonatedBy: text("impersonated_by"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [index("idx_auth_sessions_user_id").on(table.userId)],
);

export const authAccounts = pgTable(
  "auth_accounts",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => authUsers.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", {
      withTimezone: true,
    }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", {
      withTimezone: true,
    }),
    scope: text("scope"),
    password: text("password"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [index("idx_auth_accounts_user_id").on(table.userId)],
);

export const authVerifications = pgTable(
  "auth_verifications",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [index("idx_auth_verifications_identifier").on(table.identifier)],
);

export const workspaces = pgTable("workspaces", {
  id: uuid("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description"),
  iconType: text("icon_type"),
  iconValue: text("icon_value"),
  themeId: text("theme_id"),
  embeddingProvider: text("embedding_provider"),
  embeddingModel: text("embedding_model"),
  // IANA zone name the workspace's calendar is expressed in (issue #254).
  // Day/week/month buckets truncate in this frame, so a 23:00 NZDT artifact
  // counts under that local day rather than the following UTC one. Not
  // nullable: every read path needs a frame, and "unset" is just UTC.
  timezone: text("timezone").notNull().default("UTC"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const artifacts = pgTable(
  "artifacts",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    type: text("type").notNull(),
    title: text("title").notNull(),
    content: text("content").notNull(),
    contentHash: text("content_hash").notNull(),
    metadata: jsonb("metadata").notNull().default({}),
    // Durable original PDF/Markdown bytes under renkonosHome()/originals
    // (issue #196); null for content types whose originals aren't kept.
    sourcePath: text("source_path"),
    mimeType: text("mime_type"),
    // Event time: when the content is *about*, as opposed to createdAt, which
    // is when RenkonOS ingested it (issue #250). Null means no signal was
    // found, and reads fall back to createdAt rather than dropping the row.
    occurredAt: timestamp("occurred_at", { withTimezone: true }),
    // Which signal produced occurredAt — frontmatter, git_author, file_mtime,
    // http_published, explicit. Kept so a wrong date is debuggable and so a
    // later, better extractor can tell what it is allowed to overwrite.
    occurredAtSource: text("occurred_at_source"),
    // STORED FTS vector over the title (weight A at query time). Lexical
    // search matches this OR chunks.contentTsv through the artifact join.
    titleTsv: tsvector("title_tsv").generatedAlwaysAs(
      sql`to_tsvector('english', coalesce("title", ''))`,
    ),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_artifacts_content_hash").on(table.contentHash),
    index("idx_artifacts_title_tsv").using("gin", table.titleTsv),
    index("idx_artifacts_workspace_id").on(table.workspaceId),
    // Idempotency contract: same content in the same workspace = same
    // artifact. Without this, a partially-failed ingest (artifact +
    // chunks landed but graph extraction errored) caused the dashboard
    // to report failure, the user clicked retry, and a duplicate
    // artifact got created. The repo's upsert routes the duplicate to
    // the existing row instead.
    unique("artifacts_workspace_content_hash_unique").on(
      table.workspaceId,
      table.contentHash,
    ),
    // Same recency-scan shape as idx_entities_workspace_created.
    index("idx_artifacts_workspace_created").on(
      table.workspaceId,
      sql`${table.createdAt} DESC`,
    ),
    // Event-time counterpart, for windows and buckets read with
    // timeField: 'occurred'.
    index("idx_artifacts_workspace_occurred").on(
      table.workspaceId,
      sql`${table.occurredAt} DESC`,
    ),
  ],
);

export const chunks = pgTable(
  "chunks",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    artifactId: uuid("artifact_id")
      .notNull()
      .references(() => artifacts.id, { onDelete: "cascade" }),
    content: text("content").notNull(),
    index: integer("index").notNull(),
    metadata: jsonb("metadata").notNull().default({}),
    /**
     * Embedding lifecycle for partial-persist ingestion.
     *  'pending'  — chunked, embedding not yet attempted.
     *  'embedded' — vector persisted in `embeddings` table.
     *  'failed'   — embedding attempt failed; row is retriable.
     * Lets a flaky LLM call drop one chunk's vector without losing the
     * 49 successes in a 50-chunk artifact (the previous Result.combine
     * batch was fail-fast).
     */
    embeddingStatus: text("embedding_status").notNull().default("pending"),
    embeddingError: text("embedding_error"),
    embeddingAttempts: integer("embedding_attempts").notNull().default(0),
    /**
     * Graph-extraction lifecycle, mirroring the embedding columns above.
     *  'pending'   — chunked, extraction not yet attempted.
     *  'extracted'    — entities/relations/evidence persisted for this chunk.
     *  'failed'       — extraction attempt failed; row is retriable.
     *  'needs_review' — failed MAX_EXTRACTION_ATTEMPTS times; terminal, no
     *                   longer auto-retried (a force re-extract resets it).
     *  'skipped'      — caller declined extraction (e.g. extractGraph=false).
     * Persisted so a worker that crashes mid-extraction can resume from
     * where it left off instead of redoing the whole artifact.
     */
    extractionStatus: text("extraction_status").notNull().default("pending"),
    extractionError: text("extraction_error"),
    extractionAttempts: integer("extraction_attempts").notNull().default(0),
    embeddingStartedAt: timestamp("embedding_started_at", {
      withTimezone: true,
    }),
    embeddingFinishedAt: timestamp("embedding_finished_at", {
      withTimezone: true,
    }),
    extractionStartedAt: timestamp("extraction_started_at", {
      withTimezone: true,
    }),
    extractionFinishedAt: timestamp("extraction_finished_at", {
      withTimezone: true,
    }),
    embeddingDurationMs: integer("embedding_duration_ms"),
    extractionDurationMs: integer("extraction_duration_ms"),
    embeddingProvider: text("embedding_provider"),
    embeddingModel: text("embedding_model"),
    extractionProvider: text("extraction_provider"),
    extractionModel: text("extraction_model"),
    // STORED FTS vector over chunk content (weight B at query time).
    contentTsv: tsvector("content_tsv").generatedAlwaysAs(
      sql`to_tsvector('english', "content")`,
    ),
  },
  (table) => [
    index("idx_chunks_artifact_id").on(table.artifactId),
    index("idx_chunks_content_tsv").using("gin", table.contentTsv),
    index("idx_chunks_workspace_id").on(table.workspaceId),
    // Partial index so retry tooling can cheaply scan
    // "all chunks pending or failed" without touching the embedded majority.
    index("idx_chunks_embedding_status_retriable")
      .on(table.embeddingStatus)
      .where(sql`${table.embeddingStatus} <> 'embedded'`),
    // Same idea for graph-extraction resume scans.
    index("idx_chunks_extraction_status_retriable")
      .on(table.extractionStatus)
      .where(sql`${table.extractionStatus} <> 'extracted'`),
  ],
);

export const embeddings = pgTable(
  "embeddings",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    chunkId: uuid("chunk_id")
      .notNull()
      .references(() => chunks.id, { onDelete: "cascade" }),
    vector: vector("vector", { dimensions: EMBEDDING_DIMENSIONS }).notNull(),
    model: text("model").notNull(),
  },
  (table) => [
    index("idx_embeddings_chunk_id").on(table.chunkId),
    index("idx_embeddings_workspace_id").on(table.workspaceId),
    index("idx_embeddings_vector_hnsw").using(
      "hnsw",
      sql`${table.vector} vector_cosine_ops`,
    ),
  ],
);

export const entities = pgTable(
  "entities",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    name: text("name").notNull(),
    type: text("type").notNull(), // e.g. 'Person', 'Project', 'Tool'
    aliases: jsonb("aliases").$type<string[]>().notNull().default([]),
    metadata: jsonb("metadata").notNull().default({}),
    /**
     * Embedding of `"<name> (<type>)"` produced by the same model that
     * embeds chunks. Lets ResolutionService surface semantic merge
     * candidates ("JFK" ↔ "John F. Kennedy", "Anthropic" ↔ "Anthropic
     * Inc.") that the string-only heuristics miss.
     *
     * Nullable because: (a) entity creation runs inside the extraction
     * transaction, but embedding is an LLM call we don't want to put on
     * the critical path; the column is filled in best-effort after the
     * transaction commits, and (b) older entities from before this
     * column existed legitimately have no embedding until they're
     * touched again or backfilled.
     */
    embedding: vector("embedding", { dimensions: EMBEDDING_DIMENSIONS }),
    /**
     * The embedding model that produced `embedding`. Recorded so a default
     * model change can target stale rows for re-embedding instead of silently
     * comparing vectors across models (see #116). Null when `embedding` is.
     */
    embeddingModel: text("embedding_model"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    // STORED FTS vector over the name, backing `findByNameSearch` so the
    // lexical graph-seed match is a GIN probe, not a per-row to_tsvector.
    nameTsv: tsvector("name_tsv").generatedAlwaysAs(
      sql`to_tsvector('english', "name")`,
    ),
  },
  (table) => [
    index("idx_entities_workspace_id").on(table.workspaceId),
    index("idx_entities_name").on(table.name),
    index("idx_entities_name_tsv").using("gin", table.nameTsv),
    index("idx_entities_type").on(table.type),
    // Covers `listTypes`' `SELECT DISTINCT type WHERE workspace_id = ...`
    // as an index-only scan — without it, the planner falls back to a heap
    // scan that pulls in the wide `embedding` column for every row.
    index("idx_entities_workspace_type").on(table.workspaceId, table.type),
    index("idx_entities_aliases").using(
      "gin",
      sql`${table.aliases} jsonb_path_ops`,
    ),
    // HNSW with cosine ops mirrors `embeddings.vector` setup. Cheap to
    // build at small entity counts; recall/latency tunable via
    // ef_search at query time.
    index("idx_entities_embedding_hnsw").using(
      "hnsw",
      sql`${table.embedding} vector_cosine_ops`,
    ),
    // Natural key. Closes the read-then-upsert race: parallel extractions
    // of "Alan Turing" can't insert two rows with the same (profile, name).
    // Case-insensitive on the name (`lower(name)`) so "Anthropic" and
    // "anthropic" collide: `name` keeps the first writer's display casing,
    // uniqueness is on the folded form. The repo uses ON CONFLICT
    // (workspace_id, lower(name)) DO UPDATE … RETURNING to atomically
    // resolve to the canonical row.
    uniqueIndex("entities_workspace_lower_name_unique").on(
      table.workspaceId,
      sql`lower(${table.name})`,
    ),
    // "What's new since <timestamp>" queries (workspace drift, activity
    // feed) scan per-workspace by recency.
    index("idx_entities_workspace_created").on(
      table.workspaceId,
      sql`${table.createdAt} DESC`,
    ),
  ],
);

export const relations = pgTable(
  "relations",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    fromId: uuid("from_id")
      .notNull()
      .references(() => entities.id, { onDelete: "cascade" }),
    toId: uuid("to_id")
      .notNull()
      .references(() => entities.id, { onDelete: "cascade" }),
    type: text("type").notNull(), // e.g. 'WORKS_ON', 'USES'
    // Feedback-learned edge weight; see RELATION_WEIGHT in core/graph.ts.
    weight: doublePrecision("weight")
      .notNull()
      .default(RELATION_WEIGHT.BASELINE),
    // Extraction confidence in [0,1]; 1 = fully confident (default keeps
    // legacy edges un-demoted). Orthogonal to weight (usefulness).
    confidence: doublePrecision("confidence").notNull().default(1),
    // Temporal validity window; null = unbounded. `valid_to <= now()` is a
    // former fact — kept, badged in the UI, filterable from valid traversals.
    validFrom: timestamp("valid_from", { withTimezone: true }),
    validTo: timestamp("valid_to", { withTimezone: true }),
    // Transaction time (#252). `recorded_at` is when we learned the fact and
    // is never touched by the natural-key upsert — unlike `created_at`, which
    // it shadows precisely because that one is refreshed. `invalidated_at` is
    // retraction: we stopped believing the assertion. A fact that merely
    // *stopped being true* sets `valid_to` instead and stays visible to
    // as-of reads. See isRelationValidAt in core/domain/graph.ts.
    recordedAt: timestamp("recorded_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    invalidatedAt: timestamp("invalidated_at", { withTimezone: true }),
    metadata: jsonb("metadata").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_relations_workspace_id").on(table.workspaceId),
    index("idx_relations_from_id").on(table.fromId),
    index("idx_relations_to_id").on(table.toId),
    // Natural key, over *believed* assertions only. Same direction + same
    // predicate type between the same entity pair = the same edge, so
    // re-extraction still upserts in place and stays idempotent. Retracted
    // rows drop out of the key, which is what lets an edge be asserted,
    // retracted, and asserted again as separate rows instead of one
    // overwritten row that loses its history (#252).
    uniqueIndex("relations_profile_from_to_type_unique")
      .on(table.workspaceId, table.fromId, table.toId, table.type)
      .where(sql`${table.invalidatedAt} is null`),
    // Same recency-scan shape as idx_entities_workspace_created.
    index("idx_relations_workspace_created").on(
      table.workspaceId,
      sql`${table.createdAt} DESC`,
    ),
  ],
);

export const evidence = pgTable(
  "evidence",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    entityId: uuid("entity_id").references(() => entities.id, {
      onDelete: "cascade",
    }),
    relationId: uuid("relation_id").references(() => relations.id, {
      onDelete: "cascade",
    }),
    chunkId: uuid("chunk_id")
      .notNull()
      .references(() => chunks.id, { onDelete: "cascade" }),
    metadata: jsonb("metadata").notNull().default({}),
  },
  (table) => [
    index("idx_evidence_workspace_id").on(table.workspaceId),
    index("idx_evidence_entity_id").on(table.entityId),
    index("idx_evidence_relation_id").on(table.relationId),
    index("idx_evidence_chunk_id").on(table.chunkId),
    // One evidence row per (entity, chunk) / (relation, chunk). Without
    // these, a force re-extract re-inserted evidence for every mention,
    // and anything counting evidence (co-occurrence inference, graph
    // search candidates) silently inflated. The persist path pairs this
    // with ON CONFLICT DO NOTHING.
    uniqueIndex("evidence_workspace_entity_chunk_unique")
      .on(table.workspaceId, table.entityId, table.chunkId)
      .where(sql`${table.entityId} IS NOT NULL`),
    uniqueIndex("evidence_workspace_relation_chunk_unique")
      .on(table.workspaceId, table.relationId, table.chunkId)
      .where(sql`${table.relationId} IS NOT NULL`),
  ],
);

/**
 * Chat conversations between a user/profile and the agentic RAG loop.
 * Title may be null until the first user message is persisted (the
 * `ConversationRepository.persistTurnStart` codepath truncates the first
 * user message to 60 chars; users can override via `setTitle`).
 */
export const conversations = pgTable(
  "conversations",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    title: text("title"),
    /** Named chat persona (`eval-reviewer`); null = default assistant. */
    agentMode: text("agent_mode").$type<AgentMode | null>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_conversations_profile_updated").on(
      table.workspaceId,
      sql`${table.updatedAt} DESC`,
    ),
  ],
);

/**
 * Chat messages: durable record of every turn (user, assistant, tool) of a
 * conversation. Ordering uses `position` (monotonic bigserial) — `created_at`
 * is informational and not used for ordering.
 *
 * `status` is the source of truth for human-in-the-loop pauses:
 *   - `pending`           : ready to be processed (user message default)
 *   - `streaming`         : assistant placeholder while tokens are arriving
 *   - `awaiting_approval` : a mutating tool call is paused waiting on
 *                            `/api/chat.approve`
 *   - `rejected`          : user rejected the tool call; loop continues
 *                            without executing it
 *   - `completed`         : terminal success
 *   - `failed`            : terminal failure (`error` is populated)
 */
export const messages = pgTable(
  "messages",
  {
    id: uuid("id").primaryKey(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    role: text("role").notNull(), // 'user' | 'assistant' | 'system' | 'tool'
    position: bigserial("position", { mode: "number" }).notNull(),
    content: text("content").notNull().default(""),
    toolCalls: jsonb("tool_calls"),
    toolCallId: text("tool_call_id"),
    references: jsonb("references"),
    status: text("status").notNull().default("pending"),
    error: text("error"),
    usage: jsonb("usage"),
    model: jsonb("model"),
    // Correlates this message to its turn's query_traces rows (#110 gap: the
    // per-turn traceId used to be generated and discarded, unreachable from
    // any conversation/message). Set once at insert; never updated.
    traceId: text("trace_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_messages_conversation_position").on(
      table.conversationId,
      table.position,
    ),
    index("idx_messages_workspace_id").on(table.workspaceId),
  ],
);

/**
 * Generated audio overviews, one row per episode. An episode belongs to the
 * conversation it was generated from (`conversation_id`), which is what makes
 * it an artifact of that chat rather than a standalone job.
 *
 * There is no `audio_path` column: the file is always
 * `podcastOutputPath(id)` under `podcastsDir()`, so storing the absolute path
 * would only pin old rows to whatever `RENKONOS_HOME` was at generation time.
 * `status = 'succeeded'` is the "bytes are on disk" flag.
 *
 * Single-flight is the partial unique index below, not an app-level check —
 * a SELECT-then-INSERT guard is a TOCTOU race. Its predicate has to be
 * IMMUTABLE, so "running *and* recently alive" is not expressible here; a
 * worker that dies mid-run would block its workspace forever, which is why
 * the runner reaps orphaned `running` rows on boot. A heartbeat column is
 * the multi-process answer and is deliberately absent while the runner is
 * one in-process job per dashboard.
 */
export const podcastEpisodes = pgTable(
  "podcast_episodes",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    /** Set null rather than cascade: the episode outlives its conversation. */
    conversationId: uuid("conversation_id").references(() => conversations.id, {
      onDelete: "set null",
    }),
    title: text("title").notNull(),
    focus: text("focus"),
    lengthPreset: text("length_preset")
      .$type<PodcastLengthPreset>()
      .notNull()
      .default("default"),
    status: text("status")
      .$type<PodcastEpisodeStatus>()
      .notNull()
      .default("running"),
    stage: text("stage")
      .$type<PodcastEpisodeStage>()
      .notNull()
      .default("searching"),
    /** 'conversation' when the chat supplied the sources, 'search' on fallback. */
    contextOrigin: text("context_origin")
      .$type<PodcastContextOrigin>()
      .notNull()
      .default("search"),
    turnsDone: integer("turns_done").notNull().default(0),
    turnsTotal: integer("turns_total").notNull().default(0),
    /** Written as soon as scripting lands, so a failed render keeps its script. */
    script: jsonb("script").$type<PodcastEpisodeTurn[] | null>(),
    sources: jsonb("sources").$type<ArtifactReference[] | null>(),
    durationMs: integer("duration_ms"),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (table) => [
    index("idx_podcast_episodes_workspace_created").on(
      table.workspaceId,
      sql`${table.createdAt} DESC`,
    ),
    index("idx_podcast_episodes_conversation").on(table.conversationId),
    // At most one in-flight episode per workspace. Inserts take the lock by
    // racing this index (`ON CONFLICT ... WHERE status = 'running'` — the
    // predicate must be repeated for the upsert to match it).
    uniqueIndex("podcast_episodes_one_running_per_workspace")
      .on(table.workspaceId)
      .where(sql`${table.status} = 'running'`),
  ],
);

/**
 * Catalog of LLM models known to RenkonOS, populated by discovery against
 * provider APIs (Ollama `/api/tags`, OpenRouter `/v1/models`) and curated
 * by the user via the dashboard. Replaces the hardcoded model strings
 * that used to live in `OpenRouterProvider`, `OllamaProvider`, and the
 * dashboard agent. The provider+model_id pair is the natural key.
 *
 * `is_default` rows drive resolution when settings.json doesn't pin a
 * specific model id; the partial unique index guarantees one default
 * per (provider, role).
 *
 * Stale rows discovered to be missing on a later refresh are flipped to
 * `enabled = false` rather than deleted, preserving any user pins or
 * `is_default` selections.
 */
export const llmModels = pgTable(
  "llm_models",
  {
    id: uuid("id").primaryKey(),
    provider: text("provider").notNull(), // 'ollama' | 'openrouter'
    modelId: text("model_id").notNull(),
    displayName: text("display_name").notNull(),
    role: text("role").notNull().default("both"), // 'embedding' | 'completion' | 'both'
    contextLength: integer("context_length"),
    embeddingDim: integer("embedding_dim"),
    toolCalling: boolean("tool_calling").notNull().default(true),
    enabled: boolean("enabled").notNull().default(true),
    isDefault: boolean("is_default").notNull().default(false),
    metadata: jsonb("metadata").notNull().default({}),
    /**
     * Set by discovery passes; null means the row was inserted manually
     * (e.g. seed for offline first boot) and shouldn't be touched by the
     * staleness sweep.
     */
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_llm_models_provider_role").on(table.provider, table.role),
    index("idx_llm_models_enabled").on(table.enabled),
    unique("llm_models_provider_model_id_unique").on(
      table.provider,
      table.modelId,
    ),
    // One default per (provider, role). Partial unique so non-default
    // rows are unconstrained — matches the resolution contract where
    // exactly one row drives the fallback for a given provider/role.
    uniqueIndex("llm_models_default_per_provider_role_unique")
      .on(table.provider, table.role)
      .where(sql`${table.isDefault} = true`),
  ],
);

export const ingestionJobs = pgTable(
  "ingestion_jobs",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    kind: text("kind").notNull(),
    status: text("status").notNull().default("queued"),
    input: jsonb("input").$type<IngestionJobInput>().notNull(),
    requestHash: text("request_hash").notNull(),
    artifactId: uuid("artifact_id").references(() => artifacts.id, {
      onDelete: "set null",
    }),
    /**
     * Expander linkage: set on every child row an expander job fans out to
     * (`enqueueMany` from the zip/git expanders). Null for jobs submitted
     * directly by a client. Lets the batch UI poll one aggregate
     * (`GROUP BY status WHERE parent_job_id = $1`) instead of discovering
     * hundreds of child ids it was never told about. `set null` on delete:
     * removing an expander must not cascade-delete the artifacts' jobs.
     */
    parentJobId: uuid("parent_job_id").references(
      (): AnyPgColumn => ingestionJobs.id,
      { onDelete: "set null" },
    ),
    resumed: boolean("resumed").notNull().default(false),
    warnings: jsonb("warnings")
      .$type<IngestionWarning[]>()
      .notNull()
      .default([]),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(3),
    /**
     * Lease-expiry reclaims, counted separately from `attempts`. The sweep
     * bumps this (and offsets `attempts`) when reclaiming a stale `running`
     * job, so missed heartbeats don't burn the processing-failure budget.
     */
    leaseReclaims: integer("lease_reclaims").notNull().default(0),
    runAfter: timestamp("run_after", { withTimezone: true })
      .notNull()
      .defaultNow(),
    claimedBy: text("claimed_by"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    /**
     * Worker liveness. The worker UPDATEs this every ~30s while a job is
     * `running`. The reaper sweep treats `running` rows whose
     * `last_heartbeat_at` is older than the lease window as abandoned
     * (worker crashed mid-job) and either reschedules them back to
     * `queued` (attempts < maxAttempts) or marks them failed with
     * `lease_expired`. Without this column, a worker crash leaves the
     * job permanently in `running` with no path back.
     */
    lastHeartbeatAt: timestamp("last_heartbeat_at", { withTimezone: true }),
    heartbeatMetadata:
      jsonb("heartbeat_metadata").$type<WorkerHeartbeatMetadata>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_ingestion_jobs_status_run_after").on(
      table.status,
      table.runAfter,
      table.createdAt,
    ),
    index("idx_ingestion_jobs_profile_created").on(
      table.workspaceId,
      sql`${table.createdAt} DESC`,
    ),
    index("idx_ingestion_jobs_request_hash").on(
      table.workspaceId,
      table.requestHash,
    ),
    index("idx_ingestion_jobs_artifact_id").on(table.artifactId),
    // Serves the child-status rollup the batch UI polls per expander:
    // GROUP BY status WHERE parent_job_id = $1.
    index("idx_ingestion_jobs_parent_status").on(
      table.parentJobId,
      table.status,
    ),
    // Partial index: the sweep query scans "running jobs whose lease is
    // stale". Bounded subset of the table (ideally near-zero rows on a
    // healthy queue), so a partial index keeps it cheap.
    index("idx_ingestion_jobs_running_heartbeat")
      .on(table.lastHeartbeatAt)
      .where(sql`${table.status} = 'running'`),
  ],
);

export const ingestionJobEvents = pgTable(
  "ingestion_job_events",
  {
    id: uuid("id").primaryKey(),
    jobId: uuid("job_id")
      .notNull()
      .references(() => ingestionJobs.id, { onDelete: "cascade" }),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    artifactId: uuid("artifact_id").references(() => artifacts.id, {
      onDelete: "set null",
    }),
    chunkId: uuid("chunk_id").references(() => chunks.id, {
      onDelete: "set null",
    }),
    chunkIndex: integer("chunk_index"),
    phase: text("phase").$type<InferenceEventPhase>().notNull(),
    status: text("status").$type<InferenceEventStatus>().notNull(),
    provider: text("provider"),
    model: text("model"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    durationMs: integer("duration_ms"),
    inputChars: integer("input_chars"),
    outputChars: integer("output_chars"),
    estimatedInputTokens: integer("estimated_input_tokens"),
    estimatedOutputTokens: integer("estimated_output_tokens"),
    // Real provider-reported usage (#107); null when the provider omits it,
    // in which case the estimated_* columns are the best available signal.
    actualInputTokens: integer("actual_input_tokens"),
    actualOutputTokens: integer("actual_output_tokens"),
    costUsd: doublePrecision("cost_usd"),
    entitiesCount: integer("entities_count"),
    relationsCount: integer("relations_count"),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    metadata: jsonb("metadata")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_ingestion_job_events_job_created").on(
      table.jobId,
      sql`${table.createdAt} DESC`,
    ),
    index("idx_ingestion_job_events_job_phase").on(table.jobId, table.phase),
  ],
);

// Per-query retrieval + generation trace (#110). Append-only: each retrieval
// and generation event is its own row, correlated by trace_id, so diagnosing
// a bad answer means reading every row for that trace_id.
export const queryTraces = pgTable(
  "query_traces",
  {
    id: uuid("id").primaryKey(),
    traceId: text("trace_id").notNull(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    kind: text("kind").$type<QueryTraceKind>().notNull(),
    query: text("query"),
    payload: jsonb("payload").$type<QueryTracePayload>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_query_traces_trace_created").on(
      table.traceId,
      sql`${table.createdAt} DESC`,
    ),
    index("idx_query_traces_workspace_created").on(
      table.workspaceId,
      sql`${table.createdAt} DESC`,
    ),
  ],
);

/**
 * Persisted `bun cli eval` results (QA quality-over-time tracking, #evals-ui).
 * Append-only: one row per finished eval (scored payload or `eval-terminal`
 * forensic row for failed/canceled). `targetEnv` records which Postgres/Ollama
 * stack the run actually hit — see EvalTargetEnvSchema for why that's explicit
 * rather than inferred from DATABASE_URL.
 */
export const evalRuns = pgTable(
  "eval_runs",
  {
    id: uuid("id").primaryKey(),
    suite: text("suite").$type<EvalSuite>().notNull(),
    targetEnv: text("target_env").$type<EvalTargetEnv>().notNull(),
    runId: text("run_id").notNull(),
    gitSha: text("git_sha"),
    workspaceTag: text("workspace_tag"),
    payload: jsonb("payload").$type<EvalRunPayload>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_eval_runs_suite_created").on(
      table.suite,
      sql`${table.createdAt} DESC`,
    ),
    index("idx_eval_runs_target_env_created").on(
      table.targetEnv,
      sql`${table.createdAt} DESC`,
    ),
  ],
);

/**
 * Mutable job row for a live (or recently finished) eval child. Same `id` as
 * `RENKONOS_EVAL_ROW_ID` / optional `eval_runs` insert. Heartbeat via
 * `updatedAt`; orphan reconcile uses `pid` + runDir heartbeat file.
 */
export const evalJobs = pgTable(
  "eval_jobs",
  {
    id: uuid("id").primaryKey(),
    suite: text("suite").$type<EvalSuite>().notNull(),
    targetEnv: text("target_env").$type<EvalTargetEnv>().notNull(),
    status: text("status").$type<EvalJobStatus>().notNull(),
    pid: integer("pid"),
    runDir: text("run_dir").notNull(),
    provenanceRunId: text("provenance_run_id").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    exitCode: integer("exit_code"),
    errorMessage: text("error_message"),
  },
  (table) => [
    index("idx_eval_jobs_status_updated").on(
      table.status,
      sql`${table.updatedAt} DESC`,
    ),
  ],
);

/**
 * API keys issued to MCP clients, each with its own tool scope (#api-key-scope).
 *
 * The secret is never stored — only its SHA-256 hash, which is what an
 * incoming `X-API-Key` is matched against — so a leaked database row cannot be
 * replayed as a credential. `keyPrefix` is the short, non-secret fragment the
 * settings UI shows so a human can tell two keys apart.
 *
 * `allowedTools = null` means "every tool", which is what the legacy
 * single-key setup behaved like; an empty array means a key that authenticates
 * but may call nothing, and is a legitimate way to park a key without
 * revoking it.
 */
export const apiKeys = pgTable(
  "api_keys",
  {
    id: uuid("id").primaryKey(),
    name: text("name").notNull(),
    keyHash: text("key_hash").notNull(),
    keyPrefix: text("key_prefix").notNull(),
    allowedTools: jsonb("allowed_tools").$type<string[] | null>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    /** Best-effort last use; written on the auth path, never read for auth. */
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    /** Set instead of deleting, so an audit of past access survives. */
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [
    unique("api_keys_key_hash_unique").on(table.keyHash),
    index("idx_api_keys_created").on(sql`${table.createdAt} DESC`),
  ],
);
