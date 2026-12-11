import { match } from "@onrails/pattern";
import { type InferOk, isErr } from "@onrails/result";
import type { Message, Settings } from "@renkonos/core";
import {
  bootstrapInferenceDefaults,
  createInferenceProvider,
} from "@renkonos/inference";
import { type SearchArm, SearchService } from "@renkonos/search";
import {
  ArtifactRepository,
  ChunkRepository,
  ConversationRepository,
  chunks,
  conversations,
  EmbeddingRepository,
  EntityRepository,
  embeddings,
  evidence,
  getDb,
  LlmModelRepository,
  QueryTraceRepository,
  RelationRepository,
  WorkspaceRepository,
} from "@renkonos/storage";
import { and, eq, sql } from "drizzle-orm";
import { withCliStorage } from "./with-cli-storage.ts";

export interface TraceOptions {
  artifactId?: string;
  query?: string;
  conversationId?: string;
  workspaceId?: string;
  json?: boolean;
}

export interface TraceStage {
  stage: string;
  ok: boolean;
  detail: string;
}

export interface TraceReport {
  ok: boolean;
  stages: TraceStage[];
  firstFailure?: string;
  error?: string;
}

type Recorder = (stage: string, detail: string) => void;

async function countEmbeddingsForArtifact(
  artifactId: string,
  workspaceId: string,
): Promise<number> {
  const rows = await getDb()
    .select({ count: sql<number>`count(*)` })
    .from(embeddings)
    .innerJoin(chunks, eq(chunks.id, embeddings.chunkId))
    .where(
      and(
        eq(chunks.artifactId, artifactId),
        eq(chunks.workspaceId, workspaceId),
      ),
    );
  return Number(rows[0]?.count ?? 0);
}

async function countEvidenceForArtifact(
  artifactId: string,
  workspaceId: string,
): Promise<number> {
  const rows = await getDb()
    .select({ count: sql<number>`count(*)` })
    .from(evidence)
    .innerJoin(chunks, eq(chunks.id, evidence.chunkId))
    .where(
      and(
        eq(chunks.artifactId, artifactId),
        eq(chunks.workspaceId, workspaceId),
      ),
    );
  return Number(rows[0]?.count ?? 0);
}

async function traceEmbeddingStage(
  artifactId: string,
  workspaceId: string,
  chunksEmbedded: number,
  fail: Recorder,
  pass: Recorder,
): Promise<void> {
  const embeddingRows = await countEmbeddingsForArtifact(
    artifactId,
    workspaceId,
  );
  if (embeddingRows < chunksEmbedded) {
    fail(
      "embedding-persist",
      `${embeddingRows} embedding row(s) for ${chunksEmbedded} embedded ` +
        "chunks — persist gap between the embed step and the embeddings table.",
    );
  } else {
    pass("embedding-persist", `${embeddingRows} embedding row(s) present`);
  }
}

async function traceGraphExtractionStage(
  artifactId: string,
  workspaceId: string,
  p: InferOk<Awaited<ReturnType<ChunkRepository["countProgressByArtifactId"]>>>,
  fail: Recorder,
  pass: Recorder,
): Promise<void> {
  if (!p || p.chunksExtracted + p.chunksExtractionFailed === 0) return;

  if (p.chunksExtractionFailed > 0 || p.chunksExtractionNeedsReview > 0) {
    fail(
      "graph-extraction",
      `${p.chunksExtractionFailed} failed, ` +
        `${p.chunksExtractionNeedsReview} needs_review — extraction ` +
        "provider issue (slow local model, provider hang).",
    );
    return;
  }
  const evidenceRows = await countEvidenceForArtifact(artifactId, workspaceId);
  pass(
    "graph-extraction",
    `${p.chunksExtracted} chunk(s) extracted, ${evidenceRows} evidence row(s)`,
  );
}

