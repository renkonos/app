import { match } from "@onrails/pattern";
import {
  Button,
  cn,
  Markdown,
  MetaLabel,
  Spinner,
  ThoughtIcon,
} from "@renkonos/ui";
import type { ThinkingPart, ToolCallPart, UIMessage } from "@tanstack/ai";
import { AlertCircle, ChevronRight, CircleSlash } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { useAppState } from "~/providers/app-state";
import { type ToolCallView, toolCallView } from "./tool-call-view";
import {
  toolArtifactId,
  toolCopy,
  toolOutcome,
  toolSubject,
} from "./tool-copy";
import { renderToolInput, renderToolOutput } from "./tool-render-registry";
import { useChatArtifact } from "./use-chat-artifact";

type StepRowProps = {
  icon: ReactNode;
  label: string;
  subject?: string | undefined;
  outcome?: string | undefined;
  running?: boolean;
  failed?: boolean;
  children: ReactNode;
};

/** One line of work. Its input and output stay one click away. */
function StepRow({
  icon,
  label,
  subject,
  outcome,
  running = false,
  failed = false,
  children,
}: StepRowProps) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  return (
    <li className="flex min-w-0 flex-col">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen(!open)}
        className="group/step -mx-1.5 flex min-h-7 min-w-0 items-center gap-2 rounded-md px-1.5 text-left text-[13px] text-muted-foreground transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-3.5 [&_svg]:shrink-0"
      >
        {icon}
        <span
          className={cn("shrink-0", running ? "shimmer" : "text-foreground/90")}
        >
          {label}
        </span>
        {subject && <span className="min-w-0 truncate">{subject}</span>}
        {outcome && (
          <span
            className={cn(
              "shrink-0 tabular-nums",
              failed && "text-destructive",
            )}
          >
            {outcome}
          </span>
        )}
        <ChevronRight
          aria-hidden
          className={cn(
            "opacity-0 transition group-hover/step:opacity-100 group-focus-visible/step:opacity-100 [@media(hover:none)]:opacity-100",
            open && "rotate-90 opacity-100",
          )}
        />
      </button>
      <div
        id={panelId}
        hidden={!open}
        className="flex flex-col gap-2 pt-1 pb-3 pl-5.5 [&[hidden]]:hidden"
      >
        {open && children}
      </div>
    </li>
  );
}

type ThinkingStepProps = { part: ThinkingPart; isLive: boolean };

export const ThinkingStep = ({ part, isLive }: ThinkingStepProps) => (
  <StepRow
    icon={isLive ? <Spinner aria-hidden /> : <ThoughtIcon aria-hidden />}
    label={isLive ? "Thinking" : "Thought it through"}
    running={isLive}
  >
    <Markdown className="typeset-chat text-muted-foreground">
      {part.content}
    </Markdown>
  </StepRow>
);

const isRunning = ({ state }: ToolCallView): boolean =>
  state === "input-streaming" || state === "input-available";

type ToolIconProps = { name: string; view: ToolCallView };

const ToolIcon = ({ name, view }: ToolIconProps) => {
  const { icon: Icon } = toolCopy(name);
  return match(view)
    .withEither(
      { state: "input-streaming" },
      { state: "input-available" },
      () => <Spinner aria-hidden />,
    )
    .with({ state: "output-error" }, () => (
      <AlertCircle aria-hidden className="text-destructive" />
    ))
    .with({ state: "output-denied" }, () => <CircleSlash aria-hidden />)
    .otherwise(() => <Icon aria-hidden />);
};

const outcomeOf = (view: ToolCallView): string | undefined =>
  match(view)
    .returnType<string | undefined>()
    .with({ state: "output-available" }, ({ output }) => toolOutcome(output))
    .with({ state: "output-error" }, () => "Failed")
    .with({ state: "output-denied" }, () => "Denied")
    .otherwise(() => undefined);

type ToolStepProps = {
  /** Holds the call's result, which is a part of its own. */
  message: UIMessage;
  call: ToolCallPart;
  /**
   * True only while a run still writes this message. In any other message a
   * call with no result never reported back: the process that ran it is gone.
   */
  isLive: boolean;
};

export function ToolStep({ message, call, isLive }: ToolStepProps) {
  const { workspaceId } = useAppState();
  const view = toolCallView(message, call, isLive);
  const running = isLive && isRunning(view);
  const stopped = !isLive && isRunning(view);
  const copy = toolCopy(call.name);
  const artifact = useChatArtifact(toolArtifactId(call.input));
  return (
    <StepRow
      icon={<ToolIcon name={call.name} view={settledUnless(running, view)} />}
      label={running ? copy.running : stopped ? copy.ask : copy.done}
      subject={toolSubject(call) ?? artifact?.title}
      outcome={stopped ? "Stopped" : outcomeOf(view)}
      running={running}
      failed={view.state === "output-error"}
    >
      {renderToolInput(call.name, call.input) ?? (
        // While the arguments still stream there is only their raw text.
        <ToolPayload label={call.name} value={call.input ?? call.arguments} />
      )}
      {stopped ? (
        <p className="text-xs text-muted-foreground">
          The run ended before this call did.
        </p>
      ) : (
        <ToolResult call={call} view={view} workspaceId={workspaceId} />
      )}
    </StepRow>
  );
}

const settled = (view: ToolCallView): ToolCallView =>
  isRunning(view) ? { state: "output-unavailable" } : view;

const settledUnless = (running: boolean, view: ToolCallView): ToolCallView =>
  running ? view : settled(view);

type ToolResultProps = {
  call: ToolCallPart;
  view: ToolCallView;
  workspaceId: string;
};

const ToolResult = ({ call, view, workspaceId }: ToolResultProps) =>
  match(view)
    .returnType<ReactNode>()
    .with(
      { state: "output-available" },
      ({ output }) =>
        renderToolOutput(call.name, output, workspaceId) ?? (
          <ToolPayload label="Output" value={output} />
        ),
    )
    .with({ state: "output-error" }, ({ errorText }) => (
      <p className="text-xs wrap-break-word text-destructive">{errorText}</p>
    ))
    .with({ state: "output-denied" }, () => (
      <p className="text-xs text-muted-foreground">
        You denied this change, so it did not run.
      </p>
    ))
    .with({ state: "output-unavailable" }, () => (
      <p className="text-xs text-muted-foreground">
        The output of this call was not kept.
      </p>
    ))
    .otherwise(() => null);

const PAYLOAD_PREVIEW_CHARS = 240;

type ToolPayloadProps = { label: string; value: unknown };

function ToolPayload({ label, value }: ToolPayloadProps) {
  const [open, setOpen] = useState(false);
  const text = formatPayload(value);
  const long = text.length > PAYLOAD_PREVIEW_CHARS;
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <MetaLabel className="normal-case">{label}</MetaLabel>
        {long && (
          <Button variant="ghost" size="xs" onClick={() => setOpen(!open)}>
            {open ? "Show less" : "Show all"}
          </Button>
        )}
      </div>
      <pre className="max-h-80 overflow-auto rounded-md bg-muted/40 p-2 font-mono text-[11px] leading-relaxed">
        {open || !long ? text : `${text.slice(0, PAYLOAD_PREVIEW_CHARS)}…`}
      </pre>
    </div>
  );
}

const formatPayload = (value: unknown): string =>
  typeof value === "string"
    ? value
    : (JSON.stringify(value, null, 2) ?? "No input");
