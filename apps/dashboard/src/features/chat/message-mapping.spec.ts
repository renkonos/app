import { describe, expect, it } from "bun:test";
import { DEFAULT_WORKSPACE_ID } from "@renkonos/core";
import { convertMessagesToModelMessages } from "@tanstack/ai";
import type { MessageDto } from "~/server/services";
import { dtosToUIMessages, dtoToUIMessage } from "./message-mapping";
import { toolCallView } from "./tool-call-view";

/** What the thread shows for the message's first tool call. */
const viewOf = (dto: MessageDto) => {
  const message = dtoToUIMessage(dto);
  const call = message?.parts.find((part) => part.type === "tool-call");
  return message && call?.type === "tool-call"
    ? toolCallView(message, call, false)
    : undefined;
};

const baseUserDto: MessageDto = {
  id: "u-1",
  conversationId: "c-1",
  workspaceId: DEFAULT_WORKSPACE_ID,
  role: "user",
  position: 1,
  content: "hello",
  status: "completed",
  createdAt: new Date("2026-01-01T00:00:00Z"),
};

describe("dtoToUIMessage", () => {
  it("maps a user message to a UI text part", () => {
    const m = dtoToUIMessage(baseUserDto);
    expect(m).not.toBeNull();
    expect(m?.role).toBe("user");
    expect(m?.parts.length).toBe(1);
    expect(m?.parts[0]).toMatchObject({
      type: "text",
      content: "hello",
    });
  });

  it("drops empty assistant placeholders (no content, no tool calls)", () => {
    const dto: MessageDto = {
      ...baseUserDto,
      id: "a-1",
      role: "assistant",
      content: "",
      status: "streaming",
      toolCalls: null,
    };
    expect(dtoToUIMessage(dto)).toBeNull();
  });

  // Terminal, not `input-available`: an unpaired call is forwarded to the
  // model as an orphaned tool_call and poisons every later turn.
  it("marks a call with no recorded outcome with the not-retained sentinel", () => {
    const dto: MessageDto = {
      ...baseUserDto,
      id: "a-2",
      role: "assistant",
      content: "with calls",
      status: "completed",
      toolCalls: [
        { id: "t-1", name: "artifact_search", arguments: { query: "x" } },
      ],
    };
    // The answer closes the turn, as it did while it streamed.
    expect(dtoToUIMessage(dto)?.parts.map((part) => part.type)).toEqual([
      "tool-call",
      "tool-result",
      "text",
    ]);
    expect(viewOf(dto)).toEqual({ state: "output-unavailable" });
  });

  it("replays a completed call's real output so the tool's own card survives a reload", () => {
    const dto: MessageDto = {
      ...baseUserDto,
      id: "a-2b",
      role: "assistant",
      content: "found it",
      status: "completed",
      toolCalls: [
        {
          id: "t-2",
          name: "artifact_search",
          arguments: { query: "x" },
          state: "completed",
          output: { results: [] },
        },
      ],
    };
    expect(viewOf(dto)).toEqual({
      state: "output-available",
      output: { results: [] },
    });
  });

  it("keeps a real tool failure visible as a failure after reload", () => {
    const dto: MessageDto = {
      ...baseUserDto,
      id: "a-2c",
      role: "assistant",
      content: "",
      status: "completed",
      toolCalls: [
        {
          id: "t-3",
          name: "artifact_get",
          arguments: {},
          state: "error",
          errorText: "artifact 404",
        },
      ],
    };
    expect(viewOf(dto)).toEqual({
      state: "output-error",
      errorText: "artifact 404",
    });
  });

  it("restores an actionable approval card for a row still awaiting approval", () => {
    const dto: MessageDto = {
      ...baseUserDto,
      id: "a-2d",
      role: "assistant",
      content: "",
      status: "awaiting_approval",
      toolCalls: [
        {
          id: "t-4",
          name: "artifact_update",
          arguments: { id: "a" },
          approvalId: "appr-1",
        },
      ],
    };
    expect(viewOf(dto)).toEqual({
      state: "approval-requested",
      approvalId: "appr-1",
    });
  });

  it("keeps a call that waits for an answer after the text", () => {
    const dto: MessageDto = {
      ...baseUserDto,
      id: "a-2g",
      role: "assistant",
      content: "I found the note. I can update it.",
      status: "awaiting_approval",
      toolCalls: [
        {
          id: "t-7",
          name: "artifact_search",
          arguments: {},
          state: "completed",
          output: {},
        },
        {
          id: "t-8",
          name: "artifact_patch",
          arguments: {},
          approvalId: "appr-2",
        },
      ],
    };
    expect(dtoToUIMessage(dto)?.parts.map((part) => part.type)).toEqual([
      "tool-call",
      "tool-result",
      "text",
      "tool-call",
    ]);
  });

  it("falls back to the not-retained marker when a paused row has no approvalId to respond against", () => {
    const dto: MessageDto = {
      ...baseUserDto,
      id: "a-2e",
      role: "assistant",
      content: "",
      status: "awaiting_approval",
      toolCalls: [{ id: "t-5", name: "artifact_update", arguments: {} }],
    };
    expect(viewOf(dto)).toEqual({
      state: "output-unavailable",
    });
  });

  it("restores a denial as a denial", () => {
    const dto: MessageDto = {
      ...baseUserDto,
      id: "a-2f",
      role: "assistant",
      content: "",
      status: "rejected",
      toolCalls: [
        {
          id: "t-6",
          name: "artifact_update",
          arguments: {},
          state: "denied",
        },
      ],
    };
    expect(viewOf(dto)).toEqual({
      state: "output-denied",
    });
  });

  it("keeps the attached artifacts and a failed turn's error as metadata", () => {
    const references = [{ artifactId: "art-1", title: "repo/readme.md" }];
    expect(dtoToUIMessage({ ...baseUserDto, references })?.metadata).toEqual({
      references,
    });
    // No text and no calls: only the error keeps the turn in the thread.
    expect(
      dtoToUIMessage({
        ...baseUserDto,
        role: "assistant",
        content: "",
        status: "failed",
        error: "model not found",
      })?.metadata,
    ).toEqual({ error: "model not found" });
  });

  it("carries usage and model attribution into message metadata", () => {
    const dto: MessageDto = {
      ...baseUserDto,
      id: "a-3",
      role: "assistant",
      content: "answer",
      status: "completed",
      usage: {
        inputTokens: 10,
        outputTokens: 5,
        totalTokens: 15,
        contextLength: null,
      },
      model: { provider: "openrouter", modelId: "z-ai/glm-4.6" },
    };
    const m = dtoToUIMessage(dto);
    expect(m?.metadata).toEqual({
      usage: {
        inputTokens: 10,
        outputTokens: 5,
        totalTokens: 15,
        contextLength: null,
      },
      model: { provider: "openrouter", modelId: "z-ai/glm-4.6" },
    });
  });

  it("omits metadata entirely when the row recorded neither usage nor model", () => {
    const m = dtoToUIMessage(baseUserDto);
    expect(m?.metadata).toBeUndefined();
  });

  it("drops tool-role messages (squashed under prior assistant)", () => {
    const dto: MessageDto = {
      ...baseUserDto,
      id: "t-1",
      role: "tool",
      content: "{ok:true}",
      status: "completed",
    };
    expect(dtoToUIMessage(dto)).toBeNull();
  });
});