async function traceChunksStage(
  chunkRepo: ChunkRepository,
  artifactId: string,
  workspaceId: string,
  fail: Recorder,
  pass: Recorder,
): Promise<void> {
  const progressResult = await chunkRepo.countProgressByArtifactId(
    artifactId,
    workspaceId,
  );
  if (isErr(progressResult)) {
    fail("chunks", `Progress query failed: ${progressResult.error.message}`);
    return;
  }
  const p = progressResult.value;
  if (p.chunksTotal === 0) {
    fail(
      "chunks",
      "Zero chunks — chunker failed or content was empty after extraction.",
    );
    return;
  }
  pass("chunks", `${p.chunksTotal} chunk(s) exist`);

  if (p.chunksEmbedded < p.chunksTotal) {
    fail(
      "embedding",
      `${p.chunksEmbedded}/${p.chunksTotal} embedded, ` +
        `${p.chunksEmbeddingFailed} failed — stuck pending means the ` +
        "ingestion worker isn't running; failed means check embedding_error " +
        "(a 'model does not exist' error is the provider-routing footgun).",
    );
  } else {
    pass("embedding", `${p.chunksEmbedded}/${p.chunksTotal} chunks embedded`);
    await traceEmbeddingStage(
      artifactId,
      workspaceId,
      p.chunksEmbedded,
      fail,
      pass,
    );
  }

  await traceGraphExtractionStage(artifactId, workspaceId, p, fail, pass);
}

async function traceArtifactStages(
  artifactRepo: ArtifactRepository,
  chunkRepo: ChunkRepository,
  artifactId: string,
  workspaceId: string,
  fail: Recorder,
  pass: Recorder,
): Promise<void> {
  const artifactResult = await artifactRepo.findById(artifactId, workspaceId);
  if (isErr(artifactResult)) {
    fail("artifact", `Lookup failed: ${artifactResult.error.message}`);
    return;
  }
  if (!artifactResult.value) {
    fail(
      "artifact",
      `No artifact ${artifactId} in workspace ${workspaceId} — ` +
        "ingestion never ran, or content-hash dedup skipped it.",
    );
    return;
  }
  pass("artifact", `Found: "${artifactResult.value.title}"`);
  await traceChunksStage(chunkRepo, artifactId, workspaceId, fail, pass);
}

async function traceQueryStages(
  searchService: SearchService,
  query: string,
  workspaceId: string,
  artifactId: string | undefined,
  fail: Recorder,
  pass: Recorder,
): Promise<void> {
  const arms: SearchArm[] = ["vector", "lexical", "graph"];
  const armSummaries: string[] = [];
  let anyArmHit = false;

  for (const arm of arms) {
    const armResult = await searchService.search(query, workspaceId, {
      isolateArm: arm,
      limit: 10,
    });
    if (isErr(armResult)) {
      armSummaries.push(`${arm}: query failed (${armResult.error.message})`);
      continue;
    }
    const hits = armResult.value;
    anyArmHit ||= hits.length > 0;
    const matchesArtifact = artifactId
      ? hits.some((h) => h.artifact.id === artifactId)
      : undefined;
    armSummaries.push(
      `${arm}: ${hits.length} hit(s)` +
        (matchesArtifact === undefined
          ? ""
          : matchesArtifact
            ? " (includes target artifact)"
            : " (target artifact NOT in this arm)"),
    );
  }

  if (!anyArmHit) {
    fail("search-arms", `No arm returned results — ${armSummaries.join("; ")}`);
  } else {
    pass("search-arms", armSummaries.join("; "));
  }
}

/** One stage per message, plus collects the distinct traceIds seen for the caller to correlate. */
function traceMessageStages(
  messages: Message[],
  fail: Recorder,
  pass: Recorder,
): Set<string> {
  const traceIds = new Set<string>();
  for (const m of messages) {
    const stage = `message[${m.position}] ${m.role}`;
    if (m.traceId) traceIds.add(m.traceId);
    if (m.status === "failed") {
      // The one gap this closes: turns that stall mid-tool-call used to fail
      // silently (see agent/turn.ts markTurnFailed) — the reason only ever
      // lived in this column.
      fail(stage, m.error ?? "failed with no recorded error");
      continue;
    }
    const toolNames = m.toolCalls?.map((c) => c.name).join(", ");
    pass(
      stage,
      m.status +
        (toolNames ? ` — tool_calls: ${toolNames}` : "") +
        (m.traceId ? ` — traceId ${m.traceId}` : ""),
    );
  }
  return traceIds;
}

