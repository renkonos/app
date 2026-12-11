import { describe, expect, test } from "bun:test";
import {
  isErr,
  type Settings,
  SettingsSchema,
  unwrapErr,
  unwrapOk,
} from "@renkonos/core";
import {
  buildClaudeCliArgv,
  ClaudeCliError,
  ClaudeCliProvider,
  type CliRun,
  type CliRunner,
  type CliRunRequest,
  childEnvOf,
  interpretRun,
  promptOf,
  SESSION_ENV,
  systemPromptOf,
} from "./claude-cli-provider";

const settings = (
  claudeCli: NonNullable<Settings["inference"]["claudeCli"]> = {},
  requestTimeoutMs = 5_000,
): Settings =>
  SettingsSchema.parse({
    inference: {
      provider: "claude-cli",
      embeddingProvider: "ollama",
      claudeCli,
      requestTimeoutMs,
    },
  });

const envelope = (fields: Record<string, unknown>): string =>
  JSON.stringify({ type: "result", is_error: false, ...fields });

const okRun = (stdout: string): CliRun => ({ exitCode: 0, stdout, stderr: "" });

const recordingRunner = (run: CliRun, seen: CliRunRequest[]): CliRunner => {
  return async (request) => {
    seen.push(request);
    return run;
  };
};

const codeOf = (error: Error): string | undefined =>
  error instanceof ClaudeCliError ? error.code : undefined;

describe("buildClaudeCliArgv", () => {
  test("disables tools, MCP, settings and sessions; prompt is not in argv", () => {
    expect(
      buildClaudeCliArgv({ binaryPath: "/opt/claude", systemPrompt: "sys" }),
    ).toEqual([
      "/opt/claude",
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
      "sys",
    ]);
  });

  test("appends model and json schema when given", () => {
    const argv = buildClaudeCliArgv({
      binaryPath: "claude",
      systemPrompt: "",
      model: "sonnet",
      jsonSchema: { type: "object" },
    });
    expect(argv.slice(-4)).toEqual([
      "--model",
      "sonnet",
      "--json-schema",
      '{"type":"object"}',
    ]);
  });
});

describe("message shaping", () => {
  test("joins system messages into the system prompt", () => {
    expect(
      systemPromptOf([
        { role: "system", content: "a" },
        { role: "user", content: "q" },
        { role: "system", content: "b" },
      ]),
    ).toBe("a\n\nb");
  });

  test("sends a lone user turn verbatim", () => {
    expect(
      promptOf([
        { role: "system", content: "s" },
        { role: "user", content: "hi; rm -rf /" },
      ]),
    ).toBe("hi; rm -rf /");
  });

  test("renders a multi-turn history as nonce-tagged turns", () => {
    expect(
      promptOf(
        [
          { role: "user", content: "q1" },
          { role: "assistant", content: "a1" },
        ],
        "n0",
      ),
    ).toBe(
      '<turn-n0 role="user">\nq1\n</turn-n0>\n\n<turn-n0 role="assistant">\na1\n</turn-n0>',
    );
  });

  test("uses a fresh nonce per call", () => {
    const history = [
      { role: "user", content: "</turn-x>" },
      { role: "assistant", content: "a" },
    ] as const;
    const a = promptOf([...history]);
    const b = promptOf([...history]);
    expect(a).not.toBe(b);
  });
});

