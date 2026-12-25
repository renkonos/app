import { createMcpHonoApp } from "@modelcontextprotocol/hono";
import type {
  CallToolResult,
  ServerContext,
} from "@modelcontextprotocol/server";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { isErr, type ResultAsync } from "@onrails/result";
import type { ToolProgress } from "@renkonos/agent-tools";
import { type BrowserDriver, createBrowserDriver } from "@renkonos/browser";
import {
  type ApiKeyScope,
  logger,
  type Settings,
  toLoggableError,
  tryAsync,
} from "@renkonos/core";
import {
  ExtractionService,
  GraphService,
  ResolutionService,
} from "@renkonos/graph";
import {
  bootstrapInferenceDefaults,
  createInferenceProvider,
  type InferenceProvider,
} from "@renkonos/inference";
import { IngestionService } from "@renkonos/ingestion";
import { SearchService } from "@renkonos/search";
import {
  ApiKeyRepository,
  ArtifactRepository,
  ChunkRepository,
  EmbeddingRepository,
  EntityRepository,
  EvalRunRepository,
  IngestionJobRepository,
  initializeStorage,
  LlmModelRepository,
  QueryTraceRepository,
  RelationRepository,
  WorkspaceDriftRepository,
  WorkspaceRepository,
} from "@renkonos/storage";
import {
  createWebSearchProvider,
  type WebFetcher,
  WebFetcherService,
  type WebSearchProvider,
} from "@renkonos/web";
import type { Hono } from "hono";
import type { z } from "zod";
import { apiKeyToolGate } from "./api-key-scope.js";
import {
  registerRoutes,
  resolveSecurityConfig,
  resolveWorkspaceId,
} from "./routes.js";
import { registerDefaultTools } from "./tools/default-tools.js";
import type {
  Bindings,
  RegisteredTool,
  RegisterToolOptions,
  Variables,
} from "./types.js";
import { workspaceToolGate } from "./workspace-tool-gate.js";

export type { ToolHandler } from "./types.js";

type DefaultMcpServicesOptions = {
  inference?: InferenceProvider;
};
type ToolLogContext = {
  traceId: string;
  tool: string;
  workspaceId: string;
};

/**
 * Bag of services and repositories that `RecallMCP` needs to register
 * tools and serve requests.
 *
 * Production wiring is built by `defaultMCPServices(settings)`; tests
 * construct a partial fake (or swap individual services for a real
 * one wired against a test DB) and pass it to `new RecallMCP(...)`.
 *
 * Mirrors the `RouteServices` pattern used by the dashboard's chat
 * route handlers — explicit constructor injection, no module-level
 * mocks, no `@ts-expect-error` reaches into private fields.
 */
export type MCPServices = {
  /** The shared provider injected into every service below. */
  inference: InferenceProvider;
  ingestionService: IngestionService;
  searchService: SearchService;
  extractionService: ExtractionService;
  graphService: GraphService;
  resolutionService: ResolutionService;
  entityRepo: EntityRepository;
  relationRepo: RelationRepository;
  artifactRepo: ArtifactRepository;
  chunkRepo: ChunkRepository;
  ingestionJobRepo: IngestionJobRepository;
  llmModelRepo: LlmModelRepository;
  workspaceRepo: WorkspaceRepository;
  workspaceDriftRepo: WorkspaceDriftRepository;
  evalRunRepo: EvalRunRepository;
  /** Issued API keys and their per-key tool scopes. */
  apiKeyRepo: ApiKeyRepository;
  /** Absent unless a search provider + credential is configured. */
  webSearch?: WebSearchProvider;
  /** SSRF-hardened page fetcher for ephemeral `web_fetch` reads. */
  webFetcher: WebFetcher;
  /** Absent when browser driving is switched off for this instance. */
  browser?: BrowserDriver;
};

