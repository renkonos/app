/**
 * Instruction prefixes for embedding models.
 *
 * Modern retrieval embedders are trained with distinct prefixes for queries
 * vs. documents/passages; omitting them (or using the wrong side) measurably
 * degrades recall. The scheme is a property of the model *family*, not the
 * provider, so it lives here and is applied inside every provider's embed path
 * keyed on the resolved model id — callers only declare the input's role via
 * `EmbeddingOptions.inputType`.
 *
 * Conventions below are the families' documented formats. A model with no known
 * scheme (or a call with no `inputType`) is embedded verbatim, preserving prior
 * behavior.
 *
 * NOTE: turning prefixes on changes the vectors a model produces, so an existing
 * corpus embedded without them should be re-embedded to benefit (and to avoid a
 * prefixed-query vs unprefixed-document mismatch). That migration is tracked
 * separately with the embedding-model-identity work.
 */

export type EmbeddingInputType = "query" | "document";

type PrefixPair = { query: string; document: string };

type PrefixScheme = { match: RegExp; prefixes: PrefixPair };

const PREFIX_SCHEMES: readonly PrefixScheme[] = [
  // nomic-embed-text v1/v1.5: search_query / search_document
  {
    match: /nomic-embed/,
    prefixes: { query: "search_query: ", document: "search_document: " },
  },
  // intfloat e5 family (e5-small/base/large, multilingual-e5): query / passage
  {
    match: /(^|[^a-z])e5-/,
    prefixes: { query: "query: ", document: "passage: " },
  },
  // Google EmbeddingGemma: asymmetric task-typed prompts
  {
    match: /embedding[\s_-]?gemma/,
    prefixes: {
      query: "task: search result | query: ",
      document: "title: none | text: ",
    },
  },
  // BAAI bge-m3: trained without a retrieval instruction — both sides bare.
  // Must precede the generic bge- entry (first match wins), or m3 would wrongly
  // get the v1.5 query instruction, which measurably hurts its retrieval.
  {
    match: /\bbge-m3/,
    prefixes: { query: "", document: "" },
  },
  // BAAI bge v1/v1.5: instruction on the query side only, documents bare
  {
    match: /\bbge-/,
    prefixes: {
      query: "Represent this sentence for searching relevant passages: ",
      document: "",
    },
  },
];

/**
 * Prepend the model family's instruction prefix for the given input role.
 * Returns the text unchanged when the model is unknown or `inputType` is unset.
 */
export function applyEmbeddingPrefix(
  modelId: string | undefined,
  inputType: EmbeddingInputType | undefined,
  text: string,
): string {
  if (!modelId || !inputType) return text;
  const id = modelId.toLowerCase();
  const scheme = PREFIX_SCHEMES.find((s) => s.match.test(id));
  return !scheme ? text : `${scheme.prefixes[inputType]}${text}`;
}
