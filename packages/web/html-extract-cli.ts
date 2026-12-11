#!/usr/bin/env bun
/**
 * Isolated HTML→markdown worker. Runs in a throwaway child so hostile HTML
 * that crashes Readability/jsdom is contained, not in the web fetcher.
 *
 * Usage: bun html-extract-cli.ts <htmlPath> <pageUrl>
 */
import { Readability } from "@mozilla/readability";
import { writeStdoutJson } from "@renkonos/content-extract";
import { JSDOM } from "jsdom";
import TurndownService from "turndown";

type ChildResult =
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

const fail = (message: string): ChildResult => ({
  ok: false,
  code: "parse_failed",
  message,
});

async function main(): Promise<number> {
  const [, , htmlPath, pageUrl = ""] = process.argv;
  if (!htmlPath) {
    await writeStdoutJson(fail("html-extract-cli: missing html path"));
    return 2;
  }
  const html = await Bun.file(htmlPath).text();
  const turndown = new TurndownService({
    headingStyle: "atx",
    codeBlockStyle: "fenced",
  });
  let article: ReturnType<Readability["parse"]>;
  try {
    article = new Readability(
      new JSDOM(html, { url: pageUrl || undefined }).window.document,
    ).parse();
  } catch (cause) {
    await writeStdoutJson(
      fail(
        `readability failed: ${cause instanceof Error ? cause.message : String(cause)}`,
      ),
    );
    return 0;
  }
  if (!article) {
    await writeStdoutJson(fail("no readable content extracted"));
    return 0;
  }
  await writeStdoutJson({
    ok: true,
    url: pageUrl,
    title: article.title || "Untitled Web Page",
    content: turndown.turndown(article.content || ""),
    excerpt: article.excerpt || "",
    byline: article.byline || "",
    siteName: article.siteName || "",
    // Readability reads this from article:published_time / JSON-LD
    // datePublished; the event time of a web page (issue #250).
    publishedTime: article.publishedTime || "",
  });
  return 0;
}

main().then(
  (code) => process.exit(code),
  async (cause) => {
    await writeStdoutJson(fail(`html extractor threw: ${String(cause)}`));
    process.exit(1);
  },
);
