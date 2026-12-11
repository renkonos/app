import { describe, expect, test } from "bun:test";
import { errAsync, isErr, isOk, okAsync } from "@onrails/result";
import type { JsonValue, Message, ToolCall } from "@renkonos/core";
import type { SearchResult } from "@renkonos/search";
import type { SearchPort } from "./context";
import {
  assembleEpisodeContext,
  type ChunkPort,
  extractConversationSources,
  type HydratedChunk,
  resolveEpisodeContext,
} from "./conversation-context";

const ARTIFACT_A = "11111111-1111-4111-8111-111111111111";
const ARTIFACT_B = "22222222-2222-4222-8222-222222222222";
const CHUNK_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CHUNK_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const message = (overrides: Partial<Message>): Message =>
  ({
    id: crypto.randomUUID(),
    conversationId: crypto.randomUUID(),
    workspaceId: crypto.randomUUID(),
    role: "assistant",
    position: 0,
    content: "",
    status: "completed",
    createdAt: new Date(),
    ...overrides,
  }) as Message;

const searchToolCall = (output: JsonValue, name = "memory_search"): ToolCall =>
  ({ id: crypto.randomUUID(), name, arguments: {}, output }) as ToolCall;

const hit = (artifactId: string, title: string, chunkId: string) => ({
  artifactId,
  artifactTitle: title,
  artifactType: "note",
  chunkId,
  chunkIndex: 0,
  content: "snippet",
});

const chunk = (
  artifactId: string,
  title: string,
  chunkId: string,
  content: string,
): HydratedChunk => ({
  chunk: { id: chunkId, content },
  artifact: { id: artifactId, title },
});

const chunkPortOf = (chunks: HydratedChunk[]): ChunkPort => ({
  findManyWithArtifact: (chunkIds) =>
    okAsync(chunks.filter((c) => chunkIds.includes(c.chunk.id))),
});

const searchResult = (
  id: string,
  title: string,
  content: string,
): SearchResult =>
  ({
    chunk: { content },
    artifact: { id, title },
    distance: 0,
    hybridScore: 0.5,
  }) as unknown as SearchResult;

const searchPortOf = (results: SearchResult[]): SearchPort => ({
  search: () => okAsync(results),
});

describe("extractConversationSources", () => {
  test("collects user-attached references", () => {
    const sources = extractConversationSources([
      message({
        role: "user",
        content: "look at these",
        references: [{ artifactId: ARTIFACT_A, title: "Attached note" }],
      }),
    ]);
    expect(sources.refs).toEqual([
      { artifactId: ARTIFACT_A, title: "Attached note" },
    ]);
    expect(sources.chunkIds).toEqual([]);
  });

  test("collects artifact and chunk ids from structured search output", () => {
    const sources = extractConversationSources([
      message({
        toolCalls: [
          searchToolCall({
            results: [
              hit(ARTIFACT_A, "Note A", CHUNK_A),
              hit(ARTIFACT_B, "Note B", CHUNK_B),
            ],
          }),
        ],
      }),
    ]);
    expect(sources.refs.map((r) => r.artifactId)).toEqual([
      ARTIFACT_A,
      ARTIFACT_B,
    ]);
    expect(sources.chunkIds).toEqual([CHUNK_A, CHUNK_B]);
  });

  test("recovers ids from output truncated by boundPersistedOutput", () => {
    // What the dashboard persists once a result exceeds 4 000 chars: a JSON
    // *prefix*, so `JSON.parse` is not an option.
    const full = JSON.stringify({
      results: [hit(ARTIFACT_A, 'Note "quoted"', CHUNK_A)],
    });
    const sources = extractConversationSources([
      message({
        toolCalls: [
          searchToolCall({
            truncated: true,
            note: "Output was 9000 characters; only the first 4000 are retained.",
            preview: full.slice(0, full.length - 10),
          }),
        ],
      }),
    ]);
    expect(sources.refs).toEqual([
      { artifactId: ARTIFACT_A, title: 'Note "quoted"' },
    ]);
    expect(sources.chunkIds).toEqual([CHUNK_A]);
  });

  test("dedupes across messages, keeping first-mention order", () => {
    const sources = extractConversationSources([
      message({
        toolCalls: [
          searchToolCall({ results: [hit(ARTIFACT_B, "Note B", CHUNK_B)] }),
        ],
      }),
      message({
        role: "user",
        references: [{ artifactId: ARTIFACT_B, title: "Note B again" }],
      }),
      message({
        toolCalls: [
          searchToolCall({ results: [hit(ARTIFACT_A, "Note A", CHUNK_A)] }),
        ],
      }),
    ]);
    expect(sources.refs.map((r) => r.artifactId)).toEqual([
      ARTIFACT_B,
      ARTIFACT_A,
    ]);
    expect(sources.refs[0]?.title).toBe("Note B");
  });

  test("ignores tool calls that aren't retrieval", () => {
    const sources = extractConversationSources([
      message({
        toolCalls: [
          searchToolCall(
            { results: [hit(ARTIFACT_A, "Note A", CHUNK_A)] },
            "artifact_ingest",
          ),
        ],
      }),
    ]);
    expect(sources.refs).toEqual([]);
  });

  test("survives malformed or absent output", () => {
    const sources = extractConversationSources([
      message({ toolCalls: [searchToolCall(null)] }),
      message({ toolCalls: [searchToolCall({ results: ["nope", 7] })] }),
      message({ content: "no tools at all" }),
    ]);
    expect(sources.refs).toEqual([]);
    expect(sources.chunkIds).toEqual([]);
  });
});

