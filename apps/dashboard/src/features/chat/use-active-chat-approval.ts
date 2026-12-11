import { useCallback } from "react";
import { toast } from "sonner";

type ToolApprovalResponseArgs = {
  id: string;
  approved: boolean;
};

type UseActiveChatApprovalArgs = {
  conversationId: string;
  workspaceId: string;
  addToolApprovalResponse: (
    args: ToolApprovalResponseArgs,
  ) => void | PromiseLike<void>;
};

export const useActiveChatApproval = ({
  conversationId,
  workspaceId,
  addToolApprovalResponse,
}: UseActiveChatApprovalArgs) =>
  useCallback(
    async (approvalId: string, approved: boolean) => {
      try {
        const res = await fetch("/api/chat/approve", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            conversationId,
            workspaceId,
            approvalId,
            approved,
          }),
        });
        // The runtime resume below still proceeds, but the durable record of
        // the decision didn't land — so the approval card may reappear on a
        // refresh. The user should know that, not just the console.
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
      await addToolApprovalResponse({ id: approvalId, approved });
    },
    [addToolApprovalResponse, conversationId, workspaceId],
  );
