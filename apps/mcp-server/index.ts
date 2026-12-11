import { isErr, match } from "@onrails/result";
import { logger, type Settings } from "@renkonos/core";
import { SettingsLoader } from "@renkonos/core/settings-loader";
import { closeStorage } from "@renkonos/storage";
import { resolveBindHost } from "./routes";
import {
  bootstrapMCPServices,
  RecallMCP,
  type RecallMcpOptions,
} from "./server";

export const MCP_INTEGRATION_DOC_PATH = "docs/MCP_INTEGRATION.md";
export const NON_STDIO_API_KEY_ERROR =
  `RenkonOS MCP server requires RENKONOS_API_KEY when TRANSPORT is not "stdio". ` +
  "Set RENKONOS_API_KEY or RENKONOS_ALLOW_UNAUTH=1 for local development only. " +
  `See ${MCP_INTEGRATION_DOC_PATH}.`;
export const NON_STDIO_ALLOW_UNAUTH_WARNING =
  "RenkonOS MCP server is allowing unauthenticated non-stdio transport because " +
  "RENKONOS_ALLOW_UNAUTH=1 (startup and per-request API-key checks are disabled). " +
  `This is intended for local development only. See ${MCP_INTEGRATION_DOC_PATH}.`;

type ProcessEnvLike = Record<string, string | undefined>;
type LogFn = (message?: unknown, ...optionalParams: unknown[]) => void;
type ExitFn = (code: number) => void;
type SignalName = "SIGINT" | "SIGTERM";
type HonoAppLike = {
  fetch: (request: Request) => Response | Promise<Response>;
};

type RecallMcpRuntime = {
  createHonoApp: () => HonoAppLike;
  runStdio: RecallMCP["runStdio"];
};
type SettingsLoaderLike = Pick<SettingsLoader, "load">;
type ValidateTransportSecurityParams = {
  allowUnauthenticated: boolean;
  apiKey?: string;
  error: LogFn;
  exit: ExitFn;
  transport: string;
  warn: LogFn;
};
type ValidateTransportSecurityResult = { ok: boolean; warned: boolean };
type StartMcpServerResult = { started: boolean; transport: string };

export type StartupDependencies = {
  bootstrapServices?: typeof bootstrapMCPServices;
  closeStorageFn?: typeof closeStorage;
  createRecallMCP?: (
    settings: Settings,
    services?: Awaited<ReturnType<typeof bootstrapMCPServices>>,
    options?: RecallMcpOptions,
  ) => RecallMcpRuntime;
  env?: ProcessEnvLike;
  error?: LogFn;
  exit?: ExitFn;
  loader?: SettingsLoaderLike;
  onSignal?: (signal: SignalName, listener: () => void | Promise<void>) => void;
  serve?: typeof Bun.serve;
  warn?: LogFn;
};

export function validateTransportSecurity(
  params: ValidateTransportSecurityParams,
): ValidateTransportSecurityResult {
  if (params.transport === "stdio" || params.apiKey) {
    return { ok: true, warned: false };
  }

  if (params.allowUnauthenticated) {
    params.warn(NON_STDIO_ALLOW_UNAUTH_WARNING);
    return { ok: true, warned: true };
  }

  params.error(NON_STDIO_API_KEY_ERROR);
  params.exit(1);
  return { ok: false, warned: false };
}

async function loadStartupSettings(
  loader: SettingsLoaderLike,
  error: LogFn,
  exit: ExitFn,
): Promise<Settings | null> {
  const settingsResult = await loader.load();
  if (isErr(settingsResult)) {
    error("Failed to load settings:", settingsResult.error);
    exit(1);
    return null;
  }
  return settingsResult.value;
}

async function createMcpRuntime(
  settings: Settings,
  createRecallMCP: NonNullable<StartupDependencies["createRecallMCP"]>,
  bootstrapServices: typeof bootstrapMCPServices,
  warn: LogFn,
  allowUnauthenticated: boolean,
): Promise<RecallMcpRuntime> {
  const services = await bootstrapServices(settings);
  const verifyResult = await services.inference.verifyAvailability();
  if (isErr(verifyResult)) {
    warn(
      `[inference] ${verifyResult.error.message}\n` +
        "Continuing startup; calls to ingestion/search/graph tools will fail until the model(s) are available.",
    );
  }
  return createRecallMCP(settings, services, { allowUnauthenticated });
}

