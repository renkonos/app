import { mkdir, rm, symlink } from "node:fs/promises";
import { join } from "node:path";
import { logger, type Settings } from "@renkonos/core";
import { renkonosHome } from "@renkonos/core/uploads";
import { DEFAULT_CLAUDE_CLI_BINARY, promptOf } from "@renkonos/inference";
import {
  type AnyChatMiddleware,
  type ChatMiddleware,
  type ChatMiddlewareConfig,
  type DebugConfig,
  EventType,
  type Logger,
  type ModelMessage,
  type StreamChunk,
} from "@tanstack/ai";
import { claudeCodeText } from "@tanstack/ai-claude-code";
import { defineSandbox, withSandbox } from "@tanstack/ai-sandbox";
import { localProcessSandbox } from "@tanstack/ai-sandbox-local-process";
import { z } from "zod";
import { messageText } from "./message-text";
import type { AgentModel } from "./model";

/**
 * The chat agent on the local `claude` binary, so a turn runs on the user's
 * Claude subscription login instead of a metered API key.
 *
 * `claude` runs its own tool loop. It sees only this turn's RenkonOS tools,
 * served over a loopback MCP bridge that TanStack AI starts for each call: no
 * built-in tools, no user settings, hooks or slash commands, no saved session.
 */

/** The bridge's MCP server name; allowing the server allows its tools only. */
const BRIDGED_TOOLS = "mcp__tanstack";

/**
 * Host env the child gets on top of PATH, HOME and the locale. Without USER,
 * `claude` finds no keychain login. `ANTHROPIC_API_KEY` stays out on purpose:
 * a stray key would move billing off the subscription.
 */
const PASS_ENV = [
  "USER",
  "LOGNAME",
  "SHELL",
  "CLAUDE_CONFIG_DIR",
  "CLAUDE_CODE_OAUTH_TOKEN",
  "ANTHROPIC_BASE_URL",
];

const scratchDir = (): string => join(renkonosHome(), "claude-scratch");
const shimDir = (): string => join(scratchDir(), "bin");

/**
 * Makes the scratch directory `claude` runs in, readable by this user only:
 * the bridge's bearer token sits there during a call. The adapter starts its
 * runner with `node`, so on a host without Node, Bun stands in for it.
 */
const prepareScratch: AnyChatMiddleware = {
  name: "claude-scratch",
  setup: async () => {
    await mkdir(shimDir(), { recursive: true, mode: 0o700 });
    if (Bun.which("node")) return;
    const node = join(shimDir(), "node");
    await rm(node, { force: true });
    // Two turns can race to make the same link; either one is right.
    await symlink(process.execPath, node).catch(() => undefined);
  },
};

const toPromptTurn = (message: ModelMessage) => ({
  role: message.role,
  content: messageText(message),
});

/**
 * The whole conversation as one user message: the adapter keeps no session,
 * and on its own it drops tool results from the history.
 */
export const flattenHistory = (
  messages: readonly ModelMessage[],
): ModelMessage[] => [
  {
    role: "user",
    content: promptOf(
      messages.map(toPromptTurn).filter((turn) => turn.content.trim() !== ""),
    ),
  },
];

const withheldNote = (names: readonly string[]): string =>
  `These tools need the user's approval, which the Claude CLI provider cannot ask for, so you do not have them now: ${names.join(", ")}. If the user asks for something that needs one, say so. They can switch to another provider or turn off "confirm mutations" in Settings.`;

/**
 * The bridge cannot pause for an approval, so a tool that needs one is left
 * out. Dropping the flag instead would run it without asking.
 */
export const claudeCallConfig = (
  config: Pick<ChatMiddlewareConfig, "messages" | "systemPrompts" | "tools">,
): Partial<ChatMiddlewareConfig> => {
  const withheld = config.tools.filter((t) => t.needsApproval);
  const names = withheld.map((t) => t.name);
  return {
    providerMessages: flattenHistory(config.messages),
    tools: config.tools.filter((t) => !t.needsApproval),
    ...(names.length > 0
      ? { systemPrompts: [...config.systemPrompts, withheldNote(names)] }
      : {}),
  };
};

