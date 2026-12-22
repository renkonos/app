import { tmpdir } from "node:os";
import {
  err,
  errAsync,
  isOk,
  ok,
  type Result,
  type ResultAsync,
  trySync,
} from "@onrails/result";
import { type Settings, tryAsync, withTimeoutSignal } from "@renkonos/core";
import { z } from "zod";
import type {
  ChatMessage,
  ChatOptions,
  ChatResponse,
  CompletionOptions,
  EmbeddingOptions,
  InferenceProvider,
} from "./provider";
import type { ProviderResolvedDefaults } from "./provider-defaults";

export const DEFAULT_CLAUDE_CLI_BINARY = "claude";
/** Cheapest, fastest tier; a `completionModel` pin overrides it. */
export const DEFAULT_CLAUDE_CLI_MODEL = "haiku";

export type ClaudeCliEffort = "low" | "medium" | "high" | "xhigh" | "max";

export type ClaudeCliErrorCode =
  | "unsupported"
  | "spawn_failed"
  | "timeout"
  | "aborted"
  | "exit"
  | "parse"
  | "cli_error";

/** Domain error so callers can branch on `code`. */
export class ClaudeCliError extends Error {
  readonly code: ClaudeCliErrorCode;

  constructor(code: ClaudeCliErrorCode, message: string) {
    super(message);
    this.name = "ClaudeCliError";
    this.code = code;
  }
}

export type CliRun = {
  exitCode: number | null;
  stdout: string;
  stderr: string;
};

export type CliEnv = Record<string, string | undefined>;

export type CliRunRequest = {
  argv: string[];
  stdin: string;
  env: CliEnv;
  signal?: AbortSignal;
};

/** Spawns the CLI and collects its output. Injected in specs. */
export type CliRunner = (request: CliRunRequest) => Promise<CliRun>;

/**
 * argv array, never a shell string; the signal kills the child on abort.
 * A neutral cwd keeps project files (CLAUDE.md, .claude/) out of reach.
 */
