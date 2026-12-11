import { errAsync, okAsync, type ResultAsync } from "@onrails/result";
import type {
  ArtifactReference,
  Conversation,
  JsonValue,
  Message,
  PodcastContextOrigin,
} from "@renkonos/core";
import {
  buildContext,
  CONTEXT_CHAR_BUDGET,
  packSections,
  SEARCH_LIMIT,
  type SearchPort,
  sourceSection,
} from "./context";

/**
 * Builds an episode's source material from the conversation it was requested
 * in, so the hosts talk about what the user just read rather than re-running
 * retrieval from a form field.
 *
 * Nothing here constructs a service: the conversation rows arrive already
 * loaded, and the two things that need the database (hydrating chunk text,
 * the standalone-search fallback) come in as ports, same contract as the
 * rest of `packages/podcast`.
 */

/** Tools whose persisted output names the artifacts a turn drew on. */
const SOURCE_TOOL_NAMES = new Set(["memory_search", "artifact_search"]);

/** Below this many distinct artifacts, the conversation isn't worth an
 * episode on its own and `resolveEpisodeContext` falls back to search. */
const MIN_CONVERSATION_SOURCES = 2;

/** Chunks hydrated per episode. Above the char budget's reach; the budget,
 * not this, decides what survives into the prompt. */
const MAX_HYDRATED_CHUNKS = 40;

export interface EpisodeContext {
  /** Reaches the prompt as `Topic: …` — `podcast-script.ts` supports it. */
  topic: string;
  /** Feeds the prompt's sources block, the episode's `sources` column, and
   * the UI's clickable chips. */
  sources: ArtifactReference[];
  /** Prompt-ready blob, already inside the char budget. */
  context: string;
  origin: PodcastContextOrigin;
}

/** Ids mined out of a conversation, before any text is hydrated. */
export interface ConversationSources {
  /** Deduped by `artifactId`, in first-mention order. */
  refs: ArtifactReference[];
  /** Deduped chunk ids, in first-mention order. */
  chunkIds: string[];
}

/**
 * The chunk-hydration slice of `ChunkRepository`. Declared structurally
 * rather than as a `Pick<ChunkRepository, …>` so this package doesn't take a
 * dependency on `@renkonos/storage`; the real repo satisfies it.
 */
export interface HydratedChunk {
  chunk: { id: string; content: string };
  artifact: { id: string; title: string };
}

export interface ChunkPort {
  findManyWithArtifact(
    chunkIds: string[],
    workspaceId: string,
  ): ResultAsync<HydratedChunk[], Error>;
}

export interface ResolveEpisodeContextInput {
  conversation: Pick<Conversation, "title">;
  /** Ordered by `position`, as `getWithMessages` returns them. */
  messages: Message[];
  workspaceId: string;
  /** Free-text steer; also the topic when the conversation has no title yet. */
  focus?: string;
  charBudget?: number;
  minSources?: number;
  /** Hydrates chunk text for the ids the conversation named. */
  chunkPort: ChunkPort;
  /** Fallback only — used when the conversation names too few sources. */
  searchService: SearchPort;
}

const UUID =
  "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
/**
 * Tool output is persisted through `boundPersistedOutput`, which past 4 000
 * characters replaces the structured result with `{ truncated, preview }`
 * where `preview` is a JSON *prefix* — i.e. invalid JSON. These two patterns
 * recover ids from that prefix, which is all we need: the text itself is
 * re-read from the database by id (search snippets in history are not a
 * substitute for the source).
 */
const REF_IN_PREVIEW = new RegExp(
  `"artifactId":"(${UUID})","artifactTitle":"((?:[^"\\\\]|\\\\.)*)"`,
  "g",
);
const CHUNK_ID_IN_PREVIEW = new RegExp(`"chunkId":"(${UUID})"`, "g");

const isObject = (
  value: JsonValue | undefined,
): value is Record<string, JsonValue> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const asString = (value: JsonValue | undefined): string | null =>
  typeof value === "string" ? value : null;

/** Accumulator for the two deduped id lists, kept insertion-ordered. */
type SourceAccumulator = {
  refs: Map<string, ArtifactReference>;
  chunkIds: Set<string>;
};

const addRef = (
  acc: SourceAccumulator,
  artifactId: string | null,
  title: string | null,
): void => {
  if (!artifactId || acc.refs.has(artifactId)) return;
  acc.refs.set(artifactId, { artifactId, title: title ?? "Untitled" });
};

const collectFromResults = (
  acc: SourceAccumulator,
  results: JsonValue[],
): void => {
  for (const hit of results) {
    if (!isObject(hit)) continue;
    addRef(acc, asString(hit.artifactId), asString(hit.artifactTitle));
    const chunkId = asString(hit.chunkId);
    if (chunkId) acc.chunkIds.add(chunkId);
  }
};

const collectFromPreview = (acc: SourceAccumulator, preview: string): void => {
  for (const [, artifactId, title] of preview.matchAll(REF_IN_PREVIEW)) {
    // The title is a JSON string body; unescape the pairs JSON.stringify emits.
    addRef(acc, artifactId ?? null, title?.replace(/\\(.)/g, "$1") ?? null);
  }
  for (const [, chunkId] of preview.matchAll(CHUNK_ID_IN_PREVIEW)) {
    if (chunkId) acc.chunkIds.add(chunkId);
  }
};