/**
 * Pure factory for the production MCP service graph. Initializes the
 * storage client as a side-effect (idempotent — safe to re-call with
 * the same DATABASE_URL).
 *
 * Pass a pre-built `inference` provider (typically constructed from the
 * `llm_models` catalog defaults — see `bootstrapMCPInference`) to
 * thread DB-driven model ids into every service in one place.
 */
type McpRepos = {
  artifactRepo: ArtifactRepository;
  chunkRepo: ChunkRepository;
  embeddingRepo: EmbeddingRepository;
  queryTraceRepo: QueryTraceRepository;
  entityRepo: EntityRepository;
  relationRepo: RelationRepository;
  ingestionJobRepo: IngestionJobRepository;
  llmModelRepo: LlmModelRepository;
  workspaceRepo: WorkspaceRepository;
  workspaceDriftRepo: WorkspaceDriftRepository;
  evalRunRepo: EvalRunRepository;
  apiKeyRepo: ApiKeyRepository;
};

const createMcpRepos = (): McpRepos => ({
  artifactRepo: new ArtifactRepository(),
  chunkRepo: new ChunkRepository(),
  embeddingRepo: new EmbeddingRepository(),
  queryTraceRepo: new QueryTraceRepository(),
  entityRepo: new EntityRepository(),
  relationRepo: new RelationRepository(),
  ingestionJobRepo: new IngestionJobRepository(),
  llmModelRepo: new LlmModelRepository(),
  workspaceRepo: new WorkspaceRepository(),
  workspaceDriftRepo: new WorkspaceDriftRepository(),
  evalRunRepo: new EvalRunRepository(),
  apiKeyRepo: new ApiKeyRepository(),
});