const ResultLineSchema = z.object({
  type: z.literal("result"),
  is_error: z.boolean(),
  result: z.string().optional(),
});

/** What a failed run tells the user. */
export const claudeFailure = (message: string): string =>
  /code 127|ENOENT|not found/.test(message)
    ? `The claude CLI could not start. Install it, or set inference.claudeCli.binaryPath. (${message})`
    : /not logged in|\/login|invalid api key|authenticat/i.test(message)
      ? `The claude CLI is not logged in. Run \`claude\` on the server's host and log in. (${message})`
      : message;

const toRunError = (chunk: StreamChunk, message: string): StreamChunk => ({
  type: EventType.RUN_ERROR,
  message: claudeFailure(message),
  timestamp: chunk.timestamp,
});

/**
 * `claude` reports an API or login error as a "success" result with `is_error`
 * set, and the adapter reads only the "success". The raw line reaches us
 * through the adapter's provider log, so the pair of a logger and a middleware
 * turns that finish back into an error.
 */
export const failureWatch = () => {
  let failure: string | undefined;
  const watchLog: Logger = {
    debug: (_message, meta) => {
      const line = ResultLineSchema.safeParse(meta?.chunk).data;
      if (line?.is_error) failure = line.result || "claude CLI run failed";
    },
    info: () => undefined,
    warn: (message) => {
      // Each call has its own sandbox: the in-process lock store is enough.
      if (!message.includes("InMemoryLockStore")) {
        logger.warn({ provider: "claude-cli" }, message);
      }
    },
    error: (message, meta) =>
      logger.error({ provider: "claude-cli", err: meta?.error }, message),
  };
  const middleware: ChatMiddleware = {
    name: "claude-failure",
    onChunk: (_ctx, chunk) => {
      if (chunk.type === "RUN_ERROR") return toRunError(chunk, chunk.message);
      if (chunk.type !== "RUN_FINISHED" || failure === undefined) return;
      const message = failure;
      failure = undefined;
      return toRunError(chunk, message);
    },
  };
  return { watchLog, middleware };
};

const PROVIDER_LOG_ONLY: DebugConfig = {
  provider: true,
  errors: true,
  output: false,
  middleware: false,
  tools: false,
  agentLoop: false,
  config: false,
  request: false,
  sandbox: false,
};

/** Builds the adapter for one turn; `binaryPath` and `apiKey` keep their settings meaning. */
export function claudeAgentModel(
  settings: Settings,
  modelId: string,
): AgentModel {
  const { binaryPath, apiKey } = settings.inference.claudeCli ?? {};
  const sandbox = defineSandbox({
    id: "renkonos-claude",
    provider: localProcessSandbox({
      dir: scratchDir(),
      removeOnDestroy: false,
      passEnv: PASS_ENV,
    }),
  });
  const { watchLog, middleware } = failureWatch();
  return {
    adapter: claudeCodeText(modelId, {
      // The adapter's own defaults are the metered key and no permission checks.
      authMode: "host",
      permissionMode: "default",
      allowedTools: [BRIDGED_TOOLS],
      settingSources: [],
      systemPromptMode: "replace",
      emitDiff: false,
      claudeExecutable: binaryPath ?? DEFAULT_CLAUDE_CLI_BINARY,
      maxTurns: settings.agent.maxIterations,
      extraArgs: [
        "--strict-mcp-config",
        "--tools",
        "",
        "--disable-slash-commands",
        "--no-session-persistence",
        ...(apiKey ? ["--bare"] : []),
      ],
      env: {
        PATH: `${process.env.PATH ?? ""}:${shimDir()}`,
        ...(apiKey ? { ANTHROPIC_API_KEY: apiKey } : {}),
      },
    }),
    middleware: [
      prepareScratch,
      withSandbox(sandbox),
      middleware,
      {
        name: "claude-call",
        onConfig: (ctx, config) =>
          ctx.phase === "beforeModel" ? claudeCallConfig(config) : undefined,
      },
    ],
    debug: { ...PROVIDER_LOG_ONLY, logger: watchLog },
  };
}
