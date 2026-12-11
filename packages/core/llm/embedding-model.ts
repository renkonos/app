/**
 * Which embedding model owns a workspace's corpus — the single source of truth
 * #116 asks for.
 *
 * A cosine comparison is only meaningful between vectors from the same model.
 * Resolving the query model from the live provider default (what search used to
 * do) means a config change silently starts embedding queries with model B and
 * comparing them against a corpus embedded by model A: no error, no dimension
 * mismatch, just quietly wrong distances. So the corpus decides, never config.
 *
 * Precedence, strongest evidence first:
 *   1. `embeddings.model` — what actually produced the stored vectors.
 *   2. `workspaces.embedding_model` — the claim recorded at first ingest, used
 *      when the corpus is empty (nothing embedded yet, so nothing to contradict).
 *   3. the configured default — a fresh workspace, where config is free to win
 *      because the first ingest is what pins it.
 */

/** One distinct `embeddings.model` value in a workspace, with its row count. */
export type CorpusModel = {
  model: string;
  count: number;
};

export type EmbeddingModelInputs = {
  /** Distinct models across the workspace's embeddings, count-descending. */
  corpus: CorpusModel[];
  /** `workspaces.embedding_model`, if ingest recorded one. */
  recorded: string | null;
  /** Provider default from settings — the weakest signal. */
  configured: string;
};

/** Where the resolved model came from; `corpus` is the only authoritative one. */
export type EmbeddingModelSource = "corpus" | "recorded" | "configured";

export type ActiveEmbeddingModel = {
  model: string;
  source: EmbeddingModelSource;
  /**
   * Models present in the corpus that the active model doesn't cover. Non-empty
   * means the workspace was embedded by more than one model — some rows are
   * unreachable by any single query vector until a re-embed unifies them.
   */
  strandedModels: string[];
};

const byCountDesc = (a: CorpusModel, b: CorpusModel) => b.count - a.count;

/**
 * Resolve the model a query must be embedded with to match this corpus.
 *
 * Picks the majority model when a workspace holds several: the alternative
 * (refusing to search a mixed corpus) makes a partial re-embed a hard outage,
 * where majority-plus-`strandedModels` degrades to "most rows reachable, and
 * the caller can see what isn't".
 */
export function resolveActiveEmbeddingModel(
  inputs: EmbeddingModelInputs,
): ActiveEmbeddingModel {
  const [winner, ...rest] = [...inputs.corpus]
    .filter((c) => c.count > 0)
    .sort(byCountDesc);
  if (!winner)
    return {
      model: inputs.recorded ?? inputs.configured,
      source: inputs.recorded ? "recorded" : "configured",
      strandedModels: [],
    };

  return {
    model: winner.model,
    source: "corpus",
    strandedModels: rest.map((c) => c.model),
  };
}

/**
 * Raised when the configured embedding model can't serve a workspace's corpus.
 * Search fails on this instead of returning distances computed across models —
 * a loud stop beats silently degraded recall, and the remedy is a known command.
 */
/** The two models in conflict, and the workspace they disagree about. */
export type EmbeddingModelConflict = {
  workspaceId: string;
  corpusModel: string;
  configuredModel: string;
};

export class EmbeddingModelMismatchError extends Error {
  readonly workspaceId: string;
  readonly corpusModel: string;
  readonly configuredModel: string;

  constructor(input: EmbeddingModelConflict) {
    super(
      `Workspace ${input.workspaceId} was embedded with "${input.corpusModel}" but the configured embedding model is "${input.configuredModel}". ` +
        "Querying across models yields meaningless distances. Re-embed the corpus with `bun run db:reembed`, or restore the previous embedding model in settings.",
    );
    this.name = "EmbeddingModelMismatchError";
    this.workspaceId = input.workspaceId;
    this.corpusModel = input.corpusModel;
    this.configuredModel = input.configuredModel;
  }
}

/**
 * A mismatch is only worth reporting when the corpus itself disagrees with
 * config — a `recorded`/`configured` resolution has no stored vectors to
 * contradict, so it can't be wrong yet.
 */
/** What the caller intends to embed with, and for which workspace. */
export type EmbeddingModelCheck = {
  workspaceId: string;
  configuredModel: string;
};

export const embeddingModelMismatch = (
  active: ActiveEmbeddingModel,
  input: EmbeddingModelCheck,
): EmbeddingModelMismatchError | null =>
  active.source === "corpus" && active.model !== input.configuredModel
    ? new EmbeddingModelMismatchError({
        workspaceId: input.workspaceId,
        corpusModel: active.model,
        configuredModel: input.configuredModel,
      })
    : null;
