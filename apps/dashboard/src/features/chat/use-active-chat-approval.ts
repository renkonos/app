import type { ChatClient } from "@tanstack/ai-client";
import { useCallback, useRef } from "react";
import { toast } from "sonner";
import { openApprovals, resumeWithAnswers } from "./chat-approval";

type ApprovalDecision = {
  conversationId: string;
  workspaceId: string;
  approvalId: string;
  approved: boolean;
};

type UseActiveChatApprovalArgs = {
  conversationId: string;
  workspaceId: string;
  client: ChatClient;
};

/** Makes the decision durable before the run resumes. */
async function recordDecision(decision: ApprovalDecision): Promise<void> {
  try {
    const res = await fetch("/api/chat/approve", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(decision),
    });
    // The resume still proceeds, but the durable record of the decision didn't
    // land — so the approval card may reappear on a refresh. The user should
    // know that, not just the console.
    if (!res.ok) {
      toast.warning("Approval recorded locally only", {
        description: `The server returned ${res.status}; a refresh may show this prompt again.`,
      });
    }
  } catch (err) {
    toast.error("Failed to record approval decision", {
      description: err instanceof Error ? err.message : String(err),
    });
  }
}

export const useActiveChatApproval = ({
  conversationId,
  workspaceId,
  client,
}: UseActiveChatApprovalArgs) => {
  const collected = useRef(new Map<string, boolean>());

  return useCallback(
    async (approvalId: string, approved: boolean) => {
      collected.current.set(approvalId, approved);
      // One turn can pause on several calls. The run resumes once, with every
      // answer, and the row leaves `awaiting_approval` only then: a refresh in
      // between still shows all the cards.
      const open = openApprovals(client.getMessages());
      if (open.some(({ id }) => !collected.current.has(id))) return;
      const answers = collected.current;
      collected.current = new Map();
      await recordDecision({
        conversationId,
        workspaceId,
        approvalId,
        approved: [...answers.values()].some(Boolean),
      });
      await resumeWithAnswers(client, conversationId, answers);
    },
    [client, conversationId, workspaceId],
  );
};
