import type { ToolCallPart, UIMessage } from "@tanstack/ai";
import type { ChatClient } from "@tanstack/ai-client";

/** The user's decision per approval id. */
export type ApprovalAnswers = ReadonlyMap<string, boolean>;

type OpenApproval = { id: string; messageId: string };

const approvalIdOf = (part: UIMessage["parts"][number]): string | undefined =>
  part.type === "tool-call" && part.state === "approval-requested"
    ? part.approval?.id
    : undefined;

/** The calls that wait for the user, in the order the thread shows them. */
export const openApprovals = (messages: readonly UIMessage[]): OpenApproval[] =>
  messages.flatMap((message) =>
    message.parts.flatMap((part) => {
      const id = approvalIdOf(part);
      return id ? [{ id, messageId: message.id }] : [];
    }),
  );

const withAnswer =
  (answers: ApprovalAnswers) =>
  (part: UIMessage["parts"][number]): UIMessage["parts"][number] => {
    const id = approvalIdOf(part);
    const approved = id === undefined ? undefined : answers.get(id);
    return id === undefined || approved === undefined
      ? part
      : {
          ...(part as ToolCallPart),
          state: "approval-responded",
          approval: { id, needsApproval: true, approved },
        };
  };

/**
 * Sends the answers and streams the rest of the paused turn.
 *
 * The client holds the pause itself while the page stays open. After a
 * refresh only the persisted row knows about it, so the thread is marked here
 * and the run is resumed by hand. The run id is then only a name for the
 * paused run: the server finds the row by its status.
 */
export async function resumeWithAnswers(
  client: ChatClient,
  threadId: string,
  answers: ApprovalAnswers,
): Promise<void> {
  if (client.getInterrupts().length > 0) {
    client.resolveInterrupts((interrupt) => {
      const approved = answers.get(interrupt.id);
      if (interrupt.kind === "server-tool-approval" && approved !== undefined) {
        interrupt.resolveInterrupt(approved);
      }
    });
    return;
  }
  const messages = client.getMessages();
  const runId = openApprovals(messages).at(-1)?.messageId;
  if (!runId) return;
  client.setMessagesManually(
    messages.map((message) => ({
      ...message,
      parts: message.parts.map(withAnswer(answers)),
    })),
  );
  await client.resumeInterruptsUnsafe(
    [...answers].map(([interruptId, approved]) => ({
      interruptId,
      status: "resolved",
      payload: { approved },
    })),
    { threadId, runId },
  );
}