const collectFromToolOutput = (
  acc: SourceAccumulator,
  output: JsonValue | undefined,
): void => {
  if (!isObject(output)) return;
  if (Array.isArray(output.results)) {
    collectFromResults(acc, output.results);
    return;
  }
  const preview = asString(output.preview);
  if (preview) collectFromPreview(acc, preview);
};

/**
 * Mines the artifact and chunk ids a conversation touched: the chips the user
 * attached, plus whatever `memory_search` / `artifact_search` surfaced. Pure.
 */
export function extractConversationSources(
  messages: Message[],
): ConversationSources {
  const acc: SourceAccumulator = { refs: new Map(), chunkIds: new Set() };

  for (const message of messages) {
    for (const reference of message.references ?? []) {
      addRef(acc, reference.artifactId, reference.title);
    }
    for (const call of message.toolCalls ?? []) {
      if (!SOURCE_TOOL_NAMES.has(call.name)) continue;
      collectFromToolOutput(acc, call.output);
    }
  }

  return { refs: [...acc.refs.values()], chunkIds: [...acc.chunkIds] };
}

/** The answers the user actually read, oldest first. */
const assistantAnswers = (messages: Message[]): string[] =>
  messages
    .filter((m) => m.role === "assistant" && m.status === "completed")
    .map((m) => m.content.trim())
    .filter((content) => content.length > 0);

export interface AssembleEpisodeContextInput {
  topic: string;
  answers: string[];
  chunks: HydratedChunk[];
  refs: ArtifactReference[];
  charBudget?: number;
}

/**
 * Orders the conversation's material for the prompt: the assistant's answers
 * first — that narrative is the spine of the episode and the part the user
 * signed off on by reading it — then the underlying chunks, which fill in
 * detail until the budget runs out. Pure.
 */
export function assembleEpisodeContext(
  input: AssembleEpisodeContextInput,
): EpisodeContext {
  const chunkTitles = new Map(
    input.chunks.map((c) => [c.artifact.id, c.artifact.title]),
  );
  const answerSections = input.answers.map(
    (answer, i) => `## Discussion so far (${i + 1})\n${answer}`,
  );
  const chunkSections = input.chunks.map((c) =>
    sourceSection(c.artifact.title, c.artifact.id, c.chunk.content),
  );

  return {
    topic: input.topic,
    // Hydration knows current titles; the chips captured at send time may be
    // stale, so prefer the former where both exist.
    sources: input.refs.map((ref) => ({
      artifactId: ref.artifactId,
      title: chunkTitles.get(ref.artifactId) ?? ref.title,
    })),
    context: packSections(
      [...answerSections, ...chunkSections],
      input.charBudget ?? CONTEXT_CHAR_BUDGET,
    ),
    origin: "conversation",
  };
}

const topicFor = (input: ResolveEpisodeContextInput): string =>
  input.conversation.title?.trim() || input.focus?.trim() || "Untitled";

/** Focus steers retrieval too, not just the script. */
const fallbackQuery = (topic: string, focus?: string): string =>
  focus?.trim() ? `${topic} — ${focus.trim()}` : topic;

const dedupeRefs = (refs: ArtifactReference[]): ArtifactReference[] => [
  ...new Map(refs.map((ref) => [ref.artifactId, ref])).values(),
];

const searchFallback = (
  input: ResolveEpisodeContextInput,
  topic: string,
): ResultAsync<EpisodeContext, Error> => {
  const query = fallbackQuery(topic, input.focus);
  return input.searchService
    .search(query, input.workspaceId, { limit: SEARCH_LIMIT })
    .andThen((results) =>
      results.length === 0
        ? errAsync(
            new Error(
              `No matching content for "${query}" in workspace ${input.workspaceId}.`,
            ),
          )
        : okAsync<EpisodeContext, Error>({
            topic,
            sources: dedupeRefs(
              results.map((r) => ({
                artifactId: r.artifact.id,
                title: r.artifact.title,
              })),
            ),
            context: buildContext(results, input.charBudget),
            origin: "search",
          }),
    );
};

/**
 * One entry point for both paths so callers never branch: the conversation
 * supplies the context when it named enough distinct artifacts, otherwise
 * today's query-based search does. The threshold exists because a chat that
 * never searched ("write me something about X") has no sources to ground an
 * episode in, and one stray artifact isn't a notebook.
 */
export function resolveEpisodeContext(
  input: ResolveEpisodeContextInput,
): ResultAsync<EpisodeContext, Error> {
  const topic = topicFor(input);
  const minSources = input.minSources ?? MIN_CONVERSATION_SOURCES;
  const { refs, chunkIds } = extractConversationSources(input.messages);

  if (refs.length < minSources) {
    return searchFallback(input, topic);
  }

  return input.chunkPort
    .findManyWithArtifact(
      chunkIds.slice(0, MAX_HYDRATED_CHUNKS),
      input.workspaceId,
    )
    .map((chunks) =>
      assembleEpisodeContext({
        topic,
        answers: assistantAnswers(input.messages),
        chunks,
        refs,
        charBudget: input.charBudget,
      }),
    )
    .andThen((resolved) =>
      // Chips attached but never discussed and never searched: the artifacts
      // are named, but nothing in the conversation says anything about them.
      resolved.context.length > 0
        ? okAsync<EpisodeContext, Error>(resolved)
        : searchFallback(input, topic),
    );
}