export const bunCliRunner: CliRunner = async ({ argv, stdin, env, signal }) => {
  const proc = Bun.spawn(argv, {
    cwd: tmpdir(),
    env,
    stdin: new Blob([stdin]),
    stdout: "pipe",
    stderr: "pipe",
    signal,
    killSignal: "SIGKILL",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { exitCode, stdout, stderr };
};

export type ClaudeCliArgs = {
  binaryPath: string;
  systemPrompt: string;
  model?: string;
  jsonSchema?: Record<string, unknown>;
  effort?: ClaudeCliEffort;
  /** BYOK: skip OAuth/keychain, hooks and CLAUDE.md; auth by API key only. */
  bare?: boolean;
};

/**
 * Headless, tool-less invocation: no built-in tools, no MCP servers, no
 * user/project settings (hooks, CLAUDE.md), no persisted session. The
 * prompt itself goes over stdin.
 */
export const buildClaudeCliArgv = (args: ClaudeCliArgs): string[] => [
  args.binaryPath,
  "-p",
  "--output-format",
  "json",
  "--tools",
  "",
  "--permission-mode",
  "dontAsk",
  "--strict-mcp-config",
  "--setting-sources",
  "",
  "--no-session-persistence",
  "--disable-slash-commands",
  "--system-prompt",
  args.systemPrompt,
  ...(args.bare ? ["--bare"] : []),
  ...(args.model ? ["--model", args.model] : []),
  ...(args.effort ? ["--effort", args.effort] : []),
  ...(args.jsonSchema
    ? ["--json-schema", JSON.stringify(args.jsonSchema)]
    : []),
];

const isSystem = (m: PromptTurn): boolean => m.role === "system";

export const systemPromptOf = (messages: ChatMessage[]): string =>
  messages
    .filter(isSystem)
    .map((m) => m.content)
    .join("\n\n");

/** One turn of a flattened history; `role` is free, so a tool turn fits too. */
export type PromptTurn = {
  role: string;
  content: string;
};

const newNonce = (): string => crypto.randomUUID().slice(0, 8);

/**
 * A lone user turn is sent verbatim; a longer history as tagged turns. The
 * per-call nonce stops message text (e.g. an ingested document) from forging
 * a turn boundary.
 */
export const promptOf = (
  messages: readonly PromptTurn[],
  nonce: string = newNonce(),
): string => {
  const turns = messages.filter((m) => !isSystem(m));
  const [only] = turns;
  return turns.length === 1 && only?.role === "user"
    ? only.content
    : turns
        .map(
          (m) =>
            `<turn-${nonce} role="${m.role}">\n${m.content}\n</turn-${nonce}>`,
        )
        .join("\n\n");
};

const CliResultSchema = z.object({
  type: z.literal("result"),
  /** "success", or why the run stopped (e.g. "error_max_turns"). */
  subtype: z.string().optional(),
  is_error: z.boolean(),
  result: z.string().optional(),
  structured_output: z.unknown().optional(),
  usage: z
    .object({
      input_tokens: z.number(),
      output_tokens: z.number(),
      cache_creation_input_tokens: z.number().optional(),
      cache_read_input_tokens: z.number().optional(),
    })
    .optional(),
  total_cost_usd: z.number().optional(),
  /** Keyed by served model id; a helper model can add a second key. */
  modelUsage: z
    .record(z.string(), z.object({ costUSD: z.number().optional() }))
    .optional(),
});

type CliResult = z.infer<typeof CliResultSchema>;

const parseCliResult = (stdout: string): Result<CliResult, Error> =>
  trySync(() => CliResultSchema.parse(JSON.parse(stdout)));

const toChatResponse = (result: CliResult): ChatResponse => {
  const usage = result.usage;
  const promptTokens = usage
    ? usage.input_tokens +
      (usage.cache_creation_input_tokens ?? 0) +
      (usage.cache_read_input_tokens ?? 0)
    : 0;
  // Primary = the model that billed most; helper calls stay in costUsd only.
  const [primaryModel] = Object.entries(result.modelUsage ?? {})
    .sort(([, a], [, b]) => (b.costUSD ?? 0) - (a.costUSD ?? 0))
    .map(([id]) => id);
  return {
    content:
      result.structured_output === undefined
        ? (result.result ?? "")
        : JSON.stringify(result.structured_output),
    ...(usage
      ? {
          usage: {
            promptTokens,
            completionTokens: usage.output_tokens,
            totalTokens: promptTokens + usage.output_tokens,
            ...(result.total_cost_usd === undefined
              ? {}
              : { costUsd: result.total_cost_usd }),
          },
        }
      : {}),
    ...(primaryModel ? { model: primaryModel } : {}),
  };
};

/** A non-success subtype can arrive without `is_error`; it is still a failure. */
const isFailedResult = (result: CliResult): boolean =>
  result.is_error ||
  (result.subtype !== undefined && result.subtype !== "success");

/**
 * Maps a finished run to a response. The CLI prints its JSON envelope
 * (with `is_error`) even on a non-zero exit, so the envelope wins; only an
 * unparseable stdout falls back to the exit code.
 */
export const interpretRun = (
  run: CliRun,
): Result<ChatResponse, ClaudeCliError> => {
  const parsed = parseCliResult(run.stdout);
  if (isOk(parsed)) {
    const result = parsed.value;
    return isFailedResult(result)
      ? err(
          new ClaudeCliError(
            "cli_error",
            `claude CLI error: ${result.result || `run ended with ${result.subtype}`}`,
          ),
        )
      : ok(toChatResponse(result));
  }
  return run.exitCode === 0
    ? err(
        new ClaudeCliError(
          "parse",
          `claude CLI output unparseable: ${parsed.error.message}`,
        ),
      )
    : err(
        new ClaudeCliError(
          "exit",
          `claude CLI exited ${run.exitCode}: ${run.stderr.trim()}`,
        ),
      );
};

/**
 * Env a parent Claude Code session sets: effort, plugin dirs, session wiring.
 * Inherited, it loads the user's own mods and hooks into every call. Auth and
 * backend selection (CLAUDE_CODE_OAUTH_TOKEN, CLAUDE_CODE_USE_*) stay, and so
 * does ANTHROPIC_BASE_URL: a proxy set in `.env` is deliberate.
 */
export const SESSION_ENV =
  /^(CLAUDE_EFFORT|CLAUDE_PID|CLAUDE_CODE_(?!OAUTH_TOKEN$|USE_).*|CLAUDECODE)$/;

const isInheritable = ([key]: [string, unknown]): boolean =>
  key !== "ANTHROPIC_API_KEY" && !SESSION_ENV.test(key);

/**
 * The child's auth is decided here, not by whatever the host env carries:
 * BYOK sets `ANTHROPIC_API_KEY`; otherwise it is removed, so a stray key in
 * `.env` cannot silently move billing off the CLI's login. Parent-session
 * env ({@link SESSION_ENV}) is always removed.
 */
export const childEnvOf = (
  base: CliEnv,
  apiKey: string | undefined,
): CliEnv => {
  const rest: CliEnv = Object.fromEntries(
    Object.entries(base).filter(isInheritable),
  );
  return apiKey ? { ...rest, ANTHROPIC_API_KEY: apiKey } : rest;
};

const unsupported = (what: string) =>
  new ClaudeCliError("unsupported", `Claude CLI provider ${what}`);

const NO_EMBEDDINGS =
  "cannot embed; set inference.embeddingProvider to another provider";

type ClaudeCliProviderOptions = {
  runner?: CliRunner;
};

/**
 * Completion-only provider backed by `claude -p`. Embeddings are not
 * available; pair it with an embedding provider via hybrid routing.
 */
export class ClaudeCliProvider implements InferenceProvider {
  readonly #binaryPath: string;
  readonly #model: string | undefined;
  readonly #timeoutMs: number;
  readonly #apiKey: string | undefined;
  readonly #runner: CliRunner;

  constructor(
    settings: Settings,
    resolved?: ProviderResolvedDefaults,
    options: ClaudeCliProviderOptions = {},
  ) {
    const config = settings.inference.claudeCli;
    this.#binaryPath = config?.binaryPath ?? DEFAULT_CLAUDE_CLI_BINARY;
    this.#model =
      config?.completionModel ||
      resolved?.completionModel ||
      DEFAULT_CLAUDE_CLI_MODEL;
    this.#timeoutMs = settings.inference.requestTimeoutMs;
    this.#apiKey = config?.apiKey || undefined;
    this.#runner = options.runner ?? bunCliRunner;
  }

  /**
   * A killed child may resolve (exit 137) or reject; either way the cause is
   * the caller's abort if it fired, else the timeout.
   */
  #run(
    argv: string[],
    stdin: string,
    caller?: AbortSignal,
  ): ResultAsync<CliRun, ClaudeCliError> {
    const signal = withTimeoutSignal(caller, this.#timeoutMs);
    const killed = () =>
      caller?.aborted
        ? new ClaudeCliError("aborted", "claude CLI run aborted by caller")
        : new ClaudeCliError(
            "timeout",
            `claude CLI timed out after ${this.#timeoutMs}ms`,
          );
    const env = childEnvOf(process.env, this.#apiKey);
    return tryAsync(() => this.#runner({ argv, stdin, env, signal }))
      .mapErr((error) =>
        signal?.aborted
          ? killed()
          : new ClaudeCliError("spawn_failed", error.message),
      )
      .andThen((run) => (signal?.aborted ? err(killed()) : ok(run)));
  }

  getDefaultEmbeddingModel(): Result<string, Error> {
    return err(unsupported(NO_EMBEDDINGS));
  }

  verifyAvailability(): ResultAsync<void, Error> {
    return this.#run([this.#binaryPath, "--version"], "").andThen((run) =>
      run.exitCode === 0
        ? ok(undefined)
        : err(
            new ClaudeCliError(
              "exit",
              `claude CLI exited ${run.exitCode}: ${run.stderr.trim()}`,
            ),
          ),
    );
  }

  embed(
    _text: string,
    _options?: EmbeddingOptions,
  ): ResultAsync<number[], Error> {
    return errAsync(unsupported(NO_EMBEDDINGS));
  }

  embedBatch(
    _texts: string[],
    _options?: EmbeddingOptions,
  ): ResultAsync<number[][], Error> {
    return errAsync(unsupported(NO_EMBEDDINGS));
  }

  complete(
    prompt: string,
    options?: CompletionOptions,
  ): ResultAsync<string, Error> {
    return this.chat([{ role: "user", content: prompt }], options).map(
      (res) => res.content,
    );
  }

  /**
   * temperature, maxTokens and seed have no CLI flag and are ignored;
   * `think: false` maps to `--effort low`.
   * Caller-defined tools cannot be returned as tool calls, so they Err.
   */
  chat(
    messages: ChatMessage[],
    options?: ChatOptions,
  ): ResultAsync<ChatResponse, Error> {
    if (options?.tools?.length) {
      return errAsync(unsupported("does not support tool calling"));
    }
    const argv = buildClaudeCliArgv({
      binaryPath: this.#binaryPath,
      systemPrompt: systemPromptOf(messages),
      model: options?.model || this.#model,
      jsonSchema: options?.responseFormat,
      effort: options?.think === false ? "low" : undefined,
      bare: this.#apiKey !== undefined,
    });
    return this.#run(argv, promptOf(messages), options?.signal).andThen(
      interpretRun,
    );
  }
}