describe("replaying a hydrated thread", () => {
  it("gives the model a result for every call, whatever its outcome", () => {
    const states = ["completed", "error", "denied", "unresolved"] as const;
    const history = convertMessagesToModelMessages(
      dtosToUIMessages([
        {
          ...baseUserDto,
          role: "assistant",
          toolCalls: states.map((state) => ({
            id: state,
            name: "artifact_search",
            arguments: { query: "x" },
            state,
          })),
        },
      ]),
    );
    const calls = history.flatMap((m) => m.toolCalls ?? []);
    const results = history.filter((m) => m.role === "tool");
    expect(calls.map((call) => call.id)).toEqual([...states]);
    expect(results.map((m) => m.toolCallId)).toEqual([...states]);
  });
});

describe("dtosToUIMessages", () => {
  it("filters out null mappings while preserving order", () => {
    const dtos: MessageDto[] = [
      baseUserDto,
      {
        ...baseUserDto,
        id: "skipped",
        role: "assistant",
        content: "",
        status: "streaming",
        toolCalls: null,
      },
      {
        ...baseUserDto,
        id: "a-final",
        role: "assistant",
        content: "answer",
        status: "completed",
      },
    ];
    const ms = dtosToUIMessages(dtos);
    expect(ms.length).toBe(2);
    expect(ms[0]?.id).toBe("u-1");
    expect(ms[1]?.id).toBe("a-final");
  });
});
