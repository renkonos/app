import { match } from "@onrails/pattern";
import { Badge, Button, cn } from "@renkonos/ui";
import {
  AlertCircle,
  Archive,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleSlash,
  Hammer,
  Loader2,
  X,
} from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";

/**
 * Subset of `UIToolInvocation` states we render. The AI SDK's full union is
 * larger (e.g. `approval-responded`), but those collapse into one of the four
 * we display once the user has acted on them.
 */
type ToolStepState =
  | "input-streaming"
  | "input-available"
  | "approval-requested"
  | "output-available"
  | "output-error"
  | "output-denied"
  /**
   * The call ran but we don't have its result to show: a reloaded row written
   * before outputs were persisted, or a turn that died mid-call. Deliberately
   * neither `output-available` (which would imply a success we can't vouch
   * for, and show an empty payload as if it were the answer) nor
   * `output-error` (which would invent a failure that never happened).
   */
  | "output-unavailable";

export type ToolStepCardProps = {
  toolName: string;
  state: ToolStepState;
  input: unknown;
  output?: unknown;
  errorText?: string;
  /** Approval slot — typically an <ApprovalCard /> when state === "approval-requested". */
  approvalSlot?: React.ReactNode;
  /**
   * Per-tool "generative UI" override for the input section — see
   * `tool-render-registry.tsx`. Same replace-generic-JSON contract as
   * `renderOutput` below, applied to the "input" `<ToolPayload>` instead.
   */
  renderInput?: () => ReactNode;
  /**
   * Per-tool "generative UI" override for the output section — see
   * `tool-render-registry.tsx`. When it returns a node, it replaces the
   * generic JSON payload; the raw output is still available via the
   * "output" `<ToolPayload>` only when this is absent.
   */
  renderOutput?: () => ReactNode;
};

type ToolStateBadgeProps = {
  state: ToolStepState;
};

type ToolPayloadProps = {
  label: string;
  value: unknown;
};

/**
 * Collapsible card rendering a single tool call's lifecycle. Auto-expands
 * when the call is actionable (approval requested) or in error so the user
 * doesn't have to dig.
 */
export function ToolStepCard({
  toolName,
  state,
  input,
  output,
  errorText,
  approvalSlot,
  renderInput,
  renderOutput,
}: ToolStepCardProps) {
  const hasCustomOutput = state === "output-available" && !!renderOutput;
  const isActionable =
    state === "approval-requested" || state === "output-error";
  const [open, setOpen] = useState(isActionable || hasCustomOutput);
  /** Failed calls are noise once read — let the user clear them from the thread. */
  const [dismissed, setDismissed] = useState(false);

  if (dismissed && state === "output-error") return null;

  return (
    <div
      className={cn(
        "w-full max-w-[min(48rem,100%)] rounded-lg border border-border/60 bg-card text-card-foreground shadow-xs",
        state === "output-error" && "border-destructive/40",
        state === "approval-requested" && "border-primary/40",
      )}
    >
      <div className="flex w-full items-center gap-2 pr-2">
        <button
          type="button"
          onClick={() => setOpen((p) => !p)}
          className="flex min-w-0 flex-1 items-center gap-2 px-3 py-2 text-left"
        >
          {open ? (
            <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
          ) : (
            <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
          )}
          <Hammer className="size-3.5 shrink-0 text-primary" />
          <span className="truncate font-mono text-xs font-medium">
            {toolName}
          </span>
          <ToolStateBadge state={state} />
        </button>

        {state === "output-error" && (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={`Dismiss failed ${toolName} call`}
            className="shrink-0 text-muted-foreground hover:text-destructive"
            onClick={() => setDismissed(true)}
          >
            <X className="size-3.5" />
          </Button>
        )}
      </div>

      {open && (
        <div className="space-y-2 border-t border-border/60 px-3 py-2">
          {renderInput ? (
            renderInput()
          ) : (
            <ToolPayload label="input" value={input} />
          )}

          {state === "output-available" &&
            output !== undefined &&
            (hasCustomOutput ? (
              renderOutput?.()
            ) : (
              <ToolPayload label="output" value={output} />
            ))}

          {state === "output-error" && errorText && (
            <div className="flex items-start gap-2 rounded-md bg-destructive/10 p-2 text-xs text-destructive">
              <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
              <span className="wrap-break-word">{errorText}</span>
            </div>
          )}

          {state === "output-unavailable" && (
            <div className="flex items-start gap-2 rounded-md bg-muted/40 p-2 text-xs text-muted-foreground">
              <Archive className="mt-0.5 size-3.5 shrink-0" />
              <span>
                Output not retained — this call ran in an earlier session.
              </span>
            </div>
          )}

          {state === "output-denied" && (
            <div className="flex items-start gap-2 rounded-md bg-muted/40 p-2 text-xs text-muted-foreground">
              <CircleSlash className="mt-0.5 size-3.5 shrink-0" />
              <span>Tool execution denied by user.</span>
            </div>
          )}

          {approvalSlot}
        </div>
      )}
    </div>
  );
}

function ToolStateBadge({ state }: ToolStateBadgeProps) {
  const runningBadge = () => (
    <Badge variant="outline" className="gap-1 font-mono text-[10px]">
      <Loader2 className="size-3 animate-spin" />
      <span className="shimmer text-muted-foreground">running</span>
    </Badge>
  );
  return match(state)
    .with("input-streaming", runningBadge)
    .with("input-available", runningBadge)
    .with("approval-requested", () => (
      <Badge
        variant="outline"
        className="gap-1 border-primary/40 font-mono text-[10px] text-primary"
      >
        awaiting approval
      </Badge>
    ))
    .with("output-available", () => (
      <Badge variant="outline" className="gap-1 font-mono text-[10px]">
        <CheckCircle2 className="size-3 text-green-500" /> done
      </Badge>
    ))
    .with("output-error", () => (
      <Badge
        variant="outline"
        className="gap-1 border-destructive/40 font-mono text-[10px] text-destructive"
      >
        <AlertCircle className="size-3" /> error
      </Badge>
    ))
    .with("output-unavailable", () => (
      <Badge
        variant="outline"
        className="gap-1 font-mono text-[10px] text-muted-foreground"
      >
        <Archive className="size-3" /> not retained
      </Badge>
    ))
    .with("output-denied", () => (
      <Badge variant="outline" className="gap-1 font-mono text-[10px]">
        <CircleSlash className="size-3" /> denied
      </Badge>
    ))
    .exhaustive();
}

function ToolPayload({ label, value }: ToolPayloadProps) {
  const [open, setOpen] = useState(false);
  const text = formatPayload(value);
  const collapsed = text.length > 240;

  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        <span className="text-[11px] font-mono uppercase tracking-widest text-muted-foreground">
          {label}
        </span>
        {collapsed && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="h-5 px-1 text-[10px]"
            onClick={() => setOpen((p) => !p)}
          >
            {open ? "collapse" : "expand"}
          </Button>
        )}
      </div>
      <pre className="overflow-x-auto rounded-md bg-muted/40 p-2 font-mono text-[11px] leading-relaxed">
        {open || !collapsed ? text : `${text.slice(0, 240)}…`}
      </pre>
    </div>
  );
}

function formatPayload(value: unknown): string {
  if (value === undefined) return "—";
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}
