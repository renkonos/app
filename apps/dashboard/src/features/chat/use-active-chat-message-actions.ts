import { copyToClipboard } from "@renkonos/ui";
import { useCallback } from "react";
import { toast } from "sonner";

type RegenerateMessageArgs = {
  messageId: string;
};

type UseActiveChatMessageActionsArgs = {
  regenerate: (args: RegenerateMessageArgs) => Promise<void>;
};

export function useActiveChatMessageActions({
  regenerate,
}: UseActiveChatMessageActionsArgs) {
  const handleCopy = useCallback(async (text: string) => {
    if (!text) return;
    const ok = await copyToClipboard(text);
    if (ok) {
      toast.success("Copied to clipboard");
    } else {
      toast.error("Failed to copy to clipboard");
    }
  }, []);

  const handleRegenerate = useCallback(
    async (messageId: string) => {
      try {
        await regenerate({ messageId });
      } catch (err) {
        toast.error("Failed to regenerate", {
          description: err instanceof Error ? err.message : String(err),
        });
      }
    },
    [regenerate],
  );

  return { handleCopy, handleRegenerate };
}
