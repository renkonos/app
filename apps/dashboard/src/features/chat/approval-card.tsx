import { Button, Spinner } from "@renkonos/ui";
import tw from "@styled-cva/react";
import type { ToolCallPart } from "@tanstack/ai";
import { useState } from "react";
import { type FieldChange, fieldChanges } from "./approval-changes";
import { toolArtifactId, toolCopy } from "./tool-copy";
import { useChatArtifact } from "./use-chat-artifact";

export type ApprovalCardProps = {
  call: Pick<ToolCallPart, "name" | "input">;
  approvalId: string;
  /** Resolves to true if the call should run, false to deny. */
  onResolve: (approvalId: string, approved: boolean) => Promise<void> | void;
};

const Before = tw.del`
  max-h-48 overflow-y-auto whitespace-pre-wrap wrap-break-word
  text-muted-foreground
`;
const After = tw.ins`
  max-h-48 overflow-y-auto whitespace-pre-wrap wrap-break-word no-underline
`;

const ChangeRow = ({ field, before, after }: FieldChange) => (
  <div className="grid gap-x-4 gap-y-0.5 py-2 sm:grid-cols-[9rem_1fr]">
    <dt className="font-mono text-xs leading-5 wrap-anywhere text-muted-foreground">
      {field}
    </dt>
    <dd className="flex min-w-0 flex-col gap-0.5">
      {before !== undefined && <Before>{before}</Before>}
      {after !== undefined && <After>{after}</After>}
    </dd>
  </div>
);

/**
 * A change that waits for the user: what it is, which source it touches, and
 * each field before and after. The card goes away once the decision is sent.
 * With several paused calls in one turn that is after the last answer, so an
 * answered card stays busy until then.
 */
export function ApprovalCard({
  call,
  approvalId,
  onResolve,
}: ApprovalCardProps) {
  const [pending, setPending] = useState<"approve" | "deny" | null>(null);
  const artifact = useChatArtifact(toolArtifactId(call.input), { fresh: true });
  const changes = fieldChanges(
    call.input,
    artifact ? { ...artifact } : undefined,
  );
  const { ask, icon: Icon } = toolCopy(call.name);

  const handle = async (approved: boolean) => {
    setPending(approved ? "approve" : "deny");
    try {
      await onResolve(approvalId, approved);
    } catch {
      setPending(null);
    }
  };

  return (
    <section
      aria-label={`Approval: ${ask}`}
      className="w-full overflow-hidden rounded-xl border border-border bg-card text-sm"
    >
      <header className="flex items-start gap-2.5 px-4 pt-3 pb-2">
        <Icon
          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
          aria-hidden
        />
        <div className="flex min-w-0 flex-col">
          <h3 className="font-medium">{ask}?</h3>
          {artifact && (
            <p className="truncate text-muted-foreground">{artifact.title}</p>
          )}
        </div>
      </header>
      {changes.length > 0 && (
        <dl className="mx-4 divide-y divide-border/60 border-t border-border/60">
          {changes.map((change) => (
            <ChangeRow key={change.field} {...change} />
          ))}
        </dl>
      )}
      <footer className="flex items-center gap-2 bg-muted/30 px-4 py-2.5">
        <Button
          size="sm"
          onClick={() => handle(true)}
          disabled={pending !== null}
        >
          {pending === "approve" && <Spinner aria-hidden />}
          Approve
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => handle(false)}
          disabled={pending !== null}
        >
          {pending === "deny" && <Spinner aria-hidden />}
          Deny
        </Button>
      </footer>
    </section>
  );
}
