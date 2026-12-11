import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  errAsync,
  fromPromise,
  okAsync,
  type ResultAsync,
} from "@onrails/result";
import {
  ExtractError,
  type ExtractErrorCode,
  type ExtractedContent,
  type ExtractFormat,
} from "./port";
import { awaitSpawnedChild, planIsolatedBunSpawn } from "./spawn-isolated";

export type IsolatedRequest = {
  uploadPath: string;
  mimeType: string;
  filename: string;
};

export type IsolatedOptions = {
  timeoutMs?: number;
};

const DEFAULT_TIMEOUT_MS = 30_000;
const ERROR_CODES: ReadonlySet<string> = new Set([
  "unsupported_format",
  "decode_failed",
  "empty_content",
  "extract_failed",
]);

type ChildResult =
  | { ok: true; content: string; format: ExtractFormat }
  | { ok: false; code: ExtractErrorCode; message: string };

const fail = (message: string): ChildResult => ({
  ok: false,
  code: "extract_failed",
  message,
});

function parseChildResult(raw: string): ChildResult {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return fail(`extractor produced invalid JSON: ${raw.slice(0, 200)}`);
  }
  if (!data || typeof data !== "object")
    return fail("extractor output not an object");
  const obj = data as Record<string, unknown>;
  if (obj.ok === true) {
    const format = obj.format;
    if (typeof obj.content !== "string")
      return fail("extractor missing content");
    if (format !== "markdown" && format !== "plaintext") {
      return fail(`extractor returned unknown format ${String(format)}`);
    }
    return { ok: true, content: obj.content, format };
  }
  const code =
    typeof obj.code === "string" && ERROR_CODES.has(obj.code)
      ? (obj.code as ExtractErrorCode)
      : "extract_failed";
  const message =
    typeof obj.message === "string" ? obj.message : "extraction failed";
  return { ok: false, code, message };
}

/**
 * Run the byte→text extraction in a throwaway child process. A parser that
 * crashes, hangs, or is exploited by a hostile file is contained to the child:
 * it carries no DB/network creds (minimal env) and is killed past `timeoutMs`.
 * The ingestion worker stays up regardless.
 */
async function runIsolated(
  req: IsolatedRequest,
  opts: IsolatedOptions,
): Promise<ChildResult> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const cliPath = new URL("./extract-cli.ts", import.meta.url).pathname;
  const { argv } = await planIsolatedBunSpawn([
    cliPath,
    req.uploadPath,
    req.mimeType,
    req.filename,
  ]);
  const proc = Bun.spawn(argv, {
    env: { PATH: process.env.PATH ?? "" },
    stdout: "pipe",
    stderr: "pipe",
  });

  const { exitCode, stdout, stderr, timedOut } = await awaitSpawnedChild(
    proc,
    timeoutMs,
  );

  if (timedOut) {
    return fail(`extraction exceeded ${timeoutMs}ms and was killed`);
  }
  if (exitCode !== 0) {
    return fail(`extractor exited ${exitCode}: ${stderr.slice(0, 300)}`);
  }
  return parseChildResult(stdout);
}

const toResult = (
  result: ChildResult,
): ResultAsync<ExtractedContent, ExtractError> =>
  result.ok
    ? okAsync({ content: result.content, format: result.format })
    : errAsync(new ExtractError(result.code, result.message));

/** Subprocess-isolated counterpart to `extractContent` for untrusted uploads. */
export const extractContentIsolated = (
  req: IsolatedRequest,
  opts: IsolatedOptions = {},
): ResultAsync<ExtractedContent, ExtractError> =>
  fromPromise(
    runIsolated(req, opts),
    (cause) =>
      new ExtractError(
        "extract_failed",
        `isolated extraction failed: ${String(cause)}`,
      ),
  ).andThen(toResult);

/** Stage bytes to a temp file and run {@link extractContentIsolated}. */
export const extractBytesIsolated = (
  bytes: Uint8Array,
  mimeType: string,
  filename: string,
  opts: IsolatedOptions = {},
): ResultAsync<ExtractedContent, ExtractError> =>
  fromPromise(
    (async () => {
      const dir = await mkdtemp(join(tmpdir(), "renkonos-bytes-"));
      const safeName =
        filename.replace(/^.*[/\\]/, "").replace(/[^\w.-]+/g, "_") ||
        "payload.bin";
      const uploadPath = join(dir, safeName);
      try {
        await writeFile(uploadPath, bytes);
        return await runIsolated(
          { uploadPath, mimeType, filename: safeName },
          opts,
        );
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    })(),
    (cause) =>
      new ExtractError(
        "extract_failed",
        `isolated byte extraction failed: ${String(cause)}`,
      ),
  ).andThen(toResult);
