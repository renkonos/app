import { V } from "@authaz/vorpal-ts/fn";
import { pipe } from "@onrails/result";

export type MarkdownLink = { url: string; text: string };

export type ParseMarkdownLinksOptions = {
  /** A URL to drop from the results (e.g. the artifact's own source page). */
  exclude?: string;
};

const MARKDOWN_LINK = /\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g;

/**
 * Extracts unique outbound http(s) links from a markdown document. Used by the
 * "drill-down" batch ingest: a previously-ingested page's stored markdown
 * (Readability already stripped nav/footer chrome) is the source of relevant
 * links to follow. Fragments are stripped; the source page and duplicates are
 * dropped.
 */
export function parseMarkdownLinks(
  markdown: string,
  opts: ParseMarkdownLinksOptions = {},
): MarkdownLink[] {
  const excluded = opts.exclude ? stripFragment(opts.exclude) : undefined;
  return pipe(
    [...markdown.matchAll(MARKDOWN_LINK)],
    V.flatMap((match: RegExpMatchArray) => {
      const url = stripFragment(match[2] ?? "");
      if (!url || url === excluded) return [];
      const text = match[1]?.trim();
      return [{ url, text: text && text.length > 0 ? text : url }];
    }),
    V.distinct((link: MarkdownLink) => link.url),
  );
}

function stripFragment(url: string): string {
  const hash = url.indexOf("#");
  return hash === -1 ? url : url.slice(0, hash);
}
