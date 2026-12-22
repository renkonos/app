import { isErr, match } from "@onrails/result";
import type { AgentToolServices } from "@renkonos/agent-tools";
import { createBrowserDriver } from "@renkonos/browser";
import { logger, type Settings } from "@renkonos/core";
import { SettingsLoader } from "@renkonos/core/settings-loader";
import {
  ExtractionService,
  GraphService,
  ResolutionService,
} from "@renkonos/graph";
import {
  createInferenceProvider,
  type InferenceProvider,
  resolveExtractionProvider,
  resolveInferenceDefaults,
  seedLlmCatalogIfEmpty,
} from "@renkonos/inference";
import { IngestionService } from "@renkonos/ingestion";
import { closeAllMcpClients } from "@renkonos/mcp-client";
import { SearchService } from "@renkonos/search";
import {
  ApiKeyRepository,
  ArtifactRepository,
  ChunkRepository,
  ConversationRepository,
  EmbeddingRepository,
  EntityRepository,
  EvalRunRepository,
  IngestionJobEventRepository,
  IngestionJobRepository,
  initializeStorage,
  LlmModelRepository,
  PodcastEpisodeRepository,
  QueryTraceRepository,
  RelationRepository,
  setupDatabase,
  WorkspaceDriftRepository,
  WorkspaceRepository,
} from "@renkonos/storage";
import { createWebSearchProvider, WebFetcherService } from "@renkonos/web";
import { liveConversationIds } from "./live-runs";

/**
 * Single composition root for the dashboard process.
 *
 * Repositories and services are flat at the top level so any server-fn
 * file can pull just the dependency it needs (`services.entityRepo`,
 * `services.ingestionService`, etc.) without going through nested
 * sub-bags. The chat agent gets its narrower `AgentToolServices`
 * projection via `services.toolServices` — an inert reference into
 * this same graph, not a separate construction.
 *
 * Construction is intentionally process-wide (cached singleton): each
 * service holds a pooled DB / inference client. Re-initializing per
 * request would exhaust Postgres connections and quadruple inference
 * handshake latency. Tests can build their own graph via
 * `createDashboardServices(settings)` for isolation.
 */
export type DashboardServices = {
  settings: Settings;
  /** The completion-side provider every domain service above is wired
   * with — exposed directly for callers (e.g. podcast generation) that
   * need a raw `InferenceProvider` rather than one baked into a service. */
  inference: InferenceProvider;
  // Repositories
  artifactRepo: ArtifactRepository;
  chunkRepo: ChunkRepository;
  embeddingRepo: EmbeddingRepository;
  entityRepo: EntityRepository;
  relationRepo: RelationRepository;
  ingestionJobRepo: IngestionJobRepository;
  eventRepo: IngestionJobEventRepository;
  conversationRepo: ConversationRepository;
  llmModelRepo: LlmModelRepository;
  queryTraceRepo: QueryTraceRepository;
  podcastEpisodeRepo: PodcastEpisodeRepository;
  /** Issued MCP keys and their per-key tool scopes (settings surface). */
  apiKeyRepo: ApiKeyRepository;
  // Services
  ingestionService: IngestionService;
  searchService: SearchService;
  extractionService: ExtractionService;
  graphService: GraphService;
  resolutionService: ResolutionService;
  /**
   * Narrower projection consumed by the chat agent's tool layer
   * (`buildChatTools`). Same instances as the top-level fields — this
   * is a view, not a copy, so a service swapped at construction time
   * is reflected here too.
   */
  toolServices: AgentToolServices;
};
type CreateDashboardServicesOptions = {
  inference?: InferenceProvider;
  extractionInference?: InferenceProvider;
};

const settingsWithCompletionProvider = (
  settings: Settings,
  provider: Settings["inference"]["provider"],
): Settings => ({
  ...settings,
  inference: {
    ...settings.inference,
    completionProvider: provider,
  },
});

/**
 * Builds the extraction-side provider. Pinning the resolved extraction
 * provider as `completionProvider` is a no-op when it already equals the
 * completion precedence (`createInferenceProvider` applies the same
 * `completionProvider ?? provider` fallback), so no equality
 * short-circuit is needed.
 */
const createExtractionInferenceProvider = (
  settings: Settings,
  resolved: Parameters<typeof createInferenceProvider>[1],
): InferenceProvider =>
  createInferenceProvider(
    settingsWithCompletionProvider(
      settings,
      resolveExtractionProvider(settings),
    ),
    resolved,
  );

async function loadSettings(): Promise<Settings> {
  const loaded = await new SettingsLoader().load();
  return match(
    loaded,
    (s) => s,
    (e) => {
      throw e;
    },
  );
}