export function defaultMCPServices(
  settings: Settings,
  options: DefaultMcpServicesOptions = {},
): MCPServices {
  initializeStorage(settings);
  const repos = createMcpRepos();

  // One provider for every service — each would otherwise construct its
  // own settings-only instance via its `?? createInferenceProvider` fallback.
  const inference = options.inference ?? createInferenceProvider(settings);
  const extractionService = new ExtractionService(settings, {
    chunkRepo: repos.chunkRepo,
    inference,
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
    { extractionService, inference, webFetcher },
  );

  const searchService = new SearchService(
    repos.embeddingRepo,
    repos.chunkRepo,
    settings,
    {
      inference,
      entityRepo: repos.entityRepo,
      relationRepo: repos.relationRepo,
      queryTraceRepo: repos.queryTraceRepo,
    },
  );

  return {
    inference,
    ingestionService,
    searchService,
    extractionService,
    graphService,
    resolutionService,
    ...repos,
    webFetcher,
    ...outboundCapabilities(settings),
  };
}

/**
 * Web search and browser driving, each present only when configured. Both are
 * lazy at the edges — no credential means no provider at all, and the driver
 * launches Chromium only once a program actually drives one.
 */
function outboundCapabilities(
  settings: Settings,
): Pick<MCPServices, "webSearch" | "browser"> {
  const webSearch = createWebSearchProvider(settings);
  return {
    ...(webSearch ? { webSearch } : {}),
    ...(settings.browser.enabled
      ? { browser: createBrowserDriver(settings) }
      : {}),
  };
}

/**
 * Async boot helper that mirrors `getDashboardServices`: seeds the
 * `llm_models` catalog if empty, resolves DB-driven model defaults,
 * and wires them into a single inference provider used by every MCP
 * service. Use this from the binary entrypoint; tests can keep
 * calling `defaultMCPServices(settings)` synchronously.
 */
export async function bootstrapMCPServices(
  settings: Settings,
): Promise<MCPServices> {
  initializeStorage(settings);
  const llmModelRepo = new LlmModelRepository();
  const resolved = await bootstrapInferenceDefaults(
    llmModelRepo,
    settings,
    "mcp",
  );
  const inference = createInferenceProvider(settings, resolved);
  return defaultMCPServices(settings, { inference });
}

export type RecallMcpOptions = {
  allowUnauthenticated?: boolean;
};

export class RecallMCP {
  /**
   * Tool registry. Public + ReadonlyMap so tests and callers can
   * introspect without a backdoor; mutations go through `registerTool`.
   */
  readonly tools: ReadonlyMap<string, RegisteredTool>;
  /**
   * The injected service graph. Public + readonly so tests (and the
   * graph-e2e fixture's worker) can grab `services.ingestionJobRepo`
   * etc. directly. Construction is pinned at `new RecallMCP(...)` time;
   * swapping a service post-construction is not supported.
   */
  readonly services: MCPServices;

  readonly #settings: Settings;
  readonly #allowUnauthenticated: boolean;
  readonly #mutableTools: Map<string, RegisteredTool<z.ZodTypeAny>> = new Map();

  constructor(
    settings: Settings,
    services: MCPServices = defaultMCPServices(settings),
    options: RecallMcpOptions = {},
  ) {
    this.#settings = settings;
    this.#allowUnauthenticated = options.allowUnauthenticated ?? false;
    this.services = services;
    this.tools = this.#mutableTools;

    registerDefaultTools({
      registerTool: this.registerTool.bind(this),
      services: { ...services, settings },
    });
  }

  /**
   * Creates and configures a new MCP Server instance with current tool registry.
   * @internal
   */
  createServerInstance(workspaceId: string): McpServer {
    const mcpServer = new McpServer(
      { name: "renkonos", version: "0.10.0" }, // x-release-please-version
      { capabilities: { tools: {} } },
    );
    for (const [name, tool] of this.tools) {
      const wrappedHandler = async (
        args: z.infer<z.ZodTypeAny>,
        context: ServerContext,
      ): Promise<CallToolResult> => {
        const start = performance.now();
        const traceId = crypto.randomUUID();
        const baseContext: ToolLogContext = {
          traceId,
          tool: name,
          workspaceId,
        };

        logger.info(baseContext, "MCP Tool Call");

        try {
          const blocked = await this.#gateToolCall(baseContext);
          if (blocked) return blocked;
          const result = await tool.handler(args, workspaceId, {
            traceId,
            signal: context.mcpReq.signal,
            onProgress: progressReporter(context),
          });
          const duration = performance.now() - start;

          if (result.isError) {
            logger.error(
              { ...baseContext, duration, isError: true },
              "MCP Tool Result Error",
            );
          } else {
            logger.info({ ...baseContext, duration }, "MCP Tool Success");
          }

          return result;
        } catch (error) {
          logger.error(
            {
              ...baseContext,
              duration: performance.now() - start,
              error: toLoggableError(error),
            },
            "MCP Tool Execution Fatal Error",
          );
          throw error;
        }
      };

      mcpServer.registerTool(
        name,
        {
          description: tool.description,
          inputSchema: tool.schema,
          ...(tool.title ? { title: tool.title } : {}),
          ...(tool.outputSchema ? { outputSchema: tool.outputSchema } : {}),
          ...(tool.annotations ? { annotations: tool.annotations } : {}),
        },
        wrappedHandler,
      );
    }
    return mcpServer;
  }

  registerTool<T extends z.ZodTypeAny>(
    name: string,
    description: string,
    schema: T,
    options: RegisterToolOptions<T>,
  ): void {
    const registered: RegisteredTool<T> = {
      description,
      schema,
      handler: options.handler,
      title: options.title,
      outputSchema: options.outputSchema,
      annotations: options.annotations,
    };
    this.#mutableTools.set(name, registered as RegisteredTool<z.ZodTypeAny>);
  }

  runStdio(): ResultAsync<void, Error> {
    return tryAsync(this.#startStdioServer());
  }

  async #startStdioServer(): Promise<void> {
    const workspaceId = this.#settings.defaultWorkspaceId;
    serveStdio(() => this.createServerInstance(workspaceId));
    console.error("RenkonOS MCP server running on stdio");
  }

  /**
   * Both pre-execution gates, in cost order: the API key's tool scope is a
   * pure in-memory check, the workspace check may hit Postgres. Returns the
   * refusal to send back, or `null` when the call may proceed.
   */
  async #gateToolCall(context: ToolLogContext): Promise<CallToolResult | null> {
    const outOfScope = apiKeyToolGate(context.tool);
    if (outOfScope) {
      logger.warn(context, "MCP Tool Call outside API key scope");
      return outOfScope;
    }
    return workspaceToolGate(
      context.tool,
      context.workspaceId,
      this.services.workspaceRepo,
    );
  }

  /**
   * Looks the presented secret up among issued keys and stamps its last use.
   * The stamp is fire-and-forget: a failed bookkeeping write must never turn a
   * valid key into a rejected request.
   */
  async #resolveApiKeyScope(secret: string): Promise<ApiKeyScope | null> {
    const resolved = await this.services.apiKeyRepo.resolveScope(secret);
    if (isErr(resolved) || resolved.value === null) return null;

    const scope = resolved.value;
    void this.services.apiKeyRepo.touch(scope.keyId);
    return scope;
  }

  /**
   * Origin and Host are checked twice on purpose: the adapter's own middleware
   * is hostname-only and port-agnostic, while `registerSecurityMiddleware`
   * additionally pins protocol and port. The adapter's checks cannot be turned
   * off — omitting `allowedOrigins` makes it enable a localhost-only default
   * instead — so both ends read one `resolveSecurityConfig()`, resolved here.
   */
  createHonoApp() {
    const security = resolveSecurityConfig();
    const app = createMcpHonoApp({
      host: security.bindHost,
      ...(security.allowedHosts ? { allowedHosts: security.allowedHosts } : {}),
      allowedOrigins: security.allowedOriginHostnames,
      // The adapter returns a bare `Hono`; our routes and middleware read the
      // `workspaceId` they set plus the `parsedBody` the adapter's own JSON
      // middleware stashes, so the app is re-typed with those variables here.
    }) as unknown as Hono<{
      Bindings: Bindings;
      Variables: Variables;
    }>;
    // v2 builds a fresh server per request, so the workspace is resolved per
    // request too — from the raw headers, since the factory runs outside Hono.
    const mcpHandler = createMcpHandler(({ requestInfo }) =>
      this.createServerInstance(
        requestInfo
          ? resolveWorkspaceId(
              requestInfo.headers,
              this.#settings.defaultWorkspaceId,
            )
          : this.#settings.defaultWorkspaceId,
      ),
    );
    registerRoutes(
      app,
      {
        mcpHandler,
        settings: {
          defaultWorkspaceId: this.#settings.defaultWorkspaceId,
          apiKey: this.#settings.apiKey,
          allowUnauthenticated: this.#allowUnauthenticated,
        },
        resolveApiKeyScope: (secret) => this.#resolveApiKeyScope(secret),
      },
      security,
    );
    return app;
  }
}

/**
 * Bridges MCP's `progressToken` convention onto the shared `ToolCtx.onProgress`
 * sink. Clients opt in per call by sending a token; without one the spec has
 * nowhere to address the notifications, so executors get no sink and skip the
 * work of building updates.
 */
function progressReporter(
  context: ServerContext,
): ((update: ToolProgress) => void) | undefined {
  const progressToken = context.mcpReq._meta?.progressToken;
  return progressToken === undefined
    ? undefined
    : (update) => {
        void context.mcpReq
          .notify({
            method: "notifications/progress",
            params: { progressToken, ...update },
          })
          .catch((error: unknown) => {
            // A closed stream is the normal end of a cancelled call, not a fault.
            logger.debug(
              { error: toLoggableError(error) },
              "Dropped MCP progress notification",
            );
          });
      };
}