describe("assembleEpisodeContext", () => {
  test("puts assistant answers ahead of chunk text", () => {
    const assembled = assembleEpisodeContext({
      topic: "Ingestion",
      answers: ["The queue drains in order."],
      chunks: [chunk(ARTIFACT_A, "Note A", CHUNK_A, "chunk body")],
      refs: [{ artifactId: ARTIFACT_A, title: "Note A" }],
    });
    expect(
      assembled.context.indexOf("The queue drains in order."),
    ).toBeLessThan(assembled.context.indexOf("chunk body"));
    expect(assembled.context).toContain(`## Note A (${ARTIFACT_A})`);
    expect(assembled.origin).toBe("conversation");
    expect(assembled.topic).toBe("Ingestion");
  });

  test("drops chunk sections that bust the budget, keeping the answers", () => {
    const assembled = assembleEpisodeContext({
      topic: "Budget",
      answers: ["short answer"],
      chunks: [
        chunk(ARTIFACT_A, "Note A", CHUNK_A, "x".repeat(200)),
        chunk(ARTIFACT_B, "Note B", CHUNK_B, "y".repeat(200)),
      ],
      refs: [],
      // Fits the answer plus exactly one of the two chunk sections.
      charBudget: 320,
    });
    expect(assembled.context).toContain("short answer");
    expect(assembled.context).toContain("x".repeat(200));
    expect(assembled.context).not.toContain("y".repeat(200));
  });

  test("prefers the hydrated title over the one captured on the chip", () => {
    const assembled = assembleEpisodeContext({
      topic: "Titles",
      answers: ["answer"],
      chunks: [chunk(ARTIFACT_A, "Renamed since", CHUNK_A, "body")],
      refs: [{ artifactId: ARTIFACT_A, title: "Stale chip title" }],
    });
    expect(assembled.sources).toEqual([
      { artifactId: ARTIFACT_A, title: "Renamed since" },
    ]);
  });
});