function registerShutdownHandlers(
  onSignal: StartupDependencies["onSignal"],
  closeStorageFn: typeof closeStorage,
  error: LogFn,
  exit: ExitFn,
): void {
  const shutdown = async () => {
    error("\nShutting down MCP server...");
    await closeStorageFn();
    exit(0);
  };
  onSignal?.("SIGINT", shutdown);
  onSignal?.("SIGTERM", shutdown);
}

function startNetworkTransport(
  mcp: RecallMcpRuntime,
  env: ProcessEnvLike,
  settings: Settings,
  transport: string,
  serve: typeof Bun.serve,
  error: LogFn,
): StartMcpServerResult {
  const port = parseInt(env.PORT || settings.mcpPort.toString(), 10);
  // Shared with the Host allowlist, which decides whether to enforce by asking
  // whether this same bind is loopback.
  const hostname = resolveBindHost(env.MCP_BIND_HOST);
  const app = mcp.createHonoApp();
  error(
    `RenkonOS MCP server starting Streamable HTTP (Hono) on ${hostname}:${port}`,
  );
  serve({
    hostname,
    port,
    fetch: app.fetch,
    idleTimeout: 60,
  });
  return { started: true, transport };
}

const startStdioTransport = async (
  mcp: RecallMcpRuntime,
  transport: string,
  error: LogFn,
  exit: ExitFn,
): Promise<StartMcpServerResult> =>
  match(
    await mcp.runStdio(),
    (): StartMcpServerResult => ({ started: true, transport }),
    (err): StartMcpServerResult => {
      error("Fatal error in MCP server (Stdio):", err);
      exit(1);
      return { started: false, transport };
    },
  );

export async function startMcpServer(
  dependencies: StartupDependencies = {},
): Promise<StartMcpServerResult> {
  const env = dependencies.env ?? process.env;
  const loader = dependencies.loader ?? new SettingsLoader();
  const createRecallMCP =
    dependencies.createRecallMCP ??
    ((
      s: Settings,
      srv?: Awaited<ReturnType<typeof bootstrapMCPServices>>,
      options?: RecallMcpOptions,
    ) => new RecallMCP(s, srv, options));
  const serve = dependencies.serve ?? Bun.serve;
  const error = dependencies.error ?? console.error;
  const warn = dependencies.warn ?? console.warn;
  const exit = dependencies.exit ?? process.exit;
  const onSignal = dependencies.onSignal ?? process.on.bind(process);
  const closeStorageFn = dependencies.closeStorageFn ?? closeStorage;
  const bootstrapServices =
    dependencies.bootstrapServices ?? bootstrapMCPServices;
  const transport = env.TRANSPORT || "stdio";

  const settings = await loadStartupSettings(loader, error, exit);
  if (!settings) return { started: false, transport };

  // Process-global, so it belongs to the entrypoint rather than to whoever
  // happens to construct a `RecallMCP`.
  logger.level = settings.logLevel;

  const allowUnauthenticated = env.RENKONOS_ALLOW_UNAUTH === "1";
  const transportSecurity = validateTransportSecurity({
    allowUnauthenticated,
    apiKey: settings.apiKey,
    error,
    exit,
    transport,
    warn,
  });
  if (!transportSecurity.ok) return { started: false, transport };

  const mcp = await createMcpRuntime(
    settings,
    createRecallMCP,
    bootstrapServices,
    warn,
    allowUnauthenticated,
  );
  registerShutdownHandlers(onSignal, closeStorageFn, error, exit);

  return transport !== "stdio"
    ? startNetworkTransport(mcp, env, settings, transport, serve, error)
    : startStdioTransport(mcp, transport, error, exit);
}

if (import.meta.main) {
  await startMcpServer();
}