/** One stage per traceId, summarizing its query_traces rows (#110) oldest-first. */
async function traceQueryTracesStages(
  traceIds: Set<string>,
  workspaceId: string,
  fail: Recorder,
  pass: Recorder,
): Promise<void> {
  if (traceIds.size === 0) {
    pass(
      "query_traces",
      "No traceId on any message — either every turn predates the traceId " +
        "column, or no turn recorded a retrieval/generation event.",
    );
    return;
  }

  const queryTraceRepo = new QueryTraceRepository();
  for (const traceId of traceIds) {
    const rows = await queryTraceRepo.listByTraceId(traceId, workspaceId);
    const stage = `query_traces[${traceId}]`;
    if (isErr(rows)) {
      fail(stage, rows.error.message);
      continue;
    }
    if (rows.value.length === 0) {
      pass(stage, "no rows recorded for this turn");
      continue;
    }
    const summary = rows.value
      .slice()
      .reverse()
      .map((r) =>
        match(r.payload)
          .with(
            { kind: "retrieval" },
            (p) => `retrieval(${p.hits.length} hits, ${p.embeddingModel})`,
          )
          .with({ kind: "generation" }, (p) => `generation(${p.model})`)
          .with({ kind: "compaction" }, (p) => {
            const dropped =
              p.droppedMessages > 0 ? `, ${p.droppedMessages} dropped` : "";
            const watermark =
              p.watermarkIndex >= 0 ? `, watermark=${p.watermarkIndex}` : "";
            const window = p.contextLength ?? "unset";
            return `compaction(${p.elidedResults} elided${dropped}${watermark}, ${p.estimatedTokensBefore}→${p.estimatedTokensAfter} tok, window=${window})`;
          })
          .exhaustive(),
      )
      .join(" → ");
    pass(stage, summary);
  }
}

/**
 * Chat-turn trace, distinct from the artifact/query pipeline stages above:
 * walks a conversation's messages in order (one stage per message) and
 * correlates each assistant turn's `traceId` (#110) against its
 * `query_traces` retrieval/generation rows. This is the read path prod
 * debugging needs instead of hand-written SQL against `messages`.
 */
async function traceConversationStages(
  conversationId: string,
  fail: Recorder,
  pass: Recorder,
): Promise<void> {
  const [conversationRow] = await getDb()
    .select()
    .from(conversations)
    .where(eq(conversations.id, conversationId));
  if (!conversationRow) {
    fail("conversation", `No conversation ${conversationId} found.`);
    return;
  }
  const workspaceId = conversationRow.workspaceId;

  const withMessages = await new ConversationRepository().getWithMessages(
    conversationId,
    workspaceId,
  );
  if (isErr(withMessages) || !withMessages.value) {
    fail(
      "conversation",
      isErr(withMessages)
        ? `Failed to load messages: ${withMessages.error.message}`
        : "Conversation disappeared between lookup and read.",
    );
    return;
  }

  const { messages, title } = withMessages.value;
  if (messages.length === 0) {
    fail("conversation", `"${title ?? "(untitled)"}" has no messages.`);
    return;
  }
  pass(
    "conversation",
    `"${title ?? "(untitled)"}" — ${messages.length} message(s), workspace ${workspaceId}`,
  );

  const traceIds = traceMessageStages(messages, fail, pass);
  await traceQueryTracesStages(traceIds, workspaceId, fail, pass);
}

interface TraceContext {
  settings: Settings;
  workspaceId: string;
  artifactRepo: ArtifactRepository;
  chunkRepo: ChunkRepository;
  embeddingRepo: EmbeddingRepository;
  entityRepo: EntityRepository;
  relationRepo: RelationRepository;
}

