import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  errAsync,
  fromPromise,
  okAsync,
  type ResultAsync,
} from "@onrails/result";
import type { IsolatedOptions } from "@renkonos/content-extract";
import {
  awaitSpawnedChild,
  planIsolatedBunSpawn,
} from "@renkonos/content-extract";
import { WebFetchError } from "./errors";
import type { WebPageContent } from "./index";

type HtmlChildResult =
  | {
      ok: true;
      url: string;
      title: string;
      content: string;
      excerpt: string;
      byline: string;
      siteName: string;
      publishedTime: string;
    }
  | { ok: false; code: "parse_failed"; message: string };

const DEFAULT_TIMEOUT_MS = 30_000;

const parseFail = (message: string): HtmlChildResult => ({
  ok: false,
  code: "parse_failed",
  message,
});

function parseHtmlChildStdout(stdout: string, url: string): HtmlChildResult {
  let data: unknown;
  try {
    data = JSON.parse(stdout);
  } catch {
    return parseFail(
      `html extractor produced invalid JSON: ${stdout.slice(0, 200)}`,
    );
  }
  if (!data || typeof data !== "object") {
    return parseFail("html extractor output not an object");
  }
  const obj = data as Record<string, unknown>;
  if (obj.ok !== true) {
    return parseFail(
      typeof obj.message === "string" ? obj.message : "html extraction failed",
    );
  }
  return {
    ok: true,
    url: typeof obj.url === "string" ? obj.url : url,
    title: typeof obj.title === "string" ? obj.title : "Untitled Web Page",
    content: typeof obj.content === "string" ? obj.content : "",
    excerpt: typeof obj.excerpt === "string" ? obj.excerpt : "",
    byline: typeof obj.byline === "string" ? obj.byline : "",
    siteName: typeof obj.siteName === "string" ? obj.siteName : "",
    publishedTime:
      typeof obj.publishedTime === "string" ? obj.publishedTime : "",
  };
}

async function spawnHtmlExtract(
  htmlPath: string,
  url: string,
  opts: IsolatedOptions,
): Promise<HtmlChildResult> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const cliPath = new URL("./html-extract-cli.ts", import.meta.url).pathname;
  const { argv } = await planIsolatedBunSpawn([cliPath, htmlPath, url]);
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
    return parseFail(`html extraction exceeded ${timeoutMs}ms and was killed`);
  }
  if (exitCode !== 0) {
    return parseFail(
      `html extractor exited ${exitCode}: ${stderr.slice(0, 300)}`,
    );
  }
  return parseHtmlChildStdout(stdout, url);
}

async function runHtmlExtractIsolated(
  html: string,
  url: string,
  opts: IsolatedOptions,
): Promise<HtmlChildResult> {
  const dir = await mkdtemp(join(tmpdir(), "renkonos-html-"));
  const htmlPath = join(dir, "page.html");
  try {
    await writeFile(htmlPath, html, "utf8");
    return await spawnHtmlExtract(htmlPath, url, opts);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Subprocess-isolated HTML distillation for untrusted web content. */
export const distillHtmlIsolated = (
  html: string,
  url: string,
  opts: IsolatedOptions = {},
): ResultAsync<WebPageContent, WebFetchError> =>
  fromPromise(
    runHtmlExtractIsolated(html, url, opts),
    (cause) =>
      new WebFetchError(
        "parse_failed",
        `isolated html extraction failed for ${url}: ${String(cause)}`,
        { cause },
      ),
  ).andThen((result) =>
    result.ok
      ? okAsync({
          url: result.url || url,
          title: result.title,
          content: result.content,
          excerpt: result.excerpt,
          byline: result.byline,
          siteName: result.siteName,
          publishedTime: result.publishedTime,
        })
      : errAsync(
          new WebFetchError("parse_failed", result.message, {
            cause: result,
          }),
        ),
  );
