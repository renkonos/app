import { match } from "@onrails/pattern";
import type { ToolCallPart, UIMessage } from "@tanstack/ai";
import type { ReactNode } from "react";
import { useAppState } from "~/providers/app-state";
import type { ChatToolName } from "~/server/agent/tool-name";
import { ApprovalCard } from "./approval-card";
import { toolCallView } from "./tool-call-view";
import {
  TOOL_INPUT_RENDERERS,
  TOOL_OUTPUT_RENDERERS,
} from "./tool-render-registry";
import { ToolStepCard } from "./tool-step-card";

export type ToolStepCardForPartProps = {
  /** Holds the call's result, which is a part of its own. */
  message: UIMessage;
  part: ToolCallPart;
  onApproval: (approvalId: string, approved: boolean) => Promise<void> | void;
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

/** Maps a tool-call part to {@link ToolStepCard}. */
export const ToolStepCardForPart = ({
  message,
  part,
  onApproval,
  isLive,
}: ToolStepCardForPartProps) => {
  const { workspaceId } = useAppState();
  const toolName = part.name;
  // While the arguments still stream there is only their raw text.
  const input = part.input ?? part.arguments;
  const card = {
    toolName,
    input,
    renderInput: resolveRenderInput(toolName, part.input),
  };
  return match(toolCallView(message, part, isLive))
    .returnType<ReactNode>()
    .with({ state: "approval-requested" }, ({ state, approvalId }) => (
      <ToolStepCard
        {...card}
        state={state}
        approvalSlot={
          <ApprovalCard
            toolName={toolName}
            approvalId={approvalId}
            onResolve={onApproval}
          />
        }
      />
    ))
    .withEither(
      { state: "input-streaming" },
      { state: "input-available" },
      ({ state }) => (
        <ToolStepCard {...card} state={isLive ? state : "output-unavailable"} />
      ),
    )
    .with({ state: "output-available" }, ({ state, output }) => (
      <ToolStepCard
        {...card}
        state={state}
        output={output}
        renderOutput={resolveRenderOutput(toolName, output, workspaceId)}
      />
    ))
    .with({ state: "output-error" }, ({ state, errorText }) => (
      <ToolStepCard {...card} state={state} errorText={errorText} />
    ))
    .withEither(
      { state: "output-denied" },
      { state: "output-unavailable" },
      ({ state }) => <ToolStepCard {...card} state={state} />,
    )
    .exhaustive();
};