/**
 * Pure factory: builds a fresh service graph from the given settings.
 * Initializes the storage client as a side-effect (idempotent — safe
 * to call multiple times with the same DATABASE_URL).
 *
 * Pass a pre-built `inference` provider to thread DB-driven model
 * defaults from the catalog into all services in one place. When
 * omitted, each service constructs its own provider from settings
 * alone — fine for tests but skips the catalog.
 *
 * Use `getDashboardServices()` for the cached production path. Use this
 * factory directly in tests or when a process needs an isolated graph.
 */
const createDashboardRepositories = () => ({
  artifactRepo: new ArtifactRepository(),
  chunkRepo: new ChunkRepository(),
  embeddingRepo: new EmbeddingRepository(),
  entityRepo: new EntityRepository(),
  relationRepo: new RelationRepository(),
  ingestionJobRepo: new IngestionJobRepository(),
  eventRepo: new IngestionJobEventRepository(),
  conversationRepo: new ConversationRepository(),
  llmModelRepo: new LlmModelRepository(),
  queryTraceRepo: new QueryTraceRepository(),
  podcastEpisodeRepo: new PodcastEpisodeRepository(),
  apiKeyRepo: new ApiKeyRepository(),
});

function wireDashboardDomainServices(
  settings: Settings,
  repos: ReturnType<typeof createDashboardRepositories>,
  inference?: InferenceProvider,
  extractionInference?: InferenceProvider,
) {
  const extractionService = new ExtractionService(settings, {
    chunkRepo: repos.chunkRepo,
    ...((extractionInference ?? inference)
      ? { inference: extractionInference ?? inference }
      : {}),
  });
  const graphService = new GraphService(repos.entityRepo, repos.relationRepo);
  const resolutionService = new ResolutionService(repos.entityRepo, {
    settings,
    relationRepo: repos.relationRepo,
  });
  const webFetcher = new WebFetcherService({
    allowPrivateAddresses: settings.web.allowPrivateFetch,
  });
  const ingestionService = new IngestionService(
    repos.artifactRepo,
    repos.chunkRepo,
    repos.embeddingRepo,
    settings,
    {
      extractionService,
      webFetcher,
      ...(inference ? { inference } : {}),
    },
  );
  const searchService = new SearchService(
    repos.embeddingRepo,
    repos.chunkRepo,
    settings,
    {
      ...(inference ? { inference } : {}),
      entityRepo: repos.entityRepo,
      relationRepo: repos.relationRepo,
      queryTraceRepo: repos.queryTraceRepo,
    },
  );

  return {
    extractionService,
    graphService,
    resolutionService,
    ingestionService,
    searchService,
    webFetcher,
    queryTraceRepo: repos.queryTraceRepo,
  };
}

export function createDashboardServices(
  settings: Settings,
  options: CreateDashboardServicesOptions = {},
): DashboardServices {
  initializeStorage(settings);

  const repos = createDashboardRepositories();
  const webSearch = createWebSearchProvider(settings);
  const { webFetcher, ...domain } = wireDashboardDomainServices(
    settings,
    repos,
    options.inference,
    options.extractionInference,
  );

  return {
    settings,
    // Falls back to a plain settings-only provider, same as every
    // `wireDashboardDomainServices` callee already does when `options.inference`
    // is omitted (tests/isolated callers).
    inference: options.inference ?? createInferenceProvider(settings),
    ...repos,
    ...domain,
    toolServices: {
      ingestionService: domain.ingestionService,
      ingestionJobRepo: repos.ingestionJobRepo,
      artifactRepo: repos.artifactRepo,
      chunkRepo: repos.chunkRepo,
      searchService: domain.searchService,
      extractionService: domain.extractionService,
      graphService: domain.graphService,
      resolutionService: domain.resolutionService,
      entityRepo: repos.entityRepo,
      workspaceRepo: new WorkspaceRepository(),
      workspaceDriftRepo: new WorkspaceDriftRepository(),
      llmModelRepo: repos.llmModelRepo,
      evalRunRepo: new EvalRunRepository(),
      // Outbound caps stay absent when unconfigured — `web_search` /
      // `browser_run` then report unavailable instead of erroring mid-turn.
      // `web_fetch` always gets the same SSRF-hardened fetcher ingest uses.
      webFetcher,
      ...(webSearch ? { webSearch } : {}),
      ...(settings.browser.enabled
        ? { browser: createBrowserDriver(settings) }
        : {}),
      settings,
    },
  };
}

let cachePromise: Promise<DashboardServices> | null = null;

export function resetDashboardServicesCache(): void {
  cachePromise = null;
  // Settings may have changed a client's command/url/credentials — a stale
  // cached connection must not survive into the next service graph.
  closeAllMcpClients().catch((error) => {
    logger.warn(
      { err: error },
      "dashboard: failed to close mcp clients on cache reset",
    );
  });
}

