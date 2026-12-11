import { Button } from "@renkonos/ui";
import { Check, Loader2, X } from "lucide-react";
import { useState } from "react";

export type ApprovalCardProps = {
  toolName: string;
  approvalId: string;
  /** Resolves to true if the call should run, false to deny. */
  onResolve: (approvalId: string, approved: boolean) => Promise<void> | void;
  disabled?: boolean;
};

/**
 * Inline approval prompt rendered inside a `ToolStepCard`. Posts the
 * decision to the AI SDK via `addToolApprovalResponse` (wired in
 * `ChatPage`), which both:
 *   1. Sends the `approval-responded` part on the next request, resuming the
 *      paused tool call (or denying it).
 *   2. Triggers our `/api/chat.approve` endpoint via `onResolve` for
 *      durability — so a refresh mid-pause can rebuild the card from
 *      `messages.status = 'awaiting_approval'`.
 */
export function ApprovalCard({
  toolName,
  approvalId,
  onResolve,
  disabled,
}: ApprovalCardProps) {
  const [pending, setPending] = useState<"approve" | "deny" | null>(null);

  const handle = async (approved: boolean) => {
    setPending(approved ? "approve" : "deny");
    try {
      await onResolve(approvalId, approved);
    } finally {
      setPending(null);
    }
  };

  const busy = disabled || pending !== null;

  return (
    <div className="space-y-2 rounded-md border border-primary/30 bg-primary/5 p-3">
      <p className="text-xs text-foreground">
        <span className="font-mono font-medium">{toolName}</span> wants to make
        a change. Approve to run it now, or deny to skip and continue.
      </p>
      <div className="flex items-center gap-2">
        <Button
          size="sm"
          variant="default"
          onClick={() => handle(true)}
          disabled={busy}
        >
          {pending === "approve" ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <Check className="size-3.5" />
          )}
          {pending === "approve" ? (
            <span className="shimmer">Approve</span>
          ) : (
            "Approve"
          )}
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => handle(false)}
          disabled={busy}
        >
          {pending === "deny" ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <X className="size-3.5" />
          )}
          {pending === "deny" ? <span className="shimmer">Deny</span> : "Deny"}
        </Button>
      </div>
    </div>
  );
}
