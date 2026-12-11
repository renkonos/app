import { describe, expect, it } from "bun:test";
import { DEFAULT_WORKSPACE_ID } from "@renkonos/core";
import type { MessageDto } from "~/server/services";
import {
  dtosToUIMessages,
  dtoToUIMessage,
  HYDRATED_OUTPUT_MISSING,
} from "./message-mapping";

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
      text: "hello",
      state: "done",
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
    const m = dtoToUIMessage(dto);
    expect(m?.parts.length).toBe(2);
    expect(m?.parts[0]?.type).toBe("text");
    expect(m?.parts[1]).toMatchObject({
      type: "tool-artifact_search",
      toolCallId: "t-1",
      state: "output-error",
      input: { query: "x" },
      errorText: HYDRATED_OUTPUT_MISSING,
    });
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
    expect(dtoToUIMessage(dto)?.parts[1]).toMatchObject({
      type: "tool-artifact_search",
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
    expect(dtoToUIMessage(dto)?.parts[0]).toMatchObject({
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
    expect(dtoToUIMessage(dto)?.parts[0]).toMatchObject({
      type: "tool-artifact_update",
      state: "approval-requested",
      approval: { id: "appr-1" },
    });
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
    expect(dtoToUIMessage(dto)?.parts[0]).toMatchObject({
      state: "output-error",
      errorText: HYDRATED_OUTPUT_MISSING,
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
    expect(dtoToUIMessage(dto)?.parts[0]).toMatchObject({
      state: "output-denied",
    });
  });

  it("reconstructs artifact reference parts ahead of the text part", () => {
    const dto: MessageDto = {
      ...baseUserDto,
      id: "u-ref",
      references: [{ artifactId: "art-1", title: "repo/readme.md" }],
    };
    const m = dtoToUIMessage(dto);
    expect(m?.parts.length).toBe(2);
    expect(m?.parts[0]).toMatchObject({
      type: "data-artifactReference",
      data: { artifactId: "art-1", title: "repo/readme.md" },
    });
    expect(m?.parts[1]).toMatchObject({ type: "text", text: "hello" });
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