/**
 * Cached accessor for the production service graph. First call loads
 * settings, seeds the LLM catalog if empty (best-effort discovery
 * against configured providers), resolves per-provider model defaults
 * from the catalog, and threads them into a single inference provider
 * shared by every downstream service.
 *
 * The promise is cached synchronously, so concurrent first calls share
 * one initialization (no duplicated migrations/seeding). A failed init
 * clears the cache so the next call retries instead of pinning the
 * rejection forever.
 */
export function getDashboardServices(): Promise<DashboardServices> {
  cachePromise ??= buildDashboardServices().catch((error) => {
    cachePromise = null;
    throw error;
  });
  return cachePromise;
}

/**
 * Self-heal assistant rows left `streaming` by a process that died mid-stream.
 *
 * `onAbort` covers a cancelled turn inside a live process; nothing covers a
 * crash or a redeploy, and those rows would otherwise stay `streaming` forever
 * (the client-side hydrator drops them, so the turn just vanishes on reload).
 * Best-effort: a reaper failure must never block boot.
 *
 * Runs of this process are skipped by name. The age is turn start, and a turn
 * resumed after a long approval pause is old and still in flight.
 */
async function reapOrphanedStreamingMessages(
  olderThanMs: number,
): Promise<void> {
  const result = await new ConversationRepository().reapOrphanedStreaming({
    olderThanMs,
    exceptConversationIds: liveConversationIds(),
  });
  match(
    result,
    (reaped) => {
      if (reaped > 0) {
        logger.info(
          { reaped, olderThanMs },
          "dashboard: reaped orphaned streaming messages",
        );
      }
    },
    (error) => {
      logger.warn(
        { err: error.message },
        "dashboard: orphaned-stream reaper failed; stale placeholders remain",
      );
    },
  );
}

/**
 * Fail podcast episodes left `running` by a process that died mid-generation.
 *
 * Unlike the streaming reaper this needs no age threshold and no periodic
 * sweep: generation is in-process, so at boot nothing can legitimately be in
 * flight. It also has to happen — a stranded `running` row holds its
 * workspace's single-flight slot (the partial unique index backing it can't
 * express liveness), so without this one workspace would be unable to
 * generate again until the row was cleared by hand.
 */
async function reapOrphanedPodcastEpisodes(): Promise<void> {
  const result = await new PodcastEpisodeRepository().reapOrphanedRunning();
  match(
    result,
    (reaped) => {
      if (reaped > 0) {
        logger.info({ reaped }, "dashboard: failed orphaned podcast episodes");
      }
    },
    (error) => {
      logger.warn(
        { err: error.message },
        "dashboard: podcast episode reaper failed; a workspace may be unable to start a new episode",
      );
    },
  );
}

/**
 * A boot-only reap leaves a hole: the threshold is an *age*, so rows orphaned
 * by a crash are younger than it when the replacement process starts and
 * nothing looks again — they stay `streaming` until some later boot happens to
 * land more than one threshold after the crash.
 */
const REAPER_SWEEP_INTERVAL_MS = 5 * 60_000;

/** Unref'd so the sweep never holds the process open. */
function startOrphanedStreamingSweep(settings: Settings): void {
  const timer = setInterval(() => {
    void reapOrphanedStreamingMessages(settings.agent.staleStreamingMs);
  }, REAPER_SWEEP_INTERVAL_MS);
  timer.unref?.();
}

async function buildDashboardServices(): Promise<DashboardServices> {
  const settings = await loadSettings();
  // Storage must be live before the catalog repo is touched. Cheap
  // (idempotent) — `createDashboardServices` calls it again with the
  // same URL and short-circuits.
  initializeStorage(settings);
  const migrateResult = await setupDatabase();
  if (isErr(migrateResult)) {
    throw migrateResult.error;
  }
  // At boot this process streams nothing, so every open row is an orphan. A dev
  // server can share the database with a live one, so there the age decides.
  await reapOrphanedStreamingMessages(
    process.env.NODE_ENV === "production" ? 0 : settings.agent.staleStreamingMs,
  );
  startOrphanedStreamingSweep(settings);
  await reapOrphanedPodcastEpisodes();
  const llmModelRepo = new LlmModelRepository();

  await seedLlmCatalogIfEmpty(llmModelRepo, settings).match(
    (result) => {
      if (result.seeded) {
        logger.info(
          { ollama: result.ollama, openrouter: result.openrouter },
          "dashboard: seeded llm_models catalog on first boot",
        );
      }
    },
    (err) => {
      logger.warn(
        { err: err.message },
        "dashboard: llm_models seed failed; resolution will fall back to settings",
      );
    },
  );

  const resolved = await resolveInferenceDefaults(llmModelRepo, settings).match(
    (map) => map,
    (err) => {
      logger.warn(
        { err: err.message },
        "dashboard: catalog default resolution failed; using settings only",
      );
      return {};
    },
  );

  const inference = createInferenceProvider(settings, resolved);
  const extractionInference = createExtractionInferenceProvider(
    settings,
    resolved,
  );
  return createDashboardServices(settings, { inference, extractionInference });
}
