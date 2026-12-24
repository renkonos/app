import type {
  TextPart,
  ThinkingPart,
  ToolCallPart,
  UIMessage,
} from "@tanstack/ai";
import { toolCallView } from "./tool-call-view";

export type ActivityStep = ThinkingPart | ToolCallPart;

export type MessageBlock =
  | { readonly type: "text"; readonly part: TextPart }
  | { readonly type: "activity"; readonly steps: readonly ActivityStep[] }
  | { readonly type: "approval"; readonly call: ToolCallPart };

/**
 * Reads a message as the thread shows it: prose, the work between two pieces
 * of prose, and each change that waits for an answer. The work folds into one
 * line, so a pending change must not be in it.
 */
export const messageBlocks = (message: UIMessage): MessageBlock[] => {
  const blocks: MessageBlock[] = [];
  let steps: ActivityStep[] | undefined;

  const addBlock = (block: MessageBlock) => {
    blocks.push(block);
    steps = undefined;
  };
  const addStep = (step: ActivityStep) => {
    if (!steps) {
      steps = [];
      blocks.push({ type: "activity", steps });
    }
    steps.push(step);
  };

  for (const part of message.parts) {
    if (part.type === "text") {
      if (part.content.trim()) addBlock({ type: "text", part });
    } else if (part.type === "thinking") {
      if (part.content.trim()) addStep(part);
    } else if (part.type === "tool-call") {
      const { state } = toolCallView(message, part, false);
      if (state === "approval-requested") {
        addBlock({ type: "approval", call: part });
      } else {
        addStep(part);
      }
    }
  }
  return blocks;
};