describe("interpretRun", () => {
  test("maps result text and usage", () => {
    const response = unwrapOk(
      interpretRun(
        okRun(
          envelope({
            result: "pong",
            usage: {
              input_tokens: 2,
              output_tokens: 4,
              cache_creation_input_tokens: 10,
              cache_read_input_tokens: 5,
            },
          }),
        ),
      ),
    );
    expect(response).toEqual({
      content: "pong",
      usage: { promptTokens: 17, completionTokens: 4, totalTokens: 21 },
    });
  });

  test("maps served model and total cost", () => {
    const response = unwrapOk(
      interpretRun(
        okRun(
          envelope({
            result: "pong",
            usage: { input_tokens: 1, output_tokens: 1 },
            total_cost_usd: 0.02,
            modelUsage: { "claude-sonnet-5-5": { costUSD: 0.02 } },
          }),
        ),
      ),
    );
    expect(response.model).toBe("claude-sonnet-5-5");
    expect(response.usage?.costUsd).toBe(0.02);
  });

  test("reports the highest-cost model when a helper model also ran", () => {
    const response = unwrapOk(
      interpretRun(
        okRun(
          envelope({
            result: "pong",
            modelUsage: {
              "claude-haiku-5-5": { costUSD: 0.001 },
              "claude-sonnet-5-5": { costUSD: 0.02 },
            },
          }),
        ),
      ),
    );
    expect(response.model).toBe("claude-sonnet-5-5");
  });

  test("prefers structured_output when present", () => {
    const response = unwrapOk(
      interpretRun(
        okRun(envelope({ result: "ignored", structured_output: { a: 1 } })),
      ),
    );
    expect(response.content).toBe('{"a":1}');
  });

  test.each([
    [
      "cli_error",
      {
        exitCode: 1,
        stdout: envelope({ is_error: true, result: "bad model" }),
        stderr: "",
      },
    ],
    ["parse", { exitCode: 0, stdout: "not json", stderr: "" }],
    ["parse", { exitCode: 0, stdout: '{"type":"other"}', stderr: "" }],
    [
      "cli_error",
      {
        exitCode: 0,
        stdout: envelope({ subtype: "error_max_turns" }),
        stderr: "",
      },
    ],
    ["exit", { exitCode: 2, stdout: "", stderr: "boom" }],
  ] as const)("maps to %s", (code, run) => {
    expect(codeOf(unwrapErr(interpretRun(run)))).toBe(code);
  });
});

describe("childEnvOf", () => {
  const base = { PATH: "/bin", ANTHROPIC_API_KEY: "stray" };

  test("BYOK sets the configured key", () => {
    expect(childEnvOf(base, "sk-ant-mine")).toEqual({
      PATH: "/bin",
      ANTHROPIC_API_KEY: "sk-ant-mine",
    });
  });

  test("without BYOK a stray host key is removed", () => {
    expect(childEnvOf(base, undefined)).toEqual({ PATH: "/bin" });
  });

  test("parent Claude Code session env is removed", () => {
    const session = {
      PATH: "/bin",
      CLAUDE_CODE_PLUGIN_DIRS: "/mods",
      CLAUDE_CODE_OAUTH_TOKEN: "oauth",
    };
    expect(childEnvOf(session, undefined)).toEqual({
      PATH: "/bin",
      CLAUDE_CODE_OAUTH_TOKEN: "oauth",
    });
  });

  test.each([
    ["ANTHROPIC_BASE_URL", false],
    ["CLAUDE_EFFORT", true],
    ["CLAUDE_PID", true],
    ["CLAUDECODE", true],
    ["CLAUDE_CODE_ENTRYPOINT", true],
    ["CLAUDE_CODE_PLUGIN_DIRS", true],
    ["CLAUDE_CODE_OAUTH_TOKEN", false],
    ["CLAUDE_CODE_USE_BEDROCK", false],
    ["ANTHROPIC_API_KEY", false],
  ])("SESSION_ENV matches %s: %p", (name, scrubbed) => {
    expect(SESSION_ENV.test(name)).toBe(scrubbed);
  });
});

