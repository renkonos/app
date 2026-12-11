import { match } from "@onrails/pattern";
import type { DynamicToolUIPart, ToolUIPart } from "ai";
import type { ReactNode } from "react";
import { useAppState } from "~/providers/app-state";
import type { ChatToolName } from "~/server/agent/tool-name";
import { ApprovalCard } from "./approval-card";
import { HYDRATED_OUTPUT_MISSING } from "./message-mapping";
import {
  TOOL_INPUT_RENDERERS,
  TOOL_OUTPUT_RENDERERS,
} from "./tool-render-registry";
import { ToolStepCard } from "./tool-step-card";

export type ToolStepCardForPartProps = {
  toolName: string;
  part: ToolUIPart | DynamicToolUIPart;
  onApproval: (approvalId: string, approved: boolean) => void;
  /**
   * True only for the last message of an actively streaming turn. A
   * hydrated/historical message (page refresh) or an earlier message in the
   * conversation is never actually still running: the process executing it is
   * gone. A non-terminal part there is a call that never reported back, so it
   * renders as "not retained" rather than spinning forever. Terminal states
   * ignore this — a persisted success, failure or denial reads the same
   * whenever it is loaded.
   */
  isLive: boolean;
};

/** Resolves the registry override for a tool's input, if any. */
function resolveRenderInput(
  toolName: string,
  input: unknown,
): (() => ReactNode) | undefined {
  const render = TOOL_INPUT_RENDERERS[toolName as ChatToolName];
  const node = render?.(input);
  return node ? () => node : undefined;
}

/** Resolves the registry override for a tool's output, if any. */
function resolveRenderOutput(
  toolName: string,
  output: unknown,
  workspaceId: string,
): (() => ReactNode) | undefined {
  const render = TOOL_OUTPUT_RENDERERS[toolName as ChatToolName];
  const node = render?.(output, workspaceId);
  return node ? () => node : undefined;
}

type ApprovalRequestedStepProps = {
  toolName: string;
  part: Extract<
    ToolUIPart | DynamicToolUIPart,
    { state: "approval-requested" }
  >;
  onApproval: (approvalId: string, approved: boolean) => void;
};

const ApprovalRequestedStep = ({
  toolName,
  part,
  onApproval,
}: ApprovalRequestedStepProps) => (
  <ToolStepCard
    toolName={toolName}
    state="approval-requested"
    input={part.input}
    renderInput={resolveRenderInput(toolName, part.input)}
    approvalSlot={
      <ApprovalCard
        toolName={toolName}
        approvalId={part.approval.id}
        onResolve={onApproval}
      />
    }
  />
);

type OutputErrorStepProps = {
  toolName: string;
  part: Extract<ToolUIPart | DynamicToolUIPart, { state: "output-error" }>;
};

/**
 * A real tool failure renders as a failure forever — including after a reload,
 * where it is exactly the thing a user is looking for. The one exception is
 * hydration's own placeholder for a call whose result we never kept, which
 * carries {@link HYDRATED_OUTPUT_MISSING} and is drawn as "not retained"
 * instead of inventing a failure that never happened.
 */
const OutputErrorStep = ({ toolName, part }: OutputErrorStepProps) =>
  part.errorText === HYDRATED_OUTPUT_MISSING ? (
    <ToolStepCard
      toolName={toolName}
      state="output-unavailable"
      input={part.input}
      renderInput={resolveRenderInput(toolName, part.input)}
    />
  ) : (
    <ToolStepCard
      toolName={toolName}
      state="output-error"
      input={part.input}
      renderInput={resolveRenderInput(toolName, part.input)}
      errorText={part.errorText}
    />
  );

/** Maps SDK tool-part states to {@link ToolStepCard}. */
export const ToolStepCardForPart = ({
  toolName,
  part,
  onApproval,
  isLive,
}: ToolStepCardForPartProps) => {
  const { workspaceId } = useAppState();
  return match(part)
    .returnType<ReactNode>()
    .with({ state: "approval-requested" }, (p) => (
      <ApprovalRequestedStep
        toolName={toolName}
        part={p}
        onApproval={onApproval}
      />
    ))
    .withEither(
      { state: "approval-responded" },
      { state: "input-available" },
      (p) => (
        <ToolStepCard
          toolName={toolName}
          state={isLive ? "input-available" : "output-unavailable"}
          input={p.input}
          renderInput={resolveRenderInput(toolName, p.input)}
        />
      ),
    )
    .with({ state: "input-streaming" }, (p) => (
      <ToolStepCard
        toolName={toolName}
        state={isLive ? "input-streaming" : "output-unavailable"}
        input={p.input}
        renderInput={resolveRenderInput(toolName, p.input)}
      />
    ))
    .with({ state: "output-available" }, (p) => (
      <ToolStepCard
        toolName={toolName}
        state="output-available"
        input={p.input}
        renderInput={resolveRenderInput(toolName, p.input)}
        output={p.output}
        renderOutput={resolveRenderOutput(toolName, p.output, workspaceId)}
      />
    ))
    .with({ state: "output-error" }, (p) => (
      <OutputErrorStep toolName={toolName} part={p} />
    ))
    .with({ state: "output-denied" }, (p) => (
      <ToolStepCard
        toolName={toolName}
        state="output-denied"
        input={p.input}
        renderInput={resolveRenderInput(toolName, p.input)}
      />
    ))
    .otherwise(() => null);
};
