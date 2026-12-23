import { describe, expect, it } from "bun:test";
import type { StreamChunk, UIMessage } from "@tanstack/ai";
import { chat, toolDefinition } from "@tanstack/ai";
import { fakeText } from "@tanstack/ai/testing";
import { ChatClient, stream } from "@tanstack/ai-client";
import { z } from "zod";
import { openApprovals, resumeWithAnswers } from "./chat-approval";
import { toolCallView } from "./tool-call-view";

const writes: string[] = [];
const write = toolDefinition({
  name: "write",
  description: "write",
  needsApproval: true,
  inputSchema: z.object({ q: z.string() }),
}).server(async ({ q }) => {
  writes.push(q);
  return { wrote: q };
});

const call = (id: string) => ({ name: "write", input: { q: id }, id });

/** A chat client on the real engine, with a scripted model. */
const makeClient = (initialMessages: UIMessage[] = []) => {
  writes.length = 0;
  const adapter = fakeText();
  adapter.setResponses(
    initialMessages.length === 0
      ? [{ toolCalls: [call("a"), call("b")] }, { text: "Done." }]
      : [{ text: "Done." }],
  );
  const client = new ChatClient({
    threadId: "t",
    initialMessages,
    connection: stream(
      (messages, _data, _signal, run) =>
        chat({
          adapter,
          threadId: "t",
          messages: messages as UIMessage[],
          tools: [write],
          runId: run?.runId,
          parentRunId: run?.parentRunId,
          resume: run?.resume,
        }) as AsyncIterable<StreamChunk>,
    ),
  });
  return client;
};

/** A live resume starts on its own; bun's test timeout bounds the wait. */
const answered = async (client: ChatClient): Promise<void> => {
  while (
    client.getIsLoading() ||
    !viewStates(client).includes("output-denied")
  ) {
    await Bun.sleep(1);
  }
};

const viewStates = (client: ChatClient): string[] =>
  client
    .getMessages()
    .flatMap((message) =>
      message.parts.flatMap((part) =>
        part.type === "tool-call"
          ? [toolCallView(message, part, false).state]
          : [],
      ),
    );

const ANSWERS = new Map([
  ["approval_a", true],
  ["approval_b", false],
]);

describe("resumeWithAnswers", () => {
  it("answers every paused call of a live turn in one run", async () => {
    const client = makeClient();
    await client.sendMessage("write");
    expect(openApprovals(client.getMessages()).map(({ id }) => id)).toEqual([
      "approval_a",
      "approval_b",
    ]);
    await resumeWithAnswers(client, "t", ANSWERS);
    await answered(client);
    expect(writes).toEqual(["a"]);
    expect(viewStates(client)).toEqual(["output-available", "output-denied"]);
    expect(client.getStatus()).toBe("ready");
  });

  it("resumes a pause that was rebuilt from its row after a refresh", async () => {
    const paused = ["a", "b"].map((id) => ({
      type: "tool-call" as const,
      id,
      name: "write",
      arguments: JSON.stringify({ q: id }),
      input: { q: id },
      state: "approval-requested" as const,
      approval: { id: `approval_${id}`, needsApproval: true },
    }));
    const client = makeClient([
      { id: "u", role: "user", parts: [{ type: "text", content: "write" }] },
      { id: "row", role: "assistant", parts: paused },
    ]);
    await resumeWithAnswers(client, "t", ANSWERS);
    expect(writes).toEqual(["a"]);
    expect(viewStates(client)).toEqual(["output-available", "output-denied"]);
    expect(openApprovals(client.getMessages())).toEqual([]);
  });
});