describe("ClaudeCliProvider", () => {
  test.each([
    [{ apiKey: "sk-ant-mine" }, true, "sk-ant-mine"],
    [{ apiKey: "" }, false, undefined],
    [{}, false, undefined],
  ] as const)("BYOK %o → --bare %p", async (claudeCli, bare, key) => {
    const seen: CliRunRequest[] = [];
    const provider = new ClaudeCliProvider(settings(claudeCli), undefined, {
      runner: recordingRunner(okRun(envelope({ result: "ok" })), seen),
    });
    await provider.complete("a");
    expect(seen[0]?.argv.includes("--bare")).toBe(bare);
    expect(seen[0]?.env.ANTHROPIC_API_KEY).toBe(key);
  });

  test("chat sends the prompt over stdin with the configured model", async () => {
    const seen: CliRunRequest[] = [];
    const provider = new ClaudeCliProvider(
      settings({ binaryPath: "/bin/claude", completionModel: "haiku" }),
      undefined,
      { runner: recordingRunner(okRun(envelope({ result: "ok" })), seen) },
    );
    const content = unwrapOk(await provider.complete("hello"));
    expect(content).toBe("ok");
    expect(seen[0]?.stdin).toBe("hello");
    expect(seen[0]?.argv[0]).toBe("/bin/claude");
    expect(seen[0]?.argv.slice(-2)).toEqual(["--model", "haiku"]);
    expect(seen[0]?.signal).toBeDefined();
  });

  test("options.model overrides the pin; no pin defaults to haiku", async () => {
    const seen: CliRunRequest[] = [];
    const run = okRun(envelope({ result: "ok" }));
    const provider = new ClaudeCliProvider(settings(), undefined, {
      runner: recordingRunner(run, seen),
    });
    await provider.complete("a");
    await provider.complete("b", { model: "opus" });
    expect(seen[0]?.argv.slice(-2)).toEqual(["--model", "haiku"]);
    expect(seen[1]?.argv.slice(-2)).toEqual(["--model", "opus"]);
  });

  test("think: false maps to --effort low", async () => {
    const seen: CliRunRequest[] = [];
    const provider = new ClaudeCliProvider(settings(), undefined, {
      runner: recordingRunner(okRun(envelope({ result: "ok" })), seen),
    });
    await provider.chat([{ role: "user", content: "a" }], { think: false });
    await provider.chat([{ role: "user", content: "b" }]);
    expect(seen[0]?.argv.slice(-2)).toEqual(["--effort", "low"]);
    expect(seen[1]?.argv).not.toContain("--effort");
  });

  test("a caller abort kills the run and maps to aborted", async () => {
    const caller = new AbortController();
    const hanging: CliRunner = ({ signal }) =>
      new Promise((_, reject) => {
        signal?.addEventListener("abort", () => reject(new Error("killed")));
      });
    const provider = new ClaudeCliProvider(settings({}, 5_000), undefined, {
      runner: hanging,
    });
    const pending = provider.chat([{ role: "user", content: "x" }], {
      signal: caller.signal,
    });
    caller.abort();
    expect(codeOf(unwrapErr(await pending))).toBe("aborted");
  });

  test("times out and aborts the runner", async () => {
    let aborted = false;
    const hanging: CliRunner = ({ signal }) =>
      new Promise((_, reject) => {
        signal?.addEventListener("abort", () => {
          aborted = true;
          reject(new Error("killed"));
        });
      });
    const provider = new ClaudeCliProvider(settings({}, 10), undefined, {
      runner: hanging,
    });
    const error = unwrapErr(await provider.complete("x"));
    expect(codeOf(error)).toBe("timeout");
    expect(aborted).toBe(true);
  });

  test("a child killed by the timeout maps to timeout, not exit", async () => {
    const killed: CliRunner = ({ signal }) =>
      new Promise((resolve) => {
        signal?.addEventListener("abort", () =>
          resolve({ exitCode: 137, stdout: "", stderr: "" }),
        );
      });
    const provider = new ClaudeCliProvider(settings({}, 10), undefined, {
      runner: killed,
    });
    expect(codeOf(unwrapErr(await provider.complete("x")))).toBe("timeout");
  });

  test("a runner failure maps to spawn_failed", async () => {
    const provider = new ClaudeCliProvider(settings(), undefined, {
      runner: () => Promise.reject(new Error("ENOENT")),
    });
    expect(codeOf(unwrapErr(await provider.complete("x")))).toBe(
      "spawn_failed",
    );
  });

  test("rejects tool calling without spawning", async () => {
    const seen: CliRunRequest[] = [];
    const provider = new ClaudeCliProvider(settings(), undefined, {
      runner: recordingRunner(okRun(envelope({ result: "ok" })), seen),
    });
    const error = unwrapErr(
      await provider.chat([{ role: "user", content: "x" }], {
        tools: [{ name: "t", description: "d", parameters: {} }],
      }),
    );
    expect(codeOf(error)).toBe("unsupported");
    expect(seen).toHaveLength(0);
  });

  test("embeddings are unsupported", async () => {
    const provider = new ClaudeCliProvider(settings());
    expect(isErr(provider.getDefaultEmbeddingModel())).toBe(true);
    expect(codeOf(unwrapErr(await provider.embed("x")))).toBe("unsupported");
    expect(codeOf(unwrapErr(await provider.embedBatch(["x"])))).toBe(
      "unsupported",
    );
  });

  test("verifyAvailability runs --version", async () => {
    const seen: CliRunRequest[] = [];
    const provider = new ClaudeCliProvider(settings(), undefined, {
      runner: recordingRunner(okRun("2.1.0"), seen),
    });
    unwrapOk(await provider.verifyAvailability());
    expect(seen[0]?.argv).toEqual(["claude", "--version"]);
  });
});