interface TraceContextError {
  error: string;
}

async function setupTraceContext(
  opts: TraceOptions,
  settings: Settings,
): Promise<TraceContext | TraceContextError> {
  const workspaceRepo = new WorkspaceRepository();
  const artifactRepo = new ArtifactRepository();
  const chunkRepo = new ChunkRepository();
  const embeddingRepo = new EmbeddingRepository();
  const entityRepo = new EntityRepository();
  const relationRepo = new RelationRepository();

  let workspaceId = opts.workspaceId;
  // Conversation mode resolves its own workspace from the conversation row
  // (traceConversationStages) — only the artifact/query pipeline needs a
  // default workspace guessed here.
  if (!workspaceId && (opts.artifactId || opts.query)) {
    const wsResult = await workspaceRepo.ensureDefault();
    if (isErr(wsResult)) {
      return {
        error: `Could not resolve default workspace: ${wsResult.error.message}`,
      };
    }
    workspaceId = wsResult.value.id;
  }

  return {
    settings,
    // Empty only in conversation-only mode, where it's never read (traceArtifactStages
    // and traceQueryStages only run when workspaceId was resolved above).
    workspaceId: workspaceId ?? "",
    artifactRepo,
    chunkRepo,
    embeddingRepo,
    entityRepo,
    relationRepo,
  };
}

/**
 * Programmatic version of renkonos-pipeline-trace/SKILL.md's stage-by-stage
 * procedure: work forward from the artifact and/or query, stop at the first
 * stage where the expected row is missing or failed/pending — that boundary
 * is the bug, not fusion.
 */
export async function traceCommand(opts: TraceOptions): Promise<TraceReport> {
  if (!opts.artifactId && !opts.query && !opts.conversationId) {
    return {
      ok: false,
      stages: [],
      error:
        "Pass --artifact <id>, --query <text>, and/or --conversation <id> to trace.",
    };
  }

  const result = await withCliStorage(async (settings) => {
    const ctx = await setupTraceContext(opts, settings);
    return "error" in ctx
      ? { ok: false, stages: [], error: ctx.error }
      : await runTraceStages(opts, ctx);
  });
  return isErr(result)
    ? { ok: false, stages: [], error: result.error.message }
    : result.value;
}

async function runTraceStages(
  opts: TraceOptions,
  ctx: TraceContext,
): Promise<TraceReport> {
  const {
    settings,
    workspaceId,
    artifactRepo,
    chunkRepo,
    embeddingRepo,
    entityRepo,
    relationRepo,
  } = ctx;

  const stages: TraceStage[] = [];
  let firstFailure: string | undefined;
  const fail: Recorder = (stage, detail) => {
    stages.push({ stage, ok: false, detail });
    firstFailure ??= stage;
  };
  const pass: Recorder = (stage, detail) => {
    stages.push({ stage, ok: true, detail });
  };

  if (opts.artifactId) {
    await traceArtifactStages(
      artifactRepo,
      chunkRepo,
      opts.artifactId,
      workspaceId,
      fail,
      pass,
    );
  }

  if (opts.query) {
    // See the matching comment in commands/podcast.ts: a one-shot CLI
    // invocation has no boot-time hook to seed/resolve the `llm_models`
    // catalog, so thread it through here rather than relying on a bare
    // settings.json pin.
    const resolvedModels = await bootstrapInferenceDefaults(
      new LlmModelRepository(),
      settings,
      "trace",
    );
    const inference = createInferenceProvider(settings, resolvedModels);
    const searchService = new SearchService(
      embeddingRepo,
      chunkRepo,
      settings,
      { inference, entityRepo, relationRepo },
    );
    await traceQueryStages(
      searchService,
      opts.query,
      workspaceId,
      opts.artifactId,
      fail,
      pass,
    );
  }

  if (opts.conversationId) {
    await traceConversationStages(opts.conversationId, fail, pass);
  }

  return { ok: firstFailure === undefined, stages, firstFailure };
}
