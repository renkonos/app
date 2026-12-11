/**
 * Rewrites a natural-language query into `websearch_to_tsquery`'s explicit-OR
 * form.
 *
 * Plain words fed to `websearch_to_tsquery` AND together, which is right for
 * a search-box query ("obama" "healthcare") but wrong for a question passed
 * through verbatim: a multi-hop question needs every content word to
 * co-occur in one chunk — or match a single short entity name — to match at
 * all, which is close to never when the answer spans two documents.
 * Inserting the `or` keyword between every token instead asks "does ANY
 * significant word match", leaving `websearch_to_tsquery`'s own stopword
 * removal and stemming (the `english` config) to drop the noise words;
 * matching-term count then separates results through `ts_rank_cd` / name
 * length rather than an all-or-nothing boolean gate. Single-word queries are
 * unchanged (nothing to join).
 *
 * Measured against the HotPotQA per-arm eval: the lexical and graph-seed
 * branches returned zero candidates for ~85% of (multi-hop) questions under
 * the implicit-AND form.
 */
export const orJoinQuery = (query: string): string =>
  query.trim().split(/\s+/).filter(Boolean).join(" or ");