describe("resolveEpisodeContext", () => {
  const conversationMessages: Message[] = [
    message({ role: "user", content: "what do we know about ingestion?" }),
    message({
      role: "assistant",
      content: "The queue drains in order.",
      toolCalls: [
        searchToolCall({
          results: [
            hit(ARTIFACT_A, "Note A", CHUNK_A),
            hit(ARTIFACT_B, "Note B", CHUNK_B),
          ],
        }),
      ],
    }),
  ];

  const chunks = [
    chunk(ARTIFACT_A, "Note A", CHUNK_A, "chunk a body"),
    chunk(ARTIFACT_B, "Note B", CHUNK_B, "chunk b body"),
  ];

  const failingSearch: SearchPort = {
    search: () => errAsync(new Error("search should not have been called")),
  };

  test("uses the conversation when it names enough sources", async () => {
    const resolved = await resolveEpisodeContext({
      conversation: { title: "Ingestion pipeline" },
      messages: conversationMessages,
      workspaceId: "ws",
      chunkPort: chunkPortOf(chunks),
      searchService: failingSearch,
    });
    expect(isOk(resolved)).toBe(true);
    if (!isOk(resolved)) return;
    expect(resolved.value.origin).toBe("conversation");
    expect(resolved.value.topic).toBe("Ingestion pipeline");
    expect(resolved.value.sources.map((s) => s.artifactId)).toEqual([
      ARTIFACT_A,
      ARTIFACT_B,
    ]);
    // Hydrated from the database by id, not lifted out of the tool output.
    expect(resolved.value.context).toContain("chunk a body");
    expect(resolved.value.context).toContain("The queue drains in order.");
  });

  test("falls back to search below the source threshold", async () => {
    const resolved = await resolveEpisodeContext({
      conversation: { title: "Just chatting" },
      messages: [
        message({
          role: "assistant",
          content: "no retrieval happened here",
          toolCalls: [
            searchToolCall({ results: [hit(ARTIFACT_A, "Note A", CHUNK_A)] }),
          ],
        }),
      ],
      workspaceId: "ws",
      chunkPort: chunkPortOf(chunks),
      searchService: searchPortOf([
        searchResult(ARTIFACT_B, "Found", "found body"),
      ]),
    });
    expect(isOk(resolved)).toBe(true);
    if (!isOk(resolved)) return;
    expect(resolved.value.origin).toBe("search");
    expect(resolved.value.context).toContain("found body");
  });

  test("falls back when the conversation names sources but says nothing", async () => {
    const resolved = await resolveEpisodeContext({
      conversation: { title: "Chips only" },
      messages: [
        message({
          role: "user",
          content: "",
          references: [
            { artifactId: ARTIFACT_A, title: "Note A" },
            { artifactId: ARTIFACT_B, title: "Note B" },
          ],
        }),
      ],
      workspaceId: "ws",
      // No chunk ids were ever mentioned, so hydration returns nothing and the
      // assembled context would be empty.
      chunkPort: chunkPortOf(chunks),
      searchService: searchPortOf([
        searchResult(ARTIFACT_B, "Found", "found body"),
      ]),
    });
    expect(isOk(resolved)).toBe(true);
    if (isOk(resolved)) expect(resolved.value.origin).toBe("search");
  });

  test("titles the episode from focus when the conversation has none", async () => {
    const resolved = await resolveEpisodeContext({
      conversation: { title: null },
      messages: conversationMessages,
      workspaceId: "ws",
      focus: "the retry semantics",
      chunkPort: chunkPortOf(chunks),
      searchService: failingSearch,
    });
    expect(isOk(resolved)).toBe(true);
    if (isOk(resolved))
      expect(resolved.value.topic).toBe("the retry semantics");
  });

  test("errors when the fallback search finds nothing", async () => {
    const resolved = await resolveEpisodeContext({
      conversation: { title: "Empty workspace" },
      messages: [],
      workspaceId: "ws",
      chunkPort: chunkPortOf([]),
      searchService: searchPortOf([]),
    });
    expect(isErr(resolved)).toBe(true);
    if (isErr(resolved)) {
      expect(resolved.error.message).toContain("No matching content");
    }
  });

  test("propagates a hydration failure rather than papering over it", async () => {
    const resolved = await resolveEpisodeContext({
      conversation: { title: "DB down" },
      messages: conversationMessages,
      workspaceId: "ws",
      chunkPort: { findManyWithArtifact: () => errAsync(new Error("db down")) },
      searchService: searchPortOf([searchResult(ARTIFACT_B, "Found", "body")]),
    });
    expect(isErr(resolved)).toBe(true);
    if (isErr(resolved)) expect(resolved.error.message).toBe("db down");
  });
});
